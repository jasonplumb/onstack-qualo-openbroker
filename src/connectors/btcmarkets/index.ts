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
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BTC_MARKETS';
const BASE_URL = 'https://api.btcmarkets.net';

type BtcMarketsCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BtcMarketsCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'BTC Markets credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function btcMarketsGet<T>(
  http: ConnectorContext['http'],
  credentials: BtcMarketsCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const queryString = search.toString();
  const fullPath = `${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const timestamp = String(clock().getTime());
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}GET${fullPath}${''}`)
    .digest('base64');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${fullPath}`,
      headers: {
        'bm-auth-apikey': credentials.apiKey,
        'bm-auth-timestamp': timestamp,
        'bm-auth-signature': signature,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

/** BTC Markets REST API v3 connector, read only. Uses a user API key with read permission. */
export class BtcMarketsConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'BTC Markets',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.btcmarkets.net/',
    icon: 'assets/icons/BTC_MARKETS.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'BTC Markets uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await btcMarketsGet<unknown>(request.http, credentials, '/v3/balances', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'btc-markets', brokerId: BROKER_ID, name: 'BTC Markets account', type: 'crypto', currency: 'AUD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await btcMarketsGet<unknown>(context.http, credentials, '/v3/balances', {}, context.clock);
    const list = Array.isArray(rows)
      ? (rows as Array<Record<string, unknown>>)
      : (asArray((rows as Record<string, unknown>)?.data) as Array<Record<string, unknown>>);
    const now = context.clock().toISOString();
    return list
      .filter((row) => Number(optionalDecimalValue(row.balance) ?? '0') !== 0)
      .map((row) => ({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.assetName, 'balance.assetName'),
        cash: optionalDecimalValue(row.balance) ?? '0',
        buyingPower: optionalDecimalValue(row.available),
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported balance in asset units.',
          buyingPower: 'Reported available balance in asset units.',
          marketValue: 'BTC Markets balances are asset quantities without a quote-currency market value.',
          totalValue: 'BTC Markets balances do not return a total account value.',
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
        currency: 'BTC Markets returns spot asset quantities; the asset itself is used as currency.',
        price: 'BTC Markets balance endpoint does not return a price per unit.',
        averagePrice: 'BTC Markets balance endpoint does not return an average cost.',
        costBasis: 'BTC Markets balance endpoint does not return cost basis.',
        marketValue: 'BTC Markets balance endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'BTC Markets balance endpoint does not return unrealized profit and loss.',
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
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];
    let before: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const response = await btcMarketsGet<{ data?: Array<Record<string, unknown>> }>(
        context.http,
        credentials,
        '/v3/trades',
        {
          before,
          after: range.fromMs === null ? undefined : range.fromMs,
          limit: 100,
        },
        context.clock,
      );
      const rows = asArray(response.data) as Array<Record<string, unknown>>;
      for (const row of rows) {
        const tradeId = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'trade.id');
        const marketId = requireString(BROKER_ID, row.marketId, 'trade.marketId');
        const isSell = optionalString(row.side)?.toLowerCase() === 'sell' || optionalString(row.side)?.toLowerCase() === 'ask';
        const quantity = absDecimal(optionalDecimalValue(row.amount) ?? '0');
        const price = optionalDecimalValue(row.price);
        const amount =
          price === null
            ? null
            : isSell
              ? multiplyDecimals(price, quantity)
              : subtractDecimals('0', multiplyDecimals(price, quantity));
        const rawTime = row.creationTime;
        const tradeDate =
          (typeof rawTime === 'number' || (typeof rawTime === 'string' && /^\d+$/.test(rawTime.trim()))
            ? isoFromUnix(rawTime, 'ms')
            : requireIsoTimestamp(BROKER_ID, rawTime, 'trade.creationTime')) ?? context.clock().toISOString();
        output.push({
          id: `btcmarkets-trade-${tradeId}`,
          accountId,
          brokerId: BROKER_ID,
          type: isSell ? 'sell' : 'buy',
          status: 'settled',
          symbol: marketId,
          name: marketId,
          currency: optionalString(row.feeCurrency) ?? marketId.split('-')[0] ?? 'AUD',
          quantity,
          price,
          costBasis: null,
          amount,
          fee: optionalDecimalValue(row.fee),
          tradeDate,
          settlementDate: null,
          description: `BTC Markets ${isSell ? 'sell' : 'buy'} ${quantity} ${marketId}`,
          fieldNotes: notes({
            currency: 'Fee currency is used as the transaction currency; market quote currency may differ.',
            costBasis: 'BTC Markets trades do not report cost basis.',
            amount: 'Derived as price × amount, signed by side.',
            fee: 'Reported fee.',
            settlementDate: 'BTC Markets trades do not report a settlement date.',
          }),
        });
      }
      const last = rows[rows.length - 1];
      const next = optionalString(last?.id === undefined ? undefined : String(last.id));
      if (next === null || rows.length < 100) break;
      before = next;
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // BTC Markets API keys are deleted by the user in API settings.
  }
}
