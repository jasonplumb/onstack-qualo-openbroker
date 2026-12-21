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
} from '../../core/types.js';
import {
  asArray,
  inRange,
  isoFromUnix,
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

const BROKER_ID = 'TIGER';
const DEFAULT_BASE_URL = 'https://openapi.tigerfintech.com';

type TigerCredentials = {
  clientId: string;
  clientSecret: string;
  uid: string;
  accountId: string;
  baseUrl: string;
  accessToken: string;
};

function normalizeCredentials(input: Credentials): TigerCredentials {
  const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : '';
  const clientSecret = typeof input.clientSecret === 'string' ? input.clientSecret.trim() : '';
  const uid = typeof input.uid === 'string' ? input.uid.trim() : '';
  if (clientId.length === 0 || clientSecret.length === 0 || uid.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Tiger credentials require clientId, clientSecret and uid.', {
      brokerId: BROKER_ID,
    });
  }
  const baseUrl = (optionalString(input.baseUrl) ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  return {
    clientId,
    clientSecret,
    uid,
    accountId: typeof input.accountId === 'string' ? input.accountId.trim() : '',
    baseUrl,
    accessToken: typeof input.accessToken === 'string' ? input.accessToken.trim() : '',
  };
}

async function fetchToken(
  http: ConnectorContext['http'],
  credentials: TigerCredentials,
): Promise<string> {
  const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    scope: 'api.account:read',
    audience: 'openapi',
  }).toString();
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${credentials.baseUrl}/oauth2/v1/token`,
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body,
    },
    BROKER_ID,
    [credentials.clientId, credentials.clientSecret, basic],
  );
  const accessToken = optionalString(response.access_token);
  if (accessToken === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Tiger did not return an access token.', {
      brokerId: BROKER_ID,
    });
  }
  return accessToken;
}

async function tigerGet<T>(
  http: ConnectorContext['http'],
  credentials: TigerCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const token = credentials.accessToken.length > 0 ? credentials.accessToken : await fetchToken(http, credentials);
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${credentials.baseUrl}${path}`,
      headers: {
        authorization: `Bearer ${token}`,
        'x-tigr-uid': credentials.uid,
        accept: 'application/json',
      },
      query,
    },
    BROKER_ID,
    [credentials.clientId, credentials.clientSecret, token],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Tiger returned no response data.', {
      brokerId: BROKER_ID,
    });
  }
  const code = response.code;
  if (typeof code === 'number' && code !== 0) {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.message) ?? 'Tiger rejected the request.', {
      brokerId: BROKER_ID,
      details: { code },
    });
  }
  return (response.data ?? response) as T;
}

interface TigerAccountRow {
  accountId?: string;
  account?: string;
  id?: string;
  accountType?: string;
  capability?: string;
  status?: string;
}

async function fetchAccountIds(
  http: ConnectorContext['http'],
  credentials: TigerCredentials,
): Promise<string[]> {
  if (credentials.accountId.length > 0) return [credentials.accountId];
  const data = await tigerGet<unknown>(http, credentials, '/api/v1/accounts/status');
  const record = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  const rows = Array.isArray(data)
    ? (data as TigerAccountRow[])
    : asArray(record.accounts ?? record.items ?? record.accountList);
  const ids = rows
    .map((row) => {
      if (typeof row === 'string') return row;
      if (typeof row !== 'object' || row === null) return null;
      const item = row as TigerAccountRow;
      return optionalString(item.accountId) ?? optionalString(item.account) ?? optionalString(item.id);
    })
    .filter((id): id is string => id !== null);
  if (ids.length === 0) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Tiger returned no accounts.', {
      brokerId: BROKER_ID,
    });
  }
  return ids;
}

function mapAssetClass(raw: string | null): AssetClass {
  switch (raw?.toUpperCase()) {
    case 'STK':
      return 'equity';
    case 'ETF':
      return 'etf';
    case 'OPT':
      return 'option';
    case 'FUT':
      return 'commodity';
    case 'CRYPTO':
      return 'crypto';
    default:
      return 'other';
  }
}

/** Tiger Brokers OpenAPI connector, read only. Uses OAuth client credentials and the Tiger UID header. */
export class TigerConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Tiger Brokers',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://enterprise-docs.itigerup.com/reference/overview',
    icon: 'assets/icons/TIGER.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Tiger uses OAuth client credentials supplied as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const token = await fetchToken(request.http, credentials);
    const withToken = { ...credentials, accessToken: token };
    const ids = await fetchAccountIds(request.http, withToken);
    const normalized: Credentials = {
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      uid: credentials.uid,
      baseUrl: credentials.baseUrl,
      accessToken: token,
    };
    if (credentials.accountId.length > 0) normalized.accountId = credentials.accountId;
    return { status: 'connected', credentials: normalized, accountCount: ids.length };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const ids = await fetchAccountIds(context.http, credentials);
    return ids.map((id) => ({
      id,
      brokerId: BROKER_ID,
      name: `Tiger Brokers account ${id}`,
      type: 'individual' as const,
      currency: 'USD',
      isDemo: false,
      status: 'active' as const,
    }));
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await tigerGet<{ segments?: Array<Record<string, unknown>> }>(
      context.http,
      credentials,
      `/api/v1/accounts/${encodeURIComponent(accountId)}/assets`,
    );
    const now = context.clock().toISOString();
    return (asArray(data.segments) as Array<Record<string, unknown>>).map((raw) => {
      const segment = raw as Record<string, unknown>;
      const currency = optionalString(segment.currency) ?? 'USD';
      const cash = optionalDecimalValue(segment.cashBalance) ?? '0';
      const totalValue =
        optionalDecimalValue(segment.netLiquidation) ?? optionalDecimalValue(segment.equityWithLoan) ?? optionalDecimalValue(segment.netAssetValue);
      return {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: optionalDecimalValue(segment.cashAvailableForTrade) ?? optionalDecimalValue(segment.buyingPower),
        marketValue: optionalDecimalValue(segment.grossPositionValue),
        totalValue,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported cashBalance for the account segment.',
          buyingPower:
            optionalDecimalValue(segment.cashAvailableForTrade) !== null
              ? 'Reported cashAvailableForTrade.'
              : 'Reported buyingPower when available.',
          marketValue:
            optionalDecimalValue(segment.grossPositionValue) === null
              ? 'Tiger segment did not include grossPositionValue.'
              : 'Reported grossPositionValue.',
          totalValue:
            totalValue === null
              ? 'Tiger segment did not include netLiquidation or equityWithLoan.'
              : 'Reported netLiquidation or equityWithLoan.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await tigerGet<{
      currency?: string;
      positions?: Array<{
        contract?: { symbol?: string; name?: string; currency?: string; secType?: string };
        latestPrice?: string | number;
        marketValue?: string | number;
        unrealizedPL?: string | number;
        position?: string | number;
        positionQty?: string | number;
        averageCost?: string | number;
      }>;
    }>(context.http, credentials, `/api/v1/accounts/${encodeURIComponent(accountId)}/positions`);
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(data.positions) as Array<{
      contract?: { symbol?: string; name?: string; currency?: string; secType?: string };
      latestPrice?: string | number;
      marketValue?: string | number;
      unrealizedPL?: string | number;
      position?: string | number;
      positionQty?: string | number;
      averageCost?: string | number;
    }>) {
      const rawSymbol = requireString(BROKER_ID, row.contract?.symbol, 'position.contract.symbol');
      const rawQty = optionalDecimalValue(row.positionQty) ?? optionalDecimalValue(row.position) ?? '0';
      if (Number(rawQty) === 0) continue;
      const quantity = absDecimal(rawQty);
      const averagePrice = optionalDecimalValue(row.averageCost);
      const rawType = optionalString(row.contract?.secType);
      const assetClass = mapAssetClass(rawType);
      positions.push({
        id: `${accountId}:${rawSymbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: rawSymbol,
        name: optionalString(row.contract?.name),
        assetClass,
        currency: optionalString(row.contract?.currency) ?? optionalString(data.currency) ?? 'USD',
        quantity,
        side: Number(rawQty) < 0 ? 'short' : 'long',
        price: optionalDecimalValue(row.latestPrice),
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: optionalDecimalValue(row.marketValue),
        unrealizedPnl: optionalDecimalValue(row.unrealizedPL),
        asOf: now,
        fieldNotes: notes({
          assetClass:
            assetClass === 'other' && rawType !== null
              ? `Tiger secType ${rawType} is not mapped to a specific asset class.`
              : 'Derived from Tiger contract secType.',
          costBasis: averagePrice === null ? 'Tiger did not return averageCost.' : 'Derived as averageCost × quantity.',
          marketValue: optionalDecimalValue(row.marketValue) === null ? 'Tiger did not return marketValue.' : 'Reported marketValue.',
          unrealizedPnl: optionalDecimalValue(row.unrealizedPL) === null ? 'Tiger did not return unrealizedPL.' : 'Reported unrealizedPL.',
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
    const output: Transaction[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const data = await tigerGet<unknown>(context.http, credentials, '/api/v1/orders/transactions', {
        accountId,
        limit: 100,
        pageToken,
      });
      const record = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
      const rows: Array<Record<string, unknown>> = Array.isArray(data)
        ? (data as Array<Record<string, unknown>>)
        : (asArray(record.items ?? record.transactions ?? record.orders) as Array<Record<string, unknown>>);
      for (const row of rows) {
        const rawId = row.id ?? row.orderId ?? row.transactionId;
        const id = requireString(BROKER_ID, rawId === undefined ? undefined : String(rawId), 'transaction.id');
        const contract = (typeof row.contract === 'object' && row.contract !== null ? row.contract : {}) as Record<string, unknown>;
        const rawSymbol = optionalString(row.symbol) ?? optionalString(contract.symbol);
        const rawSide = optionalString(row.action) ?? optionalString(row.side) ?? optionalString(row.orderType);
        const filledQty = optionalDecimalValue(row.filledQuantity) ?? optionalDecimalValue(row.quantity) ?? optionalDecimalValue(row.orderQuantity);
        const filled = (optionalString(row.status)?.toUpperCase() ?? 'FILLED') === 'FILLED' || filledQty !== null;
        if (!filled) continue;
        const isSell = (rawSide?.toUpperCase() ?? '').includes('SELL');
        const price =
          optionalDecimalValue(row.averagePrice) ??
          optionalDecimalValue(row.avgPrice) ??
          optionalDecimalValue(row.price);
        const timeRaw = row.filledTime ?? row.tradeTime ?? row.updateTime ?? row.time ?? row.createdAt;
        const tradeDate =
          isoFromUnix(timeRaw, 'ms') ?? requireIsoTimestamp(BROKER_ID, timeRaw, 'transaction.time');
        output.push({
          id: `tiger-${id}`,
          accountId,
          brokerId: BROKER_ID,
          type: isSell ? 'sell' : 'buy',
          status: 'settled',
          symbol: rawSymbol,
          name: optionalString(contract.name) ?? optionalString(row.symbolName),
          currency: optionalString(row.currency) ?? optionalString(contract.currency) ?? 'USD',
          quantity: filledQty === null ? null : absDecimal(filledQty),
          price,
          costBasis: null,
          amount:
            price !== null && filledQty !== null
              ? isSell
                ? multiplyDecimals(price, absDecimal(filledQty))
                : `-${multiplyDecimals(price, absDecimal(filledQty))}`
              : null,
          fee: optionalDecimalValue(row.commission) ?? optionalDecimalValue(row.fee),
          tradeDate,
          settlementDate: null,
          description: `Tiger ${isSell ? 'sell' : 'buy'} ${rawSymbol ?? 'order'}`,
          fieldNotes: notes({
            costBasis: 'Tiger order transactions do not report cost basis.',
            amount: 'Derived as price × filled quantity, signed by side.',
            settlementDate: 'Tiger transactions do not report a settlement date.',
          }),
        });
      }
      const next = optionalString(record.nextPageToken) ?? optionalString(record.nextToken);
      if (next === null || rows.length === 0) break;
      pageToken = next;
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Tiger OAuth tokens expire; manage app credentials in the Tiger developer portal.
  }
}
