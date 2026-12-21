import { createHmac } from 'node:crypto';
import { absDecimal, multiplyDecimals } from '../../core/decimal.js';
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
  isoFromUnix,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BITBANK';
const BASE_URL = 'https://api.bitbank.cc/v1';

type BitbankCredentials = { apiKey: string; apiSecret: string; pair?: string };

function normalizeCredentials(input: Credentials): BitbankCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'bitbank credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, pair: optionalString(input.pair)?.toLowerCase() ?? undefined };
}

async function bitbankGet<T>(
  http: ConnectorContext['http'],
  credentials: BitbankCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  clock?: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) search.append(key, String(value));
  }
  const queryString = search.toString();
  const nonce = String((clock?.() ?? new Date()).getTime());
  const signature = createHmac('sha256', credentials.apiSecret).update(`${nonce}${path}${queryString}`).digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      query: queryString.length > 0 ? Object.fromEntries(search.entries()) : undefined,
      headers: {
        'ACCESS-KEY': credentials.apiKey,
        'ACCESS-NONCE': nonce,
        'ACCESS-SIGNATURE': signature,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

type BitbankEnvelope = { success?: number; data?: unknown };

function unwrapData(response: BitbankEnvelope): Record<string, unknown> {
  if (response.success !== 1 || typeof response.data !== 'object' || response.data === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'bitbank returned an unsuccessful response.', { brokerId: BROKER_ID });
  }
  return response.data as Record<string, unknown>;
}

/** bitbank (Japan) REST connector, read only. Uses a self-serve API key and secret. */
export class BitbankConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'bitbank',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://github.com/bitbankinc/bitbank-api-docs/blob/master/rest-api.md',
    icon: 'assets/icons/BITBANK.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'bitbank uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    unwrapData(await bitbankGet<BitbankEnvelope>(request.http, credentials, '/user/assets', undefined, request.clock));
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      {
        id: 'bitbank-main',
        brokerId: BROKER_ID,
        name: 'bitbank account',
        type: 'crypto',
        currency: 'JPY',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = unwrapData(await bitbankGet<BitbankEnvelope>(context.http, credentials, '/user/assets', undefined, context.clock));
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(data.assets) as Array<Record<string, unknown>>) {
      const asset = requireString(BROKER_ID, row.asset, 'asset.asset').toUpperCase();
      const onhand = optionalDecimalValue(row.onhand_amount) ?? optionalDecimalValue(row.free_amount) ?? '0';
      if (Number(onhand) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: asset,
        cash: optionalDecimalValue(row.free_amount) ?? onhand,
        buyingPower: optionalDecimalValue(row.free_amount) ?? onhand,
        marketValue: null,
        totalValue: onhand,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported free_amount in asset units.',
          buyingPower: 'Reported free_amount in asset units.',
          marketValue: 'bitbank reports asset quantities without a JPY market value.',
          totalValue: 'Reported onhand_amount in asset units.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances
      .filter((balance) => balance.currency !== 'JPY')
      .map((balance) => ({
        id: `${accountId}:${balance.currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: balance.currency,
        name: balance.currency,
        assetClass: 'crypto' as const,
        currency: 'JPY',
        quantity: absDecimal(balance.totalValue ?? balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'bitbank spot holdings value in JPY.',
          price: 'The bitbank assets endpoint does not return a price per asset.',
          averagePrice: 'The bitbank assets endpoint does not return an average cost.',
          costBasis: 'The bitbank assets endpoint does not return cost basis.',
          marketValue: 'The bitbank assets endpoint does not return a JPY market value.',
          unrealizedPnl: 'The bitbank assets endpoint does not return unrealised profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const count = Math.min(limit, 100);
    const data = unwrapData(
      await bitbankGet<BitbankEnvelope>(
        context.http,
        credentials,
        '/user/spot/trade_history',
        {
          pair: credentials.pair ?? undefined,
          count,
          since: range.fromMs === null ? undefined : range.fromMs,
          end: range.toMs === null ? undefined : range.toMs,
          order: 'desc',
        },
        context.clock,
      ),
    );
    const rows = asArray(data.trades ?? data).filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null);
    const output: Transaction[] = [];
    for (const row of rows) {
      const tradeId = requireString(BROKER_ID, row.trade_id === undefined ? undefined : String(row.trade_id), 'trade.trade_id');
      const pair = requireString(BROKER_ID, row.pair, 'trade.pair');
      const side = (optionalString(row.side) ?? '').toLowerCase();
      const tradeDate = isoFromUnix(row.executed_at, 'ms');
      if (tradeDate === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'bitbank trade is missing executed_at.', { brokerId: BROKER_ID });
      }
      const amount = optionalDecimalValue(row.amount);
      const price = optionalDecimalValue(row.price);
      const [base, quote] = pair.toUpperCase().split('_');
      output.push({
        id: `bitbank-${tradeId}`,
        accountId,
        brokerId: BROKER_ID,
        type: side === 'sell' ? 'sell' : 'buy',
        status: 'settled',
        symbol: pair.toUpperCase(),
        name: pair.toUpperCase(),
        currency: quote ?? base ?? 'JPY',
        quantity: amount,
        price,
        costBasis: null,
        amount: amount !== null && price !== null ? multiplyDecimals(amount, price) : null,
        fee: optionalDecimalValue(row.fee_amount_quote) ?? optionalDecimalValue(row.fee_amount_base),
        tradeDate,
        settlementDate: null,
        description: `bitbank ${side} ${pair.toUpperCase()}`,
        fieldNotes: notes({
          currency: 'Quote asset of the trade pair.',
          amount: 'Derived as amount × price.',
          costBasis: 'bitbank trade history does not report cost basis.',
          fee: 'Reported fee_amount_quote, or fee_amount_base when the quote fee is absent.',
          settlementDate: 'bitbank spot trades settle immediately.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // bitbank API keys are deleted by the user in the API key page.
  }
}
