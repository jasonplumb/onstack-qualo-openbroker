import { createHmac, randomUUID } from 'node:crypto';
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
  arrayAtKey,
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

const BROKER_ID = 'WEBULL';
const LIVE_HOST = 'api.webull.com';
const SANDBOX_HOST = 'api.sandbox.webull.com';

type WebullEnvironment = 'live' | 'sandbox';

type WebullCredentials = Credentials & {
  appKey: string;
  appSecret: string;
  accessToken: string;
  environment: WebullEnvironment;
};

function normalizeCredentials(input: Credentials): WebullCredentials {
  const appKey = typeof input.appKey === 'string' ? input.appKey.trim() : '';
  const appSecret = typeof input.appSecret === 'string' ? input.appSecret.trim() : '';
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (appKey.length === 0 || appSecret.length === 0 || accessToken.length === 0) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Webull credentials require appKey, appSecret and accessToken.',
      { brokerId: BROKER_ID },
    );
  }
  const environmentRaw =
    typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (environmentRaw !== 'live' && environmentRaw !== 'sandbox') {
    throw new OpenBrokerError('INVALID_INPUT', 'Webull environment must be live or sandbox.', {
      brokerId: BROKER_ID,
    });
  }
  return { appKey, appSecret, accessToken, environment: environmentRaw };
}

function encodeRFC3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function timestampSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

async function webullGet<T>(
  http: HttpClient,
  credentials: WebullCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const host = credentials.environment === 'sandbox' ? SANDBOX_HOST : LIVE_HOST;
  const timestamp = timestampSeconds(clock());
  const nonce = randomUUID();
  const headerValues: Record<string, string> = {
    'x-app-key': credentials.appKey,
    'x-timestamp': timestamp,
    'x-signature-algorithm': 'HMAC-SHA256',
    'x-signature-version': '1.0',
    'x-signature-nonce': nonce,
    host,
  };
  const signingPairs: Record<string, string> = {};
  for (const [key, value] of Object.entries(headerValues)) signingPairs[key] = value;
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    signingPairs[key] = String(value);
  }
  const canonical = Object.keys(signingPairs)
    .sort()
    .map((key) => `${key}=${encodeRFC3986(signingPairs[key] ?? '')}`)
    .join('&');
  const stringToSign = `${path}&${canonical}`;
  const signature = createHmac('sha256', `${credentials.appSecret}&`)
    .update(stringToSign)
    .digest('base64');

  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `https://${host}${path}`,
      query,
      headers: {
        'x-app-key': credentials.appKey,
        'x-timestamp': timestamp,
        'x-signature-algorithm': 'HMAC-SHA256',
        'x-signature-version': '1.0',
        'x-signature-nonce': nonce,
        'x-version': 'v3',
        'x-access-token': credentials.accessToken,
        'x-signature': signature,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.appKey, credentials.appSecret, credentials.accessToken, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Webull returned no response data.', {
      brokerId: BROKER_ID,
    });
  }
  const code = response.code;
  if (code !== undefined && code !== 0 && code !== '0' && code !== 200 && code !== '200') {
    const rawMessage = optionalString(response.msg) ?? optionalString(response.message) ?? 'Webull rejected the request.';
    const message = rawMessage
      .split(credentials.appKey)
      .join('[redacted]')
      .split(credentials.appSecret)
      .join('[redacted]')
      .split(credentials.accessToken)
      .join('[redacted]')
      .slice(0, 300);
    if (code === 401 || code === '401' || code === 100401) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID });
    }
    if (code === 403 || code === '403' || code === 100403) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID });
    }
    if (code === 429 || code === '429') {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, {
      brokerId: BROKER_ID,
      details: { brokerCode: String(code) },
    });
  }
  return (response.data ?? response) as T;
}

function listAt(data: unknown, keys: string[]): unknown[] {
  if (Array.isArray(data)) return data;
  if (typeof data === 'object' && data !== null) {
    const record = data as Record<string, unknown>;
    for (const key of keys) {
      if (record[key] !== undefined) return asArray(record[key]);
    }
  }
  return [];
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase().replace(/[\s_-]/g, '') ?? '';
  if (text.includes('partial')) return 'partially_filled';
  if (text === 'filled' || text === 'completed') return 'filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('expire')) return 'expired';
  if (text.includes('reject') || text.includes('fail')) return 'rejected';
  if (
    text === 'new' ||
    text === 'open' ||
    text === 'pending' ||
    text === 'submitted' ||
    text === 'accepted' ||
    text === 'working' ||
    text === 'queued' ||
    text === 'replaced'
  ) {
    return 'open';
  }
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase().replace(/[\s_-]/g, '') ?? '';
  if (text === 'market') return 'market';
  if (text === 'limit') return 'limit';
  if (text === 'stop' || text === 'stopmarket') return 'stop';
  if (text === 'stoplimit') return 'stop_limit';
  if (text.includes('trail')) return 'trailing_stop';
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
    case 'OPG':
      return 'opg';
    case 'CLS':
      return 'cls';
    case 'IOC':
      return 'ioc';
    case 'FOK':
      return 'fok';
    default:
      return 'other';
  }
}

function assetClass(raw: string | null): Position['assetClass'] {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('OPTION')) return 'option';
  if (text.includes('ETF')) return 'etf';
  if (text.includes('CRYPTO')) return 'crypto';
  if (text.includes('FUTURE') || text.includes('FUT')) return 'other';
  return 'equity';
}

function mapOrder(row: Record<string, unknown>, accountId: string): Order | null {
  const idRaw = row.order_id ?? row.orderId ?? row.id;
  const id = idRaw === undefined || idRaw === null ? null : String(idRaw);
  const symbol = optionalString(row.symbol) ?? optionalString(row.ticker);
  if (id === null || id.length === 0 || symbol === null) return null;
  const sideRaw = optionalString(row.side) ?? optionalString(row.action);
  const side: OrderSide = sideRaw?.toUpperCase().includes('SELL') ? 'sell' : 'buy';
  const rawType = optionalString(row.order_type) ?? optionalString(row.orderType);
  const type = orderType(rawType);
  const rawStatus = optionalString(row.status) ?? optionalString(row.order_status);
  const status = orderStatus(rawStatus);
  const quantityRaw = optionalDecimalValue(row.quantity) ?? optionalDecimalValue(row.qty);
  const quantity = quantityRaw === null ? null : absDecimal(quantityRaw);
  const filledRaw = optionalDecimalValue(row.filled_quantity) ?? optionalDecimalValue(row.filled_qty);
  const filledQuantity = filledRaw === null ? null : absDecimal(filledRaw);
  const limitPrice = optionalDecimalValue(row.limit_price) ?? optionalDecimalValue(row.price);
  const stopPrice = optionalDecimalValue(row.stop_price) ?? optionalDecimalValue(row.aux_price);
  const averageFillPrice = optionalDecimalValue(row.avg_fill_price) ?? optionalDecimalValue(row.average_price);
  const fee = optionalDecimalValue(row.fee) ?? optionalDecimalValue(row.commission);
  const createdAt =
    optionalIsoTimestamp(
      BROKER_ID,
      row.created_time ?? row.create_time ?? row.submitted_at ?? row.order_time,
      'order.created_time',
    ) ?? new Date(0).toISOString();
  const updatedAt = optionalIsoTimestamp(
    BROKER_ID,
    row.updated_time ?? row.update_time ?? row.last_update_time,
    'order.updated_time',
  );
  const rawTif = optionalString(row.time_in_force) ?? optionalString(row.tif);
  const tif = timeInForce(rawTif);
  const assetCls = assetClass(optionalString(row.asset_type) ?? optionalString(row.sec_type));
  const currency = optionalString(row.currency) ?? 'USD';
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
    filledAt: status === 'filled' ? updatedAt ?? createdAt : null,
    cancelledAt: status === 'cancelled' ? updatedAt : null,
    expiresAt: optionalIsoTimestamp(BROKER_ID, row.expire_time ?? row.expiration_time, 'order.expire_time'),
    description: `Webull ${type} ${side} order for ${symbol}`,
    legs: [leg],
    fieldNotes: notes({
      name: 'Webull order payloads do not include an instrument name.',
      currency: row.currency === undefined ? 'Webull order did not include currency; USD is used.' : 'Reported currency.',
      assetClass: optionalString(row.asset_type) === null && optionalString(row.sec_type) === null
        ? 'Webull order did not include asset_type; equity is assumed.'
        : undefined,
      limitPrice: limitPrice === null ? 'No limit price was reported for this order.' : undefined,
      stopPrice: stopPrice === null ? 'No stop price was reported for this order.' : undefined,
      triggerPrice: 'Webull order payloads do not include a separate trigger price.',
      averageFillPrice: averageFillPrice === null ? 'Webull order did not include avg_fill_price.' : 'Reported avg_fill_price.',
      fee: fee === null ? 'Webull order did not include fee or commission.' : 'Reported fee or commission.',
      updatedAt: updatedAt === null ? 'Webull order did not include updated_time.' : undefined,
      filledAt: status === 'filled' ? 'The update time is used as filledAt.' : 'Order is not filled.',
      cancelledAt: status === 'cancelled' ? 'The update time is used as cancelledAt.' : 'Order is not cancelled.',
      expiresAt: row.expire_time === undefined && row.expiration_time === undefined ? 'Webull order did not include expire_time.' : undefined,
      timeInForce:
        tif === 'other' && rawTif !== null
          ? `Webull time_in_force ${rawTif} is not mapped to a normalized value.`
          : undefined,
      type:
        type === 'other' && rawType !== null
          ? `Webull order type ${rawType} is not mapped to a more specific order type.`
          : undefined,
      status:
        status === 'unknown' && rawStatus !== null
          ? `Webull status ${rawStatus} is not mapped to a normalized status.`
          : undefined,
    }),
  };
}

/**
 * Webull OpenAPI connector, read only.
 * Uses an approved individual OpenAPI app (App Key + App Secret) and an access token.
 */
export class WebullConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Webull',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developer.webull.com/apis/docs/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Webull uses appKey, appSecret and accessToken credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const data = await webullGet<unknown>(
      request.http,
      credentials,
      '/trading/accounts/list',
      {},
      request.clock,
    );
    return {
      status: 'connected',
      credentials,
      accountCount: listAt(data, ['accounts', 'account_list']).length,
    };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await webullGet<unknown>(
      context.http,
      credentials,
      '/trading/accounts/list',
      {},
      context.clock,
    );
    return listAt(data, ['accounts', 'account_list']).map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const idRaw = row.account_id ?? row.accountId ?? row.id;
      const id = requireString(BROKER_ID, idRaw === undefined ? undefined : String(idRaw), 'account.account_id');
      const typeRaw = (optionalString(row.account_type) ?? optionalString(row.accountType) ?? '').toLowerCase();
      const type = typeRaw.includes('margin') ? 'margin' : typeRaw.includes('cash') ? 'cash' : 'individual';
      return {
        id,
        brokerId: BROKER_ID,
        name: `Webull ${optionalString(row.account_type) ?? 'account'} ${id}`,
        type: type as Account['type'],
        currency: optionalString(row.currency) ?? 'USD',
        isDemo: credentials.environment === 'sandbox',
        status: 'active' as const,
      };
    });
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await webullGet<Record<string, unknown>>(
      context.http,
      credentials,
      '/trading/assets/balances/get',
      { account_id: accountId },
      context.clock,
    );
    const raw =
      typeof data.balance === 'object' && data.balance !== null
        ? (data.balance as Record<string, unknown>)
        : data;
    const cash =
      optionalDecimalValue(raw.cash_balance) ??
      optionalDecimalValue(raw.cash) ??
      optionalDecimalValue(raw.total_cash) ??
      '0';
    const buyingPower =
      optionalDecimalValue(raw.buying_power) ??
      optionalDecimalValue(raw.cash_power) ??
      optionalDecimalValue(raw.overnight_power);
    const marketValue = optionalDecimalValue(raw.market_value) ?? optionalDecimalValue(raw.position_value);
    const totalValue =
      optionalDecimalValue(raw.total_equity) ??
      optionalDecimalValue(raw.net_asset_value) ??
      optionalDecimalValue(raw.net_asset);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(raw.currency) ?? 'USD',
        cash,
        buyingPower,
        marketValue,
        totalValue,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash:
            raw.cash_balance === undefined && raw.cash === undefined && raw.total_cash === undefined
              ? 'Webull balances did not include cash_balance.'
              : 'Reported cash balance.',
          buyingPower:
            buyingPower === null ? 'Webull balances did not include buying_power or cash_power.' : 'Reported buying power.',
          marketValue: marketValue === null ? 'Webull balances did not include market_value.' : 'Reported market value.',
          totalValue: totalValue === null ? 'Webull balances did not include total_equity.' : 'Reported total equity.',
          updatedAt: 'Webull balances do not include a timestamp; the request time is used.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await webullGet<unknown>(
      context.http,
      credentials,
      '/trading/assets/positions/list',
      { account_id: accountId },
      context.clock,
    );
    const now = context.clock().toISOString();
    return listAt(data, ['positions', 'position_list']).map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const symbol = requireString(BROKER_ID, row.symbol ?? row.ticker, 'position.symbol');
      const quantityRaw = requireDecimalValue(BROKER_ID, row.quantity ?? row.qty, 'position.quantity');
      const quantity = absDecimal(quantityRaw);
      const averagePrice = optionalDecimalValue(row.cost_price) ?? optionalDecimalValue(row.avg_cost);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      const price = optionalDecimalValue(row.last_price) ?? optionalDecimalValue(row.price);
      const assetCls = assetClass(optionalString(row.asset_type) ?? optionalString(row.sec_type));
      return {
        id: optionalString(row.position_id) ?? `${assetCls}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.name),
        assetClass: assetCls,
        currency: optionalString(row.currency) ?? 'USD',
        quantity,
        side: quantityRaw.trim().startsWith('-') ? 'short' : 'long',
        price,
        averagePrice,
        costBasis,
        marketValue:
          optionalDecimalValue(row.market_value) ??
          (price === null ? null : multiplyDecimals(price, quantity)),
        unrealizedPnl: optionalDecimalValue(row.unrealized_pnl) ?? optionalDecimalValue(row.unrealized_pl),
        asOf: now,
        fieldNotes: notes({
          name: optionalString(row.name) === null ? 'Webull position did not include name.' : undefined,
          assetClass:
            optionalString(row.asset_type) === null && optionalString(row.sec_type) === null
              ? 'Webull position did not include asset_type; equity is assumed.'
              : undefined,
          price: price === null ? 'Webull position did not include last_price.' : 'Reported last_price.',
          averagePrice: averagePrice === null ? 'Webull position did not include cost_price.' : 'Reported cost_price.',
          costBasis:
            costBasis === null
              ? 'Webull position did not include cost_price, so costBasis cannot be derived.'
              : 'Derived as cost_price × quantity.',
          marketValue:
            row.market_value === undefined && price === null
              ? 'Webull position did not include market_value or last_price.'
              : row.market_value === undefined
                ? 'Derived as last_price × quantity.'
                : 'Reported market_value.',
          unrealizedPnl:
            optionalDecimalValue(row.unrealized_pnl) === null && optionalDecimalValue(row.unrealized_pl) === null
              ? 'Webull position did not include unrealized_pnl.'
              : 'Reported unrealized_pnl.',
          currency: row.currency === undefined ? 'Webull position did not include currency; USD is used.' : undefined,
        }),
      };
    });
  }

  async getTransactions(
    _context: ConnectorContext,
    _accountId: string,
    _query?: TransactionQuery,
  ): Promise<Transaction[]> {
    // Webull OpenAPI does not expose account cash transaction history through these read endpoints.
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
      const data = await webullGet<unknown>(
        context.http,
        credentials,
        '/trading/orders/open-orders/list',
        { account_id: accountId },
        context.clock,
      );
      for (const item of listAt(data, ['orders', 'order_list'])) {
        if (typeof item === 'object' && item !== null) {
          const order = mapOrder(item as Record<string, unknown>, accountId);
          if (order !== null) orders.push(order);
        }
      }
    }

    if (parsed.status !== 'open') {
      let pageToken: string | undefined;
      const seen = new Set<string>();
      for (let page = 0; page < parsed.maxPages; page += 1) {
        const data = await webullGet<unknown>(
          context.http,
          credentials,
          '/trading/orders/historical-orders/list',
          {
            account_id: accountId,
            start_date: parsed.range.fromMs === null ? undefined : new Date(parsed.range.fromMs).toISOString().slice(0, 10),
            end_date: parsed.range.toMs === null ? undefined : new Date(parsed.range.toMs).toISOString().slice(0, 10),
            page_token: pageToken,
          },
          context.clock,
        );
        for (const item of listAt(data, ['orders', 'order_list'])) {
          if (typeof item === 'object' && item !== null) {
            const order = mapOrder(item as Record<string, unknown>, accountId);
            if (order !== null && !orders.some((existing) => existing.id === order.id)) orders.push(order);
          }
        }
        const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
        const nextToken = optionalString(record.next_page_token) ?? optionalString(record.page_token);
        if (record.has_more !== true || nextToken === null || seen.has(nextToken)) break;
        seen.add(nextToken);
        pageToken = nextToken;
      }
    }

    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Webull access tokens are revoked by the user in the Webull developer console.
  }
}
