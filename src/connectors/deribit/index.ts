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

const BROKER_ID = 'DERIBIT';
const BASE_URL = 'https://www.deribit.com/api/v2';
const SCOPE = 'account:read trade:read wallet:read';

type DeribitCredentials = { clientId: string; clientSecret: string };

function normalizeCredentials(input: Credentials): DeribitCredentials {
  const clientId =
    typeof input.apiKey === 'string'
      ? input.apiKey.trim()
      : typeof input.clientId === 'string'
        ? input.clientId.trim()
        : '';
  const clientSecret =
    typeof input.apiSecret === 'string'
      ? input.apiSecret.trim()
      : typeof input.clientSecret === 'string'
        ? input.clientSecret.trim()
        : '';
  if (clientId.length === 0 || clientSecret.length === 0) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Deribit credentials require apiKey and apiSecret (OAuth2 client id and client secret).',
      { brokerId: BROKER_ID },
    );
  }
  return { clientId, clientSecret };
}

async function deribitToken(
  http: ConnectorContext['http'],
  credentials: DeribitCredentials,
): Promise<string> {
  const response = await requestJson<{ result?: { access_token?: string }; error?: { message?: string } }>(
    http,
    {
      url: `${BASE_URL}/public/auth`,
      query: {
        grant_type: 'client_credentials',
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        scope: SCOPE,
      },
    },
    BROKER_ID,
    [credentials.clientId, credentials.clientSecret],
  );
  const token = optionalString(response.result?.access_token);
  if (token === null) {
    const message = optionalString(response.error?.message) ?? 'Deribit did not return an access token.';
    throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID });
  }
  return token;
}

async function deribitGet<T>(
  http: ConnectorContext['http'],
  credentials: DeribitCredentials,
  method: string,
  params: Record<string, string | number | undefined>,
): Promise<T> {
  const token = await deribitToken(http, credentials);
  const query: Record<string, string | number | undefined> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query[key] = value;
  }
  const response = await requestJson<{ result?: T; error?: { code?: number; message?: string } }>(
    http,
    {
      url: `${BASE_URL}/${method}`,
      query,
      headers: { Authorization: `Bearer ${token}` },
    },
    BROKER_ID,
    [credentials.clientId, credentials.clientSecret, token],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Deribit returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.error !== undefined) {
    const message = optionalString(response.error.message) ?? 'Deribit rejected the request.';
    const code = response.error.code;
    if (code === 13004 || /invalid|token|auth|scope/i.test(message)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { deribitCode: code } });
    }
    if (code === 10009 || /permission|not allowed/i.test(message)) {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { deribitCode: code } });
    }
    if (code === 10028 || code === 10040) {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { deribitCode: code } });
  }
  return response.result as T;
}

/** Deribit JSON-RPC connector, read only. Uses OAuth2 client credentials with read scopes. */
export class DeribitConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Deribit',
    version: '1.0.0',
    authType: 'oauth',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.deribit.com/',
    icon: 'assets/icons/DERIBIT.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError(
        'NOT_SUPPORTED',
        'Deribit uses OAuth2 client credentials through the credentials fields apiKey and apiSecret.',
        { brokerId: BROKER_ID },
      );
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await deribitToken(request.http, credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'deribit-main', brokerId: BROKER_ID, name: 'Deribit account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await deribitGet<unknown>(context.http, credentials, 'private/get_account_summaries', {});
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const balance = optionalDecimalValue(row.balance) ?? '0';
      if (Number(balance) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.currency, 'summary.currency'),
        cash: balance,
        buyingPower: optionalDecimalValue(row.available_funds),
        marketValue: null,
        totalValue: optionalDecimalValue(row.equity) ?? optionalDecimalValue(row.margin_balance),
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported balance in the summary currency.',
          buyingPower: 'Reported available_funds.',
          marketValue: 'Deribit account summaries are per-currency balances without a position market value.',
          totalValue: 'Reported equity, or margin_balance when equity is absent.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await deribitGet<unknown>(context.http, credentials, 'private/get_positions', {});
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, row.instrument_name, 'position.instrument_name');
      const rawSize = optionalDecimalValue(row.size) ?? '0';
      if (Number(rawSize) === 0) continue;
      const quantity = absSize(rawSize);
      const markPrice = optionalDecimalValue(row.mark_price);
      positions.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: 'USD',
        quantity,
        side: optionalString(row.direction)?.toLowerCase() === 'sell' ? 'short' : 'long',
        price: markPrice,
        averagePrice: optionalDecimalValue(row.average_price),
        costBasis: null,
        marketValue: null,
        unrealizedPnl: optionalDecimalValue(row.floating_profit_loss),
        asOf: now,
        fieldNotes: notes({
          currency: 'Deribit position rows do not include a quote currency in this mapping; USD is used.',
          costBasis: 'Deribit position rows do not report cost basis directly.',
          marketValue: 'Deribit position rows do not return a quote-currency market value in this mapping.',
          unrealizedPnl: 'Reported floating_profit_loss.',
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
    const result = await deribitGet<{ logs?: unknown }>(
      context.http,
      credentials,
      'private/get_transaction_log',
      {
        count: Math.min(limit, 100),
        start_timestamp: range.fromMs === null ? undefined : range.fromMs,
        end_timestamp: range.toMs === null ? undefined : range.toMs,
      },
    );
    const output: Transaction[] = [];
    for (const row of asArray(result?.logs) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'log.id');
      const rawType = (optionalString(row.type) ?? 'other').toLowerCase();
      const currency = requireString(BROKER_ID, row.currency, 'log.currency');
      const tradeDate = isoFromUnix(row.timestamp, 'ms') ?? context.clock().toISOString();
      let type: Transaction['type'] = 'other';
      if (rawType === 'deposit') type = 'deposit';
      else if (rawType === 'withdrawal') type = 'withdrawal';
      else if (rawType === 'fee' || rawType === 'commission') type = 'fee';
      output.push({
        id: `deribit-log-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: optionalString(row.instrument_name),
        name: optionalString(row.instrument_name) ?? rawType,
        currency,
        quantity: optionalDecimalValue(row.amount),
        price: optionalDecimalValue(row.price),
        costBasis: null,
        amount: optionalDecimalValue(row.amount),
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: optionalString(row.description) ?? `Deribit ${rawType}`,
        fieldNotes: notes({
          type: 'Deribit transaction log type is mapped to deposit, withdrawal, fee or other.',
          price: 'Deribit transaction log rows do not always include a price.',
          costBasis: 'Deribit transaction log rows do not report cost basis.',
          amount: 'Reported amount in the log currency.',
          fee: 'Reported fee when present.',
          settlementDate: 'Deribit transaction log rows do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Deribit OAuth2 tokens expire; no stored token to revoke.
  }
}

function absSize(value: string): string {
  return value.startsWith('-') ? value.slice(1) : value;
}
