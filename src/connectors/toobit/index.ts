import { createHmac } from 'node:crypto';
import { absDecimal } from '../../core/decimal.js';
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
  isoFromUnix,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'TOOBIT';
const BASE_URL = 'https://api.toobit.com';

type ToobitCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): ToobitCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Toobit credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function toobitGet<T>(
  http: ConnectorContext['http'],
  credentials: ToobitCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const params: Record<string, string> = { timestamp: String(now.getTime()), recvWindow: '5000' };
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    params[key] = String(value);
  }
  const sortedKeys = Object.keys(params).sort();
  const totalParams = sortedKeys.map((key) => `${key}=${params[key]}`).join('&');
  const signature = createHmac('sha256', credentials.apiSecret).update(totalParams).digest('hex');
  const queryString = `${totalParams}&signature=${signature}`;
  return requestJson<T>(
    http,
    { url: `${BASE_URL}${path}?${queryString}`, headers: { 'X-BB-APIKEY': credentials.apiKey } },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function unwrap(response: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(response)) return response as Array<Record<string, unknown>>;
  const record = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
  return asArray(record.data) as Array<Record<string, unknown>>;
}

function mapFlowType(value: string | null): TransactionType {
  const text = (value ?? '').toLowerCase();
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('fee') || text.includes('funding')) return 'fee';
  return 'other';
}

/** Toobit USDT-M futures API connector, read only. Read-only API keys need no KYC. */
export class ToobitConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Toobit',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api-docs.toobit.com/api/basic-information.html',
    icon: 'assets/icons/TOOBIT.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Toobit uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await toobitGet(request.http, credentials, '/api/v1/futures/balance', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'toobit-main', brokerId: BROKER_ID, name: 'Toobit futures account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await toobitGet<unknown>(context.http, credentials, '/api/v1/futures/balance', {}, context.clock());
    const rows = unwrap(response);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.coin, 'balance.coin').toUpperCase();
      const balance = optionalDecimalValue(raw.balance) ?? '0';
      const available = optionalDecimalValue(raw.availableBalance) ?? '0';
      if (Number(balance) === 0 && Number(available) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: balance,
        buyingPower: available,
        marketValue: null,
        totalValue: balance,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported futures wallet balance.',
          buyingPower: 'Reported availableBalance.',
          marketValue: 'Toobit futures balance is a margin wallet without a market value.',
          totalValue: 'Reported balance in margin currency.',
          accountId: 'Toobit USDT-M futures account balance.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await toobitGet<unknown>(context.http, credentials, '/api/v1/futures/positions', {}, context.clock());
    const rows = unwrap(response);
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'position.symbol').toUpperCase();
      const sideText = (optionalString(raw.side) ?? '').toUpperCase();
      const quantity = optionalDecimalValue(raw.position);
      if (quantity === null || Number(quantity) === 0) continue;
      output.push({
        id: `${accountId}:${symbol}:${sideText}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'other' as const,
        currency: 'USDT',
        quantity: absDecimal(quantity),
        side: sideText === 'SHORT' ? ('short' as const) : ('long' as const),
        price: optionalDecimalValue(raw.markPrice),
        averagePrice: optionalDecimalValue(raw.avgPrice),
        costBasis: null,
        marketValue: optionalDecimalValue(raw.positionValue),
        unrealizedPnl: optionalDecimalValue(raw.unrealizedPnL),
        asOf: now,
        fieldNotes: notes({
          quantity: 'Reported position quantity in contracts.',
          price: 'Reported markPrice.',
          averagePrice: 'Reported avgPrice.',
          costBasis: 'Toobit positions do not report cost basis.',
          marketValue: 'Reported positionValue.',
          unrealizedPnl: 'Reported unrealizedPnL.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await toobitGet<unknown>(
      context.http,
      credentials,
      '/api/v2/account/balance-flow',
      {
        accountType: 'FUTURES',
        limit: Math.min(limit, 100),
        ...(range.fromMs === null ? {} : { startTime: Math.floor(range.fromMs) }),
        ...(range.toMs === null ? {} : { endTime: Math.floor(range.toMs) }),
      },
      context.clock(),
    );
    const rows = unwrap(response);
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id)) ?? optionalString(raw.flowId === undefined ? undefined : String(raw.flowId));
      const createdAt = isoFromUnix(raw.created, 'ms') ?? isoFromUnix(raw.created, 's');
      if (id === null || createdAt === null) continue;
      const coin = optionalString(raw.coin)?.toUpperCase() ?? null;
      const change = optionalDecimalValue(raw.change);
      const flowName = optionalString(raw.flowName) ?? optionalString(raw.flowType);
      const type = mapFlowType(flowName);
      output.push({
        id: `toobit-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: optionalString(raw.symbol) ?? coin,
        name: optionalString(raw.symbol) ?? coin,
        currency: coin ?? 'USDT',
        quantity: change === null ? null : absDecimal(change),
        price: null,
        costBasis: null,
        amount: change,
        fee: type === 'fee' && change !== null ? absDecimal(change) : null,
        tradeDate: createdAt,
        settlementDate: null,
        description: `Toobit ${flowName ?? 'balance flow'}`,
        fieldNotes: notes({
          type: 'Mapped from flowName/flowType: deposits, withdrawals, transfers, fees and trades.',
          amount: 'Reported change; negative values decrease the wallet balance.',
          price: 'Toobit balance-flow does not report a price.',
          costBasis: 'Toobit balance-flow does not report cost basis.',
          settlementDate: 'Toobit balance-flow does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Toobit API keys are revoked by the user in the account.
  }
}
