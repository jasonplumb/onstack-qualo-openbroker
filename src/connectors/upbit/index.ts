import { createHash, createHmac, randomUUID } from 'node:crypto';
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
  HttpClient,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  absDecimal,
  addDecimals,
} from '../../core/decimal.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'UPBIT';
const BASE_URL = 'https://api.upbit.com';

type UpbitCredentials = {
  accessKey: string;
  secretKey: string;
};

function normalizeCredentials(input: Credentials): UpbitCredentials {
  const accessKey = typeof input.accessKey === 'string' ? input.accessKey.trim() : (typeof input.apiKey === 'string' ? input.apiKey.trim() : '');
  const secretKey = typeof input.secretKey === 'string' ? input.secretKey.trim() : (typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '');
  if (accessKey.length === 0 || secretKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Upbit credentials require accessKey and secretKey.', {
      brokerId: BROKER_ID,
    });
  }
  return { accessKey, secretKey };
}

function base64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input) : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeJwt(accessKey: string, secretKey: string, queryString: string): string {
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: Record<string, unknown> = {
    access_key: accessKey,
    nonce: randomUUID(),
  };
  if (queryString.length > 0) {
    payloadObj.query_hash = createHash('sha512').update(queryString).digest('hex');
    payloadObj.query_hash_alg = 'SHA512';
  }
  const payload = base64Url(JSON.stringify(payloadObj));
  const signingInput = `${header}.${payload}`;
  const signature = base64Url(createHmac('sha256', secretKey).update(signingInput).digest());
  return `${signingInput}.${signature}`;
}

async function upbitPrivateGet<T>(
  http: HttpClient,
  credentials: UpbitCredentials,
  path: string,
  params?: Record<string, string | number | undefined>,
): Promise<T> {
  const query = new URLSearchParams();
  if (params !== undefined) {
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue;
      query.set(key, String(value));
    }
  }
  const queryString = query.toString();
  const jwt = makeJwt(credentials.accessKey, credentials.secretKey, queryString);
  const url = `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  return requestJson<T>(
    http,
    { url, headers: { Authorization: `Bearer ${jwt}` } },
    BROKER_ID,
    [credentials.accessKey, credentials.secretKey],
  );
}

interface UpbitAccount {
  currency?: string;
  balance?: string;
  locked?: string;
  avg_buy_price?: string;
  modified_at?: string;
}

interface UpbitOrder {
  uuid?: string;
  side?: string;
  ord_type?: string;
  price?: string;
  state?: string;
  market?: string;
  created_at?: string;
  volume?: string;
  remaining_volume?: string;
  executed_volume?: string;
  paid_fee?: string;
  trades_count?: number;
}

export class UpbitConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Upbit',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.upbit.com/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Upbit uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const accounts = await upbitPrivateGet<UpbitAccount[]>(request.http, credentials, '/v1/accounts');
    if (!Array.isArray(accounts)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Upbit returned no accounts.', { brokerId: BROKER_ID });
    }
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await upbitPrivateGet<UpbitAccount[]>(context.http, credentials, '/v1/accounts');
    return [
      {
        id: 'upbit',
        brokerId: BROKER_ID,
        name: 'Upbit account',
        type: 'crypto',
        currency: 'KRW',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const accounts = await upbitPrivateGet<UpbitAccount[]>(context.http, credentials, '/v1/accounts');
    const now = context.clock().toISOString();
    return (Array.isArray(accounts) ? accounts : []).map((a) => {
      const currency = requireString(BROKER_ID, optionalString(a.currency), 'account.currency');
      const balance = optionalDecimalValue(a.balance) ?? '0';
      const locked = optionalDecimalValue(a.locked) ?? '0';
      const total = addDecimals(balance, locked);
      return {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: total,
        buyingPower: balance,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          marketValue: 'Upbit account endpoints do not return a quote-currency market value.',
          totalValue: 'Upbit account endpoints do not return a total account value.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const accounts = await upbitPrivateGet<UpbitAccount[]>(context.http, credentials, '/v1/accounts');
    const now = context.clock().toISOString();
    return (Array.isArray(accounts) ? accounts : []).map((a) => {
      const currency = requireString(BROKER_ID, optionalString(a.currency), 'account.currency');
      const balance = optionalDecimalValue(a.balance) ?? '0';
      const locked = optionalDecimalValue(a.locked) ?? '0';
      const total = addDecimals(balance, locked);
      const avgPrice = optionalDecimalValue(a.avg_buy_price);
      return {
        id: `${accountId}:${currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: currency,
        name: null,
        assetClass: 'crypto',
        currency: 'KRW',
        quantity: absDecimal(total),
        side: 'long' as const,
        price: null,
        averagePrice: avgPrice,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          name: 'Upbit accounts do not include an asset name.',
          price: 'Upbit account endpoints do not return a current price.',
          costBasis: 'Upbit account endpoints do not return a cost basis.',
          marketValue: 'Upbit account endpoints do not return a quote-currency market value.',
          unrealizedPnl: 'Upbit account endpoints do not return unrealized profit and loss.',
        }),
      };
    });
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const rows = await upbitPrivateGet<UpbitOrder[]>(context.http, credentials, '/v1/orders', {
      state: 'done',
      limit: 100,
      order_by: 'desc',
    });
    const output: Transaction[] = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = requireString(BROKER_ID, optionalString(row.uuid), 'order.uuid');
      const market = requireString(BROKER_ID, optionalString(row.market), 'order.market');
      const sideRaw = optionalString(row.side)?.toLowerCase();
      const type: 'buy' | 'sell' = sideRaw === 'bid' ? 'buy' : 'sell';
      const volume = optionalDecimalValue(row.executed_volume ?? row.volume) ?? '0';
      const price = optionalDecimalValue(row.price);
      const tradeDate = optionalString(row.created_at) ?? context.clock().toISOString();
      const fee = optionalDecimalValue(row.paid_fee);
      output.push({
        id: `upbit-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: market,
        name: null,
        currency: 'KRW',
        quantity: absDecimal(volume),
        price,
        costBasis: null,
        amount: price === null ? null : type === 'buy' ? `-${price}` : price,
        fee,
        tradeDate,
        settlementDate: null,
        description: `Upbit ${type} ${volume} ${market}`,
        fieldNotes: notes({
          name: 'Upbit orders do not include an instrument name.',
          costBasis: 'Upbit orders do not report cost basis.',
          amount: 'Derived as price (signed by side).',
          settlementDate: 'Upbit orders do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Upbit API keys are deleted by the user in the account settings.
  }
}
