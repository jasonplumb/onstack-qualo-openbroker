import { createHmac } from 'node:crypto';
import { absDecimal } from '../../core/decimal.js';
import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Credentials,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'PARIBU';
const BASE_URL = 'https://api.paribu.com';
const FIAT = new Set(['TRY', 'USDT', 'USDC', 'EUR', 'USD']);

type ParibuCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): ParibuCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Paribu credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function paribuGet<T>(
  http: ConnectorContext['http'],
  credentials: ParibuCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const queryString = search.toString();
  const timestamp = String(clock().getTime());
  const signature = createHmac('sha256', credentials.apiSecret).update(`${timestamp}${queryString}`).digest('base64');
  const response = await requestJson<{ data?: unknown } | unknown[]>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: { Authorization: credentials.apiKey, 'X-Signature': signature, 'X-Timestamp': timestamp },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  return (Array.isArray(response) ? response : response.data ?? response) as T;
}

/** Paribu REST API connector, read only. Uses a self-serve API key and secret. */
export class ParibuConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Paribu',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.paribu.com/api/getting-started/obtaining-api-keys',
    icon: 'assets/icons/PARIBU.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Paribu uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await paribuGet(request.http, credentials, '/user/assets', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'paribu-main', brokerId: BROKER_ID, name: 'Paribu account', type: 'crypto', currency: 'TRY', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await paribuGet<unknown>(context.http, credentials, '/user/assets', {}, context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const asset = requireString(BROKER_ID, row.symbol, 'asset.symbol').toUpperCase();
      const total = optionalDecimalValue(row.total) ?? '0';
      if (Number(total) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: asset,
        cash: total,
        buyingPower: optionalDecimalValue(row.available) ?? '0',
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported total balance in asset units.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Paribu excludes prices from the assets endpoint.',
          totalValue: 'Reported total balance in asset units.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances
      .filter((balance) => !FIAT.has(balance.currency))
      .map((balance) => ({
        id: `${accountId}:${balance.currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: balance.currency,
        name: balance.currency,
        assetClass: 'crypto' as const,
        currency: 'TRY',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Paribu excludes quote currency from the assets endpoint; TRY is the default label.',
          price: 'Paribu assets endpoint does not return a price per unit.',
          averagePrice: 'Paribu assets endpoint does not return an average cost.',
          costBasis: 'Paribu assets endpoint does not return cost basis.',
          marketValue: 'Paribu assets endpoint does not return a market value.',
          unrealizedPnl: 'Paribu assets endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const rows = await paribuGet<unknown>(context.http, credentials, '/trades/history', { limit: Math.min(limit, 100) }, context.clock);
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const id = optionalString(row.id) ?? optionalString(row.tradeId) ?? optionalString(row.transactionId);
      if (id === null) continue;
      const pair = optionalString(row.pair) ?? optionalString(row.symbol) ?? null;
      const [base = pair ?? 'UNKNOWN', quote = 'TRY'] = (pair ?? '').split(/[_/-]/);
      void base;
      const direction = (optionalString(row.direction) ?? optionalString(row.side) ?? '').toLowerCase();
      const quantity = absDecimal(optionalDecimalValue(row.amount) ?? '0');
      const price = optionalDecimalValue(row.price);
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.createdAt ?? row.created_at, 'trade.createdAt');
      output.push({
        id: `paribu-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: direction.includes('sell') ? 'sell' : direction.includes('buy') ? 'buy' : 'other',
        status: 'settled',
        symbol: pair,
        name: pair,
        currency: quote.toUpperCase(),
        quantity,
        price,
        costBasis: null,
        amount: null,
        fee: optionalDecimalValue(row.commission),
        tradeDate,
        settlementDate: null,
        description: `Paribu ${direction || 'trade'} ${pair ?? ''}`.trim(),
        fieldNotes: notes({
          type: 'Mapped from the reported direction; other when direction is not stated.',
          symbol: 'Pair is reported by Paribu when present in the trade row.',
          currency: 'Quote currency is the second part of the pair, or TRY when the pair is not stated.',
          price: 'Paribu trades history does not state a per-unit price field.',
          costBasis: 'Paribu trades history does not report cost basis.',
          amount: 'Paribu trades history does not state a gross cash amount field.',
          fee: 'Reported commission.',
          settlementDate: 'Paribu spot trades settle immediately.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Paribu API keys are managed by the user in account security settings.
  }
}
