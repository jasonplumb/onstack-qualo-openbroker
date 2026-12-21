import { createHmac } from 'node:crypto';
import { absDecimal, multiplyDecimals } from '../../core/decimal.js';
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
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'GMOCOIN';
const BASE_URL = 'https://api.coin.z.com/private';

type GmocoinCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): GmocoinCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'GMO Coin credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function gmocoinGet<T>(
  http: ConnectorContext['http'],
  credentials: GmocoinCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  clock?: () => Date,
): Promise<T> {
  const timestamp = String((clock?.() ?? new Date()).getTime());
  const signature = createHmac('sha256', credentials.apiSecret).update(`${timestamp}GET${path}`).digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      query,
      headers: {
        'API-KEY': credentials.apiKey,
        'API-TIMESTAMP': timestamp,
        'API-SIGN': signature,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

type GmocoinEnvelope = { status?: number; data?: unknown; messages?: unknown };

function unwrapData(response: GmocoinEnvelope): unknown {
  if (response.status !== 0) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'GMO Coin returned an unsuccessful response.', { brokerId: BROKER_ID });
  }
  return response.data;
}

/** GMO Coin (Japan) private REST connector, read only. Uses a self-serve API key and secret. */
export class GmocoinConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'GMO Coin',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api.coin.z.com/docs/en',
    icon: 'assets/icons/GMOCOIN.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'GMO Coin uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    unwrapData(await gmocoinGet<GmocoinEnvelope>(request.http, credentials, '/v1/account/assets', undefined, request.clock));
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      {
        id: 'gmocoin-main',
        brokerId: BROKER_ID,
        name: 'GMO Coin account',
        type: 'crypto',
        currency: 'JPY',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = unwrapData(await gmocoinGet<GmocoinEnvelope>(context.http, credentials, '/v1/account/assets', undefined, context.clock));
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(data) as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, row.symbol, 'asset.symbol').toUpperCase();
      const amount = optionalDecimalValue(row.amount) ?? '0';
      if (Number(amount) === 0) continue;
      const rate = optionalDecimalValue(row.conversionRate);
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: symbol,
        cash: optionalDecimalValue(row.available) ?? amount,
        buyingPower: optionalDecimalValue(row.available) ?? amount,
        marketValue: null,
        totalValue: rate === null ? amount : multiplyDecimals(amount, rate),
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported available amount in asset units.',
          buyingPower: 'Reported available amount in asset units.',
          marketValue: 'GMO Coin assets endpoint does not return a JPY market value.',
          totalValue: rate === null ? 'Reported amount in asset units.' : 'Derived as amount × conversionRate (JPY).',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances
      .filter((balance) => balance.currency !== 'JPY')
      .map((balance) => ({
        id: `${accountId}:${balance.currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: balance.currency,
        name: balance.currency,
        assetClass: 'crypto' as const,
        currency: 'JPY',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'GMO Coin spot holdings value in JPY.',
          price: 'GMO Coin assets endpoint does not return a price per asset.',
          averagePrice: 'GMO Coin assets endpoint does not return an average cost.',
          costBasis: 'GMO Coin assets endpoint does not return cost basis.',
          marketValue: 'GMO Coin assets endpoint does not return a JPY market value.',
          unrealizedPnl: 'GMO Coin assets endpoint does not return unrealised profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const data = (unwrapData(
      await gmocoinGet<GmocoinEnvelope>(
        context.http,
        credentials,
        '/v1/latestExecutions',
        { page: 1, count: Math.min(limit, 100) },
        context.clock,
      ),
    ) ?? {}) as Record<string, unknown>;
    const rows = asArray(data.list ?? data).filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null);
    const output: Transaction[] = [];
    for (const row of rows) {
      const executionId = requireString(BROKER_ID, row.executionId === undefined ? undefined : String(row.executionId), 'execution.executionId');
      const side = (optionalString(row.side) ?? '').toUpperCase();
      const symbol = optionalString(row.symbol)?.toUpperCase() ?? 'UNKNOWN';
      const size = optionalDecimalValue(row.size);
      const price = optionalDecimalValue(row.price);
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.timestamp, 'execution.timestamp');
      output.push({
        id: `gmocoin-${executionId}`,
        accountId,
        brokerId: BROKER_ID,
        type: side === 'SELL' ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: symbol.includes('_') ? symbol.split('_')[1] ?? 'JPY' : 'JPY',
        quantity: size,
        price,
        costBasis: null,
        amount: size !== null && price !== null ? multiplyDecimals(size, price) : null,
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `GMO Coin ${side} ${symbol}`,
        fieldNotes: notes({
          symbol: 'Reported execution symbol.',
          amount: 'Derived as size × price.',
          costBasis: 'GMO Coin executions do not report cost basis.',
          fee: 'Reported fee; a positive value is taker fee and a negative value is maker rebate.',
          settlementDate: 'GMO Coin spot trades settle immediately.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // GMO Coin API keys are deleted by the user in the member page.
  }
}
