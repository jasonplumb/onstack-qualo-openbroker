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
  Position,
  Transaction,
  TransactionQuery,
  TransactionType,
} from '../../core/types.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'IG';

type IgCredentials = {
  apiKey: string;
  identifier: string;
  password: string;
  environment: string;
  cst: string;
  securityToken: string;
  accountId: string;
};

function normalizeCredentials(input: Credentials): IgCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'IG credentials require apiKey.', { brokerId: BROKER_ID });
  }
  const rawEnv = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  const environment = rawEnv === 'live' || rawEnv === 'demo' ? rawEnv : '';
  if (environment === '') {
    throw new OpenBrokerError('INVALID_INPUT', 'IG environment must be live or demo.', { brokerId: BROKER_ID });
  }
  return {
    apiKey,
    identifier: typeof input.identifier === 'string' ? input.identifier.trim() : '',
    password: typeof input.password === 'string' ? input.password : '',
    environment,
    cst: typeof input.cst === 'string' ? input.cst.trim() : '',
    securityToken: typeof input.securityToken === 'string' ? input.securityToken.trim() : '',
    accountId: typeof input.accountId === 'string' ? input.accountId.trim() : '',
  };
}

function baseUrl(credentials: IgCredentials): string {
  return credentials.environment === 'demo'
    ? 'https://demo-api.ig.com/gateway/deal'
    : 'https://api.ig.com/gateway/deal';
}

function sessionHeaders(credentials: IgCredentials, version = '2'): Record<string, string> {
  const headers: Record<string, string> = {
    'x-ig-api-key': credentials.apiKey,
    'content-type': 'application/json',
    accept: 'application/json',
    version,
  };
  if (credentials.cst.length > 0) headers.cst = credentials.cst;
  if (credentials.securityToken.length > 0) headers['x-security-token'] = credentials.securityToken;
  return headers;
}

interface IgSession {
  accountId?: string;
  clientId?: string;
  cst?: string;
  securityToken?: string;
}

async function login(
  http: ConnectorContext['http'],
  credentials: IgCredentials,
): Promise<{ accountId: string; cst: string; securityToken: string }> {
  if (credentials.identifier.length === 0 || credentials.password.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'IG login requires identifier and password.', {
      brokerId: BROKER_ID,
    });
  }
  const response = await http.request<IgSession>({
    url: `${baseUrl(credentials)}/session`,
    method: 'POST',
    headers: sessionHeaders({ ...credentials, cst: '', securityToken: '' }, '2'),
    body: { identifier: credentials.identifier, password: credentials.password },
  });
  if (response.status < 200 || response.status >= 300) {
    throw new OpenBrokerError(response.status === 401 ? 'AUTH_FAILED' : 'BROKER_ERROR', 'IG login failed.', {
      brokerId: BROKER_ID,
      details: { httpStatus: response.status },
    });
  }
  const cst = optionalString(response.headers.cst);
  const securityToken = optionalString(response.headers['x-security-token']);
  if (cst === null || securityToken === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'IG login did not return session tokens.', {
      brokerId: BROKER_ID,
    });
  }
  const accountId = optionalString(response.data.accountId) ?? credentials.accountId;
  if (accountId.length === 0) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'IG login did not return an accountId.', {
      brokerId: BROKER_ID,
    });
  }
  return { accountId, cst, securityToken };
}

async function igGet<T>(
  http: ConnectorContext['http'],
  credentials: IgCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  version = '2',
): Promise<T> {
  return requestJson<T>(
    http,
    { url: `${baseUrl(credentials)}${path}`, headers: sessionHeaders(credentials, version), query },
    BROKER_ID,
    [credentials.apiKey, credentials.cst, credentials.securityToken, credentials.password],
  );
}

interface IgAccountRow {
  accountId?: string;
  accountName?: string;
  preferred?: boolean;
  currency?: string;
  balance?: {
    balance?: number | string;
    available?: number | string;
    profitLoss?: number | string;
    deposit?: number | string;
  };
}

function mapTransactionType(raw: string | null): TransactionType {
  const type = raw?.toUpperCase() ?? '';
  if (type.includes('TRADE') || type.includes('POSITION')) return 'other';
  if (type === 'DEPOSIT' || type.includes('TRANSFER_FUNDS_IN')) return 'deposit';
  if (type === 'WITHDRAWAL' || type.includes('TRANSFER_FUNDS_OUT')) return 'withdrawal';
  if (type.includes('DIVIDEND')) return 'dividend';
  if (type.includes('COMMISSION') || type.includes('FEE') || type.includes('CHARGE')) return 'fee';
  if (type.includes('INTEREST')) return 'interest';
  if (type.includes('TRANSFER')) return 'transfer';
  return 'other';
}

/** IG Group REST API connector, read only. Uses the user's self-serve API key and login. */
export class IgConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'IG',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://labs.ig.com/rest-trading-api-guide.html',
    icon: 'assets/icons/IG.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'IG uses an API key and login credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const session = await login(request.http, credentials);
    const normalized: Credentials = {
      apiKey: credentials.apiKey,
      identifier: credentials.identifier,
      password: credentials.password,
      environment: credentials.environment,
      cst: session.cst,
      securityToken: session.securityToken,
      accountId: session.accountId,
    };
    return { status: 'connected', credentials: normalized, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await igGet<{ accounts?: IgAccountRow[] }>(context.http, credentials, '/accounts', undefined, '1');
    return (asArray(response.accounts) as IgAccountRow[]).map((row) => {
      const accountId = requireString(BROKER_ID, row.accountId, 'account.accountId');
      return {
        id: accountId,
        brokerId: BROKER_ID,
        name: optionalString(row.accountName) ?? `IG account ${accountId}`,
        type: 'margin' as const,
        currency: optionalString(row.currency) ?? 'GBP',
        isDemo: credentials.environment === 'demo',
        status: 'active' as const,
      };
    });
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await igGet<{ accounts?: IgAccountRow[] }>(context.http, credentials, '/accounts', undefined, '1');
    const account = (asArray(response.accounts) as IgAccountRow[]).find((row) => row.accountId === accountId);
    if (account === undefined) {
      throw new OpenBrokerError('NOT_FOUND', 'IG account was not found.', { brokerId: BROKER_ID });
    }
    const balance = optionalDecimalValue(account.balance?.balance) ?? '0';
    const profitLoss = optionalDecimalValue(account.balance?.profitLoss);
    const marketValue = profitLoss === null ? null : subtractDecimals('0', profitLoss);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(account.currency) ?? 'GBP',
        cash: balance,
        buyingPower: optionalDecimalValue(account.balance?.available),
        marketValue,
        totalValue: balance,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Reported account balance (cash plus open position value).',
          buyingPower: account.balance?.available === undefined ? 'IG did not return available funds.' : 'Reported available funds.',
          marketValue: marketValue === null ? 'IG did not return profitLoss.' : 'Derived as the negative of reported profitLoss.',
          totalValue: 'Reported account balance.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await igGet<{
      positions?: Array<{
        market?: { instrumentName?: string; epic?: string; currency?: string };
        position?: {
          size?: number | string;
          direction?: string;
          level?: number | string;
          currency?: string;
          upl?: number | string;
          contractSize?: number | string;
          createdAt?: string;
        };
      }>;
    }>(context.http, credentials, '/positions', undefined, '2');
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(response.positions) as Array<{
      market?: { instrumentName?: string; epic?: string; currency?: string };
      position?: {
        size?: number | string;
        direction?: string;
        level?: number | string;
        currency?: string;
        upl?: number | string;
        contractSize?: number | string;
        createdAt?: string;
      };
    }>) {
      const epic = requireString(BROKER_ID, row.market?.epic, 'position.market.epic');
      const rawSize = optionalDecimalValue(row.position?.size) ?? '0';
      if (Number(rawSize) === 0) continue;
      const short = optionalString(row.position?.direction)?.toUpperCase() === 'SELL' || Number(rawSize) < 0;
      const quantity = absDecimal(rawSize);
      const price = optionalDecimalValue(row.position?.level);
      const unrealizedPnl = optionalDecimalValue(row.position?.upl);
      positions.push({
        id: `${accountId}:${epic}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: epic,
        name: optionalString(row.market?.instrumentName),
        assetClass: 'other',
        currency: optionalString(row.position?.currency) ?? optionalString(row.market?.currency) ?? 'GBP',
        quantity,
        side: short ? 'short' : 'long',
        price,
        averagePrice: null,
        costBasis: null,
        marketValue: price === null ? null : multiplyDecimals(price, quantity),
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          assetClass: 'IG markets include CFDs, spread bets and shares; asset class is not reported.',
          averagePrice: 'IG positions endpoint does not return an average entry price.',
          costBasis: 'IG positions endpoint does not return cost basis.',
          marketValue: price === null ? 'IG did not return a position level.' : 'Derived as level × size; IG position market value in account currency may differ.',
          unrealizedPnl: unrealizedPnl === null ? 'IG did not return UPL.' : 'Reported UPL.',
        }),
      });
    }
    return positions;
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
    const now = context.clock();
    const fromIso = new Date(range.fromMs ?? now.getTime() - 30 * 86_400_000).toISOString();
    const toIso = new Date(range.toMs ?? now.getTime()).toISOString();
    const output: Transaction[] = [];
    let pageNumber = 1;
    for (let page = 0; page < maxPages; page += 1) {
      const response = await igGet<{
        transactions?: Array<Record<string, unknown>>;
        metadata?: { pageData?: { pageSize?: number; pageNumber?: number; totalPages?: number } };
      }>(
        context.http,
        credentials,
        '/history/transactions',
        { from: fromIso, to: toIso, pageSize: 100, pageNumber },
        '2',
      );
      const rows = asArray(response.transactions) as Array<Record<string, unknown>>;
      for (const row of rows) {
        const reference = optionalString(row.reference);
        const date = optionalString(row.dateUtc) ?? optionalString(row.date);
        const txId = reference ?? requireString(BROKER_ID, date, 'transaction.reference');
        const rawType = optionalString(row.transactionType);
        let type = mapTransactionType(rawType);
        const size = optionalDecimalValue(row.size);
        const openLevel = optionalDecimalValue(row.openLevel);
        const closeLevel = optionalDecimalValue(row.closeLevel);
        if (rawType?.toUpperCase().includes('TRADE') && size !== null) {
          type = Number(size) < 0 || rawType.toUpperCase().includes('SELL') ? 'sell' : 'buy';
        }
        const amount = optionalDecimalValue(row.amount);
        const sizeAbs = size === null ? null : absDecimal(size);
        const price = closeLevel ?? openLevel;
        output.push({
          id: `ig-${txId}-${date ?? ''}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: optionalString(row.status)?.toUpperCase() === 'PENDING' ? 'pending' : 'settled',
          symbol: optionalString(row.instrumentName),
          name: optionalString(row.instrumentName),
          currency: optionalString(row.currency) ?? 'GBP',
          quantity: sizeAbs,
          price,
          costBasis: null,
          amount,
          fee: null,
          tradeDate: requireIsoTimestamp(BROKER_ID, date, 'transaction.dateUtc'),
          settlementDate: null,
          description: optionalString(row.description) ?? rawType ?? `IG transaction ${txId}`,
          fieldNotes: notes({
            symbol: 'IG transaction payloads do not include a ticker; instrumentName is used for name.',
            costBasis: 'IG transaction history does not report cost basis.',
            amount: amount === null ? 'IG did not return a cash amount for this transaction.' : 'Reported cash amount.',
            fee: 'IG reports commissions inside amount where applicable.',
            settlementDate: 'IG transactions do not report a settlement date.',
            type:
              type === 'other' && rawType !== null
                ? `IG transaction type ${rawType} is not mapped to a specific type.`
                : undefined,
          }),
        });
      }
      const totalPages = response.metadata?.pageData?.totalPages ?? 1;
      if (pageNumber >= totalPages || rows.length === 0) break;
      pageNumber += 1;
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // IG sessions expire on the broker side; API keys are managed in My Account.
  }
}
