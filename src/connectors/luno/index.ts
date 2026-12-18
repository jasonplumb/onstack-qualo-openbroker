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

const BROKER_ID = 'LUNO';
const BASE_URL = 'https://api.luno.com';

type LunoCredentials = {
  apiKey: string;
  apiSecret: string;
};

function normalizeCredentials(input: Credentials): LunoCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Luno credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

function authHeader(credentials: LunoCredentials): Record<string, string> {
  const token = Buffer.from(`${credentials.apiKey}:${credentials.apiSecret}`).toString('base64');
  return { Authorization: `Basic ${token}` };
}

async function lunoGet<T>(http: HttpClient, credentials: LunoCredentials, path: string): Promise<T> {
  return requestJson<T>(
    http,
    { url: `${BASE_URL}${path}`, headers: authHeader(credentials) },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret],
  );
}

interface LunoBalance {
  account_id?: string;
  asset?: string;
  balance?: string;
  reserved?: string;
  unconfirmed?: string;
}

interface LunoTransaction {
  row_index?: number;
  timestamp?: number;
  balance?: string;
  available?: string;
  balance_delta?: string;
  available_delta?: string;
  currency?: string;
  description?: string;
}

export class LunoConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Luno',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.luno.com/en/developers/api',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Luno uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const data = await lunoGet<{ balance?: LunoBalance[] }>(request.http, credentials, '/api/1/balance');
    if (!Array.isArray(data?.balance)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Luno returned no balances.', { brokerId: BROKER_ID });
    }
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await lunoGet<{ balance?: LunoBalance[] }>(context.http, credentials, '/api/1/balance');
    return [
      {
        id: 'luno',
        brokerId: BROKER_ID,
        name: 'Luno account',
        type: 'crypto',
        currency: 'ZAR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await lunoGet<{ balance?: LunoBalance[] }>(context.http, credentials, '/api/1/balance');
    const now = context.clock().toISOString();
    return (Array.isArray(data?.balance) ? data.balance : []).map((b) => {
      const currency = requireString(BROKER_ID, optionalString(b.asset), 'balance.asset');
      const balance = optionalDecimalValue(b.balance) ?? '0';
      const reserved = optionalDecimalValue(b.reserved) ?? '0';
      return {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: balance,
        buyingPower: balance,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          marketValue: 'Luno balance endpoint does not return a quote-currency market value.',
          totalValue: 'Luno balance endpoint does not return a total account value.',
          buyingPower: 'Reported total balance is used as buying power.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await lunoGet<{ balance?: LunoBalance[] }>(context.http, credentials, '/api/1/balance');
    const now = context.clock().toISOString();
    return (Array.isArray(data?.balance) ? data.balance : []).map((b) => {
      const currency = requireString(BROKER_ID, optionalString(b.asset), 'balance.asset');
      const balance = optionalDecimalValue(b.balance) ?? '0';
      return {
        id: `${accountId}:${currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: currency,
        name: null,
        assetClass: 'crypto',
        currency: 'ZAR',
        quantity: absDecimal(balance),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          name: 'Luno balances do not include an asset name.',
          price: 'Luno balance endpoint does not return a price per unit.',
          averagePrice: 'Luno balance endpoint does not return an average cost.',
          costBasis: 'Luno balance endpoint does not return a cost basis.',
          marketValue: 'Luno balance endpoint does not return a quote-currency market value.',
          unrealizedPnl: 'Luno balance endpoint does not return unrealized profit and loss.',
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
    const data = await lunoGet<{ transactions?: LunoTransaction[] }>(context.http, credentials, '/api/1/transactions?min_row=0&max_row=100');
    const output: Transaction[] = [];
    for (const row of asArray(data?.transactions) as LunoTransaction[]) {
      const id = String(row.row_index ?? '');
      const currency = optionalString(row.currency) ?? 'ZAR';
      const delta = optionalDecimalValue(row.balance_delta ?? row.available_delta);
      const type: 'buy' | 'sell' | 'deposit' | 'withdrawal' | 'fee' | 'interest' | 'transfer' | 'other' =
        (delta !== null && delta.startsWith('-')) ? 'withdrawal' : 'deposit';
      const tradeDate = row.timestamp !== undefined ? new Date(row.timestamp).toISOString() : context.clock().toISOString();
      output.push({
        id: `luno-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: currency,
        name: null,
        currency,
        quantity: null,
        price: null,
        costBasis: null,
        amount: delta,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: optionalString(row.description),
        fieldNotes: notes({
          quantity: 'Luno transactions do not include a quantity field.',
          price: 'Luno transactions do not include a price field.',
          costBasis: 'Luno transactions do not include cost basis.',
          settlementDate: 'Luno transactions do not report a settlement date.',
          fee: 'Luno transactions do not report a fee.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Luno API keys are deleted by the user in account settings.
  }
}
