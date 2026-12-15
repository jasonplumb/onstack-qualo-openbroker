import {
  absDecimal,
  addDecimals,
  multiplyDecimals,
  subtractDecimals,
  toDecimal,
} from '../../core/decimal.js';
import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  AccountStatus,
  AssetClass,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Credentials,
  HttpClient,
  Position,
  Transaction,
  TransactionQuery,
  TransactionType,
} from '../../core/types.js';
import {
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'ALPACA';
const LIVE_BASE_URL = 'https://api.alpaca.markets';
const PAPER_BASE_URL = 'https://paper-api.alpaca.markets';
const PAGE_SIZE = 100;
const ASSUMED_CURRENCY = 'USD';

type AlpacaEnvironment = 'live' | 'paper';

type AlpacaCredentials = Credentials & {
  apiKey: string;
  apiSecret: string;
  environment: AlpacaEnvironment;
};

interface AlpacaAccount {
  id?: string;
  account_number?: string | null;
  status?: string;
  currency?: string;
  cash?: string;
  buying_power?: string;
  equity?: string;
  portfolio_value?: string;
  long_market_value?: string;
  short_market_value?: string;
  position_market_value?: string;
  multiplier?: string;
}

interface AlpacaPosition {
  asset_id?: string;
  symbol?: string;
  asset_class?: string;
  avg_entry_price?: string;
  qty?: string;
  side?: string;
  market_value?: string;
  cost_basis?: string;
  unrealized_pl?: string;
  current_price?: string;
  exchange?: string;
}

interface AlpacaActivity {
  activity_type?: string;
  activity_sub_type?: string;
  id?: string;
  transaction_time?: string;
  date?: string;
  type?: string;
  side?: string;
  symbol?: string;
  qty?: string;
  price?: string;
  cum_qty?: string;
  leaves_qty?: string;
  order_id?: string;
  order_status?: string;
  net_amount?: string;
  per_share_amount?: string;
  description?: string;
  currency?: string;
  status?: string;
}

function normalizeCredentials(input: Credentials): AlpacaCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Alpaca credentials require apiKey and apiSecret.',
      { brokerId: BROKER_ID },
    );
  }
  const environmentRaw =
    typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (environmentRaw !== 'live' && environmentRaw !== 'paper') {
    throw new OpenBrokerError('INVALID_INPUT', 'Alpaca environment must be live or paper.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, environment: environmentRaw };
}

function baseUrl(credentials: AlpacaCredentials): string {
  return credentials.environment === 'paper' ? PAPER_BASE_URL : LIVE_BASE_URL;
}

function authHeaders(credentials: AlpacaCredentials): Record<string, string> {
  return {
    'APCA-API-KEY-ID': credentials.apiKey,
    'APCA-API-SECRET-KEY': credentials.apiSecret,
  };
}

function sensitiveValues(credentials: AlpacaCredentials): string[] {
  return [credentials.apiKey, credentials.apiSecret];
}

function invalidDecimal(field: string): OpenBrokerError {
  return new OpenBrokerError(
    'INVALID_BROKER_RESPONSE',
    `Alpaca returned an invalid decimal for ${field}.`,
    { brokerId: BROKER_ID },
  );
}

function optionalBrokerDecimal(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw invalidDecimal(field);
    return toDecimal(value);
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (text.length === 0) return null;
    try {
      return toDecimal(text);
    } catch {
      throw invalidDecimal(field);
    }
  }
  throw invalidDecimal(field);
}

function requireBrokerDecimal(value: unknown, field: string): string {
  const parsed = optionalBrokerDecimal(value, field);
  if (parsed === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', `Alpaca response is missing ${field}.`, {
      brokerId: BROKER_ID,
    });
  }
  return parsed;
}

function normalizeTimestamp(value: unknown, field: string): { iso: string; dateOnly: boolean } {
  const raw = requireString(BROKER_ID, value, field);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const iso = `${raw}T00:00:00.000Z`;
    if (!Number.isFinite(Date.parse(iso))) {
      throw new OpenBrokerError(
        'INVALID_BROKER_RESPONSE',
        `Alpaca returned an invalid timestamp for ${field}.`,
        { brokerId: BROKER_ID },
      );
    }
    return { iso, dateOnly: true };
  }
  if (!Number.isFinite(Date.parse(raw))) {
    throw new OpenBrokerError(
      'INVALID_BROKER_RESPONSE',
      `Alpaca returned an invalid timestamp for ${field}.`,
      { brokerId: BROKER_ID },
    );
  }
  return { iso: raw, dateOnly: false };
}

function accountStatus(status: string | null): AccountStatus {
  if (status === null) return 'unknown';
  switch (status.toUpperCase()) {
    case 'ACTIVE':
    case 'PAPER_ONLY':
    case 'LIMITED':
    case 'APPROVED':
      return 'active';
    case 'ACCOUNT_CLOSED':
    case 'ACCOUNT_CLOSED_PENDING':
    case 'REJECTED':
      return 'closed';
    default:
      return 'unknown';
  }
}

function assetClassFromAlpaca(assetClass: string | null): AssetClass {
  switch (assetClass) {
    case 'us_equity':
      return 'equity';
    case 'us_option':
      return 'option';
    case 'crypto':
      return 'crypto';
    default:
      return 'other';
  }
}

function transactionTypeForActivity(activityType: string): TransactionType {
  switch (activityType) {
    case 'DIV':
    case 'DIVCGL':
    case 'DIVCGS':
    case 'DIVROC':
    case 'DIVTXEX':
    case 'CGD':
      return 'dividend';
    case 'CSD':
      return 'deposit';
    case 'CSW':
      return 'withdrawal';
    case 'INT':
      return 'interest';
    case 'FEE':
    case 'CFEE':
    case 'PTC':
    case 'DIVFEE':
    case 'DIVFT':
    case 'DIVNRA':
    case 'DIVTW':
    case 'DIVWH':
    case 'INTNRA':
    case 'INTTW':
    case 'WH':
      return 'fee';
    case 'ACATC':
    case 'ACATS':
    case 'JNL':
    case 'JNLC':
    case 'JNLS':
    case 'FOPT':
    case 'SSO':
      return 'transfer';
    case 'SPLIT':
    case 'SSP':
      return 'split';
    default:
      return 'other';
  }
}

function transactionStatus(status: string | null): Transaction['status'] {
  switch (status) {
    case 'executed':
    case 'correct':
      return 'settled';
    case 'canceled':
    case 'cancelled':
      return 'cancelled';
    default:
      return 'unknown';
  }
}

async function fetchAccount(
  http: HttpClient,
  credentials: AlpacaCredentials,
): Promise<AlpacaAccount> {
  const account = await requestJson<AlpacaAccount>(
    http,
    { url: `${baseUrl(credentials)}/v2/account`, headers: authHeaders(credentials) },
    BROKER_ID,
    sensitiveValues(credentials),
  );
  if (typeof account !== 'object' || account === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Alpaca returned no account data.', {
      brokerId: BROKER_ID,
    });
  }
  requireString(BROKER_ID, account.id, 'account.id');
  requireString(BROKER_ID, account.currency, 'account.currency');
  return account;
}

async function fetchActivities(
  http: HttpClient,
  credentials: AlpacaCredentials,
  maxPages: number,
): Promise<AlpacaActivity[]> {
  const output: AlpacaActivity[] = [];
  let pageToken: string | undefined;
  const seenTokens = new Set<string>();

  for (let page = 0; page < maxPages; page += 1) {
    const response = await requestJson<unknown>(
      http,
      {
        url: `${baseUrl(credentials)}/v2/account/activities`,
        query: { page_size: PAGE_SIZE, direction: 'desc', page_token: pageToken },
        headers: authHeaders(credentials),
      },
      BROKER_ID,
      sensitiveValues(credentials),
    );
    if (!Array.isArray(response)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Alpaca returned no activities list.', {
        brokerId: BROKER_ID,
      });
    }
    const batch = response as AlpacaActivity[];
    output.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    const last = batch[batch.length - 1];
    const lastId = last === undefined ? null : optionalString(last.id);
    if (lastId === null || seenTokens.has(lastId)) break;
    seenTokens.add(lastId);
    pageToken = lastId;
  }
  return output;
}

function mapActivity(raw: AlpacaActivity, accountId: string): Transaction {
  const activityType = requireString(BROKER_ID, raw.activity_type, 'activity.activity_type');
  const activityId = requireString(BROKER_ID, raw.id, 'activity.id');
  const id = `alpaca-activity-${activityId}`;

  if (activityType === 'FILL') {
    const symbol = requireString(BROKER_ID, raw.symbol, 'activity.symbol');
    const sideRaw = requireString(BROKER_ID, raw.side, 'activity.side');
    let type: 'buy' | 'sell';
    if (sideRaw === 'buy') {
      type = 'buy';
    } else if (sideRaw === 'sell' || sideRaw === 'sell_short') {
      type = 'sell';
    } else {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Alpaca fill activity has an invalid side.', {
        brokerId: BROKER_ID,
      });
    }
    const { iso: tradeDate } = normalizeTimestamp(raw.transaction_time, 'activity.transaction_time');
    const quantity = absDecimal(requireBrokerDecimal(raw.qty, 'activity.qty'));
    const price = optionalBrokerDecimal(raw.price, 'activity.price');
    let amount: string | null = null;
    if (price !== null) {
      const gross = multiplyDecimals(price, quantity);
      amount = type === 'buy' ? subtractDecimals('0', gross) : gross;
    }
    const fillType = optionalString(raw.type) ?? 'fill';

    return {
      id,
      accountId,
      brokerId: BROKER_ID,
      type,
      status: 'settled',
      symbol,
      name: null,
      currency: ASSUMED_CURRENCY,
      quantity,
      price,
      costBasis: null,
      amount,
      fee: null,
      tradeDate,
      settlementDate: null,
      description: `Alpaca ${fillType}: ${sideRaw} ${quantity} ${symbol}`,
      fieldNotes: notes({
        name: 'Alpaca account activities do not return instrument names.',
        currency: 'Alpaca FILL activities do not include a currency; USD is used for the account.',
        price:
          price === null ? 'Alpaca FILL activity did not return price.' : 'Reported fill price per share.',
        costBasis: 'Alpaca FILL activities do not report a cost basis.',
        amount:
          amount === null
            ? 'Alpaca FILL activity did not return price, so amount cannot be derived.'
            : 'Derived as price × quantity, signed by fill side.',
        fee: 'Alpaca FILL activities do not report a separate fee; fees appear as separate FEE or CFEE activities.',
        settlementDate: 'Alpaca FILL activities do not report a settlement date.',
        description:
          sideRaw === 'sell_short' ? 'Alpaca side sell_short is mapped to a sell transaction.' : undefined,
      }),
    };
  }

  const { iso: tradeDate, dateOnly } = normalizeTimestamp(raw.date, 'activity.date');
  const type = transactionTypeForActivity(activityType);
  const symbol = optionalString(raw.symbol);
  const providedCurrency = optionalString(raw.currency);
  const currency = providedCurrency ?? ASSUMED_CURRENCY;
  const quantity = optionalBrokerDecimal(raw.qty, 'activity.qty');
  const price = optionalBrokerDecimal(raw.per_share_amount, 'activity.per_share_amount');
  const amount = optionalBrokerDecimal(raw.net_amount, 'activity.net_amount');
  const rawDescription = optionalString(raw.description);
  const subType = optionalString(raw.activity_sub_type);
  const description =
    rawDescription ??
    `Alpaca ${activityType}${subType === null ? '' : ` (${subType})`}`;

  return {
    id,
    accountId,
    brokerId: BROKER_ID,
    type,
    status: transactionStatus(optionalString(raw.status)),
    symbol,
    name: null,
    currency,
    quantity,
    price,
    costBasis: null,
    amount,
    fee: null,
    tradeDate,
    settlementDate: null,
    description,
    fieldNotes: notes({
      name: 'Alpaca account activities do not return instrument names.',
      symbol: symbol === null ? 'Alpaca activity does not include a symbol.' : undefined,
      quantity: quantity === null ? 'Alpaca activity does not include qty.' : 'Reported qty.',
      price:
        price === null
          ? 'Alpaca activity does not include per_share_amount.'
          : 'Reported per_share_amount per share.',
      costBasis: 'Alpaca account activities do not report a cost basis.',
      amount:
        amount === null
          ? 'Alpaca activity did not return net_amount.'
          : 'Reported net_amount, signed by Alpaca (positive is money in and negative is money out).',
      fee: 'Alpaca account activities do not report a separate fee; fee and withholding activities use net_amount.',
      settlementDate: 'Alpaca account activities do not report a separate settlement date.',
      tradeDate: dateOnly ? 'Alpaca reports a date only; tradeDate is set to midnight UTC.' : undefined,
      currency:
        providedCurrency === null
          ? 'Alpaca did not return a currency; USD is used for the account.'
          : undefined,
      type:
        type === 'other'
          ? `Alpaca activity_type ${activityType} is not mapped to a more specific transaction type.`
          : undefined,
    }),
  };
}

/**
 * Alpaca Trading API connector, read only.
 * Supports live and paper accounts with the user's own dashboard API key pair.
 * It only calls GET endpoints.
 */
export class AlpacaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Alpaca',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.alpaca.markets/reference',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Alpaca uses an API key and secret.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await fetchAccount(request.http, credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const account = await fetchAccount(context.http, credentials);
    const id = requireString(BROKER_ID, account.id, 'account.id');
    const currency = requireString(BROKER_ID, account.currency, 'account.currency');
    return [
      {
        id,
        brokerId: BROKER_ID,
        name: credentials.environment === 'paper' ? 'Alpaca paper account' : 'Alpaca account',
        type: 'individual',
        currency,
        isDemo: credentials.environment === 'paper',
        status: accountStatus(optionalString(account.status)),
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const account = await fetchAccount(context.http, credentials);
    const currency = requireString(BROKER_ID, account.currency, 'account.currency');
    const cash = requireBrokerDecimal(account.cash, 'account.cash');
    const buyingPower = optionalBrokerDecimal(account.buying_power, 'account.buying_power');
    const longMarketValue = optionalBrokerDecimal(
      account.long_market_value,
      'account.long_market_value',
    );
    const shortMarketValue = optionalBrokerDecimal(
      account.short_market_value,
      'account.short_market_value',
    );
    const positionMarketValue = optionalBrokerDecimal(
      account.position_market_value,
      'account.position_market_value',
    );

    let marketValue: string | null;
    let marketValueNote: string;
    if (longMarketValue !== null && shortMarketValue !== null) {
      marketValue = addDecimals(longMarketValue, shortMarketValue);
      marketValueNote =
        'Derived as long_market_value + short_market_value (short market value is negative).';
    } else if (positionMarketValue !== null) {
      marketValue = positionMarketValue;
      marketValueNote = 'Reported position_market_value.';
    } else {
      marketValue = null;
      marketValueNote = 'Alpaca did not return long_market_value and short_market_value.';
    }

    const equity = optionalBrokerDecimal(account.equity, 'account.equity');
    const portfolioValue = optionalBrokerDecimal(account.portfolio_value, 'account.portfolio_value');
    let totalValue: string | null;
    let totalValueNote: string;
    if (equity !== null) {
      totalValue = equity;
      totalValueNote = 'Reported equity, equal to cash + long_market_value + short_market_value.';
    } else if (portfolioValue !== null) {
      totalValue = portfolioValue;
      totalValueNote =
        'Reported portfolio_value (Alpaca marks this field as deprecated and equal to equity).';
    } else {
      totalValue = null;
      totalValueNote = 'Alpaca did not return equity or portfolio_value.';
    }

    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower,
        marketValue,
        totalValue,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          buyingPower: buyingPower === null ? 'Alpaca did not return buying_power.' : undefined,
          marketValue: marketValueNote,
          totalValue: totalValueNote,
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await requestJson<unknown>(
      context.http,
      { url: `${baseUrl(credentials)}/v2/positions`, headers: authHeaders(credentials) },
      BROKER_ID,
      sensitiveValues(credentials),
    );
    if (!Array.isArray(response)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Alpaca returned no positions list.', {
        brokerId: BROKER_ID,
      });
    }
    const now = context.clock().toISOString();

    return (response as AlpacaPosition[]).map((raw) => {
      if (typeof raw !== 'object' || raw === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Alpaca returned an invalid position.', {
          brokerId: BROKER_ID,
        });
      }
      const symbol = requireString(BROKER_ID, raw.symbol, 'position.symbol');
      const sideRaw = requireString(BROKER_ID, raw.side, 'position.side');
      if (sideRaw !== 'long' && sideRaw !== 'short') {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Alpaca position has an invalid side.', {
          brokerId: BROKER_ID,
        });
      }
      const quantity = absDecimal(requireBrokerDecimal(raw.qty, 'position.qty'));
      const rawAssetClass = optionalString(raw.asset_class);
      const assetClass = assetClassFromAlpaca(rawAssetClass);
      const price = optionalBrokerDecimal(raw.current_price, 'position.current_price');
      const averagePrice = optionalBrokerDecimal(raw.avg_entry_price, 'position.avg_entry_price');
      const costBasis = optionalBrokerDecimal(raw.cost_basis, 'position.cost_basis');
      const marketValue = optionalBrokerDecimal(raw.market_value, 'position.market_value');
      const unrealizedPnl = optionalBrokerDecimal(raw.unrealized_pl, 'position.unrealized_pl');

      return {
        id: symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: null,
        assetClass,
        currency: ASSUMED_CURRENCY,
        quantity,
        side: sideRaw,
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          name: 'Alpaca positions do not include an instrument name.',
          assetClass:
            rawAssetClass === 'us_equity'
              ? 'Alpaca reports us_equity; ETF and stock are not distinguished in the positions endpoint.'
              : rawAssetClass === null
                ? 'Alpaca position did not include asset_class.'
                : assetClass === 'other'
                  ? `Alpaca asset_class ${rawAssetClass} is not mapped to a normalized asset class.`
                  : undefined,
          currency: 'Alpaca positions do not include a currency; USD is used for the account.',
          price:
            price === null ? 'Alpaca did not return current_price.' : 'Reported current_price per share.',
          averagePrice:
            averagePrice === null
              ? 'Alpaca did not return avg_entry_price.'
              : 'Reported avg_entry_price per share.',
          costBasis:
            costBasis === null ? 'Alpaca did not return cost_basis.' : 'Reported cost_basis in USD.',
          marketValue:
            marketValue === null
              ? 'Alpaca did not return market_value.'
              : 'Reported market_value in USD.',
          unrealizedPnl:
            unrealizedPnl === null
              ? 'Alpaca did not return unrealized_pl.'
              : 'Reported unrealized_pl in USD.',
          asOf: 'Read time; Alpaca positions do not include a timestamp.',
        }),
      };
    });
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
    const activities = await fetchActivities(context.http, credentials, maxPages);
    const transactions = activities.map((activity) => {
      if (typeof activity !== 'object' || activity === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Alpaca returned an invalid activity.', {
          brokerId: BROKER_ID,
        });
      }
      return mapActivity(activity, accountId);
    });

    return sortTransactionsNewestFirst(
      transactions.filter((transaction) => inRange(transaction.tradeDate, range)),
    ).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Alpaca API keys are generated and revoked by the user in the Alpaca dashboard.
  }
}
