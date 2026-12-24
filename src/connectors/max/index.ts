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
  TransactionStatus,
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

const BROKER_ID = 'MAX';
const BASE_URL = 'https://max-api.maicoin.com';
const FIAT = new Set(['TWD', 'USD', 'USDT', 'USDC', 'JPY', 'EUR']);

type MaxCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): MaxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'MAX credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function maxGet<T>(
  http: ConnectorContext['http'],
  credentials: MaxCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const params: Record<string, string | number> = { nonce: now.getTime() };
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    params[key] = value;
  }
  const payload = Buffer.from(JSON.stringify({ ...params, path }), 'utf8').toString('base64');
  const signature = createHmac('sha256', credentials.apiSecret).update(payload).digest('hex');
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    search.append(key, String(value));
  }
  const queryString = search.toString();
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: {
        'X-MAX-ACCESSKEY': credentials.apiKey,
        'X-MAX-PAYLOAD': payload,
        'X-MAX-SIGNATURE': signature,
        'Content-Type': 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function mapFundState(state: string | null): TransactionStatus {
  const text = (state ?? '').toLowerCase();
  if (text === 'done') return 'settled';
  if (text === 'processing' || text === 'pending') return 'pending';
  if (text === 'failed' || text === 'canceled' || text === 'cancelled') return 'cancelled';
  return 'unknown';
}

/** MAX Exchange REST API v3 connector, read only. Self-serve API token in Security Settings. */
export class MaxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'MAX Exchange',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://max.maicoin.com/documents/api',
    icon: 'assets/icons/MAX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'MAX uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await maxGet(request.http, credentials, '/api/v3/wallet/spot/accounts', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'max-main', brokerId: BROKER_ID, name: 'MAX Exchange account', type: 'crypto', currency: 'TWD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await maxGet<unknown>(context.http, credentials, '/api/v3/wallet/spot/accounts', {}, context.clock());
    const rows = asArray(response);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.currency, 'account.currency').toUpperCase();
      const available = optionalDecimalValue(raw.balance) ?? '0';
      const locked = optionalDecimalValue(raw.locked) ?? '0';
      const staked = optionalDecimalValue(raw.staked) ?? '0';
      const total = addDecimals(available, addDecimals(locked, staked));
      if (total === '0' && available === '0') continue;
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
          cash: 'Derived as balance plus locked and staked funds. MAX balance is the available amount.',
          buyingPower: 'Reported available balance.',
          marketValue: 'MAX accounts endpoint does not return a market value.',
          totalValue: 'Equal to balance plus locked and staked funds.',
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
        currency: 'TWD',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'MAX accounts endpoint does not give a quote currency; TWD is the default label.',
          price: 'MAX accounts endpoint does not return a unit price.',
          averagePrice: 'MAX accounts endpoint does not return an average cost.',
          marketValue: 'MAX accounts endpoint does not return a market value.',
          unrealizedPnl: 'MAX accounts endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const now = context.clock();
    const [tradesRaw, depositsRaw, withdrawalsRaw] = await Promise.all([
      maxGet<unknown>(context.http, credentials, '/api/v3/wallet/spot/trades', { limit: Math.min(limit, 100) }, now),
      maxGet<unknown>(context.http, credentials, '/api/v3/deposits', { limit: Math.min(limit, 100) }, now),
      maxGet<unknown>(context.http, credentials, '/api/v3/withdrawals', { limit: Math.min(limit, 100) }, now),
    ]);
    const output: Transaction[] = [];
    for (const raw of asArray(tradesRaw) as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      const createdAt = isoFromUnix(raw.created_at, 'ms');
      if (id === null || createdAt === null) continue;
      const market = requireString(BROKER_ID, raw.market, 'trade.market').toUpperCase();
      const sideRaw = (optionalString(raw.side) ?? '').toLowerCase();
      const type: TransactionType = sideRaw === 'bid' || sideRaw === 'buy' ? 'buy' : sideRaw === 'ask' || sideRaw === 'sell' ? 'sell' : 'other';
      const isBuy = type === 'buy';
      const funds = optionalDecimalValue(raw.funds) ?? (optionalDecimalValue(raw.price) !== null && optionalDecimalValue(raw.volume) !== null ? multiplyDecimals(optionalDecimalValue(raw.price) as string, optionalDecimalValue(raw.volume) as string) : null);
      output.push({
        id: `max-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: market,
        name: optionalString(raw.market_name) ?? market,
        currency: market.endsWith('TWD') ? 'TWD' : market.endsWith('USDT') ? 'USDT' : market.endsWith('USDC') ? 'USDC' : market.endsWith('BTC') ? 'BTC' : 'TWD',
        quantity: optionalDecimalValue(raw.volume) === null ? null : absDecimal(optionalDecimalValue(raw.volume) as string),
        price: optionalDecimalValue(raw.price),
        costBasis: null,
        amount: funds === null ? null : isBuy ? `-${absDecimal(funds)}` : type === 'sell' ? absDecimal(funds) : null,
        fee: optionalDecimalValue(raw.fee),
        tradeDate: createdAt,
        settlementDate: null,
        description: `MAX ${type} ${market}`,
        fieldNotes: notes({
          type: 'Mapped from trade side; bid is buy, ask is sell, self-trade maps to other.',
          amount: 'Buy trades are negative cash flow and sell trades are positive cash flow; self-trades have no cash amount.',
          costBasis: 'MAX trades do not report cost basis.',
          settlementDate: 'MAX trades do not report a settlement date.',
          fee: optionalString(raw.fee_currency) === null ? null : `Fee currency: ${optionalString(raw.fee_currency)}.`,
        }),
      });
    }
    const fundRows: Array<{ raw: unknown; kind: 'deposit' | 'withdrawal' }> = [
      ...asArray(depositsRaw).map((raw) => ({ raw, kind: 'deposit' as const })),
      ...asArray(withdrawalsRaw).map((raw) => ({ raw, kind: 'withdrawal' as const })),
    ];
    for (const entry of fundRows) {
      const raw = entry.raw as Record<string, unknown> | null;
      if (raw === null || typeof raw !== 'object') continue;
      const sn = optionalString(raw.sn === undefined ? undefined : String(raw.sn));
      const createdAt = isoFromUnix(raw.created_at, 'ms');
      if (sn === null || createdAt === null) continue;
      const currency = optionalString(raw.currency)?.toUpperCase() ?? 'TWD';
      const amount = optionalDecimalValue(raw.amount);
      const fee = entry.kind === 'withdrawal' ? optionalDecimalValue(raw.fee) : null;
      const signed = amount === null ? null : entry.kind === 'deposit' ? absDecimal(amount) : `-${absDecimal(amount)}`;
      output.push({
        id: `max-${entry.kind}-${sn}`,
        accountId,
        brokerId: BROKER_ID,
        type: entry.kind,
        status: mapFundState(optionalString(raw.state)),
        symbol: null,
        name: null,
        currency,
        quantity: null,
        price: null,
        costBasis: null,
        amount: signed,
        fee,
        tradeDate: createdAt,
        settlementDate: null,
        description: `MAX ${entry.kind} ${currency}`,
        fieldNotes: notes({
          quantity: 'Deposit and withdrawal rows report cash movements only.',
          amount: entry.kind === 'deposit' ? 'Deposits are positive cash flow.' : 'Withdrawals are negative cash flow.',
          status: 'done maps to settled, processing to pending, failed or canceled to cancelled.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // MAX API keys are deleted by the user on the MAX API tokens page.
  }
}
