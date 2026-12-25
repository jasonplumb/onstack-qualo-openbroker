import { createHmac } from 'node:crypto';
import { absDecimal, multiplyDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'BITOPRO';
const BASE_URL = 'https://api.bitopro.com/v3';
const FIAT = new Set(['TWD', 'USD', 'EUR', 'JPY', 'USDt', 'USDT', 'USDC']);

type BitoproCredentials = { apiKey: string; apiSecret: string; email: string };

function normalizeCredentials(input: Credentials): BitoproCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const email = typeof input.email === 'string' ? input.email.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || email.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'BitoPro credentials require apiKey, apiSecret and email.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, email };
}

async function bitoproGet<T>(
  http: ConnectorContext['http'],
  credentials: BitoproCredentials,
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
  const payload = Buffer.from(
    JSON.stringify({ identity: credentials.email, nonce: now.getTime() }),
    'utf8',
  ).toString('base64');
  const signature = createHmac('sha384', credentials.apiSecret).update(payload).digest('hex');
  const response = await requestJson<{ data?: T }>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: {
        'X-BITOPRO-APIKEY': credentials.apiKey,
        'X-BITOPRO-PAYLOAD': payload,
        'X-BITOPRO-SIGNATURE': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.email, payload, signature],
  );
  return (response?.data ?? []) as T;
}

/** BitoPro v3 REST API connector, read only. Self-serve API key with selectable read permissions. */
export class BitoproConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'BitoPro',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://github.com/bitoex/bitopro-official-api-docs',
    icon: 'assets/icons/BITOPRO.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'BitoPro uses an API key, secret and account email.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitoproGet(request.http, credentials, '/accounts/balance', undefined, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitopro-main', brokerId: BROKER_ID, name: 'BitoPro account', type: 'crypto', currency: 'TWD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await bitoproGet<unknown>(context.http, credentials, '/accounts/balance', undefined, context.clock()),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.currency, 'balance.currency').toUpperCase();
      const cash = optionalDecimalValue(raw.amount) ?? '0';
      const buyingPower = optionalDecimalValue(raw.available);
      if (cash === '0' && (buyingPower ?? '0') === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower,
        marketValue: null,
        totalValue: cash,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported total amount including staked balance.',
          buyingPower: 'Reported available amount.',
          marketValue: 'BitoPro balances do not include a market value.',
          totalValue: 'Equal to the reported total amount.',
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
          currency: 'BitoPro balances do not give a quote currency; TWD is the default label.',
          price: 'BitoPro balances do not return a unit price.',
          averagePrice: 'BitoPro balances do not return an average cost.',
          marketValue: 'BitoPro balances do not return a market value.',
          unrealizedPnl: 'BitoPro balances do not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const pair = optionalString(context.credentials.pair)?.toLowerCase() ?? null;
    if (pair === null) return [];
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const rows = asArray(
      await bitoproGet<unknown>(
        context.http,
        credentials,
        `/orders/trades/${encodeURIComponent(pair)}`,
        undefined,
        context.clock(),
      ),
    ) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const tradeId = optionalString(raw.tradeId === undefined ? undefined : String(raw.tradeId));
      const createdAt = isoFromUnix(raw.createdTimestamp ?? raw.timestamp, 'ms');
      if (tradeId === null || createdAt === null) continue;
      const action = (optionalString(raw.action) ?? '').toUpperCase();
      const isBuy = action === 'BUY';
      const quantity = optionalDecimalValue(raw.baseAmount) ?? '0';
      const price = optionalDecimalValue(raw.price);
      const quoteAmount = optionalDecimalValue(raw.quoteAmount);
      const currency = optionalString(raw.feeSymbol)?.toUpperCase() ?? pair.split('_')[1]?.toUpperCase() ?? 'TWD';
      const symbol = pair.replace('_', '-').toUpperCase();
      const total = quoteAmount ?? (price === null ? null : multiplyDecimals(price, quantity));
      output.push({
        id: `bitopro-${tradeId}`,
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
        fee: optionalDecimalValue(raw.fee),
        tradeDate: createdAt,
        settlementDate: null,
        description: `BitoPro ${isBuy ? 'buy' : 'sell'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from action; BUY is buy, SELL is sell.',
          amount: 'Reported quoteAmount, or price × baseAmount when absent; buys are negative and sells positive.',
          costBasis: 'BitoPro trade history does not report cost basis.',
          settlementDate: 'BitoPro trade history does not report a settlement date.',
          currency: 'Uses feeSymbol, or the quote currency from the pair credential.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // BitoPro API keys are deleted by the user on the BitoPro API management page.
  }
}
