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

const BROKER_ID = 'TASTYTRADE';
const BASE_URL = 'https://api.tastyworks.com';
const USER_AGENT = 'openbroker/1.0';

type TastytradeCredentials = { clientId: string; clientSecret: string; refreshToken: string };

function normalizeCredentials(input: Credentials): TastytradeCredentials {
  const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const clientSecret =
    typeof input.clientSecret === 'string' ? input.clientSecret.trim() : typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const refreshToken = typeof input.refreshToken === 'string' ? input.refreshToken.trim() : '';
  if (clientId.length === 0 || clientSecret.length === 0 || refreshToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'tastytrade credentials require clientId, clientSecret and refreshToken.', {
      brokerId: BROKER_ID,
    });
  }
  return { clientId, clientSecret, refreshToken };
}

async function tastytradeGet<T>(
  http: ConnectorContext['http'],
  credentials: TastytradeCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const tokenResponse = await requestJson<{ access_token?: string }>(
    http,
    {
      url: `${BASE_URL}/oauth/token`,
      method: 'POST',
      headers: { 'content-type': 'application/json', 'User-Agent': USER_AGENT },
      body: {
        grant_type: 'refresh_token',
        refresh_token: credentials.refreshToken,
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
      },
    },
    BROKER_ID,
    [credentials.clientId, credentials.clientSecret, credentials.refreshToken],
  );
  const token = optionalString(tokenResponse.access_token);
  if (token === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'tastytrade did not return an access token.', { brokerId: BROKER_ID });
  }
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT, accept: 'application/json' },
      query,
    },
    BROKER_ID,
    [credentials.clientId, credentials.clientSecret, credentials.refreshToken, token],
  );
}

function itemsOf<T>(response: unknown): T[] {
  if (typeof response !== 'object' || response === null) return [];
  const data = (response as Record<string, unknown>).data;
  if (typeof data !== 'object' || data === null) return [];
  return asArray((data as Record<string, unknown>).items) as T[];
}

function mapAssetClass(raw: string | null): AssetClass {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('EQUITY OPTION') || text === 'OPTION') return 'option';
  if (text.includes('EQUITY')) return 'equity';
  if (text.includes('FUTURE')) return 'commodity';
  if (text.includes('CRYPTO')) return 'crypto';
  if (text.includes('ETF')) return 'etf';
  if (text.includes('INDEX')) return 'other';
  return 'other';
}

function mapTransactionType(row: Record<string, unknown>): TransactionType {
  const action = (optionalString(row.action) ?? '').toUpperCase();
  if (action.includes('BUY')) return 'buy';
  if (action.includes('SELL')) return 'sell';
  const raw = `${optionalString(row['transaction-type']) ?? ''} ${optionalString(row['sub-type']) ?? ''}`.toUpperCase();
  if (raw.includes('DEPOSIT')) return 'deposit';
  if (raw.includes('WITHDRAW')) return 'withdrawal';
  if (raw.includes('DIVIDEND')) return 'dividend';
  if (raw.includes('INTEREST')) return 'interest';
  if (raw.includes('FEE') || raw.includes('COMMISSION')) return 'fee';
  if (raw.includes('TRANSFER')) return 'transfer';
  return 'other';
}

/** tastytrade read-only connector. Uses a personal OAuth application with the read scope. */
export class TastytradeConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'tastytrade',
    version: '1.0.0',
    authType: 'oauth',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developer.tastytrade.com/',
    icon: 'assets/icons/TASTYTRADE.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'tastytrade uses OAuth2 client credentials through clientId, clientSecret and refreshToken.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await tastytradeGet(request.http, credentials, '/customers/me/accounts');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tastytradeGet<unknown>(context.http, credentials, '/customers/me/accounts');
    const accounts: Account[] = [];
    for (const item of itemsOf<Record<string, unknown>>(response)) {
      const account = (item.account ?? item) as Record<string, unknown>;
      const id = optionalString(account['account-number']);
      if (id === null) continue;
      accounts.push({
        id,
        brokerId: BROKER_ID,
        name: `tastytrade ${id}`,
        type: 'margin',
        currency: 'USD',
        isDemo: false,
        status: 'active',
      });
    }
    if (accounts.length > 0) return accounts;
    return [{ id: 'tastytrade-main', brokerId: BROKER_ID, name: 'tastytrade account', type: 'margin', currency: 'USD', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tastytradeGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/balances`,
    );
    const data = (response.data ?? {}) as Record<string, unknown>;
    const cash = optionalDecimalValue(data['cash-balance']) ?? '0';
    const total = optionalDecimalValue(data['net-liquidating-value']);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(data.currency)?.toUpperCase() ?? 'USD',
        cash,
        buyingPower: optionalDecimalValue(data['buying-power']),
        marketValue: null,
        totalValue: total,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Reported cash-balance.',
          buyingPower: data['buying-power'] === undefined ? 'tastytrade did not return buying-power.' : 'Reported buying-power.',
          marketValue: 'tastytrade balances do not split position market value from cash.',
          totalValue: total === null ? 'tastytrade did not return net-liquidating-value.' : 'Reported net-liquidating-value.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tastytradeGet<unknown>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/positions`,
      { 'include-closed-positions': 'false' },
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of itemsOf<Record<string, unknown>>(response)) {
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const rawQty = optionalDecimalValue(row.quantity) ?? '0';
      if (Number(rawQty) === 0) continue;
      const quantity = absDecimal(rawQty);
      const multiplier = optionalDecimalValue(row.multiplier) ?? '1';
      const mark = optionalDecimalValue(row['mark-price']) ?? optionalDecimalValue(row['close-price']);
      const marketValue = mark === null ? optionalDecimalValue(row['market-value']) : multiplyDecimals(multiplyDecimals(mark, quantity), multiplier);
      positions.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: mapAssetClass(optionalString(row['instrument-type'])),
        currency: 'USD',
        quantity,
        side: rawQty.startsWith('-') ? 'short' : 'long',
        price: mark,
        averagePrice: optionalDecimalValue(row['average-open-price']),
        costBasis: null,
        marketValue,
        unrealizedPnl: optionalDecimalValue(row['unrealized-pnl']),
        asOf: now,
        fieldNotes: notes({
          currency: 'tastytrade position rows do not include a currency; USD is used.',
          costBasis: 'tastytrade position rows do not report total cost basis directly.',
          marketValue: mark === null ? 'tastytrade did not return mark-price or close-price.' : 'Derived as mark price × quantity × multiplier (multiplier defaults to 1).',
          unrealizedPnl: 'Reported unrealized-pnl when present.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await tastytradeGet<unknown>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/transactions`,
      {
        'per-page': Math.min(limit, 100),
        'page-offset': 0,
        'start-date': range.fromMs === null ? undefined : new Date(range.fromMs).toISOString(),
        'end-date': range.toMs === null ? undefined : new Date(range.toMs).toISOString(),
      },
    );
    const output: Transaction[] = [];
    for (const row of itemsOf<Record<string, unknown>>(response)) {
      const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'transaction.id');
      const quantityRaw = optionalDecimalValue(row.quantity);
      const action = (optionalString(row.action) ?? '').toUpperCase();
      const isSell = action.includes('SELL') || (quantityRaw ?? '0').startsWith('-');
      const tradeDate = requireIsoTimestamp(BROKER_ID, row['transaction-date'], 'transaction.transaction-date');
      const symbol = optionalString(row.symbol) ?? optionalString(row['underlying-symbol']);
      output.push({
        id: `tastytrade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: mapTransactionType(row),
        status: 'settled',
        symbol,
        name: symbol,
        currency: 'USD',
        quantity: quantityRaw === null ? null : absDecimal(quantityRaw),
        price: optionalDecimalValue(row.price),
        costBasis: null,
        amount: optionalDecimalValue(row['net-value']) ?? (isSell ? subtractDecimals('0', optionalDecimalValue(row.value) ?? '0') : optionalDecimalValue(row.value)),
        fee: optionalDecimalValue(row['total-fees']) ?? optionalDecimalValue(row['clearing-fees']),
        tradeDate,
        settlementDate: null,
        description: optionalString(row.description) ?? optionalString(row['transaction-type']) ?? 'tastytrade transaction',
        fieldNotes: notes({
          currency: 'tastytrade transaction rows do not include a currency; USD is used.',
          type: 'tastytrade action, transaction-type and sub-type are mapped to buy, sell, deposit, withdrawal, dividend, interest, fee, transfer or other.',
          costBasis: 'tastytrade transactions do not report cost basis.',
          amount: 'Reported net-value when present; otherwise reported value signed by action.',
          fee: 'Reported total-fees or clearing-fees when present.',
          settlementDate: 'tastytrade transactions do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // The personal OAuth grant is revoked by the user on my.tastytrade.com.
  }
}
