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
  TransactionType,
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

const BROKER_ID = 'NDAX';
const BASE_URL = 'https://api.ndax.in';

type NdaxCredentials = { apiKey: string; apiSecret: string; passphrase: string };

function normalizeCredentials(input: Credentials): NdaxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const passphrase = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || passphrase.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'NDAX credentials require apiKey, apiSecret and passphrase.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, passphrase };
}

async function ndaxGet<T>(
  http: ConnectorContext['http'],
  credentials: NdaxCredentials,
  route: string,
  query?: Record<string, string | number | undefined>,
  clock?: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) search.append(key, String(value));
  }
  const queryString = search.toString();
  const signedRoute = queryString.length > 0 ? `${route}?${queryString}` : route;
  const timestamp = String(Math.floor((clock?.() ?? new Date()).getTime() / 1000));
  const bodyText = '{}';
  const decodedSecret = Buffer.from(credentials.apiSecret, 'base64');
  const signature = createHmac('sha256', decodedSecret)
    .update(`${timestamp}GET${signedRoute}${bodyText}`)
    .digest('base64');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${route}`,
      query: queryString.length > 0 ? Object.fromEntries(search.entries()) : undefined,
      headers: {
        'X-NDAX-API-KEY': credentials.apiKey,
        'X-NDAX-TIMESTAMP': timestamp,
        'X-NDAX-PASSPHRASE': credentials.passphrase,
        'X-NDAX-SIGNED': signature,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.passphrase, signature],
  );
}

type NdaxRow = Record<string, unknown>;

function messageRows(response: unknown): NdaxRow[] {
  if (typeof response !== 'object' || response === null) return [];
  const message = (response as Record<string, unknown>).message;
  return asArray(message) as NdaxRow[];
}

function mapMovementType(raw: string | null): TransactionType {
  const text = (raw ?? '').toLowerCase();
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('fee') || text.includes('commission')) return 'fee';
  if (text.includes('trade') || text.includes('fill')) return 'other';
  return 'other';
}

/** NDAX v3 REST connector, read only. Uses a self-serve API key, secret and passphrase. */
export class NdaxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'NDAX',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.ndax.in/',
    icon: 'assets/icons/NDAX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'NDAX uses an API key, secret and passphrase.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await ndaxGet(request.http, credentials, '/accounts', undefined, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await ndaxGet<unknown>(context.http, credentials, '/accounts', undefined, context.clock);
    const accounts: Account[] = [];
    for (const row of messageRows(response)) {
      const id = requireString(BROKER_ID, row.account_id === undefined ? undefined : String(row.account_id), 'account.account_id');
      const asset = optionalString(row.asset)?.toUpperCase() ?? 'CAD';
      accounts.push({
        id,
        brokerId: BROKER_ID,
        name: optionalString(row.account_label) ?? `NDAX ${asset} account`,
        type: 'crypto',
        currency: asset,
        isDemo: false,
        status: 'active',
      });
    }
    if (accounts.length > 0) return accounts;
    return [{ id: 'ndax-main', brokerId: BROKER_ID, name: 'NDAX account', type: 'crypto', currency: 'CAD', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await ndaxGet<unknown>(context.http, credentials, '/accounts', undefined, context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of messageRows(response)) {
      const id = String(row.account_id ?? '');
      if (accountId !== 'ndax-main' && id !== accountId) continue;
      const balance = optionalDecimalValue(row.balance) ?? '0';
      if (Number(balance) === 0) continue;
      output.push({
        accountId: id,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.asset, 'account.asset').toUpperCase(),
        cash: balance,
        buyingPower: balance,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported account balance in asset units.',
          buyingPower: 'Reported account balance.',
          marketValue: 'NDAX balances are asset quantities without a quote-currency market value.',
          totalValue: 'NDAX accounts do not return a total account value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances.map((balance) => ({
      id: `${balance.accountId}:${balance.currency}`,
      accountId: balance.accountId,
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
        currency: 'NDAX spot holdings use the asset itself as currency.',
        price: 'NDAX accounts endpoint does not return a price per unit.',
        averagePrice: 'NDAX accounts endpoint does not return an average cost.',
        costBasis: 'NDAX accounts endpoint does not return cost basis.',
        marketValue: 'NDAX accounts endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'NDAX accounts endpoint does not return unrealized profit and loss.',
      }),
    }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const accounts = messageRows(await ndaxGet<unknown>(context.http, credentials, '/accounts', undefined, context.clock));
    const account = accounts.find((row) => String(row.account_id ?? '') === accountId) ?? accounts[0];
    const asset = optionalString(account?.asset)?.toUpperCase() ?? 'CAD';
    const idParam = optionalString(account?.account_id === undefined ? undefined : String(account?.account_id)) ?? accountId;
    const response = await ndaxGet<unknown>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(idParam)}/movements`,
      { page: 1, page_size: Math.min(limit, 100) },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of messageRows(response)) {
      const id = requireString(BROKER_ID, row.movement_id === undefined ? undefined : String(row.movement_id), 'movement.movement_id');
      const rawType = optionalString(row.movement_type);
      const tradeDate = isoFromUnix(row.movement_timestamp, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `ndax-movement-${id}`,
        accountId: idParam,
        brokerId: BROKER_ID,
        type: mapMovementType(rawType),
        status: 'settled',
        symbol: asset,
        name: asset,
        currency: asset,
        quantity: null,
        price: null,
        costBasis: null,
        amount: optionalDecimalValue(row.change),
        fee: null,
        tradeDate,
        settlementDate: null,
        description: rawType ?? 'NDAX account movement',
        fieldNotes: notes({
          type: 'NDAX movement_type is mapped to deposit, withdrawal, fee or other.',
          quantity: 'NDAX movements report an asset balance change, not a separate unit quantity.',
          price: 'NDAX movements do not report a unit price.',
          costBasis: 'NDAX movements do not report cost basis.',
          amount: 'Reported change in asset units.',
          fee: 'NDAX movements do not report a fee.',
          settlementDate: 'NDAX movements do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // NDAX API keys are deleted by the user in API Keys.
  }
}
