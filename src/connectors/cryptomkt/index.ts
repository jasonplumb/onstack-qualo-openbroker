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
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'CRYPTOMKT';
const BASE_URL = 'https://api.exchange.cryptomkt.com/api/3';
const CASH = new Set(['USD', 'EUR', 'CLP', 'ARS', 'BRL', 'MXN', 'PEN', 'COP', 'USDT', 'USDC']);
const QUOTES = ['USDT', 'USDC', 'CLP', 'ARS', 'BRL', 'MXN', 'PEN', 'COP', 'EUR', 'BTC', 'ETH'];

type CryptoMktCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): CryptoMktCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'CryptoMarket credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

function quoteFromSymbol(symbol: string): string {
  const upper = symbol.toUpperCase();
  for (const quote of QUOTES) {
    if (upper.endsWith(quote) && upper.length > quote.length) return quote;
  }
  return 'CLP';
}

async function cryptoMktGet<T>(
  http: ConnectorContext['http'],
  credentials: CryptoMktCredentials,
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
  const payload = `GET/api/3${path}${queryString.length > 0 ? `?${queryString}` : ''}${timestamp}`;
  const signature = createHmac('sha256', credentials.apiSecret).update(payload).digest('hex');
  const encoded = Buffer.from(`${credentials.apiKey}:${signature}:${timestamp}`, 'utf8').toString('base64');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: { Authorization: `HS256 ${encoded}` },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function mapWalletType(rawType: string | null): TransactionType {
  const text = (rawType ?? '').toUpperCase();
  if (text === 'DEPOSIT' || text === 'PAYIN') return 'deposit';
  if (text === 'WITHDRAW' || text === 'PAYOUT') return 'withdrawal';
  if (text === 'TRANSFER') return 'transfer';
  if (text === 'FEE' || text === 'COMMISSION') return 'fee';
  return 'other';
}

function mapWalletStatus(rawStatus: string | null): TransactionStatus {
  const text = (rawStatus ?? '').toUpperCase();
  if (text === 'SUCCESS') return 'settled';
  if (text === 'FAILED' || text === 'ROLLED_BACK') return 'cancelled';
  if (text === 'CREATED' || text === 'PENDING') return 'pending';
  return 'unknown';
}

/** CryptoMarket (Notbank) REST API v3 connector, read only. Self-serve API key with read scopes. */
export class CryptoMktConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'CryptoMarket (Notbank)',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api.exchange.cryptomkt.com/',
    icon: 'assets/icons/CRYPTOMKT.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'CryptoMarket uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await cryptoMktGet(request.http, credentials, '/wallet/balance', undefined, request.clock());
    return { status: 'connected', credentials: request.auth.credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'cryptomkt-main', brokerId: BROKER_ID, name: 'CryptoMarket account', type: 'crypto', currency: 'CLP', isDemo: false, status: 'active' },
    ];
  }

  private async balancesByAccount(context: ConnectorContext, kind: 'wallet' | 'spot'): Promise<Array<Record<string, unknown>>> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await cryptoMktGet<unknown>(
      context.http,
      credentials,
      `/${kind}/balance`,
      undefined,
      context.clock(),
    );
    return asArray(rows) as Array<Record<string, unknown>>;
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const wallet = await this.balancesByAccount(context, 'wallet');
    const spot = await this.balancesByAccount(context, 'spot');
    const merged = new Map<string, { available: string; reserved: string }>();
    for (const row of [...wallet, ...spot]) {
      if (row === null || typeof row !== 'object') continue;
      const currency = requireString(BROKER_ID, row.currency, 'balance.currency').toUpperCase();
      const available = optionalDecimalValue(row.available) ?? '0';
      const reserved = optionalDecimalValue(row.reserved) ?? '0';
      const current = merged.get(currency) ?? { available: '0', reserved: '0' };
      merged.set(currency, {
        available: addDecimals(current.available, available),
        reserved: addDecimals(current.reserved, reserved),
      });
    }
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const [currency, value] of merged) {
      const cash = addDecimals(value.available, value.reserved);
      if (cash === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: value.available,
        marketValue: null,
        totalValue: cash,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as wallet plus spot available and reserved balances.',
          buyingPower: 'Sum of available wallet and spot balances.',
          marketValue: 'CryptoMarket balances do not include a market value.',
          totalValue: 'Equal to available plus reserved.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances
      .filter((balance) => !CASH.has(balance.currency))
      .map((balance) => ({
        id: `${accountId}:${balance.currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: balance.currency,
        name: balance.currency,
        assetClass: 'crypto' as const,
        currency: 'CLP',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'CryptoMarket balances do not give a quote currency; CLP is the default label.',
          price: 'CryptoMarket balances do not return a unit price.',
          averagePrice: 'CryptoMarket balances do not return an average cost.',
          marketValue: 'CryptoMarket balances do not return a market value.',
          unrealizedPnl: 'CryptoMarket balances do not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];

    const tradeQuery: Record<string, string | undefined> = {};
    if (query?.from !== undefined) tradeQuery.from = new Date(range.fromMs ?? 0).toISOString();
    if (query?.to !== undefined) tradeQuery.till = new Date(range.toMs ?? 0).toISOString();
    const trades = asArray(
      await cryptoMktGet<unknown>(context.http, credentials, '/spot/history/trade', tradeQuery, context.clock()),
    ) as Array<Record<string, unknown>>;
    for (const raw of trades) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      if (id === null) continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'trade.symbol').toUpperCase();
      const side = (optionalString(raw.side) ?? '').toUpperCase();
      const isBuy = side === 'BUY';
      const quantity = optionalDecimalValue(raw.quantity) ?? '0';
      const price = optionalDecimalValue(raw.price);
      const total = price === null ? null : multiplyDecimals(price, quantity);
      const currency = quoteFromSymbol(symbol);
      output.push({
        id: `cryptomkt-t-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: 'settled',
        symbol,
        name: symbol,
        currency,
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(raw.fee) === null ? null : absDecimal(optionalDecimalValue(raw.fee) ?? '0'),
        tradeDate: requireIsoTimestamp(BROKER_ID, raw.timestamp, 'trade.timestamp'),
        settlementDate: null,
        description: `CryptoMarket ${isBuy ? 'buy' : 'sell'} ${absDecimal(quantity)} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from side; buy is buy, sell is sell.',
          amount: 'Derived as price × quantity; buys are negative and sells positive.',
          fee: 'Reported fee; negative rebates are shown as a positive fee.',
          currency: 'Derived from the quote suffix of the symbol.',
          costBasis: 'CryptoMarket trade history does not report cost basis.',
          settlementDate: 'CryptoMarket trade history does not report a settlement date.',
        }),
      });
    }

    const walletQuery: Record<string, string | undefined> = {};
    if (query?.from !== undefined) walletQuery.from = new Date(range.fromMs ?? 0).toISOString();
    if (query?.to !== undefined) walletQuery.till = new Date(range.toMs ?? 0).toISOString();
    const walletRows = asArray(
      await cryptoMktGet<unknown>(context.http, credentials, '/wallet/transactions', walletQuery, context.clock()),
    ) as Array<Record<string, unknown>>;
    for (const raw of walletRows) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      if (id === null) continue;
      const native = (raw.native !== null && typeof raw.native === 'object')
        ? (raw.native as Record<string, unknown>)
        : {};
      const type = mapWalletType(optionalString(raw.type));
      const currency = optionalString(native.currency)?.toUpperCase() ?? 'CLP';
      const amountRaw = optionalDecimalValue(native.amount);
      const amount = amountRaw === null
        ? null
        : type === 'withdrawal'
          ? `-${absDecimal(amountRaw)}`
          : type === 'deposit'
            ? absDecimal(amountRaw)
            : amountRaw;
      output.push({
        id: `cryptomkt-w-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: mapWalletStatus(optionalString(raw.status)),
        symbol: null,
        name: null,
        currency,
        quantity: null,
        price: null,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(native.fee),
        tradeDate: requireIsoTimestamp(BROKER_ID, raw.created_at, 'transaction.created_at'),
        settlementDate: null,
        description: optionalString(raw.subtype) ?? optionalString(raw.type),
        fieldNotes: notes({
          type: 'Mapped from wallet transaction type; transfers and conversions map to transfer or other.',
          symbol: 'Wallet transactions are not tied to one instrument.',
          quantity: 'Wallet transactions report cash movements only.',
          amount: 'Deposits are positive and withdrawals are negative; transfers keep the reported sign.',
          fee: 'Reported native fee when present.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // CryptoMarket API keys are deleted by the user on the API settings page.
  }
}
