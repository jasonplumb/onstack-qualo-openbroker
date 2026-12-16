import { createHash, createHmac } from 'node:crypto';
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
  TransactionType,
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
  requireDecimalValue,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'KRAKEN';
const BASE_URL = 'https://api.kraken.com';
const ACCOUNT_ID = 'kraken-spot';
let nonceCounter = 0;

type KrakenCredentials = Credentials & { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): KrakenCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Kraken credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

function nextNonce(clock: () => Date): string {
  const ms = clock().getTime() * 1000;
  nonceCounter = Math.max(nonceCounter + 1, ms);
  return String(nonceCounter);
}

interface KrakenResponse<T> {
  error?: string[];
  result?: T;
}

async function krakenPrivate<T>(
  http: HttpClient,
  credentials: KrakenCredentials,
  endpoint: string,
  params: Record<string, string | number | boolean | undefined>,
  clock: () => Date,
): Promise<T> {
  const nonce = nextNonce(clock);
  const form = new URLSearchParams({ nonce });
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    form.append(key, String(value));
  }
  const postData = form.toString();
  const path = `/0/private/${endpoint}`;
  const hash = createHash('sha256').update(nonce + postData).digest();
  const secret = Buffer.from(credentials.apiSecret, 'base64');
  const signature = createHmac('sha512', secret)
    .update(Buffer.concat([Buffer.from(path, 'utf8'), hash]))
    .digest('base64');
  const response = await requestJson<KrakenResponse<T>>(
    http,
    {
      url: `${BASE_URL}${path}`,
      method: 'POST',
      headers: {
        'API-Key': credentials.apiKey,
        'API-Sign': signature,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: postData,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Kraken returned no response data.', {
      brokerId: BROKER_ID,
    });
  }
  const errors = Array.isArray(response.error) ? response.error : [];
  if (errors.length > 0) {
    const rawMessage = errors.join('; ').slice(0, 300);
    const lower = rawMessage.toLowerCase();
    const message = rawMessage
      .split(credentials.apiKey)
      .join('[redacted]')
      .split(credentials.apiSecret)
      .join('[redacted]');
    if (lower.includes('invalid key') || lower.includes('invalid signature') || lower.includes('nonce')) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID });
    }
    if (lower.includes('permission')) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID });
    }
    if (lower.includes('rate limit')) {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID });
  }
  return (response.result ?? {}) as T;
}

function normalizeAsset(raw: string): string {
  const map: Record<string, string> = {
    ZUSD: 'USD',
    ZEUR: 'EUR',
    ZGBP: 'GBP',
    ZCAD: 'CAD',
    ZJPY: 'JPY',
    XXBT: 'BTC',
    XETH: 'ETH',
    XLTC: 'LTC',
    XXRP: 'XRP',
    XXLM: 'XLM',
    XXMR: 'XMR',
    XZEC: 'ZEC',
  };
  return map[raw] ?? raw;
}

function orderStatus(raw: string | null, reason: string | null): OrderStatus {
  const status = raw?.toLowerCase() ?? '';
  const why = reason?.toLowerCase() ?? '';
  if (status === 'open' || status === 'pending') return 'open';
  if (status === 'closed') {
    if (why.includes('cancel')) return 'cancelled';
    if (why.includes('expire')) return 'expired';
    return 'filled';
  }
  if (status.includes('cancel')) return 'cancelled';
  if (status.includes('expire')) return 'expired';
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase() ?? '';
  if (text === 'market') return 'market';
  if (text === 'limit') return 'limit';
  if (text === 'stop-loss' || text === 'stop-loss-profit' || text === 'stop-loss-profit-limit') return 'stop';
  if (text === 'stop-loss-limit') return 'stop_limit';
  if (text.includes('trailing')) return 'trailing_stop';
  return 'other';
}

function transactionType(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('dividend') || text.includes('reward')) return 'dividend';
  if (text.includes('interest') || text.includes('staking') || text.includes('credit')) return 'interest';
  if (text.includes('fee') || text.includes('commission')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  return 'other';
}

interface KrakenTradeRow {
  ordertxid?: string;
  pair?: string;
  time?: number;
  type?: string;
  ordertype?: string;
  price?: string;
  cost?: string;
  fee?: string;
  vol?: string;
  misc?: string;
}

interface KrakenOrderRow {
  refid?: string;
  time?: number;
  status?: string;
  reason?: string | null;
  opentm?: number;
  closetm?: number;
  expiretm?: number;
  descr?: {
    pair?: string;
    type?: string;
    ordertype?: string;
    price?: string;
    price2?: string;
    leverage?: string;
    order?: string;
  };
  vol?: string;
  vol_exec?: string;
  cost?: string;
  fee?: string;
  price?: string;
  stopprice?: string;
  limitprice?: string;
  misc?: string;
  oflags?: string;
}

function mapOrder(row: KrakenOrderRow, txid: string, accountId: string): Order {
  const descr = row.descr ?? {};
  const symbol = requireString(BROKER_ID, descr.pair, 'order.descr.pair');
  const side: OrderSide = descr.type?.toLowerCase() === 'sell' ? 'sell' : 'buy';
  const rawType = optionalString(descr.ordertype);
  const type = orderType(rawType);
  const rawStatus = optionalString(row.status);
  const status = orderStatus(rawStatus, optionalString(row.reason));
  const quantity = optionalDecimalValue(row.vol);
  const filledQuantity = optionalDecimalValue(row.vol_exec);
  const limitPrice = optionalDecimalValue(row.limitprice) ?? optionalDecimalValue(descr.price);
  const stopPrice = optionalDecimalValue(row.stopprice) ?? optionalDecimalValue(descr.price2);
  const fee = optionalDecimalValue(row.fee);
  const createdAt = isoFromUnix(row.time ?? row.opentm, 's') ?? new Date(0).toISOString();
  const updatedAt = isoFromUnix(row.closetm, 's') ?? isoFromUnix(row.opentm, 's');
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
    id: txid,
    accountId,
    brokerId: BROKER_ID,
    symbol,
    name: null,
    assetClass: 'crypto',
    side,
    type,
    status,
    timeInForce: 'other',
    currency: 'USD',
    quantity,
    filledQuantity,
    limitPrice,
    stopPrice,
    triggerPrice: null,
    averageFillPrice: null,
    fee,
    createdAt,
    updatedAt,
    submittedAt: isoFromUnix(row.opentm, 's') ?? createdAt,
    filledAt: status === 'filled' ? isoFromUnix(row.closetm, 's') : null,
    cancelledAt: status === 'cancelled' ? isoFromUnix(row.closetm, 's') : null,
    expiresAt: isoFromUnix(row.expiretm, 's'),
    description: optionalString(descr.order) ?? `Kraken ${type} ${side} order for ${symbol}`,
    legs: [leg],
    fieldNotes: notes({
      name: 'Kraken order payload does not include an instrument name.',
      currency: 'Kraken order payload does not include a quote currency; USD is used.',
      triggerPrice: 'Kraken order payload does not include a separate trigger price.',
      averageFillPrice: 'Kraken order payload does not include an average fill price in this mapping.',
      fee: fee === null ? 'Kraken order did not include fee.' : 'Reported fee.',
      updatedAt: updatedAt === null ? 'Kraken order did not include opentm or closetm.' : undefined,
      filledAt: status === 'filled' ? 'The close time is used as filledAt.' : 'Order is not filled.',
      cancelledAt: status === 'cancelled' ? 'The close time is used as cancelledAt.' : 'Order is not cancelled.',
      expiresAt: row.expiretm === undefined || row.expiretm === 0 ? 'Order has no expiry timestamp.' : undefined,
      timeInForce: 'Kraken order payload does not include a time-in-force field in this mapping.',
      type:
        type === 'other' && rawType !== null
          ? `Kraken order type ${rawType} is not mapped to a more specific type.`
          : undefined,
      status:
        status === 'unknown' && rawStatus !== null
          ? `Kraken order status ${rawStatus} is not mapped to a normalized status.`
          : undefined,
    }),
  };
}

/**
 * Kraken connector, read only.
 * Uses a user-created API key with query permissions. Kraken private read endpoints use POST.
 */
export class KrakenConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Kraken',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.kraken.com/exchange/guides/rest/api-keys',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Kraken uses an API key and private key.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await krakenPrivate<Record<string, string>>(
      request.http,
      credentials,
      'Balance',
      {},
      request.clock,
    );
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      {
        id: ACCOUNT_ID,
        brokerId: BROKER_ID,
        name: 'Kraken Spot account',
        type: 'crypto',
        currency: 'USD',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const result = await krakenPrivate<Record<string, string>>(
      context.http,
      credentials,
      'Balance',
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    return Object.entries(result)
      .map(([asset, value]) => ({ asset: normalizeAsset(asset), value: optionalDecimalValue(value) ?? '0' }))
      .filter((item) => Number(item.value) !== 0)
      .map((item) => ({
        accountId,
        brokerId: BROKER_ID,
        currency: item.asset,
        cash: item.value,
        buyingPower: null,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported Kraken spot balance in asset units.',
          buyingPower: 'Kraken Balance does not return a buying power field.',
          marketValue: 'Kraken Balance returns asset quantities, not a quote-currency market value.',
          totalValue: 'Kraken Balance returns asset quantities, not a total account value.',
        }),
      }));
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const result = await krakenPrivate<Record<string, Record<string, unknown>>>(
      context.http,
      credentials,
      'OpenPositions',
      { docalcs: true },
      context.clock,
    );
    const now = context.clock().toISOString();
    return Object.entries(result).map(([txid, row]) => {
      const pair = requireString(BROKER_ID, row.pair, 'position.pair');
      const rawVol = requireDecimalValue(BROKER_ID, row.vol, 'position.vol');
      const closed = optionalDecimalValue(row.vol_closed) ?? '0';
      const quantity = absDecimal(subtractDecimals(rawVol, closed));
      const side: 'long' | 'short' = optionalString(row.type)?.toLowerCase() === 'sell' ? 'short' : 'long';
      const cost = optionalDecimalValue(row.cost);
      return {
        id: txid,
        accountId,
        brokerId: BROKER_ID,
        symbol: pair,
        name: null,
        assetClass: 'crypto',
        currency: 'USD',
        quantity,
        side,
        price: optionalDecimalValue(row.price),
        averagePrice: null,
        costBasis: cost,
        marketValue: optionalDecimalValue(row.value) ?? optionalDecimalValue(row.net),
        unrealizedPnl: optionalDecimalValue(row.unrealized),
        asOf: now,
        fieldNotes: notes({
          name: 'Kraken OpenPositions does not include an instrument name.',
          assetClass: 'Kraken OpenPositions covers margin positions; asset class crypto is used.',
          currency: 'Kraken OpenPositions does not return a quote currency; USD is used.',
          price: 'Kraken OpenPositions does not return a current mark price in this mapping.',
          averagePrice: 'Kraken OpenPositions does not return an average entry price per unit; costBasis is reported separately.',
          costBasis: cost === null ? 'Kraken OpenPositions did not return cost.' : 'Reported cost.',
          marketValue:
            optionalDecimalValue(row.value) === null && optionalDecimalValue(row.net) === null
              ? 'Kraken OpenPositions did not return value or net.'
              : 'Reported value or net.',
          unrealizedPnl: optionalDecimalValue(row.unrealized) === null ? 'Kraken OpenPositions did not return unrealized.' : undefined,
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

    let offset = 0;
    for (let page = 0; page < maxPages; page += 1) {
      const result = await krakenPrivate<{ trades?: Record<string, KrakenTradeRow> }>(
        context.http,
        credentials,
        'TradesHistory',
        { limit: 50, ofs: offset },
        context.clock,
      );
      const entries = Object.entries(result.trades ?? {});
      for (const [txid, row] of entries) {
        const pair = requireString(BROKER_ID, row.pair, 'trade.pair');
        const rawSide = optionalString(row.type)?.toLowerCase();
        const type: 'buy' | 'sell' = rawSide === 'sell' ? 'sell' : 'buy';
        const quantity = absDecimal(requireDecimalValue(BROKER_ID, row.vol, 'trade.vol'));
        const price = optionalDecimalValue(row.price);
        const cost = optionalDecimalValue(row.cost);
        const amount =
          cost === null
            ? price === null
              ? null
              : type === 'buy'
                ? subtractDecimals('0', multiplyDecimals(price, quantity))
                : multiplyDecimals(price, quantity)
            : type === 'buy'
              ? subtractDecimals('0', absDecimal(cost))
              : absDecimal(cost);
        const tradeDate = isoFromUnix(row.time, 's') ?? context.clock().toISOString();
        output.push({
          id: `kraken-trade-${txid}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol: pair,
          name: null,
          currency: 'USD',
          quantity,
          price,
          costBasis: null,
          amount,
          fee: optionalDecimalValue(row.fee),
          tradeDate,
          settlementDate: null,
          description: `Kraken ${type} ${quantity} ${pair}`,
          fieldNotes: notes({
            name: 'Kraken trade history does not include an instrument name.',
            currency: 'Kraken trade history does not include a quote currency; USD is used.',
            costBasis: 'Kraken trade history does not report cost basis.',
            amount: 'Derived from cost or price × volume, signed by side.',
            fee: row.fee === undefined ? 'Kraken trade history did not include fee.' : 'Reported fee.',
            settlementDate: 'Kraken trade history does not report a settlement date.',
          }),
        });
      }
      if (entries.length < 50) break;
      offset += entries.length;
    }

    offset = 0;
    for (let page = 0; page < maxPages; page += 1) {
      const result = await krakenPrivate<{ ledger?: Record<string, Record<string, unknown>> }>(
        context.http,
        credentials,
        'Ledgers',
        { limit: 50, ofs: offset },
        context.clock,
      );
      const entries = Object.entries(result.ledger ?? {});
      for (const [ledgerId, row] of entries) {
        const rawType = optionalString(row.type);
        if (rawType?.toLowerCase() === 'trade') continue;
        const type = transactionType(rawType);
        const currency = normalizeAsset(requireString(BROKER_ID, row.asset, 'ledger.asset'));
        const tradeDate = isoFromUnix(row.time, 's') ?? context.clock().toISOString();
        const amount = optionalDecimalValue(row.amount);
        const fee = optionalDecimalValue(row.fee);
        output.push({
          id: `kraken-ledger-${ledgerId}`,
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
          fee: fee === null || fee === '0' ? null : absDecimal(fee),
          tradeDate,
          settlementDate: null,
          description: optionalString(row.subtype) ?? `Kraken ledger ${rawType ?? 'entry'}`,
          fieldNotes: notes({
            symbol: 'Not applicable to a Kraken ledger entry.',
            name: 'Not applicable to a Kraken ledger entry.',
            quantity: 'Not applicable to a Kraken ledger entry.',
            price: 'Not applicable to a Kraken ledger entry.',
            costBasis: 'Not applicable to a Kraken ledger entry.',
            amount: amount === null ? 'Kraken ledger entry did not include amount.' : 'Reported amount.',
            fee: fee === null ? 'Kraken ledger entry did not include fee.' : 'Reported fee.',
            settlementDate: 'Kraken ledger entries do not report a settlement date.',
            type:
              type === 'other' && rawType !== null
                ? `Kraken ledger type ${rawType} is not mapped to a more specific type.`
                : undefined,
          }),
        });
      }
      if (entries.length < 50) break;
      offset += entries.length;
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
      let offset = 0;
      for (let page = 0; page < parsed.maxPages; page += 1) {
        const result = await krakenPrivate<{ open?: Record<string, KrakenOrderRow> }>(
          context.http,
          credentials,
          'OpenOrders',
          { trades: false, ofs: offset },
          context.clock,
        );
        const entries = Object.entries(result.open ?? {});
        for (const [txid, row] of entries) orders.push(mapOrder(row, txid, accountId));
        if (entries.length < 50) break;
        offset += entries.length;
      }
    }

    if (parsed.status !== 'open') {
      let offset = 0;
      for (let page = 0; page < parsed.maxPages; page += 1) {
        const result = await krakenPrivate<{ closed?: Record<string, KrakenOrderRow> }>(
          context.http,
          credentials,
          'ClosedOrders',
          { trades: false, ofs: offset },
          context.clock,
        );
        const entries = Object.entries(result.closed ?? {});
        for (const [txid, row] of entries) {
          const previous = orders.find((order) => order.id === txid);
          if (previous === undefined) orders.push(mapOrder(row, txid, accountId));
        }
        if (entries.length < 50) break;
        offset += entries.length;
      }
    }

    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Kraken API keys are deleted by the user in the API key settings.
  }
}
