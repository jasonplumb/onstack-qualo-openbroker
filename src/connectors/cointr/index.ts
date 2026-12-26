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

const BROKER_ID = 'COINTR';
const BASE_URL = 'https://api.cointr.com';
const CASH = new Set(['TRY', 'USD', 'EUR', 'USDT', 'USDC', 'BUSD']);

type CointrCredentials = { apiKey: string; apiSecret: string; passphrase: string; symbol: string | null };

function normalizeCredentials(input: Credentials): CointrCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const passphrase = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || passphrase.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'CoinTR credentials require apiKey, apiSecret and passphrase.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, passphrase, symbol: optionalString(input.symbol)?.toUpperCase() ?? null };
}

function quoteFromSymbol(symbol: string): string {
  const upper = symbol.toUpperCase();
  for (const quote of ['USDT', 'USDC', 'TRY', 'USD', 'EUR', 'BTC', 'ETH']) {
    if (upper.endsWith(quote) && upper.length > quote.length) return quote;
  }
  return 'USDT';
}

function unixToIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(num)) return null;
  return isoFromUnix(num, Math.abs(num) < 1e12 ? 's' : 'ms');
}

async function cointrGet<T>(
  http: ConnectorContext['http'],
  credentials: CointrCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const entries = Object.entries(query ?? {})
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    .map(([key, value]): [string, string] => [key, String(value)])
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  const params = new URLSearchParams();
  for (const [key, value] of entries) params.append(key, value);
  const queryString = params.toString();
  const timestamp = String(now.getTime());
  const payload = `${timestamp}GET${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const signature = createHmac('sha256', credentials.apiSecret).update(payload).digest('base64');
  const response = await requestJson<{ code?: string; msg?: string; message?: string; data?: T }>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: {
        'ACCESS-KEY': credentials.apiKey,
        'ACCESS-SIGN': signature,
        'ACCESS-PASSPHRASE': credentials.passphrase,
        'ACCESS-TIMESTAMP': timestamp,
        locale: 'en-US',
        'Content-Type': 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.passphrase, signature],
  );
  if (response !== null && typeof response === 'object' && response.code !== undefined && response.code !== '00000') {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.msg) ?? optionalString(response.message) ?? 'CoinTR rejected the request.', {
      brokerId: BROKER_ID,
      details: { cointrCode: String(response.code) },
    });
  }
  return (response?.data ?? {}) as T;
}

/** CoinTR Spot API v2 connector, read only. Self-serve API key with Read-Only permission. */
export class CointrConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'CoinTR',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.cointr.com/api-doc/common/quick-start',
    icon: 'assets/icons/COINTR.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'CoinTR uses an API key, secret and passphrase.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await cointrGet(request.http, credentials, '/api/v2/spot/account/info', undefined, request.clock());
    return { status: 'connected', credentials: request.auth.credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'cointr-main', brokerId: BROKER_ID, name: 'CoinTR Spot account', type: 'crypto', currency: 'TRY', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await cointrGet<unknown>(
        context.http,
        credentials,
        '/api/v2/spot/account/assets',
        { assetType: 'all' },
        context.clock(),
      ),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.coin, 'assets.coin').toUpperCase();
      const available = optionalDecimalValue(raw.available) ?? '0';
      const frozen = optionalDecimalValue(raw.frozen) ?? '0';
      const locked = optionalDecimalValue(raw.locked) ?? '0';
      const cash = addDecimals(addDecimals(available, frozen), locked);
      if (cash === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: available,
        marketValue: null,
        totalValue: cash,
        updatedAt: unixToIso(raw.uTime) ?? now,
        fieldNotes: notes({
          cash: 'Derived as available plus frozen plus locked.',
          buyingPower: 'Reported available.',
          marketValue: 'CoinTR spot balances do not include a market value.',
          totalValue: 'Equal to available plus frozen plus locked.',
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
        currency: 'TRY',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'CoinTR spot balances do not give a quote currency; TRY is the default label.',
          price: 'CoinTR spot balances do not return a unit price.',
          averagePrice: 'CoinTR spot balances do not return an average cost.',
          marketValue: 'CoinTR spot balances do not return a market value.',
          unrealizedPnl: 'CoinTR spot balances do not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    if (credentials.symbol === null) return [];
    const limit = Math.min(normalizeLimit(query?.limit, 100), 100);
    const range = parseQueryRange(query);
    const params: Record<string, string | number | undefined> = { symbol: credentials.symbol, limit };
    if (range.fromMs !== null) params.startTime = range.fromMs;
    if (range.toMs !== null) params.endTime = range.toMs;
    const rows = asArray(
      await cointrGet<unknown>(context.http, credentials, '/api/v2/spot/trade/fills', params, context.clock()),
    ) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.tradeId === undefined ? undefined : String(raw.tradeId));
      const tradeDate = unixToIso(raw.cTime);
      if (id === null || tradeDate === null) continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'fills.symbol').toUpperCase();
      const isBuy = (optionalString(raw.side) ?? '').toLowerCase() === 'buy';
      const quantity = optionalDecimalValue(raw.size) ?? '0';
      const price = optionalDecimalValue(raw.priceAvg);
      const feeDetail = (raw.feeDetail !== null && typeof raw.feeDetail === 'object')
        ? (raw.feeDetail as Record<string, unknown>)
        : {};
      const reportedAmount = optionalDecimalValue(raw.amount);
      const total = reportedAmount ?? (price === null ? null : multiplyDecimals(price, quantity));
      output.push({
        id: `cointr-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: 'settled',
        symbol,
        name: symbol,
        currency: quoteFromSymbol(symbol),
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(feeDetail.totalFee) === null ? null : absDecimal(optionalDecimalValue(feeDetail.totalFee) ?? '0'),
        tradeDate,
        settlementDate: null,
        description: `CoinTR ${isBuy ? 'buy' : 'sell'} ${absDecimal(quantity)} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from side; buy is buy, sell is sell.',
          amount: 'Uses reported amount, or price × size when absent; buys are negative and sells positive.',
          fee: 'Uses feeDetail.totalFee; negative fees are shown as a positive fee.',
          currency: 'Derived from the quote token in the symbol.',
          costBasis: 'CoinTR fills do not report cost basis.',
          settlementDate: 'CoinTR fills do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // CoinTR API keys are deleted by the user in CoinTR API Key Management.
  }
}
