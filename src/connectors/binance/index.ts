import { createHmac } from 'node:crypto';
import { absDecimal, addDecimals, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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
  isoFromUnix,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BINANCE';
const BASE_URL = 'https://api.binance.com';

type BinanceCredentials = {
  apiKey: string;
  apiSecret: string;
  symbols: string;
  quoteCurrency: string;
};

function symbolList(credentials: BinanceCredentials): string[] {
  return credentials.symbols.length === 0 ? [] : credentials.symbols.split(',');
}

function normalizeCredentials(input: Credentials): BinanceCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Binance credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  const symbols =
    typeof input.symbols === 'string'
      ? input.symbols
          .split(',')
          .map((value) => value.trim().toUpperCase())
          .filter((value) => value.length > 0)
          .join(',')
      : '';
  const quoteCurrency =
    (typeof input.quoteCurrency === 'string' ? input.quoteCurrency : 'USDT').trim().toUpperCase() ||
    'USDT';
  return { apiKey, apiSecret, symbols, quoteCurrency };
}

async function binanceSignedGet<T>(
  http: HttpClient,
  credentials: BinanceCredentials,
  path: string,
  params: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const entries: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    entries.push([key, String(value)]);
  }
  entries.push(['recvWindow', '5000']);
  entries.push(['timestamp', String(clock().getTime())]);
  const query = entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  const signature = createHmac('sha256', credentials.apiSecret).update(query).digest('hex');
  const url = `${BASE_URL}${path}?${query}&signature=${signature}`;
  return requestJson<T>(
    http,
    { url, headers: { 'X-MBX-APIKEY': credentials.apiKey } },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret],
  );
}

interface BinanceBalance {
  asset?: string;
  free?: string;
  locked?: string;
}

interface BinanceAccount {
  uid?: number;
  accountType?: string;
  balances?: BinanceBalance[];
}

async function fetchAccount(
  http: HttpClient,
  credentials: BinanceCredentials,
  clock: () => Date,
): Promise<{ account: BinanceAccount; balances: BinanceBalance[] }> {
  const account = await binanceSignedGet<BinanceAccount>(
    http,
    credentials,
    '/api/v3/account',
    {},
    clock,
  );
  if (typeof account !== 'object' || account === null || !Array.isArray(account.balances)) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Binance returned no account balances.', {
      brokerId: BROKER_ID,
    });
  }
  return { account, balances: account.balances };
}

function nonzeroBalances(balances: BinanceBalance[]): Array<{ asset: string; free: string; locked: string; total: string }> {
  const output: Array<{ asset: string; free: string; locked: string; total: string }> = [];
  for (const item of balances) {
    const asset = optionalString(item.asset);
    if (asset === null) continue;
    const free = optionalDecimalValue(item.free) ?? '0';
    const locked = optionalDecimalValue(item.locked) ?? '0';
    const total = addDecimals(free, locked);
    if (Number(total) === 0) continue;
    output.push({ asset, free, locked, total });
  }
  return output;
}

function orderStatus(raw: string | null): OrderStatus {
  switch (raw?.toUpperCase()) {
    case 'NEW':
    case 'PENDING_NEW':
    case 'PENDING_CANCEL':
      return 'open';
    case 'PARTIALLY_FILLED':
      return 'partially_filled';
    case 'FILLED':
      return 'filled';
    case 'CANCELED':
    case 'CANCELLED':
    case 'EXPIRED_IN_MATCH':
      return 'cancelled';
    case 'REJECTED':
      return 'rejected';
    case 'EXPIRED':
      return 'expired';
    default:
      return 'unknown';
  }
}

function orderType(raw: string | null): OrderType {
  switch (raw?.toUpperCase()) {
    case 'MARKET':
      return 'market';
    case 'LIMIT':
    case 'LIMIT_MAKER':
      return 'limit';
    case 'STOP_LOSS':
      return 'stop';
    case 'STOP_LOSS_LIMIT':
    case 'TAKE_PROFIT_LIMIT':
      return 'stop_limit';
    case 'TAKE_PROFIT':
      return 'stop';
    default:
      return 'other';
  }
}

function timeInForce(raw: string | null): TimeInForce {
  switch (raw?.toUpperCase()) {
    case 'GTC':
      return 'gtc';
    case 'DAY':
      return 'day';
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

interface BinanceTrade {
  symbol?: string;
  id?: number;
  orderId?: number;
  price?: string;
  qty?: string;
  quoteQty?: string;
  commission?: string;
  commissionAsset?: string;
  time?: number;
  isBuyer?: boolean;
}

interface BinanceOrder {
  symbol?: string;
  orderId?: number;
  clientOrderId?: string;
  price?: string;
  origQty?: string;
  executedQty?: string;
  status?: string;
  timeInForce?: string;
  type?: string;
  side?: string;
  stopPrice?: string;
  time?: number;
  updateTime?: number;
  isWorking?: boolean;
}

function mapOrder(row: BinanceOrder, accountId: string, credentials: BinanceCredentials): Order {
  const id = String(row.orderId ?? requireString(BROKER_ID, row.clientOrderId, 'order.orderId'));
  const symbol = requireString(BROKER_ID, row.symbol, 'order.symbol');
  const side: OrderSide = optionalString(row.side)?.toUpperCase() === 'SELL' ? 'sell' : 'buy';
  const rawType = optionalString(row.type);
  const type = orderType(rawType);
  const rawStatus = optionalString(row.status);
  const status = orderStatus(rawStatus);
  const rawTif = optionalString(row.timeInForce);
  const tif = timeInForce(rawTif);
  const quantity = optionalDecimalValue(row.origQty);
  const filledQuantity = optionalDecimalValue(row.executedQty);
  const price = optionalDecimalValue(row.price);
  const limitPrice = type === 'limit' || type === 'stop_limit' ? price : null;
  const stopPrice = type === 'stop' || type === 'stop_limit' ? optionalDecimalValue(row.stopPrice) : null;
  const createdAt = isoFromUnix(row.time, 'ms') ?? new Date(0).toISOString();
  const updatedAt = isoFromUnix(row.updateTime, 'ms');
  const quoteCurrency = symbol.length > 3 ? credentials.quoteCurrency : credentials.quoteCurrency;
  const leg: OrderLeg = {
    symbol,
    name: null,
    assetClass: 'crypto',
    side,
    quantity,
    filledQuantity,
    averageFillPrice: null,
    status,
  };
  return {
    id,
    accountId,
    brokerId: BROKER_ID,
    symbol,
    name: null,
    assetClass: 'crypto',
    side,
    type,
    status,
    timeInForce: tif,
    currency: quoteCurrency,
    quantity,
    filledQuantity,
    limitPrice,
    stopPrice,
    triggerPrice: null,
    averageFillPrice: null,
    fee: null,
    createdAt,
    updatedAt,
    submittedAt: createdAt,
    filledAt: status === 'filled' ? updatedAt : null,
    cancelledAt: status === 'cancelled' ? updatedAt : null,
    expiresAt: null,
    description: `Binance ${type} ${side} order for ${symbol}`,
    legs: [leg],
    fieldNotes: notes({
      name: 'Binance order payloads do not include an instrument name.',
      currency: 'Binance order payloads do not include a quote currency; the configured quote currency is used.',
      limitPrice: limitPrice === null ? 'No limit price was reported for this order.' : undefined,
      stopPrice: stopPrice === null ? 'No stop price was reported for this order.' : undefined,
      triggerPrice: 'Binance order payloads do not include a separate trigger price.',
      averageFillPrice: 'Binance order payloads do not include an average fill price in this mapping.',
      fee: 'Binance order payloads do not include a fee field in this mapping.',
      updatedAt: updatedAt === null ? 'Binance order did not include updateTime.' : undefined,
      filledAt: status === 'filled' ? 'The update time is used as filledAt.' : 'Order is not filled.',
      cancelledAt: status === 'cancelled' ? 'The update time is used as cancelledAt.' : 'Order is not cancelled.',
      expiresAt: 'Binance order payloads do not include an expiry timestamp.',
      timeInForce:
        tif === 'other' && rawTif !== null
          ? `Binance timeInForce ${rawTif} is not mapped to a normalized value.`
          : undefined,
      type:
        type === 'other' && rawType !== null
          ? `Binance order type ${rawType} is not mapped to a more specific type.`
          : undefined,
      status:
        status === 'unknown' && rawStatus !== null
          ? `Binance order status ${rawStatus} is not mapped to a normalized status.`
          : undefined,
    }),
  };
}

/**
 * Binance Spot connector, read only.
 * Uses a user-created API key with read-only permission. Signed requests use HMAC-SHA256.
 */
export class BinanceConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Binance',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developers.binance.com/en/docs/products/spot/rest-api',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Binance uses an API key and secret.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await fetchAccount(request.http, credentials, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const { account } = await fetchAccount(context.http, credentials, context.clock);
    const id = String(account.uid ?? 'spot');
    return [
      {
        id,
        brokerId: BROKER_ID,
        name: 'Binance Spot account',
        type: 'crypto',
        currency: credentials.quoteCurrency,
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const { balances } = await fetchAccount(context.http, credentials, context.clock);
    const now = context.clock().toISOString();
    return nonzeroBalances(balances).map((item) => ({
      accountId,
      brokerId: BROKER_ID,
      currency: item.asset,
      cash: item.total,
      buyingPower: item.free,
      marketValue: null,
      totalValue: null,
      updatedAt: now,
      fieldNotes: notes({
        cash: 'Derived as free + locked spot balance in asset units.',
        buyingPower: 'Reported free balance in asset units.',
        marketValue: 'Binance Spot balance endpoints do not return a quote-currency market value.',
        totalValue: 'Binance Spot balance endpoints do not return a total account value.',
      }),
    }));
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const { balances } = await fetchAccount(context.http, credentials, context.clock);
    const now = context.clock().toISOString();
    return nonzeroBalances(balances).map((item) => ({
      id: `${accountId}:${item.asset}`,
      accountId,
      brokerId: BROKER_ID,
      symbol: item.asset,
      name: null,
      assetClass: 'crypto',
      currency: credentials.quoteCurrency,
      quantity: absDecimal(item.total),
      side: 'long',
      price: null,
      averagePrice: null,
      costBasis: null,
      marketValue: null,
      unrealizedPnl: null,
      asOf: now,
      fieldNotes: notes({
        name: 'Binance Spot balances do not include an asset name.',
        currency: 'Binance Spot returns asset quantities without a quote price; the configured quote currency is used.',
        price: 'Binance Spot account endpoints do not return a price per unit.',
        averagePrice: 'Binance Spot account endpoints do not return an average cost.',
        costBasis: 'Binance Spot account endpoints do not return a cost basis.',
        marketValue: 'Binance Spot account endpoints do not return a quote-currency market value.',
        unrealizedPnl: 'Binance Spot account endpoints do not return unrealized profit and loss.',
      }),
    }));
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
    const symbols = symbolList(credentials);
    if (symbols.length === 0) return [];
    const output: Transaction[] = [];

    for (const symbol of symbols) {
      const trades = await binanceSignedGet<BinanceTrade[]>(
        context.http,
        credentials,
        '/api/v3/myTrades',
        {
          symbol,
          limit: 1000,
          startTime: range.fromMs === null ? undefined : Math.floor(range.fromMs),
          endTime: range.toMs === null ? undefined : Math.floor(range.toMs),
        },
        context.clock,
      );
      for (const row of asArray(trades) as BinanceTrade[]) {
        const tradeId = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'trade.id');
        const type: 'buy' | 'sell' = row.isBuyer === false ? 'sell' : 'buy';
        const quantity = absDecimal(optionalDecimalValue(row.qty) ?? '0');
        const price = optionalDecimalValue(row.price);
        const quoteQty = optionalDecimalValue(row.quoteQty);
        const amount =
          quoteQty === null
            ? price === null
              ? null
              : type === 'buy'
                ? subtractDecimals('0', multiplyDecimals(price, quantity))
                : multiplyDecimals(price, quantity)
            : type === 'buy'
              ? subtractDecimals('0', absDecimal(quoteQty))
              : absDecimal(quoteQty);
        const tradeDate = isoFromUnix(row.time, 'ms') ?? context.clock().toISOString();
        const commission = optionalDecimalValue(row.commission);
        const commissionAsset = optionalString(row.commissionAsset);
        output.push({
          id: `binance-trade-${symbol}-${tradeId}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol,
          name: null,
          currency: credentials.quoteCurrency,
          quantity,
          price,
          costBasis: null,
          amount,
          fee: commission,
          tradeDate,
          settlementDate: null,
          description: `Binance trade ${type} ${quantity} ${symbol}`,
          fieldNotes: notes({
            name: 'Binance trade rows do not include an instrument name.',
            currency: 'Binance myTrades returns quoteQty without a currency; the configured quote currency is used.',
            costBasis: 'Binance myTrades does not report cost basis.',
            amount:
              quoteQty === null
                ? 'Derived as price × qty, signed by side.'
                : 'Derived from quoteQty, signed by side.',
            fee:
              commission === null
                ? 'Binance trade did not include commission.'
                : commissionAsset === null
                  ? 'Reported commission; commissionAsset is missing.'
                  : `Reported commission in ${commissionAsset}.`,
            settlementDate: 'Binance myTrades does not report a settlement date.',
          }),
        });
      }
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
      const open = await binanceSignedGet<BinanceOrder[]>(
        context.http,
        credentials,
        '/api/v3/openOrders',
        {},
        context.clock,
      );
      for (const row of asArray(open) as BinanceOrder[]) {
        orders.push(mapOrder(row, accountId, credentials));
      }
    }

    if (parsed.status !== 'open' && symbolList(credentials).length > 0) {
      for (const symbol of symbolList(credentials)) {
        const all = await binanceSignedGet<BinanceOrder[]>(
          context.http,
          credentials,
          '/api/v3/allOrders',
          {
            symbol,
            limit: 1000,
            startTime: parsed.range.fromMs === null ? undefined : Math.floor(parsed.range.fromMs),
            endTime: parsed.range.toMs === null ? undefined : Math.floor(parsed.range.toMs),
          },
          context.clock,
        );
        for (const row of asArray(all) as BinanceOrder[]) {
          orders.push(mapOrder(row, accountId, credentials));
        }
      }
    }

    const byId = new Map(orders.map((order) => [order.id, order]));
    return filterOrders([...byId.values()], parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Binance API keys are deleted by the user in API Management.
  }
}
