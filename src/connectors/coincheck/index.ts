import { createHmac } from 'node:crypto';
import { absDecimal, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'COINCHECK';
const BASE_URL = 'https://coincheck.com';

type CoincheckCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): CoincheckCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Coincheck credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function coincheckGet<T>(
  http: ConnectorContext['http'],
  credentials: CoincheckCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const suffix = search.toString();
  const url = `${BASE_URL}${path}${suffix.length > 0 ? `?${suffix}` : ''}`;
  const nonce = String(clock().getTime());
  const signature = createHmac('sha256', credentials.apiSecret).update(`${nonce}${url}`).digest('hex');
  const response = await requestJson<{ success?: boolean; error?: string } & Record<string, unknown>>(
    http,
    {
      url,
      headers: {
        'ACCESS-KEY': credentials.apiKey,
        'ACCESS-NONCE': nonce,
        'ACCESS-SIGNATURE': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (typeof response === 'object' && response !== null && response.success === false) {
    const message = optionalString(response.error) ?? 'Coincheck rejected the request.';
    if (/authentication|access key|signature|nonce/i.test(message)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID });
    }
    if (/permission|not allowed/i.test(message)) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID });
  }
  return response as T;
}

/** Coincheck REST API connector, read only. Uses a user API key with read permission. */
export class CoincheckConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Coincheck',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://coincheck.com/documents/exchange/api',
    icon: 'assets/icons/COINCHECK.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Coincheck uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await coincheckGet(request.http, credentials, '/api/accounts/balance', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'coincheck-main', brokerId: BROKER_ID, name: 'Coincheck account', type: 'crypto', currency: 'JPY', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await coincheckGet<Record<string, unknown>>(
      context.http,
      credentials,
      '/api/accounts/balance',
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const [key, value] of Object.entries(response)) {
      if (key === 'success' || key.endsWith('_reserved') || key.endsWith('_lend_in_use')) continue;
      const total = optionalDecimalValue(value);
      if (total === null || Number(total) === 0) continue;
      const reserved = optionalDecimalValue(response[`${key}_reserved`]) ?? '0';
      const available = subtractDecimals(total, reserved);
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: key.toUpperCase(),
        cash: total,
        buyingPower: available.startsWith('-') ? '0' : available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported balance in asset units.',
          buyingPower: 'Derived as balance − reserved when a reserved field is reported.',
          marketValue: 'Coincheck balances are asset quantities without a quote-currency market value.',
          totalValue: 'Coincheck balances do not return a total account value.',
        }),
      });
    }
    return output;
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
        currency: 'Coincheck spot holdings use the asset itself as currency.',
        price: 'Coincheck balance endpoint does not return a price per unit.',
        averagePrice: 'Coincheck balance endpoint does not return an average cost.',
        costBasis: 'Coincheck balance endpoint does not return cost basis.',
        marketValue: 'Coincheck balance endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'Coincheck balance endpoint does not return unrealized profit and loss.',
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
    const response = await coincheckGet<{ transactions?: unknown }>(
      context.http,
      credentials,
      '/api/exchange/orders/transactions',
      { limit: Math.min(limit, 100) },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(response.transactions) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'transaction.id');
      const pair = requireString(BROKER_ID, row.pair, 'transaction.pair');
      const isSell = optionalString(row.side)?.toLowerCase() === 'sell';
      const quantity = absDecimal(optionalDecimalValue(row.amount) ?? '0');
      const price = optionalDecimalValue(row.price);
      const amount =
        price === null
          ? null
          : isSell
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.created_at, 'transaction.created_at');
      output.push({
        id: `coincheck-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol: pair.toUpperCase(),
        name: pair.toUpperCase(),
        currency: (pair.split('_')[1] ?? 'jpy').toUpperCase(),
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `Coincheck ${isSell ? 'sell' : 'buy'} ${quantity} ${pair.toUpperCase()}`,
        fieldNotes: notes({
          currency: 'Quote currency from the pair code (for example btc_jpy gives JPY).',
          costBasis: 'Coincheck trades do not report cost basis.',
          amount: 'Derived as price × amount, signed by side.',
          fee: 'Reported fee.',
          settlementDate: 'Coincheck trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Coincheck API keys are deleted by the user in API settings.
  }
}
