import { absDecimal, subtractDecimals } from '../../core/decimal.js';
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
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'FUTURA';
const BASE_URL = 'https://api.futurabroker.com/api/public/v1';

type FuturaCredentials = { apiKey: string };

function normalizeCredentials(input: Credentials): FuturaCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Futura credentials require apiKey (read-only API token).', { brokerId: BROKER_ID });
  }
  return { apiKey };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function unwrap(response: Record<string, unknown>): unknown {
  if (response.success === false) {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.error) ?? optionalString(response.message) ?? 'Futura rejected the request.', { brokerId: BROKER_ID });
  }
  return response.data;
}

async function futuraGet<T>(
  http: ConnectorContext['http'],
  credentials: FuturaCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const response = await requestJson<Record<string, unknown>>(
    http,
    { url: `${BASE_URL}${path}`, headers: { Authorization: `Bearer ${credentials.apiKey}` }, query },
    BROKER_ID,
    [credentials.apiKey],
  );
  return unwrap(response) as T;
}

function mapDirection(value: string | null): TransactionType {
  const text = (value ?? '').toLowerCase();
  if (text === 'buy' || text === 'call' || text === 'up') return 'buy';
  if (text === 'sell' || text === 'put' || text === 'down') return 'sell';
  return 'other';
}

/** Futura Broker read-only API connector. Uses a self-serve read-only token. */
export class FuturaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Futura Broker',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developers.futurabroker.com/en/docs/api',
    icon: 'assets/icons/FUTURA.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Futura uses a read-only API token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await futuraGet(request.http, credentials, '/account/balance');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const balance = asRecord(await futuraGet<unknown>(context.http, credentials, '/account/balance'));
    return [
      {
        id: 'futura-main',
        brokerId: BROKER_ID,
        name: 'Futura Broker account',
        type: 'other',
        currency: optionalString(balance.currency) ?? 'USD',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = asRecord(await futuraGet<unknown>(context.http, credentials, '/account/balance'));
    const cash = optionalDecimalValue(data.balance) ?? '0';
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(data.currency) ?? 'USD',
        cash,
        buyingPower: cash,
        marketValue: null,
        totalValue: cash,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Reported balance from the Futura account balance endpoint.',
          buyingPower: 'Reported balance; bonus and demo balances are reported separately.',
          marketValue: 'Futura account balance does not return a separate market value.',
          totalValue: 'Reported balance; balance_bonus and balance_demo are excluded.',
        }),
      },
    ];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    // Futura's public read-only API has no open-position endpoint; it lists closed trades only.
    return [];
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const balance = asRecord(await futuraGet<unknown>(context.http, credentials, '/account/balance'));
    const currency = optionalString(balance.currency) ?? 'USD';
    const response = await futuraGet<unknown>(context.http, credentials, '/trades', {
      limit: Math.min(limit, 100),
      ...(query?.from === undefined ? {} : { from: query.from }),
      ...(query?.to === undefined ? {} : { to: query.to }),
    });
    const data = asRecord(response);
    const rows = asArray(data.trades);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      if (id === null) continue;
      const symbol = requireString(BROKER_ID, raw.asset, 'trade.asset');
      const direction = optionalString(raw.direction);
      const type = mapDirection(direction);
      const stake = optionalDecimalValue(raw.amount);
      const entry = optionalDecimalValue(raw.entry_price);
      const exit = optionalDecimalValue(raw.exit_price);
      const profit = optionalDecimalValue(raw.profit);
      const rawTime = raw.closed_at ?? raw.opened_at;
      const tradeDate = requireIsoTimestamp(BROKER_ID, rawTime, 'trade.closed_at');
      const grossResult = profit === null || stake === null ? profit : profit;
      output.push({
        id: `futura-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: symbol,
        currency,
        quantity: stake === null ? null : absDecimal(stake),
        price: entry,
        costBasis: stake,
        amount: grossResult,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: `Futura ${direction ?? 'trade'} ${symbol}${optionalString(raw.result) === null ? '' : ` (${optionalString(raw.result)})`}`,
        fieldNotes: notes({
          type: 'Mapped from the Futura trade direction; other when direction is not buy/sell/call/put.',
          currency: 'Reported account currency from the Futura balance endpoint.',
          quantity: 'Reported trade amount (stake units).',
          price: 'Reported entry_price.',
          costBasis: 'Reported trade amount.',
          amount: 'Reported profit for the closed trade.',
          fee: 'Futura closed trades do not report a separate fee.',
          exitPrice: exit === null ? undefined : 'Reported exit_price.',
          settlementDate: 'Futura closed trades do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Futura read-only tokens are revoked by the user in Settings > Integrations.
  }
}

void subtractDecimals;
