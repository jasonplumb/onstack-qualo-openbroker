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

const BROKER_ID = 'KIWOOM';

type KiwoomEnvironment = 'live' | 'mock';

type KiwoomCredentials = Credentials & {
  appKey: string;
  appSecret: string;
  environment?: KiwoomEnvironment;
  accessToken?: string;
};

function normalizeCredentials(input: Credentials): KiwoomCredentials {
  const appKey = typeof input.appKey === 'string' ? input.appKey.trim() : '';
  const appSecret = typeof input.appSecret === 'string' ? input.appSecret.trim() : '';
  if (appKey.length === 0 || appSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Kiwoom credentials require appKey and appSecret.', {
      brokerId: BROKER_ID,
    });
  }
  const envRaw = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (envRaw !== 'live' && envRaw !== 'mock' && envRaw !== 'demo' && envRaw !== 'practice') {
    throw new OpenBrokerError('INVALID_INPUT', 'Kiwoom environment must be live or mock.', {
      brokerId: BROKER_ID,
    });
  }
  const environment: KiwoomEnvironment =
    envRaw === 'mock' || envRaw === 'demo' || envRaw === 'practice' ? 'mock' : 'live';
  const result: KiwoomCredentials = {
    appKey,
    appSecret,
    environment,
  };
  if (typeof input.accessToken === 'string') result.accessToken = input.accessToken;
  return result;
}

function baseUrl(credentials: KiwoomCredentials): string {
  return credentials.environment === 'mock' ? 'https://mockapi.kiwoom.com' : 'https://api.kiwoom.com';
}

async function kiwoomToken(
  http: HttpClient,
  credentials: KiwoomCredentials,
): Promise<string> {
  if (credentials.accessToken) return credentials.accessToken;
  const res = await http.request<{ access_token?: string; token?: string }>({
    method: 'POST',
    url: `${baseUrl(credentials)}/oauth2/token`,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: {
      grant_type: 'client_credentials',
      appkey: credentials.appKey,
      secretkey: credentials.appSecret,
    },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new OpenBrokerError('AUTH_FAILED', `Kiwoom token request failed with status ${res.status}.`, {
      brokerId: BROKER_ID,
    });
  }
  const token = res.data?.access_token ?? res.data?.token;
  if (typeof token !== 'string' || token.length === 0) {
    throw new OpenBrokerError('AUTH_FAILED', 'Kiwoom did not return an access token.', {
      brokerId: BROKER_ID,
    });
  }
  credentials.accessToken = token;
  return token;
}

async function kiwoomPost<T>(
  http: HttpClient,
  credentials: KiwoomCredentials,
  path: string,
  apiId: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const token = await kiwoomToken(http, credentials);
  const res = await http.request<T>({
    method: 'POST',
    url: `${baseUrl(credentials)}${path}`,
    headers: {
      'Content-Type': 'application/json;charset=UTF-8',
      Accept: 'application/json',
      authorization: `Bearer ${token}`,
      'api-id': apiId,
    },
    body,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new OpenBrokerError('BROKER_ERROR', `Kiwoom request failed with status ${res.status}.`, {
      brokerId: BROKER_ID,
    });
  }
  return res.data as T;
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('체결') || text.includes('fill') || text.includes('exec')) return 'filled';
  if (text.includes('취소') || text.includes('cancel')) return 'cancelled';
  if (text.includes('접수') || text.includes('open') || text.includes('pending')) return 'open';
  if (text.includes('거부') || text.includes('reject')) return 'rejected';
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('시장') || text.includes('market')) return 'market';
  if (text.includes('지정') || text.includes('limit')) return 'limit';
  if (text.includes('stop')) return 'stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('gtc')) return 'gtc';
  if (text.includes('day') || text.includes('당일')) return 'day';
  return 'other';
}

function transactionType(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('매수') || text.includes('buy')) return 'buy';
  if (text.includes('매도') || text.includes('sell')) return 'sell';
  if (text.includes('입금') || text.includes('deposit')) return 'deposit';
  if (text.includes('출금') || text.includes('withdraw')) return 'withdrawal';
  if (text.includes('배당') || text.includes('dividend')) return 'dividend';
  if (text.includes('이자') || text.includes('interest')) return 'interest';
  if (text.includes('수수료') || text.includes('fee')) return 'fee';
  return 'other';
}

export class KiwoomConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Kiwoom',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://openapi.kiwoom.com/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Kiwoom uses app key + secret.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await kiwoomToken(request.http, credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = await (async () => {
      const c = normalizeCredentials(context.credentials);
      await kiwoomToken(context.http, c);
      return c;
    })();
    const accountId = (context.credentials as Record<string, unknown>).accountId;
    const id = typeof accountId === 'string' && accountId.length > 0 ? accountId : 'kiwoom-account';
    Object.assign(context.credentials, credentials);
    return [
      {
        id,
        brokerId: BROKER_ID,
        name: `Kiwoom account ${id}`,
        type: 'margin',
        currency: 'KRW',
        isDemo: credentials.environment === 'mock',
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    await kiwoomToken(context.http, credentials);
    const data = await kiwoomPost<Record<string, unknown>>(
      context.http,
      credentials,
      '/api/dostk/acnt',
      'kt00018',
      { qry_tp: '1', dmst_stex_tp: 'KRX' },
    );
    const rows = asArray(data.acnt_evlt_remn_indv_tot ?? data.output ?? data);
    let cash = '0';
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const rmnd = optionalDecimalValue(r.rmnd_qty ?? r.cash ?? r.d2_entra);
      if (rmnd !== null) cash = (Number(cash) + Number(rmnd)).toString();
    }
    const summary = data as Record<string, unknown>;
    const totalValue = optionalDecimalValue(summary.tot_evlt_amt ?? summary.total ?? null);
    const marketValue = optionalDecimalValue(summary.evlt_amt ?? null);
    Object.assign(context.credentials, credentials);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'KRW',
        cash,
        buyingPower: optionalDecimalValue(summary.ord_alow_amt ?? null),
        marketValue,
        totalValue,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Kiwoom account evaluation balance.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    await kiwoomToken(context.http, credentials);
    const data = await kiwoomPost<Record<string, unknown>>(
      context.http,
      credentials,
      '/api/dostk/acnt',
      'kt00018',
      { qry_tp: '2', dmst_stex_tp: 'KRX' },
    );
    const rows = asArray(data.acnt_evlt_remn_indv_tot ?? data.output ?? data);
    const now = context.clock().toISOString();
    const out: Position[] = [];
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const symbol = optionalString(r.stk_cd ?? r.symbol);
      if (symbol === null) continue;
      const qty = optionalDecimalValue(r.rmnd_qty ?? r.quantity);
      if (qty === null) continue;
      const avgPrice = optionalDecimalValue(r.pur_pric ?? r.avg_price);
      const costBasis = avgPrice !== null ? (Number(qty) * Number(avgPrice)).toString() : null;
      out.push({
        id: symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(r.stk_nm ?? r.name),
        assetClass: 'equity',
        currency: 'KRW',
        quantity: qty,
        side: Number(qty) < 0 ? 'short' : 'long',
        price: optionalDecimalValue(r.cur_prc ?? r.price),
        averagePrice: avgPrice,
        costBasis,
        marketValue: optionalDecimalValue(r.evlt_amt ?? r.market_value),
        unrealizedPnl: optionalDecimalValue(r.evltv_prft ?? r.unrealized_pnl),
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
    const credentials = normalizeCredentials(context.credentials);
    await kiwoomToken(context.http, credentials);
    const range = parseQueryRange(query);
    const limit = normalizeLimit(query?.limit, 100);
    const data = await kiwoomPost<Record<string, unknown>>(
      context.http,
      credentials,
      '/api/dostk/acnt',
      'ka10076',
      { qry_tp: '0', sell_tp: '0', stk_cd: '', ord_no: '', stex_tp: '0' },
    );
    const rows = asArray(data.cntr ?? data.output ?? data);
    const out: Transaction[] = [];
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const time = optionalIsoTimestamp(
        BROKER_ID,
        r.cntr_tm ?? r.time ?? r.ord_dt,
        'transaction.time',
      );
      if (time === null) continue;
      const side = optionalString(r.io_tp_nm ?? r.side);
      const qty = optionalDecimalValue(r.cntr_qty ?? r.quantity);
      const price = optionalDecimalValue(r.cntr_pric ?? r.price);
      const amount = qty !== null && price !== null ? (Number(qty) * Number(price)).toString() : null;
      out.push({
        id: optionalString(r.ord_no) ?? `kiwoom-${out.length}`,
        accountId,
        brokerId: BROKER_ID,
        type: transactionType(side),
        status: 'settled',
        symbol: optionalString(r.stk_cd ?? r.symbol),
        name: optionalString(r.stk_nm ?? r.name),
        currency: 'KRW',
        quantity: qty,
        price,
        costBasis: null,
        amount:
          side?.toLowerCase().includes('매도') || side?.toLowerCase().includes('sell')
            ? amount
            : amount !== null
              ? `-${amount}`
              : null,
        fee: optionalDecimalValue(r.cmsn ?? r.fee),
        tradeDate: time,
        settlementDate: null,
        description: `Kiwoom fill ${r.ord_no ?? ''}`.trim(),
      });
    }
    const filtered = out.filter((tx) => inRange(tx.tradeDate, range)).slice(0, limit);
    Object.assign(context.credentials, credentials);
    return sortTransactionsNewestFirst(filtered);
  }

  async getOrders(context: ConnectorContext, accountId: string, query?: OrderQuery): Promise<Order[]> {
    const credentials = normalizeCredentials(context.credentials);
    await kiwoomToken(context.http, credentials);
    const parsed = parseOrderQuery(query, context.clock());
    const data = await kiwoomPost<Record<string, unknown>>(
      context.http,
      credentials,
      '/api/dostk/acnt',
      'ka10075',
      { all_stk_tp: '0', trde_tp: '0', stk_cd: '', stex_tp: '0' },
    );
    const rows = asArray(data.oso ?? data.output ?? data);
    const orders: Order[] = [];
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const id = optionalString(r.ord_no);
      if (id === null) continue;
      const symbol = optionalString(r.stk_cd);
      const qty = optionalDecimalValue(r.ord_qty ?? r.quantity);
      const side: OrderSide = optionalString(r.trde_tp ?? r.side)?.includes('매도') ? 'sell' : 'buy';
      const type = orderType(optionalString(r.ord_tp ?? r.type));
      const status = orderStatus(optionalString(r.ord_stt ?? r.status));
      const createdAt =
        optionalIsoTimestamp(BROKER_ID, r.ord_tm ?? r.ord_dt, 'order.time') ?? context.clock().toISOString();
      const leg: OrderLeg = {
        symbol,
        name: optionalString(r.stk_nm),
        assetClass: 'equity',
        side,
        quantity: qty,
        filledQuantity: optionalDecimalValue(r.cntr_qty),
        averageFillPrice: optionalDecimalValue(r.cntr_pric),
        status,
      };
      orders.push({
        id,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(r.stk_nm),
        assetClass: 'equity',
        side,
        type,
        status,
        timeInForce: timeInForce(optionalString(r.validity)),
        currency: 'KRW',
        quantity: qty,
        filledQuantity: optionalDecimalValue(r.cntr_qty),
        limitPrice: type === 'limit' ? optionalDecimalValue(r.ord_pric) : null,
        stopPrice: type === 'stop' ? optionalDecimalValue(r.stop_pric) : null,
        triggerPrice: optionalDecimalValue(r.trgr_pric),
        averageFillPrice: optionalDecimalValue(r.cntr_pric),
        fee: null,
        createdAt,
        updatedAt: null,
        submittedAt: createdAt,
        filledAt: null,
        cancelledAt: null,
        expiresAt: null,
        description: `Kiwoom order ${id}`,
        legs: [leg],
      });
    }
    Object.assign(context.credentials, credentials);
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Tokens expire; user revokes via platform.
  }
}
