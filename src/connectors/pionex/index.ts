import { createHmac } from 'node:crypto';
import { absDecimal, addDecimals, multiplyDecimals } from '../../core/decimal.js';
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
  TransactionType,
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

const BROKER_ID = 'PIONEX';
const BASE_URL = 'https://api.pionex.com';
const FIAT = new Set(['USD', 'USDT', 'USDC', 'EUR', 'GBP']);

type PionexCredentials = { apiKey: string; apiSecret: string; symbol: string };

function normalizeCredentials(input: Credentials): PionexCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Pionex credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  const symbol = typeof input.symbol === 'string' ? input.symbol.trim() : '';
  return { apiKey, apiSecret, symbol };
}

async function pionexGet<T>(
  http: ConnectorContext['http'],
  credentials: PionexCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const params: Record<string, string> = { timestamp: String(now.getTime()) };
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    params[key] = String(value);
  }
  const sortedKeys = Object.keys(params).sort();
  const sortedQuery = sortedKeys.map((key) => `${key}=${params[key]}`).join('&');
  const signature = createHmac('sha256', credentials.apiSecret).update(`GET${path}?${sortedQuery}`).digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}?${sortedQuery}`,
      headers: { 'PIONEX-KEY': credentials.apiKey, 'PIONEX-SIGNATURE': signature },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function mapSide(value: string | null): TransactionType {
  const text = (value ?? '').toLowerCase();
  if (text === 'buy') return 'buy';
  if (text === 'sell') return 'sell';
  return 'other';
}

/** Pionex Trade API connector, read only. Key with the "Enable reading" permission. */
export class PionexConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Pionex',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.pionex.com/docs/api-docs/trade-api/general-info/authentication',
    icon: 'assets/icons/PIONEX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Pionex uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await pionexGet(request.http, credentials, '/api/v1/account/balances', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'pionex-main', brokerId: BROKER_ID, name: 'Pionex account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await pionexGet<unknown>(context.http, credentials, '/api/v1/account/balances', {}, context.clock());
    const data = ((response as Record<string, unknown> | null)?.data ?? {}) as Record<string, unknown>;
    const rows = asArray(data.balances);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.coin, 'balance.coin').toUpperCase();
      const free = optionalDecimalValue(raw.free) ?? '0';
      const frozen = optionalDecimalValue(raw.frozen) ?? '0';
      const total = addDecimals(free, frozen);
      if (Number(total) === 0 && Number(free) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: total,
        buyingPower: free,
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as reported free + frozen.',
          buyingPower: 'Reported free balance.',
          marketValue: 'Pionex trading balances are asset quantities without a quote-currency value.',
          totalValue: 'Derived as reported free + frozen in asset units.',
          accountId: 'Pionex trading account balances; bot and earn accounts are not included.',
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
        currency: 'USDT',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Pionex balances do not give a quote currency; USDT is the default label.',
          price: 'Pionex balance endpoint does not return a unit price.',
          averagePrice: 'Pionex balance endpoint does not return an average cost.',
          marketValue: 'Pionex balance endpoint does not return a market value.',
          unrealizedPnl: 'Pionex balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    if (credentials.symbol.length === 0) return [];
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await pionexGet<unknown>(
      context.http,
      credentials,
      '/api/v1/trade/fills',
      {
        symbol: credentials.symbol,
        ...(range.fromMs === null ? {} : { startTime: Math.floor(range.fromMs) }),
        ...(range.toMs === null ? {} : { endTime: Math.floor(range.toMs) }),
      },
      context.clock(),
    );
    const data = ((response as Record<string, unknown> | null)?.data ?? {}) as Record<string, unknown>;
    const rows = asArray(data.fills);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      const createdAt = isoFromUnix(raw.timestamp, 'ms');
      if (id === null || createdAt === null) continue;
      const symbol = optionalString(raw.symbol)?.toUpperCase() ?? credentials.symbol.toUpperCase();
      const side = mapSide(optionalString(raw.side));
      const quantity = optionalDecimalValue(raw.size);
      const price = optionalDecimalValue(raw.price);
      const total = quantity !== null && price !== null ? multiplyDecimals(quantity, price) : null;
      output.push({
        id: `pionex-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: side,
        status: 'settled',
        symbol,
        name: symbol,
        currency: symbol.includes('_') ? symbol.split('_')[1] ?? 'USDT' : 'USDT',
        quantity: quantity === null ? null : absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : side === 'buy' ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(raw.fee),
        tradeDate: createdAt,
        settlementDate: null,
        description: `Pionex fill ${side} ${symbol}`,
        fieldNotes: notes({
          symbol: 'Pionex /api/v1/trade/fills requires a symbol credential (for example BTC_USDT).',
          type: 'Mapped from the fill side field.',
          amount: 'Buy fills are negative cash flow and sell fills are positive cash flow.',
          costBasis: 'Pionex fill history does not report cost basis.',
          settlementDate: 'Pionex fill history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Pionex API keys are revoked by the user in the Pionex account.
  }
}
