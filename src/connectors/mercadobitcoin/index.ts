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
  optionalString,
  requireString,
} from '../util.js';

const BROKER_ID = 'MERCADO_BITCOIN';
const BASE_URL = 'https://api.mercadobitcoin.net';
const FIAT = new Set(['BRL', 'USDT', 'USDC', 'USD']);

type MercadoCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): MercadoCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Mercado Bitcoin credentials require apiKey (client id) and apiSecret (client secret).', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function fetchToken(http: ConnectorContext['http'], credentials: MercadoCredentials): Promise<string> {
  const basic = Buffer.from(`${credentials.apiKey}:${credentials.apiSecret}`, 'utf8').toString('base64');
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${BASE_URL}/oauth2/token`,
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: 'grant_type=client_credentials',
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, basic],
  );
  const token = optionalString(response.access_token);
  if (token === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Mercado Bitcoin did not return an access token.', { brokerId: BROKER_ID });
  }
  return token;
}

async function mercadoGet<T>(
  http: ConnectorContext['http'],
  credentials: MercadoCredentials,
  path: string,
): Promise<T> {
  const token = await fetchToken(http, credentials);
  return requestJson<T>(
    http,
    { url: `${BASE_URL}/api/v4${path}`, headers: { Authorization: `Bearer ${token}` } },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, token],
  );
}

/** Mercado Bitcoin API v4 connector, read only. Uses self-serve API key credentials with OAuth2 client credentials. */
export class MercadoBitcoinConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Mercado Bitcoin',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api.mercadobitcoin.net/api/v4/docs',
    icon: 'assets/icons/MERCADO_BITCOIN.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Mercado Bitcoin uses API key and secret credentials.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await mercadoGet(request.http, credentials, '/accounts');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await mercadoGet<unknown>(context.http, credentials, '/accounts');
    const rows = Array.isArray(response) ? response : asArray((response as Record<string, unknown> | null)?.data);
    const accounts: Account[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, raw.id === undefined ? undefined : String(raw.id), 'account.id');
      accounts.push({
        id,
        brokerId: BROKER_ID,
        name: optionalString(raw.name) ?? `Mercado Bitcoin account ${id}`,
        type: 'crypto',
        currency: optionalString(raw.currency) ?? 'BRL',
        isDemo: false,
        status: 'active',
      });
    }
    if (accounts.length > 0) return accounts;
    return [{ id: 'mercadobitcoin-main', brokerId: BROKER_ID, name: 'Mercado Bitcoin account', type: 'crypto', currency: 'BRL', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await mercadoGet<unknown>(context.http, credentials, `/accounts/${encodeURIComponent(accountId)}/balances`);
    const rows = Array.isArray(response) ? response : asArray((response as Record<string, unknown> | null)?.data);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, raw.symbol, 'balance.symbol').toUpperCase();
      const available = optionalDecimalValue(raw.available) ?? '0';
      const onHold = optionalDecimalValue(raw.on_hold) ?? '0';
      const total = optionalDecimalValue(raw.total) ?? available;
      if (Number(total) === 0 && Number(available) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: symbol,
        cash: total,
        buyingPower: available,
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported total balance in asset units.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Mercado Bitcoin balances are asset quantities without a quote-currency market value.',
          totalValue: 'Reported total balance.',
          onHold: Number(onHold) === 0 ? undefined : 'Reported on_hold balance is excluded from buyingPower.',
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
        currency: 'BRL',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Mercado Bitcoin balances do not give a quote currency per asset; BRL is the default label.',
          price: 'Mercado Bitcoin balances endpoint does not return a price per unit.',
          averagePrice: 'Mercado Bitcoin balances endpoint does not return an average cost.',
          costBasis: 'Mercado Bitcoin balances endpoint does not return cost basis.',
          marketValue: 'Mercado Bitcoin balances endpoint does not return a market value.',
          unrealizedPnl: 'Mercado Bitcoin balances endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    // The public v4 docs do not publish a verified private account transaction-history path or schema.
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Mercado Bitcoin API keys are revoked by the user on the platform.
  }
}
