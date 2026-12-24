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

const BROKER_ID = 'ALTCOINTRADER';
const BASE_URL = 'https://api.altcointrader.co.za';
const FIAT = new Set(['ZAR', 'USD', 'USDT', 'USDC']);

type AltcointraderCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): AltcointraderCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'AltCoinTrader credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function altcointraderGet<T>(
  http: ConnectorContext['http'],
  credentials: AltcointraderCredentials,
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
  const signedPath = `${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const body = '';
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}\nGET\n${signedPath}\n${body}`)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${signedPath}`,
      headers: { 'X-API-KEY': credentials.apiKey, 'X-TIMESTAMP': timestamp, 'X-SIGNATURE': signature },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function mapSide(value: string | null): TransactionType {
  const text = (value ?? '').toLowerCase();
  if (text === 'buy') return 'buy';
  if (text === 'sell') return 'sell';
  return 'other';
}

/** AltCoinTrader REST API connector, read only. Key with the read permission. */
export class AltcointraderConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'AltCoinTrader',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.altcointrader.co.za/',
    icon: 'assets/icons/ALTCOINTRADER.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'AltCoinTrader uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await altcointraderGet(request.http, credentials, '/balances', undefined, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'altcointrader-main', brokerId: BROKER_ID, name: 'AltCoinTrader account', type: 'crypto', currency: 'ZAR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await altcointraderGet<unknown>(context.http, credentials, '/balances', undefined, context.clock());
    const rows = asArray(response);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.currency, 'balance.currency').toUpperCase();
      const available = optionalDecimalValue(raw.available) ?? '0';
      const reserved = optionalDecimalValue(raw.reserved) ?? '0';
      const total = optionalDecimalValue(raw.total) ?? addDecimals(available, reserved);
      if (Number(total) === 0 && Number(available) === 0) continue;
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
          cash: 'Reported total, or available + reserved when total is absent.',
          buyingPower: 'Reported available balance.',
          marketValue: 'AltCoinTrader balances are asset quantities without a quote-currency value.',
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
        currency: 'ZAR',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'AltCoinTrader balances do not give a quote currency; ZAR is the default label.',
          price: 'AltCoinTrader balance endpoint does not return a unit price.',
          averagePrice: 'AltCoinTrader balance endpoint does not return an average cost.',
          marketValue: 'AltCoinTrader balance endpoint does not return a market value.',
          unrealizedPnl: 'AltCoinTrader balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await altcointraderGet<unknown>(
      context.http,
      credentials,
      '/trades',
      {
        limit: Math.min(limit, 100),
        page: 1,
        ...(range.fromMs === null ? {} : { start_time: Math.floor(range.fromMs / 1000) }),
        ...(range.toMs === null ? {} : { end_time: Math.floor(range.toMs / 1000) }),
      },
      context.clock(),
    );
    const rows = asArray(response);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.trade_id) ?? optionalString(raw.order_id);
      if (id === null) continue;
      const createdAt = isoFromUnix(raw.timestamp, 's') ?? isoFromUnix(raw.timestamp, 'ms');
      if (createdAt === null) continue;
      const market = optionalString(raw.market)?.toUpperCase() ?? null;
      const side = mapSide(optionalString(raw.side));
      const quantity = optionalDecimalValue(raw.quantity);
      const price = optionalDecimalValue(raw.price);
      const total = optionalDecimalValue(raw.total_value) ?? (quantity !== null && price !== null ? multiplyDecimals(quantity, price) : null);
      output.push({
        id: `altcointrader-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: side,
        status: 'settled',
        symbol: market,
        name: market,
        currency: market?.endsWith('ZAR') ? 'ZAR' : 'ZAR',
        quantity: quantity === null ? null : absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : side === 'buy' ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(raw.fee),
        tradeDate: createdAt,
        settlementDate: null,
        description: `AltCoinTrader ${side} ${market ?? ''}`.trim(),
        fieldNotes: notes({
          type: 'Mapped from the trade side field.',
          currency: 'AltCoinTrader ZAR markets are labelled in ZAR.',
          amount: 'Buy trades are negative cash flow and sell trades are positive cash flow.',
          costBasis: 'AltCoinTrader trade history does not report cost basis.',
          settlementDate: 'AltCoinTrader trade history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // AltCoinTrader API keys are revoked by the user in the account.
  }
}
