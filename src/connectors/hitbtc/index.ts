import { absDecimal, addDecimals, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'HITBTC';
const BASE_URL = 'https://api.hitbtc.com/api/3';
const FIAT = new Set(['USD', 'USDT', 'USDC', 'EUR', 'GBP']);

type HitbtcCredentials = { apiKey: string; apiSecret: string; symbol: string };

function normalizeCredentials(input: Credentials): HitbtcCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'HitBTC credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  const symbol = typeof input.symbol === 'string' ? input.symbol.trim() : '';
  return { apiKey, apiSecret, symbol };
}

function basicAuth(credentials: HitbtcCredentials): string {
  return `Basic ${Buffer.from(`${credentials.apiKey}:${credentials.apiSecret}`, 'utf8').toString('base64')}`;
}

async function hitbtcGet<T>(
  http: ConnectorContext['http'],
  credentials: HitbtcCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const auth = basicAuth(credentials);
  return requestJson<T>(
    http,
    { url: `${BASE_URL}${path}`, headers: { Authorization: auth }, query },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, auth],
  );
}

function mapSide(value: string | null): TransactionType {
  const text = (value ?? '').toLowerCase();
  if (text === 'buy' || text === 'bid') return 'buy';
  if (text === 'sell' || text === 'ask') return 'sell';
  return 'other';
}

/** HitBTC API v3 connector, read only. Uses a self-serve API key with read permissions. */
export class HitbtcConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'HitBTC',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api.hitbtc.com/',
    icon: 'assets/icons/HITBTC.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'HitBTC uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await hitbtcGet(request.http, credentials, '/wallet/balance');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'hitbtc-main', brokerId: BROKER_ID, name: 'HitBTC account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await hitbtcGet<unknown>(context.http, credentials, '/wallet/balance');
    const rows = Array.isArray(response) ? response : asArray((response as Record<string, unknown> | null)?.data);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const currency = requireString(BROKER_ID, raw.currency, 'balance.currency').toUpperCase();
      const available = optionalDecimalValue(raw.available) ?? '0';
      const reserved = optionalDecimalValue(raw.reserved) ?? '0';
      const total = addDecimals(available, reserved);
      if (Number(total) === 0) continue;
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
          cash: 'Derived as reported available + reserved in asset units.',
          buyingPower: 'Reported available balance.',
          marketValue: 'HitBTC balances are asset quantities without a quote-currency market value.',
          totalValue: 'Derived as reported available + reserved in asset units.',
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
          currency: 'HitBTC balances do not give a quote currency per asset; USDT is the default label.',
          price: 'HitBTC wallet balance does not return a price per unit.',
          averagePrice: 'HitBTC wallet balance does not return an average cost.',
          costBasis: 'HitBTC wallet balance does not return cost basis.',
          marketValue: 'HitBTC wallet balance does not return a market value.',
          unrealizedPnl: 'HitBTC wallet balance does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await hitbtcGet<unknown>(context.http, credentials, '/spot/history/trade', {
      ...(credentials.symbol.length === 0 ? {} : { symbol: credentials.symbol }),
      limit: Math.min(limit, 1000),
    });
    const rows = Array.isArray(response) ? response : asArray((response as Record<string, unknown> | null)?.data);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      if (id === null) continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'trade.symbol');
      const type = mapSide(optionalString(raw.side));
      const quantity = optionalDecimalValue(raw.quantity) ?? '0';
      const price = optionalDecimalValue(raw.price);
      const tradeDate = isoFromUnix(raw.timestamp, 'ms') ?? context.clock().toISOString();
      const gross = price === null ? null : multiplyDecimals(absDecimal(quantity), price);
      const fee = optionalDecimalValue(raw.fee);
      output.push({
        id: `hitbtc-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: symbol,
        currency: 'USDT',
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: gross === null ? null : type === 'sell' ? absDecimal(gross) : subtractDecimals('0', absDecimal(gross)),
        fee,
        tradeDate,
        settlementDate: null,
        description: `HitBTC ${type} ${symbol}`,
        fieldNotes: notes({
          currency: 'HitBTC spot trades are labelled in USDT unless the symbol states otherwise.',
          costBasis: 'HitBTC trade history does not report cost basis.',
          amount: 'Derived as quantity × price, signed by side.',
          fee: 'Reported fee when present.',
          settlementDate: 'HitBTC spot trades settle immediately.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // HitBTC API keys are revoked by the user in API settings.
  }
}
