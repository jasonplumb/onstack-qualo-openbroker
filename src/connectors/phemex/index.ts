import { createHmac } from 'node:crypto';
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

const BROKER_ID = 'PHEMEX';
const BASE_URL = 'https://api.phemex.com';

type PhemexCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): PhemexCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Phemex credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

/** Phemex reports account amounts in Ev units scaled by 1e8. */
function fromEv(value: unknown): string | null {
  const parsed = optionalDecimalValue(value);
  if (parsed === null) return null;
  const negative = parsed.startsWith('-');
  const clean = negative ? parsed.slice(1) : parsed;
  const [whole = '0', fraction = ''] = clean.split('.');
  const digits = `${whole}${fraction}`.padStart(9, '0');
  const cut = digits.length - 8;
  const intPart = digits.slice(0, cut).replace(/^0+(?=\d)/, '') || '0';
  const fracPart = digits.slice(cut).replace(/0+$/, '');
  const result = `${intPart}${fracPart.length > 0 ? `.${fracPart}` : ''}`;
  return negative && result !== '0' ? `-${result}` : result;
}

async function phemexGet<T>(
  http: ConnectorContext['http'],
  credentials: PhemexCredentials,
  path: string,
  params: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const query = search.toString();
  const expiry = String(Math.floor(clock().getTime() / 1000) + 60);
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${path}${query}${expiry}`)
    .digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}${query.length > 0 ? `?${query}` : ''}`,
      headers: {
        'x-phemex-access-token': credentials.apiKey,
        'x-phemex-request-expiry': expiry,
        'x-phemex-request-signature': signature,
        'content-type': 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function rowsFrom(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    for (const key of ['rows', 'list', 'trades', 'items']) {
      if (Array.isArray(record[key])) return record[key] as Array<Record<string, unknown>>;
    }
  }
  return [];
}

/** Phemex REST API connector, read only. Uses a user API key with read permission. */
export class PhemexConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Phemex',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://phemex-docs.github.io/',
    icon: 'assets/icons/PHEMEX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Phemex uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await phemexGet(request.http, credentials, '/accounts/accountPositions', { currency: 'USD' }, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'phemex-main', brokerId: BROKER_ID, name: 'Phemex account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const currency = optionalString(context.credentials.currency) ?? 'USD';
    const response = await phemexGet<{ code?: number; msg?: string; data?: { account?: Record<string, unknown> } }>(
      context.http,
      credentials,
      '/accounts/accountPositions',
      { currency },
      context.clock,
    );
    if (typeof response.code === 'number' && response.code !== 0) {
      throw new OpenBrokerError('BROKER_ERROR', optionalString(response.msg) ?? 'Phemex rejected the request.', {
        brokerId: BROKER_ID,
        details: { phemexCode: response.code },
      });
    }
    const account = response.data?.account;
    if (account === undefined || account === null) return [];
    const cash = fromEv(account.accountBalanceEv) ?? '0';
    if (Number(cash) === 0) return [];
    const used = fromEv(account.totalUsedBalanceEv) ?? '0';
    const available = subtractDecimals(cash, used);
    const now = context.clock().toISOString();
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(account.currency)?.toUpperCase() ?? currency,
        cash,
        buyingPower: available.startsWith('-') ? '0' : available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived from accountBalanceEv divided by 1e8.',
          buyingPower: 'Derived as (accountBalanceEv − totalUsedBalanceEv) divided by 1e8.',
          marketValue: 'Phemex accountPositions is a contract account balance without a quote-currency market value.',
          totalValue: 'Phemex accountPositions does not return a total account value.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const currency = optionalString(context.credentials.currency) ?? 'USD';
    const response = await phemexGet<{ code?: number; msg?: string; data?: { positions?: unknown } }>(
      context.http,
      credentials,
      '/accounts/accountPositions',
      { currency },
      context.clock,
    );
    if (typeof response.code === 'number' && response.code !== 0) {
      throw new OpenBrokerError('BROKER_ERROR', optionalString(response.msg) ?? 'Phemex rejected the request.', {
        brokerId: BROKER_ID,
        details: { phemexCode: response.code },
      });
    }
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of rowsFrom(response.data?.positions)) {
      const rawSize = optionalDecimalValue(row.size) ?? '0';
      if (Number(rawSize) === 0) continue;
      const sideText = (optionalString(row.side) ?? '').toLowerCase();
      if (sideText === 'none') continue;
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const quantity = absDecimal(rawSize);
      const averagePrice = optionalDecimalValue(row.avgEntryPrice);
      const markPrice = optionalDecimalValue(row.markPrice);
      const posCost = optionalDecimalValue(row.posCost);
      positions.push({
        id: `${accountId}:${symbol}:${sideText || 'net'}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: optionalString(row.currency)?.toUpperCase() ?? currency,
        quantity,
        side: sideText === 'short' || sideText === 'sell' ? 'short' : 'long',
        price: markPrice,
        averagePrice,
        costBasis: posCost,
        marketValue: markPrice === null ? null : multiplyDecimals(markPrice, quantity),
        unrealizedPnl: optionalDecimalValue(row.unrealizedPnl),
        asOf: now,
        fieldNotes: notes({
          currency: 'Reported position currency is used; the requested account currency is used when absent.',
          costBasis: 'Reported posCost when present.',
          marketValue: markPrice === null ? 'Phemex accountPositions does not return markPrice.' : 'Derived as markPrice × size.',
          unrealizedPnl: 'Reported unrealizedPnl when present.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const symbol = optionalString(context.credentials.symbol);
    if (symbol === null) return [];
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const nowMs = context.clock().getTime();
    const response = await phemexGet<{ code?: number; msg?: string; data?: unknown }>(
      context.http,
      credentials,
      '/exchange/spot/order/trades',
      {
        symbol,
        start: range.fromMs ?? nowMs - 7 * 86_400_000,
        end: range.toMs ?? nowMs,
        limit: Math.min(limit, 100),
        offset: 0,
      },
      context.clock,
    );
    if (typeof response.code === 'number' && response.code !== 0) {
      throw new OpenBrokerError('BROKER_ERROR', optionalString(response.msg) ?? 'Phemex rejected the request.', {
        brokerId: BROKER_ID,
        details: { phemexCode: response.code },
      });
    }
    const output: Transaction[] = [];
    for (const row of rowsFrom(response.data)) {
      const id = requireString(
        BROKER_ID,
        row.execId === undefined
          ? row.tradeId === undefined
            ? row.id === undefined
              ? undefined
              : String(row.id)
            : String(row.tradeId)
          : String(row.execId),
        'trade.execId',
      );
      const tradeSymbol = optionalString(row.symbol) ?? symbol;
      const isSell = optionalString(row.side)?.toLowerCase() === 'sell';
      const quantity = absDecimal(optionalDecimalValue(row.baseQty) ?? optionalDecimalValue(row.qty) ?? optionalDecimalValue(row.size) ?? '0');
      const price = optionalDecimalValue(row.price);
      const quoteQty = optionalDecimalValue(row.quoteQty);
      const amount =
        quoteQty !== null
          ? isSell
            ? absDecimal(quoteQty)
            : subtractDecimals('0', absDecimal(quoteQty))
          : price === null
            ? null
            : isSell
              ? multiplyDecimals(price, quantity)
              : subtractDecimals('0', multiplyDecimals(price, quantity));
      const rawTime = row.timestamp ?? row.execTime ?? row.createdAt ?? row.createTime;
      const tradeDate = isoFromUnix(rawTime, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `phemex-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol: tradeSymbol,
        name: tradeSymbol,
        currency: optionalString(row.feeCurrency) ?? tradeSymbol.split('/')[1] ?? 'USDT',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `Phemex ${isSell ? 'sell' : 'buy'} ${quantity} ${tradeSymbol}`,
        fieldNotes: notes({
          currency: 'Fee currency is used as the transaction currency; quote currency from the symbol is used when absent.',
          costBasis: 'Phemex trades do not report cost basis.',
          amount: 'Derived from quoteQty when present, otherwise price × quantity, signed by side.',
          fee: 'Reported fee.',
          settlementDate: 'Phemex trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Phemex API keys are deleted by the user in API management.
  }
}

void addDecimals;
