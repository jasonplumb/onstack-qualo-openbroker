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
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BUDA';
const BASE_URL = 'https://www.buda.com';
const FIAT = new Set(['CLP', 'COP', 'PEN', 'BOB', 'VES', 'ARS', 'BRL', 'USD']);

type BudaCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BudaCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Buda credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function budaGet<T>(
  http: ConnectorContext['http'],
  credentials: BudaCredentials,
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
  const apiPath = `/api/v2${path}`;
  const pathWithQuery = `${apiPath}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const nonce = String(now.getTime() * 1000);
  const signature = createHmac('sha384', credentials.apiSecret)
    .update(`GET ${pathWithQuery} ${nonce}`)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${pathWithQuery}`,
      headers: {
        'X-SBTC-APIKEY': credentials.apiKey,
        'X-SBTC-NONCE': nonce,
        'X-SBTC-SIGNATURE': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function amountOf(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  return optionalDecimalValue(value[0]);
}

function currencyOf(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const text = optionalString(value[1]);
  return text === null ? null : text.toUpperCase();
}

/** Buda.com REST API v2 connector, read only. Self-serve API key with selectable permission levels. */
export class BudaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Buda',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'http://api.buda.com/en',
    icon: 'assets/icons/BUDA.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Buda uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await budaGet(request.http, credentials, '/balances', undefined, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'buda-main', brokerId: BROKER_ID, name: 'Buda account', type: 'crypto', currency: 'CLP', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await budaGet<{ balances?: unknown }>(
      context.http,
      credentials,
      '/balances',
      undefined,
      context.clock(),
    );
    const rows = asArray(response?.balances) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.id, 'balance.id').toUpperCase();
      const cash = amountOf(raw.amount) ?? '0';
      const buyingPower = amountOf(raw.available_amount);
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
          cash: 'Reported total amount including frozen and pending withdrawal amounts.',
          buyingPower: 'Reported available_amount.',
          marketValue: 'Buda balances do not include a market value.',
          totalValue: 'Equal to the reported amount.',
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
          currency: 'Buda balances do not give a quote currency; CLP is the default label.',
          price: 'Buda balances do not return a unit price.',
          averagePrice: 'Buda balances do not return an average cost.',
          marketValue: 'Buda balances do not return a market value.',
          unrealizedPnl: 'Buda balances do not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const market = optionalString(context.credentials.market)?.toLowerCase() ?? null;
    if (market === null) return [];
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await budaGet<{ orders?: unknown }>(
      context.http,
      credentials,
      `/markets/${encodeURIComponent(market)}/orders`,
      { state: 'traded' },
      context.clock(),
    );
    const rows = asArray(response?.orders) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      if (id === null) continue;
      const tradeDate = requireIsoTimestamp(BROKER_ID, raw.created_at, 'order.created_at');
      const isBuy = (optionalString(raw.type) ?? '').toLowerCase() === 'bid';
      const quantity = optionalDecimalValue(amountOf(raw.traded_amount) ?? amountOf(raw.original_amount) ?? '0') ?? '0';
      const total = amountOf(raw.total_exchanged);
      const price = optionalDecimalValue(amountOf(raw.limit)) ?? (total === null || quantity === '0' ? null : multiplyDecimals(total, quantity));
      const currency = currencyOf(raw.total_exchanged) ?? optionalString(raw.fee_currency)?.toUpperCase() ?? market.split('-')[1]?.toUpperCase() ?? 'CLP';
      const symbol = optionalString(raw.market_id)?.toUpperCase() ?? market.toUpperCase();
      const fee = amountOf(raw.paid_fee);
      output.push({
        id: `buda-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: (optionalString(raw.state) ?? '').toLowerCase() === 'traded' ? 'settled' : 'unknown',
        symbol,
        name: symbol,
        currency,
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
        fee,
        tradeDate,
        settlementDate: null,
        description: `Buda ${isBuy ? 'buy' : 'sell'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from type; Bid is buy, Ask is sell.',
          price: 'Uses limit price when present; otherwise derived as total_exchanged divided by traded_amount.',
          amount: 'Reported total_exchanged; buys are negative and sells positive.',
          costBasis: 'Buda order history does not report cost basis.',
          settlementDate: 'Buda order history does not report a settlement date.',
          currency: 'Quote currency of total_exchanged, or the quote currency from the market credential.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Buda API keys are deleted by the user on the Buda API keys page.
  }
}
