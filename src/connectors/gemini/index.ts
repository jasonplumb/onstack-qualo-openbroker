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
} from '../../core/types.js';
import {
  asArray,
  inRange,
  isoFromUnix,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'GEMINI';
const LIVE_URL = 'https://api.gemini.com';
const SANDBOX_URL = 'https://api.sandbox.gemini.com';

type GeminiCredentials = { apiKey: string; apiSecret: string; environment: 'live' | 'sandbox' };

function normalizeCredentials(input: Credentials): GeminiCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Gemini credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  const rawEnv = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (rawEnv !== 'live' && rawEnv !== 'sandbox') {
    throw new OpenBrokerError('INVALID_INPUT', 'Gemini environment must be live or sandbox.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, environment: rawEnv };
}

function baseUrl(credentials: GeminiCredentials): string {
  return credentials.environment === 'sandbox' ? SANDBOX_URL : LIVE_URL;
}

async function geminiPrivate<T>(
  http: ConnectorContext['http'],
  credentials: GeminiCredentials,
  path: string,
  clock: () => Date,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const payload = Buffer.from(
    JSON.stringify({ request: path, nonce: String(clock().getTime()) }),
    'utf8',
  ).toString('base64');
  const signature = createHmac('sha384', credentials.apiSecret).update(payload).digest('hex');
  const headers: Record<string, string> = {
    'x-gemini-apikey': credentials.apiKey,
    'x-gemini-payload': payload,
    'x-gemini-signature': signature,
    'content-type': 'application/json',
    accept: 'application/json',
  };
  if (credentials.environment === 'sandbox') headers['x-gemini-sandbox'] = 'true';
  return requestJson<T>(
    http,
    { url: `${baseUrl(credentials)}${path}`, method: 'POST', headers, query, body: {} },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, payload, signature],
  );
}

/** Gemini REST API connector, read only. Uses a user API key with read permission. */
export class GeminiConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Gemini',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.gemini.com/rest-api/',
    icon: 'assets/icons/GEMINI.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Gemini uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await geminiPrivate<unknown[]>(request.http, credentials, '/v1/balances', request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'gemini-main', brokerId: BROKER_ID, name: 'Gemini account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await geminiPrivate<Array<Record<string, unknown>>>(
      context.http,
      credentials,
      '/v1/balances',
      context.clock,
    );
    const now = context.clock().toISOString();
    const totals = new Map<string, { amount: string; available: string }>();
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const currency = requireString(BROKER_ID, row.currency, 'balance.currency');
      const amount = optionalDecimalValue(row.amount) ?? '0';
      const available = optionalDecimalValue(row.available) ?? '0';
      const existing = totals.get(currency);
      totals.set(currency, {
        amount: existing === undefined ? amount : addDecimals(existing.amount, amount),
        available: existing === undefined ? available : addDecimals(existing.available, available),
      });
    }
    return [...totals.entries()]
      .filter(([, value]) => Number(value.amount) !== 0)
      .map(([currency, value]) => ({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: value.amount,
        buyingPower: value.available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Sum of reported balance amounts across Gemini balance types.',
          buyingPower: 'Sum of reported available amounts across Gemini balance types.',
          marketValue: 'Gemini balances are asset quantities without a quote-currency market value.',
          totalValue: 'Gemini balances do not return a total account value.',
        }),
      }));
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    // Gemini spot balances are returned as balances; Gemini does not expose spot holdings as positions.
    return [];
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const nowMs = context.clock().getTime();
    const rows = await geminiPrivate<Array<Record<string, unknown>>>(
      context.http,
      credentials,
      '/v1/transfers',
      context.clock,
      { timestamp: range.fromMs ?? nowMs - 30 * 86_400_000 },
    );
    void maxPages;
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const typeRaw = (optionalString(row.type) ?? '').toLowerCase();
      const tradeDate = isoFromUnix(row.timestampms, 'ms') ?? requireIsoTimestamp(BROKER_ID, row.timestampms, 'transfer.timestampms');
      const currency = requireString(BROKER_ID, row.currency, 'transfer.currency');
      const amount = optionalDecimalValue(row.amount);
      const eid = optionalString(row.eid === undefined ? undefined : String(row.eid)) ?? `${tradeDate}-${currency}`;
      output.push({
        id: `gemini-transfer-${eid}`,
        accountId,
        brokerId: BROKER_ID,
        type: typeRaw.includes('withdraw') ? 'withdrawal' : typeRaw.includes('deposit') ? 'deposit' : 'transfer',
        status: optionalString(row.status)?.toLowerCase() === 'complete' ? 'settled' : 'pending',
        symbol: currency,
        name: currency,
        currency,
        quantity: amount === null ? null : absDecimal(amount),
        price: null,
        costBasis: null,
        amount: typeRaw.includes('withdraw') && amount !== null ? `-${absDecimal(amount)}` : amount,
        fee: optionalDecimalValue(row.feeAmount),
        tradeDate,
        settlementDate: null,
        description: optionalString(row.method) ?? optionalString(row.type) ?? 'Gemini transfer',
        fieldNotes: notes({
          quantity: 'Gemini transfers report amount in the transferred currency.',
          price: 'Gemini transfers do not report a price.',
          costBasis: 'Gemini transfers do not report cost basis.',
          amount: 'Reported amount; withdrawals are signed negative.',
          fee: 'Reported feeAmount when present.',
          settlementDate: 'Gemini transfers do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Gemini API keys are deleted by the user in Settings > API.
  }
}
