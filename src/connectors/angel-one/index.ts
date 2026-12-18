import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  AssetClass,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Credentials,
  HttpClient,
  Order,
  OrderLeg,
  OrderQuery,
  OrderSide,
  OrderStatus,
  OrderType,
  Position,
  TimeInForce,
  Transaction,
  TransactionQuery,
  TransactionType,
} from '../../core/types.js';
import {
  asArray,
  filterOrders,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalIsoTimestamp,
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'ANGEL_ONE';

type AngelCredentials = Credentials & {
  apiKey: string;
  clientCode: string;
  password: string;
  totp: string;
  jwtToken?: string;
  refreshToken?: string;
  feedToken?: string;
};

function normalizeCredentials(input: Credentials): AngelCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const clientCode = typeof input.clientCode === 'string' ? input.clientCode.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  const totp = typeof input.totp === 'string' ? input.totp.trim() : '';
  if (apiKey.length === 0 || clientCode.length === 0 || password.length === 0 || totp.length === 0) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Angel One credentials require apiKey, clientCode, password and totp.',
      { brokerId: BROKER_ID },
    );
  }
  const result: AngelCredentials = {
    apiKey,
    clientCode,
    password,
    totp,
  };
  if (typeof input.jwtToken === 'string') result.jwtToken = input.jwtToken;
  if (typeof input.refreshToken === 'string') result.refreshToken = input.refreshToken;
  if (typeof input.feedToken === 'string') result.feedToken = input.feedToken;
  return result;
}

const BASE_URL = 'https://apiconnect.angelone.in';

async function angelRequest<T>(
  http: HttpClient,
  credentials: AngelCredentials,
  method: 'GET' | 'POST',
  path: string,
  options?: { body?: unknown; query?: Record<string, string | number | undefined> },
): Promise<T> {
  const headers: Record<string, string> = {
    'X-PrivateKey': credentials.apiKey,
    'X-UserType': 'USER',
    'X-SourceID': 'WEB',
    'X-ClientLocalIP': '127.0.0.1',
    'X-ClientPublicIP': '127.0.0.1',
    'X-MACAddress': '00:00:00:00:00:00',
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (credentials.jwtToken) headers.Authorization = `Bearer ${credentials.jwtToken}`;
  const res = await http.request<T>({
    method,
    url: `${BASE_URL}${path}`,
    headers,
    ...(options?.body !== undefined ? { body: options.body } : {}),
    ...(options?.query !== undefined ? { query: options.query } : {}),
  });
  if (res.status < 200 || res.status >= 300) {
    throw new OpenBrokerError('BROKER_ERROR', `Angel One request failed with status ${res.status}.`, {
      brokerId: BROKER_ID,
    });
  }
  const data = res.data as { status?: boolean; message?: string; data?: T; errorcode?: string };
  if (data && typeof data === 'object' && 'status' in data && data.status === false) {
    throw new OpenBrokerError('BROKER_ERROR', data.message ?? 'Angel One request failed.', {
      brokerId: BROKER_ID,
    });
  }
  return (data && typeof data === 'object' && 'data' in data ? data.data : data) as T;
}

async function ensureSession(
  http: HttpClient,
  credentials: AngelCredentials,
): Promise<AngelCredentials> {
  if (credentials.jwtToken) return credentials;
  const data = await angelRequest<{
    jwtToken?: string;
    refreshToken?: string;
    feedToken?: string;
  }>(http, credentials, 'POST', '/rest/auth/angelbroking/user/v1/loginByPassword', {
    body: {
      clientcode: credentials.clientCode,
      password: credentials.password,
      totp: credentials.totp,
    },
  });
  if (!data?.jwtToken) {
    throw new OpenBrokerError('AUTH_FAILED', 'Angel One login did not return a jwtToken.', {
      brokerId: BROKER_ID,
    });
  }
  credentials.jwtToken = data.jwtToken;
  credentials.refreshToken = data.refreshToken;
  credentials.feedToken = data.feedToken;
  return credentials;
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('complete') || text.includes('filled')) return 'filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('open') || text.includes('pending') || text.includes('trigger')) return 'open';
  if (text.includes('reject')) return 'rejected';
  if (text.includes('expire')) return 'expired';
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('market')) return 'market';
  if (text.includes('limit')) return 'limit';
  if (text.includes('stop')) return 'stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('gtc')) return 'gtc';
  if (text.includes('day')) return 'day';
  if (text.includes('ioc')) return 'ioc';
  return 'other';
}

export class AngelOneConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Angel One',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://smartapi.angelone.in/docs',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Angel One uses client code + PIN + TOTP.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await ensureSession(request.http, credentials);
    let count = 1;
    try {
      await angelRequest<unknown>(request.http, credentials, 'GET', '/rest/secure/angelbroking/user/v1/getProfile');
    } catch {
      count = 0;
    }
    return { status: 'connected', credentials, accountCount: count };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = await ensureSession(context.http, normalizeCredentials(context.credentials));
    let profile: { clientcode?: string; name?: string } = {};
    try {
      profile = (await angelRequest<Record<string, unknown>>(
        context.http,
        credentials,
        'GET',
        '/rest/secure/angelbroking/user/v1/getProfile',
      )) as { clientcode?: string; name?: string };
    } catch {
      profile = {};
    }
    const id = profile.clientcode ?? credentials.clientCode;
    return [
      {
        id,
        brokerId: BROKER_ID,
        name: profile.name ?? `Angel One ${id}`,
        type: 'margin',
        currency: 'INR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = await ensureSession(context.http, normalizeCredentials(context.credentials));
    const data = await angelRequest<Record<string, unknown>>(
      context.http,
      credentials,
      'GET',
      '/rest/secure/angelbroking/user/v1/getRMS',
    );
    const cash = optionalDecimalValue(data.availablecash ?? data.cash ?? data.net) ?? '0';
    const totalValue = optionalDecimalValue(data.net ?? data.totalholdingvalue);
    const marketValue = optionalDecimalValue(data.m2munrealized ?? data.holdingvalue);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash,
        buyingPower: optionalDecimalValue(data.buyingpower ?? data.availablecash),
        marketValue,
        totalValue,
        updatedAt: context.clock().toISOString(),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = await ensureSession(context.http, normalizeCredentials(context.credentials));
    const data = await angelRequest<unknown>(
      context.http,
      credentials,
      'GET',
      '/rest/secure/angelbroking/portfolio/v1/getPosition',
    );
    const rows = asArray(data);
    const now = context.clock().toISOString();
    const out: Position[] = [];
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const symbol = optionalString(r.tradingsymbol ?? r.symbol);
      if (symbol === null) continue;
      const qty = optionalDecimalValue(r.quantity ?? r.netqty);
      if (qty === null) continue;
      const avgPrice = optionalDecimalValue(r.averageprice ?? r.avgprice);
      const costBasis = avgPrice !== null ? (Number(qty) * Number(avgPrice)).toString() : null;
      out.push({
        id: optionalString(r.symboltoken) ?? symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(r.symbolname),
        assetClass: 'equity',
        currency: 'INR',
        quantity: qty,
        side: Number(qty) < 0 ? 'short' : 'long',
        price: optionalDecimalValue(r.ltp),
        averagePrice: avgPrice,
        costBasis,
        marketValue: optionalDecimalValue(r.marketvalue ?? r.pnl),
        unrealizedPnl: optionalDecimalValue(r.unrealised ?? r.pnl),
        asOf: now,
      });
    }
    Object.assign(context.credentials, credentials);
    return out;
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = await ensureSession(context.http, normalizeCredentials(context.credentials));
    const range = parseQueryRange(query);
    const limit = normalizeLimit(query?.limit, 100);
    const data = await angelRequest<unknown>(
      context.http,
      credentials,
      'GET',
      '/rest/secure/angelbroking/order/v1/getTradeBook',
    );
    const rows = asArray(data);
    const out: Transaction[] = [];
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const time = optionalIsoTimestamp(BROKER_ID, r.filltime ?? r.ordertime ?? r.updatetime, 'trade.time');
      if (time === null) continue;
      const side = optionalString(r.transactiontype ?? r.side)?.toLowerCase();
      const qty = optionalDecimalValue(r.filledqty ?? r.quantity);
      const price = optionalDecimalValue(r.fillprice ?? r.price);
      const amount =
        qty !== null && price !== null ? (Number(qty) * Number(price)).toString() : null;
      out.push({
        id: optionalString(r.orderid ?? r.uniqueorderid) ?? `angel-${out.length}`,
        accountId,
        brokerId: BROKER_ID,
        type: side === 'sell' || side === 's' ? 'sell' : 'buy',
        status: 'settled',
        symbol: optionalString(r.tradingsymbol ?? r.symbol),
        name: null,
        currency: 'INR',
        quantity: qty,
        price,
        costBasis: null,
        amount: side === 'sell' || side === 's' ? amount : amount !== null ? `-${amount}` : null,
        fee: optionalDecimalValue(r.brokerage),
        tradeDate: time,
        settlementDate: null,
        description: `Angel One trade ${r.orderid ?? ''}`.trim(),
      });
    }
    const filtered = out.filter((tx) => inRange(tx.tradeDate, range)).slice(0, limit);
    Object.assign(context.credentials, credentials);
    return sortTransactionsNewestFirst(filtered);
  }

  async getOrders(context: ConnectorContext, accountId: string, query?: OrderQuery): Promise<Order[]> {
    const credentials = await ensureSession(context.http, normalizeCredentials(context.credentials));
    const parsed = parseOrderQuery(query, context.clock());
    const data = await angelRequest<unknown>(
      context.http,
      credentials,
      'GET',
      '/rest/secure/angelbroking/order/v1/getOrderBook',
    );
    const rows = asArray(data);
    const orders: Order[] = [];
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const id = optionalString(r.orderid ?? r.uniqueorderid);
      if (id === null) continue;
      const symbol = optionalString(r.tradingsymbol ?? r.symbol);
      const qty = optionalDecimalValue(r.quantity);
      const side: OrderSide = optionalString(r.transactiontype)?.toLowerCase() === 'sell' ? 'sell' : 'buy';
      const type = orderType(optionalString(r.ordertype ?? r.producttype));
      const status = orderStatus(optionalString(r.status ?? r.orderstatus));
      const createdAt = optionalIsoTimestamp(BROKER_ID, r.ordertime ?? r.updatetime, 'order.time') ?? context.clock().toISOString();
      const leg: OrderLeg = {
        symbol,
        name: null,
        assetClass: 'equity',
        side,
        quantity: qty,
        filledQuantity: optionalDecimalValue(r.filledqty),
        averageFillPrice: optionalDecimalValue(r.averageprice),
        status,
      };
      orders.push({
        id,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: null,
        assetClass: 'equity',
        side,
        type,
        status,
        timeInForce: timeInForce(optionalString(r.validity)),
        currency: 'INR',
        quantity: qty,
        filledQuantity: optionalDecimalValue(r.filledqty),
        limitPrice: type === 'limit' ? optionalDecimalValue(r.price) : null,
        stopPrice: type === 'stop' ? optionalDecimalValue(r.triggerprice) : null,
        triggerPrice: optionalDecimalValue(r.triggerprice),
        averageFillPrice: optionalDecimalValue(r.averageprice),
        fee: null,
        createdAt,
        updatedAt: optionalIsoTimestamp(BROKER_ID, r.updatetime, 'order.updateTime'),
        submittedAt: createdAt,
        filledAt: null,
        cancelledAt: null,
        expiresAt: null,
        description: `Angel One order ${id}`,
        legs: [leg],
      });
    }
    Object.assign(context.credentials, credentials);
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // JWT expires at midnight; user logs out via platform.
  }
}
