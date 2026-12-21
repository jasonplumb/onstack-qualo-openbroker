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
  isoFromUnix,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'CRYPTO_COM';
const BASE_URL = 'https://api.crypto.com';

type CryptoComCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): CryptoComCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Crypto.com credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

let requestCounter = 1;

async function cryptoComPrivate<T>(
  http: ConnectorContext['http'],
  credentials: CryptoComCredentials,
  method: string,
  params: Record<string, unknown>,
  clock: () => Date,
): Promise<T> {
  const id = requestCounter++;
  const nonce = String(clock().getTime());
  const paramsText = JSON.stringify(params);
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${method}${id}${credentials.apiKey}${paramsText}${nonce}`)
    .digest('hex');
  const response = await requestJson<{ code?: number; message?: string; result?: unknown }>(
    http,
    {
      url: `${BASE_URL}/exchange/v1/${method}`,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        method,
        params,
        api_key: credentials.apiKey,
        sig: signature,
        nonce,
      }),
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Crypto.com returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.code !== undefined && response.code !== 0) {
    const message = optionalString(response.message) ?? 'Crypto.com rejected the request.';
    const code = String(response.code);
    if (['40101', '40102', '40103', '40105', '40106', '40107'].includes(code)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { cryptoComCode: code } });
    }
    if (code === '40104' || code === '40301') {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { cryptoComCode: code } });
    }
    if (['42901', '42902'].includes(code)) {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { cryptoComCode: code } });
  }
  return response.result as T;
}

/** Crypto.com Exchange API connector, read only. Uses a user API key with read permission. */
export class CryptoComConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Crypto.com Exchange',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://exchange-docs.crypto.com/exchange/v1/rest-ws/index.html',
    icon: 'assets/icons/CRYPTO_COM.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Crypto.com uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await cryptoComPrivate(request.http, credentials, 'private/get-account-summary', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'cryptocom-main', brokerId: BROKER_ID, name: 'Crypto.com Exchange account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const result = await cryptoComPrivate<{ accounts?: unknown }>(
      context.http,
      credentials,
      'private/get-account-summary',
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(result?.accounts) as Array<Record<string, unknown>>) {
      const balance = optionalDecimalValue(row.balance) ?? '0';
      if (Number(balance) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.currency, 'account.currency'),
        cash: balance,
        buyingPower: optionalDecimalValue(row.available),
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported balance in asset units.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Crypto.com accounts are asset quantities without a quote-currency market value.',
          totalValue: 'Crypto.com accounts do not return a total account value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const result = await cryptoComPrivate<{ data?: unknown }>(
      context.http,
      credentials,
      'private/get-positions',
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(result?.data) as Array<Record<string, unknown>>) {
      const rawQty = optionalDecimalValue(row.quantity) ?? '0';
      if (Number(rawQty) === 0) continue;
      const symbol = requireString(BROKER_ID, row.instrument_name, 'position.instrument_name');
      const quantity = absDecimal(rawQty);
      const averagePrice = optionalDecimalValue(row.avg_price);
      positions.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: 'USD',
        quantity,
        side: rawQty.startsWith('-') ? 'short' : 'long',
        price: optionalDecimalValue(row.mark_price),
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: optionalDecimalValue(row.market_value),
        unrealizedPnl: optionalDecimalValue(row.unrealized_pnl),
        asOf: now,
        fieldNotes: notes({
          currency: 'Crypto.com position rows do not include a quote currency; USD is used.',
          costBasis: averagePrice === null ? 'Crypto.com did not return avg_price.' : 'Derived as avg_price × quantity.',
          marketValue: 'Reported market_value.',
          unrealizedPnl: 'Reported unrealized_pnl.',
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
    const range = parseQueryRange(query);
    const result = await cryptoComPrivate<{ data?: unknown }>(
      context.http,
      credentials,
      'private/get-trades',
      {},
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(result?.data) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'trade.id');
      const symbol = requireString(BROKER_ID, row.instrument_name, 'trade.instrument_name');
      const isSell = optionalString(row.side)?.toUpperCase() === 'SELL';
      const quantity = absDecimal(optionalDecimalValue(row.traded_quantity) ?? '0');
      const price = optionalDecimalValue(row.traded_price);
      const amount =
        price === null
          ? null
          : isSell
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate = isoFromUnix(row.traded_time, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `cryptocom-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(row.fee_currency) ?? 'USD',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `Crypto.com ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          currency: 'Fee currency is used as the transaction currency; quote currency may differ.',
          costBasis: 'Crypto.com trades do not report cost basis.',
          amount: 'Derived as traded_price × traded_quantity, signed by side.',
          fee: 'Reported fee.',
          settlementDate: 'Crypto.com trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Crypto.com API keys are deleted by the user in Exchange settings.
  }
}
