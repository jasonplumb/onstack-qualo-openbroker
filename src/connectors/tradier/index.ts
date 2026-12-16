import { absDecimal, addDecimals, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  AccountStatus,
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
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireDecimalValue,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'TRADIER';

type TradierCredentials = Credentials & {
  accessToken: string;
  environment: 'live' | 'sandbox';
};

function normalizeCredentials(input: Credentials): TradierCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Tradier credentials require accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  const rawEnv = optionalString(input.environment)?.toLowerCase();
  const environment = rawEnv === 'sandbox' || rawEnv === 'demo' ? 'sandbox' : 'live';
  return { accessToken, environment };
}

function baseUrl(credentials: TradierCredentials): string {
  return credentials.environment === 'sandbox'
    ? 'https://sandbox.tradier.com/v1'
    : 'https://api.tradier.com/v1';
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

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function accountStatus(raw: string | null): AccountStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('active')) return 'active';
  if (text.includes('closed')) return 'closed';
  return 'unknown';
}

function optionAssetClass(raw: string | null): AssetClass {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('OPTION')) return 'option';
  if (text.includes('ETF')) return 'etf';
  return 'equity';
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('partially_filled')) return 'partially_filled';
  if (text === 'filled') return 'filled';
  if (text.includes('cancel') || text.includes('expired')) return 'cancelled';
  if (text.includes('reject')) return 'rejected';
  if (text === 'open' || text.includes('pending') || text.includes('submitted')) return 'open';
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase() ?? '';
  if (text === 'market') return 'market';
  if (text === 'limit') return 'limit';
  if (text.includes('stop_limit') || text.includes('stop limit')) return 'stop_limit';
  if (text.includes('stop')) return 'stop';
  if (text.includes('trail')) return 'trailing_stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  const text = raw?.toLowerCase() ?? '';
  if (text === 'day') return 'day';
  if (text === 'gtc') return 'gtc';
  if (text === 'pre' || text === 'post') return 'day';
  return 'other';
}

function transactionType(tx: Record<string, unknown>): TransactionType {
  const text = `${optionalString(tx.type) ?? ''} ${optionalString(tx.transaction_type) ?? ''} ${optionalString(tx.description) ?? ''}`.toLowerCase();
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('buy') && !text.includes('sell')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw') || text.includes('wire out') || text.includes('ach out')) return 'withdrawal';
  if (text.includes('fee') || text.includes('commission')) return 'fee';
  if (text.includes('interest')) return 'interest';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  return 'other';
}

/**
 * Tradier connector, read only.
 * Uses a personal access token for the brokerage API, live or sandbox.
 */
export class TradierConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Tradier',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.tradier.com/docs/overview',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Tradier uses a personal access token passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const response = await tradierGet<Record<string, unknown>>(
      request.http,
      credentials,
      '/user/profile',
    );
    const profile = asRecord(response.profile);
    const accounts = asArray(profile.account);
    return { status: 'connected', credentials, accountCount: accounts.length };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tradierGet<Record<string, unknown>>(
      context.http,
      credentials,
      '/user/profile',
    );
    const profile = asRecord(response.profile);
    return asArray(profile.account).map((item) => {
      const row = asRecord(item);
      const id = requireString(
        BROKER_ID,
        row.account_number === undefined ? undefined : String(row.account_number),
        'account.account_number',
      );
      return {
        id,
        brokerId: BROKER_ID,
        name: optionalString(row.description) ?? `Tradier account ${id}`,
        type: optionalString(row.type)?.toLowerCase().includes('margin') ? 'margin' : 'cash',
        currency: 'USD',
        isDemo: credentials.environment === 'sandbox',
        status: accountStatus(optionalString(row.status)),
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
    const balances = asRecord(response.balances);
    const accountType = optionalString(balances.account_type)?.toLowerCase() ?? '';
    const isMargin = accountType.includes('margin');
    const margin = asRecord(balances.margin);
    const cashNode = asRecord(balances.cash);
    let cash = optionalDecimalValue(cashNode.cash_available);
    if (cash === null) {
      const totalCash = optionalDecimalValue(cashNode.total_cash);
      const marketValue = optionalDecimalValue(cashNode.market_value);
      if (totalCash !== null && marketValue !== null) {
        cash = subtractDecimals(totalCash, marketValue);
      } else {
        cash = totalCash;
      }
    }
    const totalEquity = optionalDecimalValue(balances.total_equity);
    const marketValue = optionalDecimalValue(balances.market_value);
    const buyingPower =
      optionalDecimalValue(margin.stock_buying_power) ??
      optionalDecimalValue(margin.buying_power) ??
      optionalDecimalValue(balances.buying_power) ??
      (isMargin ? null : cash);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'USD',
        cash: cash ?? '0',
        buyingPower,
        marketValue,
        totalValue: totalEquity,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash:
            cash === null
              ? 'Tradier did not return cash_available or total_cash.'
              : 'Derived from cash_available or total_cash minus market_value.',
          buyingPower:
            buyingPower === null
              ? 'Tradier did not return a buying power field for this account type.'
              : 'Reported margin stock buying power or account buying power.',
          marketValue: marketValue === null ? 'Tradier did not return market_value.' : 'Reported market_value.',
          totalValue: totalEquity === null ? 'Tradier did not return total_equity.' : 'Reported total_equity.',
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
    const positionsNode = asRecord(response.positions);
    const rows = asArray(positionsNode.position);
    const now = context.clock().toISOString();
    return rows.map((item) => {
      const row = asRecord(item);
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const rawQty = requireDecimalValue(BROKER_ID, row.quantity, 'position.quantity');
      const quantity = absDecimal(rawQty);
      const side: 'long' | 'short' = rawQty.trim().startsWith('-') ? 'short' : 'long';
      const rawClass = optionalString(row.type) ?? optionalString(row.asset_class);
      const assetClass = optionAssetClass(rawClass);
      return {
        id: symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: null,
        assetClass,
        currency: 'USD',
        quantity,
        side,
        price: null,
        averagePrice: null,
        costBasis: optionalDecimalValue(row.cost_basis),
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          name: 'Tradier position payloads do not include an instrument name.',
          assetClass:
            rawClass === null
              ? 'Tradier position did not include a type; equity is used.'
              : `Derived from Tradier position type ${rawClass}.`,
          currency: 'Tradier position payloads do not include a currency; USD is used.',
          price: 'Tradier positions do not report a current price per unit.',
          averagePrice: 'Tradier positions report a total cost basis, not an average unit price.',
          costBasis:
            optionalDecimalValue(row.cost_basis) === null
              ? 'Tradier position did not include cost_basis.'
              : 'Reported cost_basis.',
          marketValue: 'Tradier positions do not report a market value in this mapping.',
          unrealizedPnl: 'Tradier positions do not report unrealized profit and loss in this mapping.',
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
    normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const nowMs = context.clock().getTime();
    const fromMs = range.fromMs ?? nowMs - 30 * 86_400_000;
    const toMs = range.toMs ?? nowMs;
    const response = await tradierGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/history`,
      {
        start: new Date(fromMs).toISOString().slice(0, 10),
        end: new Date(toMs).toISOString().slice(0, 10),
        limit: 250,
      },
    );
    const history = asRecord(response.history);
    const output: Transaction[] = [];
    asArray(history.event).forEach((item, index) => {
      const row = asRecord(item);
      const date = optionalString(row.date);
      if (date === null) return;
      const tradeDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? `${date}T${optionalString(row.time) ?? '00:00:00'}.000Z`
        : requireIsoDate(BROKER_ID, date);
      const rawType = transactionType(row);
      const quantityRaw = optionalDecimalValue(row.quantity);
      const quantity = quantityRaw === null ? null : absDecimal(quantityRaw);
      const price = optionalDecimalValue(row.price);
      const amountRaw = optionalDecimalValue(row.amount);
      const fee = optionalDecimalValue(row.fee) ?? optionalDecimalValue(row.commission);
      const amount =
        rawType === 'buy' || rawType === 'withdrawal' || rawType === 'fee'
          ? subtractDecimals('0', absDecimal(amountRaw ?? '0'))
          : amountRaw;
      const symbol = optionalString(row.symbol);
      output.push({
        id: `tradier-${optionalString(row.id) ?? `${date}-${index}`}`,
        accountId,
        brokerId: BROKER_ID,
        type: rawType,
        status: 'settled',
        symbol,
        name: null,
        currency: 'USD',
        quantity,
        price,
        costBasis: null,
        amount: amountRaw === null && rawType !== 'buy' && rawType !== 'withdrawal' && rawType !== 'fee' ? null : amount,
        fee,
        tradeDate,
        settlementDate: null,
        description: optionalString(row.description) ?? `Tradier ${rawType}`,
        fieldNotes: notes({
          symbol: symbol === null ? 'Tradier history event did not include a symbol.' : undefined,
          name: 'Tradier history events do not include an instrument name.',
          currency: 'Tradier history events do not include a currency; USD is used.',
          quantity: quantity === null ? 'Tradier history event did not include quantity.' : undefined,
          price: price === null ? 'Tradier history event did not include price.' : undefined,
          costBasis: 'Tradier history events do not report per-transaction cost basis.',
          amount:
            amountRaw === null
              ? 'Tradier history event did not include amount.'
              : 'Reported amount, signed by transaction type.',
          fee: fee === null ? 'Tradier history event did not include fee or commission.' : undefined,
          settlementDate: 'Tradier history events do not report a settlement date.',
          tradeDate: 'Tradier event date and time are combined as UTC.',
        }),
      });
    });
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
    const ordersNode = asRecord(response.orders);
    const orders: Order[] = [];
    for (const item of asArray(ordersNode.order)) {
      const row = asRecord(item);
      const id = requireString(
        BROKER_ID,
        row.id === undefined ? undefined : String(row.id),
        'order.id',
      );
      const rawStatus = optionalString(row.status);
      const status = orderStatus(rawStatus);
      const createdAt = requireIsoDate(BROKER_ID, requireString(BROKER_ID, row.create_date, 'order.create_date'));
      const updatedAt = optionalString(row.transaction_date) === null
        ? null
        : requireIsoDate(BROKER_ID, requireString(BROKER_ID, row.transaction_date, 'order.transaction_date'));
      const legs: OrderLeg[] = [];
      const legRows = asArray(row.leg);
      let totalFilled = '0';
      let hasFilled = false;
      for (const legItem of legRows) {
        const legRow = asRecord(legItem);
        const legSymbol = requireString(BROKER_ID, legRow.symbol, 'order.leg.symbol');
        const legSide: OrderSide = optionalString(legRow.side)?.toLowerCase() === 'sell' ? 'sell' : 'buy';
        const legQty = optionalDecimalValue(legRow.quantity);
        const legFilled = optionalDecimalValue(legRow.exec_quantity);
        if (legFilled !== null) {
          totalFilled = addDecimals(totalFilled, legFilled);
          hasFilled = true;
        }
        legs.push({
          symbol: legSymbol,
          name: null,
          assetClass: optionAssetClass(optionalString(legRow.option_symbol) === null ? null : 'option'),
          side: legSide,
          quantity: legQty,
          filledQuantity: legFilled,
          averageFillPrice: null,
          status,
        });
      }
      if (legs.length === 0) {
        const symbol = requireString(BROKER_ID, row.symbol, 'order.symbol');
        const legSide: OrderSide = optionalString(row.side)?.toLowerCase() === 'sell' ? 'sell' : 'buy';
        legs.push({
          symbol,
          name: null,
          assetClass: optionAssetClass(optionalString(row.class)),
          side: legSide,
          quantity: optionalDecimalValue(row.quantity),
          filledQuantity: null,
          averageFillPrice: null,
          status,
        });
      }
      const first = legs[0]!;
      const rawType = optionalString(row.type);
      const type = orderType(rawType);
      const rawTif = optionalString(row.duration);
      const tif = timeInForce(rawTif);
      const quantity = optionalDecimalValue(row.quantity) ?? first.quantity;
      const filledQuantity = hasFilled ? totalFilled : optionalDecimalValue(row.exec_quantity);
      orders.push({
        id,
        accountId,
        brokerId: BROKER_ID,
        symbol: first.symbol,
        name: null,
        assetClass: first.assetClass,
        side: first.side,
        type,
        status,
        timeInForce: tif,
        currency: 'USD',
        quantity,
        filledQuantity,
        limitPrice: optionalDecimalValue(row.price),
        stopPrice: optionalDecimalValue(row.stop_price),
        triggerPrice: null,
        averageFillPrice: null,
        fee: null,
        createdAt,
        updatedAt: updatedAt ?? createdAt,
        submittedAt: createdAt,
        filledAt: status === 'filled' ? updatedAt ?? createdAt : null,
        cancelledAt: status === 'cancelled' ? updatedAt : null,
        expiresAt: null,
        description: optionalString(row.description) ?? `Tradier ${type} ${first.side} order for ${first.symbol}`,
        legs,
        fieldNotes: notes({
          name: 'Tradier order payloads do not include an instrument name.',
          assetClass:
            legs.some((leg) => leg.assetClass === 'option')
              ? 'At least one order leg is an option.'
              : undefined,
          currency: 'Tradier order payloads do not include a currency; USD is used.',
          limitPrice: optionalDecimalValue(row.price) === null ? 'Tradier order did not include price.' : undefined,
          stopPrice: optionalDecimalValue(row.stop_price) === null ? 'Tradier order did not include stop_price.' : undefined,
          triggerPrice: 'Tradier orders do not include a separate trigger price in this mapping.',
          averageFillPrice: 'Tradier order payloads do not include an average fill price.',
          fee: 'Tradier order payloads do not include a fee field.',
          updatedAt: updatedAt === null ? 'Tradier order did not include transaction_date; create_date is used.' : undefined,
          filledAt: status === 'filled' ? 'The transaction date is used as filledAt when present.' : 'Order is not filled.',
          cancelledAt: status === 'cancelled' ? 'The transaction date is used as cancelledAt when present.' : 'Order is not cancelled.',
          expiresAt: 'Tradier order payloads do not include an expiry timestamp.',
          timeInForce:
            tif === 'other' && rawTif !== null
              ? `Tradier duration ${rawTif} is not mapped to a normalized value.`
              : undefined,
          type:
            type === 'other' && rawType !== null
              ? `Tradier order type ${rawType} is not mapped to a more specific order type.`
              : undefined,
          status:
            status === 'unknown' && rawStatus !== null
              ? `Tradier order status ${rawStatus} is not mapped to a normalized status.`
              : undefined,
        }),
      });
    }
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Tradier personal access tokens are revoked in the Tradier dashboard.
  }
}

function requireIsoDate(brokerId: string, value: string): string {
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) {
    const date = new Date(`${text.replace(' ', 'T')}Z`);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return `${text}T00:00:00.000Z`;
  }
  throw new OpenBrokerError('INVALID_BROKER_RESPONSE', `${brokerId} returned an invalid timestamp.`, {
    brokerId,
    details: { value: text.slice(0, 64) },
  });
}
