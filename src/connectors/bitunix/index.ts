import { createHash } from 'node:crypto';
import { absDecimal, addDecimals, multiplyDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'BITUNIX';
const BASE_URL = 'https://fapi.bitunix.com';

type BitunixCredentials = { apiKey: string; apiSecret: string; marginCoin: string; symbol: string | null };

function normalizeCredentials(input: Credentials): BitunixCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bitunix credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return {
    apiKey,
    apiSecret,
    marginCoin: (optionalString(input.marginCoin) ?? 'USDT').toUpperCase(),
    symbol: optionalString(input.symbol)?.toUpperCase() ?? null,
  };
}

function quoteFromSymbol(symbol: string): string {
  const upper = symbol.toUpperCase();
  for (const quote of ['USDT', 'USDC', 'USD', 'BUSD']) {
    if (upper.endsWith(quote) && upper.length > quote.length) return quote;
  }
  return 'USDT';
}

async function bitunixGet<T>(
  http: ConnectorContext['http'],
  credentials: BitunixCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const entries = Object.entries(query ?? {})
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .map(([key, value]): [string, string] => [key, String(value)])
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  const params = new URLSearchParams();
  for (const [key, value] of entries) params.append(key, value);
  const queryString = params.toString();
  const queryParams = entries.map(([key, value]) => `${key}${value}`).join('');
  const timestamp = String(now.getTime());
  const nonce = `${now.getTime()}${Math.floor(Math.random() * 1_000_000)}`;
  const digest = createHash('sha256')
    .update(`${nonce}${timestamp}${credentials.apiKey}${queryParams}`)
    .digest('hex');
  const signature = createHash('sha256').update(`${digest}${credentials.apiSecret}`).digest('hex');
  const response = await requestJson<{ code?: number; msg?: string; message?: string; data?: T }>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: {
        'api-key': credentials.apiKey,
        nonce,
        timestamp,
        sign: signature,
        language: 'en-US',
        'Content-Type': 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (response !== null && typeof response === 'object' && response.code !== undefined && response.code !== 0) {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.msg) ?? optionalString(response.message) ?? 'Bitunix rejected the request.', {
      brokerId: BROKER_ID,
      details: { bitunixCode: String(response.code) },
    });
  }
  return (response?.data ?? {}) as T;
}

/** Bitunix API connector, read only. Self-serve API key with read permission. */
export class BitunixConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitunix',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.bitunix.com/api-docs',
    icon: 'assets/icons/BITUNIX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bitunix uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitunixGet(request.http, credentials, '/api/v1/futures/account', { marginCoin: credentials.marginCoin }, request.clock());
    return { status: 'connected', credentials: request.auth.credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitunix-main', brokerId: BROKER_ID, name: 'Bitunix Futures account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await bitunixGet<unknown>(
        context.http,
        credentials,
        '/api/v1/futures/account',
        { marginCoin: credentials.marginCoin },
        context.clock(),
      ),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = (optionalString(raw.marginCoin) ?? credentials.marginCoin).toUpperCase();
      const available = optionalDecimalValue(raw.available) ?? '0';
      const frozen = optionalDecimalValue(raw.frozen) ?? '0';
      const margin = optionalDecimalValue(raw.margin) ?? '0';
      const bonus = optionalDecimalValue(raw.bonus) ?? '0';
      const cash = addDecimals(addDecimals(available, frozen), addDecimals(margin, bonus));
      if (cash === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: available,
        marketValue: null,
        totalValue: cash,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as available plus frozen plus margin plus bonus.',
          buyingPower: 'Reported available.',
          marketValue: 'Bitunix account balances do not include unrealized PNL in cash.',
          totalValue: 'Equal to available plus frozen plus margin plus bonus.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await bitunixGet<unknown>(
        context.http,
        credentials,
        '/api/v1/futures/position/get_pending_positions',
        { symbol: credentials.symbol ?? undefined },
        context.clock(),
      ),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'position.symbol').toUpperCase();
      const quantity = absDecimal(optionalDecimalValue(raw.qty) ?? '0');
      if (quantity === '0') continue;
      const side = (optionalString(raw.side) ?? '').toUpperCase() === 'SHORT' ? 'short' as const : 'long' as const;
      const averagePrice = optionalDecimalValue(raw.avgOpenPrice);
      const entryValue = optionalDecimalValue(raw.entryValue);
      const markPrice = optionalDecimalValue(raw.markPrice);
      const marketValue = markPrice === null ? null : multiplyDecimals(markPrice, quantity);
      output.push({
        id: `${accountId}:${optionalString(raw.positionId) ?? symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: quoteFromSymbol(symbol),
        quantity,
        side,
        price: markPrice,
        averagePrice,
        costBasis: entryValue ?? (averagePrice === null ? null : multiplyDecimals(averagePrice, quantity)),
        marketValue,
        unrealizedPnl: optionalDecimalValue(raw.unrealizedPNL),
        asOf: isoFromUnix(raw.mtime, 'ms') ?? now,
        fieldNotes: notes({
          quantity: 'Absolute qty; side shows LONG or SHORT.',
          costBasis: 'Uses entryValue, or avgOpenPrice × qty when entryValue is absent.',
          marketValue: 'Derived as markPrice × qty; null when markPrice is absent.',
          unrealizedPnl: 'Reported unrealizedPNL.',
          currency: 'Derived from the quote token in the symbol.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = Math.min(normalizeLimit(query?.limit, 100), 100);
    const range = parseQueryRange(query);
    const params: Record<string, string | number | undefined> = { limit };
    if (credentials.symbol !== null) params.symbol = credentials.symbol;
    if (range.fromMs !== null) params.startTime = range.fromMs;
    if (range.toMs !== null) params.endTime = range.toMs;
    const data = await bitunixGet<{ tradeList?: unknown }>(
      context.http,
      credentials,
      '/api/v1/futures/trade/get_history_trades',
      params,
      context.clock(),
    );
    const rows = asArray(data?.tradeList) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.tradeId === undefined ? undefined : String(raw.tradeId));
      const tradeDate = isoFromUnix(raw.ctime, 'ms');
      if (id === null || tradeDate === null) continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'trade.symbol').toUpperCase();
      const isBuy = (optionalString(raw.side) ?? '').toUpperCase() === 'BUY';
      const quantity = optionalDecimalValue(raw.qty) ?? '0';
      const price = optionalDecimalValue(raw.price);
      const total = price === null ? null : multiplyDecimals(price, quantity);
      output.push({
        id: `bitunix-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: 'settled',
        symbol,
        name: symbol,
        currency: quoteFromSymbol(symbol),
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(raw.fee),
        tradeDate,
        settlementDate: null,
        description: `Bitunix ${isBuy ? 'buy' : 'sell'} ${absDecimal(quantity)} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from side; BUY is buy, SELL is sell.',
          amount: 'Derived as price × qty; buys are negative and sells positive.',
          fee: 'Reported fee.',
          currency: 'Derived from the quote token in the symbol.',
          costBasis: 'Bitunix trade history does not report cost basis.',
          settlementDate: 'Bitunix trade history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bitunix API keys are deleted by the user on the Bitunix API management page.
  }
}
