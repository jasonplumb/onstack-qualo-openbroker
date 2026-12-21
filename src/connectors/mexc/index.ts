import { createHmac } from 'node:crypto';
import { absDecimal, addDecimals, subtractDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'MEXC';
const BASE_URL = 'https://api.mexc.com';

type MexcCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): MexcCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'MEXC credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function mexcGet<T>(
  http: ConnectorContext['http'],
  credentials: MexcCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const params: Record<string, string> = { timestamp: String(clock().getTime()), recvWindow: '5000' };
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params[key] = String(value);
  }
  const search = new URLSearchParams();
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (value !== undefined) search.append(key, value);
  }
  const unsigned = search.toString();
  const signature = createHmac('sha256', credentials.apiSecret).update(unsigned).digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}?${unsigned}&signature=${signature}`,
      headers: { 'X-MEXC-APIKEY': credentials.apiKey },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

/** MEXC REST API v3 connector, read only. Uses a user API key with read permission. */
export class MexcConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'MEXC',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.mexc.com/api-docs/spot-v3/overview',
    icon: 'assets/icons/MEXC.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'MEXC uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await mexcGet(request.http, credentials, '/api/v3/account', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'mexc-main', brokerId: BROKER_ID, name: 'MEXC account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await mexcGet<{ balances?: unknown }>(
      context.http,
      credentials,
      '/api/v3/account',
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(response.balances) as Array<Record<string, unknown>>) {
      const free = optionalDecimalValue(row.free) ?? '0';
      const locked = optionalDecimalValue(row.locked) ?? '0';
      const total = addDecimals(free, locked);
      if (Number(total) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.asset, 'balance.asset'),
        cash: total,
        buyingPower: free,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as free + locked.',
          buyingPower: 'Reported free balance.',
          marketValue: 'MEXC balances are asset quantities without a quote-currency market value.',
          totalValue: 'MEXC account does not return a total account value.',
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
        currency: 'MEXC spot holdings use the asset itself as currency.',
        price: 'MEXC account does not return a price per unit.',
        averagePrice: 'MEXC account does not return an average cost.',
        costBasis: 'MEXC account does not return cost basis.',
        marketValue: 'MEXC account does not return a quote-currency market value.',
        unrealizedPnl: 'MEXC account does not return unrealized profit and loss.',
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
    const rows = await mexcGet<unknown>(
      context.http,
      credentials,
      '/api/v3/myTrades',
      {
        symbol,
        limit: Math.min(limit, 100),
        startTime: range.fromMs === null ? undefined : range.fromMs,
        endTime: range.toMs === null ? undefined : range.toMs,
      },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'trade.id');
      const tradeSymbol = requireString(BROKER_ID, row.symbol, 'trade.symbol');
      const isSell = row.isBuyer === false || row.isBuyer === 'false';
      const quantity = absDecimal(optionalDecimalValue(row.qty) ?? '0');
      const price = optionalDecimalValue(row.price);
      const quoteQty = optionalDecimalValue(row.quoteQty);
      const amount =
        quoteQty === null
          ? null
          : isSell
            ? absDecimal(quoteQty)
            : subtractDecimals('0', absDecimal(quoteQty));
      const tradeDate = isoFromUnix(row.time, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `mexc-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol: tradeSymbol,
        name: tradeSymbol,
        currency: optionalString(row.commissionAsset) ?? 'USDT',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.commission),
        tradeDate,
        settlementDate: null,
        description: `MEXC ${isSell ? 'sell' : 'buy'} ${quantity} ${tradeSymbol}`,
        fieldNotes: notes({
          currency: 'Commission asset is used as the transaction currency; quote currency may differ.',
          costBasis: 'MEXC trades do not report cost basis.',
          amount: 'Derived from quoteQty, signed by side.',
          fee: 'Reported commission.',
          settlementDate: 'MEXC trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // MEXC API keys are deleted by the user in API management.
  }
}
