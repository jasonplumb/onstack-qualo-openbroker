import { createHmac } from 'node:crypto';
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
  HttpClient,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  absDecimal,
  addDecimals,
} from '../../core/decimal.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BITFLYER';
const BASE_URL = 'https://api.bitflyer.com';

type BitflyerCredentials = {
  apiKey: string;
  apiSecret: string;
};

function normalizeCredentials(input: Credentials): BitflyerCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'bitFlyer credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function bitflyerPrivateGet<T>(
  http: HttpClient,
  credentials: BitflyerCredentials,
  path: string,
  clock: () => Date,
): Promise<T> {
  const timestamp = String(clock().getTime());
  const method = 'GET';
  const text = `${timestamp}${method}${path}`;
  const sign = createHmac('sha256', credentials.apiSecret).update(text).digest('hex');
  const url = `${BASE_URL}${path}`;
  return requestJson<T>(
    http,
    {
      url,
      headers: {
        'ACCESS-KEY': credentials.apiKey,
        'ACCESS-TIMESTAMP': timestamp,
        'ACCESS-SIGN': sign,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret],
  );
}

interface BitflyerBalance {
  currency_code?: string;
  amount?: number | string;
  available?: number | string;
}

interface BitflyerExecution {
  id?: number;
  child_order_id?: string;
  side?: string;
  price?: number | string;
  size?: number | string;
  exec_date?: string;
  child_order_acceptance_id?: string;
}

export class BitflyerConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'bitFlyer',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api.bitflyer.com/docs/api',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'bitFlyer uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const balances = await bitflyerPrivateGet<BitflyerBalance[]>(request.http, credentials, '/v1/me/getbalance', request.clock);
    if (!Array.isArray(balances)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'bitFlyer returned no balances.', { brokerId: BROKER_ID });
    }
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await bitflyerPrivateGet<BitflyerBalance[]>(context.http, credentials, '/v1/me/getbalance', context.clock);
    return [
      {
        id: 'bitflyer',
        brokerId: BROKER_ID,
        name: 'bitFlyer account',
        type: 'crypto',
        currency: 'JPY',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const balances = await bitflyerPrivateGet<BitflyerBalance[]>(context.http, credentials, '/v1/me/getbalance', context.clock);
    const now = context.clock().toISOString();
    return (Array.isArray(balances) ? balances : []).map((b) => {
      const currency = requireString(BROKER_ID, optionalString(b.currency_code), 'balance.currency_code');
      const amount = optionalDecimalValue(b.amount) ?? '0';
      const available = optionalDecimalValue(b.available) ?? '0';
      return {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: amount,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          marketValue: 'bitFlyer balance endpoints do not return a quote-currency market value.',
          totalValue: 'bitFlyer balance endpoints do not return a total account value.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const balances = await bitflyerPrivateGet<BitflyerBalance[]>(context.http, credentials, '/v1/me/getbalance', context.clock);
    const now = context.clock().toISOString();
    return (Array.isArray(balances) ? balances : []).map((b) => {
      const currency = requireString(BROKER_ID, optionalString(b.currency_code), 'balance.currency_code');
      const amount = optionalDecimalValue(b.amount) ?? '0';
      return {
        id: `${accountId}:${currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: currency,
        name: null,
        assetClass: 'crypto' as const,
        currency: 'JPY',
        quantity: absDecimal(amount),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          name: 'bitFlyer balances do not include an asset name.',
          price: 'bitFlyer balance endpoints do not return a price per unit.',
          averagePrice: 'bitFlyer balance endpoints do not return an average cost.',
          costBasis: 'bitFlyer balance endpoints do not return a cost basis.',
          marketValue: 'bitFlyer balance endpoints do not return a quote-currency market value.',
          unrealizedPnl: 'bitFlyer balance endpoints do not return unrealized profit and loss.',
        }),
      };
    });
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const product = 'BTC_JPY';
    const rows = await bitflyerPrivateGet<BitflyerExecution[]>(
      context.http,
      credentials,
      `/v1/me/getexecutions?product_code=${product}&count=100`,
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(rows) as BitflyerExecution[]) {
      const id = String(row.id ?? requireString(BROKER_ID, row.child_order_id, 'execution.id'));
      const sideRaw = optionalString(row.side)?.toUpperCase();
      const type: 'buy' | 'sell' = sideRaw === 'SELL' ? 'sell' : 'buy';
      const quantity = absDecimal(optionalDecimalValue(row.size) ?? '0');
      const price = optionalDecimalValue(row.price);
      const tradeDate = optionalString(row.exec_date) ?? context.clock().toISOString();
      output.push({
        id: `bitflyer-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: product,
        name: null,
        currency: 'JPY',
        quantity,
        price,
        costBasis: null,
        amount: price === null ? null : type === 'buy' ? `-${price}` : price,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: `bitFlyer ${type} ${quantity} ${product}`,
        fieldNotes: notes({
          name: 'bitFlyer executions do not include an instrument name.',
          costBasis: 'bitFlyer executions do not report cost basis.',
          settlementDate: 'bitFlyer executions do not report a settlement date.',
          fee: 'bitFlyer executions do not report a fee in this mapping.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // bitFlyer API keys are deleted by the user in the account settings.
  }
}
