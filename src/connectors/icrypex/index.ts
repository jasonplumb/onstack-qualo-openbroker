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

const BROKER_ID = 'ICRYPEX';
const BASE_URL = 'https://api.icrypex.com';
const FIAT = new Set(['TRY', 'USDT', 'USDC', 'USD', 'EUR', 'GBP']);

type IcrypexCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): IcrypexCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'ICRYPEX credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function icrypexGet<T>(
  http: ConnectorContext['http'],
  credentials: IcrypexCredentials,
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
  const stamp = String(now.getTime());
  const signature = createHmac('sha256', Buffer.from(credentials.apiSecret, 'base64'))
    .update(`${credentials.apiKey}${stamp}`)
    .digest('base64');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: {
        'ICX-API-KEY': credentials.apiKey,
        'ICX-SIGN': signature,
        'ICX-TS': stamp,
        'ICX-NONCE': '60000',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, Buffer.from(credentials.apiSecret, 'base64').toString('utf8'), signature],
  );
}

/** ICRYPEX REST API connector, read only. Self-serve API key from the account API management page. */
export class IcrypexConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'ICRYPEX',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://github.com/icrypex-com/apidoc',
    icon: 'assets/icons/ICRYPEX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'ICRYPEX uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await icrypexGet(request.http, credentials, '/sapi/v1/wallet', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'icrypex-main', brokerId: BROKER_ID, name: 'ICRYPEX account', type: 'crypto', currency: 'TRY', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await icrypexGet<unknown>(context.http, credentials, '/sapi/v1/wallet', {}, context.clock());
    const rows = asArray(response);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.asset, 'wallet.asset').toUpperCase();
      const total = optionalDecimalValue(raw.total) ?? '0';
      const available = optionalDecimalValue(raw.available);
      if (total === '0' && (available ?? '0') === '0') continue;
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
          cash: 'Reported total balance.',
          buyingPower: 'Reported available balance (total minus other holds).',
          marketValue: 'ICRYPEX wallet endpoint does not return a market value.',
          totalValue: 'Equal to the reported total balance.',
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
        currency: 'TRY',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'ICRYPEX balances do not give a quote currency; TRY is the default label.',
          price: 'ICRYPEX wallet endpoint does not return a unit price.',
          averagePrice: 'ICRYPEX wallet endpoint does not return an average cost.',
          marketValue: 'ICRYPEX wallet endpoint does not return a market value.',
          unrealizedPnl: 'ICRYPEX wallet endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const now = context.clock();
    const from = Math.floor((range.fromMs === null ? now.getTime() - 30 * 86_400_000 : range.fromMs) / 1000);
    const to = Math.floor((range.toMs === null ? now.getTime() : range.toMs) / 1000);
    const response = await icrypexGet<unknown>(
      context.http,
      credentials,
      '/sapi/v1/trades',
      { from, to, page: 1, limit: Math.min(limit, 100) },
      now,
    );
    const rows = asArray((response as Record<string, unknown> | null)?.items ?? response);
    const output: Transaction[] = [];
    let index = 0;
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const createdAt = isoFromUnix(raw.date, 's');
      if (createdAt === null) continue;
      const orderId = optionalString(raw.orderId === undefined ? undefined : String(raw.orderId)) ?? 'order';
      const symbol = requireString(BROKER_ID, raw.pairSymbol, 'trade.pairSymbol').toUpperCase();
      const side = (optionalString(raw.side) ?? '').toLowerCase();
      const isBuy = side === 'buy' || side === 'bid';
      const quantity = optionalDecimalValue(raw.quantity);
      const price = optionalDecimalValue(raw.price);
      const total = optionalDecimalValue(raw.total) ?? (quantity !== null && price !== null ? multiplyDecimals(quantity, price) : null);
      output.push({
        id: `icrypex-${orderId}-${raw.date ?? index}-${index}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: 'settled',
        symbol,
        name: symbol,
        currency: symbol.endsWith('TRY') ? 'TRY' : symbol.endsWith('USDT') ? 'USDT' : 'TRY',
        quantity: quantity === null ? null : absDecimal(quantity),
        price,
        costBasis: null,
        amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
        fee: optionalDecimalValue(raw.fee),
        tradeDate: createdAt,
        settlementDate: null,
        description: `ICRYPEX ${isBuy ? 'buy' : 'sell'} ${symbol}`,
        fieldNotes: notes({
          id: 'ICRYPEX trade rows do not include a trade id; the id is derived from orderId, date and row index.',
          type: 'Mapped from trade side; buy rows are buys, other rows are sells.',
          amount: 'Buy trades are negative cash flow and sell trades are positive cash flow.',
          costBasis: 'ICRYPEX trades do not report cost basis.',
          settlementDate: 'ICRYPEX trades do not report a settlement date.',
        }),
      });
      index += 1;
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // ICRYPEX API keys are deleted by the user on the ICRYPEX account page.
  }
}
