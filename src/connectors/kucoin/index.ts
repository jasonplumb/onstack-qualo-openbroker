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

const BROKER_ID = 'KUCOIN';
const BASE_URL = 'https://api.kucoin.com';

type KuCoinCredentials = { apiKey: string; apiSecret: string; passphrase: string };

function normalizeCredentials(input: Credentials): KuCoinCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const passphrase = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || passphrase.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'KuCoin credentials require apiKey, apiSecret and passphrase.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, passphrase };
}

function sign(credentials: KuCoinCredentials, timestamp: string, method: string, path: string, body: string): string {
  return createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}${method}${path}${body}`)
    .digest('base64');
}

async function kuCoinGet<T>(
  http: ConnectorContext['http'],
  credentials: KuCoinCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T[]> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const suffix = search.toString();
  const fullPath = `${path}${suffix.length > 0 ? `?${suffix}` : ''}`;
  const timestamp = String(clock().getTime());
  const passphraseSign = createHmac('sha256', credentials.apiSecret).update(credentials.passphrase).digest('base64');
  const response = await requestJson<{ code?: string; msg?: string; data?: unknown }>(
    http,
    {
      url: `${BASE_URL}${fullPath}`,
      headers: {
        'KC-API-KEY': credentials.apiKey,
        'KC-API-SIGN': sign(credentials, timestamp, 'GET', fullPath, ''),
        'KC-API-TIMESTAMP': timestamp,
        'KC-API-PASSPHRASE': passphraseSign,
        'KC-API-KEY-VERSION': '2',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.passphrase, passphraseSign],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'KuCoin returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.code !== undefined && response.code !== '200000') {
    const message = optionalString(response.msg) ?? 'KuCoin rejected the request.';
    if (['400003', '400004', '400005', '400006', '400007', '400008'].includes(response.code)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { kuCoinCode: response.code } });
    }
    if (response.code === '400009') {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { kuCoinCode: response.code } });
    }
    if (response.code === '429000') {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { kuCoinCode: response.code } });
  }
  return asArray(response.data) as T[];
}

/** KuCoin REST connector, read only. Uses a user API key with read permission. */
export class KuCoinConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'KuCoin',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.kucoin.com/docs/beginners/introduction',
    icon: 'assets/icons/KUCOIN.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'KuCoin uses an API key, secret and passphrase.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await kuCoinGet(request.http, credentials, '/api/v1/accounts', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'kucoin-main', brokerId: BROKER_ID, name: 'KuCoin account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await kuCoinGet<{
      currency?: string;
      type?: string;
      balance?: string;
      available?: string;
      holds?: string;
    }>(context.http, credentials, '/api/v1/accounts', {}, context.clock);
    const now = context.clock().toISOString();
    const totals = new Map<string, { balance: string; available: string }>();
    for (const row of rows) {
      const currency = requireString(BROKER_ID, row.currency, 'account.currency');
      const balance = optionalDecimalValue(row.balance) ?? '0';
      if (Number(balance) === 0) continue;
      const available = optionalDecimalValue(row.available) ?? '0';
      const existing = totals.get(currency);
      totals.set(currency, {
        balance: existing === undefined ? balance : addDecimals(existing.balance, balance),
        available: existing === undefined ? available : addDecimals(existing.available, available),
      });
    }
    return [...totals.entries()].map(([currency, value]) => ({
      accountId,
      brokerId: BROKER_ID,
      currency,
      cash: value.balance,
      buyingPower: value.available,
      marketValue: null,
      totalValue: null,
      updatedAt: now,
      fieldNotes: notes({
        cash: 'Sum of reported balance across KuCoin account types (main, trade and margin).',
        buyingPower: 'Sum of reported available amounts across KuCoin account types.',
        marketValue: 'KuCoin accounts are asset quantities without a quote-currency market value.',
        totalValue: 'KuCoin accounts do not return a total account value.',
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
        currency: 'KuCoin spot holdings use the asset itself as currency.',
        price: 'KuCoin account endpoint does not return a price per unit.',
        averagePrice: 'KuCoin account endpoint does not return an average cost.',
        costBasis: 'KuCoin account endpoint does not return cost basis.',
        marketValue: 'KuCoin account endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'KuCoin account endpoint does not return unrealized profit and loss.',
      }),
    }));
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const rows = await kuCoinGet<{
      symbol?: string;
      tradeId?: string;
      orderId?: string;
      side?: string;
      price?: string;
      size?: string;
      fee?: string;
      feeCurrency?: string;
      createdAt?: number;
    }>(
      context.http,
      credentials,
      '/api/v1/fills',
      { pageSize: Math.min(limit, 100) },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of rows) {
      const tradeId = requireString(BROKER_ID, row.tradeId === undefined ? undefined : String(row.tradeId), 'fill.tradeId');
      const symbol = requireString(BROKER_ID, row.symbol, 'fill.symbol');
      const isSell = optionalString(row.side)?.toLowerCase() === 'sell';
      const quantity = absDecimal(optionalDecimalValue(row.size) ?? '0');
      const price = optionalDecimalValue(row.price);
      const amount =
        price === null
          ? null
          : isSell
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate = isoFromUnix(row.createdAt, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `kucoin-fill-${tradeId}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(row.feeCurrency) ?? 'USDT',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `KuCoin ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          currency: 'Fee currency is used as the transaction currency; quote currency may differ.',
          costBasis: 'KuCoin fills do not report cost basis.',
          amount: 'Derived as price × size, signed by side.',
          fee: 'Reported fee.',
          settlementDate: 'KuCoin fills do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // KuCoin API keys are deleted by the user in API management.
  }
}
