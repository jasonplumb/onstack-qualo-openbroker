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
  arrayAtKey,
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

const BROKER_ID = 'DELTA';
const BASE_URL = 'https://api.delta.exchange';
const FIAT = new Set(['USD', 'USDT', 'USDC', 'INR', 'EUR', 'GBP']);

type DeltaCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): DeltaCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Delta Exchange credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function deltaGet<T>(
  http: ConnectorContext['http'],
  credentials: DeltaCredentials,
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
  const queryPart = queryString.length > 0 ? `?${queryString}` : '';
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`GET${timestamp}${path}${queryPart}`)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}${queryPart}`,
      headers: { 'api-key': credentials.apiKey, timestamp, signature, 'Content-Type': 'application/json' },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function mapTransactionType(rawType: string | null): TransactionType {
  const text = (rawType ?? '').toLowerCase();
  if (text.includes('deposit') || text.includes('funding') || text.includes('cashflow')) return text.includes('funding') ? 'other' : 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('fee') || text.includes('commission')) return 'fee';
  return 'other';
}

/** Delta Exchange REST API v2 connector, read only. API key with Read Data permission. */
export class DeltaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Delta Exchange',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.delta.exchange/',
    icon: 'assets/icons/DELTA.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Delta Exchange uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await deltaGet(request.http, credentials, '/v2/wallet/balances', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'delta-main', brokerId: BROKER_ID, name: 'Delta Exchange account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await deltaGet<unknown>(context.http, credentials, '/v2/wallet/balances', {}, context.clock());
    const rows = arrayAtKey((response as Record<string, unknown> | null)?.result ?? response, 'result');
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.asset_symbol, 'wallet.asset_symbol').toUpperCase();
      const balance = optionalDecimalValue(raw.balance) ?? '0';
      const available = optionalDecimalValue(raw.available_balance);
      const positionMargin = optionalDecimalValue(raw.position_margin) ?? '0';
      const orderMargin = optionalDecimalValue(raw.order_margin) ?? '0';
      const cash = addDecimals(balance, addDecimals(positionMargin, orderMargin));
      if (balance === '0' && (available ?? '0') === '0' && cash === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: balance,
        buyingPower: available,
        marketValue: null,
        totalValue: cash,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported wallet balance for the asset.',
          buyingPower: 'Reported available_balance.',
          marketValue: 'Delta wallet balances do not include a market value.',
          totalValue: 'Derived as balance plus position_margin and order_margin.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await deltaGet<unknown>(context.http, credentials, '/v2/positions/margined', {}, context.clock());
    const rows = arrayAtKey((response as Record<string, unknown> | null)?.result ?? response, 'result');
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const sizeRaw = optionalDecimalValue(raw.size);
      if (sizeRaw === null || sizeRaw === '0') continue;
      const symbol = requireString(BROKER_ID, raw.product_symbol ?? (raw.product as Record<string, unknown> | null)?.symbol, 'position.product_symbol');
      const product = (raw.product as Record<string, unknown> | null) ?? null;
      const quote = optionalString((product?.quoting_asset as Record<string, unknown> | null)?.symbol) ?? 'USD';
      const averagePrice = optionalDecimalValue(raw.entry_price);
      const markPrice = optionalDecimalValue(raw.mark_price);
      const quantity = absDecimal(sizeRaw);
      const marketValue = markPrice === null ? null : multiplyDecimals(markPrice, quantity);
      output.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString((product as Record<string, unknown> | null)?.description) ?? symbol,
        assetClass: 'crypto',
        currency: quote.toUpperCase(),
        quantity,
        side: sizeRaw.startsWith('-') ? 'short' : 'long',
        price: markPrice,
        averagePrice,
        costBasis: optionalDecimalValue(raw.margin),
        marketValue,
        unrealizedPnl: optionalDecimalValue(raw.unrealized_pnl),
        asOf: now,
        fieldNotes: notes({
          quantity: 'Absolute position size in contracts; side shows long or short.',
          price: 'Reported mark_price.',
          marketValue: markPrice === null ? 'Delta position response has no mark_price.' : 'Derived as mark_price multiplied by contract size; the contract multiplier is not applied.',
          costBasis: 'Reported position margin, not the entry cost of the position.',
          currency: 'Quote asset of the product, or USD when the product object is absent.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await deltaGet<unknown>(context.http, credentials, '/v2/wallet/transactions', {}, context.clock());
    const rows = arrayAtKey((response as Record<string, unknown> | null)?.result ?? response, 'result');
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      const createdAt = isoFromUnix(raw.created_at, 'ms');
      if (id === null || createdAt === null) continue;
      const rawType = optionalString(raw.transaction_type);
      const currency = optionalString(raw.asset_symbol)?.toUpperCase() ?? 'USD';
      const amount = optionalDecimalValue(raw.amount);
      const type = mapTransactionType(rawType);
      output.push({
        id: `delta-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: null,
        name: null,
        currency,
        quantity: null,
        price: null,
        costBasis: null,
        amount,
        fee: null,
        tradeDate: createdAt,
        settlementDate: null,
        description: rawType,
        fieldNotes: notes({
          type: 'Mapped from transaction_type; funding and settlement rows map to other.',
          symbol: 'Wallet transactions are not tied to one instrument.',
          quantity: 'Wallet transactions report cash movements only.',
          status: 'Delta wallet transactions are posted entries and are treated as settled.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Delta Exchange API keys are revoked by the user on the Delta Exchange website.
  }
}
