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

const BROKER_ID = 'IG';

type IgEnvironment = 'live' | 'demo';

type IgCredentials = Credentials & {
  apiKey: string;
  username: string;
  password: string;
  environment?: IgEnvironment;
  cst?: string;
  securityToken?: string;
  accountId?: string;
};

function normalizeCredentials(input: Credentials): IgCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';
  if (apiKey.length === 0 || username.length === 0 || password.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'IG credentials require apiKey, username and password.', {
      brokerId: BROKER_ID,
    });
  }
  const envRaw = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (envRaw !== 'live' && envRaw !== 'demo') {
    throw new OpenBrokerError('INVALID_INPUT', 'IG environment must be live or demo.', { brokerId: BROKER_ID });
  }
  const environment: IgEnvironment = envRaw === 'demo' ? 'demo' : 'live';
  const result: IgCredentials = {
    apiKey,
    username,
    password,
    environment,
  };
  if (typeof input.cst === 'string') result.cst = input.cst;
  if (typeof input.securityToken === 'string') result.securityToken = input.securityToken;
  if (typeof input.accountId === 'string') result.accountId = input.accountId;
  return result;
}

function baseUrl(credentials: IgCredentials): string {
  return credentials.environment === 'demo'
    ? 'https://demo-api.ig.com/gateway/deal'
    : 'https://api.ig.com/gateway/deal';
}

async function igRequest<T>(
  http: HttpClient,
  credentials: IgCredentials,
  method: 'GET' | 'POST',
  path: string,
  options?: { body?: unknown; query?: Record<string, string | number | undefined> },
): Promise<{ data: T; headers: Record<string, string> }> {
  const headers: Record<string, string> = {
    'X-IG-API-KEY': credentials.apiKey,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Version: '2',
  };
  if (credentials.cst) headers.CST = credentials.cst;
  if (credentials.securityToken) headers['X-SECURITY-TOKEN'] = credentials.securityToken;
  if (credentials.accountId) headers['IG-ACCOUNT-ID'] = credentials.accountId;
  const res = await http.request<T>({
    method,
    url: `${baseUrl(credentials)}${path}`,
    headers,
    ...(options?.body !== undefined ? { body: options.body } : {}),
    ...(options?.query !== undefined ? { query: options.query } : {}),
  });
  if (res.status < 200 || res.status >= 300) {
    throw new OpenBrokerError('BROKER_ERROR', `IG request failed with status ${res.status}.`, {
      brokerId: BROKER_ID,
    });
  }
  const responseHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(res.headers ?? {})) responseHeaders[k.toLowerCase()] = String(v);
  return { data: res.data as T, headers: responseHeaders };
}

async function ensureSession(
  http: HttpClient,
  credentials: IgCredentials,
): Promise<IgCredentials> {
  if (credentials.cst && credentials.securityToken) return credentials;
  const { headers } = await igRequest<unknown>(http, credentials, 'POST', '/session', {
    body: { identifier: credentials.username, password: credentials.password },
  });
  const cst = headers['cst'] ?? headers['cst '];
  const securityToken = headers['x-security-token'];
  if (!cst || !securityToken) {
    throw new OpenBrokerError('AUTH_FAILED', 'IG session did not return CST or X-SECURITY-TOKEN.', {
      brokerId: BROKER_ID,
    });
  }
  credentials.cst = cst;
  credentials.securityToken = securityToken;
  return credentials;
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('fill')) return 'filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('open') || text.includes('working')) return 'open';
  if (text.includes('expire')) return 'expired';
  if (text.includes('reject')) return 'rejected';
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
  if (text.includes('gtd')) return 'gtd';
  if (text.includes('ioc')) return 'ioc';
  if (text.includes('fok')) return 'fok';
  if (text.includes('day')) return 'day';
  return 'other';
}

export class IgConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'IG',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://labs.ig.com/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'IG uses API key + username/password session.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await ensureSession(request.http, credentials);
    const { data } = await igRequest<{ accounts?: Array<unknown> }>(
      request.http,
      credentials,
      'GET',
      '/accounts',
    );
    const count = Array.isArray(data.accounts) ? data.accounts.length : 0;
    return { status: 'connected', credentials, accountCount: count };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = await ensureSession(context.http, normalizeCredentials(context.credentials));
    const { data } = await igRequest<{ accounts?: Array<Record<string, unknown>> }>(
      context.http,
      credentials,
      'GET',
      '/accounts',
    );
    const out: Account[] = [];
    for (const row of data.accounts ?? []) {
      const id = optionalString(row.accountId);
      if (id === null) continue;
      const balance = (row.balance as Record<string, unknown> | undefined) ?? {};
      out.push({
        id,
        brokerId: BROKER_ID,
        name: optionalString(row.accountName) ?? `IG account ${id}`,
        type: (optionalString(row.accountType)?.toLowerCase() as Account['type']) ?? 'margin',
        currency: optionalString(balance.currency) ?? optionalString(row.currency) ?? 'USD',
        isDemo: credentials.environment === 'demo',
        status: 'active',
      });
    }
    Object.assign(context.credentials, credentials);
    return out;
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = await ensureSession(context.http, normalizeCredentials(context.credentials));
    const { data } = await igRequest<{ accounts?: Array<Record<string, unknown>> }>(
      context.http,
      credentials,
      'GET',
      '/accounts',
    );
    const row = (data.accounts ?? []).find((a) => optionalString(a.accountId) === accountId);
    const balance = (row?.balance as Record<string, unknown> | undefined) ?? {};
    const cash = optionalDecimalValue(balance.available) ?? optionalDecimalValue(balance.balance) ?? '0';
    const totalValue = optionalDecimalValue(balance.balance);
    const marketValue = optionalDecimalValue(row?.profitLoss);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(balance.currency) ?? 'USD',
        cash,
        buyingPower: optionalDecimalValue(balance.available),
        marketValue,
        totalValue,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'IG account available balance.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = await ensureSession(context.http, normalizeCredentials(context.credentials));
    if (credentials.accountId !== accountId) credentials.accountId = accountId;
    const { data } = await igRequest<{ positions?: Array<Record<string, unknown>> }>(
      context.http,
      credentials,
      'GET',
      '/positions',
    );
    const now = context.clock().toISOString();
    const out: Position[] = [];
    for (const row of data.positions ?? []) {
      const market = (row.market as Record<string, unknown> | undefined) ?? {};
      const position = (row.position as Record<string, unknown> | undefined) ?? {};
      const epic = optionalString(market.epic);
      const size = optionalDecimalValue(position.size);
      if (epic === null || size === null) continue;
      const direction = optionalString(position.direction)?.toLowerCase();
      const side: 'long' | 'short' = direction === 'sell' || direction === 'short' ? 'short' : 'long';
      const avgPrice = optionalDecimalValue(position.level);
      const costBasis = avgPrice !== null ? (Number(size) * Number(avgPrice)).toString() : null;
      out.push({
        id: optionalString(position.dealId) ?? epic,
        accountId,
        brokerId: BROKER_ID,
        symbol: epic,
        name: optionalString(market.instrumentName),
        assetClass: 'other',
        currency: optionalString(position.currency) ?? 'USD',
        quantity: size,
        side,
        price: optionalDecimalValue(market.bid),
        averagePrice: avgPrice,
        costBasis,
        marketValue: optionalDecimalValue(row.profitLoss),
        unrealizedPnl: optionalDecimalValue(row.profitLoss),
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
    if (credentials.accountId !== accountId) credentials.accountId = accountId;
    const range = parseQueryRange(query);
    const limit = normalizeLimit(query?.limit, 100);
    const { data } = await igRequest<{ transactions?: Array<Record<string, unknown>> }>(
      context.http,
      credentials,
      'GET',
      '/history/transactions/ALL/DEAL',
    );
    const out: Transaction[] = [];
    for (const row of asArray(data.transactions ?? data)) {
      const r = row as Record<string, unknown>;
      const date = optionalIsoTimestamp(BROKER_ID, r.dateUtc ?? r.date, 'transaction.date');
      if (date === null) continue;
      const size = optionalString(r.size);
      const direction = size?.startsWith('-') ? 'sell' : 'buy';
      out.push({
        id: optionalString(r.reference) ?? `ig-${out.length}`,
        accountId,
        brokerId: BROKER_ID,
        type: r.transactionType?.toString().toLowerCase().includes('deposit')
          ? 'deposit'
          : r.transactionType?.toString().toLowerCase().includes('withdraw')
            ? 'withdrawal'
            : direction === 'sell'
              ? 'sell'
              : 'buy',
        status: 'settled',
        symbol: optionalString(r.instrumentName),
        name: optionalString(r.instrumentName),
        currency: optionalString(r.currency) ?? 'USD',
        quantity: size ? size.replace(/^[+-]/, '') : null,
        price: optionalDecimalValue(r.openLevel),
        costBasis: null,
        amount: optionalDecimalValue(r.profitAndLoss),
        fee: null,
        tradeDate: date,
        settlementDate: null,
        description: `${r.transactionType ?? 'transaction'}`,
      });
    }
    const filtered = out.filter((tx) => inRange(tx.tradeDate, range)).slice(0, limit);
    Object.assign(context.credentials, credentials);
    return sortTransactionsNewestFirst(filtered);
  }

  async getOrders(context: ConnectorContext, accountId: string, query?: OrderQuery): Promise<Order[]> {
    const credentials = await ensureSession(context.http, normalizeCredentials(context.credentials));
    if (credentials.accountId !== accountId) credentials.accountId = accountId;
    const parsed = parseOrderQuery(query, context.clock());
    const { data } = await igRequest<{ workingOrders?: Array<Record<string, unknown>> }>(
      context.http,
      credentials,
      'GET',
      '/working-orders',
    );
    const orders: Order[] = [];
    for (const row of data.workingOrders ?? []) {
      const market = (row.marketData as Record<string, unknown> | undefined) ?? {};
      const wo = (row.workingOrderData as Record<string, unknown> | undefined) ?? row;
      const id = optionalString(wo.dealId) ?? optionalString(wo.orderId);
      if (id === null) continue;
      const epic = optionalString(market.epic) ?? optionalString(wo.epic);
      const size = optionalDecimalValue(wo.orderSize);
      const side: OrderSide = optionalString(wo.direction)?.toLowerCase() === 'sell' ? 'sell' : 'buy';
      const type = orderType(optionalString(wo.orderType));
      const createdAt = context.clock().toISOString();
      const leg: OrderLeg = {
        symbol: epic,
        name: optionalString(market.instrumentName),
        assetClass: 'other',
        side,
        quantity: size,
        filledQuantity: null,
        averageFillPrice: null,
        status: 'open',
      };
      orders.push({
        id,
        accountId,
        brokerId: BROKER_ID,
        symbol: epic,
        name: optionalString(market.instrumentName),
        assetClass: 'other',
        side,
        type,
        status: 'open',
        timeInForce: timeInForce(optionalString(wo.timeInForce)),
        currency: optionalString(wo.currencyCode) ?? 'USD',
        quantity: size,
        filledQuantity: null,
        limitPrice: type === 'limit' ? optionalDecimalValue(wo.limitLevel) : null,
        stopPrice: type === 'stop' ? optionalDecimalValue(wo.stopLevel) : null,
        triggerPrice: null,
        averageFillPrice: null,
        fee: null,
        createdAt,
        updatedAt: null,
        submittedAt: createdAt,
        filledAt: null,
        cancelledAt: null,
        expiresAt: null,
        description: `IG working order ${id}`,
        legs: [leg],
      });
    }
    Object.assign(context.credentials, credentials);
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Session tokens expire; user revokes via platform.
  }
}

export { IgConnector as IGConnector };
