import { absDecimal, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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
  normalizeLimit,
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

const BROKER_ID = 'ZERODHA';
const BASE_URL = 'https://api.kite.trade';

type ZerodhaCredentials = Credentials & { apiKey: string; accessToken: string };

function normalizeCredentials(input: Credentials): ZerodhaCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (apiKey.length === 0 || accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Zerodha credentials require apiKey and accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, accessToken };
}

async function kiteGet<T>(
  http: HttpClient,
  credentials: ZerodhaCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${BASE_URL}${path}`,
      query,
      headers: {
        'X-Kite-Version': '3',
        authorization: `token ${credentials.apiKey}:${credentials.accessToken}`,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.accessToken],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Zerodha returned no response data.', {
      brokerId: BROKER_ID,
    });
  }
  if (response.status === 'error') {
    const errorType = optionalString(response.error_type);
    const rawMessage = optionalString(response.message) ?? 'Zerodha rejected the request.';
    const message = rawMessage
      .split(credentials.apiKey)
      .join('[redacted]')
      .split(credentials.accessToken)
      .join('[redacted]')
      .slice(0, 300);
    if (errorType === 'TokenException' || errorType === 'InputException') {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID });
    }
    if (errorType === 'PermissionException') {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID });
    }
    if (errorType === 'NetworkException') {
      throw new OpenBrokerError('BROKER_UNAVAILABLE', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, {
      brokerId: BROKER_ID,
      details: { brokerCode: errorType ?? undefined },
    });
  }
  return response.data as T;
}

function kiteTime(value: unknown, field: string): string {
  return requireIsoTimestamp(BROKER_ID, value, field);
}

function transactionType(raw: string | null): 'buy' | 'sell' {
  return raw?.toUpperCase().includes('SELL') ? 'sell' : 'buy';
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toUpperCase().replace(/[\s_-]/g, '') ?? '';
  if (text === 'COMPLETE') return 'filled';
  if (text === 'REJECTED') return 'rejected';
  if (text === 'CANCELLED') return 'cancelled';
  if (text === 'EXPIRED') return 'expired';
  if (
    text === 'OPEN' ||
    text === 'PENDING' ||
    text === 'TRIGGERPENDING' ||
    text === 'OPENPENDING' ||
    text === 'VALIDATIONPENDING' ||
    text === 'PUTORDERREQRECEIVED' ||
    text === 'MODIFYPENDING' ||
    text === 'CANCELPENDING' ||
    text === 'AMOREQRECEIVED'
  ) {
    return 'open';
  }
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toUpperCase() ?? '';
  if (text === 'MARKET') return 'market';
  if (text === 'LIMIT') return 'limit';
  if (text === 'SL') return 'stop_limit';
  if (text === 'SL-M') return 'stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  const text = raw?.toUpperCase() ?? '';
  if (text === 'DAY') return 'day';
  if (text === 'IOC') return 'ioc';
  if (text === 'TTL') return 'gtd';
  if (text === 'GTD') return 'gtd';
  if (text === 'GTC') return 'gtc';
  return 'other';
}

function mapPosition(row: Record<string, unknown>, accountId: string, now: string): Position {
  const symbol = requireString(BROKER_ID, row.tradingsymbol, 'position.tradingsymbol');
  const quantityRaw = requireDecimalValue(BROKER_ID, row.quantity, 'position.quantity');
  const quantity = absDecimal(quantityRaw);
  const averagePrice = optionalDecimalValue(row.average_price);
  const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
  const exchange = optionalString(row.exchange);
  const product = optionalString(row.product);
  const multiplier = optionalDecimalValue(row.multiplier);
  return {
    id: `${exchange ?? 'NSE'}:${symbol}:${product ?? 'CNC'}`,
    accountId,
    brokerId: BROKER_ID,
    symbol,
    name: null,
    assetClass: 'equity',
    currency: 'INR',
    quantity,
    side: quantityRaw.trim().startsWith('-') ? 'short' : 'long',
    price: optionalDecimalValue(row.last_price),
    averagePrice,
    costBasis,
    marketValue: optionalDecimalValue(row.value) ?? optionalDecimalValue(row.market_value),
    unrealizedPnl: optionalDecimalValue(row.unrealised) ?? optionalDecimalValue(row.pnl),
    asOf: now,
    fieldNotes: notes({
      name: 'Kite positions do not include an instrument name.',
      assetClass: 'Kite positions do not identify derivatives in this mapping; equity is assumed.',
      price: row.last_price === undefined ? 'Kite position did not include last_price.' : 'Reported last_price.',
      averagePrice: averagePrice === null ? 'Kite position did not include average_price.' : 'Reported average_price.',
      costBasis:
        costBasis === null
          ? 'Kite position did not include average_price, so costBasis cannot be derived.'
          : 'Derived as average_price × quantity.',
      marketValue:
        row.value === undefined && row.market_value === undefined
          ? 'Kite position did not include value.'
          : 'Reported value.',
      unrealizedPnl:
        optionalDecimalValue(row.unrealised) === null && optionalDecimalValue(row.pnl) === null
          ? 'Kite position did not include unrealised.'
          : 'Reported unrealised.',
      product: product === null ? 'Kite position did not include product.' : `Product: ${product}.`,
      multiplier: multiplier === null ? undefined : 'Reported multiplier: contract lot size.',
      currency: 'Kite positions payload does not include currency; INR is used.',
    }),
  };
}

/**
 * Zerodha Kite Connect connector, read only.
 * Uses an API key and a user access token. Orders and trades are available for the current day.
 */
export class ZerodhaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Zerodha',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://kite.trade/docs/connect/v3/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Zerodha uses an apiKey and accessToken passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await kiteGet<Record<string, unknown>>(request.http, credentials, '/user/profile');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const profile = await kiteGet<Record<string, unknown>>(context.http, credentials, '/user/profile');
    const userId = optionalString(profile.user_id) ?? 'zerodha';
    const userName = optionalString(profile.user_name);
    return [
      {
        id: userId,
        brokerId: BROKER_ID,
        name: userName === null ? 'Zerodha account' : `Zerodha ${userName}`,
        type: 'individual',
        currency: 'INR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await kiteGet<Record<string, unknown>>(context.http, credentials, '/user/margins');
    const equityRaw = data.equity;
    const equity =
      typeof equityRaw === 'object' && equityRaw !== null ? (equityRaw as Record<string, unknown>) : {};
    const availableRaw = equity.available;
    const available =
      typeof availableRaw === 'object' && availableRaw !== null
        ? (availableRaw as Record<string, unknown>)
        : {};
    const cash =
      optionalDecimalValue(available.cash) ??
      optionalDecimalValue(available.live_balance) ??
      optionalDecimalValue(available.opening_balance) ??
      '0';
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash,
        buyingPower: optionalDecimalValue(available.cash),
        marketValue: null,
        totalValue: optionalDecimalValue(equity.net),
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash:
            available.cash !== undefined
              ? 'Reported equity.available.cash.'
              : available.live_balance !== undefined
                ? 'Reported equity.available.live_balance.'
                : available.opening_balance !== undefined
                  ? 'Reported equity.available.opening_balance.'
                  : 'Kite margins did not include an available cash field.',
          buyingPower:
            available.cash === undefined ? 'Kite margins did not include equity.available.cash.' : 'Reported equity.available.cash.',
          marketValue: 'Kite margins do not separate the market value of open positions.',
          totalValue: equity.net === undefined ? 'Kite margins did not include equity.net.' : 'Reported equity.net.',
          currency: 'Kite margins payload does not include currency; INR is used.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    const response = await kiteGet<Record<string, unknown>>(context.http, credentials, '/portfolio/positions');
    const net = asArray(response.net);
    const day = asArray(response.day);
    const rows = net.length > 0 ? net : day;
    const source = net.length > 0 ? 'net' : 'day';
    const positions: Position[] = rows
      .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
      .map((row) => mapPosition(row, accountId, now));
    const holdings = await kiteGet<unknown>(context.http, credentials, '/portfolio/holdings');
    for (const item of asArray(holdings)) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Record<string, unknown>;
      const symbol = optionalString(row.tradingsymbol);
      if (symbol === null || positions.some((position) => position.symbol === symbol)) continue;
      const quantityRaw = requireDecimalValue(BROKER_ID, row.quantity, 'holding.quantity');
      const quantity = absDecimal(quantityRaw);
      const averagePrice = optionalDecimalValue(row.average_price);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      const exchange = optionalString(row.exchange);
      positions.push({
        id: `${exchange ?? 'NSE'}:${symbol}:HOLDING`,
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
        marketValue: optionalDecimalValue(row.value) ?? (optionalDecimalValue(row.last_price) === null ? null : multiplyDecimals(optionalDecimalValue(row.last_price) ?? '0', quantity)),
        unrealizedPnl: optionalDecimalValue(row.pnl),
        asOf: now,
        fieldNotes: notes({
          name: optionalString(row.company_name) === null ? 'Kite holding did not include company_name.' : undefined,
          assetClass: 'Kite holdings are equity; equity is used.',
          price: row.last_price === undefined ? 'Kite holding did not include last_price.' : 'Reported last_price.',
          averagePrice: averagePrice === null ? 'Kite holding did not include average_price.' : 'Reported average_price.',
          costBasis:
            costBasis === null
              ? 'Kite holding did not include average_price, so costBasis cannot be derived.'
              : 'Derived as average_price × quantity.',
          marketValue: row.value === undefined ? 'Derived as last_price × quantity.' : 'Reported value.',
          unrealizedPnl: row.pnl === undefined ? 'Kite holding did not include pnl.' : 'Reported pnl.',
          source: source === 'day' ? 'Net positions were empty; day positions are shown.' : undefined,
          currency: 'Kite holdings payload does not include currency; INR is used.',
        }),
      });
    }
    if (source === 'day' && positions.length > 0) {
      for (const position of positions) {
        position.fieldNotes = notes({
          ...(position.fieldNotes ?? {}),
          source: 'Kite net positions were empty; day positions are used.',
        });
      }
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
    const data = await kiteGet<unknown>(context.http, credentials, '/trades');
    const output: Transaction[] = [];
    for (const item of asArray(data)) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Record<string, unknown>;
      const tradeId = requireString(
        BROKER_ID,
        row.trade_id ?? row.exchange_trade_id,
        'trade.trade_id',
      );
      const symbol = requireString(BROKER_ID, row.tradingsymbol, 'trade.tradingsymbol');
      const rawSide = optionalString(row.transaction_type);
      const type = transactionType(rawSide);
      const quantity = absDecimal(requireDecimalValue(BROKER_ID, row.quantity, 'trade.quantity'));
      const price = optionalDecimalValue(row.price) ?? optionalDecimalValue(row.average_price);
      const gross = price === null ? null : multiplyDecimals(price, quantity);
      const amount = gross === null ? null : type === 'buy' ? subtractDecimals('0', gross) : gross;
      const tradeDate = kiteTime(
        row.trade_timestamp ?? row.exchange_timestamp ?? row.order_timestamp,
        'trade.trade_timestamp',
      );
      const fee =
        optionalDecimalValue(row.commission) ??
        optionalDecimalValue(row.taxes) ??
        optionalDecimalValue(row.charges);
      output.push({
        id: `zerodha-trade-${tradeId}`,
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
        description: `Zerodha ${type} ${quantity} ${symbol}`,
        fieldNotes: notes({
          name: 'Kite trade rows do not include an instrument name.',
          currency: 'Kite trade rows do not include currency; INR is used.',
          costBasis: 'Kite trade rows do not report cost basis.',
          amount:
            amount === null
              ? 'Kite trade did not include price or average_price.'
              : 'Derived as price × quantity, signed by side.',
          fee: fee === null ? 'Kite trade row did not include commission or taxes.' : 'Reported commission or taxes.',
          settlementDate: 'Kite trade rows do not report a settlement date.',
          tradeDate: 'Kite returns today\'s trades only; timestamps without a timezone are treated as UTC.',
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
    const data = await kiteGet<unknown>(context.http, credentials, '/orders');
    const orders: Order[] = [];
    for (const item of asArray(data)) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Record<string, unknown>;
      const id = requireString(BROKER_ID, row.order_id ?? row.exchange_order_id, 'order.order_id');
      const symbol = requireString(BROKER_ID, row.tradingsymbol, 'order.tradingsymbol');
      const side: OrderSide =
        optionalString(row.transaction_type)?.toUpperCase().includes('SELL') ? 'sell' : 'buy';
      const rawType = optionalString(row.order_type);
      const type = orderType(rawType);
      const rawStatus = optionalString(row.status);
      const declaredStatus = orderStatus(rawStatus);
      const quantityRaw = optionalDecimalValue(row.quantity);
      const quantity = quantityRaw === null ? null : absDecimal(quantityRaw);
      const filledRaw = optionalDecimalValue(row.filled_quantity);
      const filledQuantity = filledRaw === null ? null : absDecimal(filledRaw);
      const status: OrderStatus =
        declaredStatus === 'open' &&
        filledQuantity !== null &&
        quantity !== null &&
        Number(filledQuantity) > 0 &&
        Number(filledQuantity) < Number(quantity)
          ? 'partially_filled'
          : declaredStatus;
      const price = optionalDecimalValue(row.price);
      const limitPrice = type === 'limit' || type === 'stop_limit' ? price : null;
      const stopPrice =
        type === 'stop' || type === 'stop_limit' ? optionalDecimalValue(row.trigger_price) : null;
      const averageFillPrice = optionalDecimalValue(row.average_price);
      const fee = optionalDecimalValue(row.charges) ?? optionalDecimalValue(row.commission);
      const createdAt = kiteTime(
        row.order_timestamp ?? row.exchange_timestamp,
        'order.order_timestamp',
      );
      const updatedAt = optionalIsoTimestamp(
        BROKER_ID,
        row.exchange_update_timestamp ?? row.last_modified,
        'order.exchange_update_timestamp',
      );
      const rawTif = optionalString(row.validity);
      const tif = timeInForce(rawTif);
      const product = optionalString(row.product);
      const exchange = optionalString(row.exchange);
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
        fee: fee === null ? null : absDecimal(fee),
        createdAt,
        updatedAt,
        submittedAt: createdAt,
        filledAt: status === 'filled' ? updatedAt ?? createdAt : null,
        cancelledAt: status === 'cancelled' ? updatedAt : null,
        expiresAt: null,
        description:
          optionalString(row.status_message) ??
          `Zerodha ${type} ${side} order for ${symbol}`,
        legs: [leg],
        fieldNotes: notes({
          name: 'Kite order payloads do not include an instrument name.',
          assetClass: 'Kite order payload does not identify derivatives in this mapping; equity is assumed.',
          currency: 'Kite order payload does not include currency; INR is used.',
          limitPrice: limitPrice === null ? 'No limit price was reported for this order.' : undefined,
          stopPrice: stopPrice === null ? 'No stop price was reported for this order.' : undefined,
          triggerPrice: row.trigger_price === undefined ? 'Kite order did not include trigger_price.' : 'Reported trigger_price.',
          averageFillPrice: averageFillPrice === null ? 'Kite order did not include average_price.' : 'Reported average_price.',
          fee: fee === null ? 'Kite order did not include charges or commission.' : 'Reported charges or commission.',
          updatedAt: updatedAt === null ? 'Kite order did not include exchange_update_timestamp.' : undefined,
          filledAt: status === 'filled' ? 'The update time is used as filledAt.' : 'Order is not filled.',
          cancelledAt: status === 'cancelled' ? 'The update time is used as cancelledAt.' : 'Order is not cancelled.',
          expiresAt: 'Kite order payload does not include an expiry timestamp.',
          timeInForce:
            tif === 'other' && rawTif !== null
              ? `Kite validity ${rawTif} is not mapped to a normalized value.`
              : undefined,
          type:
            type === 'other' && rawType !== null
              ? `Kite order_type ${rawType} is not mapped to a more specific type.`
              : undefined,
          status:
            declaredStatus === 'unknown' && rawStatus !== null
              ? `Kite status ${rawStatus} is not mapped to a normalized status.`
              : undefined,
          product: product === null ? undefined : `Product: ${product}.`,
          exchange: exchange === null ? undefined : `Exchange: ${exchange}.`,
          tradeDate: 'Kite returns today\'s orders only; timestamps without a timezone are treated as UTC.',
        }),
      });
    }
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Zerodha access tokens are invalidated by the user in the Kite developer console.
  }
}
