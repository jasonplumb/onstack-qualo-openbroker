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

const BROKER_ID = 'BITFLYER';
const BASE_URL = 'https://api.bitflyer.com';

type BitflyerCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BitflyerCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'bitFlyer credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function bitflyerGet<T>(
  http: ConnectorContext['http'],
  credentials: BitflyerCredentials,
  path: string,
  clock: () => Date,
): Promise<T> {
  const timestamp = String(Math.floor(clock().getTime() / 1000));
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}GET${path}`)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: {
        'access-key': credentials.apiKey,
        'access-timestamp': timestamp,
        'access-sign': signature,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

/** bitFlyer connector, read only. Uses a user API key with read permission. */
export class BitflyerConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'bitFlyer',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://lightning.bitflyer.com/docs',
    icon: 'assets/icons/BITFLYER.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'bitFlyer uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitflyerGet<unknown[]>(request.http, credentials, '/v1/me/getbalance', request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitflyer', brokerId: BROKER_ID, name: 'bitFlyer account', type: 'crypto', currency: 'JPY', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await bitflyerGet<Array<{ currency_code?: string; amount?: string | number; available?: string | number }>>(
      context.http,
      credentials,
      '/v1/me/getbalance',
      context.clock,
    );
    const now = context.clock().toISOString();
    return (asArray(rows) as Array<{ currency_code?: string; amount?: string | number; available?: string | number }>)
      .filter((row) => Number(optionalDecimalValue(row.amount) ?? '0') !== 0)
      .map((row) => ({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.currency_code, 'balance.currency_code'),
        cash: optionalDecimalValue(row.amount) ?? '0',
        buyingPower: optionalDecimalValue(row.available),
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported balance amount in asset units.',
          buyingPower: 'Reported available amount in asset units.',
          marketValue: 'bitFlyer getbalance returns asset quantities, not a quote-currency market value.',
          totalValue: 'bitFlyer getbalance does not return a total account value.',
        }),
      }));
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    let rows: Array<Record<string, unknown>>;
    try {
      rows = (await bitflyerGet<Array<Record<string, unknown>>>(
        context.http,
        credentials,
        '/v1/me/getpositions?product_code=FX_BTC_JPY',
        context.clock,
      )) as Array<Record<string, unknown>>;
    } catch (error) {
      if (error instanceof OpenBrokerError && (error.code === 'PERMISSION_DENIED' || error.code === 'NOT_SUPPORTED')) {
        return [];
      }
      throw error;
    }
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const size = optionalDecimalValue(row.size) ?? '0';
      if (Number(size) === 0) continue;
      const symbol = requireString(BROKER_ID, row.product_code, 'position.product_code');
      const side: 'long' | 'short' = optionalString(row.side)?.toUpperCase() === 'SELL' ? 'short' : 'long';
      const price = optionalDecimalValue(row.price);
      const quantity = absDecimal(size);
      positions.push({
        id: `${accountId}:${symbol}:${requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'position.id')}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: 'JPY',
        quantity,
        side,
        price,
        averagePrice: price,
        costBasis: price === null ? null : multiplyDecimals(price, quantity),
        marketValue: null,
        unrealizedPnl: optionalDecimalValue(row.pnl),
        asOf: now,
        fieldNotes: notes({
          price: 'bitFlyer getpositions reports the position price.',
          costBasis: 'Derived as price × size for the crypto margin position.',
          marketValue: 'bitFlyer getpositions does not return a JPY market value.',
          unrealizedPnl: 'Reported pnl.',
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
    normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const rows = await bitflyerGet<Array<Record<string, unknown>>>(
      context.http,
      credentials,
      '/v1/me/getexecutions',
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'execution.id');
      const symbol = requireString(BROKER_ID, row.product_code, 'execution.product_code');
      const isSell = optionalString(row.side)?.toUpperCase() === 'SELL';
      const quantity = absDecimal(optionalDecimalValue(row.size) ?? '0');
      const price = optionalDecimalValue(row.price);
      const amount =
        price === null
          ? null
          : isSell
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      output.push({
        id: `bitflyer-exec-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: 'JPY',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.commission),
        tradeDate: requireIsoTimestamp(BROKER_ID, row.exec_date, 'execution.exec_date'),
        settlementDate: null,
        description: `bitFlyer ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          currency: 'bitFlyer executions in this mapping are JPY markets.',
          costBasis: 'bitFlyer executions do not report cost basis.',
          amount: 'Derived as price × size, signed by side.',
          fee: 'Reported commission.',
          settlementDate: 'bitFlyer executions do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // bitFlyer API keys are deleted by the user in the account settings.
  }
}
