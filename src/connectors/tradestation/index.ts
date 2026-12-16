import { absDecimal, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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
} from '../../core/types.js';
import {
  asArray,
  filterOrders,
  notes,
  optionalDecimalValue,
  optionalIsoTimestamp,
  optionalString,
  parseOrderQuery,
  requireDecimalValue,
  requireIsoTimestamp,
  requireString,
} from '../util.js';

const BROKER_ID = 'TRADESTATION';
const LIVE_BASE_URL = 'https://api.tradestation.com/v3';
const SIM_BASE_URL = 'https://sim-api.tradestation.com/v3';

type TradeStationEnvironment = 'live' | 'sim';

type TradeStationCredentials = Credentials & {
  accessToken: string;
  environment: TradeStationEnvironment;
};

function normalizeCredentials(input: Credentials): TradeStationCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'TradeStation credentials require accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  const environmentRaw =
    typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (environmentRaw !== 'live' && environmentRaw !== 'sim') {
    throw new OpenBrokerError('INVALID_INPUT', 'TradeStation environment must be live or sim.', {
      brokerId: BROKER_ID,
    });
  }
  return { accessToken, environment: environmentRaw };
}

function baseUrl(credentials: TradeStationCredentials): string {
  return credentials.environment === 'sim' ? SIM_BASE_URL : LIVE_BASE_URL;
}

async function tsGet<T>(
  http: HttpClient,
  credentials: TradeStationCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    {
      url: `${baseUrl(credentials)}${path}`,
      query,
      headers: {
        authorization: `Bearer ${credentials.accessToken}`,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.accessToken],
  );
}

function arrayFromKeys(response: unknown, keys: string[]): unknown[] {
  if (Array.isArray(response)) return response;
  if (typeof response === 'object' && response !== null) {
    const record = response as Record<string, unknown>;
    for (const key of keys) {
      if (record[key] !== undefined) return asArray(record[key]);
    }
  }
  return [];
}

function accountType(raw: string | null): Account['type'] {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('margin')) return 'margin';
  if (text.includes('cash')) return 'cash';
  if (text.includes('ira') || text.includes('retire')) return 'retirement';
  return 'individual';
}

function assetClass(raw: string | null): AssetClass {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('OPTION')) return 'option';
  if (text.includes('FUTURE') || text.includes('FUT')) return 'other';
  if (text.includes('FOREX') || text === 'CUR') return 'forex';
  if (text.includes('ETF')) return 'etf';
  if (text.includes('STOCK') || text.includes('EQUITY') || text.includes('EQUITY')) return 'equity';
  return 'equity';
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase().replace(/[\s_-]/g, '') ?? '';
  if (text.includes('partial')) return 'partially_filled';
  if (text === 'filled') return 'filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('expire')) return 'expired';
  if (text.includes('reject')) return 'rejected';
  if (
    text === 'open' ||
    text === 'accepted' ||
    text === 'queued' ||
    text === 'pending' ||
    text === 'triggered' ||
    text === 'broker' ||
    text === 'suspended' ||
    text.includes('pendingcancel') ||
    text.includes('pendingreplace')
  ) {
    return 'open';
  }
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase().replace(/[\s_-]/g, '') ?? '';
  if (text === 'market') return 'market';
  if (text === 'limit') return 'limit';
  if (text === 'stopmarket') return 'stop';
  if (text === 'stoplimit') return 'stop_limit';
  if (text.includes('trail')) return 'trailing_stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  const text = raw?.toUpperCase() ?? '';
  switch (text) {
    case 'DAY':
      return 'day';
    case 'GTC':
      return 'gtc';
    case 'GTD':
      return 'gtd';
    case 'OPG':
    case 'OPEN':
      return 'opg';
    case 'CLO':
    case 'CLS':
    case 'CLOSE':
      return 'cls';
    case 'IOC':
      return 'ioc';
    case 'FOK':
      return 'fok';
    default:
      return 'other';
  }
}

function mapOrder(row: Record<string, unknown>, accountId: string): Order | null {
  const idRaw = row.OrderID ?? row.OrderId ?? row.id;
  const id = idRaw === undefined || idRaw === null ? null : String(idRaw);
  const symbol = optionalString(row.Symbol);
  if (id === null || id.length === 0 || symbol === null) return null;
  const action = optionalString(row.TradeAction)?.toUpperCase() ?? '';
  const side: OrderSide = action.includes('SELL') || action.includes('SHORT') ? 'sell' : 'buy';
  const rawType = optionalString(row.OrderType);
  const type = orderType(rawType);
  const rawStatus = optionalString(row.OrderStatus) ?? optionalString(row.Status);
  const status = orderStatus(rawStatus);
  const quantityRaw = optionalDecimalValue(row.Quantity);
  const quantity = quantityRaw === null ? null : absDecimal(quantityRaw);
  const filledRaw = optionalDecimalValue(row.FilledQuantity);
  const filledQuantity = filledRaw === null ? null : absDecimal(filledRaw);
  const limitPrice = optionalDecimalValue(row.LimitPrice);
  const stopPrice = optionalDecimalValue(row.StopPrice);
  const averageFillPrice =
    optionalDecimalValue(row.FillPrice) ??
    optionalDecimalValue(row.FilledPrice) ??
    optionalDecimalValue(row.AverageFillPrice);
  const fee = optionalDecimalValue(row.CommissionFee);
  const createdAt =
    optionalIsoTimestamp(BROKER_ID, row.OpenedDateTime ?? row.OpenedDate ?? row.CreatedDateTime, 'order.OpenedDateTime') ??
    new Date(0).toISOString();
  const updatedAt = optionalIsoTimestamp(BROKER_ID, row.ClosedDateTime ?? row.LastUpdateDateTime, 'order.ClosedDateTime');
  const filledAt =
    status === 'filled'
      ? optionalIsoTimestamp(BROKER_ID, row.ClosedDateTime ?? row.FilledDateTime, 'order.ClosedDateTime') ?? updatedAt
      : null;
  const rawTif = optionalString(row.TimeInForce) ?? optionalString(row.Duration);
  const tif = timeInForce(rawTif);
  const assetCls = assetClass(optionalString(row.AssetType) ?? optionalString(row.AssetClass));
  const currency = optionalString(row.Currency) ?? 'USD';
  const leg: OrderLeg = {
    symbol,
    name: null,
    assetClass: assetCls,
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
    name: null,
    assetClass: assetCls,
    side,
    type,
    status,
    timeInForce: tif,
    currency,
    quantity,
    filledQuantity,
    limitPrice,
    stopPrice,
    triggerPrice: null,
    averageFillPrice,
    fee,
    createdAt,
    updatedAt,
    submittedAt: createdAt,
    filledAt,
    cancelledAt: status === 'cancelled' ? updatedAt : null,
    expiresAt: optionalIsoTimestamp(BROKER_ID, row.ExpirationDate ?? row.GoodTillDate, 'order.ExpirationDate'),
    description: optionalString(row.Description) ?? `TradeStation ${type} ${side} order for ${symbol}`,
    legs: [leg],
    fieldNotes: notes({
      name: 'TradeStation order payloads do not include an instrument name.',
      currency:
        row.Currency === undefined
          ? 'TradeStation order payload did not include Currency; USD is used.'
          : 'Reported Currency.',
      limitPrice: limitPrice === null ? 'No limit price was reported for this order.' : undefined,
      stopPrice: stopPrice === null ? 'No stop price was reported for this order.' : undefined,
      triggerPrice: 'TradeStation order payloads do not include a separate trigger price.',
      averageFillPrice:
        averageFillPrice === null ? 'TradeStation order did not include a fill price.' : 'Reported fill price.',
      fee: fee === null ? 'TradeStation order did not include CommissionFee.' : 'Reported CommissionFee.',
      updatedAt: updatedAt === null ? 'TradeStation order did not include ClosedDateTime.' : undefined,
      filledAt: status === 'filled' ? 'The close time is used as filledAt.' : 'Order is not filled.',
      cancelledAt: status === 'cancelled' ? 'The close time is used as cancelledAt.' : 'Order is not cancelled.',
      expiresAt: row.ExpirationDate === undefined && row.GoodTillDate === undefined ? 'Order has no expiry timestamp.' : undefined,
      timeInForce:
        tif === 'other' && rawTif !== null
          ? `TradeStation time-in-force ${rawTif} is not mapped to a normalized value.`
          : undefined,
      type:
        type === 'other' && rawType !== null
          ? `TradeStation order type ${rawType} is not mapped to a more specific type.`
          : undefined,
      status:
        status === 'unknown' && rawStatus !== null
          ? `TradeStation order status ${rawStatus} is not mapped to a normalized status.`
          : undefined,
    }),
  };
}

/**
 * TradeStation connector, read only.
 * Uses an OAuth access token (live or sim). Read calls require a funded account.
 */
export class TradeStationConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'TradeStation',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api.tradestation.com/docs/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'TradeStation uses an OAuth access token passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const response = await tsGet<Record<string, unknown>>(request.http, credentials, '/brokerage/accounts');
    const count = arrayFromKeys(response, ['Accounts', 'accounts']).length;
    return { status: 'connected', credentials, accountCount: count };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tsGet<Record<string, unknown>>(
      context.http,
      credentials,
      '/brokerage/accounts',
    );
    return arrayFromKeys(response, ['Accounts', 'accounts']).map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const rawId = row.AccountID ?? row.AccountId ?? row.AccountId;
      const id = requireString(BROKER_ID, rawId === undefined ? undefined : String(rawId), 'account.AccountID');
      return {
        id,
        brokerId: BROKER_ID,
        name: `TradeStation ${optionalString(row.AccountType) ?? 'account'} ${id}`,
        type: accountType(optionalString(row.AccountType)),
        currency: optionalString(row.Currency) ?? 'USD',
        isDemo: credentials.environment === 'sim',
        status: optionalString(row.Status)?.toLowerCase().includes('closed') ? ('closed' as const) : ('active' as const),
      };
    });
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tsGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/brokerage/accounts/${encodeURIComponent(accountId)}/balances`,
    );
    const rows = arrayFromKeys(response, ['Balances', 'balances']);
    const now = context.clock().toISOString();
    return rows.map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const cash = optionalDecimalValue(row.CashBalance) ?? '0';
      const marketValue = optionalDecimalValue(row.MarketValue);
      const totalValue = optionalDecimalValue(row.Equity) ?? optionalDecimalValue(row.AccountBalance);
      return {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(row.Currency) ?? 'USD',
        cash,
        buyingPower: optionalDecimalValue(row.BuyingPower),
        marketValue,
        totalValue,
        updatedAt: now,
        fieldNotes: notes({
          cash: row.CashBalance === undefined ? 'TradeStation did not return CashBalance.' : 'Reported CashBalance.',
          buyingPower: row.BuyingPower === undefined ? 'TradeStation did not return BuyingPower.' : 'Reported BuyingPower.',
          marketValue: marketValue === null ? 'TradeStation did not return MarketValue.' : 'Reported MarketValue.',
          totalValue:
            row.Equity === undefined && row.AccountBalance === undefined
              ? 'TradeStation did not return Equity or AccountBalance.'
              : 'Reported Equity or AccountBalance.',
          updatedAt: 'TradeStation balances do not include a timestamp; the request time is used.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tsGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/brokerage/accounts/${encodeURIComponent(accountId)}/positions`,
    );
    const now = context.clock().toISOString();
    return arrayFromKeys(response, ['Positions', 'positions']).map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const symbol = requireString(BROKER_ID, row.Symbol, 'position.Symbol');
      const quantityRaw = requireDecimalValue(BROKER_ID, row.Quantity, 'position.Quantity');
      const quantity = absDecimal(quantityRaw);
      const side: 'long' | 'short' = quantityRaw.trim().startsWith('-') ? 'short' : 'long';
      const price = optionalDecimalValue(row.Last) ?? optionalDecimalValue(row.LastPrice);
      const averagePrice = optionalDecimalValue(row.AveragePrice);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      const marketValue = optionalDecimalValue(row.MarketValue);
      const unrealizedPnl = optionalDecimalValue(row.UnrealizedProfitLoss);
      const assetCls = assetClass(optionalString(row.AssetType));
      return {
        id: optionalString(row.PositionID) ?? `${assetCls}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.Description) ?? optionalString(row.AssetType),
        assetClass: assetCls,
        currency: optionalString(row.Currency) ?? 'USD',
        quantity,
        side,
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          name: optionalString(row.Description) === null ? 'TradeStation position did not include Description.' : undefined,
          price: price === null ? 'TradeStation position did not include Last.' : 'Reported Last.',
          averagePrice: averagePrice === null ? 'TradeStation position did not include AveragePrice.' : 'Reported AveragePrice.',
          costBasis:
            costBasis === null
              ? 'TradeStation position did not include AveragePrice, so costBasis cannot be derived.'
              : 'Derived as AveragePrice × quantity.',
          marketValue: marketValue === null ? 'TradeStation position did not include MarketValue.' : 'Reported MarketValue.',
          unrealizedPnl:
            unrealizedPnl === null ? 'TradeStation position did not include UnrealizedProfitLoss.' : 'Reported UnrealizedProfitLoss.',
          currency:
            row.Currency === undefined
              ? 'TradeStation position payload did not include Currency; USD is used.'
              : 'Reported Currency.',
        }),
      };
    });
  }

  async getTransactions(
    _context: ConnectorContext,
    _accountId: string,
    _query?: TransactionQuery,
  ): Promise<Transaction[]> {
    // TradeStation's public v3 brokerage API exposes orders, positions and balances, but no
    // cash transaction history endpoint. Return an empty list rather than inventing data.
    return [];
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
      const response = await tsGet<Record<string, unknown>>(
        context.http,
        credentials,
        `/brokerage/accounts/${encodeURIComponent(accountId)}/orders`,
      );
      for (const item of arrayFromKeys(response, ['Orders', 'orders'])) {
        if (typeof item === 'object' && item !== null) {
          const order = mapOrder(item as Record<string, unknown>, accountId);
          if (order !== null) orders.push(order);
        }
      }
    }

    if (parsed.status !== 'open') {
      const response = await tsGet<Record<string, unknown>>(
        context.http,
        credentials,
        `/brokerage/accounts/${encodeURIComponent(accountId)}/historicalorders`,
        {
          from: parsed.range.fromMs === null ? undefined : new Date(parsed.range.fromMs).toISOString(),
          to: parsed.range.toMs === null ? undefined : new Date(parsed.range.toMs).toISOString(),
        },
      );
      for (const item of arrayFromKeys(response, ['Orders', 'orders'])) {
        if (typeof item === 'object' && item !== null) {
          const order = mapOrder(item as Record<string, unknown>, accountId);
          if (order !== null && !orders.some((existing) => existing.id === order.id)) orders.push(order);
        }
      }
    }

    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // TradeStation OAuth tokens are revoked by the user in the TradeStation developer portal.
  }
}
