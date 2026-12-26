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
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'GOPAX';
const BASE_URL = 'https://api.gopax.co.kr';
const CASH = new Set(['KRW', 'USD', 'USDT', 'USDC', 'BUSD']);

type GopaxCredentials = { apiKey: string; apiSecret: string; pair: string | null };

function normalizeCredentials(input: Credentials): GopaxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Gopax credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, pair: optionalString(input.pair)?.toUpperCase() ?? null };
}

async function gopaxGet<T>(
  http: ConnectorContext['http'],
  credentials: GopaxCredentials,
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
  const timestamp = String(now.getTime());
  const message = `t${timestamp}GET${path}`;
  const rawSecret = Buffer.from(credentials.apiSecret, 'base64');
  const signature = createHmac('sha512', rawSecret).update(message).digest('base64');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: {
        'api-key': credentials.apiKey,
        timestamp,
        signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

/** Gopax REST API connector, read only. Self-serve API key issued in the Gopax account. */
export class GopaxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Gopax',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://gopax.github.io/API/index.en.html',
    icon: 'assets/icons/GOPAX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Gopax uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await gopaxGet(request.http, credentials, '/balances', undefined, request.clock());
    return { status: 'connected', credentials: request.auth.credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'gopax-main', brokerId: BROKER_ID, name: 'Gopax account', type: 'crypto', currency: 'KRW', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await gopaxGet<unknown>(context.http, credentials, '/balances', undefined, context.clock()),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.asset, 'balance.asset').toUpperCase();
      const available = optionalDecimalValue(raw.avail) ?? '0';
      const hold = optionalDecimalValue(raw.hold) ?? '0';
      const pendingWithdrawal = optionalDecimalValue(raw.pendingWithdrawal) ?? '0';
      const cash = addDecimals(addDecimals(available, hold), pendingWithdrawal);
      if (cash === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: available,
        marketValue: null,
        totalValue: cash,
        updatedAt: isoFromUnix(raw.lastUpdatedAt, 'ms') ?? now,
        fieldNotes: notes({
          cash: 'Derived as avail plus hold plus pendingWithdrawal.',
          buyingPower: 'Reported avail.',
          marketValue: 'Gopax balances do not include a market value.',
          totalValue: 'Equal to avail plus hold plus pendingWithdrawal.',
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
        currency: 'KRW',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Gopax balances do not give a quote currency; KRW is the default label.',
          price: 'Gopax balances do not return a unit price.',
          averagePrice: 'Gopax balances do not return an average cost.',
          marketValue: 'Gopax balances do not return a market value.',
          unrealizedPnl: 'Gopax balances do not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = Math.min(normalizeLimit(query?.limit, 100), 100);
    const range = parseQueryRange(query);
    const rows = asArray(
      await gopaxGet<unknown>(
        context.http,
        credentials,
        '/trades',
        { limit, tradingPairName: credentials.pair ?? undefined },
        context.clock(),
      ),
    ) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      if (id === null) continue;
      const pair = optionalString(raw.tradingPairName)?.toUpperCase() ?? 'UNKNOWN';
      const isBuy = (optionalString(raw.side) ?? '').toLowerCase() === 'buy';
      const quantity = optionalDecimalValue(raw.baseAmount) ?? '0';
      const price = optionalDecimalValue(raw.price);
      const quoteAmount = optionalDecimalValue(raw.quoteAmount);
      const total = quoteAmount ?? (price === null ? null : multiplyDecimals(price, quantity));
      const parts = pair.split('-');
      output.push({
        id: `gopax-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: 'settled',
        symbol: pair,
        name: pair,
        currency: parts[1] ?? 'KRW',
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(raw.fee),
        tradeDate: requireIsoTimestamp(BROKER_ID, raw.timestamp, 'trade.timestamp'),
        settlementDate: null,
        description: `Gopax ${isBuy ? 'buy' : 'sell'} ${absDecimal(quantity)} ${pair}`,
        fieldNotes: notes({
          type: 'Mapped from side; buy is buy, sell is sell.',
          amount: 'Uses quoteAmount, or price × baseAmount when absent; buys are negative and sells positive.',
          fee: 'Reported fee in feeAsset.',
          currency: 'Uses the quote asset from tradingPairName.',
          costBasis: 'Gopax trade history does not report cost basis.',
          settlementDate: 'Gopax trade history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Gopax API keys are deleted by the user in the Gopax account API menu.
  }
}
