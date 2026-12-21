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
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BYBIT';
const BASE_URL = 'https://api.bybit.com';
const RECV_WINDOW = '5000';

type BybitCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BybitCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bybit credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function bybitGet<T>(
  http: ConnectorContext['http'],
  credentials: BybitCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const queryString = search.toString();
  const timestamp = String(clock().getTime());
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}${credentials.apiKey}${RECV_WINDOW}${queryString}`)
    .digest('hex');
  const response = await requestJson<{ retCode?: number; retMsg?: string; result?: T }>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: {
        'x-bapi-api-key': credentials.apiKey,
        'x-bapi-timestamp': timestamp,
        'x-bapi-recv-window': RECV_WINDOW,
        'x-bapi-sign': signature,
        accept: 'application/json',
      },
      query,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Bybit returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.retCode !== undefined && response.retCode !== 0) {
    const message = optionalString(response.retMsg) ?? 'Bybit rejected the request.';
    if ([10003, 10004, 10005, 33004].includes(response.retCode)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { bybitCode: response.retCode } });
    }
    if (response.retCode === 10010) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { bybitCode: response.retCode } });
    }
    if (response.retCode === 10006) {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { bybitCode: response.retCode } });
  }
  return (response.result ?? {}) as T;
}

/** Bybit v5 connector, read only. Uses a user API key with read-only permission. */
export class BybitConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bybit',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://bybit-exchange.github.io/docs/v5/intro',
    icon: 'assets/icons/BYBIT.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bybit uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bybitGet(request.http, credentials, '/v5/account/wallet-balance', { accountType: 'UNIFIED' }, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bybit-unified', brokerId: BROKER_ID, name: 'Bybit Unified Trading account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const result = await bybitGet<{
      list?: Array<{
        totalEquity?: string;
        totalAvailableBalance?: string;
        coin?: Array<{ coin?: string; walletBalance?: string; availableToWithdraw?: string; usdValue?: string }>;
      }>;
    }>(context.http, credentials, '/v5/account/wallet-balance', { accountType: 'UNIFIED' }, context.clock);
    const account = asArray(result.list)[0] as
      | { totalEquity?: string; totalAvailableBalance?: string; coin?: Array<Record<string, unknown>> }
      | undefined;
    if (account === undefined) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Bybit returned no wallet balance.', { brokerId: BROKER_ID });
    }
    const now = context.clock().toISOString();
    const coins = asArray(account.coin) as Array<{
      coin?: string;
      walletBalance?: string;
      availableToWithdraw?: string;
      usdValue?: string;
    }>;
    return coins
      .filter((coin) => Number(optionalDecimalValue(coin.walletBalance) ?? '0') !== 0)
      .map((coin) => ({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, coin.coin, 'balance.coin'),
        cash: optionalDecimalValue(coin.walletBalance) ?? '0',
        buyingPower: optionalDecimalValue(coin.availableToWithdraw),
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported walletBalance in coin units.',
          buyingPower: 'Reported availableToWithdraw in coin units.',
          marketValue: 'Bybit returns usdValue per coin but not a per-coin market value in this mapping.',
          totalValue: 'Bybit totalEquity is reported at account level, not per coin.',
        }),
      }));
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const result = await bybitGet<{
      list?: Array<{
        symbol?: string;
        side?: string;
        size?: string;
        avgPrice?: string;
        markPrice?: string;
        unrealisedPnl?: string;
        positionValue?: string;
        sessionAvgPrice?: string;
      }>;
    }>(context.http, credentials, '/v5/position/list', { category: 'linear', settleCoin: 'USDT' }, context.clock);
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(result.list) as Array<{
      symbol?: string;
      side?: string;
      size?: string;
      avgPrice?: string;
      markPrice?: string;
      unrealisedPnl?: string;
      positionValue?: string;
    }>) {
      const rawSize = optionalDecimalValue(row.size) ?? '0';
      if (Number(rawSize) === 0) continue;
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const quantity = absDecimal(rawSize);
      const averagePrice = optionalDecimalValue(row.avgPrice);
      const side: 'long' | 'short' = optionalString(row.side)?.toLowerCase() === 'sell' ? 'short' : 'long';
      positions.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: 'USDT',
        quantity,
        side,
        price: optionalDecimalValue(row.markPrice),
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: optionalDecimalValue(row.positionValue),
        unrealizedPnl: optionalDecimalValue(row.unrealisedPnl),
        asOf: now,
        fieldNotes: notes({
          currency: 'Bybit linear positions settle in USDT.',
          costBasis: averagePrice === null ? 'Bybit did not return avgPrice.' : 'Derived as avgPrice × size.',
          marketValue: 'Reported positionValue in USDT.',
          unrealizedPnl: 'Reported unrealisedPnl.',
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
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const result = await bybitGet<{
        list?: Array<Record<string, unknown>>;
        nextPageCursor?: string;
      }>(
        context.http,
        credentials,
        '/v5/execution/list',
        { category: 'linear', limit: 100, cursor },
        context.clock,
      );
      const rows = asArray(result.list) as Array<Record<string, unknown>>;
      for (const row of rows) {
        const execId = requireString(BROKER_ID, row.execId === undefined ? undefined : String(row.execId), 'execution.execId');
        const symbol = requireString(BROKER_ID, row.symbol, 'execution.symbol');
        const isSell = optionalString(row.side)?.toLowerCase() === 'sell';
        const quantity = absDecimal(optionalDecimalValue(row.execQty) ?? '0');
        const price = optionalDecimalValue(row.execPrice);
        const amount =
          price === null
            ? null
            : isSell
              ? multiplyDecimals(price, quantity)
              : subtractDecimals('0', multiplyDecimals(price, quantity));
        const tradeDate = isoFromUnix(row.execTime, 'ms') ?? context.clock().toISOString();
        output.push({
          id: `bybit-exec-${execId}`,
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
          fee: optionalDecimalValue(row.execFee),
          tradeDate,
          settlementDate: null,
          description: `Bybit ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
          fieldNotes: notes({
            currency: 'Bybit linear executions settle in USDT unless feeCurrency is reported.',
            costBasis: 'Bybit executions do not report cost basis.',
            amount: 'Derived as price × quantity, signed by side.',
            fee: 'Reported execFee.',
            settlementDate: 'Bybit executions do not report a settlement date.',
          }),
        });
      }
      const next = optionalString(result.nextPageCursor);
      if (next === null || rows.length === 0) break;
      cursor = next;
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bybit API keys are deleted by the user in API management.
  }
}
