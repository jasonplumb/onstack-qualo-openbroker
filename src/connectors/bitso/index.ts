import { createHmac } from 'node:crypto';
import { absDecimal, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BITSO';
const BASE_URL = 'https://api.bitso.com';
const FIAT = new Set(['mxn', 'usd', 'eur', 'brl', 'argentine peso']);

type BitsoCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BitsoCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bitso credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function bitsoGet<T>(
  http: ConnectorContext['http'],
  credentials: BitsoCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  clock?: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) search.append(key, String(value));
  }
  const queryString = search.toString();
  const nonce = String((clock?.() ?? new Date()).getTime());
  const requestPath = `/api/v3${path}`;
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${nonce}GET${requestPath}${queryString}`)
    .digest('hex');
  const response = await requestJson<{ success?: boolean; payload?: unknown }>(
    http,
    {
      url: `${BASE_URL}${requestPath}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: { Authorization: `Bitso ${credentials.apiKey}:${nonce}:${signature}` },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (response.success === false) {
    throw new OpenBrokerError('BROKER_ERROR', 'Bitso rejected the request.', { brokerId: BROKER_ID });
  }
  return response.payload as T;
}

/** Bitso REST API v3 connector, read only. Uses a self-serve API key and secret. */
export class BitsoConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitso',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.bitso.com/bitso-api/docs/get-account-balance',
    icon: 'assets/icons/BITSO.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bitso uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitsoGet(request.http, credentials, '/balance/', undefined, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitso-main', brokerId: BROKER_ID, name: 'Bitso account', type: 'crypto', currency: 'MXN', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const payload = await bitsoGet<Record<string, unknown>>(context.http, credentials, '/balance/', undefined, context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(payload.balances) as Array<Record<string, unknown>>) {
      const currency = requireString(BROKER_ID, row.currency, 'balance.currency').toUpperCase();
      const total = optionalDecimalValue(row.total) ?? '0';
      if (Number(total) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: total,
        buyingPower: optionalDecimalValue(row.available) ?? '0',
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported total balance in currency units.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Bitso balances are asset quantities without a quote-currency market value.',
          totalValue: 'Reported total balance in currency units.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances
      .filter((balance) => !FIAT.has(balance.currency.toLowerCase()))
      .map((balance) => ({
        id: `${accountId}:${balance.currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: balance.currency,
        name: balance.currency,
        assetClass: 'crypto' as const,
        currency: 'MXN',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Bitso balance rows do not give a quote currency per asset; MXN is the default label.',
          price: 'Bitso balance endpoint does not return a price per unit.',
          averagePrice: 'Bitso balance endpoint does not return an average cost.',
          costBasis: 'Bitso balance endpoint does not return cost basis.',
          marketValue: 'Bitso balance endpoint does not return a quote-currency market value.',
          unrealizedPnl: 'Bitso balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const payload = await bitsoGet<unknown>(
      context.http,
      credentials,
      '/user_trades/',
      { limit: Math.min(limit, 100) },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of asArray(payload) as Array<Record<string, unknown>>) {
      const id = optionalString(row.tid) ?? optionalString(row.trade_id) ?? optionalString(row.oid);
      if (id === null) continue;
      const book = optionalString(row.book) ?? 'unknown';
      const [major = 'unknown', minor = 'mxn'] = book.toLowerCase().split('_');
      const side = (optionalString(row.side) ?? optionalString(row.maker_side) ?? '').toLowerCase();
      const isSell = side.includes('sell');
      const quantity = absDecimal(optionalDecimalValue(row.amount) ?? '0');
      const price = optionalDecimalValue(row.price);
      const gross = price === null ? null : multiplyDecimals(quantity, price);
      const createdAt = row.created_at;
      const tradeDate =
        isoFromUnix(createdAt, 'ms') ??
        isoFromUnix(createdAt, 's') ??
        requireIsoTimestamp(BROKER_ID, createdAt ?? context.clock().toISOString(), 'trade.created_at');
      output.push({
        id: `bitso-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: side.includes('buy') ? 'buy' : isSell ? 'sell' : 'other',
        status: 'settled',
        symbol: `${major.toUpperCase()}/${minor.toUpperCase()}`,
        name: `${major.toUpperCase()}/${minor.toUpperCase()}`,
        currency: minor.toUpperCase(),
        quantity,
        price,
        costBasis: null,
        amount: gross === null ? null : isSell ? gross : subtractDecimals('0', gross),
        fee: optionalDecimalValue(row.fees_amount),
        tradeDate,
        settlementDate: null,
        description: `Bitso ${side || 'trade'} ${major.toUpperCase()}/${minor.toUpperCase()}`,
        fieldNotes: notes({
          type: 'Mapped from the reported side or maker_side; other when the side is not stated.',
          currency: 'Quote currency is the second part of the Bitso book symbol.',
          costBasis: 'Bitso user trades do not report cost basis.',
          amount: 'Derived as amount × price, signed by side.',
          fee: 'Reported fees_amount.',
          settlementDate: 'Bitso spot trades settle immediately.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bitso API keys are deleted by the user in account settings.
  }
}
