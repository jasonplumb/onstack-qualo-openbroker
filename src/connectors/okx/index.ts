import { createHmac } from 'node:crypto';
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
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  absDecimal,
  addDecimals,
} from '../../core/decimal.js';
import {
  asArray,
  inRange,
  isoFromUnix,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'OKX';

type OkxCredentials = {
  apiKey: string;
  apiSecret: string;
  passphrase: string;
  environment: 'live' | 'demo';
};

function normalizeCredentials(input: Credentials): OkxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const passphrase = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || passphrase.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'OKX credentials require apiKey, apiSecret and passphrase.', {
      brokerId: BROKER_ID,
    });
  }
  const environmentRaw = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  const environment: 'live' | 'demo' = environmentRaw === 'demo' ? 'demo' : 'live';
  return { apiKey, apiSecret, passphrase, environment };
}

function baseUrl(_credentials: OkxCredentials): string {
  return 'https://www.okx.com';
}

async function okxPrivateGet<T>(
  http: HttpClient,
  credentials: OkxCredentials,
  path: string,
  clock: () => Date,
): Promise<T> {
  const timestamp = new Date(clock().getTime()).toISOString();
  const method = 'GET';
  const prehash = `${timestamp}${method}${path}`;
  const sign = createHmac('sha256', credentials.apiSecret).update(prehash).digest('base64');
  const headers: Record<string, string> = {
    'OK-ACCESS-KEY': credentials.apiKey,
    'OK-ACCESS-SIGN': sign,
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': credentials.passphrase,
  };
  if (credentials.environment === 'demo') {
    headers['x-simulated-trading'] = '1';
  }
  const url = `${baseUrl(credentials)}${path}`;
  const response = await requestJson<{ code?: string; msg?: string; data?: T }>(
    http,
    { url, headers },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.passphrase],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'OKX returned an invalid response.', { brokerId: BROKER_ID });
  }
  if (response.code !== undefined && response.code !== '0') {
    throw new OpenBrokerError('BROKER_ERROR', response.msg ?? 'OKX request failed.', { brokerId: BROKER_ID });
  }
  return (response.data as T) ?? (response as unknown as T);
}

interface OkxBalanceDetail {
  ccy?: string;
  availBal?: string;
  cashBal?: string;
  frozenBal?: string;
  eq?: string;
}

interface OkxBalance {
  totalEq?: string;
  details?: OkxBalanceDetail[];
}

interface OkxPosition {
  instId?: string;
  pos?: string;
  avgPx?: string;
  upl?: string;
  ccy?: string;
}

interface OkxFill {
  tradeId?: string;
  instId?: string;
  side?: string;
  px?: string;
  sz?: string;
  fee?: string;
  ts?: string;
  fillTime?: string;
}

export class OkxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'OKX',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.okx.com/docs-v5/en/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'OKX uses an API key, secret and passphrase.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const data = await okxPrivateGet<OkxBalance[]>(request.http, credentials, '/api/v5/account/balance', request.clock);
    if (!Array.isArray(data)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'OKX returned no balance data.', { brokerId: BROKER_ID });
    }
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await okxPrivateGet<OkxBalance[]>(context.http, credentials, '/api/v5/account/balance', context.clock);
    return [
      {
        id: 'okx',
        brokerId: BROKER_ID,
        name: 'OKX account',
        type: 'crypto',
        currency: 'USD',
        isDemo: credentials.environment === 'demo',
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await okxPrivateGet<OkxBalance[]>(context.http, credentials, '/api/v5/account/balance', context.clock);
    const now = context.clock().toISOString();
    const balances: Balance[] = [];
    for (const entry of Array.isArray(data) ? data : []) {
      for (const detail of Array.isArray(entry.details) ? entry.details : []) {
        const currency = optionalString(detail.ccy);
        if (currency === null) continue;
        const cash = optionalDecimalValue(detail.cashBal ?? detail.availBal) ?? '0';
        const avail = optionalDecimalValue(detail.availBal) ?? '0';
        const eq = optionalDecimalValue(detail.eq);
        balances.push({
          accountId,
          brokerId: BROKER_ID,
          currency,
          cash,
          buyingPower: avail,
          marketValue: eq,
          totalValue: eq,
          updatedAt: now,
          fieldNotes: notes({
            marketValue: eq === null ? 'OKX did not report an equity value for this currency.' : 'Reported account equity for this currency.',
            totalValue: eq === null ? 'OKX did not report a total value for this currency.' : 'Reported account equity for this currency.',
          }),
        });
      }
    }
    return balances;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await okxPrivateGet<OkxPosition[]>(context.http, credentials, '/api/v5/account/positions', context.clock);
    const now = context.clock().toISOString();
    return (Array.isArray(data) ? data : []).map((p) => {
      const symbol = requireString(BROKER_ID, optionalString(p.instId), 'position.instId');
      const qtyRaw = optionalDecimalValue(p.pos) ?? '0';
      const quantity = absDecimal(qtyRaw);
      const side: 'long' | 'short' = qtyRaw.startsWith('-') ? 'short' : 'long';
      const avgPrice = optionalDecimalValue(p.avgPx);
      const upl = optionalDecimalValue(p.upl);
      return {
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: null,
        assetClass: 'crypto',
        currency: optionalString(p.ccy) ?? 'USD',
        quantity,
        side,
        price: null,
        averagePrice: avgPrice,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: upl,
        asOf: now,
        fieldNotes: notes({
          name: 'OKX positions do not include an instrument name.',
          price: 'OKX positions do not return a current price in this mapping.',
          costBasis: 'OKX positions do not return a cost basis.',
          marketValue: 'OKX positions do not return a market value in this mapping.',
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
    const data = await okxPrivateGet<OkxFill[]>(context.http, credentials, '/api/v5/trade/fills?limit=100', context.clock);
    const output: Transaction[] = [];
    for (const row of Array.isArray(data) ? data : []) {
      const id = requireString(BROKER_ID, optionalString(row.tradeId), 'fill.tradeId');
      const symbol = requireString(BROKER_ID, optionalString(row.instId), 'fill.instId');
      const sideRaw = optionalString(row.side)?.toLowerCase();
      const type: 'buy' | 'sell' = sideRaw === 'sell' ? 'sell' : 'buy';
      const quantity = absDecimal(optionalDecimalValue(row.sz) ?? '0');
      const price = optionalDecimalValue(row.px);
      const fee = optionalDecimalValue(row.fee);
      const tradeDate = row.ts !== undefined ? isoFromUnix(Number(row.ts), 'ms') ?? context.clock().toISOString() : (optionalString(row.fillTime) ?? context.clock().toISOString());
      output.push({
        id: `okx-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: null,
        currency: 'USD',
        quantity,
        price,
        costBasis: null,
        amount: price === null ? null : type === 'buy' ? `-${price}` : price,
        fee,
        tradeDate,
        settlementDate: null,
        description: `OKX ${type} ${quantity} ${symbol}`,
        fieldNotes: notes({
          name: 'OKX fills do not include an instrument name.',
          costBasis: 'OKX fills do not report cost basis.',
          amount: 'Derived as price (signed by side); OKX fill size is in contracts.',
          settlementDate: 'OKX fills do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // OKX API keys are deleted by the user in the account settings.
  }
}
