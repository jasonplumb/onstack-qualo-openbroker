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

const BROKER_ID = 'WOOX';
const BASE_URL = 'https://api.woox.io';
const QUOTES = ['USDT', 'USDC', 'USD', 'BTC', 'ETH'];

type WooxCredentials = { apiKey: string; apiSecret: string; symbol: string | null };

function normalizeCredentials(input: Credentials): WooxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'WOO X credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, symbol: optionalString(input.symbol)?.toUpperCase() ?? null };
}

function quoteFromSymbol(symbol: string): string {
  const parts = symbol.toUpperCase().split('_');
  for (const quote of QUOTES) {
    if (parts.includes(quote)) return quote;
  }
  return 'USDT';
}

async function wooxGet<T>(
  http: ConnectorContext['http'],
  credentials: WooxCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    params.append(key, String(value));
  }
  const queryString = params.toString();
  const requestPath = `${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const timestamp = String(now.getTime());
  const signature = createHmac('sha256', credentials.apiSecret).update(`${timestamp}GET${requestPath}`).digest('hex');
  const response = await requestJson<{ success?: boolean; message?: string; code?: number; data?: T }>(
    http,
    {
      url: `${BASE_URL}${requestPath}`,
      headers: {
        'x-api-key': credentials.apiKey,
        'x-api-timestamp': timestamp,
        'x-api-signature': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (response !== null && typeof response === 'object' && response.success === false) {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.message) ?? 'WOO X rejected the request.', {
      brokerId: BROKER_ID,
      details: response.code === undefined ? undefined : { wooxCode: String(response.code) },
    });
  }
  return (response?.data ?? {}) as T;
}

/** WOO X API v3 connector, read only. Self-serve API key with READ permission. */
export class WooxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'WOO X',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developer.woox.io/api-reference/guide',
    icon: 'assets/icons/WOOX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'WOO X uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await wooxGet(request.http, credentials, '/v3/asset/balances', undefined, request.clock());
    return { status: 'connected', credentials: request.auth.credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'woox-main', brokerId: BROKER_ID, name: 'WOO X account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await wooxGet<{ holding?: unknown }>(
      context.http,
      credentials,
      '/v3/asset/balances',
      undefined,
      context.clock(),
    );
    const rows = asArray(data?.holding) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.token, 'balances.token').toUpperCase();
      const cash = optionalDecimalValue(raw.holding) ?? '0';
      if (cash === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: optionalDecimalValue(raw.availableBalance),
        marketValue: null,
        totalValue: cash,
        updatedAt: isoFromUnix(raw.timestamp, 'ms') ?? now,
        fieldNotes: notes({
          cash: 'Reported holding, including frozen, staked, vault and earn amounts.',
          buyingPower: 'Reported availableBalance.',
          marketValue: 'WOO X balances do not include a market value.',
          totalValue: 'Equal to the reported holding.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await wooxGet<{ positions?: unknown; rows?: unknown }>(
      context.http,
      credentials,
      '/v3/positions',
      undefined,
      context.clock(),
    );
    const rows = asArray(data?.positions ?? data?.rows ?? data) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const holding = optionalDecimalValue(raw.holding);
      if (holding === null || holding === '0') continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'position.symbol');
      const side = holding.startsWith('-') ? 'short' as const : 'long' as const;
      const quantity = absDecimal(holding);
      const averagePrice = optionalDecimalValue(raw.averageOpenPrice);
      const markPrice = optionalDecimalValue(raw.markPrice);
      const positionSide = optionalString(raw.positionSide)?.toUpperCase();
      output.push({
        id: `${accountId}:${symbol}:${optionalString(raw.marginMode) ?? 'CROSS'}:${positionSide ?? side}`,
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
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: markPrice === null ? null : multiplyDecimals(markPrice, quantity),
        unrealizedPnl: null,
        asOf: isoFromUnix(raw.timestamp, 's') ?? now,
        fieldNotes: notes({
          side: 'Derived from the sign of holding; a negative holding is short.',
          quantity: 'Absolute holding amount.',
          costBasis: averagePrice === null ? 'WOO X did not return averageOpenPrice.' : 'Derived as averageOpenPrice × holding.',
          marketValue: markPrice === null ? 'WOO X did not return markPrice.' : 'Derived as markPrice × holding.',
          unrealizedPnl: 'WOO X positions return pnl24H only, not total unrealized profit and loss.',
          currency: 'Derived from the quote token in the symbol.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const params: Record<string, string | number | undefined> = {};
    if (credentials.symbol !== null) params.symbol = credentials.symbol;
    if (range.fromMs !== null) params.startTime = range.fromMs;
    if (range.toMs !== null) params.endTime = range.toMs;
    params.limit = limit;
    const data = await wooxGet<{ rows?: unknown }>(
      context.http,
      credentials,
      '/v3/trade/transactionHistory',
      params,
      context.clock(),
    );
    const rows = asArray(data?.rows) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      const tradeDate = isoFromUnix(raw.executedTimestamp, 'ms');
      if (id === null || tradeDate === null) continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'transaction.symbol').toUpperCase();
      const isBuy = (optionalString(raw.side) ?? '').toUpperCase() === 'BUY';
      const quantity = optionalDecimalValue(raw.executedQuantity) ?? '0';
      const price = optionalDecimalValue(raw.executedPrice);
      const total = price === null ? null : multiplyDecimals(price, quantity);
      output.push({
        id: `woox-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(raw.feeAsset)?.toUpperCase() ?? quoteFromSymbol(symbol),
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(raw.fee),
        tradeDate,
        settlementDate: null,
        description: `WOO X ${isBuy ? 'buy' : 'sell'} ${absDecimal(quantity)} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from side; BUY is buy, SELL is sell.',
          amount: 'Derived as executedPrice × executedQuantity; buys are negative and sells positive.',
          fee: 'Reported fee; feeAsset is used as the fee currency.',
          currency: 'Uses feeAsset when present, otherwise the quote token from the symbol.',
          costBasis: 'WOO X transaction history does not report cost basis.',
          settlementDate: 'WOO X transaction history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // WOO X API keys are deleted by the user in the WOO X account API page.
  }
}
