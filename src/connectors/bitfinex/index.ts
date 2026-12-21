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
  requireDecimalValue,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BITFINEX';
const BASE_URL = 'https://api.bitfinex.com';

type BitfinexCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BitfinexCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bitfinex credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function bitfinexPost<T>(
  http: ConnectorContext['http'],
  credentials: BitfinexCredentials,
  path: string,
  payload: Record<string, unknown>,
  clock: () => Date,
): Promise<T> {
  const nonce = String(clock().getTime());
  const body = JSON.stringify(payload);
  const signature = createHmac('sha384', credentials.apiSecret)
    .update(`/api/v2${path}${nonce}${body}`)
    .digest('hex');
  const response = await requestJson<T>(
    http,
    {
      url: `${BASE_URL}/v2${path}`,
      method: 'POST',
      headers: {
        'bfx-apikey': credentials.apiKey,
        'bfx-nonce': nonce,
        'bfx-signature': signature,
        'content-type': 'application/json',
      },
      body,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  const record = response as Record<string, unknown> | null;
  if (record !== null && typeof record === 'object' && typeof record.message === 'string' && record.error !== undefined) {
    const message = optionalString(record.message) ?? 'Bitfinex rejected the request.';
    if (/key|auth|nonce|signature/i.test(message)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID });
    }
    if (/permission|scope/i.test(message)) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID });
  }
  return response;
}

function arrayRows(value: unknown): unknown[][] {
  return (asArray(value) as unknown[]).filter((row): row is unknown[] => Array.isArray(row));
}

/** Bitfinex v2 REST connector, read only. Uses a user API key with read permission. */
export class BitfinexConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitfinex',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.bitfinex.com/docs',
    icon: 'assets/icons/BITFINEX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bitfinex uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitfinexPost(request.http, credentials, '/auth/r/wallets', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitfinex-main', brokerId: BROKER_ID, name: 'Bitfinex account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const raw = await bitfinexPost<unknown>(context.http, credentials, '/auth/r/wallets', {}, context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of arrayRows(raw)) {
      const walletType = optionalString(row[0]) ?? 'exchange';
      const currency = requireString(BROKER_ID, row[1], 'wallet.currency');
      const balance = optionalDecimalValue(row[2]) ?? '0';
      if (Number(balance) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: balance,
        buyingPower: optionalDecimalValue(row[4]),
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: `Reported ${walletType} wallet balance in asset units.`,
          buyingPower: 'Reported available balance (row[4]).',
          marketValue: 'Bitfinex wallets are asset quantities without a quote-currency market value.',
          totalValue: 'Bitfinex wallets do not return a total account value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const raw = await bitfinexPost<unknown>(context.http, credentials, '/auth/r/positions', {}, context.clock);
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of arrayRows(raw)) {
      const symbol = requireString(BROKER_ID, row[0], 'position.symbol');
      const status = optionalString(row[1]);
      if (status !== null && status.toLowerCase() !== 'active') continue;
      const amount = requireDecimalValue(BROKER_ID, row[2], 'position.amount');
      if (Number(amount) === 0) continue;
      const isShort = amount.startsWith('-');
      positions.push({
        id: `${accountId}:${symbol}:${status ?? 'active'}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: 'USD',
        quantity: absDecimal(amount),
        side: isShort ? 'short' : 'long',
        price: null,
        averagePrice: optionalDecimalValue(row[3]),
        costBasis: null,
        marketValue: null,
        unrealizedPnl: optionalDecimalValue(row[5]),
        asOf: now,
        fieldNotes: notes({
          currency: 'Bitfinex position rows do not include a quote currency; USD is used.',
          price: 'Bitfinex position rows do not include a mark price in this mapping.',
          costBasis: 'Bitfinex position rows do not report cost basis directly.',
          marketValue: 'Bitfinex position rows do not include a quote-currency market value in this mapping.',
          unrealizedPnl: 'Reported PL (row[5]).',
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
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const payload: Record<string, unknown> = { limit: Math.min(limit, 1000), sort: -1 };
    if (range.fromMs !== null) payload.start = range.fromMs;
    if (range.toMs !== null) payload.end = range.toMs;
    const raw = await bitfinexPost<unknown>(context.http, credentials, '/auth/r/trades/hist', payload, context.clock);
    const output: Transaction[] = [];
    for (const row of arrayRows(raw)) {
      const id = requireString(BROKER_ID, row[0] === undefined ? undefined : String(row[0]), 'trade.id');
      const symbol = requireString(BROKER_ID, row[1], 'trade.symbol');
      const tradeDate = isoFromUnix(row[2], 'ms') ?? context.clock().toISOString();
      const execAmount = requireDecimalValue(BROKER_ID, row[4], 'trade.execAmount');
      const price = optionalDecimalValue(row[5]);
      const isSell = execAmount.startsWith('-');
      const quantity = absDecimal(execAmount);
      const amount =
        price === null
          ? null
          : isSell
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      output.push({
        id: `bitfinex-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(row[10]) ?? 'USD',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row[9]),
        tradeDate,
        settlementDate: null,
        description: `Bitfinex ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          currency: 'Fee currency (row[10]) is used as the transaction currency; quote currency may differ.',
          costBasis: 'Bitfinex trades do not report cost basis.',
          amount: 'Derived as price × |exec amount|, signed by side.',
          fee: 'Reported fee (row[9]).',
          settlementDate: 'Bitfinex trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bitfinex API keys are deleted by the user in API settings.
  }
}
