/** Core types shared by the host API, connectors and storage. */

export type DecimalString = string;
export type ISODateTimeString = string;
export type CurrencyCode = string;
export type BrokerId = string;
export type FieldNotes = Record<string, string>;
export type Credentials = Record<string, string>;

export type AuthType = 'credentials' | 'oauth' | 'none';

export interface ConnectorCapabilities {
  read: boolean;
  write: boolean;
}

export interface ConnectorMetadata {
  id: BrokerId;
  name: string;
  version: string;
  authType: AuthType;
  capabilities: ConnectorCapabilities;
  documentationUrl?: string;
}

export type AccountType =
  | 'individual'
  | 'isa'
  | 'retirement'
  | 'margin'
  | 'cash'
  | 'crypto'
  | 'demo'
  | 'other';

export type AccountStatus = 'active' | 'closed' | 'unknown';

export interface Account {
  id: string;
  brokerId: BrokerId;
  name: string;
  type: AccountType;
  currency: CurrencyCode;
  isDemo: boolean;
  status: AccountStatus;
}

export interface Balance {
  accountId: string;
  brokerId: BrokerId;
  currency: CurrencyCode;
  /** Total cash in the account, including cash reserved for orders when the broker reports it. */
  cash: DecimalString;
  buyingPower: DecimalString | null;
  /** Current value of open positions. */
  marketValue: DecimalString | null;
  /** Cash plus market value when the broker reports it. */
  totalValue: DecimalString | null;
  updatedAt: ISODateTimeString;
  /** Notes for null, derived or approximated fields. Null fields must have an entry when a note is needed. */
  fieldNotes?: FieldNotes;
}

export type AssetClass =
  | 'equity'
  | 'etf'
  | 'fund'
  | 'crypto'
  | 'option'
  | 'forex'
  | 'bond'
  | 'commodity'
  | 'other';

export interface Position {
  id: string;
  accountId: string;
  brokerId: BrokerId;
  symbol: string;
  name: string | null;
  assetClass: AssetClass;
  /** Currency for every money value on this position: price, averagePrice, costBasis, marketValue and unrealizedPnl. */
  currency: CurrencyCode;
  /** Absolute number of units. Use side for long or short direction. */
  quantity: DecimalString;
  side: 'long' | 'short';
  /** Current price per unit. */
  price: DecimalString | null;
  /** Average cost per unit. */
  averagePrice: DecimalString | null;
  /** Total cost of the position in currency. */
  costBasis: DecimalString | null;
  marketValue: DecimalString | null;
  unrealizedPnl: DecimalString | null;
  asOf: ISODateTimeString;
  fieldNotes?: FieldNotes;
}

export type TransactionType =
  | 'buy'
  | 'sell'
  | 'dividend'
  | 'deposit'
  | 'withdrawal'
  | 'fee'
  | 'interest'
  | 'transfer'
  | 'split'
  | 'other';

export type TransactionStatus = 'settled' | 'pending' | 'cancelled' | 'unknown';

export interface Transaction {
  id: string;
  accountId: string;
  brokerId: BrokerId;
  type: TransactionType;
  status: TransactionStatus;
  symbol: string | null;
  name: string | null;
  currency: CurrencyCode;
  quantity: DecimalString | null;
  price: DecimalString | null;
  /** Cost basis attributed to the transaction when the broker reports it or it can be derived directly. */
  costBasis: DecimalString | null;
  /** Signed cash amount: positive is money in, negative is money out. Not every broker reports a gross cash amount. */
  amount: DecimalString | null;
  fee: DecimalString | null;
  tradeDate: ISODateTimeString;
  settlementDate: ISODateTimeString | null;
  description: string | null;
  fieldNotes?: FieldNotes;
}

export interface TransactionQuery {
  /** Inclusive start date or ISO timestamp. */
  from?: string;
  /** Inclusive end date or ISO timestamp. */
  to?: string;
  /** Maximum number of transactions to return. */
  limit?: number;
  /** Maximum upstream pages to read per endpoint. */
  maxPages?: number;
}

export interface SyncAccountResult {
  account: Account;
  balances: Balance[];
  positions: Position[];
  transactions: Transaction[];
}

export interface SyncErrorInfo {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface BrokerSyncResult {
  brokerId: BrokerId;
  status: 'ok' | 'error';
  accounts: SyncAccountResult[];
  error?: SyncErrorInfo;
}

export interface SyncResult {
  userId: string;
  syncedAt: ISODateTimeString;
  brokers: BrokerSyncResult[];
}

export interface OAuthStart {
  authorizationUrl: string;
  state: string;
  redirectUri?: string;
  /** Opaque connector state. Return it unchanged in the OAuth callback. */
  transaction?: string;
}

export interface OAuthCallback {
  code: string;
  state?: string;
  redirectUri?: string;
  transaction?: string;
}

export interface ConnectionSummary {
  brokerId: BrokerId;
  userId: string;
  connectedAt: ISODateTimeString;
  updatedAt: ISODateTimeString;
}

export type AuthRequest =
  | { type: 'credentials'; credentials: Credentials }
  | { type: 'oauth'; stage: 'begin'; redirectUri?: string }
  | {
      type: 'oauth';
      stage: 'exchange';
      code: string;
      state?: string;
      redirectUri?: string;
      transaction?: string;
    };

export interface HttpRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | string[] | undefined>;
  body?: unknown;
  timeoutMs?: number;
}

export interface HttpResponse<T = unknown> {
  status: number;
  headers: Record<string, string>;
  data: T;
}

/** Injectable HTTP transport. Connectors never log request headers or bodies. */
export interface HttpClient {
  request<T = unknown>(request: HttpRequest): Promise<HttpResponse<T>>;
}

export interface ConnectorRuntime {
  http: HttpClient;
  clock: () => Date;
}

export interface ConnectRequest extends ConnectorRuntime {
  userId: string;
  auth: AuthRequest;
}

export type ConnectResponse =
  | {
      status: 'connected';
      credentials: Credentials;
      accountCount?: number;
    }
  | {
      status: 'oauth_required';
      authorizationUrl: string;
      state: string;
      redirectUri?: string;
      transaction?: string;
    };

export interface ConnectorContext extends ConnectorRuntime {
  userId: string;
  credentials: Credentials;
}

/**
 * The one interface every broker connector implements.
 * Read methods return normalized data. Keys arrive only in memory through ConnectorContext.
 */
export interface Connector {
  readonly metadata: ConnectorMetadata;
  connect(request: ConnectRequest): Promise<ConnectResponse>;
  listAccounts(context: ConnectorContext): Promise<Account[]>;
  getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]>;
  getPositions(context: ConnectorContext, accountId: string): Promise<Position[]>;
  getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]>;
  disconnect(context: ConnectorContext): Promise<void>;
}
