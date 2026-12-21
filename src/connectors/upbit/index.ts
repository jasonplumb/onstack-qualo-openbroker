import { createHash, createHmac, randomUUID } from 'node:crypto';
import { absDecimal, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'UPBIT';
const BASE_URL = 'https://api.upbit.com';

type UpbitCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): UpbitCredentials {
  const accessKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const secretKey = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (accessKey.length === 0 || secretKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Upbit credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey: accessKey, apiSecret: secretKey };
}

function base64Url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function upbitToken(credentials: UpbitCredentials, queryString: string): string {
  const payload: Record<string, unknown> = { access_key: credentials.apiKey, nonce: randomUUID() };
  if (queryString.length > 0) {
    payload.query_hash = createHash('sha512').update(queryString).digest('hex');
    payload.query_hash_alg = 'SHA512';
  }
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64Url(JSON.stringify(payload));
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${body}.${signature}`;
}

async function upbitGet<T>(
  http: ConnectorContext['http'],
  credentials: UpbitCredentials,
  path: string,
  params: Record<string, string | number | undefined>,
): Promise<T> {
  const search = new URLSearchParams();
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (value !== undefined) search.append(key, String(value));
  }
  const query = search.toString();
  const token = upbitToken(credentials, query);
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}${query.length > 0 ? `?${query}` : ''}`,
      headers: { Authorization: `Bearer ${token}` },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, token],
  );
}

/** Upbit REST connector, read only. Uses a user API key with read permission. */
export class UpbitConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Upbit',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.upbit.com/',
    icon: 'assets/icons/UPBIT.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Upbit uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await upbitGet(request.http, credentials, '/v1/accounts', {});
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'upbit-main', brokerId: BROKER_ID, name: 'Upbit account', type: 'crypto', currency: 'KRW', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await upbitGet<unknown>(context.http, credentials, '/v1/accounts', {});
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const balance = optionalDecimalValue(row.balance) ?? '0';
      const locked = optionalDecimalValue(row.locked) ?? '0';
      if (Number(balance) === 0) continue;
      const available = subtractDecimals(balance, locked);
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.currency, 'account.currency'),
        cash: balance,
        buyingPower: available.startsWith('-') ? '0' : available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported total balance in asset units.',
          buyingPower: 'Derived as balance − locked.',
          marketValue: 'Upbit accounts are asset quantities without a quote-currency market value.',
          totalValue: 'Upbit accounts do not return a total account value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances.map((balance) => ({
      id: `${accountId}:${balance.currency}`,
      accountId,
      brokerId: BROKER_ID,
      symbol: balance.currency,
      name: balance.currency,
      assetClass: 'crypto' as const,
      currency: balance.currency,
      quantity: absDecimal(balance.cash),
      side: 'long' as const,
      price: null,
      averagePrice: null,
      costBasis: null,
      marketValue: null,
      unrealizedPnl: null,
      asOf: now,
      fieldNotes: notes({
        currency: 'Upbit spot holdings use the asset itself as currency.',
        price: 'Upbit accounts endpoint does not return a price per unit.',
        averagePrice: 'Upbit accounts endpoint does not return an average cost.',
        costBasis: 'Upbit accounts endpoint does not return cost basis.',
        marketValue: 'Upbit accounts endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'Upbit accounts endpoint does not return unrealized profit and loss.',
      }),
    }));
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const rows = await upbitGet<unknown>(
      context.http,
      credentials,
      '/v1/orders',
      {
        state: 'done',
        limit: Math.min(limit, 100),
        from: range.fromMs === null ? undefined : range.fromMs,
        to: range.toMs === null ? undefined : range.toMs,
      },
    );
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const uuid = requireString(BROKER_ID, row.uuid, 'order.uuid');
      const market = requireString(BROKER_ID, row.market, 'order.market');
      const isSell = optionalString(row.side)?.toLowerCase() === 'ask';
      const quantity = absDecimal(optionalDecimalValue(row.executed_volume) ?? '0');
      const price = optionalDecimalValue(row.price);
      const executedFunds = optionalDecimalValue(row.executed_funds);
      const amount =
        executedFunds !== null
          ? isSell
            ? absDecimal(executedFunds)
            : subtractDecimals('0', absDecimal(executedFunds))
          : price === null
            ? null
            : isSell
              ? multiplyDecimals(price, quantity)
              : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.created_at, 'order.created_at');
      output.push({
        id: `upbit-order-${uuid}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol: market,
        name: market,
        currency: market.split('-')[0] ?? 'KRW',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.paid_fee),
        tradeDate,
        settlementDate: null,
        description: `Upbit ${isSell ? 'sell' : 'buy'} ${quantity} ${market}`,
        fieldNotes: notes({
          currency: 'Quote currency from the market code (for example KRW-BTC gives KRW).',
          costBasis: 'Upbit orders do not report cost basis.',
          amount: 'Derived from executed_funds when present, otherwise price × executed_volume, signed by side.',
          fee: 'Reported paid_fee.',
          settlementDate: 'Upbit orders do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Upbit API keys are deleted by the user in Open API management.
  }
}
