import { createHmac } from 'node:crypto';
import { absDecimal, addDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'BITKUB';
const BASE_URL = 'https://api.bitkub.com';
const FIAT = new Set(['THB', 'USD', 'USDT', 'USDC']);

type BitkubCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BitkubCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bitkub credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function bitkubGet<T>(
  http: ConnectorContext['http'],
  credentials: BitkubCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    params.append(key, String(value));
  }
  const queryString = params.toString();
  const timestamp = String(now.getTime());
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}GET${path}${queryString}`)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: { 'X-BTK-APIKEY': credentials.apiKey, 'X-BTK-TIMESTAMP': timestamp, 'X-BTK-SIGN': signature },
      query,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function mapType(rawType: unknown): TransactionType {
  return String(rawType ?? '').toLowerCase().includes('withdraw') ? 'withdrawal' : 'deposit';
}

/** Bitkub REST API v4 connector, read only. Self-serve key from API Management (level-1 verified account). */
export class BitkubConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitkub',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://github.com/bitkub/bitkub-official-api-docs/blob/master/rest-v4.md',
    icon: 'assets/icons/BITKUB.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bitkub uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitkubGet(request.http, credentials, '/api/v4/wallet/balances', undefined, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitkub-main', brokerId: BROKER_ID, name: 'Bitkub account', type: 'crypto', currency: 'THB', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await bitkubGet<unknown>(context.http, credentials, '/api/v4/wallet/balances', undefined, context.clock());
    const record = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
    const rows = asArray(record.data);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const currency = requireString(BROKER_ID, raw.currency, 'balance.currency').toUpperCase();
      const available = optionalDecimalValue(raw.available) ?? '0';
      const reserved = optionalDecimalValue(raw.reserved) ?? '0';
      const total = optionalDecimalValue(raw.total) ?? addDecimals(available, reserved);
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
          cash: 'Reported total, or available + reserved when total is absent.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Bitkub balances are asset quantities without a quote-currency value.',
          totalValue: 'Reported total in asset units.',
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
        currency: 'THB',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Bitkub balances do not give a quote currency; THB is the default label.',
          price: 'Bitkub balance endpoint does not return a unit price.',
          averagePrice: 'Bitkub balance endpoint does not return an average cost.',
          marketValue: 'Bitkub balance endpoint does not return a market value.',
          unrealizedPnl: 'Bitkub balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];
    for (const [path, type] of [
      ['/api/v4/crypto/deposits', 'deposit'],
      ['/api/v4/crypto/withdraws', 'withdrawal'],
    ] as const) {
      const response = await bitkubGet<unknown>(
        context.http,
        credentials,
        path,
        { page: 1, limit: Math.min(limit, 100) },
        context.clock(),
      );
      const record = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
      const data = (typeof record.data === 'object' && record.data !== null ? record.data : {}) as Record<string, unknown>;
      const rows = Array.isArray(record.data) ? asArray(record.data) : asArray(data.items);
      for (const raw of rows as Array<Record<string, unknown>>) {
        const id = optionalString(raw.txn_id) ?? optionalString(raw.id === undefined ? undefined : String(raw.id));
        if (id === null) continue;
        let createdAt =
          isoFromUnix(raw.created_at, 'ms') ??
          isoFromUnix(raw.created_at, 's') ??
          isoFromUnix(raw.time, 's') ??
          isoFromUnix(raw.time, 'ms');
        if (createdAt === null && typeof raw.created_at === 'string') {
          const parsed = Date.parse(raw.created_at);
          createdAt = Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
        }
        if (createdAt === null) continue;
        const symbol = optionalString(raw.symbol ?? raw.currency)?.toUpperCase() ?? null;
        const amountRaw = optionalDecimalValue(raw.amount);
        output.push({
          id: `bitkub-${id}`,
          accountId,
          brokerId: BROKER_ID,
          type: mapType(type),
          status: 'settled',
          symbol,
          name: symbol,
          currency: symbol ?? 'THB',
          quantity: amountRaw === null ? null : absDecimal(amountRaw),
          price: null,
          costBasis: null,
          amount: amountRaw === null ? null : type === 'withdrawal' ? `-${absDecimal(amountRaw)}` : absDecimal(amountRaw),
          fee: optionalDecimalValue(raw.fee),
          tradeDate: createdAt,
          settlementDate: null,
          description: `Bitkub ${type}`,
          fieldNotes: notes({
            type: 'Read from the deposits and withdraws endpoints.',
            amount: 'Deposits are positive and withdrawals are negative.',
            price: 'Bitkub crypto history does not report a price.',
            settlementDate: 'Bitkub crypto history does not report a settlement date.',
          }),
        });
      }
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bitkub API keys are revoked by the user in API Management.
  }
}
