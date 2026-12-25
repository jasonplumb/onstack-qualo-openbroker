import { createHmac } from 'node:crypto';
import { absDecimal, multiplyDecimals } from '../../core/decimal.js';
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
  Position,
  Transaction,
  TransactionQuery,
  TransactionStatus,
} from '../../core/types.js';
import {
  asArray,
  inRange,
  isoFromUnix,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'ZEBPAY';
const BASE_URL = 'https://sapi.zebpay.com';

type ZebpayCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): ZebpayCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'ZebPay credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function zebpayGet<T>(
  http: ConnectorContext['http'],
  credentials: ZebpayCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const entries: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    entries.push([encodeURIComponent(key), encodeURIComponent(String(value))]);
  }
  entries.push(['timestamp', String(now.getTime())]);
  const queryString = entries.map(([key, value]) => `${key}=${value}`).join('&');
  const signature = createHmac('sha256', credentials.apiSecret).update(queryString).digest('hex');
  const response = await requestJson<{ data?: T; statusCode?: number; statusDescription?: string }>(
    http,
    {
      url: `${BASE_URL}${path}?${queryString}`,
      headers: {
        'x-auth-apikey': credentials.apiKey,
        'x-auth-signature': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (
    response !== null &&
    typeof response === 'object' &&
    response.statusCode !== undefined &&
    response.statusCode !== 200
  ) {
    throw new OpenBrokerError('BROKER_ERROR', response.statusDescription ?? 'ZebPay rejected the request.', {
      brokerId: BROKER_ID,
      details: { zebpayStatus: String(response.statusCode) },
    });
  }
  return (response?.data ?? []) as T;
}

function mapStatus(rawStatus: string | null): TransactionStatus {
  const text = (rawStatus ?? '').toUpperCase();
  if (text === 'FILLED' || text === 'COMPLETED') return 'settled';
  if (text === 'CANCELLED' || text === 'CANCELED' || text === 'REJECTED') return 'cancelled';
  if (text === 'ACTIVE' || text === 'OPEN' || text === 'PARTIALLY_FILLED') return 'pending';
  return 'unknown';
}

/** ZebPay Spot API v2 connector, read only. Self-serve API key with Read permission. */
export class ZebpayConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'ZebPay',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://github.com/zebpay/zebpay-api-references',
    icon: 'assets/icons/ZEBPAY.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'ZebPay uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await zebpayGet(request.http, credentials, '/api/v2/account/balance', undefined, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'zebpay-main', brokerId: BROKER_ID, name: 'ZebPay account', type: 'crypto', currency: 'INR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await zebpayGet<unknown>(context.http, credentials, '/api/v2/account/balance', undefined, context.clock()),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.currency, 'balance.currency').toUpperCase();
      const cash = optionalDecimalValue(raw.total) ?? '0';
      const buyingPower = optionalDecimalValue(raw.free);
      if (cash === '0' && (buyingPower ?? '0') === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower,
        marketValue: null,
        totalValue: cash,
        updatedAt: isoFromUnix(raw.updatedAt, 'ms') ?? now,
        fieldNotes: notes({
          cash: 'Reported total balance including funds reserved in open orders.',
          buyingPower: 'Reported free balance.',
          marketValue: 'ZebPay balances do not include a market value.',
          totalValue: 'Equal to the reported total balance.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await zebpayGet<unknown>(context.http, credentials, '/api/v2/account/balance', undefined, context.clock()),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object' || raw.isFiat === true) continue;
      const quantity = optionalDecimalValue(raw.total);
      if (quantity === null || Number(quantity) === 0) continue;
      const currency = requireString(BROKER_ID, raw.currency, 'balance.currency').toUpperCase();
      output.push({
        id: `${accountId}:${currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: currency,
        name: currency,
        assetClass: 'crypto',
        currency: 'INR',
        quantity: absDecimal(quantity),
        side: 'long',
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'ZebPay balances do not give a quote currency; INR is the default label.',
          price: 'ZebPay balances do not return a unit price.',
          averagePrice: 'ZebPay balances do not return an average cost.',
          marketValue: 'ZebPay balances do not return a market value.',
          unrealizedPnl: 'ZebPay balances do not return unrealized profit and loss.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const symbol = optionalString(context.credentials.symbol)?.toUpperCase() ?? null;
    if (symbol === null) return [];
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const data = await zebpayGet<{ items?: unknown }>(
      context.http,
      credentials,
      '/api/v2/ex/orders',
      { symbol, status: 'FILLED' },
      context.clock(),
    );
    const rows = asArray(data?.items) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const orderId = optionalString(raw.orderId === undefined ? undefined : String(raw.orderId));
      const createdAt = isoFromUnix(raw.timestamp, 'ms');
      if (orderId === null || createdAt === null) continue;
      const side = (optionalString(raw.side) ?? '').toUpperCase();
      const isBuy = side === 'BUY';
      const quantity = absDecimal(
        optionalDecimalValue(raw.filled) ?? optionalDecimalValue(raw.amount) ?? '0',
      );
      const price = optionalDecimalValue(raw.avgExecutedPrice) ?? optionalDecimalValue(raw.price);
      const total = price === null ? null : multiplyDecimals(price, quantity);
      const orderSymbol = optionalString(raw.symbol)?.toUpperCase() ?? symbol;
      const currency = optionalString(raw.feeCurrency)?.toUpperCase() ?? orderSymbol.split('-')[1] ?? 'INR';
      output.push({
        id: `zebpay-${orderId}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: mapStatus(optionalString(raw.status)),
        symbol: orderSymbol,
        name: orderSymbol,
        currency,
        quantity,
        price,
        costBasis: null,
        amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(raw.fees),
        tradeDate: createdAt,
        settlementDate: null,
        description: `ZebPay ${isBuy ? 'buy' : 'sell'} ${quantity} ${orderSymbol}`,
        fieldNotes: notes({
          type: 'Mapped from side; BUY is buy, SELL is sell.',
          quantity: 'Uses filled quantity, or amount when filled is absent.',
          amount: 'Derived as price × quantity; buys are negative and sells positive.',
          costBasis: 'ZebPay order history does not report cost basis.',
          settlementDate: 'ZebPay order history does not report a settlement date.',
          currency: 'Uses feeCurrency, or the quote currency from the symbol credential.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // ZebPay API keys are deleted by the user in the API Trading section.
  }
}
