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

const BROKER_ID = 'LUNO';
const BASE_URL = 'https://api.luno.com';
const FIAT = new Set(['MYR', 'ZAR', 'NGN', 'IDR', 'GBP', 'EUR', 'AUD', 'USD', 'SGD']);

type LunoCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): LunoCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Luno credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function lunoGet<T>(
  http: ConnectorContext['http'],
  credentials: LunoCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const token = Buffer.from(`${credentials.apiKey}:${credentials.apiSecret}`, 'utf8').toString('base64');
  return requestJson<T>(
    http,
    { url: `${BASE_URL}${path}`, headers: { Authorization: `Basic ${token}` }, query },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, token],
  );
}

function mapLunoType(text: string): Transaction['type'] {
  const lower = text.toLowerCase();
  if (lower.includes('fee')) return 'fee';
  if (lower.includes('interest') || lower.includes('reward')) return 'interest';
  if (lower.includes('deposit') || lower.includes('credit')) return 'deposit';
  if (lower.includes('withdraw') || lower.includes('debit')) return 'withdrawal';
  if (lower.includes('sell')) return 'sell';
  if (lower.includes('buy')) return 'buy';
  return 'transfer';
}

/** Luno REST API v1 connector, read only. Uses a self-serve API key with read permissions. */
export class LunoConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Luno',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.luno.com/developers/api',
    icon: 'assets/icons/LUNO.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Luno uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await lunoGet(request.http, credentials, '/api/1/balance');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'luno-main', brokerId: BROKER_ID, name: 'Luno account', type: 'crypto', currency: 'MYR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await lunoGet<{ balance?: unknown }>(context.http, credentials, '/api/1/balance');
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(response.balance) as Array<Record<string, unknown>>) {
      const asset = requireString(BROKER_ID, row.asset, 'balance.asset').toUpperCase();
      const balance = optionalDecimalValue(row.balance) ?? '0';
      const reserved = optionalDecimalValue(row.reserved) ?? '0';
      if (Number(balance) === 0 && Number(reserved) === 0) continue;
      const available = Number(balance) >= Number(reserved) ? subtractDecimals(balance, reserved) : '0';
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: asset,
        cash: balance,
        buyingPower: available,
        marketValue: null,
        totalValue: balance,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported balance, including reserved funds, in asset units.',
          buyingPower: 'Reported balance less reserved funds when reserved is reported; reserved is subtracted from balance.',
          marketValue: 'Luno balances are asset quantities without a quote-currency market value.',
          totalValue: 'Reported balance in asset units.',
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
        currency: 'MYR',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Luno spot holdings value in the account quote currency; MYR is used as a default label.',
          price: 'Luno balance endpoint does not return a price per unit.',
          averagePrice: 'Luno balance endpoint does not return an average cost.',
          costBasis: 'Luno balance endpoint does not return cost basis.',
          marketValue: 'Luno balance endpoint does not return a quote-currency market value.',
          unrealizedPnl: 'Luno balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await lunoGet<{ transactions?: unknown }>(context.http, credentials, '/api/1/transactions', {
      limit: Math.min(limit, 100),
      ...(range.fromMs === null ? {} : { since: Math.floor(range.fromMs) }),
    });
    const output: Transaction[] = [];
    for (const row of asArray(response.transactions) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.id, 'transaction.id');
      const tradeDate = isoFromUnix(row.timestamp, 'ms');
      if (tradeDate === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Luno transaction is missing timestamp.', { brokerId: BROKER_ID });
      }
      const title = optionalString(row.title) ?? optionalString(row.description) ?? 'Luno entry';
      const description = optionalString(row.description) ?? title;
      const delta = optionalDecimalValue(row.balance_delta);
      const type = mapLunoType(`${title} ${description}`);
      output.push({
        id: `luno-tx-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: null,
        name: title,
        currency: optionalString(row.currency) ?? 'MYR',
        quantity: null,
        price: null,
        costBasis: null,
        amount: delta,
        fee: null,
        tradeDate,
        settlementDate: null,
        description,
        fieldNotes: notes({
          type: 'Inferred from Luno transaction title and description text.',
          symbol: 'Luno account ledger rows are cash entries and have no security symbol.',
          quantity: 'Luno account ledger rows report cash amounts, not unit quantities.',
          price: 'Luno account ledger rows do not report a unit price.',
          costBasis: 'Luno account ledger rows do not report cost basis.',
          amount: 'Reported balance_delta, signed by flow direction.',
          fee: 'Luno account ledger rows report fees as separate balance_delta entries.',
          settlementDate: 'Luno account ledger rows do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Luno API keys are revoked by the user in account settings.
  }
}
