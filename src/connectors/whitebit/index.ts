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

const BROKER_ID = 'WHITEBIT';
const BASE_URL = 'https://whitebit.com';
const FIAT = new Set(['EUR', 'USD', 'USDT', 'USDC', 'GBP']);

type WhitebitCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): WhitebitCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'WhiteBIT credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function whitebitPost<T>(
  http: ConnectorContext['http'],
  credentials: WhitebitCredentials,
  endpoint: string,
  params: Record<string, unknown>,
  now: Date = new Date(),
): Promise<T> {
  const body = { request: endpoint, nonce: now.getTime(), nonceWindow: true, ...params };
  const raw = JSON.stringify(body);
  const payload = Buffer.from(raw, 'utf8').toString('base64');
  const signature = createHmac('sha512', credentials.apiSecret).update(payload).digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${endpoint}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TXC-APIKEY': credentials.apiKey,
        'X-TXC-PAYLOAD': payload,
        'X-TXC-SIGNATURE': signature,
      },
      body: raw,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function mapHistoryType(method: unknown): TransactionType {
  return Number(method) === 2 ? 'withdrawal' : 'deposit';
}

/** WhiteBIT API v4 connector, read only. Self-serve API key with endpoint restrictions. */
export class WhitebitConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'WhiteBIT',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.whitebit.com/api-reference/authentication',
    icon: 'assets/icons/WHITEBIT.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'WhiteBIT uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await whitebitPost(request.http, credentials, '/api/v4/main-account/balance', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'whitebit-main', brokerId: BROKER_ID, name: 'WhiteBIT account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await whitebitPost<unknown>(context.http, credentials, '/api/v4/main-account/balance', {}, context.clock());
    const record = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const [currency, value] of Object.entries(record)) {
      if (value === null || typeof value !== 'object') continue;
      const row = value as Record<string, unknown>;
      const main = optionalDecimalValue(row.main_balance);
      if (main === null) continue;
      const pending = optionalDecimalValue(row.pending_deposit_amount) ?? '0';
      const available = addDecimals(main, pending);
      if (Number(main) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: currency.toUpperCase(),
        cash: main,
        buyingPower: available,
        marketValue: null,
        totalValue: main,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported main_balance.',
          buyingPower: 'Derived as main_balance + pending_deposit_amount (tradable but not yet confirmed).',
          marketValue: 'WhiteBIT main balance returns asset quantities without a quote-currency value.',
          totalValue: 'Reported main_balance in asset units.',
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
        currency: 'USDT',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'WhiteBIT main balance does not give a quote currency; USDT is the default label.',
          price: 'WhiteBIT balance endpoint does not return a unit price.',
          averagePrice: 'WhiteBIT balance endpoint does not return an average cost.',
          marketValue: 'WhiteBIT balance endpoint does not return a market value.',
          unrealizedPnl: 'WhiteBIT balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await whitebitPost<unknown>(
      context.http,
      credentials,
      '/api/v4/main-account/history',
      { limit: Math.min(limit, 100), offset: 0 },
      context.clock(),
    );
    const record = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
    const rows = Array.isArray(response) ? response : asArray(record.history ?? record.result ?? record.data);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const id = optionalString(raw.transaction_id) ?? optionalString(raw.unique_id) ?? optionalString(raw.id === undefined ? undefined : String(raw.id));
      if (id === null) continue;
      const type = mapHistoryType(raw.method);
      const ticker = optionalString(raw.ticker)?.toUpperCase() ?? null;
      const amountRaw = optionalDecimalValue(raw.amount);
      const amount = amountRaw === null ? null : type === 'withdrawal' ? `-${absDecimal(amountRaw)}` : absDecimal(amountRaw);
      const createdAt = isoFromUnix(raw.createdAt, 's') ?? isoFromUnix(raw.createdAt, 'ms');
      if (createdAt === null) continue;
      output.push({
        id: `whitebit-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: ticker,
        name: ticker,
        currency: ticker ?? 'USDT',
        quantity: amountRaw === null ? null : absDecimal(amountRaw),
        price: null,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(raw.fee),
        tradeDate: createdAt,
        settlementDate: null,
        description: `WhiteBIT ${type}${optionalString(raw.description) ? `: ${optionalString(raw.description)}` : ''}`,
        fieldNotes: notes({
          type: 'Mapped from method: 1 is deposit and 2 is withdrawal.',
          amount: 'Deposits are positive and withdrawals are negative.',
          price: 'WhiteBIT history does not report a price.',
          costBasis: 'WhiteBIT history does not report cost basis.',
          settlementDate: 'WhiteBIT history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // WhiteBIT API keys are revoked by the user in WhiteBIT settings.
  }
}
