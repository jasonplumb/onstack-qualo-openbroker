import { createHmac } from 'node:crypto';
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
} from '../../core/types.js';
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

const BROKER_ID = 'HTX';
const HOST = 'api.huobi.pro';
const BASE_URL = `https://${HOST}`;

type HtxCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): HtxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'HTX credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function timestampUtc(date: Date): string {
  return date.toISOString().slice(0, 19);
}

async function htxGet<T>(
  http: ConnectorContext['http'],
  credentials: HtxCredentials,
  path: string,
  params: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const all: Record<string, string> = {
    AccessKeyId: credentials.apiKey,
    SignatureMethod: 'HmacSHA256',
    SignatureVersion: '2',
    Timestamp: timestampUtc(clock()),
  };
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) all[key] = String(value);
  }
  const sortedKeys = Object.keys(all).sort();
  const canonical = sortedKeys.map((key) => `${percentEncode(key)}=${percentEncode(all[key] ?? '')}`).join('&');
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`GET\n${HOST}\n${path}\n${canonical}`)
    .digest('base64');
  const response = await requestJson<{ status?: string; errmsg?: string; data?: unknown }>(
    http,
    { url: `${BASE_URL}${path}?${canonical}&Signature=${percentEncode(signature)}` },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'HTX returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.status !== undefined && response.status !== 'ok') {
    const message = optionalString(response.errmsg) ?? 'HTX rejected the request.';
    if (/signature|apikey|key|auth/i.test(message)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID });
    }
    if (/permission|limited|unauthorized/i.test(message)) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID });
  }
  return response.data as T;
}

/** HTX (Huobi) REST connector, read only. Uses a user API key with read permission. */
export class HtxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'HTX',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.htx.com/en-us/opend/newApiPages/',
    icon: 'assets/icons/HTX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'HTX uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await htxGet(request.http, credentials, '/v1/account/accounts', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await htxGet<unknown>(context.http, credentials, '/v1/account/accounts', {}, context.clock);
    const accounts: Account[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const id = row.id === undefined ? undefined : String(row.id);
      if (id === undefined) continue;
      accounts.push({
        id,
        brokerId: BROKER_ID,
        name: `HTX ${optionalString(row.type) ?? 'spot'} account`,
        type: 'crypto',
        currency: 'USD',
        isDemo: false,
        status: optionalString(row.state) === 'working' ? 'active' : 'unknown',
      });
    }
    if (accounts.length > 0) return accounts;
    return [
      { id: 'htx-main', brokerId: BROKER_ID, name: 'HTX account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await htxGet<{ list?: unknown }>(
      context.http,
      credentials,
      `/v1/account/accounts/${encodeURIComponent(accountId)}/balance`,
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    const totals = new Map<string, { trade: string; frozen: string }>();
    for (const row of asArray(data?.list) as Array<Record<string, unknown>>) {
      const currency = requireString(BROKER_ID, row.currency, 'balance.currency');
      const balance = optionalDecimalValue(row.balance) ?? '0';
      if (Number(balance) === 0) continue;
      const kind = optionalString(row.type) ?? 'trade';
      const existing = totals.get(currency) ?? { trade: '0', frozen: '0' };
      if (kind === 'frozen') totals.set(currency, { ...existing, frozen: addDecimals(existing.frozen, balance) });
      else totals.set(currency, { ...existing, trade: addDecimals(existing.trade, balance) });
    }
    return [...totals.entries()].map(([currency, value]) => ({
      accountId,
      brokerId: BROKER_ID,
      currency,
      cash: addDecimals(value.trade, value.frozen),
      buyingPower: value.trade,
      marketValue: null,
      totalValue: null,
      updatedAt: now,
      fieldNotes: notes({
        cash: 'Derived as trade + frozen balances.',
        buyingPower: 'Reported trade balance.',
        marketValue: 'HTX balances are asset quantities without a quote-currency market value.',
        totalValue: 'HTX balances do not return a total account value.',
      }),
    }));
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances.map((balance) => ({
      id: `${accountId}:${balance.currency}`,
      accountId,
      brokerId: BROKER_ID,
      symbol: balance.currency,
      name: balance.currency,
      assetClass: 'crypto' as const,
      currency: balance.currency,
      quantity: absDecimal(balance.cash),
      side: 'long' as const,
      price: null,
      averagePrice: null,
      costBasis: null,
      marketValue: null,
      unrealizedPnl: null,
      asOf: now,
      fieldNotes: notes({
        currency: 'HTX spot holdings use the asset itself as currency.',
        price: 'HTX balance endpoint does not return a price per unit.',
        averagePrice: 'HTX balance endpoint does not return an average cost.',
        costBasis: 'HTX balance endpoint does not return cost basis.',
        marketValue: 'HTX balance endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'HTX balance endpoint does not return unrealized profit and loss.',
      }),
    }));
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const symbol = optionalString(context.credentials.symbol);
    if (symbol === null) return [];
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const rows = await htxGet<unknown>(
      context.http,
      credentials,
      '/v1/order/matchresults',
      { symbol, size: Math.min(limit, 100) },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'trade.id');
      const tradeSymbol = requireString(BROKER_ID, row.symbol, 'trade.symbol');
      const rawType = optionalString(row.type) ?? '';
      const isSell = rawType.startsWith('sell');
      const quantity = absDecimal(optionalDecimalValue(row['filled-amount']) ?? '0');
      const price = optionalDecimalValue(row.price);
      const amount =
        price === null
          ? null
          : isSell
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate = isoFromUnix(row['created-at'], 'ms') ?? context.clock().toISOString();
      output.push({
        id: `htx-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol: tradeSymbol,
        name: tradeSymbol,
        currency: optionalString(row['fee-currency']) ?? 'USDT',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row['filled-fees']),
        tradeDate,
        settlementDate: null,
        description: `HTX ${isSell ? 'sell' : 'buy'} ${quantity} ${tradeSymbol}`,
        fieldNotes: notes({
          currency: 'Fee currency is used as the transaction currency; quote currency may differ.',
          costBasis: 'HTX trades do not report cost basis.',
          amount: 'Derived as price × filled-amount, signed by side.',
          fee: 'Reported filled-fees.',
          settlementDate: 'HTX trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // HTX API keys are deleted by the user in API management.
  }
}
