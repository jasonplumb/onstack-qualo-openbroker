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
  /** Optional icon path (relative to repo assets), e.g. assets/icons/BROKER_ID.svg. */
  icon?: string;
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

export type OrderStatus =
  | 'open'
  | 'partially_filled'
  | 'filled'
  | 'cancelled'
  | 'expired'
  | 'rejected'
  | 'unknown';

export type OrderSide = 'buy' | 'sell';

export type OrderType =
  | 'market'
  | 'limit'
  | 'stop'
  | 'stop_limit'
  | 'trailing_stop'
  | 'other';

export type TimeInForce =
  | 'day'
  | 'gtc'
  | 'gtd'
  | 'opg'
  | 'cls'
  | 'ioc'
  | 'fok'
  | 'other';

export interface OrderLeg {
  symbol: string | null;
  name: string | null;
  assetClass: AssetClass;
  side: OrderSide;
  quantity: DecimalString | null;
  filledQuantity: DecimalString | null;
  averageFillPrice: DecimalString | null;
  status: OrderStatus;
}

export interface Order {
  id: string;
  accountId: string;
  brokerId: BrokerId;
  symbol: string | null;
  name: string | null;
  assetClass: AssetClass;
  side: OrderSide;
  type: OrderType;
  status: OrderStatus;
  timeInForce: TimeInForce;
  /** Currency of the prices and cash fields on this order. */
  currency: CurrencyCode | null;
  /** Absolute requested units. */
  quantity: DecimalString | null;
  /** Absolute filled units. */
  filledQuantity: DecimalString | null;
  limitPrice: DecimalString | null;
  stopPrice: DecimalString | null;
  /** Trigger or reference rate reported by the broker, when separate from limit/stop. */
  triggerPrice: DecimalString | null;
  averageFillPrice: DecimalString | null;
  fee: DecimalString | null;
  createdAt: ISODateTimeString;
  updatedAt: ISODateTimeString | null;
  submittedAt: ISODateTimeString | null;
  filledAt: ISODateTimeString | null;
  cancelledAt: ISODateTimeString | null;
  expiresAt: ISODateTimeString | null;
  description: string | null;
  legs: OrderLeg[];
  fieldNotes?: FieldNotes;
}

export interface OrderQuery {
  /** `all` includes open and closed orders. `executed` means filled orders. Defaults to `lll`. */
  status?: 'all' | 'open' | 'closed' | 'executed';
  /** Inclusive start date or ISO timestamp. Overrides `days` when set. */
  from?: string;
  /** Inclusive end date or ISO timestamp. Defaults to now. */
  to?: string;
  /** Recent days to read when `from` is not set. Defaults to 30 and is capped at 90. */
  days?: number;
  /** Maximum number of orders to return. Defaults to 100. */
  limit?: number;
  /** Maximum upstream pages to read per endpoint. Defaults to 5. */
  maxPages?: number;
}

/** One order request for connectors that support placing orders. */
export interface PlaceOrderRequest {
  /** Broker instrument ticker, for example AAPL_US_EQ for Trading 212. */
  ticker: string;
  /** Order direction. Connectors negate the quantity for sells when the broker uses a signed quantity. */
  side: OrderSide;
  /** Positive number of units as a decimal string. */
  quantity: DecimalString;
  /** Order type. Connectors that support only some types reject the others with NOT_SUPPORTED. */
  type: 'market' | 'limit';
  /** Price per unit for a limit order. Required when type is 'limit'. */
  limitPrice?: DecimalString;
  /** Optional validity. Connectors that support only some values reject the others with INVALID_INPUT. */
  timeInForce?: TimeInForce;
  /** Allow execution outside regular trading hours where the broker supports it. */
  extendedHours?: boolean;
}

export interface AccountHoldings {
  account: Account;
  balances: Balance[];
  positions: Position[];
  orders: Order[];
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
  | {type: 'credentials'; credentials: Credentials}
  | {type: 'oauth'; stage: 'begin'; redirectUri?: string}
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
  request<T = unknown>(r: HttpRequest): Promise<HttpResponse<T>>;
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
  userid?: string;
  credentials: Credentials;
}

/**
 * The one interface every broker connector implements.
 * Read methods return normalized data. Keys arrive only in memory through CustomerContext.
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
  /** Optional read extension for brokers that expose orders. Without `status`, lists all bounded orders. */
  getOrders?(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]>;
  /**
   * Optional write extensions. A connector implements these only when metadata.capabilities.write is
   * true. Place-order calls can be non-idempotent: do not retry a timed-out placeOrder without first
   * checking getOrders for a matching order.
   */
  getOrder?(context: ConnectorContext, accountId: string, orderId: string): Promise<Order>;
  placeOrder?(
    context: ConnectorContext,
    accountId: string,
    request: PlaceOrderRequest,
  ): Promise<Order>;
  cancelOrder?(context: ConnectorContext, accountId: string, orderId: string): Promise<void>;
  disconnect(context: ConnectorContext): Promise<void>;
}
