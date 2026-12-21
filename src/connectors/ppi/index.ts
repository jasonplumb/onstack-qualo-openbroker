import { absDecimal, addDecimals, multiplyDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'PPI';
const LIVE_URL = 'https://clientapi.portfoliopersonal.com';
const SANDBOX_URL = 'https://clientapi_sandbox.portfoliopersonal.com';

type PpiCredentials = {
  apiKey: string;
  apiSecret: string;
  authorizedClient: string;
  clientKey: string;
  environment: 'live' | 'sandbox';
  accessToken: string;
  refreshToken: string;
};

function normalizeCredentials(input: Credentials): PpiCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const authorizedClient = typeof input.authorizedClient === 'string' ? input.authorizedClient.trim() : '';
  const clientKey = typeof input.clientKey === 'string' ? input.clientKey.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || authorizedClient.length === 0 || clientKey.length === 0) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'PPI credentials require apiKey, apiSecret, authorizedClient and clientKey.',
      { brokerId: BROKER_ID },
    );
  }
  const rawEnv = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (rawEnv !== 'live' && rawEnv !== 'sandbox') {
    throw new OpenBrokerError('INVALID_INPUT', 'PPI environment must be live or sandbox.', {
      brokerId: BROKER_ID,
    });
  }
  return {
    apiKey,
    apiSecret,
    authorizedClient,
    clientKey,
    environment: rawEnv,
    accessToken: typeof input.accessToken === 'string' ? input.accessToken.trim() : '',
    refreshToken: typeof input.refreshToken === 'string' ? input.refreshToken.trim() : '',
  };
}

function baseUrl(credentials: PpiCredentials): string {
  return credentials.environment === 'sandbox' ? SANDBOX_URL : LIVE_URL;
}

interface PpiTokenResponse {
  accessToken?: string;
  refreshToken?: string;
  tokenType?: string;
  expires?: number;
}

async function login(
  http: ConnectorContext['http'],
  credentials: PpiCredentials,
): Promise<{ accessToken: string; refreshToken: string }> {
  const response = await requestJson<unknown>(
    http,
    {
      url: `${baseUrl(credentials)}/api/1.0/Account/LoginApi`,
      method: 'POST',
      headers: {
        AuthorizedClient: credentials.authorizedClient,
        ClientKey: credentials.clientKey,
        ApiKey: credentials.apiKey,
        ApiSecret: credentials.apiSecret,
        accept: 'application/json',
      },
      body: {},
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.clientKey],
  );
  const first = (asArray(response)[0] ?? {}) as PpiTokenResponse;
  const accessToken = optionalString(first.accessToken);
  if (accessToken === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'PPI did not return an access token.', {
      brokerId: BROKER_ID,
    });
  }
  return { accessToken, refreshToken: optionalString(first.refreshToken) ?? '' };
}

async function ppiGet<T>(
  http: ConnectorContext['http'],
  credentials: PpiCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const accessToken = credentials.accessToken.length > 0 ? credentials.accessToken : (await login(http, credentials)).accessToken;
  return requestJson<T>(
    http,
    {
      url: `${baseUrl(credentials)}/api/1.0${path}`,
      headers: {
        AuthorizedClient: credentials.authorizedClient,
        ClientKey: credentials.clientKey,
        Authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
      },
      query,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.clientKey, accessToken],
  );
}

interface PpiAccountRow {
  accountNumber?: string;
  name?: string;
}

interface PpiAvailability {
  name?: string;
  simbol?: string;
  symbol?: string;
  amount?: number | string;
  settlement?: string;
}

interface PpiGroupedAvailability {
  currency?: string;
  availability?: PpiAvailability[];
}

interface PpiInstrument {
  ticker?: string;
  price?: number | string;
  amount?: number | string;
  currency?: string;
  description?: string;
}

interface PpiGroupedInstruments {
  name?: string;
  instruments?: PpiInstrument[];
}

interface PpiBalancesAndPositions {
  groupedAvailability?: PpiGroupedAvailability[];
  groupedInstruments?: PpiGroupedInstruments[];
}

interface PpiMovement {
  agreementDate?: string;
  settlementDate?: string;
  currency?: string;
  amount?: number | string;
  price?: number | string;
  description?: string;
  ticker?: string;
  quantity?: number | string;
  balance?: number | string;
}

function movementType(row: PpiMovement): TransactionType {
  const description = (optionalString(row.description) ?? '').toLowerCase();
  const quantity = optionalDecimalValue(row.quantity);
  if (description.includes('compra') || description.includes('buy')) return 'buy';
  if (description.includes('venta') || description.includes('sell')) return 'sell';
  if (description.includes('dividendo') || description.includes('dividend')) return 'dividend';
  if (description.includes('deposito') || description.includes('depósito') || description.includes('deposit')) return 'deposit';
  if (description.includes('extraccion') || description.includes('extracción') || description.includes('withdraw')) return 'withdrawal';
  if (description.includes('comision') || description.includes('comisión') || description.includes('fee')) return 'fee';
  if (description.includes('interes') || description.includes('interés') || description.includes('interest')) return 'interest';
  if (quantity !== null && Number(quantity) !== 0) return Number(quantity) > 0 ? 'buy' : 'sell';
  return 'other';
}

/** PPI (Portfolio Personal Inversiones) connector, read only. Uses self-serve API credentials. */
export class PpiConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'PPI',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://itatppi.github.io/ppi-official-api-docs/api/documentacionRest/',
    icon: 'assets/icons/PPI.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'PPI uses API credentials.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const token = await login(request.http, credentials);
    const withToken = { ...credentials, ...token };
    const accounts = await ppiGet<PpiAccountRow[]>(request.http, withToken, '/Account/Accounts');
    const normalized: Credentials = {
      apiKey: credentials.apiKey,
      apiSecret: credentials.apiSecret,
      authorizedClient: credentials.authorizedClient,
      clientKey: credentials.clientKey,
      environment: credentials.environment,
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
    };
    return { status: 'connected', credentials: normalized, accountCount: asArray(accounts).length };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await ppiGet<PpiAccountRow[]>(context.http, credentials, '/Account/Accounts');
    return (asArray(rows) as PpiAccountRow[]).map((row) => {
      const id = requireString(BROKER_ID, row.accountNumber, 'account.accountNumber');
      return {
        id,
        brokerId: BROKER_ID,
        name: optionalString(row.name) ?? `PPI account ${id}`,
        type: 'individual' as const,
        currency: 'ARS',
        isDemo: credentials.environment === 'sandbox',
        status: 'active' as const,
      };
    });
  }

  private async fetchBalancesAndPositions(
    context: ConnectorContext,
    accountId: string,
  ): Promise<PpiBalancesAndPositions> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await ppiGet<PpiBalancesAndPositions>(
      context.http,
      credentials,
      '/Account/BalancesAndPositions',
      { accountNumber: accountId },
    );
    if (typeof data !== 'object' || data === null) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'PPI returned no balance data.', { brokerId: BROKER_ID });
    }
    return data;
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const data = await this.fetchBalancesAndPositions(context, accountId);
    const now = context.clock().toISOString();
    return (asArray(data.groupedAvailability) as PpiGroupedAvailability[]).map((group) => {
      const availability = asArray(group.availability) as PpiAvailability[];
      let cash = '0';
      for (const item of availability) {
        const amount = optionalDecimalValue(item.amount);
        if (amount !== null) cash = addDecimals(cash, amount);
      }
      return {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(group.currency) ?? optionalString(availability[0]?.simbol) ?? 'ARS',
        cash,
        buyingPower: null,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as the sum of reported availability amounts for this currency.',
          buyingPower: 'PPI BalancesAndPositions does not return a buying power field.',
          marketValue: 'PPI returns instrument prices and quantities but not a per-currency market value.',
          totalValue: 'PPI does not return a total portfolio value.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const data = await this.fetchBalancesAndPositions(context, accountId);
    const now = context.clock().toISOString();
    const balances = asArray(data.groupedAvailability) as PpiGroupedAvailability[];
    const defaultCurrency = optionalString(balances[0]?.currency) ?? 'ARS';
    const positions: Position[] = [];
    for (const group of asArray(data.groupedInstruments) as PpiGroupedInstruments[]) {
      for (const instrument of asArray(group.instruments) as PpiInstrument[]) {
        const ticker = requireString(BROKER_ID, instrument.ticker, 'position.ticker');
        const rawAmount = optionalDecimalValue(instrument.amount) ?? '0';
        if (Number(rawAmount) === 0) continue;
        const quantity = absDecimal(rawAmount);
        const price = optionalDecimalValue(instrument.price);
        positions.push({
          id: `${accountId}:${ticker}`,
          accountId,
          brokerId: BROKER_ID,
          symbol: ticker,
          name: optionalString(group.name) ? `${ticker} (${optionalString(group.name)})` : ticker,
          assetClass: 'equity',
          currency: optionalString(instrument.currency) ?? defaultCurrency,
          quantity,
          side: Number(rawAmount) < 0 ? 'short' : 'long',
          price,
          averagePrice: null,
          costBasis: null,
          marketValue: price === null ? null : multiplyDecimals(price, quantity),
          unrealizedPnl: null,
          asOf: now,
          fieldNotes: notes({
            assetClass: 'PPI groups instruments by type (for example ACCIONES, BONOS); equity is used as a default.',
            averagePrice: 'PPI BalancesAndPositions does not return an average cost.',
            costBasis: 'PPI BalancesAndPositions does not return cost basis.',
            marketValue: price === null ? 'PPI did not return a price.' : 'Derived as price × quantity.',
            unrealizedPnl: 'PPI BalancesAndPositions does not return unrealized profit and loss.',
          }),
        });
      }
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
    const output: Transaction[] = [];
    const movements = await ppiGet<PpiMovement[]>(
      context.http,
      credentials,
      '/Account/Movements',
      {
        accountNumber: accountId,
        dateFrom: range.fromMs === null ? undefined : new Date(range.fromMs).toISOString(),
        dateTo: range.toMs === null ? undefined : new Date(range.toMs).toISOString(),
      },
    );
    (asArray(movements) as PpiMovement[]).slice(0, limit).forEach((row, index) => {
      const agreementDate = requireIsoTimestamp(BROKER_ID, row.agreementDate, 'movement.agreementDate');
      const quantity = optionalDecimalValue(row.quantity);
      const amount = optionalDecimalValue(row.amount);
      const ticker = optionalString(row.ticker);
      output.push({
        id: `ppi-${accountId}-${agreementDate}-${index}`,
        accountId,
        brokerId: BROKER_ID,
        type: movementType(row),
        status: 'settled',
        symbol: ticker,
        name: optionalString(row.description),
        currency: optionalString(row.currency) ?? 'ARS',
        quantity: quantity === null ? null : absDecimal(quantity),
        price: optionalDecimalValue(row.price),
        costBasis: null,
        amount,
        fee: null,
        tradeDate: agreementDate,
        settlementDate: optionalIsoTimestampSafe(BROKER_ID, row.settlementDate),
        description: optionalString(row.description),
        fieldNotes: notes({
          costBasis: 'PPI account movements do not report cost basis.',
          amount: amount === null ? 'PPI movement did not include an amount.' : 'Reported movement amount.',
          fee: 'PPI movements do not report fees separately.',
          type: 'Movement type is derived from the description and quantity direction.',
        }),
      });
    });
    void maxPages;
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // PPI tokens expire; credentials are managed in the PPI portal.
  }
}

function optionalIsoTimestampSafe(brokerId: string, value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  try {
    return requireIsoTimestamp(brokerId, value, 'movement.settlementDate');
  } catch {
    return null;
  }
}
