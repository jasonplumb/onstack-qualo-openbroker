import { absDecimal, addDecimals, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'OANDA';

type OandaCredentials = {
  apiToken: string;
  environment: string;
  accountId: string;
};

function normalizeCredentials(input: Credentials): OandaCredentials {
  const apiToken = typeof input.apiToken === 'string' ? input.apiToken.trim() : '';
  if (apiToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'OANDA credentials require apiToken.', {
      brokerId: BROKER_ID,
    });
  }
  const rawEnv = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'practice';
  const environment = rawEnv === 'live' || rawEnv === 'practice' ? rawEnv : '';
  if (environment === '') {
    throw new OpenBrokerError('INVALID_INPUT', 'OANDA environment must be live or practice.', {
      brokerId: BROKER_ID,
    });
  }
  const accountId = typeof input.accountId === 'string' ? input.accountId.trim() : '';
  return { apiToken, environment, accountId };
}

function baseUrl(credentials: OandaCredentials): string {
  return credentials.environment === 'live'
    ? 'https://api-fxtrade.oanda.com'
    : 'https://api-fxpractice.oanda.com';
}

function headers(credentials: OandaCredentials): Record<string, string> {
  return {
    authorization: `Bearer ${credentials.apiToken}`,
    'accept-datetime-format': 'RFC3339',
  };
}

async function oandaGet<T>(
  http: ConnectorContext['http'],
  credentials: OandaCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    { url: `${baseUrl(credentials)}${path}`, headers: headers(credentials), query },
    BROKER_ID,
    [credentials.apiToken],
  );
}

interface OandaAccountSummary {
  id?: string;
  alias?: string;
  currency?: string;
  balance?: string;
  NAV?: string;
  unrealizedPL?: string;
  marginUsed?: string;
  marginAvailable?: string;
  lastTransactionID?: string;
}

interface OandaAccountsResponse {
  accounts?: Array<{ id?: string }>;
}

async function fetchAccountIds(
  http: ConnectorContext['http'],
  credentials: OandaCredentials,
): Promise<string[]> {
  if (credentials.accountId.length > 0) return [credentials.accountId];
  const response = await oandaGet<OandaAccountsResponse>(http, credentials, '/v3/accounts');
  const ids = asArray(response.accounts)
    .map((row) => optionalString((row as { id?: unknown }).id))
    .filter((id): id is string => id !== null);
  if (ids.length === 0) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'OANDA returned no accounts.', {
      brokerId: BROKER_ID,
    });
  }
  return ids;
}

function resolveAccountId(credentials: OandaCredentials, accountId: string): string {
  if (credentials.accountId.length > 0 && credentials.accountId !== accountId) {
    throw new OpenBrokerError('INVALID_INPUT', 'OANDA accountId does not match the configured account.', {
      brokerId: BROKER_ID,
    });
  }
  return accountId;
}

async function fetchSummary(
  http: ConnectorContext['http'],
  credentials: OandaCredentials,
  accountId: string,
): Promise<OandaAccountSummary> {
  const response = await oandaGet<{ account?: OandaAccountSummary }>(
    http,
    credentials,
    `/v3/accounts/${encodeURIComponent(accountId)}/summary`,
  );
  if (typeof response.account !== 'object' || response.account === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'OANDA returned no account summary.', {
      brokerId: BROKER_ID,
    });
  }
  return response.account;
}

function transactionType(raw: string | null): TransactionType {
  const type = raw?.toUpperCase() ?? '';
  if (type.includes('ORDER_FILL')) return 'other';
  if (type === 'DEPOSIT') return 'deposit';
  if (type === 'WITHDRAWAL') return 'withdrawal';
  if (type.includes('TRANSFER')) return 'transfer';
  if (type.includes('DIVIDEND')) return 'dividend';
  if (type.includes('FINANCING') || type.includes('INTEREST')) return 'interest';
  if (type.includes('FEE') || type.includes('COMMISSION')) return 'fee';
  return 'other';
}

interface OandaPositionSide {
  units?: string;
  averagePrice?: string;
  unrealizedPL?: string;
  tradeID?: string;
}

interface OandaPositionRow {
  instrument?: string;
  long?: OandaPositionSide;
  short?: OandaPositionSide;
  unrealizedPL?: string;
}

/** OANDA v20 connector, read only. Uses a personal API token with read access. */
export class OandaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'OANDA',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developer.oanda.com/rest-live-v20/introduction/',
    icon: 'assets/icons/OANDA.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'OANDA uses an API token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const ids = await fetchAccountIds(request.http, credentials);
    await fetchSummary(request.http, credentials, ids[0] as string);
    const normalized: Credentials = {
      apiToken: credentials.apiToken,
      environment: credentials.environment,
    };
    if (credentials.accountId.length > 0) normalized.accountId = credentials.accountId;
    return { status: 'connected', credentials: normalized, accountCount: ids.length };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const ids = await fetchAccountIds(context.http, credentials);
    const accounts: Account[] = [];
    for (const id of ids) {
      const summary = await fetchSummary(context.http, credentials, id);
      accounts.push({
        id,
        brokerId: BROKER_ID,
        name: optionalString(summary.alias) ?? `OANDA account ${id}`,
        type: 'margin',
        currency: optionalString(summary.currency) ?? 'USD',
        isDemo: credentials.environment === 'practice',
        status: 'active',
      });
    }
    return accounts;
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const id = resolveAccountId(credentials, accountId);
    const summary = await fetchSummary(context.http, credentials, id);
    const balance = optionalDecimalValue(summary.balance) ?? '0';
    const nav = optionalDecimalValue(summary.NAV);
    return [
      {
        accountId: id,
        brokerId: BROKER_ID,
        currency: optionalString(summary.currency) ?? 'USD',
        cash: balance,
        buyingPower: optionalDecimalValue(summary.marginAvailable),
        marketValue: null,
        totalValue: nav,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Reported account balance.',
          buyingPower: summary.marginAvailable === undefined ? 'OANDA did not return marginAvailable.' : 'Reported marginAvailable.',
          marketValue: 'OANDA account summary does not return position market value separately; NAV includes cash, positions and unrealized P/L.',
          totalValue: nav === null ? 'OANDA did not return NAV.' : 'Reported NAV (net asset value).',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const id = resolveAccountId(credentials, accountId);
    const summary = await fetchSummary(context.http, credentials, id);
    const currency = optionalString(summary.currency) ?? 'USD';
    const response = await oandaGet<{ positions?: OandaPositionRow[] }>(
      context.http,
      credentials,
      `/v3/accounts/${encodeURIComponent(id)}/openPositions`,
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(response.positions) as OandaPositionRow[]) {
      const instrument = requireString(BROKER_ID, row.instrument, 'position.instrument');
      const longUnits = optionalDecimalValue(row.long?.units) ?? '0';
      const shortUnits = optionalDecimalValue(row.short?.units) ?? '0';
      const isShort = Number(absDecimal(longUnits)) === 0 && Number(absDecimal(shortUnits)) > 0;
      const side = isShort ? row.short : row.long;
      const units = side?.units;
      if (units === undefined || Number(absDecimal(units)) === 0) continue;
      const quantity = absDecimal(units);
      const averagePrice = optionalDecimalValue(side?.averagePrice);
      const unrealizedPnl =
        optionalDecimalValue(row.unrealizedPL) ?? optionalDecimalValue(side?.unrealizedPL);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      const marketValue =
        costBasis === null || unrealizedPnl === null || averagePrice === null
          ? null
          : isShort
            ? subtractDecimals(multiplyDecimals(averagePrice, quantity), unrealizedPnl)
            : addDecimals(multiplyDecimals(averagePrice, quantity), unrealizedPnl);
      positions.push({
        id: `${id}:${instrument}`,
        accountId: id,
        brokerId: BROKER_ID,
        symbol: instrument,
        name: instrument.replace(/_/g, ' '),
        assetClass: 'forex',
        currency,
        quantity,
        side: isShort ? 'short' : 'long',
        price: null,
        averagePrice,
        costBasis,
        marketValue: marketValue === null ? null : absDecimal(marketValue),
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          assetClass: 'OANDA instruments are CFDs; forex is used as the asset class.',
          price: 'OANDA openPositions does not return a current price; averagePrice and unrealizedPL are reported.',
          costBasis: costBasis === null ? 'OANDA openPositions did not return averagePrice.' : 'Derived as averagePrice × units.',
          marketValue: marketValue === null ? 'OANDA openPositions does not return market value.' : 'Derived as cost basis plus unrealized P/L.',
          unrealizedPnl: unrealizedPnl === null ? 'OANDA openPositions did not return unrealizedPL.' : 'Reported unrealized P/L.',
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
    const id = resolveAccountId(credentials, accountId);
    const limit = normalizeLimit(query?.limit, 100);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];
    const seenPages = new Set<string>();

    let pendingUrl: string | null = null;
    for (let page = 0; page < maxPages; page += 1) {
      let response: { pages?: unknown[]; transactions?: unknown[] };
      if (pendingUrl === null) {
        const requestQuery: Record<string, string | number | undefined> = { pageSize: 1000 };
        if (range.fromMs !== null) requestQuery.from = new Date(range.fromMs).toISOString();
        if (range.toMs !== null) requestQuery.to = new Date(range.toMs).toISOString();
        response = await oandaGet<{ pages?: unknown[]; transactions?: unknown[] }>(
          context.http,
          credentials,
          `/v3/accounts/${encodeURIComponent(id)}/transactions`,
          requestQuery,
        );
      } else {
        response = await requestJson<{ pages?: unknown[]; transactions?: unknown[] }>(
          context.http,
          { url: pendingUrl, headers: headers(credentials) },
          BROKER_ID,
          [credentials.apiToken],
        );
      }

      for (const raw of asArray(response.transactions)) {
        const row = raw as Record<string, unknown>;
        const txId = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'transaction.id');
        const rawType = optionalString(row.type);
        const units = optionalDecimalValue(row.units) ?? '0';
        const price = optionalDecimalValue(row.price);
        const instrument = optionalString(row.instrument);
        let type = transactionType(rawType);
        let side: 'buy' | 'sell' | null = null;
        if (
          rawType !== null &&
          (rawType.includes('ORDER_FILL') ||
            rawType.includes('ORDER') ||
            rawType.includes('TAKE_PROFIT') ||
            rawType.includes('STOP_LOSS'))
        ) {
          side = Number(units) < 0 ? 'sell' : 'buy';
          type = side;
        }
        const quantity = instrument === null || Number(units) === 0 ? null : absDecimal(units);
        const reportedAmount = optionalDecimalValue(row.amount);
        let amount: string | null = reportedAmount;
        if (amount === null && price !== null && quantity !== null && side !== null) {
          const gross = multiplyDecimals(price, quantity);
          amount = side === 'buy' ? subtractDecimals('0', gross) : gross;
        }
        if (amount === null && rawType !== null && rawType.includes('FINANCING')) {
          amount = optionalDecimalValue(row.financing);
        }
        const tradeDate = requireIsoTimestamp(BROKER_ID, row.time, 'transaction.time');
        output.push({
          id: `oanda-${txId}`,
          accountId: id,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol: instrument,
          name: instrument === null ? null : instrument.replace(/_/g, ' '),
          currency: optionalString(row.accountCurrency) ?? 'USD',
          quantity,
          price,
          costBasis: null,
          amount,
          fee:
            optionalDecimalValue(row.commission) ??
            (rawType?.toUpperCase() === 'DAILY_FINANCING' ? optionalDecimalValue(row.financing) : null),
          tradeDate,
          settlementDate: null,
          description: optionalString(row.reason) ?? rawType ?? `OANDA ${txId}`,
          fieldNotes: notes({
            currency: 'OANDA transaction rows do not always include a currency; the account currency is used.',
            costBasis: 'OANDA transaction history does not report cost basis.',
            amount: amount === null ? 'OANDA transaction row did not include amount.' : 'Reported or derived amount, signed by direction.',
            fee: 'Fee is commission or daily financing when reported.',
            settlementDate: 'OANDA transactions do not report a settlement date.',
            type:
              type === 'other' && rawType !== null
                ? `OANDA transaction type ${rawType} is not mapped to a specific type.`
                : undefined,
          }),
        });
      }

      const pages = asArray(response.pages)
        .map((value) => optionalString(value))
        .filter((value): value is string => value !== null && !seenPages.has(value));
      const next = pages[0];
      if (next === undefined) break;
      seenPages.add(next);
      pendingUrl = next;
    }

    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // OANDA personal access tokens are revoked by the user in the account portal.
  }
}
