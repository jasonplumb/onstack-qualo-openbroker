import { absDecimal, addDecimals, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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
  arrayAtKey,
  asArray,
  filterOrders,
  inRange,
  isoFromUnix,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireDecimalValue,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'MOOMOO';
const BASE_URL = 'https://webapi.moomoo.com';

type MoomooCredentials = Credentials & {
  accessToken: string;
  currency: string;
  market: string;
};

function normalizeCredentials(input: Credentials): MoomooCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'moomoo credentials require accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  const currency = (typeof input.currency === 'string' ? input.currency : 'USD').trim().toUpperCase() || 'USD';
  const market = (typeof input.market === 'string' ? input.market : 'US').trim().toUpperCase() || 'US';
  return { accessToken, currency, market };
}

function sanitize(text: string, credentials: MoomooCredentials): string {
  return text.split(credentials.accessToken).join('[redacted]').slice(0, 300);
}

async function moomooGet<T>(
  http: HttpClient,
  credentials: MoomooCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const response = await requestJson<Record<string, unknown>>(
    http,
    { url: `${BASE_URL}${path}`, query, headers: { authorization: `Bearer ${credentials.accessToken}` } },
    BROKER_ID,
    [credentials.accessToken],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'moomoo returned no response data.', {
      brokerId: BROKER_ID,
    });
  }
  if (response.s !== 'ok') {
    const errcode = optionalDecimalValue(response.errcode);
    const rawMessage = optionalString(response.errmsg) ?? 'moomoo rejected the request.';
    const message = sanitize(rawMessage, credentials);
    if (errcode === '-12006' || errcode === '-12102') {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { brokerCode: errcode } });
    }
    if (errcode === '-12009') {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { brokerCode: errcode } });
    }
    if (errcode === '-12011') {
      throw new OpenBrokerError('RATE_LIMITED', message, {
        brokerId: BROKER_ID,
        retryable: true,
        details: { brokerCode: errcode },
      });
    }
    if (errcode === '-12301') {
      throw new OpenBrokerError('BROKER_UNAVAILABLE', message, {
        brokerId: BROKER_ID,
        retryable: true,
        details: { brokerCode: errcode },
      });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { brokerCode: errcode } });
  }
  return (response.d ?? {}) as T;
}

function moomooAssetClass(raw: string | null): AssetClass {
  switch (raw?.toUpperCase()) {
    case 'STOCK':
      return 'equity';
    case 'ETF':
      return 'etf';
    case 'OPTION':
    case 'WARRANT':
      return 'option';
    case 'CRYPTO':
      return 'crypto';
    case 'FUTURES':
      return 'other';
    default:
      return 'other';
  }
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('PART') || text === 'FILLED_PART') return 'partially_filled';
  if (text.includes('FILLED_ALL') || text === 'FILLED') return 'filled';
  if (text.includes('CANCEL') || text.includes('DISABLED') || text.includes('DELETED')) return 'cancelled';
  if (text.includes('FAIL') || text.includes('REJECT')) return 'rejected';
  if (text.includes('TIMEOUT') || text.includes('EXPIRED')) return 'expired';
  if (text.includes('SUBMIT') || text.includes('WAITING') || text.includes('OPEN')) return 'open';
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toUpperCase() ?? '';
  if (text === 'MARKET') return 'market';
  if (text === 'LIMIT') return 'limit';
  if (text.includes('STOP_LIMIT') || text.includes('STOPLIMIT')) return 'stop_limit';
  if (text.includes('STOP')) return 'stop';
  if (text.includes('TRAIL')) return 'trailing_stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  switch (raw?.toUpperCase()) {
    case 'DAY':
      return 'day';
    case 'GTC':
      return 'gtc';
    case 'GTD':
      return 'gtd';
    case 'IOC':
      return 'ioc';
    case 'FOK':
      return 'fok';
    default:
      return 'other';
  }
}

function transactionType(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('buy')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('deposit') || text.includes('in')) return 'deposit';
  if (text.includes('withdraw') || text.includes('out')) return 'withdrawal';
  if (text.includes('fee') || text.includes('commission') || text.includes('tax')) return 'fee';
  if (text.includes('interest')) return 'interest';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  return 'other';
}

function parseMoomooCashTime(value: string): string {
  const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (match !== null) {
    return `${match[3]}-${match[1]}-${match[2]}T${match[4]}:${match[5]}:${match[6]}.000Z`;
  }
  return requireIsoTimestamp(BROKER_ID, value, 'cash_log.created_time');
}

function microTime(ms: number): string {
  return String(Math.floor(ms * 1000));
}

interface MoomooOrderRow {
  order_id?: string;
  code?: string;
  stock_name?: string;
  security_type?: string;
  side?: string;
  order_type?: string;
  order_status?: string;
  qty?: string;
  dealt_qty?: string;
  price?: string;
  aux_price?: string;
  dealt_avg_price?: string;
  currency?: string;
  create_time?: number;
  updated_time?: number;
  time_in_force?: string;
  last_err_msg?: string;
}

function mapOrder(
  row: MoomooOrderRow,
  accountId: string,
  credentials: MoomooCredentials,
  clock: () => Date,
): Order {
  const id = requireString(BROKER_ID, row.order_id, 'order.order_id');
  const symbol = requireString(BROKER_ID, row.code, 'order.code');
  const rawSide = optionalString(row.side)?.toUpperCase();
  const side: OrderSide = rawSide === 'SELL' ? 'sell' : 'buy';
  const rawType = optionalString(row.order_type);
  const type = orderType(rawType);
  const rawStatus = optionalString(row.order_status);
  const status = orderStatus(rawStatus);
  const rawTif = optionalString(row.time_in_force);
  const tif = timeInForce(rawTif);
  const quantity = optionalDecimalValue(row.qty);
  const filledQuantity = optionalDecimalValue(row.dealt_qty);
  const price = optionalDecimalValue(row.price);
  const limitPrice = type === 'limit' || type === 'stop_limit' ? price : null;
  const stopPrice = type === 'stop' || type === 'stop_limit' ? optionalDecimalValue(row.aux_price) : null;
  const averageFillPrice = optionalDecimalValue(row.dealt_avg_price);
  const currency = optionalString(row.currency) ?? credentials.currency;
  const name = optionalString(row.stock_name);
  const rawCreate = isoFromUnix(row.create_time, 'us') ?? clock().toISOString();
  const updatedAt = isoFromUnix(row.updated_time, 'us');
  const assetClassValue = moomooAssetClass(optionalString(row.security_type));
  const leg: OrderLeg = {
    symbol,
    name,
    assetClass: assetClassValue,
    side,
    quantity,
    filledQuantity,
    averageFillPrice,
    status,
  };
  return {
    id,
    accountId,
    brokerId: BROKER_ID,
    symbol,
    name,
    assetClass: assetClassValue,
    side,
    type,
    status,
    timeInForce: tif,
    currency,
    quantity,
    filledQuantity,
    limitPrice,
    stopPrice,
    triggerPrice: optionalDecimalValue(row.aux_price),
    averageFillPrice,
    fee: null,
    createdAt: rawCreate,
    updatedAt,
    submittedAt: rawCreate,
    filledAt: status === 'filled' ? updatedAt ?? rawCreate : null,
    cancelledAt: status === 'cancelled' ? updatedAt : null,
    expiresAt: null,
    description: optionalString(row.last_err_msg) ?? `moomoo ${type} ${side} order for ${symbol}`,
    legs: [leg],
    fieldNotes: notes({
      name: name === null ? 'moomoo order did not include stock_name.' : undefined,
      assetClass:
        optionalString(row.security_type) === null
          ? 'moomoo order did not include security_type.'
          : assetClassValue === 'other'
            ? `moomoo security_type ${optionalString(row.security_type)} is not mapped to a specific asset class.`
            : undefined,
      quantity: quantity === null ? 'moomoo order did not include qty.' : undefined,
      filledQuantity: filledQuantity === null ? 'moomoo order did not include dealt_qty.' : undefined,
      limitPrice: limitPrice === null ? 'No limit price was reported for this order.' : undefined,
      stopPrice: stopPrice === null ? 'No stop price was reported for this order.' : undefined,
      triggerPrice: row.aux_price === undefined ? 'moomoo order did not include aux_price.' : 'Reported aux_price.',
      averageFillPrice:
        averageFillPrice === null ? 'moomoo order did not include dealt_avg_price.' : 'Reported dealt_avg_price.',
      fee: 'moomoo order payloads do not include a separate fee in this mapping.',
      updatedAt: updatedAt === null ? 'moomoo order did not include updated_time.' : 'Reported updated_time.',
      filledAt: status === 'filled' ? 'The update time is used as filledAt.' : 'Order is not filled.',
      cancelledAt: status === 'cancelled' ? 'The update time is used as cancelledAt.' : 'Order is not cancelled.',
      expiresAt: 'moomoo order payloads do not include an expiry timestamp in this mapping.',
      timeInForce:
        tif === 'other' && rawTif !== null
          ? `moomoo time_in_force ${rawTif} is not mapped to a normalized value.`
          : undefined,
      type:
        type === 'other' && rawType !== null
          ? `moomoo order_type ${rawType} is not mapped to a more specific order type.`
          : undefined,
      status:
        status === 'unknown' && rawStatus !== null
          ? `moomoo order_status ${rawStatus} is not mapped to a normalized status.`
          : undefined,
    }),
  };
}

/**
 * moomoo OpenAPI connector, read only.
 * Uses an OAuth 2.1 access token with trade:read scope. Real accounts only.
 */
export class MoomooConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'moomoo',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://open.moomoo.com/api/overview/getting-started',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'moomoo uses an OAuth access token passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const data = await moomooGet<{ accounts?: unknown[] }>(
      request.http,
      credentials,
      '/api/v1.0/accounts/authorized_trd_accs',
    );
    return {
      status: 'connected',
      credentials,
      accountCount: arrayAtKey(data, 'accounts').length,
    };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await moomooGet<{ accounts?: unknown[] }>(
      context.http,
      credentials,
      '/api/v1.0/accounts/authorized_trd_accs',
    );
    return arrayAtKey(data, 'accounts').map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const id = optionalString(row.account_id_str) ?? String(requireDecimalValue(BROKER_ID, row.account_id, 'account.account_id'));
      const rawType = optionalString(row.acc_type)?.toLowerCase() ?? '';
      const type = rawType.includes('margin') ? 'margin' : rawType.includes('cash') ? 'cash' : 'individual';
      return {
        id,
        brokerId: BROKER_ID,
        name: optionalString(row.display_name) ?? `moomoo ${optionalString(row.acc_type) ?? 'account'} ${id}`,
        type,
        currency: optionalString(row.currency) ?? credentials.currency,
        isDemo: false,
        status: 'active' as const,
      };
    });
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await moomooGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/api/v1.0/accounts/${encodeURIComponent(accountId)}/funds`,
      { currency: credentials.currency },
    );
    const currency = optionalString(data.currency) ?? credentials.currency;
    const cash = optionalDecimalValue(data.cash) ?? '0';
    const marketValue = optionalDecimalValue(data.market_val);
    const totalValue = optionalDecimalValue(data.total_assets);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: optionalDecimalValue(data.power),
        marketValue,
        totalValue,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: data.cash === undefined ? 'moomoo did not return cash.' : 'Reported cash.',
          buyingPower: data.power === undefined ? 'moomoo did not return power.' : 'Reported power as buyingPower.',
          marketValue: marketValue === null ? 'moomoo did not return market_val.' : 'Reported market_val.',
          totalValue: totalValue === null ? 'moomoo did not return total_assets.' : 'Reported total_assets.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await moomooGet<unknown>(
      context.http,
      credentials,
      `/api/v1.0/accounts/${encodeURIComponent(accountId)}/positions`,
    );
    const now = context.clock().toISOString();
    return asArray(data).map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const symbol = requireString(BROKER_ID, row.code, 'position.code');
      const name = optionalString(row.stock_name);
      const rawQty = requireDecimalValue(BROKER_ID, row.qty, 'position.qty');
      const quantity = absDecimal(rawQty);
      const side: 'long' | 'short' =
        optionalString(row.position_side)?.toUpperCase() === 'SHORT' || rawQty.trim().startsWith('-')
          ? 'short'
          : 'long';
      const currency = optionalString(row.currency) ?? credentials.currency;
      const price = optionalDecimalValue(row.nominal_price);
      const averagePrice = optionalDecimalValue(row.cost_price);
      const marketValue = optionalDecimalValue(row.market_val);
      const unrealizedPnl = optionalDecimalValue(row.pl_val) ?? optionalDecimalValue(row.unrealized_pl);
      const costBasis =
        averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      const assetClassValue = moomooAssetClass(optionalString(row.security_type));
      return {
        id: optionalString(row.position_id) ?? symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name,
        assetClass: assetClassValue,
        currency,
        quantity,
        side,
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl,
        asOf: isoFromUnix(row.open_time, 's') ?? now,
        fieldNotes: notes({
          name: name === null ? 'moomoo position did not include stock_name.' : undefined,
          assetClass:
            optionalString(row.security_type) === null
              ? 'moomoo position did not include security_type.'
              : assetClassValue === 'other'
                ? `moomoo security_type ${optionalString(row.security_type)} is not mapped to a specific asset class.`
                : undefined,
          price: price === null ? 'moomoo position did not include nominal_price.' : 'Reported nominal_price.',
          averagePrice: averagePrice === null ? 'moomoo position did not include cost_price.' : 'Reported cost_price.',
          costBasis:
            costBasis === null
              ? 'moomoo position did not include cost_price, so costBasis cannot be derived.'
              : 'Derived as cost_price × qty.',
          marketValue: marketValue === null ? 'moomoo position did not include market_val.' : 'Reported market_val.',
          unrealizedPnl:
            unrealizedPnl === null ? 'moomoo position did not include pl_val.' : 'Reported pl_val.',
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
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const nowMs = context.clock().getTime();
    const fromMs = range.fromMs ?? nowMs - 30 * 86_400_000;
    const toMs = range.toMs ?? nowMs;
    const output: Transaction[] = [];

    let fillFlag: string | undefined;
    const seenFillFlags = new Set<string>();
    for (let page = 0; page < maxPages; page += 1) {
      const data = await moomooGet<Record<string, unknown>>(
        context.http,
        credentials,
        `/api/v1.0/accounts/${encodeURIComponent(accountId)}/fills_history`,
        {
          trd_market: credentials.market,
          start: microTime(fromMs),
          end: microTime(toMs),
          page_size: 50,
          page_flag: fillFlag,
        },
      );
      const fills = arrayAtKey(data, 'order_fills');
      for (const item of fills) {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        const dealId = requireString(BROKER_ID, row.deal_id, 'fill.deal_id');
        const sideRaw = optionalString(row.trd_side)?.toUpperCase();
        const type: 'buy' | 'sell' = sideRaw === 'SELL' ? 'sell' : 'buy';
        const symbol = requireString(BROKER_ID, row.code, 'fill.code');
        const quantity = absDecimal(requireDecimalValue(BROKER_ID, row.qty, 'fill.qty'));
        const price = optionalDecimalValue(row.price);
        const gross = price === null ? null : multiplyDecimals(price, quantity);
        const amount = gross === null ? null : type === 'buy' ? subtractDecimals('0', gross) : gross;
        const tradeDate =
          isoFromUnix(row.create_time, 'us') ??
          isoFromUnix(row.updated_time, 'us') ??
          context.clock().toISOString();
        const name = optionalString(row.stock_name);
        output.push({
          id: `moomoo-fill-${dealId}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol,
          name,
          currency: credentials.currency,
          quantity,
          price,
          costBasis: null,
          amount,
          fee: null,
          tradeDate,
          settlementDate: null,
          description: `moomoo ${type} ${quantity} ${symbol}`,
          fieldNotes: notes({
            name: name === null ? 'moomoo fill did not include stock_name.' : undefined,
            currency: 'moomoo fill rows do not include currency; the account display currency is used.',
            costBasis: 'moomoo fills do not report cost basis.',
            amount:
              amount === null
                ? 'moomoo fill did not include price.'
                : 'Derived as price × quantity, signed by side.',
            fee: 'moomoo fills do not report a separate fee in this mapping.',
            settlementDate: 'moomoo fills do not report a settlement date.',
          }),
        });
      }
      const nextFlag = optionalString(data.page_flag);
      if (data.completed === true || nextFlag === null || seenFillFlags.has(nextFlag)) break;
      seenFillFlags.add(nextFlag);
      fillFlag = nextFlag;
    }

    let cashFlag: string | undefined;
    const seenCashFlags = new Set<string>();
    for (let page = 0; page < maxPages; page += 1) {
      const data = await moomooGet<Record<string, unknown>>(
        context.http,
        credentials,
        `/api/v1.0/accounts/${encodeURIComponent(accountId)}/cash_logs`,
        {
          begin_time: microTime(fromMs),
          end_time: microTime(toMs),
          page_size: 20,
          page_flag: cashFlag,
        },
      );
      const logs = arrayAtKey(data, 'cash_logs');
      for (const item of logs) {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        const transactionName = optionalString(row.transaction_name) ?? 'Cash movement';
        if (/stock\s+(buy|sell)\s+executed/i.test(transactionName)) continue;
        const createdRaw = optionalString(row.created_time);
        if (createdRaw === null) continue;
        const tradeDate = parseMoomooCashTime(createdRaw);
        const type = transactionType(transactionName);
        const amount = optionalDecimalValue(row.cash_change);
        const symbol = optionalString(row.symbol);
        const name = optionalString(row.stock_name);
        output.push({
          id: `moomoo-cash-${tradeDate}-${transactionName}-${symbol ?? 'cash'}-${output.length}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol,
          name,
          currency: credentials.currency,
          quantity: null,
          price: null,
          costBasis: null,
          amount,
          fee: null,
          tradeDate,
          settlementDate: null,
          description: transactionName,
          fieldNotes: notes({
            symbol: symbol === null ? 'moomoo cash log did not include a symbol.' : undefined,
            name: name === null ? 'moomoo cash log did not include a stock name.' : undefined,
            quantity: 'Not applicable to a cash log entry.',
            price: 'Not applicable to a cash log entry.',
            costBasis: 'Not applicable to a cash log entry.',
            amount: amount === null ? 'moomoo cash log did not include cash_change.' : 'Reported cash_change.',
            fee: 'moomoo cash logs do not report a separate fee field.',
            settlementDate: 'moomoo cash logs do not report a settlement date.',
            tradeDate: 'moomoo cash log created_time has no timezone; UTC is used.',
            type:
              type === 'other'
                ? `moomoo cash log ${transactionName} is not mapped to a more specific type.`
                : undefined,
            currency: 'moomoo cash logs do not include currency; the account display currency is used.',
          }),
        });
      }
      const nextFlag = optionalString(data.page_flag);
      if (data.completed === true || nextFlag === null || seenCashFlags.has(nextFlag)) break;
      seenCashFlags.add(nextFlag);
      cashFlag = nextFlag;
    }

    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async getOrders(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    const credentials = normalizeCredentials(context.credentials);
    const parsed = parseOrderQuery(query, context.clock());
    const orders: Order[] = [];

    if (parsed.status === 'all' || parsed.status === 'open') {
      const data = await moomooGet<unknown>(
        context.http,
        credentials,
        `/api/v1.0/accounts/${encodeURIComponent(accountId)}/orders`,
        { trd_market: credentials.market },
      );
      for (const item of asArray(data)) {
        if (typeof item === 'object' && item !== null) {
          orders.push(mapOrder(item as MoomooOrderRow, accountId, credentials, context.clock));
        }
      }
    }

    if (parsed.status !== 'open') {
      let pageFlag: string | undefined;
      const seen = new Set<string>();
      for (let page = 0; page < parsed.maxPages; page += 1) {
        const data = await moomooGet<Record<string, unknown>>(
          context.http,
          credentials,
          `/api/v1.0/accounts/${encodeURIComponent(accountId)}/orders_history`,
          {
            trd_market: credentials.market,
            start: microTime(parsed.range.fromMs ?? context.clock().getTime() - 30 * 86_400_000),
            end: microTime(parsed.range.toMs ?? context.clock().getTime()),
            page_size: 100,
            page_flag: pageFlag,
          },
        );
        for (const item of arrayAtKey(data, 'orders')) {
          if (typeof item === 'object' && item !== null) {
            orders.push(mapOrder(item as MoomooOrderRow, accountId, credentials, context.clock));
          }
        }
        const nextFlag = optionalString(data.page_flag);
        if (data.completed === true || nextFlag === null || seen.has(nextFlag)) break;
        seen.add(nextFlag);
        pageFlag = nextFlag;
      }
    }

    const byId = new Map(orders.map((order) => [order.id, order]));
    return filterOrders([...byId.values()], parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // moomoo OAuth tokens are revoked by the user in the moomoo app or developer console.
  }
}
