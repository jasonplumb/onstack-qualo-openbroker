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
  HttpClient,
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
  optionalIsoTimestamp,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'PPI';
const BASE_URL = 'https://clientapi.portfoliopersonal.com';
const API_VERSION = '1.0';

type PpiCredentials = Credentials & {
  apiKey: string;
  apiSecret: string;
  authorizedClient: string;
  clientKey: string;
  accessToken: string;
  refreshToken: string;
};

function normalizeCredentials(input: Credentials): PpiCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const authorizedClient =
    typeof input.authorizedClient === 'string' ? input.authorizedClient.trim() : '';
  const clientKey = typeof input.clientKey === 'string' ? input.clientKey.trim() : '';
  if (!apiKey || !apiSecret || !authorizedClient || !clientKey) {
    throw new OpenBrokerError('INVALID_INPUT', 'PPI credentials require apiKey, apiSecret, authorizedClient and clientKey.', {
      brokerId: BROKER_ID,
    });
  }
  return {
    apiKey,
    apiSecret,
    authorizedClient,
    clientKey,
    accessToken: typeof input.accessToken === 'string' ? input.accessToken.trim() : '',
    refreshToken: typeof input.refreshToken === 'string' ? input.refreshToken.trim() : '',
  };
}

function authHeaders(credentials: PpiCredentials, includeAuth = true): Record<string, string> {
  const headers: Record<string, string> = {
    AuthorizedClient: credentials.authorizedClient,
    ClientKey: credentials.clientKey,
    ApiKey: credentials.apiKey,
    ApiSecret: credentials.apiSecret,
  };
  if (includeAuth && credentials.accessToken) {
    headers.authorization = `Bearer ${credentials.accessToken}`;
  }
  return headers;
}

async function login(
  http: HttpClient,
  credentials: PpiCredentials,
): Promise<{ accessToken: string; refreshToken?: string }> {
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      method: 'POST',
      url: `${BASE_URL}/api/${API_VERSION}/Account/LoginApi`,
      headers: authHeaders(credentials, false),
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.authorizedClient, credentials.clientKey],
  );
  const accessToken = optionalString(response.accessToken) ?? optionalString(response.access_token);
  if (accessToken === null) {
    throw new OpenBrokerError('AUTH_FAILED', 'PPI login did not return an access token.', {
      brokerId: BROKER_ID,
    });
  }
  const refreshToken = optionalString(response.refreshToken) ?? optionalString(response.refresh_token) ?? undefined;
  return { accessToken, refreshToken };
}

async function ppiGet<T>(
  http: HttpClient,
  credentials: PpiCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  let creds: PpiCredentials = credentials;
  if (!creds.accessToken) {
    const t = await login(http, credentials);
    creds = { ...credentials, accessToken: t.accessToken, refreshToken: t.refreshToken ?? '' };
  }
  return requestJson<T>(
    http,
    {
      method: 'GET',
      url: `${BASE_URL}/api/${API_VERSION}${path}`,
      query,
      headers: {
        ...authHeaders(creds, true),
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [creds.accessToken ?? '', credentials.apiKey, credentials.apiSecret],
  );
}

function accountType(raw: string | null): Account['type'] {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('cash')) return 'cash';
  if (text.includes('margin')) return 'margin';
  return 'individual';
}

export class PpiConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'PPI',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://itatppi.github.io/ppi-official-api-docs/api/documentacionRest/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'PPI uses API credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const token = await login(request.http, credentials);
    const stored: PpiCredentials = { ...credentials, accessToken: token.accessToken, refreshToken: token.refreshToken ?? '' };
    const accounts = await ppiGet<unknown>(request.http, stored, '/Account/Accounts');
    const count = Array.isArray(accounts) ? accounts.length : 0;
    return { status: 'connected', credentials: stored as unknown as Credentials, accountCount: count };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await ppiGet<unknown>(context.http, credentials, '/Account/Accounts');
    const rows = Array.isArray(response) ? response : [];
    return rows.map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const id = requireString(BROKER_ID, row.accountNumber, 'account.accountNumber');
      return {
        id,
        brokerId: BROKER_ID,
        name: optionalString(row.name) ?? `PPI account ${id}`,
        type: accountType(optionalString(row.type)),
        currency: optionalString(row.currency) ?? 'ARS',
        isDemo: false,
        status: 'active' as const,
      };
    });
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await ppiGet<Record<string, unknown>>(
      context.http,
      credentials,
      '/Account/BalancesAndPositions',
      { accountNumber: accountId },
    );
    const now = context.clock().toISOString();
    const balancesRaw = response.balances ?? response.groupedAvailability ?? response;
    const out: Balance[] = [];
    const grouped = response.groupedAvailability;
    if (Array.isArray(grouped)) {
      for (const g of grouped) {
        const grp = (typeof g === 'object' && g !== null ? g : {}) as Record<string, unknown>;
        const availability = grp.availability;
        if (Array.isArray(availability)) {
          for (const a of availability) {
            const ar = (typeof a === 'object' && a !== null ? a : {}) as Record<string, unknown>;
            const currency = optionalString(ar.currency) ?? optionalString(grp.currency) ?? 'ARS';
            const cash = optionalDecimalValue(ar.amount ?? ar.available ?? ar.cash) ?? '0';
            out.push({
              accountId,
              brokerId: BROKER_ID,
              currency,
              cash,
              buyingPower: optionalDecimalValue(ar.available ?? ar.buyingPower),
              marketValue: null,
              totalValue: null,
              updatedAt: now,
              fieldNotes: notes({
                buyingPower: ar.available === undefined ? 'PPI did not return available.' : 'Reported available.',
              }),
            });
          }
        }
      }
    }
    if (out.length === 0) {
      const cash = optionalDecimalValue(response.cash ?? response.balance ?? response.available) ?? '0';
      out.push({
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(response.currency) ?? 'ARS',
        cash,
        buyingPower: optionalDecimalValue(response.buyingPower ?? response.available),
        marketValue: optionalDecimalValue(response.marketValue),
        totalValue: optionalDecimalValue(response.totalEquity ?? response.totalValue),
        updatedAt: now,
      });
    }
    try {
      const avail = await ppiGet<unknown>(context.http, credentials, '/Account/AvailableBalance', {
        accountNumber: accountId,
      });
      const rows = Array.isArray(avail) ? avail : [];
    } catch {
      // ignore
    }
    return out;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await ppiGet<Record<string, unknown>>(
      context.http,
      credentials,
      '/Account/BalancesAndPositions',
      { accountNumber: accountId },
    );
    const now = context.clock().toISOString();
    const positionsRaw = response.positions;
    const rows = Array.isArray(positionsRaw) ? positionsRaw : [];
    return rows.map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const symbol = requireString(BROKER_ID, row.symbol ?? row.ticker, 'position.symbol');
      const quantityRaw = optionalDecimalValue(row.quantity ?? row.amount ?? row.shares) ?? '0';
      const quantity = absDecimal(quantityRaw);
      const side: 'long' | 'short' = Number(quantityRaw) < 0 ? 'short' : 'long';
      const price = optionalDecimalValue(row.price ?? row.currentPrice ?? row.lastPrice);
      const avg = optionalDecimalValue(row.averagePrice ?? row.avgPrice ?? row.averageEntryPrice);
      const costBasis = optionalDecimalValue(row.cost ?? row.costBasis ?? row.totalCost);
      const marketValue = optionalDecimalValue(row.marketValue ?? row.valuation);
      const unrealized = optionalDecimalValue(row.unrealizedPnl ?? row.pnl);
      return {
        id: optionalString(row.id === undefined ? undefined : String(row.id)) ?? symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.name ?? row.description),
        assetClass: 'equity' as AssetClass,
        currency: optionalString(row.currency) ?? 'ARS',
        quantity,
        side,
        price,
        averagePrice: avg,
        costBasis,
        marketValue,
        unrealizedPnl: unrealized,
        asOf: now,
        fieldNotes: notes({
          assetClass: 'PPI does not identify asset class; equity assumed.',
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
    const range = parseQueryRange(query);
    const limit = normalizeLimit(query?.limit, 100);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const out: Transaction[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const response = await ppiGet<unknown>(context.http, credentials, '/Account/Movements', {
        accountNumber: accountId,
        page,
      });
      const rows = Array.isArray(response) ? response : [];
      rows.forEach((item, index) => {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        const tradeDateRaw =
          row.date ?? row.tradeDate ?? row.movementDate ?? row.settlementDate;
        const tradeDate = optionalIsoTimestamp(BROKER_ID, tradeDateRaw, 'movement.date');
        if (tradeDate === null) return;
        const typeRaw = optionalString(row.type ?? row.movementType ?? row.description);
        const type = movementType(typeRaw);
        const quantity = optionalDecimalValue(row.quantity ?? row.amount);
        const price = optionalDecimalValue(row.price);
        const amount = optionalDecimalValue(row.amount ?? row.netAmount ?? row.value);
        const currency = optionalString(row.currency) ?? 'ARS';
        const symbol = optionalString(row.symbol ?? row.ticker);
        out.push({
          id: optionalString(row.id === undefined ? undefined : String(row.id)) ?? `ppi-${tradeDate}-${page}-${index}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol,
          name: optionalString(row.name ?? row.description),
          currency,
          quantity: type === 'buy' || type === 'sell' ? (quantity === null ? null : absDecimal(quantity)) : quantity,
          price,
          costBasis: null,
          amount,
          fee: optionalDecimalValue(row.fee ?? row.commission),
          tradeDate,
          settlementDate: optionalIsoTimestamp(BROKER_ID, row.settlementDate, 'movement.settlementDate'),
          description: optionalString(row.description) ?? `PPI ${typeRaw ?? 'movement'}`,
          fieldNotes: notes({
            costBasis: 'PPI movements do not report cost basis.',
          }),
        });
      });
      if (rows.length < 100) break;
    }
    const filtered = out.filter((tx) => inRange(tx.tradeDate, range)).slice(0, limit);
    return sortTransactionsNewestFirst(filtered);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Tokens expire; user revokes in platform.
  }
}

function movementType(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('buy') || text.includes('compra')) return 'buy';
  if (text.includes('sell') || text.includes('venta')) return 'sell';
  if (text.includes('deposit') || text.includes('ingreso')) return 'deposit';
  if (text.includes('withdraw') || text.includes('extraccion') || text.includes('retiro')) return 'withdrawal';
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('fee') || text.includes('commission')) return 'fee';
  if (text.includes('interest')) return 'interest';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  return 'other';
}

export { PpiConnector as PPIConnector };
