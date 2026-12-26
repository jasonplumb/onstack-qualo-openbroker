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

const BROKER_ID = 'BITRUE';
const BASE_URL = 'https://openapi.bitrue.com';
const CASH = new Set(['USD', 'EUR', 'GBP', 'USDT', 'USDC', 'BUSD', 'TUSD', 'DAI', 'TRY', 'IDR']);

type BitrueCredentials = { apiKey: string; apiSecret: string; symbol: string | null };

function normalizeCredentials(input: Credentials): BitrueCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bitrue credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, symbol: optionalString(input.symbol)?.toUpperCase() ?? null };
}

async function bitrueGet<T>(
  http: ConnectorContext['http'],
  credentials: BitrueCredentials,
  path: string,
  query: Array<[string, string]> = [],
  now: Date = new Date(),
): Promise<T> {
  const entries: Array<[string, string]> = [...query, ['timestamp', String(now.getTime())]];
  const queryString = entries.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  const signature = createHmac('sha256', credentials.apiSecret).update(queryString).digest('hex');
  const response = await requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}?${queryString}&signature=${signature}`,
      headers: { 'X-MBX-APIKEY': credentials.apiKey },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (response !== null && typeof response === 'object' && !Array.isArray(response)) {
    const record = response as Record<string, unknown>;
    if (typeof record.code === 'number' && record.code < 0) {
      throw new OpenBrokerError('BROKER_ERROR', optionalString(record.msg) ?? 'Bitrue rejected the request.', {
        brokerId: BROKER_ID,
        details: { bitrueCode: String(record.code) },
      });
    }
  }
  return response;
}

/** Bitrue Spot API connector, read only. Self-serve API key with read permission. */
export class BitrueConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitrue',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://github.com/Bitrue-exchange/Spot-official-api-docs',
    icon: 'assets/icons/BITRUE.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bitrue uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitrueGet(request.http, credentials, '/api/v1/account', [['recvWindow', '5000']], request.clock());
    return { status: 'connected', credentials: request.auth.credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitrue-main', brokerId: BROKER_ID, name: 'Bitrue Spot account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await bitrueGet<{ balances?: unknown; updateTime?: unknown }>(
      context.http,
      credentials,
      '/api/v1/account',
      [['recvWindow', '5000']],
      context.clock(),
    );
    const rows = asArray(data?.balances) as Array<Record<string, unknown>>;
    const updatedAt = isoFromUnix(data?.updateTime, 'ms') ?? context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.asset, 'account.balances.asset').toUpperCase();
      const free = optionalDecimalValue(raw.free) ?? '0';
      const locked = optionalDecimalValue(raw.locked) ?? '0';
      const cash = addDecimals(free, locked);
      if (cash === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: free,
        marketValue: null,
        totalValue: cash,
        updatedAt,
        fieldNotes: notes({
          cash: 'Derived as free plus locked.',
          buyingPower: 'Reported free balance.',
          marketValue: 'Bitrue spot balances do not include a market value.',
          totalValue: 'Equal to free plus locked.',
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
          currency: 'Bitrue spot balances do not give a quote currency; USDT is the default label.',
          price: 'Bitrue spot balances do not return a unit price.',
          averagePrice: 'Bitrue spot balances do not return an average cost.',
          marketValue: 'Bitrue spot balances do not return a market value.',
          unrealizedPnl: 'Bitrue spot balances do not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    if (credentials.symbol === null) return [];
    const limit = Math.min(normalizeLimit(query?.limit, 100), 1000);
    const range = parseQueryRange(query);
    const params: Array<[string, string]> = [['symbol', credentials.symbol]];
    if (range.fromMs !== null) params.push(['startTime', String(range.fromMs)]);
    if (range.toMs !== null) params.push(['endTime', String(range.toMs)]);
    params.push(['limit', String(limit)], ['recvWindow', '5000']);
    const rows = asArray(
      await bitrueGet<unknown>(context.http, credentials, '/api/v2/myTrades', params, context.clock()),
    ) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.tradeId === undefined ? undefined : String(raw.tradeId)) ??
        optionalString(raw.id === undefined ? undefined : String(raw.id));
      const tradeDate = isoFromUnix(raw.time, 'ms');
      if (id === null || tradeDate === null) continue;
      const price = optionalDecimalValue(raw.price);
      const quantity = optionalDecimalValue(raw.qty) ?? '0';
      const isBuy = raw.isBuyer === true;
      const total = price === null ? null : multiplyDecimals(price, quantity);
      const symbol = optionalString(raw.symbol)?.toUpperCase() ?? credentials.symbol;
      output.push({
        id: `bitrue-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(raw.commissionAsset)?.toUpperCase() ?? 'USDT',
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(raw.commission),
        tradeDate,
        settlementDate: null,
        description: `Bitrue ${isBuy ? 'buy' : 'sell'} ${absDecimal(quantity)} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from isBuyer; true is buy, false is sell.',
          amount: 'Derived as price × qty; buys are negative and sells positive.',
          fee: 'Reported commission; commissionAsset is used as the fee currency.',
          costBasis: 'Bitrue trade history does not report cost basis.',
          settlementDate: 'Bitrue trade history does not report a settlement date.',
          currency: 'Uses commissionAsset when present, otherwise USDT.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bitrue API keys are deleted by the user on the Bitrue API page.
  }
}
