import { createHmac } from 'node:crypto';
import { absDecimal, addDecimals, multiplyDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'HASHKEY';
const BASE_URL = 'https://api-glb.hashkey.com';
const FIAT = new Set(['USD', 'USDT', 'USDC', 'EUR', 'GBP', 'HKD']);

type HashkeyCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): HashkeyCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'HashKey credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function hashkeyGet<T>(
  http: ConnectorContext['http'],
  credentials: HashkeyCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const params: Record<string, string> = { timestamp: String(now.getTime()), recvWindow: '5000' };
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    params[key] = String(value);
  }
  const totalParams = Object.entries(params)
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const signature = createHmac('sha256', credentials.apiSecret).update(totalParams).digest('hex');
  return requestJson<T>(
    http,
    { url: `${BASE_URL}${path}?${totalParams}&signature=${signature}`, headers: { 'X-APIKEY': credentials.apiKey } },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function mapType(value: string | null): TransactionType {
  const text = (value ?? '').toLowerCase();
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('fee')) return 'fee';
  return 'other';
}

/** HashKey Exchange REST API connector, read only. API key with READ-ONLY permission. */
export class HashkeyConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'HashKey Exchange',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.hashkey.com/glb/en/restapi/get-started',
    icon: 'assets/icons/HASHKEY.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'HashKey uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await hashkeyGet(request.http, credentials, '/api/v1/account', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'hashkey-main', brokerId: BROKER_ID, name: 'HashKey Exchange account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await hashkeyGet<unknown>(context.http, credentials, '/api/v1/account', {}, context.clock());
    const rows = asArray((response as Record<string, unknown> | null)?.balances);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.asset, 'balance.asset').toUpperCase();
      const free = optionalDecimalValue(raw.free) ?? '0';
      const locked = optionalDecimalValue(raw.locked) ?? '0';
      const total = optionalDecimalValue(raw.total) ?? addDecimals(free, locked);
      if (Number(total) === 0 && Number(free) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: total,
        buyingPower: free,
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported total, or free + locked when total is absent.',
          buyingPower: 'Reported free balance.',
          marketValue: 'HashKey balances are asset quantities without a quote-currency value.',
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
          currency: 'HashKey balances do not give a quote currency; USD is the default label.',
          price: 'HashKey balance endpoint does not return a unit price.',
          averagePrice: 'HashKey balance endpoint does not return an average cost.',
          marketValue: 'HashKey balance endpoint does not return a market value.',
          unrealizedPnl: 'HashKey balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const now = context.clock();
    const startTime = range.fromMs === null ? now.getTime() - 30 * 86_400_000 : Math.floor(range.fromMs);
    const endTime = range.toMs === null ? now.getTime() : Math.floor(range.toMs);
    const response = await hashkeyGet<unknown>(
      context.http,
      credentials,
      '/api/v1/account/trades',
      { startTime, endTime, limit: Math.min(limit, 1000) },
      now,
    );
    const rows = asArray(response);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      const createdAt = isoFromUnix(raw.time, 'ms');
      if (id === null || createdAt === null) continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'trade.symbol').toUpperCase();
      const isBuyer = raw.isBuyer === true;
      const quantity = optionalDecimalValue(raw.qty);
      const price = optionalDecimalValue(raw.price);
      const notional = quantity !== null && price !== null ? multiplyDecimals(quantity, price) : null;
      const fee = (raw.fee as Record<string, unknown> | null)?.originFee ?? raw.commission;
      output.push({
        id: `hashkey-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuyer ? 'buy' : 'sell',
        status: 'settled',
        symbol,
        name: symbol,
        currency: symbol.endsWith('USDT') ? 'USDT' : symbol.endsWith('USDC') ? 'USDC' : 'USD',
        quantity: quantity === null ? null : absDecimal(quantity),
        price,
        costBasis: null,
        amount: notional === null ? null : isBuyer ? `-${absDecimal(notional)}` : absDecimal(notional),
        fee: optionalDecimalValue(fee),
        tradeDate: createdAt,
        settlementDate: null,
        description: `HashKey ${isBuyer ? 'buy' : 'sell'} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from isBuyer.',
          amount: 'Buy trades are negative cash flow and sell trades are positive cash flow.',
          costBasis: 'HashKey trades do not report cost basis.',
          settlementDate: 'HashKey trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // HashKey API keys are revoked by the user on the exchange website.
  }
}
