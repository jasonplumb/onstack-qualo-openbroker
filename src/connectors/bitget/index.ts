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

const BROKER_ID = 'BITGET';
const BASE_URL = 'https://api.bitget.com';

type BitgetCredentials = { apiKey: string; apiSecret: string; passphrase: string };

function normalizeCredentials(input: Credentials): BitgetCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const passphrase = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || passphrase.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bitget credentials require apiKey, apiSecret and passphrase.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, passphrase };
}

function sign(credentials: BitgetCredentials, timestamp: string, path: string): string {
  return createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}GET${path}`)
    .digest('base64');
}

async function bitgetGet<T>(
  http: ConnectorContext['http'],
  credentials: BitgetCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const suffix = search.toString();
  const fullPath = `${path}${suffix.length > 0 ? `?${suffix}` : ''}`;
  const timestamp = String(clock().getTime());
  const signature = sign(credentials, timestamp, fullPath);
  const response = await requestJson<{ code?: string; msg?: string; data?: unknown }>(
    http,
    {
      url: `${BASE_URL}${fullPath}`,
      headers: {
        'ACCESS-KEY': credentials.apiKey,
        'ACCESS-SIGN': signature,
        'ACCESS-TIMESTAMP': timestamp,
        'ACCESS-PASSPHRASE': credentials.passphrase,
        'content-type': 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.passphrase, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Bitget returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.code !== undefined && response.code !== '00000') {
    const message = optionalString(response.msg) ?? 'Bitget rejected the request.';
    if (['40001', '40002', '40003', '40004', '40005', '40006', '40007', '40008', '40012'].includes(response.code)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { bitgetCode: response.code } });
    }
    if (['40009', '40010', '40011'].includes(response.code)) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { bitgetCode: response.code } });
    }
    if (response.code === '429' || response.code === '40015') {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { bitgetCode: response.code } });
  }
  return response.data as T;
}

function listFrom(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  if (typeof value === 'object' && value !== null) {
    return asArray((value as Record<string, unknown>).list) as Array<Record<string, unknown>>;
  }
  return [];
}

/** Bitget v2 REST connector, read only. Uses a user API key with read permission. */
export class BitgetConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitget',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.bitget.com/api-doc/common/intro',
    icon: 'assets/icons/BITGET.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bitget uses an API key, secret and passphrase.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitgetGet(request.http, credentials, '/api/v2/account/assets', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitget-main', brokerId: BROKER_ID, name: 'Bitget account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await bitgetGet<unknown>(context.http, credentials, '/api/v2/account/assets', {}, context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of listFrom(data)) {
      const available = optionalDecimalValue(row.available) ?? '0';
      const frozen = optionalDecimalValue(row.frozen) ?? '0';
      const total = addDecimals(available, frozen);
      if (Number(total) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.coin, 'asset.coin'),
        cash: total,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as available + frozen.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Bitget account assets are quantities without a quote-currency market value.',
          totalValue: 'Bitget account assets do not return a total account value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await bitgetGet<unknown>(
      context.http,
      credentials,
      '/api/v2/mix/position/all-position',
      { productType: 'USDT-FUTURES', marginCoin: 'USDT' },
      context.clock,
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of listFrom(data)) {
      const quantity = absDecimal(optionalDecimalValue(row.total) ?? '0');
      if (Number(quantity) === 0) continue;
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const averagePrice = optionalDecimalValue(row.avgPrice);
      const markPrice = optionalDecimalValue(row.markPrice);
      positions.push({
        id: `${accountId}:${symbol}:${optionalString(row.holdSide) ?? 'net'}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: optionalString(row.marginCoin) ?? 'USDT',
        quantity,
        side: optionalString(row.holdSide)?.toLowerCase() === 'short' ? 'short' : 'long',
        price: markPrice,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: markPrice === null ? null : multiplyDecimals(markPrice, quantity),
        unrealizedPnl: optionalDecimalValue(row.unrealizedPL),
        asOf: now,
        fieldNotes: notes({
          currency: 'Reported margin coin is used; USDT is assumed when absent.',
          costBasis: averagePrice === null ? 'Bitget did not return avgPrice.' : 'Derived as avgPrice × total.',
          marketValue: markPrice === null ? 'Bitget did not return markPrice.' : 'Derived as markPrice × total.',
          unrealizedPnl: 'Reported unrealizedPL.',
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
    const data = await bitgetGet<unknown>(
      context.http,
      credentials,
      '/api/v2/spot/trade/fills',
      { limit: Math.min(limit, 100) },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of listFrom(data)) {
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
      const tradeDate = isoFromUnix(row.createTime, 'ms') ?? context.clock().toISOString();
      const feeDetail = row.feeDetail as Record<string, unknown> | undefined;
      const fee = optionalDecimalValue(row.fee) ?? optionalDecimalValue(feeDetail?.fee) ?? null;
      output.push({
        id: `bitget-fill-${tradeId}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(row.feeCoin) ?? optionalString(feeDetail?.feeCoin) ?? 'USDT',
        quantity,
        price,
        costBasis: null,
        amount,
        fee,
        tradeDate,
        settlementDate: null,
        description: `Bitget ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          currency: 'Fee currency is used as the transaction currency; quote currency may differ.',
          costBasis: 'Bitget fills do not report cost basis.',
          amount: 'Derived as price × size, signed by side.',
          fee: 'Reported fee.',
          settlementDate: 'Bitget fills do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bitget API keys are deleted by the user in API management.
  }
}
