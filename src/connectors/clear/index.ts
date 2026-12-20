import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import {
  absDecimal,
  isNegativeDecimal,
  multiplyDecimals,
  toDecimal,
} from '../../core/decimal.js';
import type {
  Account,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Credentials,
  FieldNotes,
  HttpClient,
  Position,
  Transaction,
  TransactionQuery,
  TransactionStatus,
  TransactionType,
} from '../../core/types.js';
import {
  arrayAtKey,
  asArray,
  firstString,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  requireDecimalValue,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
  utcDateOnly,
} from '../util.js';
import {
  BROKER_ID,
  CLEAR_API_BASE_URL,
  CLEAR_AUTH_URL,
  CLEAR_SUBSCRIPTION_KEY,
  CLEAR_USER_AGENT,
  normalizePrivateKeyPem,
  signBody,
} from './signing.js';

const DOCUMENTATION_URL = 'https://devs.clear.com.br/';
const ACCOUNT_ID = 'CLEAR-CUSTODY';
const ACCOUNT_NAME = 'Clear (XP) custody';
const DEFAULT_HISTORY_DAYS = 30;
const HISTORY_PAGE_SIZE = 100;

type ClearCredentials = { apiKey: string; apiSecret: string; privateKey: string };

type AuthResponse = { access_token?: unknown; token_type?: unknown; expires_in?: unknown };
type CustodyEntry = Record<string, unknown>;
type CollateralEntry = Record<string, unknown>;
type HistoryExecution = Record<string, unknown>;
type HistoryResponse = {
  currentPage?: unknown;
  pageCount?: unknown;
  pageSize?: unknown;
  executions?: unknown;
};

const tokenCache = new Map<string, { token: string; expiresAtMs: number }>();

function normalizeCredentials(input: Credentials): ClearCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const rawPrivateKey =
    typeof input.privateKey === 'string'
      ? input.privateKey
      : typeof input.privateKeyPem === 'string'
        ? input.privateKeyPem
        : '';
  if (apiKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Clear (XP) credentials require apiKey.', {
      brokerId: BROKER_ID,
      details: { field: 'apiKey' },
    });
  }
  if (apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Clear (XP) credentials require apiSecret.', {
      brokerId: BROKER_ID,
      details: { field: 'apiSecret' },
    });
  }
  if (rawPrivateKey.trim().length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Clear (XP) credentials require privateKey.', {
      brokerId: BROKER_ID,
      details: { field: 'privateKey' },
    });
  }
  return { apiKey, apiSecret, privateKey: normalizePrivateKeyPem(rawPrivateKey) };
}

/** Signs every REST call and caches the short lived bearer token per API key. */
class ClearSession {
  private readonly sensitive: string[];

  constructor(
    private readonly http: HttpClient,
    private readonly credentials: ClearCredentials,
    private readonly clock: () => Date,
  ) {
    this.sensitive = [credentials.apiKey, credentials.apiSecret, credentials.privateKey];
  }

  private async accessToken(): Promise<string> {
    const cacheKey = this.credentials.apiKey;
    const cached = tokenCache.get(cacheKey);
    const nowMs = this.clock().getTime();
    if (cached !== undefined && cached.expiresAtMs > nowMs) return cached.token;

    const data = await requestJson<AuthResponse>(
      this.http,
      {
        method: 'POST',
        url: CLEAR_AUTH_URL,
        headers: {
          'Content-Type': 'application/json',
          'Ocp-Apim-Subscription-Key': CLEAR_SUBSCRIPTION_KEY,
          'User-Agent': CLEAR_USER_AGENT,
        },
        body: {
          API_KEY: this.credentials.apiKey,
          API_SECRET: this.credentials.apiSecret,
        },
      },
      BROKER_ID,
      this.sensitive,
    );
    const token = typeof data?.access_token === 'string' ? data.access_token.trim() : '';
    if (token.length === 0) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Clear (XP) did not return an access token.', {
        brokerId: BROKER_ID,
      });
    }
    const expiresIn =
      typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) ? data.expires_in : 300;
    const lifetimeMs = Math.max(0, expiresIn - 60) * 1000;
    tokenCache.set(cacheKey, { token, expiresAtMs: nowMs + lifetimeMs });
    this.sensitive.push(token);
    return token;
  }

  async get<T>(path: string, query?: Record<string, string | number>): Promise<T> {
    const token = await this.accessToken();
    // Read-only GET calls have an empty body; the signature covers that exact empty string.
    const signature = signBody(this.credentials.privateKey, '');
    return requestJson<T>(
      this.http,
      {
        method: 'GET',
        url: `${CLEAR_API_BASE_URL}${path}`,
        headers: {
          'Ocp-Apim-Subscription-Key': CLEAR_SUBSCRIPTION_KEY,
          Authorization: `Bearer ${token}`,
          'User-Agent': CLEAR_USER_AGENT,
          BODY_SIGNATURE: signature,
        },
        query,
      },
      BROKER_ID,
      this.sensitive,
    );
  }
}

function historyStatus(value: unknown): TransactionStatus {
  const status = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (['filled', 'executed', 'settled', 'complete', 'completed'].includes(status)) return 'settled';
  if (['cancelled', 'canceled', 'rejected', 'expired'].includes(status)) return 'cancelled';
  if (
    ['new', 'pending', 'partiallyfilled', 'partially_filled', 'working', 'open', 'accepted'].includes(status)
  ) {
    return 'pending';
  }
  return 'unknown';
}

function historyType(side: unknown): TransactionType {
  const value = typeof side === 'string' ? side.trim().toLowerCase() : '';
  if (value === 'buy') return 'buy';
  if (value === 'sell') return 'sell';
  return 'other';
}

function isoDateOnly(value: string, field: string): string {
  const text = value.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(`${text}T00:00:00Z`))) {
    throw new OpenBrokerError('INVALID_INPUT', `Transaction ${field} date is not a valid date.`, {
      brokerId: BROKER_ID,
    });
  }
  return text;
}

/**
 * Clear (XP) read-only connector for the Smart Trader API (Brazil / B3 variable income).
 * Covers custody positions, guarantees (collateral) and order history. It never places,
 * changes or cancels orders and does not call the order sending endpoints.
 */
export class ClearConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Clear (XP)',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.png`,
    documentationUrl: DOCUMENTATION_URL,
  };

  private session(context: ConnectorContext): ClearSession {
    return new ClearSession(context.http, normalizeCredentials(context.credentials), context.clock);
  }

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Clear (XP) uses API credentials and an RSA key pair.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    return {
      status: 'connected',
      credentials: {
        apiKey: credentials.apiKey,
        apiSecret: credentials.apiSecret,
        privateKey: credentials.privateKey,
      },
      accountCount: 1,
    };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const session = this.session(context);
    // Custody has no account list endpoint. A custody read validates the token and key pair.
    const custody = await session.get<unknown>('/v1/custody');
    if (!Array.isArray(custody)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Clear (XP) custody response is not a list.', {
        brokerId: BROKER_ID,
      });
    }
    return [
      {
        id: ACCOUNT_ID,
        brokerId: BROKER_ID,
        name: ACCOUNT_NAME,
        type: 'individual',
        currency: 'BRL',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const session = this.session(context);
    const data = await session.get<unknown>('/v1/collateral');
    const entries = asArray(data) as CollateralEntry[];
    const updatedAt = context.clock().toISOString();
    const balances: Balance[] = [];
    for (const entry of entries) {
      if (entry === null || typeof entry !== 'object') continue;
      const module = optionalString(entry.Module) ?? 'SwingTrade';
      const available = optionalDecimalValue(entry.AvailableCollateral);
      const used = optionalDecimalValue(entry.UsedCollateral);
      const fieldNotes = notes({
        cash: 'Clear (XP) does not expose a cash balance; GET /v1/collateral reports guarantees per module.',
        buyingPower: 'buyingPower is AvailableCollateral from GET /v1/collateral, not cash.',
        marketValue: 'Clear (XP) does not expose market prices for custody positions.',
        totalValue: 'Clear (XP) does not expose cash or market values.',
        usedCollateral: used === null ? null : `UsedCollateral (${module}): ${used}`,
        module: `Guarantees module: ${module}.`,
      }) as FieldNotes | undefined;
      balances.push({
        accountId,
        brokerId: BROKER_ID,
        currency: 'BRL',
        cash: '0',
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt,
        ...(fieldNotes === undefined ? {} : { fieldNotes }),
      });
    }
    return balances;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const session = this.session(context);
    const data = await session.get<unknown>('/v1/custody');
    const entries = asArray(data) as CustodyEntry[];
    const asOf = context.clock().toISOString();
    const positions: Position[] = [];
    for (const entry of entries) {
      if (entry === null || typeof entry !== 'object') continue;
      const module = requireString(BROKER_ID, entry.Module, 'Module').trim();
      const symbol = requireString(BROKER_ID, entry.Symbol, 'Symbol').trim();
      const availableQuantity = requireDecimalValue(BROKER_ID, entry.AvailableQuantity, 'AvailableQuantity');
      const quantity = absDecimal(availableQuantity);
      if (toDecimal(quantity) === '0') continue;
      const averagePrice = optionalDecimalValue(entry.AverageCost);
      const collateralBlocked = optionalDecimalValue(entry.CollateralBlockedQuantity);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      const fieldNotes = notes({
        assetClass: 'Clear (XP) custody does not report an asset class; this is a B3 variable income position.',
        price: 'Clear (XP) custody does not include a current market price.',
        marketValue: 'Clear (XP) custody does not include a current market price.',
        unrealizedPnl: 'Clear (XP) custody does not include a current market price.',
        costBasis:
          costBasis === null
            ? 'Clear (XP) did not report AverageCost.'
            : 'Derived as AverageCost multiplied by AvailableQuantity.',
        averagePrice: 'AverageCost from GET /v1/custody.',
        side: 'Custody quantities are long positions.',
        ...(isNegativeDecimal(availableQuantity)
          ? { quantity: 'AvailableQuantity was negative; the absolute quantity is reported.' }
          : {}),
        module: `Custody module: ${module}.`,
        collateralBlockedQuantity:
          collateralBlocked === null ? null : `CollateralBlockedQuantity: ${collateralBlocked}.`,
      }) as FieldNotes | undefined;
      positions.push({
        id: `${module}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: null,
        assetClass: 'other',
        currency: 'BRL',
        quantity,
        side: 'long',
        price: null,
        averagePrice,
        costBasis,
        marketValue: null,
        unrealizedPnl: null,
        asOf,
        ...(fieldNotes === undefined ? {} : { fieldNotes }),
      });
    }
    return positions;
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const session = this.session(context);
    const today = utcDateOnly(context.clock());
    const to = query?.to === undefined ? today : isoDateOnly(query.to, 'to');
    const from =
      query?.from === undefined
        ? utcDateOnly(new Date(context.clock().getTime() - DEFAULT_HISTORY_DAYS * 86_400_000))
        : isoDateOnly(query.from, 'from');
    if (from > to) {
      throw new OpenBrokerError('INVALID_INPUT', 'Transaction from date must be on or before the to date.', {
        brokerId: BROKER_ID,
      });
    }
    const limit = normalizeLimit(query?.limit, 200);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const transactions: Transaction[] = [];

    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
      const data = await session.get<HistoryResponse>('/v1/orders/history', {
        from,
        to,
        pageIndex,
        pageSize: HISTORY_PAGE_SIZE,
      });
      const executions = arrayAtKey(data, 'executions') as HistoryExecution[];
      for (const execution of executions) {
        if (execution === null || typeof execution !== 'object') continue;
        const ticker = optionalString(execution.ticker);
        const received = requireIsoTimestamp(BROKER_ID, execution.received, 'received');
        const status = historyStatus(execution.status);
        const type = historyType(execution.side);
        const executedQuantity = optionalDecimalValue(execution.executedQuantity);
        const orderedQuantity = optionalDecimalValue(execution.quantity);
        const quantity =
          executedQuantity !== null && toDecimal(executedQuantity) !== '0' ? executedQuantity : orderedQuantity;
        const price = optionalDecimalValue(execution.price);
        const gross = quantity === null || price === null ? null : multiplyDecimals(quantity, price);
        const amount = gross === null ? null : type === 'buy' ? `-${absDecimal(gross)}` : gross;
        const id =
          firstString(execution.id) ?? `${ticker ?? 'ORDER'}-${received}-${pageIndex}-${transactions.length}`;
        const stop = execution.stop;
        const stopNote =
          stop !== null && typeof stop === 'object' && !Array.isArray(stop)
            ? `stopType=${optionalString((stop as Record<string, unknown>).stopType) ?? 'unknown'}`
            : null;
        const message = optionalString(execution.message);
        const moduleNote = optionalString(execution.module);
        const orderType = optionalString(execution.type);
        const brokerStatus = optionalString(execution.status);
        const timeInForce = optionalString(execution.timeInForce);
        const fieldNotes = notes({
          module: moduleNote === null ? null : `Module: ${moduleNote}.`,
          orderType: orderType === null ? null : `Order type: ${orderType}.`,
          orderStatus: brokerStatus === null ? null : `Broker status: ${brokerStatus}.`,
          timeInForce: timeInForce === null ? null : `Time in force: ${timeInForce}.`,
          stop: stop === null ? null : stopNote,
          message: message === null ? null : `Broker message: ${message}`,
          quantity:
            executedQuantity === null || toDecimal(executedQuantity) === '0'
              ? 'executedQuantity was absent or zero; the ordered quantity is reported.'
              : `executedQuantity: ${executedQuantity}.`,
          price: price === null ? 'Clear (XP) did not report an order price.' : null,
          amount:
            amount === null
              ? 'Clear (XP) did not report enough data to derive a gross amount.'
              : 'Derived as executedQuantity multiplied by price; buy amounts are negative.',
          fee: 'Clear (XP) order history does not report fees.',
          costBasis: 'Clear (XP) order history does not report cost basis.',
          settlementDate: 'Clear (XP) order history does not report a settlement date.',
        }) as FieldNotes | undefined;
        transactions.push({
          id,
          accountId,
          brokerId: BROKER_ID,
          type,
          status,
          symbol: ticker,
          name: null,
          currency: 'BRL',
          quantity,
          price,
          costBasis: null,
          amount,
          fee: null,
          tradeDate: received,
          settlementDate: null,
          description: message,
          ...(fieldNotes === undefined ? {} : { fieldNotes }),
        });
      }
      const pageCount =
        typeof data?.pageCount === 'number' && Number.isFinite(data.pageCount) ? data.pageCount : 1;
      const currentPage =
        typeof data?.currentPage === 'number' && Number.isFinite(data.currentPage)
          ? data.currentPage
          : pageIndex;
      if (executions.length < HISTORY_PAGE_SIZE || currentPage + 1 >= pageCount) break;
      if (transactions.length >= limit) break;
    }

    return sortTransactionsNewestFirst(transactions).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Credentials are removed by OpenBroker storage; cached bearer tokens are dropped here.
    tokenCache.clear();
  }
}
