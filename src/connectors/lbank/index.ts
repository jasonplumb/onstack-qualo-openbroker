import { createHash, createHmac, randomUUID } from 'node:crypto';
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

const BROKER_ID = 'LBANK';
const BASE_URL = 'https://openapi.lbank.com';

type LbankCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): LbankCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'LBank credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

async function lbankRequest<T>(
  http: ConnectorContext['http'],
  credentials: LbankCredentials,
  method: 'GET' | 'POST',
  path: string,
  query: Record<string, string | number | undefined>,
  body: Record<string, unknown> | null,
  clock: () => Date,
): Promise<T> {
  const pairs: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) pairs.push([percentEncode(key), percentEncode(String(value))]);
  }
  pairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = pairs.map(([key, value]) => `${key}=${value}`).join('&');
  const bodyText = body === null ? '' : JSON.stringify(body);
  const bodyHash = method === 'GET' ? '' : createHash('sha256').update(Buffer.from(bodyText, 'utf8')).digest('hex');
  const timestamp = `${clock().getTime()}000000`;
  const nonce = randomUUID();
  const payload = `${method}\n${path}\n${method === 'GET' ? canonicalQuery : ''}\n${bodyHash}\n${timestamp}\n${nonce}`;
  const signature = createHmac('sha256', credentials.apiSecret).update(payload).digest('hex');
  const response = await requestJson<{ code?: string | number; message?: string; msg?: string; data?: unknown }>(
    http,
    {
      url: `${BASE_URL}${path}${canonicalQuery.length > 0 && method === 'GET' ? `?${canonicalQuery}` : ''}`,
      method,
      headers: {
        'ex-api-key': credentials.apiKey,
        'ex-timestamp': timestamp,
        'ex-nonce': nonce,
        'ex-signature': signature,
        'ex-client-type': 'API',
        'content-type': 'application/json',
      },
      body: method === 'POST' ? bodyText : undefined,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  const record = response as Record<string, unknown> | null;
  if (record !== null && typeof record === 'object' && record.code !== undefined) {
    const code = String(record.code);
    if (code !== '0' && code !== '00000' && code !== '200') {
      const message = optionalString(record.message) ?? optionalString(record.msg) ?? 'LBank rejected the request.';
      if (/auth|sign|key|nonce|timestamp/i.test(message) || ['10001', '10002', '10003', '10004', '10005', '10006'].includes(code)) {
        throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { lbankCode: code } });
      }
      if (/permission|forbidden|not allowed/i.test(message)) {
        throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { lbankCode: code } });
      }
      if (/rate|frequent|limit/i.test(message)) {
        throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
      }
      throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { lbankCode: code } });
    }
  }
  return response as T;
}

function dataRows(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    for (const key of ['positions', 'list', 'trades', 'rows', 'items']) {
      if (Array.isArray(record[key])) return record[key] as Array<Record<string, unknown>>;
    }
    return [record];
  }
  return [];
}

/** LBank API v3 connector, read only. Uses a user API key with read permission. */
export class LbankConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'LBank',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.lbank.com/apidocs/guides/integration',
    icon: 'assets/icons/LBANK.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'LBank uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await lbankRequest(request.http, credentials, 'GET', '/api/v3/account/wallet-balance', {}, null, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'lbank-main', brokerId: BROKER_ID, name: 'LBank account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await lbankRequest<{ data?: unknown }>(
      context.http,
      credentials,
      'GET',
      '/api/v3/account/wallet-balance',
      {},
      null,
      context.clock,
    );
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const account of dataRows(response.data)) {
      for (const row of asArray(account.currencyWalletList) as Array<Record<string, unknown>>) {
        const cash = optionalDecimalValue(row.walletBalance) ?? optionalDecimalValue(row.equity) ?? '0';
        if (Number(cash) === 0) continue;
        output.push({
          accountId,
          brokerId: BROKER_ID,
          currency: requireString(BROKER_ID, row.currency, 'currencyWalletList.currency').toUpperCase(),
          cash,
          buyingPower: optionalDecimalValue(row.availableBalance),
          marketValue: null,
          totalValue: null,
          updatedAt: now,
          fieldNotes: notes({
            cash: 'Reported walletBalance, or equity when walletBalance is absent.',
            buyingPower: 'Reported availableBalance.',
            marketValue: 'LBank wallet balances are quantities without a quote-currency market value.',
            totalValue: 'LBank wallet balances do not return a total account value.',
          }),
        });
      }
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await lbankRequest<{ data?: unknown }>(
      context.http,
      credentials,
      'GET',
      '/api/v3/position/list',
      { category: 'linear' },
      null,
      context.clock,
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of dataRows(response.data)) {
      const status = optionalString(row.positionStatus);
      if (status !== null && status.toUpperCase() === 'CLOSED') continue;
      const qty = optionalDecimalValue(row.qty) ?? optionalDecimalValue(row.size) ?? '0';
      if (Number(qty) === 0) continue;
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const sideText = (optionalString(row.side) ?? '').toLowerCase();
      const averagePrice = optionalDecimalValue(row.avgPrice) ?? optionalDecimalValue(row.avgEntryPrice) ?? optionalDecimalValue(row.openPrice);
      const markPrice = optionalDecimalValue(row.markPrice);
      positions.push({
        id: `${accountId}:${symbol}:${sideText || 'net'}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: optionalString(row.settleCoin) ?? 'USDT',
        quantity: absDecimal(qty),
        side: sideText === 'sell' || sideText === 'short' ? 'short' : 'long',
        price: markPrice,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, absDecimal(qty)),
        marketValue: markPrice === null ? null : multiplyDecimals(markPrice, absDecimal(qty)),
        unrealizedPnl: optionalDecimalValue(row.unrealizedPnl) ?? optionalDecimalValue(row.upl),
        asOf: now,
        fieldNotes: notes({
          currency: 'Reported settleCoin is used; USDT is assumed when absent.',
          costBasis: averagePrice === null ? 'LBank did not return an average or entry price.' : 'Derived as average price × quantity.',
          marketValue: markPrice === null ? 'LBank did not return markPrice.' : 'Derived as markPrice × quantity.',
          unrealizedPnl: 'Reported unrealizedPnl or upl when present.',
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
    const nowMs = context.clock().getTime();
    const fromMs = range.fromMs ?? nowMs - 7 * 86_400_000;
    const toMs = range.toMs ?? nowMs;
    const response = await lbankRequest<{ data?: unknown }>(
      context.http,
      credentials,
      'POST',
      '/api/v3/order/user/trade-history',
      {},
      {
        category: 'spot',
        startTime: fromMs,
        endTime: toMs,
        pageSize: Math.min(limit, 100),
        pageIndex: 1,
      },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of dataRows(response.data)) {
      const id = requireString(
        BROKER_ID,
        row.execId === undefined ? (row.tradeId === undefined ? row.id : String(row.tradeId)) : String(row.execId),
        'trade.execId',
      );
      const symbol = requireString(BROKER_ID, row.symbol, 'trade.symbol');
      const isSell = optionalString(row.side)?.toUpperCase() === 'SELL';
      const quantity = absDecimal(optionalDecimalValue(row.execQty) ?? optionalDecimalValue(row.qty) ?? '0');
      const price = optionalDecimalValue(row.execPrice) ?? optionalDecimalValue(row.price);
      const execValue = optionalDecimalValue(row.execValue);
      const amount =
        execValue !== null
          ? isSell
            ? absDecimal(execValue)
            : subtractDecimals('0', absDecimal(execValue))
          : price === null
            ? null
            : isSell
              ? multiplyDecimals(price, quantity)
              : subtractDecimals('0', multiplyDecimals(price, quantity));
      const rawTime = row.execTime ?? row.tradeTime ?? row.createdTime;
      const tradeDate = isoFromUnix(rawTime, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `lbank-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(row.settleCoin) ?? symbol.split('-')[1] ?? 'USDT',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.execFee) ?? optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `LBank ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          currency: 'Fee asset (settleCoin) is used as the transaction currency; quote currency from the symbol is used when absent.',
          costBasis: 'LBank trades do not report cost basis.',
          amount: 'Derived from execValue when present, otherwise price × quantity, signed by side.',
          fee: 'Reported execFee.',
          settlementDate: 'LBank trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // LBank API keys are deleted by the user in API management.
  }
}

void addDecimals;
