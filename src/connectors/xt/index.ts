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

const BROKER_ID = 'XT';
const BASE_URL = 'https://sapi.xt.com';
const RECV_WINDOW = '60000';

type XtCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): XtCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'XT credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function xtGet<T>(
  http: ConnectorContext['http'],
  credentials: XtCredentials,
  path: string,
  params: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const search = new URLSearchParams();
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (value !== undefined) search.append(key, String(value));
  }
  const query = search.toString();
  const timestamp = String(clock().getTime());
  const headerPart = `validate-algorithms=HmacSHA256&validate-appkey=${credentials.apiKey}&validate-recvwindow=${RECV_WINDOW}&validate-timestamp=${timestamp}`;
  const dataPart = `#GET#${path}${query.length > 0 ? `#${query}` : ''}`;
  const signature = createHmac('sha256', credentials.apiSecret).update(`${headerPart}${dataPart}`).digest('hex');
  const response = await requestJson<{ rc?: number; mc?: string; ma?: unknown; result?: unknown }>(
    http,
    {
      url: `${BASE_URL}${path}${query.length > 0 ? `?${query}` : ''}`,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'validate-algorithms': 'HmacSHA256',
        'validate-appkey': credentials.apiKey,
        'validate-recvwindow': RECV_WINDOW,
        'validate-timestamp': timestamp,
        'validate-signature': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'XT returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.rc !== undefined && response.rc !== 0) {
    const message = optionalString(response.mc) ?? 'XT rejected the request.';
    if (response.rc === 40001 || response.rc === 40002 || response.rc === 40003 || response.rc === 40004 || response.rc === 40005) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { xtCode: response.rc } });
    }
    if (response.rc === 40006 || response.rc === 40301) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { xtCode: response.rc } });
    }
    if (response.rc === 42901 || response.rc === 42902) {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { xtCode: response.rc } });
  }
  return response as T;
}

/** XT spot REST API v4 connector, read only. Uses a user API key with read permission. */
export class XtConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'XT',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://doc.xt.com/',
    icon: 'assets/icons/XT.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'XT uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await xtGet(request.http, credentials, '/v4/balances', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'xt-main', brokerId: BROKER_ID, name: 'XT account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await xtGet<{ result?: { assets?: unknown } }>(context.http, credentials, '/v4/balances', {}, context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(response.result?.assets) as Array<Record<string, unknown>>) {
      const available = optionalDecimalValue(row.availableAmount) ?? '0';
      const frozen = optionalDecimalValue(row.frozenAmount) ?? '0';
      const total = optionalDecimalValue(row.totalAmount) ?? addDecimals(available, frozen);
      if (Number(total) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.currency, 'asset.currency').toUpperCase(),
        cash: total,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported totalAmount, or availableAmount + frozenAmount when totalAmount is absent.',
          buyingPower: 'Reported availableAmount.',
          marketValue: 'XT balances are asset quantities without a quote-currency market value.',
          totalValue: 'XT balances do not return a total account value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances.map((balance) => ({
      id: `${accountId}:${balance.currency}`,
      accountId,
      brokerId: BROKER_ID,
      symbol: balance.currency,
      name: balance.currency,
      assetClass: 'crypto' as const,
      currency: balance.currency,
      quantity: absDecimal(balance.cash),
      side: 'long' as const,
      price: null,
      averagePrice: null,
      costBasis: null,
      marketValue: null,
      unrealizedPnl: null,
      asOf: now,
      fieldNotes: notes({
        currency: 'XT spot holdings use the asset itself as currency.',
        price: 'XT balances endpoint does not return a price per unit.',
        averagePrice: 'XT balances endpoint does not return an average cost.',
        costBasis: 'XT balances endpoint does not return cost basis.',
        marketValue: 'XT balances endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'XT balances endpoint does not return unrealized profit and loss.',
      }),
    }));
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await xtGet<{ result?: unknown }>(
      context.http,
      credentials,
      '/v4/trade',
      {
        symbol: optionalString(context.credentials.symbol) ?? undefined,
        bizType: 'SPOT',
        limit: Math.min(limit, 100),
        startTime: range.fromMs ?? undefined,
        endTime: range.toMs ?? undefined,
      },
      context.clock,
    );
    const result = response.result;
    const rows = Array.isArray(result)
      ? (result as Array<Record<string, unknown>>)
      : (asArray((result as Record<string, unknown> | undefined)?.list) as Array<Record<string, unknown>>);
    const output: Transaction[] = [];
    for (const row of rows) {
      const id = requireString(
        BROKER_ID,
        row.id === undefined
          ? row.tradeId === undefined
            ? row.execId === undefined
              ? undefined
              : String(row.execId)
            : String(row.tradeId)
          : String(row.id),
        'trade.id',
      );
      const symbol = requireString(BROKER_ID, row.symbol, 'trade.symbol');
      const sideText = (optionalString(row.orderSide) ?? optionalString(row.side) ?? '').toUpperCase();
      const isSell = sideText === 'SELL' || sideText === 'ASK';
      const quantity = absDecimal(
        optionalDecimalValue(row.quantity) ?? optionalDecimalValue(row.qty) ?? optionalDecimalValue(row.execQty) ?? '0',
      );
      const price = optionalDecimalValue(row.price) ?? optionalDecimalValue(row.execPrice);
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
      const rawTime = row.createdTime ?? row.tradeTime ?? row.timestamp ?? row.execTime;
      const tradeDate = isoFromUnix(rawTime, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `xt-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(row.feeCurrency) ?? symbol.split('_')[1]?.toUpperCase() ?? 'USDT',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee) ?? optionalDecimalValue(row.execFee),
        tradeDate,
        settlementDate: null,
        description: `XT ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          currency: 'Fee currency is used as the transaction currency; quote currency from the symbol is used when absent.',
          costBasis: 'XT trades do not report cost basis.',
          amount: 'Derived from quoteQty when present, otherwise price × quantity, signed by side.',
          fee: 'Reported fee.',
          settlementDate: 'XT trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // XT API keys are deleted by the user in API management.
  }
}
