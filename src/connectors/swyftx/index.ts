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
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'SWYFTX';
const BASE_URL = 'https://api.swyftx.com.au';
const FIAT = new Set(['AUD', 'USD', 'USDT', 'USDC']);

type SwyftxCredentials = { apiKey: string };

function normalizeCredentials(input: Credentials): SwyftxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Swyftx credentials require an apiKey (the API key from the Swyftx profile).', { brokerId: BROKER_ID });
  }
  return { apiKey };
}

async function swyftxToken(http: ConnectorContext['http'], credentials: SwyftxCredentials): Promise<string> {
  const response = await requestJson<unknown>(
    http,
    {
      url: `${BASE_URL}/auth/refresh/`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'OpenBroker/1.0' },
      body: JSON.stringify({ apiKey: credentials.apiKey }),
    },
    BROKER_ID,
    [credentials.apiKey],
  );
  const token = (response as Record<string, unknown> | null)?.accessToken;
  if (typeof token !== 'string' || token.length === 0) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Swyftx did not return an accessToken.', { brokerId: BROKER_ID });
  }
  return token;
}

async function swyftxGet<T>(
  http: ConnectorContext['http'],
  token: string,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'OpenBroker/1.0' },
      query,
    },
    BROKER_ID,
    [token],
  );
}

/** Swyftx API connector, read only. API key created in Profile > API keys with read scopes. */
export class SwyftxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Swyftx',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.swyftx.com.au/',
    icon: 'assets/icons/SWYFTX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Swyftx uses an API key that is exchanged for a JWT.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const token = await swyftxToken(request.http, credentials);
    await swyftxGet(request.http, token, '/user/balance/');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'swyftx-main', brokerId: BROKER_ID, name: 'Swyftx account', type: 'crypto', currency: 'AUD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const token = await swyftxToken(context.http, credentials);
    const response = await swyftxGet<unknown>(context.http, token, '/user/balance/');
    const rows = asArray(response);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const assetId = raw.assetId;
      if (typeof assetId !== 'number' && typeof assetId !== 'string') continue;
      const available = optionalDecimalValue(raw.availableBalance) ?? '0';
      if (Number(available) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: String(assetId),
        cash: available,
        buyingPower: available,
        marketValue: null,
        totalValue: available,
        updatedAt: now,
        fieldNotes: notes({
          currency: 'Swyftx /user/balance/ returns a numeric assetId; the asset code needs the market assets lookup.',
          cash: 'Reported availableBalance.',
          buyingPower: 'Reported availableBalance.',
          marketValue: 'Swyftx balance endpoint does not return a market value.',
          totalValue: 'Reported availableBalance in asset units.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances
      .filter((balance) => !FIAT.has(balance.currency.toUpperCase()))
      .map((balance) => ({
        id: `${accountId}:${balance.currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: balance.currency,
        name: balance.currency,
        assetClass: 'crypto' as const,
        currency: 'AUD',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          symbol: 'Swyftx balance rows identify the asset by numeric assetId.',
          currency: 'Swyftx balances do not give a quote currency; AUD is the default label.',
          price: 'Swyftx balance endpoint does not return a unit price.',
          averagePrice: 'Swyftx balance endpoint does not return an average cost.',
          marketValue: 'Swyftx balance endpoint does not return a market value.',
          unrealizedPnl: 'Swyftx balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const token = await swyftxToken(context.http, credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];
    for (const [path, type] of [
      ['/history/deposit/', 'deposit'],
      ['/history/withdraw/', 'withdrawal'],
    ] as const) {
      const response = await swyftxGet<unknown>(context.http, token, path, { limit: Math.min(limit, 100), page: 1 });
      const rows = asArray(response);
      for (const raw of rows as Array<Record<string, unknown>>) {
        if (raw === null || typeof raw !== 'object') continue;
        const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
        if (id === null) continue;
        const createdAt = isoFromUnix(raw.time, 'ms') ?? isoFromUnix(raw.time, 's');
        if (createdAt === null) continue;
        const quantity = optionalDecimalValue(raw.quantity);
        const asset = optionalString(raw.assetCode ?? raw.assetId)?.toUpperCase() ?? null;
        output.push({
          id: `swyftx-${type}-${id}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol: asset,
          name: asset,
          currency: asset ?? 'AUD',
          quantity: quantity === null ? null : absDecimal(quantity),
          price: null,
          costBasis: null,
          amount: quantity === null ? null : type === 'withdrawal' ? `-${absDecimal(quantity)}` : absDecimal(quantity),
          fee: null,
          tradeDate: createdAt,
          settlementDate: null,
          description: `Swyftx ${type}`,
          fieldNotes: notes({
            symbol: 'Swyftx history identifies the asset by asset code when present.',
            amount: 'Deposits are positive and withdrawals are negative in asset units.',
            price: 'Swyftx history endpoint does not return a price.',
            fee: 'Swyftx history example shows no fee field.',
            settlementDate: 'Swyftx history does not report a settlement date.',
          }),
        });
      }
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Swyftx API keys are revoked by the user in Profile > API keys.
  }
}
