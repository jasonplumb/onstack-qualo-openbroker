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
  TransactionType,
} from '../../core/types.js';
import {
  arrayAtKey,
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
  requireDecimalValue,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'TRADIER';
const LIVE_BASE_URL = 'https://api.tradier.com/v1';
const SANDBOX_BASE_URL = 'https://sandbox.tradier.com/v1';

type TradierEnvironment = 'live' | 'sandbox';

type TradierCredentials = Credentials & {
  accessToken: string;
  environment: TradierEnvironment;
};

function normalizeCredentials(input: Credentials): TradierCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Tradier credentials require accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  const environmentRaw =
    typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (environmentRaw !== 'live' && environmentRaw !== 'sandbox') {
    throw new OpenBrokerError('INVALID_INPUT', 'Tradier environment must be live or sandbox.', {
      brokerId: BROKER_ID,
    });
  }
  return { accessToken, environment: environmentRaw };
}

function baseUrl(credentials: TradierCredentials): string {
  return credentials.environment === 'sandbox' ? SANDBOX_BASE_URL : LIVE_BASE_URL;
}

async function tradierGet<T>(
  http: HttpClient,
  credentials: TradierCredentials,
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

function unwrapList(container: unknown, key: string): unknown[] {
  if (container === null || container === undefined) return [];
  if (Array.isArray(container)) return container;
  if (typeof container === 'object') {
    return asArray((container as Record<string, unknown>)[key]);
  }
  return [];
}

function accountType(raw: string | null): Account['type'] {
  switch (raw?.toLowerCase()) {
    case 'cash':
      return 'cash';
    case 'margin':
      return 'margin';
    default:
      return 'individual';
  }
}

function assetClassForSymbol(symbol: string): AssetClass {
  return /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(symbol.toUpperCase()) ? 'option' : 'equity';
}

function transactionType(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('buy') || text.includes('purchase')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('deposit') || text.includes('transfer in')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('fee') || text.includes('commission') || text.includes('tax')) return 'fee';
  if (text.includes('interest')) return 'interest';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  return 'other';
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('partial')) return 'partially_filled';
  if (text === 'filled' || text.includes('filled')) return 'filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('expire')) return 'expired';
  if (text.includes('reject')) return 'rejected';
  if (text.includes('open') || text.includes('pending') || text.includes('submitted') || text.includes('accepted')) {
    return 'open';
  }
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase() ?? '';
  if (text === 'market') return 'market';
  if (text === 'limit') return 'limit';
  if (text === 'stop') return 'stop';
  if (text === 'stop_limit') return 'stop_limit';
  if (text.includes('trail')) return 'trailing_stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  switch (raw?.toLowerCase()) {
    case 'day':
      return 'day';
    case 'gtc':
      return 'gtc';
    case 'gtd':
      return 'gtd';
    case 'opg':
      return 'opg';
    case 'cls':
      return 'cls';
    case 'ioc':
      return 'ioc';
    case 'fok':
      return 'fok';
    default:
      return 'other';
  }
}

function mapOrder(
  row: Record<string, unknown>,
  accountId: string,
  environment: TradierEnvironment,
): Order | null {
  const id = optionalString(row.id === undefined ? undefined : String(row.id));
  const symbol = optionalString(row.symbol);
  if (id === null || symbol === null) return null;
  const sideRaw = optionalString(row.side)?.toLowerCase();
  const side: OrderSide = sideRaw === 'sell' || sideRaw === 'sell_short' ? 'sell' : 'buy';
  const rawType = optionalString(row.type) ?? optionalString(row.class);
  const type = orderType(rawType);
  const rawStatus = optionalString(row.status);
  const status = orderStatus(rawStatus);
  const quantityRaw = optionalDecimalValue(row.quantity);
  const quantity = quantityRaw === null ? null : absDecimal(quantityRaw);
  const filledRaw = optionalDecimalValue(row.exec_quantity) ?? optionalDecimalValue(row.filled_quantity);
  const filledQuantity = filledRaw === null ? null : absDecimal(filledRaw);
  const price = optionalDecimalValue(row.price);
  const limitPrice = type === 'limit' || type === 'stop_limit' ? price : null;
  const stopPrice = type === 'stop' || type === 'stop_limit' ? optionalDecimalValue(row.stop_price) : null;
  const averageFillPrice = optionalDecimalValue(row.avg_fill_price);
  const createdAt =
    optionalIsoTimestamp(BROKER_ID, row.created ?? row.transaction_date ?? row.date, 'order.created') ??
    new Date(0).toISOString();
  const updatedAt = optionalIsoTimestamp(BROKER_ID, row.last_update, 'order.last_update');
  const filledAt =
    status === 'filled' ? optionalIsoTimestamp(BROKER_ID, row.transaction_date ?? row.last_update, 'order.transaction_date') : null;
  const rawDuration = optionalString(row.duration);
  const tif = timeInForce(rawDuration);
  const assetClass = assetClassForSymbol(symbol);
  const leg: OrderLeg = {
    symbol,
    name: null,
    assetClass,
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
    assetClass,
    side,
    type,
    status,
    timeInForce: tif,
    currency: 'USD',
    quantity,
    filledQuantity,
    limitPrice,
    stopPrice,
    triggerPrice: null,
    averageFillPrice,
    fee: null,
    createdAt,
    updatedAt,
    submittedAt: createdAt,
    filledAt,
    cancelledAt: status === 'cancelled' ? updatedAt : null,
    expiresAt: optionalIsoTimestamp(BROKER_ID, row.expiration, 'order.expiration'),
    description: `Tradier ${type} ${side} order for ${symbol}`,
    legs: [leg],
    fieldNotes: notes({
      name: 'Tradier order payloads do not include an instrument name.',
      currency: 'Tradier order payloads do not include a currency; USD is used.',
      assetClass:
        assetClass === 'equity' ? 'Tradier symbol does not identify an option; equity is assumed.' : undefined,
      limitPrice: limitPrice === null ? 'No limit price was reported for this order.' : undefined,
      stopPrice: stopPrice === null ? 'No stop price was reported for this order.' : undefined,
      triggerPrice: 'Tradier order payloads do not include a separate trigger price.',
      averageFillPrice:
        averageFillPrice === null ? 'Tradier order did not include avg_fill_price.' : 'Reported avg_fill_price.',
      fee: 'Tradier order payloads do not include a fee field in this mapping.',
      updatedAt: updatedAt === null ? 'Tradier order did not include last_update.' : 'Reported last_update.',
      filledAt: filledAt === null ? 'Order is not filled.' : 'Reported transaction_date.',
      cancelledAt: status === 'cancelled' ? 'Reported last_update is used as cancelledAt.' : 'Order is not cancelled.',
      expiresAt: row.expiration === undefined ? 'Tradier order did not include expiration.' : 'Reported expiration.',
      timeInForce:
        tif === 'other' && rawDuration !== null
          ? `Tradier duration ${rawDuration} is not mapped to a normalized value.`
          : undefined,
      type:
        type === 'other' && rawType !== null
          ? `Tradier order type ${rawType} is not mapped to a more specific type.`
          : undefined,
      status:
        status === 'unknown' && rawStatus !== null
          ? `Tradier order status ${rawStatus} is not mapped to a normalized status.`
          : undefined,
      description: environment === 'sandbox' ? 'Tradier sandbox order.' : undefined,
    }),
  };
}

/**
 * Tradier Brokerage connector, read only.
 * Uses a user-created personal access token (live or sandbox).
 */
export class TradierConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Tradier',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.tradier.com/overview/authentication',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Tradier uses a personal access token passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const profile = await tradierGet<Record<string, unknown>>(request.http, credentials, '/user/profile');
    const count = unwrapList(profile.profile, 'account').length;
    return { status: 'connected', credentials, accountCount: count };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tradierGet<Record<string, unknown>>(
      context.http,
      credentials,
      '/user/profile',
    );
    const accounts = unwrapList(response.profile, 'account');
    return accounts.map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const id = requireString(BROKER_ID, row.account_number, 'account.account_number');
      return {
        id,
        brokerId: BROKER_ID,
        name: `Tradier ${optionalString(row.type) ?? 'account'} ${id}`,
        type: accountType(optionalString(row.type)),
        currency: 'USD',
        isDemo: credentials.environment === 'sandbox',
        status: 'active' as const,
      };
    });
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tradierGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/balances`,
    );
    const balances =
      typeof response.balances === 'object' && response.balances !== null
        ? (response.balances as Record<string, unknown>)
        : {};
    const cash = optionalDecimalValue(balances.total_cash) ?? '0';
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'USD',
        cash,
        buyingPower:
          optionalDecimalValue(balances.stock_buying_power) ??
          optionalDecimalValue(balances.option_buying_power) ??
          optionalDecimalValue(balances.buying_power),
        marketValue: optionalDecimalValue(balances.market_value),
        totalValue: optionalDecimalValue(balances.total_equity),
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: balances.total_cash === undefined ? 'Tradier did not return total_cash.' : 'Reported total_cash.',
          buyingPower:
            balances.stock_buying_power === undefined &&
            balances.option_buying_power === undefined &&
            balances.buying_power === undefined
              ? 'Tradier did not return a buying power field.'
              : 'Reported stock_buying_power, option_buying_power or buying_power.',
          marketValue: balances.market_value === undefined ? 'Tradier did not return market_value.' : 'Reported market_value.',
          totalValue: balances.total_equity === undefined ? 'Tradier did not return total_equity.' : 'Reported total_equity.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tradierGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/positions`,
    );
    const now = context.clock().toISOString();
    return unwrapList(response.positions, 'position').map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const quantityRaw = requireDecimalValue(BROKER_ID, row.quantity, 'position.quantity');
      const quantity = absDecimal(quantityRaw);
      const side: 'long' | 'short' = quantityRaw.trim().startsWith('-') ? 'short' : 'long';
      const costBasis = optionalDecimalValue(row.cost_basis);
      return {
        id: optionalString(row.id === undefined ? undefined : String(row.id)) ?? symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: null,
        assetClass: assetClassForSymbol(symbol),
        currency: 'USD',
        quantity,
        side,
        price: null,
        averagePrice: null,
        costBasis,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          name: 'Tradier positions do not include an instrument name.',
          assetClass:
            assetClassForSymbol(symbol) === 'equity'
              ? 'Tradier symbol does not identify an option; equity is assumed.'
              : undefined,
          price: 'Tradier positions endpoint does not return a last price.',
          averagePrice: 'Tradier positions do not return an average price per unit; costBasis is reported separately.',
          costBasis: costBasis === null ? 'Tradier did not return cost_basis.' : 'Reported cost_basis.',
          marketValue: 'Tradier positions endpoint does not return a current market value in this mapping.',
          unrealizedPnl: 'Tradier positions endpoint does not return unrealized P&L in this mapping.',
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
    const output: Transaction[] = [];

    for (let page = 1; page <= maxPages; page += 1) {
      const response = await tradierGet<Record<string, unknown>>(
        context.http,
        credentials,
        `/accounts/${encodeURIComponent(accountId)}/history`,
        {
          page,
          limit: 100,
          start: range.fromMs === null ? undefined : new Date(range.fromMs).toISOString().slice(0, 10),
          end: range.toMs === null ? undefined : new Date(range.toMs).toISOString().slice(0, 10),
        },
      );
      const events = unwrapList(response.history, 'event');
      events.forEach((item, index) => {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        const rawType = optionalString(row.type) ?? optionalString(row.event);
        const type = transactionType(rawType);
        const tradeDate = requireIsoTimestamp(
          BROKER_ID,
          row.trade_date ?? row.date,
          'history.trade_date',
        );
        const quantity = optionalDecimalValue(row.quantity);
        const price = optionalDecimalValue(row.price);
        const absQuantity = quantity === null ? null : absDecimal(quantity);
        const derivedAmount =
          absQuantity !== null && price !== null ? multiplyDecimals(absQuantity, price) : null;
        const reportedAmount = optionalDecimalValue(row.amount);
        const amount =
          type === 'buy'
            ? derivedAmount !== null
              ? subtractDecimals('0', derivedAmount)
              : reportedAmount
            : type === 'sell'
              ? derivedAmount ?? reportedAmount
              : type === 'withdrawal' || type === 'fee'
                ? reportedAmount === null
                  ? null
                  : subtractDecimals('0', absDecimal(reportedAmount))
                : reportedAmount;
        const symbol = optionalString(row.symbol);
        const currency = optionalString(row.currency) ?? 'USD';
        const description = optionalString(row.description) ?? `Tradier ${rawType ?? 'transaction'}`;
        const settlementDate = optionalIsoTimestamp(
          BROKER_ID,
          row.settlement_date,
          'history.settlement_date',
        );
        const fee = optionalDecimalValue(row.commission);
        output.push({
          id: `tradier-${tradeDate}-${symbol ?? 'cash'}-${page}-${index}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: optionalString(row.status)?.toLowerCase().includes('cancel') ? 'cancelled' : 'settled',
          symbol,
          name: null,
          currency,
          quantity: type === 'buy' || type === 'sell' ? absQuantity : quantity,
          price,
          costBasis: null,
          amount,
          fee: fee === null ? null : absDecimal(fee),
          tradeDate,
          settlementDate,
          description,
          fieldNotes: notes({
            symbol: symbol === null ? 'Tradier history event did not include a symbol.' : undefined,
            name: 'Tradier history events do not include an instrument name.',
            quantity: quantity === null ? 'Tradier history event did not include quantity.' : undefined,
            price: price === null ? 'Tradier history event did not include price.' : undefined,
            costBasis: 'Tradier history events do not report cost basis.',
            amount:
              amount === null
                ? 'Tradier history event did not include amount.'
                : 'Derived from price × quantity where available, otherwise reported amount.',
            fee: fee === null ? 'Tradier history event did not include commission.' : 'Reported commission.',
            settlementDate: settlementDate === null ? 'Tradier history event did not include settlement_date.' : undefined,
            type:
              type === 'other' && rawType !== null
                ? `Tradier history type ${rawType} is not mapped to a more specific type.`
                : undefined,
          }),
        });
      });
      if (events.length < 100) break;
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
    const response = await tradierGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/orders`,
    );
    const orders = unwrapList(response.orders, 'order')
      .map((item) => {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        return mapOrder(row, accountId, credentials.environment);
      })
      .filter((order): order is Order => order !== null);
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Tradier personal tokens are regenerated by the user in the web portal.
  }
}
