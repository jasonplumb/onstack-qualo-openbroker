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

const BROKER_ID = 'VALR';
const BASE_URL = 'https://api.valr.com';

type ValrCredentials = {
  apiKey: string;
  apiSecret: string;
};

function normalizeCredentials(input: Credentials): ValrCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'VALR credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function valrPrivateGet<T>(http: HttpClient, credentials: ValrCredentials, path: string, clock: () => Date): Promise<T> {
  const timestamp = String(clock().getTime());
  const signature = createHmac('sha512', credentials.apiSecret)
    .update(`${timestamp}GET${path}`)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: {
        'X-VALR-API-KEY': credentials.apiKey,
        'X-VALR-SIGNATURE': signature,
        'X-VALR-TIMESTAMP': timestamp,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret],
  );
}

interface ValrBalance {
  currency?: string;
  available?: string;
  reserved?: string;
  total?: string;
}

interface ValrTrade {
  id?: string;
  currencyPair?: string;
  side?: string;
  price?: string;
  quantity?: string;
  fee?: string;
  feeCurrency?: string;
  tradedAt?: string;
}

export class ValrConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'VALR',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.valr.com/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'VALR uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const balances = await valrPrivateGet<ValrBalance[]>(request.http, credentials, '/v1/account/balances', request.clock);
    if (!Array.isArray(balances)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'VALR returned no balances.', { brokerId: BROKER_ID });
    }
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await valrPrivateGet<ValrBalance[]>(context.http, credentials, '/v1/account/balances', context.clock);
    return [
      {
        id: 'valr',
        brokerId: BROKER_ID,
        name: 'VALR account',
        type: 'crypto',
        currency: 'ZAR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const balances = await valrPrivateGet<ValrBalance[]>(context.http, credentials, '/v1/account/balances', context.clock);
    const now = context.clock().toISOString();
    return (Array.isArray(balances) ? balances : []).map((b) => {
      const currency = requireString(BROKER_ID, optionalString(b.currency), 'balance.currency');
      const available = optionalDecimalValue(b.available) ?? '0';
      const total = optionalDecimalValue(b.total) ?? available;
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
          marketValue: 'VALR balance endpoint does not return a quote-currency market value.',
          totalValue: 'VALR balance endpoint does not return a total account value.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const balances = await valrPrivateGet<ValrBalance[]>(context.http, credentials, '/v1/account/balances', context.clock);
    const now = context.clock().toISOString();
    return (Array.isArray(balances) ? balances : []).map((b) => {
      const currency = requireString(BROKER_ID, optionalString(b.currency), 'balance.currency');
      const total = optionalDecimalValue(b.total ?? b.available) ?? '0';
      return {
        id: `${accountId}:${currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: currency,
        name: null,
        assetClass: 'crypto',
        currency: 'ZAR',
        quantity: absDecimal(total),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          name: 'VALR balances do not include an asset name.',
          price: 'VALR balance endpoint does not return a price per unit.',
          averagePrice: 'VALR balance endpoint does not return an average cost.',
          costBasis: 'VALR balance endpoint does not return a cost basis.',
          marketValue: 'VALR balance endpoint does not return a quote-currency market value.',
          unrealizedPnl: 'VALR balance endpoint does not return unrealized profit and loss.',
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
    const data = await valrPrivateGet<ValrTrade[]>(context.http, credentials, '/v1/account/tradehistory?limit=100', context.clock);
    const output: Transaction[] = [];
    for (const row of asArray(data) as ValrTrade[]) {
      const id = requireString(BROKER_ID, optionalString(row.id), 'trade.id');
      const sideRaw = optionalString(row.side)?.toUpperCase();
      const type: 'buy' | 'sell' = sideRaw === 'SELL' ? 'sell' : 'buy';
      const quantity = absDecimal(optionalDecimalValue(row.quantity) ?? '0');
      const price = optionalDecimalValue(row.price);
      const tradeDate = optionalString(row.tradedAt) ?? context.clock().toISOString();
      const fee = optionalDecimalValue(row.fee);
      output.push({
        id: `valr-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: optionalString(row.currencyPair),
        name: null,
        currency: 'ZAR',
        quantity,
        price,
        costBasis: null,
        amount: price === null ? null : type === 'buy' ? `-${price}` : price,
        fee,
        tradeDate,
        settlementDate: null,
        description: `VALR ${type} ${quantity} ${row.currencyPair ?? ''}`.trim(),
        fieldNotes: notes({
          name: 'VALR trades do not include an instrument name.',
          costBasis: 'VALR trades do not report cost basis.',
          amount: 'Derived as price (signed by side).',
          settlementDate: 'VALR trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // VALR API keys are deleted by the user in account settings.
  }
}
