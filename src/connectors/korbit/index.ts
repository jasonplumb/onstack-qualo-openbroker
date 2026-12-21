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

const BROKER_ID = 'KORBIT';
const BASE_URL = 'https://api.digitalx.miraeasset.com';

type KorbitCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): KorbitCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Korbit credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function korbitGet<T>(
  http: ConnectorContext['http'],
  credentials: KorbitCredentials,
  path: string,
  params: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.append(key, String(value));
  }
  search.append('timestamp', String(clock().getTime()));
  const signature = createHmac('sha256', credentials.apiSecret).update(search.toString()).digest('hex');
  search.append('signature', signature);
  const response = await requestJson<{ success?: boolean; message?: string; data?: unknown }>(
    http,
    {
      url: `${BASE_URL}${path}?${search.toString()}`,
      headers: { 'X-KAPI-KEY': credentials.apiKey },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Korbit returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.success === false) {
    const message = optionalString(response.message) ?? 'Korbit rejected the request.';
    if (/auth|key|signature|timestamp|window|invalid api/i.test(message)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID });
    }
    if (/permission|not allowed|forbidden/i.test(message)) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID });
    }
    if (/rate limit|too many/i.test(message)) {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID });
  }
  return response.data as T;
}

/** Korbit (Digital X, Mirae Asset) REST API v2 connector, read only. Uses a user API key with read permission. */
export class KorbitConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Korbit (Digital X)',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.korbit.co.kr/',
    icon: 'assets/icons/KORBIT.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Korbit uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await korbitGet(request.http, credentials, '/v2/balance', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'korbit-main', brokerId: BROKER_ID, name: 'Korbit account', type: 'crypto', currency: 'KRW', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await korbitGet<unknown>(context.http, credentials, '/v2/balance', {}, context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const balance = optionalDecimalValue(row.balance) ?? '0';
      if (Number(balance) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.currency, 'balance.currency').toUpperCase(),
        cash: balance,
        buyingPower: optionalDecimalValue(row.available),
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported balance, defined by the docs as available + tradeInUse + withdrawalInUse.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Korbit balances are asset quantities without a quote-currency market value.',
          totalValue: 'Korbit balances do not return a total account value.',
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
        currency: 'Korbit spot holdings use the asset itself as currency.',
        price: 'Korbit balance endpoint does not return a price per unit.',
        averagePrice: 'Korbit balance endpoint does not return an average cost.',
        costBasis: 'Korbit balance endpoint does not return cost basis.',
        marketValue: 'Korbit balance endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'Korbit balance endpoint does not return unrealized profit and loss.',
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
    const rows = await korbitGet<unknown>(
      context.http,
      credentials,
      '/v2/myTrades',
      {
        symbol,
        limit: Math.min(limit, 1000),
        startTime: range.fromMs === null ? undefined : range.fromMs,
        endTime: range.toMs === null ? undefined : range.toMs,
      },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const tradeId = requireString(BROKER_ID, row.tradeId === undefined ? undefined : String(row.tradeId), 'trade.tradeId');
      const tradeSymbol = requireString(BROKER_ID, row.symbol, 'trade.symbol');
      const isSell = optionalString(row.side)?.toLowerCase() === 'sell';
      const quantity = absDecimal(optionalDecimalValue(row.qty) ?? '0');
      const price = optionalDecimalValue(row.price);
      const reportedAmount = optionalDecimalValue(row.amt);
      const amount =
        reportedAmount !== null
          ? isSell
            ? absDecimal(reportedAmount)
            : subtractDecimals('0', absDecimal(reportedAmount))
          : price === null
            ? null
            : isSell
              ? multiplyDecimals(price, quantity)
              : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate = isoFromUnix(row.tradedAt, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `korbit-trade-${tradeId}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol: tradeSymbol.toUpperCase(),
        name: tradeSymbol.toUpperCase(),
        currency: (optionalString(row.feeCurrency) ?? tradeSymbol.split('_')[1] ?? 'krw').toUpperCase(),
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.feeQty),
        tradeDate,
        settlementDate: null,
        description: `Korbit ${isSell ? 'sell' : 'buy'} ${quantity} ${tradeSymbol.toUpperCase()}`,
        fieldNotes: notes({
          currency: 'Fee currency is used as the transaction currency; quote currency from the pair is used when absent.',
          costBasis: 'Korbit trades do not report cost basis.',
          amount: 'Reported amt when present, otherwise derived as price × qty, signed by side.',
          fee: 'Reported feeQty.',
          settlementDate: 'Korbit trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Korbit API keys are deleted by the user in the Developers portal.
  }
}
