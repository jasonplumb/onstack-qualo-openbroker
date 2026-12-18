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

const BROKER_ID = 'SHAKEPAY';
const BASE_URL = 'https://api.shakepay.com';

type ShakepayCredentials = {
  apiToken: string;
};

function normalizeCredentials(input: Credentials): ShakepayCredentials {
  const apiToken = typeof input.apiToken === 'string' ? input.apiToken.trim() : '';
  if (apiToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Shakepay credentials require apiToken.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiToken };
}

interface ShakepayWallet {
  currency?: string;
  balance?: number | string;
  cadValue?: number | string;
}

interface ShakepayTransaction {
  id?: string;
  timestamp?: string;
  description?: string;
  amount?: number | string;
  amountInCad?: number | string;
  currency?: string;
  type?: string;
  status?: string;
}

async function shakepayGet<T>(
  http: HttpClient,
  credentials: ShakepayCredentials,
  path: string,
  params?: Record<string, string | number | undefined>,
): Promise<T> {
  const query = new URLSearchParams();
  if (params !== undefined) {
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue;
      query.set(key, String(value));
    }
  }
  const queryString = query.toString();
  const url = `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  return requestJson<T>(
    http,
    { url, headers: { Authorization: `Bearer ${credentials.apiToken}` } },
    BROKER_ID,
    [credentials.apiToken],
  );
}

export class ShakepayConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Shakepay',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.shakepay.dev',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Shakepay uses an API token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const wallets = await shakepayGet<ShakepayWallet[]>(request.http, credentials, '/v1/wallets');
    if (!Array.isArray(wallets)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Shakepay returned no wallets.', { brokerId: BROKER_ID });
    }
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await shakepayGet<ShakepayWallet[]>(context.http, credentials, '/v1/wallets');
    return [
      {
        id: 'shakepay',
        brokerId: BROKER_ID,
        name: 'Shakepay account',
        type: 'crypto',
        currency: 'CAD',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const wallets = await shakepayGet<ShakepayWallet[]>(context.http, credentials, '/v1/wallets');
    const now = context.clock().toISOString();
    return (Array.isArray(wallets) ? wallets : []).map((wallet) => {
      const currency = requireString(BROKER_ID, optionalString(wallet.currency), 'wallet.currency');
      const balance = optionalDecimalValue(wallet.balance) ?? '0';
      const cadValue = optionalDecimalValue(wallet.cadValue);
      return {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: balance,
        buyingPower: balance,
        marketValue: cadValue,
        totalValue: cadValue,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported wallet balance in asset units.',
          buyingPower: 'Shakepay wallet balance is used as buying power.',
          marketValue: cadValue === null ? 'Shakepay did not report a CAD value.' : 'Reported CAD equivalent of the wallet.',
          totalValue: cadValue === null ? 'Shakepay did not report a total value.' : 'Reported CAD equivalent of the wallet.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const wallets = await shakepayGet<ShakepayWallet[]>(context.http, credentials, '/v1/wallets');
    const now = context.clock().toISOString();
    return (Array.isArray(wallets) ? wallets : []).map((wallet) => {
      const currency = requireString(BROKER_ID, optionalString(wallet.currency), 'wallet.currency');
      const balance = optionalDecimalValue(wallet.balance) ?? '0';
      const cadValue = optionalDecimalValue(wallet.cadValue);
      return {
        id: `${accountId}:${currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: currency,
        name: null,
        assetClass: 'crypto',
        currency: 'CAD',
        quantity: balance,
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: cadValue,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          name: 'Shakepay wallets do not include an asset name.',
          price: 'Shakepay wallet endpoints do not return a price per unit.',
          averagePrice: 'Shakepay wallet endpoints do not return an average cost.',
          costBasis: 'Shakepay wallet endpoints do not return a cost basis.',
          unrealizedPnl: 'Shakepay wallet endpoints do not return unrealized profit and loss.',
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
    const wallets = await shakepayGet<ShakepayWallet[]>(context.http, credentials, '/v1/wallets');
    const currencies = Array.from(
      new Set((Array.isArray(wallets) ? wallets : []).map((w) => optionalString(w.currency)).filter((v): v is string => v !== null)),
    );
    const output: Transaction[] = [];
    for (const currency of currencies) {
      const rows = await shakepayGet<ShakepayTransaction[]>(context.http, credentials, '/v1/transactions', {
        currency,
        from: range.fromMs === null ? undefined : new Date(range.fromMs).toISOString(),
        to: range.toMs === null ? undefined : new Date(range.toMs).toISOString(),
        limit: 1000,
      });
      for (const row of asArray(rows) as ShakepayTransaction[]) {
        const id = requireString(BROKER_ID, optionalString(row.id), 'transaction.id');
        const typeRaw = optionalString(row.type)?.toLowerCase();
        const type: 'buy' | 'sell' | 'deposit' | 'withdrawal' | 'dividend' | 'fee' | 'interest' | 'transfer' | 'other' =
          typeRaw === 'credit' ? 'deposit' : typeRaw === 'debit' ? 'withdrawal' : 'other';
        const amount = optionalDecimalValue(row.amount);
        const tradeDate = optionalString(row.timestamp) ?? context.clock().toISOString();
        const statusRaw = optionalString(row.status)?.toLowerCase();
        output.push({
          id: `shakepay-${currency}-${id}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: statusRaw === 'completed' ? 'settled' : 'pending',
          symbol: currency,
          name: null,
          currency,
          quantity: null,
          price: null,
          costBasis: null,
          amount,
          fee: null,
          tradeDate,
          settlementDate: null,
          description: optionalString(row.description),
          fieldNotes: notes({
            quantity: 'Shakepay transactions do not include a quantity field.',
            price: 'Shakepay transactions do not include a price field.',
            costBasis: 'Shakepay transactions do not include cost basis.',
            settlementDate: 'Shakepay transactions do not report a settlement date.',
            fee: 'Shakepay transactions do not report a fee.',
          }),
        });
      }
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Shakepay API tokens are deleted by the user in the management portal.
  }
}
