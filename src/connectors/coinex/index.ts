import { createHmac } from 'node:crypto';
import { absDecimal, addDecimals, subtractDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'COINEX';
const BASE_URL = 'https://api.coinex.com';
const API_PREFIX = '/v2';
const FIAT = new Set(['USDT', 'USDC', 'USD', 'EUR', 'GBP']);

type CoinexCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): CoinexCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'CoinEx credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function coinexGet<T>(
  http: ConnectorContext['http'],
  credentials: CoinexCredentials,
  endpoint: string,
  query?: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    params.append(key, String(value));
  }
  const queryString = params.toString();
  const signedPath = `${API_PREFIX}${endpoint}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const timestamp = String(now.getTime());
  const signature = createHmac('sha256', credentials.apiSecret).update(`GET${signedPath}${timestamp}`).digest('hex');
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${BASE_URL}${signedPath}`,
      headers: {
        'X-COINEX-KEY': credentials.apiKey,
        'X-COINEX-SIGN': signature,
        'X-COINEX-TIMESTAMP': timestamp,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (typeof response.code === 'number' && response.code !== 0) {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.message) ?? 'CoinEx rejected the request.', { brokerId: BROKER_ID });
  }
  return response.data as T;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** CoinEx API v2 connector, read only. Uses a self-serve API key and secret. */
export class CoinexConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'CoinEx',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.coinex.com/api/v2',
    icon: 'assets/icons/COINEX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'CoinEx uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await coinexGet(request.http, credentials, '/assets/spot/balance', undefined, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'coinex-main', brokerId: BROKER_ID, name: 'CoinEx account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await coinexGet<unknown>(context.http, credentials, '/assets/spot/balance', undefined, context.clock());
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of asArray(data) as Array<Record<string, unknown>>) {
      const currency = requireString(BROKER_ID, raw.ccy, 'balance.ccy').toUpperCase();
      const available = optionalDecimalValue(raw.available) ?? '0';
      const frozen = optionalDecimalValue(raw.frozen) ?? '0';
      const total = addDecimals(available, frozen);
      if (Number(total) === 0) continue;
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
          cash: 'Derived as reported available + frozen in asset units.',
          buyingPower: 'Reported available balance.',
          marketValue: 'CoinEx balances are asset quantities without a quote-currency market value.',
          totalValue: 'Derived as reported available + frozen in asset units.',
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
          currency: 'CoinEx spot balances do not give a quote currency per asset; USDT is the default label.',
          price: 'CoinEx spot balances endpoint does not return a price per unit.',
          averagePrice: 'CoinEx spot balances endpoint does not return an average cost.',
          costBasis: 'CoinEx spot balances endpoint does not return cost basis.',
          marketValue: 'CoinEx spot balances endpoint does not return a market value.',
          unrealizedPnl: 'CoinEx spot balances endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const pageSize = Math.min(limit, 100);
    const deposits = asArray(
      await coinexGet<unknown>(context.http, credentials, '/assets/deposit-history', { page: 1, limit: pageSize }, context.clock()),
    );
    const withdrawals = asArray(
      await coinexGet<unknown>(context.http, credentials, '/assets/withdraw', { page: 1, limit: pageSize }, context.clock()),
    );
    const output: Transaction[] = [];
    for (const raw of deposits as Array<Record<string, unknown>>) {
      const row = asRecord(raw);
      const id = optionalString(row.deposit_id === undefined ? undefined : String(row.deposit_id));
      if (id === null) continue;
      const currency = requireString(BROKER_ID, row.ccy, 'deposit.ccy').toUpperCase();
      const amount = optionalDecimalValue(row.amount) ?? optionalDecimalValue(row.actual_amount) ?? '0';
      const tradeDate = isoFromUnix(row.created_at, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `coinex-deposit-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: 'deposit',
        status: 'settled',
        symbol: currency,
        name: currency,
        currency,
        quantity: absDecimal(amount),
        price: null,
        costBasis: null,
        amount: absDecimal(amount),
        fee: null,
        tradeDate,
        settlementDate: null,
        description: `CoinEx deposit ${currency}`,
        fieldNotes: notes({
          price: 'CoinEx deposit history does not report a unit price.',
          costBasis: 'CoinEx deposit history does not report cost basis.',
          amount: 'Reported deposit amount.',
          settlementDate: 'CoinEx deposit history does not report a settlement date.',
        }),
      });
    }
    for (const raw of withdrawals as Array<Record<string, unknown>>) {
      const row = asRecord(raw);
      const id = optionalString(row.withdraw_id === undefined ? undefined : String(row.withdraw_id));
      if (id === null) continue;
      const currency = requireString(BROKER_ID, row.ccy, 'withdraw.ccy').toUpperCase();
      const amount = optionalDecimalValue(row.amount) ?? optionalDecimalValue(row.actual_amount) ?? '0';
      const fee = optionalDecimalValue(row.tx_fee);
      const tradeDate = isoFromUnix(row.created_at, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `coinex-withdraw-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: 'withdrawal',
        status: 'settled',
        symbol: currency,
        name: currency,
        currency,
        quantity: absDecimal(amount),
        price: null,
        costBasis: null,
        amount: subtractDecimals('0', absDecimal(amount)),
        fee,
        tradeDate,
        settlementDate: null,
        description: `CoinEx withdrawal ${currency}`,
        fieldNotes: notes({
          price: 'CoinEx withdrawal history does not report a unit price.',
          costBasis: 'CoinEx withdrawal history does not report cost basis.',
          amount: 'Reported withdrawal amount, signed negative.',
          fee: 'Reported tx_fee when present.',
          settlementDate: 'CoinEx withdrawal history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // CoinEx API keys are revoked by the user in API management.
  }
}
