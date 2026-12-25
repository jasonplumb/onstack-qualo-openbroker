import { createHmac } from 'node:crypto';
import { absDecimal, addDecimals } from '../../core/decimal.js';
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
  TransactionStatus,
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

const BROKER_ID = 'RIPIO';
const BASE_URL = 'https://api.ripio.com';
const FIAT = new Set(['ARS', 'BRL', 'USD', 'CLP', 'COP', 'PEN', 'UYU', 'EUR', 'USDT', 'USDC']);

type RipioCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): RipioCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Ripio credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function ripioGet<T>(
  http: ConnectorContext['http'],
  credentials: RipioCredentials,
  path: string,
  now: Date = new Date(),
): Promise<T> {
  const timestamp = String(now.getTime());
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}GET${path}`)
    .digest('base64');
  const response = await requestJson<{ error_code?: string | null; message?: string | null; data?: T }>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: {
        authorization: credentials.apiKey,
        signature,
        timestamp,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (response !== null && typeof response === 'object' && response.error_code !== undefined && response.error_code !== null) {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.message) ?? 'Ripio rejected the request.', {
      brokerId: BROKER_ID,
      details: { ripioCode: String(response.error_code) },
    });
  }
  return (response?.data ?? {}) as T;
}

function mapType(rawType: string | null): TransactionType {
  const text = (rawType ?? '').toLowerCase();
  if (text === 'deposit') return 'deposit';
  if (text === 'withdrawal' || text === 'withdraw') return 'withdrawal';
  if (text === 'swap' || text === 'trade') return 'other';
  return 'other';
}

function mapStatus(rawStatus: string | null): TransactionStatus {
  const text = (rawStatus ?? '').toUpperCase();
  if (text === 'COM') return 'settled';
  if (['CAN', 'EXP', 'ERR', 'REF', 'REJ'].includes(text)) return 'cancelled';
  if (text.length > 0) return 'pending';
  return 'unknown';
}

/** Ripio Retail API connector, read only. Self-serve API credentials with read scopes. */
export class RipioConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Ripio',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://apidocs.ripio.com/static/api/overview',
    icon: 'assets/icons/RIPIO.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Ripio uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await ripioGet(request.http, credentials, '/wallet/balance/', request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'ripio-main', brokerId: BROKER_ID, name: 'Ripio Wallet account', type: 'crypto', currency: 'ARS', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await ripioGet<{ wallet?: unknown }>(context.http, credentials, '/wallet/balance/', context.clock());
    const rows = asArray(data?.wallet) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.currency, 'wallet.currency').toUpperCase();
      const amount = optionalDecimalValue(raw.amount) ?? '0';
      const locked = optionalDecimalValue(raw.locked_amount) ?? '0';
      const cash = addDecimals(amount, locked);
      if (cash === '0' && amount === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: amount,
        marketValue: null,
        totalValue: cash,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as amount plus locked_amount.',
          buyingPower: 'Reported amount (available balance).',
          marketValue: 'Ripio wallet balances do not include a market value.',
          totalValue: 'Equal to amount plus locked_amount.',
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
        currency: 'ARS',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Ripio wallet balances do not give a quote currency; ARS is the default label.',
          price: 'Ripio wallet balances do not return a unit price.',
          averagePrice: 'Ripio wallet balances do not return an average cost.',
          marketValue: 'Ripio wallet balances do not return a market value.',
          unrealizedPnl: 'Ripio wallet balances do not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const data = await ripioGet<{ results?: unknown }>(
      context.http,
      credentials,
      '/wallet/transactions/',
      context.clock(),
    );
    const rows = asArray(data?.results) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      if (id === null) continue;
      const tradeDate = requireIsoTimestamp(BROKER_ID, raw.created_at, 'transaction.created_at');
      const rawType = optionalString(raw.transaction_type);
      const type = mapType(rawType);
      const currency =
        optionalString(raw.from_currency)?.toUpperCase() ??
        optionalString(raw.to_currency)?.toUpperCase() ??
        'ARS';
      const amountFrom = optionalDecimalValue(raw.amount_from);
      const amountTo = optionalDecimalValue(raw.amount_to);
      let amount: string | null = null;
      if (type === 'deposit') {
        const value = amountTo ?? amountFrom;
        amount = value === null ? null : absDecimal(value);
      } else if (type === 'withdrawal') {
        const value = amountFrom ?? amountTo;
        amount = value === null ? null : `-${absDecimal(value)}`;
      } else {
        amount = amountFrom;
      }
      const rail = optionalString(raw.rail);
      output.push({
        id: `ripio-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: mapStatus(optionalString(raw.status)),
        symbol: null,
        name: null,
        currency,
        quantity: null,
        price: null,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(raw.fee),
        tradeDate,
        settlementDate: null,
        description: rail === null ? rawType : `${rawType} via ${rail}`,
        fieldNotes: notes({
          type: 'Mapped from transaction_type; swap and other conversions map to other.',
          symbol: 'Wallet transactions are not tied to one instrument.',
          quantity: 'Wallet transactions report cash movements only.',
          amount: 'Deposits use amount_to as positive; withdrawals use amount_from as negative; other rows use amount_from.',
          fee: 'Reported fee when a fee applies.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Ripio API credentials are deleted by the user on the Ripio profile API page.
  }
}
