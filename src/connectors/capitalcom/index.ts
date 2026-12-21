import { absDecimal, multiplyDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'CAPITAL_COM';

type CapitalCredentials = {
  apiKey: string;
  identifier: string;
  password: string;
  environment: 'live' | 'demo';
  cst: string;
  securityToken: string;
};

function normalizeCredentials(input: Credentials): CapitalCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Capital.com credentials require apiKey.', { brokerId: BROKER_ID });
  }
  const rawEnv = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (rawEnv !== 'live' && rawEnv !== 'demo') {
    throw new OpenBrokerError('INVALID_INPUT', 'Capital.com environment must be live or demo.', { brokerId: BROKER_ID });
  }
  return {
    apiKey,
    identifier: typeof input.identifier === 'string' ? input.identifier.trim() : '',
    password: typeof input.password === 'string' ? input.password : '',
    environment: rawEnv,
    cst: typeof input.cst === 'string' ? input.cst.trim() : '',
    securityToken: typeof input.securityToken === 'string' ? input.securityToken.trim() : '',
  };
}

function baseUrl(credentials: CapitalCredentials): string {
  return credentials.environment === 'demo'
    ? 'https://demo-api-capital.backend-capital.com'
    : 'https://api-capital.backend-capital.com';
}

async function createSession(
  http: ConnectorContext['http'],
  credentials: CapitalCredentials,
): Promise<{ cst: string; securityToken: string }> {
  if (credentials.identifier.length === 0 || credentials.password.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Capital.com login requires identifier and password.', { brokerId: BROKER_ID });
  }
  const response = await http.request<Record<string, unknown>>({
    url: `${baseUrl(credentials)}/api/v1/session`,
    method: 'POST',
    headers: { 'X-CAP-API-KEY': credentials.apiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: { identifier: credentials.identifier, password: credentials.password, encryptedPassword: false },
  });
  if (response.status < 200 || response.status >= 300) {
    const code = response.status === 401 ? 'AUTH_FAILED' : response.status === 403 ? 'PERMISSION_DENIED' : 'BROKER_ERROR';
    throw new OpenBrokerError(code, 'Capital.com login failed.', { brokerId: BROKER_ID, details: { httpStatus: response.status } });
  }
  const cst = optionalString(response.headers.cst);
  const securityToken = optionalString(response.headers['x-security-token']);
  if (cst === null || securityToken === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Capital.com login did not return session tokens.', { brokerId: BROKER_ID });
  }
  return { cst, securityToken };
}

async function capitalGet<T>(
  http: ConnectorContext['http'],
  credentials: CapitalCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const session =
    credentials.cst.length > 0 && credentials.securityToken.length > 0
      ? { cst: credentials.cst, securityToken: credentials.securityToken }
      : await createSession(http, credentials);
  return requestJson<T>(
    http,
    {
      url: `${baseUrl(credentials)}${path}`,
      headers: {
        'X-CAP-API-KEY': credentials.apiKey,
        CST: session.cst,
        'X-SECURITY-TOKEN': session.securityToken,
        accept: 'application/json',
      },
      query,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.password, session.cst, session.securityToken],
  );
}

function mapAssetClass(raw: string | null): AssetClass {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('CURRENC')) return 'forex';
  if (text.includes('CRYPTO')) return 'crypto';
  if (text.includes('SHARE') || text.includes('STOCK')) return 'equity';
  if (text.includes('ETF')) return 'etf';
  if (text.includes('COMMODIT')) return 'commodity';
  if (text.includes('INDEX')) return 'other';
  return 'other';
}

function mapTransactionType(raw: string | null, note: string | null): TransactionType {
  const text = `${raw ?? ''} ${note ?? ''}`.toUpperCase();
  if (text.includes('DEPOSIT')) return 'deposit';
  if (text.includes('WITHDRAW')) return 'withdrawal';
  if (text.includes('DIVIDEND')) return 'dividend';
  if (text.includes('SWAP') || text.includes('COMMISSION') || text.includes('FEE')) return 'fee';
  if (text.includes('TRANSFER')) return 'transfer';
  if (text.includes('TRADE')) return 'other';
  return 'other';
}

/** Capital.com REST API connector, read only. Uses a self-serve API key and login credentials. */
export class CapitalComConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Capital.com',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://open-api.capital.com/',
    icon: 'assets/icons/CAPITAL_COM.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Capital.com uses an API key and login credentials.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const session = await createSession(request.http, credentials);
    return {
      status: 'connected',
      credentials: { ...request.auth.credentials, cst: session.cst, securityToken: session.securityToken },
      accountCount: 1,
    };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await capitalGet<{ accounts?: unknown }>(context.http, credentials, '/api/v1/accounts');
    const accounts: Account[] = [];
    for (const row of asArray(response.accounts) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.accountId === undefined ? undefined : String(row.accountId), 'account.accountId');
      accounts.push({
        id,
        brokerId: BROKER_ID,
        name: optionalString(row.accountName) ?? `Capital.com ${id}`,
        type: 'margin',
        currency: optionalString(row.currency)?.toUpperCase() ?? 'USD',
        isDemo: credentials.environment === 'demo',
        status: 'active',
      });
    }
    if (accounts.length > 0) return accounts;
    return [{ id: 'capital-main', brokerId: BROKER_ID, name: 'Capital.com account', type: 'margin', currency: 'USD', isDemo: credentials.environment === 'demo', status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await capitalGet<{ accounts?: unknown }>(context.http, credentials, '/api/v1/accounts');
    const output: Balance[] = [];
    for (const row of asArray(response.accounts) as Array<Record<string, unknown>>) {
      const id = String(row.accountId ?? accountId);
      const balance = (row.balance ?? {}) as Record<string, unknown>;
      output.push({
        accountId: id,
        brokerId: BROKER_ID,
        currency: optionalString(row.currency)?.toUpperCase() ?? 'USD',
        cash: optionalDecimalValue(balance.balance) ?? '0',
        buyingPower: optionalDecimalValue(balance.available),
        marketValue: null,
        totalValue: optionalDecimalValue(balance.balance),
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Reported balance.balance.',
          buyingPower: balance.available === undefined ? 'Capital.com did not return balance.available.' : 'Reported balance.available.',
          marketValue: 'Capital.com accounts endpoint does not split position market value from the account balance.',
          totalValue: 'Reported balance.balance.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await capitalGet<{ positions?: unknown }>(context.http, credentials, '/api/v1/positions');
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(response.positions) as Array<Record<string, unknown>>) {
      const position = (row.position ?? {}) as Record<string, unknown>;
      const market = (row.market ?? {}) as Record<string, unknown>;
      const epic = requireString(BROKER_ID, market.epic, 'position.market.epic');
      const rawSize = optionalDecimalValue(position.size) ?? '0';
      if (Number(rawSize) === 0) continue;
      const quantity = absDecimal(rawSize);
      const level = optionalDecimalValue(position.level);
      positions.push({
        id: `${accountId}:${epic}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: epic,
        name: optionalString(market.instrumentName) ?? optionalString(market.symbol),
        assetClass: mapAssetClass(optionalString(market.instrumentType)),
        currency: optionalString(position.currency)?.toUpperCase() ?? 'USD',
        quantity,
        side: (optionalString(position.direction) ?? '').toUpperCase() === 'SELL' ? 'short' : 'long',
        price: level,
        averagePrice: null,
        costBasis: null,
        marketValue: level === null ? null : multiplyDecimals(level, quantity),
        unrealizedPnl: optionalDecimalValue(position.upl),
        asOf: now,
        fieldNotes: notes({
          averagePrice: 'Capital.com positions endpoint does not return an average entry price.',
          costBasis: 'Capital.com positions endpoint does not return cost basis.',
          marketValue: level === null ? 'Capital.com did not return a position level.' : 'Derived as level × size.',
          unrealizedPnl: position.upl === undefined ? 'Capital.com did not return UPL.' : 'Reported UPL.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const now = context.clock().getTime();
    const response = await capitalGet<{ transactions?: unknown }>(
      context.http,
      credentials,
      '/api/v1/history/transactions',
      {
        from: new Date(range.fromMs ?? now - 30 * 86_400_000).toISOString(),
        to: new Date(range.toMs ?? now).toISOString(),
      },
    );
    const output: Transaction[] = [];
    for (const row of asArray(response.transactions) as Array<Record<string, unknown>>) {
      const reference = requireString(BROKER_ID, row.reference === undefined ? undefined : String(row.reference), 'transaction.reference');
      const rawType = optionalString(row.transactionType);
      const note = optionalString(row.note);
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.dateUtc ?? row.date, 'transaction.dateUtc');
      const size = optionalDecimalValue(row.size);
      const isTrade = (rawType ?? '').toUpperCase() === 'TRADE';
      output.push({
        id: `capital-${reference}-${tradeDate}`,
        accountId,
        brokerId: BROKER_ID,
        type: mapTransactionType(rawType, note),
        status: (optionalString(row.status) ?? '').toUpperCase() === 'PROCESSED' ? 'settled' : 'pending',
        symbol: optionalString(row.instrumentName),
        name: optionalString(row.instrumentName),
        currency: optionalString(row.currency)?.toUpperCase() ?? 'USD',
        quantity: isTrade && size !== null ? absDecimal(size) : null,
        price: null,
        costBasis: null,
        amount: optionalDecimalValue(row.profitAndLoss) ?? (isTrade ? null : size),
        fee: null,
        tradeDate,
        settlementDate: null,
        description: note ?? rawType ?? 'Capital.com transaction',
        fieldNotes: notes({
          type: 'Capital.com transactionType is mapped to deposit, withdrawal, dividend, fee, transfer or other; TRADE rows stay other because direction is not reported.',
          quantity: isTrade ? 'Reported size for TRADE rows.' : 'Size on non-trade rows is a cash amount, not a unit quantity.',
          price: 'Capital.com transaction history does not return a price per unit.',
          costBasis: 'Capital.com transaction history does not report cost basis.',
          amount: 'Reported profitAndLoss when present; otherwise reported size for non-trade rows.',
          fee: 'Capital.com transaction history does not report fees separately.',
          settlementDate: 'Capital.com transaction history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Capital.com sessions expire after 10 minutes of inactivity; API keys are managed in Settings > API integrations.
  }
}
