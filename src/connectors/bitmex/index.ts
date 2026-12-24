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
  TransactionStatus,
  TransactionType,
} from '../../core/types.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalIsoTimestamp,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BITMEX';
const ORIGIN = 'https://www.bitmex.com';
const SATOSHI = '0.00000001';

type BitmexCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BitmexCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'BitMEX credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function bitmexGet<T>(
  http: ConnectorContext['http'],
  credentials: BitmexCredentials,
  path: string,
  query?: Record<string, string | number | boolean | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    params.append(key, String(value));
  }
  const queryString = params.toString();
  const pathWithQuery = `/api/v1${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const expires = String(Math.floor(now.getTime() / 1000) + 10);
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`GET${pathWithQuery}${expires}`)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${ORIGIN}${pathWithQuery}`,
      headers: { 'api-key': credentials.apiKey, 'api-expires': expires, 'api-signature': signature },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function isSatoshi(currency: string): boolean {
  return currency.toLowerCase() === 'xbt';
}

function displayCurrency(currency: string): string {
  return isSatoshi(currency) ? 'BTC' : currency.toUpperCase();
}

function convertAmount(currency: string, value: string | null): string | null {
  if (value === null) return null;
  return isSatoshi(currency) ? multiplyDecimals(value, SATOSHI) : value;
}

function mapType(rawType: string | null): TransactionType {
  const text = (rawType ?? '').toLowerCase();
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('fee')) return 'fee';
  return 'other';
}

function mapStatus(rawStatus: string | null): TransactionStatus {
  const text = (rawStatus ?? '').toLowerCase();
  if (text === 'confirmed') return 'settled';
  if (text === 'pending') return 'pending';
  if (text === 'canceled' || text === 'cancelled' || text === 'failed') return 'cancelled';
  return 'unknown';
}

/** BitMEX REST API connector, read only. Self-serve API key; all keys can read margin and position data. */
export class BitmexConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'BitMEX',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.bitmex.com/api-explorer/bitmex-api',
    icon: 'assets/icons/BITMEX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'BitMEX uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitmexGet(request.http, credentials, '/user/margin', { currency: 'all' }, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitmex-main', brokerId: BROKER_ID, name: 'BitMEX account', type: 'crypto', currency: 'BTC', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await bitmexGet<unknown>(context.http, credentials, '/user/margin', { currency: 'all' }, context.clock());
    const rows = asArray(response);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const rawCurrency = requireString(BROKER_ID, raw.currency, 'margin.currency');
      const satoshi = isSatoshi(rawCurrency);
      const walletBalance = convertAmount(rawCurrency, optionalDecimalValue(raw.walletBalance));
      const marginBalance = convertAmount(rawCurrency, optionalDecimalValue(raw.marginBalance));
      const availableMargin = convertAmount(rawCurrency, optionalDecimalValue(raw.availableMargin));
      const cash = marginBalance ?? walletBalance ?? '0';
      if (cash === '0' && (availableMargin ?? '0') === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: displayCurrency(rawCurrency),
        cash,
        buyingPower: availableMargin,
        marketValue: null,
        totalValue: cash,
        updatedAt: now,
        fieldNotes: notes({
          cash: satoshi
            ? 'marginBalance converted from BitMEX XBt satoshis to BTC (1 XBt = 0.00000001 BTC).'
            : 'Reported marginBalance, or walletBalance when marginBalance is absent.',
          buyingPower: 'Reported availableMargin.',
          marketValue: 'BitMEX margin endpoint does not report a market value for open positions.',
          totalValue: 'Equal to marginBalance (wallet balance plus unrealized profit and loss).',
          currency: satoshi
            ? 'BitMEX XBt is reported as BTC.'
            : 'USDt balances are reported in the units returned by BitMEX without conversion.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await bitmexGet<unknown>(context.http, credentials, '/position', {}, context.clock());
    const rows = asArray(response);
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const quantityRaw = optionalDecimalValue(raw.currentQty);
      if (quantityRaw === null || quantityRaw === '0') continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'position.symbol');
      const rawCurrency = optionalString(raw.currency) ?? 'XBt';
      const satoshi = isSatoshi(rawCurrency);
      const averagePrice = optionalDecimalValue(raw.avgEntryPrice);
      const currentCost = optionalDecimalValue(raw.currentCost);
      const unrealizedPnl = convertAmount(rawCurrency, optionalDecimalValue(raw.unrealisedPnl ?? raw.unrealizedPnl));
      const negative = quantityRaw.startsWith('-');
      output.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: displayCurrency(rawCurrency),
        quantity: absDecimal(quantityRaw),
        side: negative ? 'short' : 'long',
        price: null,
        averagePrice,
        costBasis: satoshi ? convertAmount(rawCurrency, currentCost) : currentCost,
        marketValue: null,
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          quantity: 'Absolute contract quantity; side shows long or short.',
          price: 'BitMEX position endpoint does not return a mark price in this field set.',
          marketValue: 'Contract notional depends on the contract multiplier and mark price, so it is not derived here.',
          costBasis: satoshi
            ? 'currentCost converted from XBt satoshis to BTC.'
            : 'Reported currentCost in the settlement currency.',
          unrealizedPnl: satoshi
            ? 'unrealisedPnl converted from XBt satoshis to BTC.'
            : 'Reported unrealisedPnl in the settlement currency, when present.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await bitmexGet<unknown>(
      context.http,
      credentials,
      '/user/walletHistory',
      { count: Math.min(limit, 500), reverse: true },
      context.clock(),
    );
    const rows = asArray(response);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.transactID === undefined ? undefined : String(raw.transactID));
      const createdAt = optionalIsoTimestamp(BROKER_ID, raw.transactTime, 'walletHistory.transactTime');
      if (id === null || createdAt === null) continue;
      const rawCurrency = optionalString(raw.currency) ?? 'XBt';
      const amount = convertAmount(rawCurrency, optionalDecimalValue(raw.amount)) ?? '0';
      const fee = convertAmount(rawCurrency, optionalDecimalValue(raw.fee));
      const type = mapType(optionalString(raw.transactType));
      const rawStatus = optionalString(raw.transactStatus);
      output.push({
        id: `bitmex-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: mapStatus(rawStatus),
        symbol: null,
        name: null,
        currency: displayCurrency(rawCurrency),
        quantity: null,
        price: null,
        costBasis: null,
        amount,
        fee,
        tradeDate: createdAt,
        settlementDate: null,
        description: optionalString(raw.text) ?? optionalString(raw.transactType) ?? null,
        fieldNotes: notes({
          type: 'Mapped from transactType; profit, funding and affiliate entries map to other.',
          symbol: 'Wallet history rows are not tied to one instrument.',
          quantity: 'Wallet history reports cash movements only.',
          status: 'Confirmed maps to settled, Pending to pending, Canceled or Failed to cancelled.',
          amount: isSatoshi(rawCurrency)
            ? 'amount converted from XBt satoshis to BTC; sign is kept from BitMEX.'
            : 'Reported amount in the currency unit returned by BitMEX.',
          fee: isSatoshi(rawCurrency) ? 'fee converted from XBt satoshis to BTC.' : null,
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // BitMEX API keys are disabled or deleted by the user on the BitMEX website.
  }
}
