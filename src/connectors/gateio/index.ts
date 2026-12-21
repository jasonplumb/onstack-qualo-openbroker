import { createHash, createHmac } from 'node:crypto';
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

const BROKER_ID = 'GATEIO';
const BASE_URL = 'https://api.gateio.ws';

type GateCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): GateCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Gate.io credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function gateGet<T>(
  http: ConnectorContext['http'],
  credentials: GateCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const suffix = search.toString();
  const timestamp = String(Math.floor(clock().getTime() / 1000));
  const bodyHash = createHash('sha512').update('').digest('hex');
  const signature = createHmac('sha512', credentials.apiSecret)
    .update(`${timestamp}\nGET\n${path}\n${suffix}\n${bodyHash}`)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}${suffix.length > 0 ? `?${suffix}` : ''}`,
      headers: {
        KEY: credentials.apiKey,
        Timestamp: timestamp,
        SIGN: signature,
        Accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

/** Gate.io API v4 connector, read only. Uses a user API key with read permission. */
export class GateioConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Gate.io',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.gate.io/docs/developers/apiv4/en/',
    icon: 'assets/icons/GATEIO.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Gate.io uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await gateGet(request.http, credentials, '/api/v4/spot/accounts', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'gateio-main', brokerId: BROKER_ID, name: 'Gate.io account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await gateGet<Array<Record<string, unknown>>>(
      context.http,
      credentials,
      '/api/v4/spot/accounts',
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const available = optionalDecimalValue(row.available) ?? '0';
      const locked = optionalDecimalValue(row.locked) ?? '0';
      const total = addDecimals(available, locked);
      if (Number(total) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.currency, 'spot_account.currency'),
        cash: total,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as available + locked.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Gate.io spot accounts are asset quantities without a quote-currency market value.',
          totalValue: 'Gate.io spot accounts do not return a total account value.',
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
        currency: 'Gate.io spot holdings use the asset itself as currency.',
        price: 'Gate.io spot accounts do not return a price per unit.',
        averagePrice: 'Gate.io spot accounts do not return an average cost.',
        costBasis: 'Gate.io spot accounts do not return cost basis.',
        marketValue: 'Gate.io spot accounts do not return a quote-currency market value.',
        unrealizedPnl: 'Gate.io spot accounts do not return unrealized profit and loss.',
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
    const rows = await gateGet<Array<Record<string, unknown>>>(
      context.http,
      credentials,
      '/api/v4/spot/my_trades',
      {
        currency_pair: optionalString(context.credentials.symbol) ?? undefined,
        limit: Math.min(limit, 100),
        from: range.fromMs === null ? undefined : Math.floor(range.fromMs / 1000),
        to: range.toMs === null ? undefined : Math.floor(range.toMs / 1000),
      },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const tradeId = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'trade.id');
      const symbol = requireString(BROKER_ID, row.currency_pair, 'trade.currency_pair');
      const isSell = optionalString(row.side)?.toLowerCase() === 'sell';
      const quantity = absDecimal(optionalDecimalValue(row.amount) ?? '0');
      const price = optionalDecimalValue(row.price);
      const amount =
        price === null
          ? null
          : isSell
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate =
        isoFromUnix(row.create_time_ms, 'ms') ??
        isoFromUnix(row.create_time, 's') ??
        context.clock().toISOString();
      output.push({
        id: `gateio-trade-${tradeId}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(row.fee_currency) ?? 'USDT',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `Gate.io ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          currency: 'Fee currency is used as the transaction currency; quote currency may differ.',
          costBasis: 'Gate.io trades do not report cost basis.',
          amount: 'Derived as price × amount, signed by side.',
          fee: 'Reported fee.',
          settlementDate: 'Gate.io trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Gate.io API keys are deleted by the user in API management.
  }
}
