import { createHmac } from 'node:crypto';
import { absDecimal } from '../../core/decimal.js';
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
  notes,
  optionalDecimalValue,
  requireString,
} from '../util.js';

const BROKER_ID = 'VALR';
const BASE_URL = 'https://api.valr.com';
const FIAT = new Set(['ZAR', 'USDT', 'USDC', 'USD']);

type ValrCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): ValrCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'VALR credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function valrGet<T>(
  http: ConnectorContext['http'],
  credentials: ValrCredentials,
  pathWithQuery: string,
  clock: () => Date,
): Promise<T> {
  const timestamp = String(clock().getTime());
  const signature = createHmac('sha512', credentials.apiSecret)
    .update(timestamp)
    .update('GET')
    .update(pathWithQuery)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${pathWithQuery}`,
      headers: {
        'X-VALR-API-KEY': credentials.apiKey,
        'X-VALR-TIMESTAMP': timestamp,
        'X-VALR-SIGNATURE': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

/** VALR REST API connector, read only. Uses a self-serve API key with View access. */
export class ValrConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'VALR',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.valr.com/',
    icon: 'assets/icons/VALR.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'VALR uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await valrGet(request.http, credentials, '/v1/account/balances', request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'valr-main', brokerId: BROKER_ID, name: 'VALR account', type: 'crypto', currency: 'ZAR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await valrGet<Record<string, unknown>>(context.http, credentials, '/v1/account/balances', context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(response.balances ?? response) as Array<Record<string, unknown>>) {
      if (typeof row !== 'object' || row === null) continue;
      const currency = requireString(BROKER_ID, row.currency, 'balance.currency').toUpperCase();
      const available = optionalDecimalValue(row.available) ?? '0';
      const total = optionalDecimalValue(row.total) ?? available;
      if (Number(total) === 0 && Number(available) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: total,
        buyingPower: available,
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported total balance in asset units.',
          buyingPower: 'Reported available balance.',
          marketValue: 'VALR balances are asset quantities without a quote-currency market value.',
          totalValue: 'Reported total balance in asset units.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances
      .filter((balance) => !FIAT.has(balance.currency))
      .map((balance) => ({
        id: `${accountId}:${balance.currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: balance.currency,
        name: balance.currency,
        assetClass: 'crypto' as const,
        currency: 'ZAR',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'VALR balances do not give a quote currency per asset; ZAR is the default label.',
          price: 'VALR balances endpoint does not return a price per unit.',
          averagePrice: 'VALR balances endpoint does not return an average cost.',
          costBasis: 'VALR balances endpoint does not return cost basis.',
          marketValue: 'VALR balances endpoint does not return a market value.',
          unrealizedPnl: 'VALR balances endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    // The public VALR page documents the balances endpoint but not the account
    // trade-history response schema. Return no rows until that schema is verified.
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // VALR API keys are managed by the user in the account API keys page.
  }
}
