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

const BROKER_ID = 'BITMART';
const BASE_URL = 'https://api-cloud.bitmart.com';

type BitmartCredentials = { apiKey: string; apiSecret: string; memo: string };

function normalizeCredentials(input: Credentials): BitmartCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const memo = typeof input.memo === 'string' ? input.memo.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'BitMart credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, memo };
}

async function bitmartRequest<T>(
  http: ConnectorContext['http'],
  credentials: BitmartCredentials,
  method: 'GET' | 'POST',
  path: string,
  payload: Record<string, unknown> | null,
  clock: () => Date,
): Promise<T> {
  const timestamp = String(clock().getTime());
  const body = payload === null ? '' : JSON.stringify(payload);
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}#${credentials.memo}#${body}`)
    .digest('hex');
  const response = await requestJson<{ code?: number; message?: string; data?: unknown }>(
    http,
    {
      url: `${BASE_URL}${path}`,
      method,
      headers: {
        'X-BM-KEY': credentials.apiKey,
        'X-BM-TIMESTAMP': timestamp,
        'X-BM-SIGN': signature,
        'content-type': 'application/json',
      },
      body: payload === null ? undefined : body,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.memo, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'BitMart returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.code !== undefined && response.code !== 1000) {
    const message = optionalString(response.message) ?? 'BitMart rejected the request.';
    const code = String(response.code);
    if (['30001', '30002', '30003', '30004', '30005'].includes(code)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { bitmartCode: code } });
    }
    if (code === '30006' || code === '30007') {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { bitmartCode: code } });
    }
    if (code === '429' || code === '30000') {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { bitmartCode: code } });
  }
  return response.data as T;
}

/** BitMart REST API connector, read only. Uses a user API key with read-only permission. */
export class BitmartConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'BitMart',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developer-pro.bitmart.com/en/',
    icon: 'assets/icons/BITMART.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'BitMart uses an API key, secret and optional memo.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitmartRequest(request.http, credentials, 'GET', '/spot/v1/wallet', null, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitmart-main', brokerId: BROKER_ID, name: 'BitMart account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await bitmartRequest<{ wallet?: unknown }>(
      context.http,
      credentials,
      'GET',
      '/spot/v1/wallet',
      null,
      context.clock,
    );
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(data?.wallet) as Array<Record<string, unknown>>) {
      const available = optionalDecimalValue(row.available) ?? '0';
      const frozen = optionalDecimalValue(row.frozen) ?? '0';
      const total = addDecimals(available, frozen);
      if (Number(total) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.id ?? row.currency, 'wallet.id').toUpperCase(),
        cash: total,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as available + frozen.',
          buyingPower: 'Reported available balance.',
          marketValue: 'BitMart wallet is a quantity without a quote-currency market value.',
          totalValue: 'BitMart wallet does not return a total account value.',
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
        currency: 'BitMart spot holdings use the asset itself as currency.',
        price: 'BitMart wallet endpoint does not return a price per unit.',
        averagePrice: 'BitMart wallet endpoint does not return an average cost.',
        costBasis: 'BitMart wallet endpoint does not return cost basis.',
        marketValue: 'BitMart wallet endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'BitMart wallet endpoint does not return unrealized profit and loss.',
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
    const nowMs = context.clock().getTime();
    const payload: Record<string, unknown> = {
      orderMode: 'spot',
      limit: Math.min(limit, 200),
      startTime: range.fromMs ?? nowMs - 7 * 86_400_000,
      endTime: range.toMs ?? nowMs,
      recvWindow: 5000,
    };
    const symbol = optionalString(context.credentials.symbol);
    if (symbol !== null) payload.symbol = symbol;
    const rows = await bitmartRequest<unknown>(
      context.http,
      credentials,
      'POST',
      '/spot/v4/query/trades',
      payload,
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const tradeId = requireString(BROKER_ID, row.tradeId === undefined ? undefined : String(row.tradeId), 'trade.tradeId');
      const tradeSymbol = requireString(BROKER_ID, row.symbol, 'trade.symbol');
      const isSell = optionalString(row.side)?.toLowerCase() === 'sell';
      const quantity = absDecimal(optionalDecimalValue(row.qty) ?? optionalDecimalValue(row.size) ?? '0');
      const price = optionalDecimalValue(row.price);
      const quoteQty = optionalDecimalValue(row.quoteQty);
      const amount =
        quoteQty !== null
          ? isSell
            ? absDecimal(quoteQty)
            : subtractDecimals('0', absDecimal(quoteQty))
          : price === null
            ? null
            : isSell
              ? multiplyDecimals(price, quantity)
              : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate = isoFromUnix(row.tradeTime ?? row.createTime, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `bitmart-trade-${tradeId}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol: tradeSymbol,
        name: tradeSymbol,
        currency: optionalString(row.feeCurrency) ?? tradeSymbol.split('_')[1] ?? 'USDT',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `BitMart ${isSell ? 'sell' : 'buy'} ${quantity} ${tradeSymbol}`,
        fieldNotes: notes({
          currency: 'Fee currency is used as the transaction currency; quote currency from the symbol is used when absent.',
          costBasis: 'BitMart trades do not report cost basis.',
          amount: 'Derived from quoteQty when present, otherwise price × quantity, signed by side.',
          fee: 'Reported fee.',
          settlementDate: 'BitMart trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // BitMart API keys are deleted by the user in API management.
  }
}
