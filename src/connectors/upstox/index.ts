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
  inRange,
  isoFromUnix,
  normalizeLimit,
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

const BROKER_ID = 'UPSTOX';
const BASE_URL = 'https://api.upstox.com/v2';

type UpstoxCredentials = Credentials & { accessToken: string };

function normalizeCredentials(input: Credentials): UpstoxCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Upstox credentials require accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  return { accessToken };
}

async function upstoxGet<T>(
  http: HttpClient,
  credentials: UpstoxCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${BASE_URL}${path}`,
      query,
      headers: {
        authorization: `Bearer ${credentials.accessToken}`,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.accessToken],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Upstox returned no response data.', {
      brokerId: BROKER_ID,
    });
  }
  if (response.status === 'error') {
    const errors = Array.isArray(response.errors) ? response.errors : [];
    const first = errors[0];
    const firstRecord =
      typeof first === 'object' && first !== null ? (first as Record<string, unknown>) : {};
    const rawMessage = optionalString(firstRecord.message) ?? 'Upstox rejected the request.';
    const message = rawMessage.split(credentials.accessToken).join('[redacted]').slice(0, 300);
    const code = optionalString(firstRecord.code) ?? '';
    const lower = `${code} ${message}`.toLowerCase();
    if (lower.includes('token') || lower.includes('auth') || code === 'UDAPI100050' || code === 'UDAPI100068') {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { brokerCode: code } });
    }
    if (lower.includes('permission') || lower.includes('not allowed')) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { brokerCode: code } });
    }
    if (lower.includes('rate limit') || lower.includes('too many')) {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true, details: { brokerCode: code } });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { brokerCode: code } });
  }
  return (response.data ?? response) as T;
}

function upstoxTime(value: unknown, field: string): string {
  if (typeof value === 'number') {
    const iso = isoFromUnix(value, 'ms');
    if (iso !== null) return iso;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const iso = isoFromUnix(Number(value.trim()), 'ms');
    if (iso !== null) return iso;
  }
  return requireIsoTimestamp(BROKER_ID, value, field);
}

function transactionType(raw: string | null): 'buy' | 'sell' {
  return raw?.toUpperCase().includes('SELL') ? 'sell' : 'buy';
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase().replace(/[\s_-]/g, '') ?? '';
  if (text.includes('partial')) return 'partially_filled';
  if (text === 'complete' || text === 'completed' || text === 'filled') return 'filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('reject')) return 'rejected';
  if (text.includes('expire')) return 'expired';
  if (
    text === 'open' ||
    text === 'pending' ||
    text === 'triggerpending' ||
    text.includes('validationpending') ||
    text.includes('putorderreqreceived') ||
    text.includes('modifypending') ||
    text.includes('aftermarketorderreqreceived') ||
    text.includes('openpendingconfirmation')
  ) {
    return 'open';
  }
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase().replace(/[\s_-]/g, '') ?? '';
  if (text === 'market') return 'market';
  if (text === 'limit') return 'limit';
  if (text === 'stoploss' || text === 'stoplossmarket') return 'stop';
  if (text === 'stoplosslimit') return 'stop_limit';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  switch (raw?.toUpperCase()) {
    case 'DAY':
      return 'day';
    case 'IOC':
      return 'ioc';
    case 'GTD':
      return 'gtd';
    case 'GTC':
      return 'gtc';
    default:
      return 'other';
  }
}

function parseFunds(data: Record<string, unknown>): Record<string, unknown> {
  const equity = data.equity;
  if (typeof equity === 'object' && equity !== null) {
    return equity as Record<string, unknown>;
  }
  return data;
}

/**
 * Upstox connector, read only.
 * Uses an OAuth access token or an Analytics Token (Analytics Tokens need a static IP).
 */
export class UpstoxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Upstox',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://upstox.com/developer/api-documentation/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Upstox uses an access token passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await upstoxGet<Record<string, unknown>>(request.http, credentials, '/user/profile');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const profile = await upstoxGet<Record<string, unknown>>(context.http, credentials, '/user/profile');
    const userId = optionalString(profile.user_id) ?? 'upstox';
    const userName = optionalString(profile.user_name);
    return [
      {
        id: userId,
        brokerId: BROKER_ID,
        name: userName === null ? 'Upstox account' : `Upstox ${userName}`,
        type: 'individual',
        currency: 'INR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await upstoxGet<Record<string, unknown>>(
      context.http,
      credentials,
      '/user/get-funds-and-margin',
    );
    const funds = parseFunds(data);
    const cash =
      optionalDecimalValue(funds.available_cash) ??
      optionalDecimalValue(funds.closing_balance) ??
      optionalDecimalValue(funds.opening_balance) ??
      '0';
    const buyingPower =
      optionalDecimalValue(funds.available_margin) ?? optionalDecimalValue(funds.available_funds);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash,
        buyingPower,
        marketValue: optionalDecimalValue(funds.equity_market_value),
        totalValue: optionalDecimalValue(funds.net),
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash:
            funds.available_cash !== undefined
              ? 'Reported available_cash.'
              : funds.closing_balance !== undefined
                ? 'Reported closing_balance.'
                : funds.opening_balance !== undefined
                  ? 'Reported opening_balance.'
                  : 'Upstox funds did not include a cash balance.',
          buyingPower:
            buyingPower === null
              ? 'Upstox funds did not include available_margin or available_funds.'
              : 'Reported available_margin or available_funds.',
          marketValue:
            funds.equity_market_value === undefined
              ? 'Upstox funds did not include equity_market_value.'
              : 'Reported equity_market_value.',
          totalValue: funds.net === undefined ? 'Upstox funds did not include net.' : 'Reported net.',
          currency: 'Upstox funds payload does not include currency; INR is used.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    const positions: Position[] = [];

    const shortTerm = await upstoxGet<unknown>(
      context.http,
      credentials,
      '/portfolio/short-term-positions',
    );
    for (const item of asArray(shortTerm)) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Record<string, unknown>;
      const symbol =
        optionalString(row.trading_symbol) ?? optionalString(row.tradingsymbol) ?? optionalString(row.symbol);
      if (symbol === null) continue;
      const quantityRaw = requireDecimalValue(BROKER_ID, row.quantity, 'position.quantity');
      const quantity = absDecimal(quantityRaw);
      const averagePrice = optionalDecimalValue(row.average_price);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      const exchange = optionalString(row.exchange);
      const product = optionalString(row.product);
      positions.push({
        id: optionalString(row.instrument_token) ?? `${exchange ?? 'NSE'}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.company_name),
        assetClass: 'equity',
        currency: 'INR',
        quantity,
        side: quantityRaw.trim().startsWith('-') ? 'short' : 'long',
        price: optionalDecimalValue(row.last_price),
        averagePrice,
        costBasis,
        marketValue: optionalDecimalValue(row.market_value),
        unrealizedPnl: optionalDecimalValue(row.pnl),
        asOf: now,
        fieldNotes: notes({
          name: optionalString(row.company_name) === null ? 'Upstox position did not include company_name.' : undefined,
          assetClass: 'Upstox position payload does not identify derivatives; equity is assumed.',
          price: row.last_price === undefined ? 'Upstox position did not include last_price.' : 'Reported last_price.',
          averagePrice: averagePrice === null ? 'Upstox position did not include average_price.' : 'Reported average_price.',
          costBasis:
            costBasis === null
              ? 'Upstox position did not include average_price, so costBasis cannot be derived.'
              : 'Derived as average_price × quantity.',
          marketValue: row.market_value === undefined ? 'Upstox position did not include market_value.' : 'Reported market_value.',
          unrealizedPnl: row.pnl === undefined ? 'Upstox position did not include pnl.' : 'Reported pnl.',
          product: product === null ? 'Upstox position did not include product.' : `Product: ${product}.`,
          currency: 'Upstox positions payload does not include currency; INR is used.',
        }),
      });
    }

    const longTerm = await upstoxGet<unknown>(context.http, credentials, '/portfolio/long-term-holdings');
    for (const item of asArray(longTerm)) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Record<string, unknown>;
      const symbol = optionalString(row.trading_symbol) ?? optionalString(row.tradingsymbol) ?? optionalString(row.symbol);
      if (symbol === null) continue;
      if (positions.some((position) => position.symbol === symbol)) continue;
      const quantityRaw = requireDecimalValue(BROKER_ID, row.quantity, 'holding.quantity');
      const quantity = absDecimal(quantityRaw);
      const averagePrice = optionalDecimalValue(row.average_price);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      positions.push({
        id: optionalString(row.isin) ?? `holding:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.company_name),
        assetClass: 'equity',
        currency: 'INR',
        quantity,
        side: quantityRaw.trim().startsWith('-') ? 'short' : 'long',
        price: optionalDecimalValue(row.last_price),
        averagePrice,
        costBasis,
        marketValue: optionalDecimalValue(row.market_value),
        unrealizedPnl: optionalDecimalValue(row.pnl),
        asOf: now,
        fieldNotes: notes({
          name: optionalString(row.company_name) === null ? 'Upstox holding did not include company_name.' : undefined,
          assetClass: 'Upstox long-term holdings are equity; equity is used.',
          price: row.last_price === undefined ? 'Upstox holding did not include last_price.' : 'Reported last_price.',
          averagePrice: averagePrice === null ? 'Upstox holding did not include average_price.' : 'Reported average_price.',
          costBasis:
            costBasis === null
              ? 'Upstox holding did not include average_price, so costBasis cannot be derived.'
              : 'Derived as average_price × quantity.',
          marketValue: row.market_value === undefined ? 'Upstox holding did not include market_value.' : 'Reported market_value.',
          unrealizedPnl: row.pnl === undefined ? 'Upstox holding did not include pnl.' : 'Reported pnl.',
          currency: 'Upstox holdings payload does not include currency; INR is used.',
        }),
      });
    }

    return positions;
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const trades = await upstoxGet<unknown>(
      context.http,
      credentials,
      '/order/trades/get-trades-for-day',
    );
    const output: Transaction[] = [];
    for (const item of asArray(trades)) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Record<string, unknown>;
      const tradeId = requireString(
        BROKER_ID,
        row.trade_id ?? row.exchange_trade_id,
        'trade.trade_id',
      );
      const symbol = requireString(
        BROKER_ID,
        optionalString(row.trading_symbol) ?? row.symbol,
        'trade.trading_symbol',
      );
      const rawSide = optionalString(row.transaction_type);
      const type = transactionType(rawSide);
      const quantity = absDecimal(requireDecimalValue(BROKER_ID, row.quantity, 'trade.quantity'));
      const price =
        optionalDecimalValue(row.price) ?? optionalDecimalValue(row.average_price);
      const gross = price === null ? null : multiplyDecimals(price, quantity);
      const amount =
        gross === null ? null : type === 'buy' ? subtractDecimals('0', gross) : gross;
      const tradeDate = upstoxTime(
        row.trade_timestamp ?? row.order_timestamp ?? row.exchange_timestamp,
        'trade.trade_timestamp',
      );
      const fee = optionalDecimalValue(row.commission) ?? optionalDecimalValue(row.taxes);
      output.push({
        id: `upstox-trade-${tradeId}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: null,
        currency: 'INR',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: fee === null ? null : absDecimal(fee),
        tradeDate,
        settlementDate: null,
        description: `Upstox ${type} ${quantity} ${symbol}`,
        fieldNotes: notes({
          name: 'Upstox trade rows do not include an instrument name.',
          currency: 'Upstox trade rows do not include currency; INR is used.',
          costBasis: 'Upstox trade rows do not report cost basis.',
          amount:
            amount === null
              ? 'Upstox trade did not include price or average_price.'
              : 'Derived as price × quantity, signed by side.',
          fee: fee === null ? 'Upstox trade row did not include commission or taxes.' : 'Reported commission or taxes.',
          settlementDate: 'Upstox trade rows do not report a settlement date.',
          tradeDate:
            typeof row.trade_timestamp === 'string' && !row.trade_timestamp.includes('T')
              ? 'Upstox timestamp without a timezone is treated as UTC.'
              : undefined,
        }),
      });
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
    const data = await upstoxGet<unknown>(context.http, credentials, '/order/retrieve-all');
    const orders: Order[] = [];
    for (const item of asArray(data)) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Record<string, unknown>;
      const id = requireString(BROKER_ID, row.order_id, 'order.order_id');
      const symbol = requireString(
        BROKER_ID,
        optionalString(row.trading_symbol) ?? row.symbol,
        'order.trading_symbol',
      );
      const side: OrderSide = optionalString(row.transaction_type)?.toUpperCase().includes('SELL')
        ? 'sell'
        : 'buy';
      const rawType = optionalString(row.order_type);
      const type = orderType(rawType);
      const rawStatus = optionalString(row.order_status);
      const status = orderStatus(rawStatus);
      const rawTif = optionalString(row.validity);
      const tif = timeInForce(rawTif);
      const quantityRaw = optionalDecimalValue(row.quantity);
      const quantity = quantityRaw === null ? null : absDecimal(quantityRaw);
      const filledRaw = optionalDecimalValue(row.filled_quantity);
      const filledQuantity = filledRaw === null ? null : absDecimal(filledRaw);
      const price = optionalDecimalValue(row.price);
      const limitPrice = type === 'limit' || type === 'stop_limit' ? price : null;
      const stopPrice =
        type === 'stop' || type === 'stop_limit' ? optionalDecimalValue(row.trigger_price) : null;
      const averageFillPrice = optionalDecimalValue(row.average_price);
      const createdAt = upstoxTime(
        row.order_timestamp ?? row.exchange_timestamp ?? row.update_time,
        'order.order_timestamp',
      );
      const updatedAt =
        optionalString(row.update_time) === null
          ? null
          : upstoxTime(row.update_time, 'order.update_time');
      const leg: OrderLeg = {
        symbol,
        name: null,
        assetClass: 'equity',
        side,
        quantity,
        filledQuantity,
        averageFillPrice,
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
        timeInForce: tif,
        currency: 'INR',
        quantity,
        filledQuantity,
        limitPrice,
        stopPrice,
        triggerPrice: optionalDecimalValue(row.trigger_price),
        averageFillPrice,
        fee: null,
        createdAt,
        updatedAt,
        submittedAt: createdAt,
        filledAt: status === 'filled' ? updatedAt ?? createdAt : null,
        cancelledAt: status === 'cancelled' ? updatedAt : null,
        expiresAt: null,
        description: optionalString(row.status_message) ?? `Upstox ${type} ${side} order for ${symbol}`,
        legs: [leg],
        fieldNotes: notes({
          name: 'Upstox order payloads do not include an instrument name.',
          assetClass: 'Upstox order payload does not identify derivatives; equity is assumed.',
          currency: 'Upstox order payload does not include currency; INR is used.',
          limitPrice: limitPrice === null ? 'No limit price was reported for this order.' : undefined,
          stopPrice: stopPrice === null ? 'No stop price was reported for this order.' : undefined,
          triggerPrice: row.trigger_price === undefined ? 'Upstox order did not include trigger_price.' : 'Reported trigger_price.',
          averageFillPrice: averageFillPrice === null ? 'Upstox order did not include average_price.' : 'Reported average_price.',
          fee: 'Upstox order payload does not include a fee field in this mapping.',
          updatedAt: updatedAt === null ? 'Upstox order did not include update_time.' : 'Reported update_time.',
          filledAt: status === 'filled' ? 'The update time is used as filledAt.' : 'Order is not filled.',
          cancelledAt: status === 'cancelled' ? 'The update time is used as cancelledAt.' : 'Order is not cancelled.',
          expiresAt: 'Upstox order payload does not include an expiry timestamp.',
          timeInForce:
            tif === 'other' && rawTif !== null
              ? `Upstox validity ${rawTif} is not mapped to a normalized value.`
              : undefined,
          type:
            type === 'other' && rawType !== null
              ? `Upstox order_type ${rawType} is not mapped to a more specific type.`
              : undefined,
          status:
            status === 'unknown' && rawStatus !== null
              ? `Upstox order_status ${rawStatus} is not mapped to a normalized status.`
              : undefined,
        }),
      });
    }
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Upstox tokens are revoked by the user in the Upstox developer portal.
  }
}
