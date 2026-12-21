import { createHmac, randomUUID } from 'node:crypto';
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
  isoFromUnix,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'COINONE';
const BASE_URL = 'https://api.coinone.co.kr';

type CoinoneCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): CoinoneCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Coinone credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function coinonePost<T>(
  http: ConnectorContext['http'],
  credentials: CoinoneCredentials,
  path: string,
  payload: Record<string, unknown>,
): Promise<T> {
  const body = { access_token: credentials.apiKey, nonce: randomUUID(), ...payload };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64');
  const signature = createHmac('sha512', credentials.apiSecret).update(encoded).digest('hex');
  const response = await requestJson<{ result?: string; error_code?: string; error_message?: string } & Record<string, unknown>>(
    http,
    {
      url: `${BASE_URL}${path}`,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-COINONE-PAYLOAD': encoded,
        'X-COINONE-SIGNATURE': signature,
      },
      body: JSON.stringify(body),
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, encoded, signature],
  );
  if (typeof response === 'object' && response !== null && response.result !== undefined && response.result !== 'success') {
    const message = optionalString(response.error_message) ?? 'Coinone rejected the request.';
    const code = optionalString(response.error_code) ?? '';
    if (/auth|token|key|signature|access/i.test(message) || ['4', '5', '6', '7', '8'].includes(code)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { coinoneCode: code } });
    }
    if (/permission|not allowed|denied/i.test(message)) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { coinoneCode: code } });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { coinoneCode: code } });
  }
  return response as T;
}

/** Coinone Private API v2.1 connector, read only. Uses a user API key with read permission. */
export class CoinoneConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Coinone',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.coinone.co.kr/',
    icon: 'assets/icons/COINONE.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Coinone uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await coinonePost(request.http, credentials, '/v2.1/account/balance/all', {});
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'coinone-main', brokerId: BROKER_ID, name: 'Coinone account', type: 'crypto', currency: 'KRW', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await coinonePost<{ balances?: unknown }>(
      context.http,
      credentials,
      '/v2.1/account/balance/all',
      {},
    );
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(response.balances) as Array<Record<string, unknown>>) {
      const available = optionalDecimalValue(row.available) ?? '0';
      if (Number(available) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.currency, 'balance.currency').toUpperCase(),
        cash: available,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported available balance in asset units.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Coinone balances are asset quantities without a quote-currency market value.',
          totalValue: 'Coinone balances do not return a total account value.',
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
        currency: 'Coinone spot holdings use the asset itself as currency.',
        price: 'Coinone balance endpoint does not return a price per unit.',
        averagePrice: 'Coinone balance endpoint does not return an average cost.',
        costBasis: 'Coinone balance endpoint does not return cost basis.',
        marketValue: 'Coinone balance endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'Coinone balance endpoint does not return unrealized profit and loss.',
      }),
    }));
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const quoteCurrency = optionalString(context.credentials.quoteCurrency);
    const targetCurrency = optionalString(context.credentials.targetCurrency);
    if (quoteCurrency === null || targetCurrency === null) return [];
    const limit = normalizeLimit(query?.limit, 100);
    const nowMs = context.clock().getTime();
    const range = parseQueryRange(query);
    const fromTs = range.fromMs ?? nowMs - 30 * 86_400_000;
    const toTs = range.toMs ?? nowMs;
    const response = await coinonePost<{ completed_orders?: unknown }>(
      context.http,
      credentials,
      '/v2.1/order/completed_orders',
      {
        size: Math.min(limit, 100),
        from_ts: fromTs,
        to_ts: toTs,
        quote_currency: quoteCurrency,
        target_currency: targetCurrency,
      },
    );
    const output: Transaction[] = [];
    for (const row of asArray(response.completed_orders) as Array<Record<string, unknown>>) {
      const orderId = requireString(BROKER_ID, row.order_id === undefined ? undefined : String(row.order_id), 'order.order_id');
      const isSell = optionalString(row.side)?.toLowerCase() === 'sell';
      const quantity = absDecimal(
        optionalDecimalValue(row.executed_qty) ?? optionalDecimalValue(row.qty) ?? '0',
      );
      const price = optionalDecimalValue(row.average_price) ?? optionalDecimalValue(row.price);
      const amount =
        price === null
          ? null
          : isSell
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      const rawTime = row.completed_at ?? row.ordered_at ?? row.timestamp;
      const tradeDate = isoFromUnix(rawTime, 'ms') ?? context.clock().toISOString();
      const symbol = `${quoteCurrency.toUpperCase()}-${targetCurrency.toUpperCase()}`;
      output.push({
        id: `coinone-order-${orderId}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: quoteCurrency.toUpperCase(),
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `Coinone ${isSell ? 'sell' : 'buy'} ${quantity} ${targetCurrency.toUpperCase()}`,
        fieldNotes: notes({
          currency: 'Quote currency from the order query.',
          costBasis: 'Coinone completed orders do not report cost basis.',
          amount: 'Derived as average price × executed quantity, signed by side.',
          fee: 'Reported fee when present.',
          settlementDate: 'Coinone completed orders do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Coinone API keys are deleted by the user in Open API management.
  }
}
