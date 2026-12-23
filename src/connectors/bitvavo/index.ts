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
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BITVAVO';
const BASE_URL = 'https://api.bitvavo.com';
const API_PATH = '/v2';
const FIAT = new Set(['EUR', 'USD', 'GBP']);

type BitvavoCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BitvavoCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bitvavo credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function bitvavoGet<T>(
  http: ConnectorContext['http'],
  credentials: BitvavoCredentials,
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
  const signedPath = `${API_PATH}${endpoint}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const timestamp = String(now.getTime());
  const signature = createHmac('sha256', credentials.apiSecret).update(`${timestamp}GET${signedPath}`).digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${signedPath}`,
      headers: {
        'Bitvavo-Access-Key': credentials.apiKey,
        'Bitvavo-Access-Timestamp': timestamp,
        'Bitvavo-Access-Signature': signature,
        'Bitvavo-Access-Window': '10000',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function mapTransactionType(rawType: string | null): TransactionType {
  const text = (rawType ?? '').toLowerCase();
  if (text.includes('buy')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('fee')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('staking') || text.includes('interest') || text.includes('reward')) return 'interest';
  return 'other';
}

/** Bitvavo REST API v2 connector, read only. Uses a self-serve API key with read permissions. */
export class BitvavoConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitvavo',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.bitvavo.com/docs/rest-api/introduction',
    icon: 'assets/icons/BITVAVO.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bitvavo uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitvavoGet(request.http, credentials, '/balance', undefined, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitvavo-main', brokerId: BROKER_ID, name: 'Bitvavo account', type: 'crypto', currency: 'EUR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await bitvavoGet<unknown>(context.http, credentials, '/balance', undefined, context.clock());
    const rows = Array.isArray(response) ? response : asArray((response as Record<string, unknown> | null)?.data);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, raw.symbol, 'balance.symbol').toUpperCase();
      const available = optionalDecimalValue(raw.available) ?? '0';
      const inOrder = optionalDecimalValue(raw.inOrder) ?? '0';
      const total = addDecimals(available, inOrder);
      if (Number(total) === 0 && Number(available) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: symbol,
        cash: total,
        buyingPower: available,
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as reported available + inOrder in asset units.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Bitvavo balances are asset quantities without a quote-currency market value.',
          totalValue: 'Derived as reported available + inOrder in asset units.',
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
        currency: 'EUR',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Bitvavo balances do not give a quote currency per asset; EUR is the default label.',
          price: 'Bitvavo balances endpoint does not return a price per unit.',
          averagePrice: 'Bitvavo balances endpoint does not return an average cost.',
          costBasis: 'Bitvavo balances endpoint does not return cost basis.',
          marketValue: 'Bitvavo balances endpoint does not return a market value.',
          unrealizedPnl: 'Bitvavo balances endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await bitvavoGet<unknown>(
      context.http,
      credentials,
      '/account/history',
      {
        ...(range.fromMs === null ? {} : { fromDate: Math.floor(range.fromMs) }),
        ...(range.toMs === null ? {} : { toDate: Math.floor(range.toMs) }),
        page: 1,
        maxItems: Math.min(limit, 100),
      },
      context.clock(),
    );
    const record = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
    const rows = Array.isArray(response) ? response : asArray(record.items ?? record.data ?? record.history);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id)) ?? optionalString(raw.transactionId === undefined ? undefined : String(raw.transactionId));
      if (id === null) continue;
      const symbol = optionalString(raw.symbol);
      const type = mapTransactionType(optionalString(raw.type));
      const rawTime = raw.timestamp ?? raw.createdAt ?? raw.date;
      const tradeDate = isoFromUnix(rawTime, 'ms') ?? requireIsoTimestamp(BROKER_ID, rawTime, 'history.timestamp');
      const quantityRaw = optionalDecimalValue(raw.amount);
      const amountRaw = optionalDecimalValue(raw.cashAmount) ?? optionalDecimalValue(raw.value);
      output.push({
        id: `bitvavo-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: symbol,
        currency: symbol?.toUpperCase().endsWith('EUR') || symbol === null ? 'EUR' : 'EUR',
        quantity: quantityRaw === null ? null : absDecimal(quantityRaw),
        price: optionalDecimalValue(raw.price),
        costBasis: null,
        amount: amountRaw,
        fee: optionalDecimalValue(raw.fee),
        tradeDate,
        settlementDate: null,
        description: `Bitvavo ${optionalString(raw.type) ?? 'transaction'}`,
        fieldNotes: notes({
          type: 'Mapped from the history type field; other when not stated.',
          currency: 'Bitvavo account history is labelled in EUR.',
          price: optionalDecimalValue(raw.price) === null ? 'Bitvavo history row did not return a price.' : 'Reported price.',
          costBasis: 'Bitvavo account history does not report cost basis.',
          amount: 'Reported cash amount when present.',
          settlementDate: 'Bitvavo account history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bitvavo API keys are revoked by the user in the Bitvavo account.
  }
}
