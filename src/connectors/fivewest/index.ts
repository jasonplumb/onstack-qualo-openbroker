import { absDecimal, addDecimals } from '../../core/decimal.js';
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
  TransactionType,
} from '../../core/types.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'FIVEWEST';
const AUTH_URL = 'https://api.fivewest.co.za/profile/api/v1/auth/token';
const WALLET_URL = 'https://api.fivewest.co.za/wallet';
const FIAT = new Set(['ZAR', 'USD', 'USDT', 'USDC']);

type FivewestCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): FivewestCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'FiveWest credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function fivewestToken(http: ConnectorContext['http'], credentials: FivewestCredentials): Promise<string> {
  const response = await requestJson<unknown>(
    http,
    {
      url: AUTH_URL,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ key: credentials.apiKey, secret: credentials.apiSecret }),
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret],
  );
  const token = (response as Record<string, unknown> | null)?.access_token;
  if (typeof token !== 'string' || token.length === 0) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'FiveWest did not return an access_token.', { brokerId: BROKER_ID });
  }
  return token;
}

async function fivewestGet<T>(
  http: ConnectorContext['http'],
  token: string,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    { url: `${WALLET_URL}${path}`, headers: { Authorization: `Bearer ${token}`, accept: 'application/json' }, query },
    BROKER_ID,
    [token],
  );
}

function rowsFrom(response: unknown, key: string): Array<Record<string, unknown>> {
  if (Array.isArray(response)) return response as Array<Record<string, unknown>>;
  const record = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
  return asArray(record[key] ?? record.data ?? record.items) as Array<Record<string, unknown>>;
}

/** FiveWest Wallet API connector, read only. Self-serve API key from the dashboard profile API tab. */
export class FivewestConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'FiveWest',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.fivewest.co.za/api-authentication/authentication',
    icon: 'assets/icons/FIVEWEST.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'FiveWest uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const token = await fivewestToken(request.http, credentials);
    await fivewestGet(request.http, token, '/api/v1/balance');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'fivewest-main', brokerId: BROKER_ID, name: 'FiveWest wallet', type: 'crypto', currency: 'ZAR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const token = await fivewestToken(context.http, credentials);
    const response = await fivewestGet<unknown>(context.http, token, '/api/v1/balance', { page: 0, page_size: 100 });
    const rows = rowsFrom(response, 'balances');
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.symbol, 'balance.symbol').toUpperCase();
      const free = optionalDecimalValue(raw.free) ?? '0';
      const locked = optionalDecimalValue(raw.locked) ?? '0';
      const total = addDecimals(free, locked);
      if (Number(total) === 0 && Number(free) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: total,
        buyingPower: free,
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as reported free + locked.',
          buyingPower: 'Reported free balance.',
          marketValue: 'FiveWest balances are asset quantities without a quote-currency value.',
          totalValue: 'Derived as reported free + locked in asset units.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances
      .filter((balance) => !FIAT.has(balance.currency))
      .map((balance) => ({
        id: `${accountId}:${balance.currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: balance.currency,
        name: balance.currency,
        assetClass: 'crypto' as const,
        currency: 'ZAR',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'FiveWest balances do not give a quote currency; ZAR is the default label.',
          price: 'FiveWest balance endpoint does not return a unit price.',
          averagePrice: 'FiveWest balance endpoint does not return an average cost.',
          marketValue: 'FiveWest balance endpoint does not return a market value.',
          unrealizedPnl: 'FiveWest balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const token = await fivewestToken(context.http, credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];
    const sources: Array<{ path: string; type: TransactionType }> = [
      { path: '/api/v1/deposits', type: 'deposit' },
      { path: '/api/v1/withdrawal_request', type: 'withdrawal' },
    ];
    for (const source of sources) {
      const response = await fivewestGet<unknown>(context.http, token, source.path, { page: 0, page_size: Math.min(limit, 100) });
      for (const raw of rowsFrom(response, source.type === 'deposit' ? 'deposits' : 'withdrawals')) {
        if (raw === null || typeof raw !== 'object') continue;
        const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
        const rawTime = raw.created_at ?? raw.updated_at ?? raw.createdAt;
        if (id === null || typeof rawTime !== 'string') continue;
        const createdAt = requireIsoTimestamp(BROKER_ID, rawTime, 'history.created_at');
        const amountRaw = optionalDecimalValue(raw.amount);
        const currency = optionalString(raw.currency)?.toUpperCase() ?? null;
        output.push({
          id: `fivewest-${source.type}-${id}`,
          accountId,
          brokerId: BROKER_ID,
          type: source.type,
          status: 'settled',
          symbol: currency,
          name: currency,
          currency: currency ?? 'ZAR',
          quantity: amountRaw === null ? null : absDecimal(amountRaw),
          price: null,
          costBasis: null,
          amount: amountRaw === null ? null : source.type === 'withdrawal' ? `-${absDecimal(amountRaw)}` : absDecimal(amountRaw),
          fee: optionalDecimalValue(raw.fee),
          tradeDate: createdAt,
          settlementDate: null,
          description: `FiveWest ${source.type}`,
          fieldNotes: notes({
            type: 'Read from the deposits and withdrawal requests endpoints.',
            amount: 'Deposits are positive and withdrawals are negative.',
            price: 'FiveWest wallet history does not report a price.',
            settlementDate: 'FiveWest wallet history does not report a settlement date.',
          }),
        });
      }
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // FiveWest API keys are revoked by the user in the dashboard API tab.
  }
}
