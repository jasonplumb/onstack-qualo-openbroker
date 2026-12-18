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
  HttpClient,
  Order,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'SAHI';
const BASE_URL = 'https://api.sahi.com';

type SahiCredentials = {
  apiKey: string;
  apiSecret: string;
};

function normalizeCredentials(input: Credentials): SahiCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Sahi credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

interface TokenResponse {
  accessToken?: string;
  access_token?: string;
  token?: string;
}

async function sahiToken(http: HttpClient, credentials: SahiCredentials): Promise<string> {
  const response = await requestJson<TokenResponse>(
    http,
    {
      url: `${BASE_URL}/api/v1/apikeys/token`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: credentials.apiKey, apiSecret: credentials.apiSecret }),
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret],
  );
  const token =
    (typeof response?.accessToken === 'string' && response.accessToken) ||
    (typeof response?.access_token === 'string' && response.access_token) ||
    (typeof response?.token === 'string' && response.token) ||
    '';
  if (token.length === 0) {
    throw new OpenBrokerError('AUTH_FAILED', 'Sahi token exchange returned no access token.', { brokerId: BROKER_ID });
  }
  return token;
}

async function sahiGet<T>(
  http: HttpClient,
  credentials: SahiCredentials,
  path: string,
): Promise<T> {
  const token = await sahiToken(http, credentials);
  return requestJson<T>(
    http,
    { url: `${BASE_URL}${path}`, headers: { Authorization: `Bearer ${token}` } },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret],
  );
}

interface SahiPosition {
  symbol?: string;
  quantity?: number | string;
  averagePrice?: number | string;
  ltp?: number | string;
  pnl?: number | string;
  exchange?: string;
}

interface SahiHolding {
  symbol?: string;
  quantity?: number | string;
  averagePrice?: number | string;
  ltp?: number | string;
}

interface SahiFund {
  availableBalance?: number | string;
  utilisedMargin?: number | string;
  totalBalance?: number | string;
  currency?: string;
}

interface SahiOrder {
  orderId?: string;
  symbol?: string;
  side?: string;
  status?: string;
  price?: number | string;
  quantity?: number | string;
  filledQuantity?: number | string;
  orderType?: string;
  timestamp?: string;
  tradedAt?: string;
}

export class SahiConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Sahi',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.sahi.com',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Sahi uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await sahiToken(request.http, credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await sahiToken(context.http, credentials);
    return [
      {
        id: 'sahi',
        brokerId: BROKER_ID,
        name: 'Sahi account',
        type: 'individual',
        currency: 'INR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await sahiGet<SahiFund | SahiFund[]>(context.http, credentials, '/v1/funds');
    const now = context.clock().toISOString();
    const funds: SahiFund[] = Array.isArray(data) ? data : [data as SahiFund];
    return funds.map((f) => {
      const currency = optionalString(f.currency) ?? 'INR';
      const cash = optionalDecimalValue(f.availableBalance ?? f.totalBalance) ?? '0';
      const total = optionalDecimalValue(f.totalBalance);
      return {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: cash,
        marketValue: total,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          marketValue: total === null ? 'Sahi funds endpoint did not report a total value.' : 'Reported total balance.',
          totalValue: total === null ? 'Sahi funds endpoint did not report a total value.' : 'Reported total balance.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await sahiGet<SahiPosition[] | { positions?: SahiPosition[] }>(context.http, credentials, '/v1/positions');
    const rows: SahiPosition[] = Array.isArray(data) ? data : (Array.isArray((data as { positions?: SahiPosition[] }).positions) ? (data as { positions: SahiPosition[] }).positions : []);
    const now = context.clock().toISOString();
    return rows.map((p) => {
      const symbol = requireString(BROKER_ID, optionalString(p.symbol), 'position.symbol');
      const quantity = optionalDecimalValue(p.quantity) ?? '0';
      const avgPrice = optionalDecimalValue(p.averagePrice);
      const ltp = optionalDecimalValue(p.ltp);
      const pnl = optionalDecimalValue(p.pnl);
      return {
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: null,
        assetClass: 'equity',
        currency: 'INR',
        quantity,
        side: Number(quantity) < 0 ? ('short' as const) : ('long' as const),
        price: ltp,
        averagePrice: avgPrice,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: pnl,
        asOf: now,
        fieldNotes: notes({
          name: 'Sahi positions do not include an instrument name.',
          costBasis: 'Sahi positions do not return a cost basis.',
          marketValue: 'Sahi positions do not return a market value in this mapping.',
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
    const range = parseQueryRange(query);
    const data = await sahiGet<SahiOrder[] | { orders?: SahiOrder[] }>(context.http, credentials, '/v1/orders');
    const rows: SahiOrder[] = Array.isArray(data) ? data : (Array.isArray((data as { orders?: SahiOrder[] }).orders) ? (data as { orders: SahiOrder[] }).orders : []);
    const output: Transaction[] = [];
    for (const row of rows) {
      const id = requireString(BROKER_ID, optionalString(row.orderId), 'order.orderId');
      const symbol = requireString(BROKER_ID, optionalString(row.symbol), 'order.symbol');
      const sideRaw = optionalString(row.side)?.toUpperCase();
      const type: 'buy' | 'sell' = sideRaw === 'SELL' ? 'sell' : 'buy';
      const quantity = optionalDecimalValue(row.filledQuantity ?? row.quantity) ?? '0';
      const price = optionalDecimalValue(row.price);
      const tradeDate = optionalString(row.tradedAt ?? row.timestamp) ?? context.clock().toISOString();
      const statusRaw = optionalString(row.status)?.toLowerCase();
      if (statusRaw !== undefined && statusRaw !== 'filled' && statusRaw !== 'completed' && statusRaw !== 'executed') {
        continue;
      }
      output.push({
        id: `sahi-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: null,
        currency: 'INR',
        quantity,
        price,
        costBasis: null,
        amount: price === null ? null : type === 'buy' ? `-${price}` : price,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: `Sahi ${type} ${quantity} ${symbol}`,
        fieldNotes: notes({
          name: 'Sahi orders do not include an instrument name.',
          costBasis: 'Sahi orders do not report cost basis.',
          amount: 'Derived as price (signed by side).',
          settlementDate: 'Sahi orders do not report a settlement date.',
          fee: 'Sahi orders do not report a fee in this mapping.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Sahi API keys are deleted by the user in the developer portal.
  }
}
