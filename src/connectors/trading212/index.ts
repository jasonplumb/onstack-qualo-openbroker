import {
  absDecimal,
  addDecimals,
  multiplyDecimals,
  subtractDecimals,
  toDecimal,
} from '../../core/decimal.js';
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
  PlaceOrderRequest,
  Position,
  TimeInForce,
  Transaction,
  TransactionQuery,
  TransactionType,
} from '../../core/types.js';
import {
  decimalFromNumber,
  filterOrders,
  firstString,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimal,
  optionalNumber,
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireNumber,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const LIVE_BASE_URL = 'https://live.trading212.com/api/v0';
const DEMO_BASE_URL = 'https://demo.trading212.com/api/v0';
const BROKER_ID = 'TRADING212';
const MAX_PAGE_SIZE = 50;

type T212Environment = 'live' | 'demo';

type T212Credentials = Credentials & {
  apiKey: string;
  apiSecret: string;
  accountType: 'invest' | 'isa';
  environment: T212Environment;
};

interface T212AccountSummary {
  id?: number;
  currency?: string;
  totalValue?: number;
  cash?: {
    availableToTrade?: number;
    inPies?: number;
    reservedForOrders?: number;
  };
  investments?: {
    currentValue?: number;
    totalCost?: number;
    unrealizedProfitLoss?: number;
    realizedProfitLoss?: number;
  };
}

interface T212Position {
  averagePricePaid?: number;
  currentPrice?: number;
  createdAt?: string;
  quantity?: number;
  instrument?: {
    ticker?: string;
    name?: string;
    currency?: string;
    isin?: string;
  };
  walletImpact?: {
    currency?: string;
    currentValue?: number;
    totalCost?: number;
    unrealizedProfitLoss?: number;
  };
}

interface T212Order {
  id?: number;
  ticker?: string;
  instrument?: {
    ticker?: string;
    name?: string;
    currency?: string;
  };
  side?: string;
  type?: string;
  status?: string;
  quantity?: number;
  filledQuantity?: number;
  value?: number;
  filledValue?: number;
  limitPrice?: number;
  stopPrice?: number;
  timeInForce?: string;
  currency?: string;
  createdAt?: string;
}

interface T212HistoricalOrder {
  order?: {
    id?: number;
    ticker?: string;
    side?: string;
    type?: string;
    status?: string;
    quantity?: number;
    filledQuantity?: number;
    limitPrice?: number;
    stopPrice?: number;
    timeInForce?: string;
    currency?: string;
    createdAt?: string;
    instrument?: {
      ticker?: string;
      name?: string;
      currency?: string;
    };
  };
  fill?: {
    id?: number;
    quantity?: number;
    price?: number;
    filledAt?: string;
    walletImpact?: {
      currency?: string;
      netValue?: number;
      taxes?: Array<{ name?: string; quantity?: number }>;
    };
  };
}

interface T212CashMovement {
  amount?: number;
  currency?: string;
  dateTime?: string;
  reference?: string;
  type?: string;
}

interface T212Dividend {
  amount?: number;
  currency?: string;
  grossAmountPerShare?: number;
  instrument?: { name?: string; ticker?: string; currency?: string };
  paidOn?: string;
  quantity?: number;
  reference?: string;
  ticker?: string;
  tickerCurrency?: string;
  type?: string;
}

interface T212Page<T> {
  items?: T[];
  nextPagePath?: string | null;
}

function normalizeCredentials(input: Credentials): T212Credentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Trading 212 credentials require apiKey and apiSecret.',
      { brokerId: BROKER_ID },
    );
  }
  const accountTypeRaw = (typeof input.accountType === 'string' ? input.accountType : 'invest')
    .trim()
    .toLowerCase();
  if (accountTypeRaw !== 'invest' && accountTypeRaw !== 'isa') {
    throw new OpenBrokerError('INVALID_INPUT', 'Trading 212 accountType must be invest or isa.', {
      brokerId: BROKER_ID,
    });
  }
  const environmentRaw = (typeof input.environment === 'string' ? input.environment : 'live')
    .trim()
    .toLowerCase();
  if (environmentRaw !== 'live' && environmentRaw !== 'demo') {
    throw new OpenBrokerError('INVALID_INPUT', 'Trading 212 environment must be live or demo.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, accountType: accountTypeRaw, environment: environmentRaw };
}

function baseUrl(credentials: T212Credentials): string {
  return credentials.environment === 'demo' ? DEMO_BASE_URL : LIVE_BASE_URL;
}

function authHeaders(credentials: T212Credentials): Record<string, string> {
  const basic = Buffer.from(`${credentials.apiKey}:${credentials.apiSecret}`, 'utf8').toString(
    'base64',
  );
  return { authorization: `Basic ${basic}` };
}

function sensitiveValues(credentials: T212Credentials): string[] {
  return [credentials.apiKey, credentials.apiSecret, authHeaders(credentials).authorization ?? ''];
}

function mapAccount(
  summary: T212AccountSummary,
  accountType: 'invest' | 'isa',
  environment: T212Environment,
): Account {
  const id = decimalFromNumber(BROKER_ID, summary.id, 'account.id');
  const currency = requireString(BROKER_ID, summary.currency, 'account.currency');
  const isDemo = environment === 'demo';
  const baseName =
    accountType === 'isa' ? 'Trading 212 Stocks & Shares ISA' : 'Trading 212 Invest';
  return {
    id,
    brokerId: BROKER_ID,
    name: isDemo ? baseName.replace('Trading 212', 'Trading 212 Practice') : baseName,
    type: accountType === 'isa' ? 'isa' : 'individual',
    currency,
    isDemo,
    status: 'active',
  };
}

async function fetchSummary(
  http: HttpClient,
  credentials: T212Credentials,
): Promise<T212AccountSummary> {
  const summary = await requestJson<T212AccountSummary>(
    http,
    { url: `${baseUrl(credentials)}/equity/account/summary`, headers: authHeaders(credentials) },
    BROKER_ID,
    sensitiveValues(credentials),
  );
  if (typeof summary !== 'object' || summary === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 returned no account data.', {
      brokerId: BROKER_ID,
    });
  }
  requireNumber(BROKER_ID, summary.id, 'account.id');
  requireString(BROKER_ID, summary.currency, 'account.currency');
  return summary;
}

const summaryCache = new WeakMap<object, Promise<T212AccountSummary>>();

function fetchSummaryCached(
  context: ConnectorContext,
  credentials: T212Credentials,
): Promise<T212AccountSummary> {
  let pending = summaryCache.get(context);
  if (pending === undefined) {
    pending = fetchSummary(context.http, credentials);
    summaryCache.set(context, pending);
  }
  return pending;
}

async function fetchOptionalPages<T>(
  http: HttpClient,
  path: string,
  query: Record<string, string | number | undefined>,
  headers: Record<string, string>,
  maxPages: number,
  secrets: string[],
  base: string,
): Promise<T[]> {
  try {
    return await fetchPages<T>(http, path, query, headers, maxPages, secrets, base);
  } catch (error) {
    if (
      error instanceof OpenBrokerError &&
      (error.code === 'PERMISSION_DENIED' || error.code === 'NOT_FOUND')
    ) {
      return [];
    }
    throw error;
  }
}

async function fetchPages<T>(
  http: HttpClient,
  path: string,
  query: Record<string, string | number | undefined>,
  headers: Record<string, string>,
  maxPages: number,
  secrets: string[],
  base: string,
): Promise<T[]> {
  const origin = new URL(base).origin;
  let nextUrl: string | null = `${base}${path}`;
  let nextQuery: Record<string, string | number | undefined> | undefined = query;
  const output: T[] = [];

  for (let page = 0; page < maxPages && nextUrl !== null; page += 1) {
    const response = await requestJson<T212Page<T>>(
      http,
      { url: nextUrl, query: nextQuery, headers },
      BROKER_ID,
      secrets,
    );
    if (typeof response !== 'object' || response === null || !Array.isArray(response.items)) {
      throw new OpenBrokerError(
        'INVALID_BROKER_RESPONSE',
        'Trading 212 returned an invalid paginated response.',
        { brokerId: BROKER_ID },
      );
    }
    output.push(...response.items);
    const nextPath = optionalString(response.nextPagePath);
    if (nextPath === null) {
      nextUrl = null;
    } else {
      nextUrl = nextPath.startsWith('/')
        ? new URL(nextPath, origin).toString()
        : new URL(nextPath, `${base}/`).toString();
    }
    nextQuery = undefined;
  }
  return output;
}

function orderStatusFromT212(raw: string | null): OrderStatus {
  switch (raw?.toUpperCase()) {
    case 'LOCAL':
    case 'UNCONFIRMED':
    case 'CONFIRMED':
    case 'NEW':
    case 'CANCELLING':
    case 'REPLACING':
      return 'open';
    case 'PARTIALLY_FILLED':
      return 'partially_filled';
    case 'FILLED':
      return 'filled';
    case 'CANCELLED':
    case 'REPLACED':
      return 'cancelled';
    case 'REJECTED':
      return 'rejected';
    default:
      return 'unknown';
  }
}

function orderTypeFromT212(raw: string | null): OrderType {
  switch (raw?.toUpperCase()) {
    case 'MARKET':
      return 'market';
    case 'LIMIT':
      return 'limit';
    case 'STOP':
      return 'stop';
    case 'STOP_LIMIT':
      return 'stop_limit';
    default:
      return 'other';
  }
}

function timeInForceFromT212(raw: string | null): TimeInForce {
  switch (raw?.toUpperCase()) {
    case 'DAY':
      return 'day';
    case 'GOOD_TILL_CANCEL':
      return 'gtc';
    default:
      return 'other';
  }
}

function optionalOrderAmount(value: number | null): string | null {
  return value === null ? null : absDecimal(toDecimal(value));
}

function orderSideFromT212(rawSide: string | null, quantity: number | null): OrderSide {
  const side = rawSide?.toUpperCase();
  if (side === 'BUY') return 'buy';
  if (side === 'SELL') return 'sell';
  if (quantity !== null && quantity < 0) return 'sell';
  if (quantity !== null) return 'buy';
  throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 order has no side.', {
    brokerId: BROKER_ID,
  });
}

interface T212OrderFields {
  id: string;
  accountId: string;
  symbol: string;
  name: string | null;
  currency: string | null;
  side: OrderSide;
  type: OrderType;
  rawType: string | null;
  status: OrderStatus;
  rawStatus: string | null;
  timeInForce: TimeInForce;
  rawTimeInForce: string | null;
  quantity: string | null;
  filledQuantity: string | null;
  limitPrice: string | null;
  stopPrice: string | null;
  averageFillPrice: string | null;
  createdAt: string;
  filledAt: string | null;
  description: string;
  extraNotes?: Record<string, string | undefined>;
}

function buildT212Order(input: T212OrderFields): Order {
  const leg: OrderLeg = {
    symbol: input.symbol,
    name: input.name,
    assetClass: 'other',
    side: input.side,
    quantity: input.quantity,
    filledQuantity: input.filledQuantity,
    averageFillPrice: input.averageFillPrice,
    status: input.status,
  };
  return {
    id: input.id,
    accountId: input.accountId,
    brokerId: BROKER_ID,
    symbol: input.symbol,
    name: input.name,
    assetClass: 'other',
    side: input.side,
    type: input.type,
    status: input.status,
    timeInForce: input.timeInForce,
    currency: input.currency,
    quantity: input.quantity,
    filledQuantity: input.filledQuantity,
    limitPrice: input.limitPrice,
    stopPrice: input.stopPrice,
    triggerPrice: null,
    averageFillPrice: input.averageFillPrice,
    fee: null,
    createdAt: input.createdAt,
    updatedAt: null,
    submittedAt: null,
    filledAt: input.filledAt,
    cancelledAt: null,
    expiresAt: null,
    description: input.description,
    legs: [leg],
    fieldNotes: notes({
      name:
        input.name === null
          ? 'Trading 212 did not return instrument.name for this order.'
          : undefined,
      currency:
        input.currency === null
          ? 'Trading 212 order response did not include a currency.'
          : undefined,
      assetClass:
        'Trading 212 orders do not classify instruments as stock, ETF or other in these endpoints.',
      quantity:
        input.quantity === null ? 'Trading 212 order did not include quantity.' : undefined,
      filledQuantity:
        input.filledQuantity === null
          ? 'Trading 212 order did not include filledQuantity.'
          : undefined,
      limitPrice:
        input.limitPrice === null ? 'No limitPrice was reported for this order.' : undefined,
      stopPrice: input.stopPrice === null ? 'No stopPrice was reported for this order.' : undefined,
      triggerPrice: 'Trading 212 orders do not report a separate trigger price.',
      averageFillPrice:
        input.averageFillPrice === null
          ? 'Trading 212 order did not include an average fill price.'
          : 'Reported fill price from Trading 212 order data.',
      fee: 'Trading 212 order data does not report a separate fee; taxes may be in walletImpact.taxes.',
      updatedAt: 'Trading 212 order responses do not include an updated timestamp.',
      submittedAt: 'Trading 212 order responses do not include a separate submitted timestamp.',
      filledAt: input.filledAt === null ? 'Order has no filledAt timestamp.' : undefined,
      cancelledAt: 'Trading 212 order responses do not include a cancelled timestamp.',
      expiresAt: 'Trading 212 order responses do not include an expiry timestamp.',
      timeInForce:
        input.timeInForce === 'other'
          ? input.rawTimeInForce === null
            ? 'Trading 212 order did not include timeInForce.'
            : `Trading 212 timeInForce ${input.rawTimeInForce} is not mapped to a normalized value.`
          : undefined,
      type:
        input.type === 'other' && input.rawType !== null
          ? `Trading 212 order type ${input.rawType} is not mapped to a more specific order type.`
          : undefined,
      status:
        input.status === 'unknown' && input.rawStatus !== null
          ? `Trading 212 order status ${input.rawStatus} is not mapped to a normalized status.`
          : undefined,
      ...input.extraNotes,
    }),
  };
}

function mapActiveOrder(raw: T212Order, accountId: string): Order {
  if (typeof raw !== 'object' || raw === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 returned an invalid order.', {
      brokerId: BROKER_ID,
    });
  }
  const id = String(requireNumber(BROKER_ID, raw.id, 'order.id'));
  const symbol = firstString(raw.ticker, raw.instrument?.ticker);
  if (symbol === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 order has no ticker.', {
      brokerId: BROKER_ID,
    });
  }
  const currency = firstString(raw.currency, raw.instrument?.currency);
  if (currency === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 order has no currency.', {
      brokerId: BROKER_ID,
    });
  }
  const quantityRaw = optionalNumber(raw.quantity);
  const rawType = optionalString(raw.type);
  const rawStatus = optionalString(raw.status);
  const rawTimeInForce = optionalString(raw.timeInForce);
  return buildT212Order({
    id,
    accountId,
    symbol,
    name: optionalString(raw.instrument?.name),
    currency,
    side: orderSideFromT212(optionalString(raw.side), quantityRaw),
    type: orderTypeFromT212(rawType),
    rawType,
    status: orderStatusFromT212(rawStatus),
    rawStatus,
    timeInForce: timeInForceFromT212(rawTimeInForce),
    rawTimeInForce,
    quantity: optionalOrderAmount(quantityRaw),
    filledQuantity: optionalOrderAmount(optionalNumber(raw.filledQuantity)),
    limitPrice: optionalDecimal(raw.limitPrice),
    stopPrice: optionalDecimal(raw.stopPrice),
    averageFillPrice: null,
    createdAt: requireString(BROKER_ID, raw.createdAt, 'order.createdAt'),
    filledAt: null,
    description: `Trading 212 ${rawType ?? 'order'} ${raw.side ?? ''}`.trim(),
  });
}

function mapHistoricalOrder(item: T212HistoricalOrder, accountId: string): Order | null {
  const order = item.order;
  const fill = item.fill;
  if (order === undefined) return null;
  const id = String(requireNumber(BROKER_ID, order.id, 'order.id'));
  const symbol = firstString(order.ticker, order.instrument?.ticker);
  if (symbol === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 history order has no ticker.', {
      brokerId: BROKER_ID,
    });
  }
  const currency = firstString(order.currency, fill?.walletImpact?.currency, order.instrument?.currency);
  if (currency === null) {
    throw new OpenBrokerError(
      'INVALID_BROKER_RESPONSE',
      'Trading 212 history order has no currency.',
      { brokerId: BROKER_ID },
    );
  }
  const quantityRaw = optionalNumber(order.quantity);
  const fillQuantityRaw = optionalNumber(fill?.quantity);
  const filledQuantityRaw = optionalNumber(order.filledQuantity) ?? fillQuantityRaw;
  const rawType = optionalString(order.type);
  const rawStatus = optionalString(order.status);
  const rawTimeInForce = optionalString(order.timeInForce);
  const filledAt = optionalString(fill?.filledAt);
  const createdAt = optionalString(order.createdAt) ?? filledAt;
  if (createdAt === null) {
    throw new OpenBrokerError(
      'INVALID_BROKER_RESPONSE',
      'Trading 212 history order has no createdAt or filledAt.',
      { brokerId: BROKER_ID },
    );
  }
  const status = rawStatus === null ? (fill === undefined ? 'unknown' : 'filled') : orderStatusFromT212(rawStatus);
  return buildT212Order({
    id,
    accountId,
    symbol,
    name: optionalString(order.instrument?.name),
    currency,
    side: orderSideFromT212(optionalString(order.side), quantityRaw ?? fillQuantityRaw),
    type: orderTypeFromT212(rawType),
    rawType,
    status,
    rawStatus,
    timeInForce: timeInForceFromT212(rawTimeInForce),
    rawTimeInForce,
    quantity: optionalOrderAmount(quantityRaw ?? fillQuantityRaw),
    filledQuantity: optionalOrderAmount(filledQuantityRaw),
    limitPrice: optionalDecimal(order.limitPrice),
    stopPrice: optionalDecimal(order.stopPrice),
    averageFillPrice: optionalDecimal(fill?.price),
    createdAt,
    filledAt,
    description: `Trading 212 historical order ${id}`,
    extraNotes:
      fill === undefined
        ? { filledAt: 'Trading 212 historical order item did not include fill details.' }
        : undefined,
  });
}

function normalizeOrderId(orderId: string): string {
  const text = typeof orderId === 'string' ? orderId.trim() : '';
  if (!/^\d+$/.test(text) || text.length > 19) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Trading 212 orderId must be a positive integer string.',
      { brokerId: BROKER_ID },
    );
  }
  return text;
}

/** Parse a positive decimal string (quantity or price) and return it as a JSON number. */
function positiveDecimalInput(value: unknown, field: string): number {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^\d+(\.\d+)?$/.test(text)) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      `Trading 212 ${field} must be a positive decimal string.`,
      { brokerId: BROKER_ID },
    );
  }
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new OpenBrokerError('INVALID_INPUT', `Trading 212 ${field} must be greater than zero.`, {
      brokerId: BROKER_ID,
    });
  }
  return parsed;
}

/** Map the normalized timeInForce value to the Trading 212 limit order timeValidity value. */
function timeValidityFromInput(timeInForce: TimeInForce | undefined): 'DAY' | 'GOOD_TILL_CANCEL' {
  if (timeInForce === undefined || timeInForce === 'day') return 'DAY';
  if (timeInForce === 'gtc') return 'GOOD_TILL_CANCEL';
  throw new OpenBrokerError(
    'INVALID_INPUT',
    'Trading 212 limit orders accept timeInForce day or gtc only.',
    { brokerId: BROKER_ID },
  );
}

interface T212OrderFallback {
  /** Ticker from the request, used when the response does not repeat it. */
  ticker?: string;
  /** Side from the request, used when the response has no side or quantity sign. */
  side?: OrderSide;
  /** Type from the request, used when the response omits type. */
  type?: OrderType;
  /** Positive quantity from the request, used when the response omits quantity. */
  quantity?: string;
  limitPrice?: string | null;
  now: string;
  description: string;
}

/** Map an order returned by a write endpoint or by GET /equity/orders/{id}. */
function mapOrderResult(raw: unknown, accountId: string, fallback: T212OrderFallback): Order {
  if (typeof raw !== 'object' || raw === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 returned an invalid order.', {
      brokerId: BROKER_ID,
    });
  }
  const order = raw as T212Order;
  const id = decimalFromNumber(BROKER_ID, order.id, 'order.id');
  const symbol = firstString(order.ticker, order.instrument?.ticker) ?? fallback.ticker ?? null;
  if (symbol === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 order has no ticker.', {
      brokerId: BROKER_ID,
    });
  }
  const quantityRaw = optionalNumber(order.quantity);
  const rawSide = optionalString(order.side);
  let side: OrderSide;
  if (rawSide !== null) {
    side = orderSideFromT212(rawSide, quantityRaw);
  } else if (quantityRaw !== null) {
    side = orderSideFromT212(null, quantityRaw);
  } else if (fallback.side !== undefined) {
    side = fallback.side;
  } else {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 order has no side.', {
      brokerId: BROKER_ID,
    });
  }
  const rawType = optionalString(order.type);
  const rawStatus = optionalString(order.status);
  const rawTimeInForce = optionalString(order.timeInForce);
  const createdAt = optionalString(order.createdAt);
  return buildT212Order({
    id,
    accountId,
    symbol,
    name: optionalString(order.instrument?.name),
    currency: firstString(order.currency, order.instrument?.currency),
    side,
    type: rawType === null ? (fallback.type ?? 'other') : orderTypeFromT212(rawType),
    rawType,
    status: orderStatusFromT212(rawStatus),
    rawStatus,
    timeInForce: timeInForceFromT212(rawTimeInForce),
    rawTimeInForce,
    quantity: optionalOrderAmount(quantityRaw) ?? fallback.quantity ?? null,
    filledQuantity: optionalOrderAmount(optionalNumber(order.filledQuantity)),
    limitPrice: optionalDecimal(order.limitPrice) ?? fallback.limitPrice ?? null,
    stopPrice: optionalDecimal(order.stopPrice),
    averageFillPrice: null,
    createdAt: createdAt ?? fallback.now,
    filledAt: null,
    description: fallback.description,
    extraNotes: {
      type:
        rawType === null
          ? 'Trading 212 order response did not include type; used the order request type.'
          : undefined,
      status:
        rawStatus === null
          ? 'Trading 212 order response did not include status.'
          : undefined,
      createdAt:
        createdAt === null
          ? 'Trading 212 order response did not include createdAt; used the local clock.'
          : undefined,
      timeInForce:
        rawTimeInForce === null
          ? 'Trading 212 order response did not include timeInForce.'
          : undefined,
    },
  });
}

/**
 * Trading 212 public API connector.
 * Read methods cover Invest and Stocks & Shares ISA. Write methods place, read and cancel equity
 * orders through the same Basic auth (API key + secret).
 */
export class Trading212Connector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Trading 212',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: true },
    documentationUrl: 'https://docs.trading212.com/api/introduction',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Trading 212 uses an API key and secret.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await fetchSummary(request.http, credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const summary = await fetchSummaryCached(context, credentials);
    return [mapAccount(summary, credentials.accountType, credentials.environment)];
  }

  async getBalances(context: ConnectorContext, _accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const summary = await fetchSummaryCached(context, credentials);
    const currency = requireString(BROKER_ID, summary.currency, 'account.currency');
    const available = optionalNumber(summary.cash?.availableToTrade);
    const inPies = optionalNumber(summary.cash?.inPies);
    const reserved = optionalNumber(summary.cash?.reservedForOrders);
    const parts = [available, inPies, reserved].filter((value): value is number => value !== null);
    const cash =
      parts.length > 0
        ? parts.map((value) => toDecimal(value)).reduce((sum, value) => addDecimals(sum, value), '0')
        : '0';
    const buyingPower = optionalDecimal(available);
    const marketValue = optionalDecimal(summary.investments?.currentValue);
    const totalValue = optionalDecimal(summary.totalValue);

    return [
      {
        accountId: String(requireNumber(BROKER_ID, summary.id, 'account.id')),
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower,
        marketValue,
        totalValue,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Derived as availableToTrade + inPies + reservedForOrders; Trading 212 has no single total cash field.',
          buyingPower:
            buyingPower === null ? 'Trading 212 did not return cash.availableToTrade.' : undefined,
          marketValue:
            marketValue === null ? 'Trading 212 did not return investments.currentValue.' : undefined,
          totalValue: totalValue === null ? 'Trading 212 did not return totalValue.' : undefined,
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, _accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await requestJson<unknown>(
      context.http,
      { url: `${baseUrl(credentials)}/equity/positions`, headers: authHeaders(credentials) },
      BROKER_ID,
      sensitiveValues(credentials),
    );
    if (!Array.isArray(response)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 returned no positions list.', {
        brokerId: BROKER_ID,
      });
    }
    const now = context.clock().toISOString();

    return (response as T212Position[]).map((raw) => {
      const ticker = requireString(BROKER_ID, raw.instrument?.ticker, 'position.instrument.ticker');
      const name = optionalString(raw.instrument?.name);
      const currency = requireString(BROKER_ID, raw.instrument?.currency, 'position.instrument.currency');
      const quantityNumber = requireNumber(BROKER_ID, raw.quantity, 'position.quantity');
      const quantity = absDecimal(toDecimal(quantityNumber));
      const side: 'long' | 'short' = quantityNumber < 0 ? 'short' : 'long';
      const averagePrice = optionalDecimal(raw.averagePricePaid);
      const price = optionalDecimal(raw.currentPrice);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      const marketValue = price === null ? null : multiplyDecimals(price, quantity);
      const unrealizedPnl =
        costBasis !== null && marketValue !== null
          ? subtractDecimals(marketValue, costBasis)
          : null;
      const assetClass: AssetClass = 'other';

      return {
        id: ticker,
        accountId: _accountId,
        brokerId: BROKER_ID,
        symbol: ticker,
        name,
        assetClass,
        currency,
        quantity,
        side,
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          name: name === null ? 'Trading 212 did not return instrument.name.' : undefined,
          assetClass:
            'Trading 212 does not classify instruments as stock, ETF or other in this endpoint.',
          price: price === null ? 'Trading 212 did not return currentPrice.' : 'Reported currentPrice per share.',
          averagePrice:
            averagePrice === null
              ? 'Trading 212 did not return averagePricePaid.'
              : 'Reported averagePricePaid per share.',
          costBasis:
            costBasis === null
              ? 'Trading 212 did not return averagePricePaid, so costBasis cannot be derived.'
              : 'Derived as averagePricePaid × quantity, in instrument currency.',
          marketValue:
            marketValue === null
              ? 'Trading 212 did not return currentPrice, so marketValue cannot be derived.'
              : 'Derived as currentPrice × quantity, in instrument currency.',
          unrealizedPnl:
            unrealizedPnl === null
              ? 'Derived from costBasis and marketValue when both are available.'
              : 'Derived as marketValue − costBasis, in instrument currency.',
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
    const headers = authHeaders(credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);

    const base = baseUrl(credentials);
    const orderItems = await fetchOptionalPages<T212HistoricalOrder>(
      context.http,
      '/equity/history/orders',
      { limit: MAX_PAGE_SIZE },
      headers,
      maxPages,
      sensitiveValues(credentials),
      base,
    );
    const cashItems = await fetchOptionalPages<T212CashMovement>(
      context.http,
      '/equity/history/transactions',
      { limit: MAX_PAGE_SIZE, time: query?.from },
      headers,
      maxPages,
      sensitiveValues(credentials),
      base,
    );
    const dividendItems = await fetchOptionalPages<T212Dividend>(
      context.http,
      '/equity/history/dividends',
      { limit: MAX_PAGE_SIZE },
      headers,
      maxPages,
      sensitiveValues(credentials),
      base,
    );

    const transactions: Transaction[] = [];

    for (const item of orderItems) {
      const order = item.order;
      const fill = item.fill;
      if (order === undefined || fill === undefined) continue;
      const fillQuantity = optionalNumber(fill.quantity);
      if (fillQuantity === null || fillQuantity <= 0) continue;

      const side = order.side === 'BUY' ? 'BUY' : order.side === 'SELL' ? 'SELL' : null;
      if (side === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 order has no side.', {
          brokerId: BROKER_ID,
        });
      }
      const ticker = firstString(order.ticker, order.instrument?.ticker);
      if (ticker === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 order has no ticker.', {
          brokerId: BROKER_ID,
        });
      }
      const currency = firstString(
        fill.walletImpact?.currency,
        order.currency,
        order.instrument?.currency,
      );
      if (currency === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 order has no currency.', {
          brokerId: BROKER_ID,
        });
      }
      const tradeDate = requireString(BROKER_ID, fill.filledAt, 'fill.filledAt');
      const quantity = toDecimal(fillQuantity);
      const price = optionalDecimal(fill.price);
      const netValue = optionalDecimal(fill.walletImpact?.netValue);
      const absCash =
        netValue !== null
          ? absDecimal(netValue)
          : price !== null
            ? multiplyDecimals(price, quantity)
            : null;
      const amount = absCash === null ? null : side === 'BUY' ? subtractDecimals('0', absCash) : absCash;
      const name = optionalString(order.instrument?.name);
      const orderId = String(optionalNumber(order.id) ?? optionalNumber(fill.id) ?? tradeDate);
      const fillId = String(optionalNumber(fill.id) ?? tradeDate);

      transactions.push({
        id: `t212-order-${orderId}-fill-${fillId}`,
        accountId,
        brokerId: BROKER_ID,
        type: side === 'BUY' ? 'buy' : 'sell',
        status: 'settled',
        symbol: ticker,
        name,
        currency,
        quantity,
        price,
        costBasis: null,
        amount,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: `${side} ${quantity} ${ticker}`,
        fieldNotes: notes({
          name: name === null ? 'Trading 212 did not return instrument.name.' : undefined,
          costBasis: 'Trading 212 historical orders do not report a cost basis for each fill.',
          amount:
            amount === null
              ? 'Trading 212 did not return fill price or netValue.'
              : netValue === null
                ? 'Derived as price × quantity, signed by order side.'
                : 'Derived from fill.walletImpact.netValue, signed by order side.',
          fee: 'Trading 212 historical orders do not report a separate fee per fill; taxes are in fill.walletImpact.taxes.',
          settlementDate: 'Trading 212 historical order fills do not report a settlement date.',
        }),
      });
    }

    for (const item of cashItems) {
      const reference = requireString(BROKER_ID, item.reference, 'transaction.reference');
      const currency = requireString(BROKER_ID, item.currency, 'transaction.currency');
      const tradeDate = requireString(BROKER_ID, item.dateTime, 'transaction.dateTime');
      const rawType = requireString(BROKER_ID, item.type, 'transaction.type');
      const rawAmount = decimalFromNumber(BROKER_ID, item.amount, 'transaction.amount');
      const typeMap: Record<string, TransactionType> = {
        DEPOSIT: 'deposit',
        WITHDRAW: 'withdrawal',
        FEE: 'fee',
        TRANSFER: 'transfer',
        INTEREST_ON_FREE_CASH: 'interest',
        LENDING_INTEREST: 'interest',
      };
      const type = typeMap[rawType] ?? 'other';
      let amount: string;
      if (rawType === 'WITHDRAW' || rawType === 'FEE') {
        amount = subtractDecimals('0', absDecimal(rawAmount));
      } else if (rawType === 'TRANSFER') {
        amount = rawAmount;
      } else {
        amount = absDecimal(rawAmount);
      }

      transactions.push({
        id: `t212-cash-${reference}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: null,
        name: null,
        currency,
        quantity: null,
        price: null,
        costBasis: null,
        amount,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: `Cash movement: ${rawType}`,
        fieldNotes: notes({
          symbol: 'Not applicable to a cash movement.',
          name: 'Not applicable to a cash movement.',
          quantity: 'Not applicable to a cash movement.',
          price: 'Not applicable to a cash movement.',
          costBasis: 'Not applicable to a cash movement.',
          fee:
            rawType === 'FEE'
              ? 'The fee is the amount field; no separate fee is returned.'
              : 'Trading 212 cash movements do not return a separate fee.',
          settlementDate: 'Trading 212 cash movements do not return a settlement date.',
        }),
      });
    }

    for (const item of dividendItems) {
      const reference = requireString(BROKER_ID, item.reference, 'dividend.reference');
      const tradeDate = requireString(BROKER_ID, item.paidOn, 'dividend.paidOn');
      const ticker = firstString(item.ticker, item.instrument?.ticker);
      if (ticker === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 dividend has no ticker.', {
          brokerId: BROKER_ID,
        });
      }
      const currency = firstString(
        item.currency,
        item.tickerCurrency,
        item.instrument?.currency,
      );
      if (currency === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 dividend has no currency.', {
          brokerId: BROKER_ID,
        });
      }
      const name = optionalString(item.instrument?.name);
      const quantity = optionalDecimal(item.quantity);
      const price = optionalDecimal(item.grossAmountPerShare);
      const amount = optionalDecimal(item.amount);

      transactions.push({
        id: `t212-dividend-${reference}`,
        accountId,
        brokerId: BROKER_ID,
        type: 'dividend',
        status: 'settled',
        symbol: ticker,
        name,
        currency,
        quantity,
        price,
        costBasis: null,
        amount,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: `Dividend${item.type === undefined ? '' : ` (${item.type})`}`,
        fieldNotes: notes({
          name: name === null ? 'Trading 212 did not return instrument.name.' : undefined,
          quantity: quantity === null ? 'Trading 212 did not return dividend quantity.' : undefined,
          price:
            price === null
              ? 'Trading 212 did not return grossAmountPerShare.'
              : 'Reported grossAmountPerShare per share.',
          costBasis: 'Trading 212 dividend history does not report a cost basis.',
          amount: amount === null ? 'Trading 212 dividend history did not return amount.' : undefined,
          fee: 'Trading 212 dividend history does not report a separate fee.',
          settlementDate: 'Trading 212 dividend history does not report a settlement date.',
        }),
      });
    }

    return sortTransactionsNewestFirst(transactions.filter((tx) => inRange(tx.tradeDate, range))).slice(
      0,
      limit,
    );
  }

  async getOrders(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    const credentials = normalizeCredentials(context.credentials);
    const parsed = parseOrderQuery(query, context.clock());
    const base = baseUrl(credentials);
    const headers = authHeaders(credentials);
    const secrets = sensitiveValues(credentials);
    const active: Order[] = [];
    const history: Order[] = [];

    if (parsed.status === 'all' || parsed.status === 'open') {
      const response = await requestJson<unknown>(
        context.http,
        { url: `${base}/equity/orders`, headers },
        BROKER_ID,
        secrets,
      );
      if (!Array.isArray(response)) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Trading 212 returned no orders list.', {
          brokerId: BROKER_ID,
        });
      }
      for (const raw of response as T212Order[]) {
        active.push(mapActiveOrder(raw, accountId));
      }
    }

    if (parsed.status === 'all' || parsed.status === 'closed' || parsed.status === 'executed') {
      const items = await fetchPages<T212HistoricalOrder>(
        context.http,
        '/equity/history/orders',
        { limit: MAX_PAGE_SIZE },
        headers,
        parsed.maxPages,
        secrets,
        base,
      );
      const byId = new Map<string, Order>();
      for (const item of items) {
        const order = mapHistoricalOrder(item, accountId);
        if (order === null) continue;
        const previous = byId.get(order.id);
        if (previous === undefined) {
          byId.set(order.id, order);
          continue;
        }
        if (order.filledQuantity !== null) {
          const filledQuantity =
            previous.filledQuantity === null
              ? order.filledQuantity
              : addDecimals(previous.filledQuantity, order.filledQuantity);
          byId.set(order.id, {
            ...previous,
            filledQuantity,
            filledAt: order.filledAt ?? previous.filledAt,
            fieldNotes: notes({
              ...previous.fieldNotes,
              filledQuantity: 'Derived as the sum of fill quantities returned by Trading 212 historical orders.',
            }),
          });
        }
      }
      history.push(...byId.values());
    }

    const byId = new Map<string, Order>();
    for (const order of history) byId.set(order.id, order);
    for (const order of active) byId.set(order.id, order);
    return filterOrders([...byId.values()], parsed);
  }

  /**
   * Place a market or limit order.
   *
   * Trading 212 limits and warnings (https://docs.trading212.com/api):
   * - Orders execute only in the account's main currency.
   * - Only Invest and Stocks & Shares ISA accounts can place orders; normalizeCredentials accepts
   *   only those accountType values.
   * - Place-order endpoints are not idempotent. Do not retry on timeout without first checking
   *   getOrders for a matching order, or the broker can create a duplicate order.
   * - The API key needs the orders:execute scope. A 403 response maps to PERMISSION_DENIED and
   *   means the orders:execute scope is missing.
   * - Market orders: 50 requests per minute. Limit orders: 1 request per 2 seconds.
   *
   * Trading 212 takes a signed quantity: positive buys, negative sells.
   */
  async placeOrder(
    context: ConnectorContext,
    accountId: string,
    request: PlaceOrderRequest,
  ): Promise<Order> {
    const credentials = normalizeCredentials(context.credentials);
    if (request === null || typeof request !== 'object') {
      throw new OpenBrokerError('INVALID_INPUT', 'Trading 212 order request is required.', {
        brokerId: BROKER_ID,
      });
    }
    const ticker = typeof request.ticker === 'string' ? request.ticker.trim() : '';
    if (ticker.length === 0) {
      throw new OpenBrokerError('INVALID_INPUT', 'Trading 212 order ticker must not be empty.', {
        brokerId: BROKER_ID,
      });
    }
    if (request.side !== 'buy' && request.side !== 'sell') {
      throw new OpenBrokerError('INVALID_INPUT', 'Trading 212 order side must be buy or sell.', {
        brokerId: BROKER_ID,
      });
    }
    const quantity = positiveDecimalInput(request.quantity, 'quantity');
    const signedQuantity = request.side === 'buy' ? quantity : -quantity;
    const base = baseUrl(credentials);
    const headers = { ...authHeaders(credentials), 'content-type': 'application/json' };
    const secrets = sensitiveValues(credentials);
    const now = context.clock().toISOString();
    const quantityText = toDecimal(quantity);

    if (request.type === 'market') {
      const body: Record<string, unknown> = { ticker, quantity: signedQuantity };
      if (request.extendedHours === true) body.extendedHours = true;
      const response = await requestJson<unknown>(
        context.http,
        {
          method: 'POST',
          url: `${base}/equity/orders/market`,
          headers,
          body,
        },
        BROKER_ID,
        secrets,
      );
      return mapOrderResult(response, accountId, {
        ticker,
        side: request.side,
        type: 'market',
        quantity: quantityText,
        limitPrice: null,
        now,
        description: `Trading 212 market ${request.side} ${quantityText} ${ticker}`,
      });
    }

    if (request.type === 'limit') {
      if (request.limitPrice === undefined) {
        throw new OpenBrokerError(
          'INVALID_INPUT',
          'Trading 212 limit orders require limitPrice.',
          { brokerId: BROKER_ID },
        );
      }
      const limitPrice = positiveDecimalInput(request.limitPrice, 'limitPrice');
      const timeValidity = timeValidityFromInput(request.timeInForce);
      const response = await requestJson<unknown>(
        context.http,
        {
          method: 'POST',
          url: `${base}/equity/orders/limit`,
          headers,
          body: { ticker, quantity: signedQuantity, limitPrice, timeValidity },
        },
        BROKER_ID,
        secrets,
      );
      return mapOrderResult(response, accountId, {
        ticker,
        side: request.side,
        type: 'limit',
        quantity: quantityText,
        limitPrice: toDecimal(limitPrice),
        now,
        description: `Trading 212 limit ${request.side} ${quantityText} ${ticker} @ ${toDecimal(limitPrice)}`,
      });
    }

    throw new OpenBrokerError('INVALID_INPUT', 'Trading 212 order type must be market or limit.', {
      brokerId: BROKER_ID,
    });
  }

  /**
   * Read one pending order by id: GET /equity/orders/{id}.
   * Trading 212 returns only active orders here. Filled, cancelled and expired orders are read from
   * order history through getOrders.
   */
  async getOrder(context: ConnectorContext, accountId: string, orderId: string): Promise<Order> {
    const credentials = normalizeCredentials(context.credentials);
    const id = normalizeOrderId(orderId);
    const response = await requestJson<unknown>(
      context.http,
      {
        url: `${baseUrl(credentials)}/equity/orders/${id}`,
        headers: authHeaders(credentials),
      },
      BROKER_ID,
      sensitiveValues(credentials),
    );
    return mapOrderResult(response, accountId, {
      now: context.clock().toISOString(),
      description: `Trading 212 order ${id}`,
    });
  }

  /**
   * Cancel a pending order: DELETE /equity/orders/{id}.
   * The API key needs the orders:execute scope; a 403 response maps to PERMISSION_DENIED. A 200
   * response means the cancellation request was accepted. It is not a promise that the order did
   * not fill first. Rate limit: 50 requests per minute.
   */
  async cancelOrder(
    context: ConnectorContext,
    _accountId: string,
    orderId: string,
  ): Promise<void> {
    const credentials = normalizeCredentials(context.credentials);
    const id = normalizeOrderId(orderId);
    await requestJson<unknown>(
      context.http,
      {
        method: 'DELETE',
        url: `${baseUrl(credentials)}/equity/orders/${id}`,
        headers: authHeaders(credentials),
      },
      BROKER_ID,
      sensitiveValues(credentials),
    );
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Trading 212 API keys are revoked by the user in the Trading 212 app.
  }
}
