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

const BROKER_ID = 'BTC_MARKETS';
const BASE_URL = 'https://api.btcmarkets.net';

type BtcMarketsCredentials = {
  apiKey: string;
  apiSecret: string;
};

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

async function btcMarketsPrivateGet<T>(http: HttpClient, credentials: BtcMarketsCredentials, path: string, clock: () => Date): Promise<T> {
  const timestamp = String(clock().getTime());
  const message = `${path}${timestamp}`;
  const signature = createHmac('sha512', Buffer.from(credentials.apiSecret, 'base64'))
    .update(message)
    .digest('base64');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: {
        'BM-AUTH-APIKEY': credentials.apiKey,
        'BM-AUTH-TIMESTAMP': timestamp,
        'BM-AUTH-SIGNATURE': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret],
  );
}

interface BtcMarketsAccount {
  id?: string;
  status?: string;
  accountType?: string;
  baseCurrency?: string;
}

interface BtcMarketsBalance {
  assetName?: string;
  balance?: string;
  available?: string;
  locked?: string;
}

interface BtcMarketsTrade {
  id?: string;
  marketId?: string;
  side?: string;
  price?: string;
  amount?: string;
  fee?: string;
  creationTime?: string;
}

export class BtcMarketsConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'BTC Markets',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.btcmarkets.net/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'BTC Markets uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const accounts = await btcMarketsPrivateGet<BtcMarketsAccount[]>(request.http, credentials, '/v3/accounts', request.clock);
    if (!Array.isArray(accounts)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'BTC Markets returned no accounts.', { brokerId: BROKER_ID });
    }
    return { status: 'connected', credentials, accountCount: accounts.length || 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const accounts = await btcMarketsPrivateGet<BtcMarketsAccount[]>(context.http, credentials, '/v3/accounts', context.clock);
    const rows = Array.isArray(accounts) ? accounts : [];
    if (rows.length === 0) {
      return [
        {
          id: 'btcmarkets',
          brokerId: BROKER_ID,
          name: 'BTC Markets account',
          type: 'crypto',
          currency: 'AUD',
          isDemo: false,
          status: 'active',
        },
      ];
    }
    return rows.map((a) => ({
      id: requireString(BROKER_ID, optionalString(a.id), 'account.id'),
      brokerId: BROKER_ID,
      name: 'BTC Markets account',
      type: 'crypto',
      currency: optionalString(a.baseCurrency) ?? 'AUD',
      isDemo: false,
      status: 'active',
    }));
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const balances = await btcMarketsPrivateGet<BtcMarketsBalance[]>(context.http, credentials, `/v3/accounts/${encodeURIComponent(accountId)}/balances`, context.clock);
    const now = context.clock().toISOString();
    return (Array.isArray(balances) ? balances : []).map((b) => {
      const currency = requireString(BROKER_ID, optionalString(b.assetName), 'balance.assetName');
      const total = optionalDecimalValue(b.balance) ?? '0';
      const available = optionalDecimalValue(b.available) ?? '0';
      return {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: total,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          marketValue: 'BTC Markets balance endpoint does not return a quote-currency market value.',
          totalValue: 'BTC Markets balance endpoint does not return a total account value.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const balances = await btcMarketsPrivateGet<BtcMarketsBalance[]>(context.http, credentials, `/v3/accounts/${encodeURIComponent(accountId)}/balances`, context.clock);
    const now = context.clock().toISOString();
    return (Array.isArray(balances) ? balances : []).map((b) => {
      const currency = requireString(BROKER_ID, optionalString(b.assetName), 'balance.assetName');
      const total = optionalDecimalValue(b.balance) ?? '0';
      return {
        id: `${accountId}:${currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: currency,
        name: null,
        assetClass: 'crypto',
        currency: 'AUD',
        quantity: absDecimal(total),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          name: 'BTC Markets balances do not include an asset name.',
          price: 'BTC Markets balance endpoint does not return a price per unit.',
          averagePrice: 'BTC Markets balance endpoint does not return an average cost.',
          costBasis: 'BTC Markets balance endpoint does not return a cost basis.',
          marketValue: 'BTC Markets balance endpoint does not return a quote-currency market value.',
          unrealizedPnl: 'BTC Markets balance endpoint does not return unrealized profit and loss.',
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
    const data = await btcMarketsPrivateGet<BtcMarketsTrade[]>(context.http, credentials, `/v3/accounts/${encodeURIComponent(accountId)}/trades?limit=100`, context.clock);
    const output: Transaction[] = [];
    for (const row of asArray(data) as BtcMarketsTrade[]) {
      const id = requireString(BROKER_ID, optionalString(row.id), 'trade.id');
      const sideRaw = optionalString(row.side)?.toUpperCase();
      const type: 'buy' | 'sell' = sideRaw === 'SELL' || sideRaw === 'ASK' ? 'sell' : 'buy';
      const quantity = absDecimal(optionalDecimalValue(row.amount) ?? '0');
      const price = optionalDecimalValue(row.price);
      const tradeDate = optionalString(row.creationTime) ?? context.clock().toISOString();
      const fee = optionalDecimalValue(row.fee);
      output.push({
        id: `btcmarkets-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: optionalString(row.marketId),
        name: null,
        currency: 'AUD',
        quantity,
        price,
        costBasis: null,
        amount: price === null ? null : type === 'buy' ? `-${price}` : price,
        fee,
        tradeDate,
        settlementDate: null,
        description: `BTC Markets ${type} ${quantity} ${row.marketId ?? ''}`.trim(),
        fieldNotes: notes({
          name: 'BTC Markets trades do not include an instrument name.',
          costBasis: 'BTC Markets trades do not report cost basis.',
          amount: 'Derived as price (signed by side).',
          settlementDate: 'BTC Markets trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // BTC Markets API keys are deleted by the user in account settings.
  }
}
