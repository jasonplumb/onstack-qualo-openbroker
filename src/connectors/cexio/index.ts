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
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'CEXIO';
const BASE_URL = 'https://cex.io/api';
const FIAT = new Set(['USD', 'USDT', 'USDC', 'EUR', 'GBP']);

type CexioCredentials = { apiKey: string; apiSecret: string; userId: string };

function normalizeCredentials(input: Credentials): CexioCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || userId.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'CEX.IO credentials require apiKey, apiSecret and userId (the CEX.IO username).', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, userId };
}

async function cexioPost<T>(
  http: ConnectorContext['http'],
  credentials: CexioCredentials,
  endpoint: string,
  params: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const nonce = String(now.getTime());
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${nonce}${credentials.userId}${credentials.apiKey}`)
    .digest('hex');
  const form = new URLSearchParams();
  form.append('key', credentials.apiKey);
  form.append('signature', signature);
  form.append('nonce', nonce);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    form.append(key, String(value));
  }
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}/${endpoint}/`,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.userId, signature],
  );
}

function mapType(value: string | null): TransactionType {
  const text = (value ?? '').toLowerCase();
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('buy')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('fee') || text.includes('commission')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  return 'other';
}

/** CEX.IO legacy REST connector, read only. Self-serve API key with the Read permission. */
export class CexioConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'CEX.IO',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://cex.io/rest-api',
    icon: 'assets/icons/CEXIO.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'CEX.IO uses an API key, secret and username.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await cexioPost(request.http, credentials, 'balance', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'cexio-main', brokerId: BROKER_ID, name: 'CEX.IO account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await cexioPost<unknown>(context.http, credentials, 'balance', {}, context.clock());
    const data = ((response as Record<string, unknown> | null)?.data ?? {}) as Record<string, unknown>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const [currency, value] of Object.entries(data)) {
      if (value === null) continue;
      let available: string | null = null;
      let balance: string | null = null;
      if (typeof value === 'object') {
        const row = value as Record<string, unknown>;
        available = optionalDecimalValue(row.available);
        balance = optionalDecimalValue(row.balance);
      } else {
        available = optionalDecimalValue(value);
        balance = optionalDecimalValue(value);
      }
      const total = balance ?? available ?? '0';
      const free = available ?? total;
      if (Number(total) === 0 && Number(free) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: currency.toUpperCase(),
        cash: total,
        buyingPower: free,
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported balance (or available when the response is a single value).',
          buyingPower: 'Reported available balance.',
          marketValue: 'CEX.IO balances are asset quantities without a quote-currency value.',
          totalValue: 'Reported balance in asset units.',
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
        currency: 'USD',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'CEX.IO balances do not give a quote currency; USD is the default label.',
          price: 'CEX.IO balance endpoint does not return a unit price.',
          averagePrice: 'CEX.IO balance endpoint does not return an average cost.',
          marketValue: 'CEX.IO balance endpoint does not return a market value.',
          unrealizedPnl: 'CEX.IO balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const now = context.clock();
    const response = await cexioPost<unknown>(
      context.http,
      credentials,
      'get_my_transaction_history',
      {
        ...(range.fromMs === null ? {} : { dateFrom: Math.floor(range.fromMs / 1000) }),
        ...(range.toMs === null ? {} : { dateTo: Math.floor(range.toMs / 1000) }),
        limit: Math.min(limit, 100),
      },
      now,
    );
    const record = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
    const rows = asArray(record.data ?? response);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id)) ?? optionalString(raw.txId === undefined ? undefined : String(raw.txId));
      if (id === null) continue;
      const createdAt =
        isoFromUnix(raw.time, 'ms') ??
        isoFromUnix(raw.time, 's') ??
        isoFromUnix(raw.timestamp, 'ms') ??
        isoFromUnix(raw.timestamp, 's') ??
        isoFromUnix(raw.date, 's');
      if (createdAt === null) continue;
      const type = mapType(optionalString(raw.type));
      const currency = optionalString(raw.currency)?.toUpperCase() ?? null;
      const amountRaw = optionalDecimalValue(raw.amount);
      output.push({
        id: `cexio-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: currency,
        name: currency,
        currency: currency ?? 'USD',
        quantity: amountRaw === null ? null : absDecimal(amountRaw),
        price: optionalDecimalValue(raw.price),
        costBasis: null,
        amount: amountRaw === null ? null : type === 'withdrawal' || type === 'buy' ? `-${absDecimal(amountRaw)}` : amountRaw,
        fee: optionalDecimalValue(raw.fee ?? raw.commission),
        tradeDate: createdAt,
        settlementDate: null,
        description: `CEX.IO ${optionalString(raw.type) ?? 'transaction'}`,
        fieldNotes: notes({
          type: 'Mapped from the legacy transaction type field.',
          amount: 'Withdrawals and buys are negative; deposits and sells keep the reported sign.',
          costBasis: 'CEX.IO transaction history does not report cost basis.',
          settlementDate: 'CEX.IO transaction history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // CEX.IO API keys are revoked by the user in API Keys Management.
  }
}
