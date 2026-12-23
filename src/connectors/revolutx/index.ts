import { sign } from 'node:crypto';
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

const BROKER_ID = 'REVOLUTX';
const DEFAULT_BASE_URL = 'https://revx.revolut.com';
const API_PREFIX = '/api/1.0';
const FIAT = new Set(['EUR', 'USD', 'GBP', 'CHF', 'AUD', 'CAD', 'SGD', 'JPY']);

type RevolutxCredentials = { apiKey: string; privateKey: string; baseUrl: string };

function normalizeCredentials(input: Credentials): RevolutxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const rawKey = typeof input.privateKey === 'string' ? input.privateKey.trim() : '';
  if (apiKey.length === 0 || rawKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Revolut X credentials require apiKey and privateKey (Ed25519 PEM).', { brokerId: BROKER_ID });
  }
  const baseUrl = (optionalString(input.baseUrl) ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  return { apiKey, privateKey: rawKey.replace(/\\n/g, '\n'), baseUrl };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

async function revolutxGet<T>(
  http: ConnectorContext['http'],
  credentials: RevolutxCredentials,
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
  const message = `${timestamp}GET${signedPath}`;
  let signature: string;
  try {
    signature = sign(null, Buffer.from(message, 'utf8'), credentials.privateKey).toString('base64');
  } catch {
    throw new OpenBrokerError('INVALID_INPUT', 'Revolut X privateKey is not a valid Ed25519 key.', { brokerId: BROKER_ID });
  }
  return requestJson<T>(
    http,
    {
      url: `${credentials.baseUrl}${signedPath}`,
      headers: {
        'X-Revx-API-Key': credentials.apiKey,
        'X-Revx-Timestamp': timestamp,
        'X-Revx-Signature': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.privateKey, signature],
  );
}

function mapTransactionType(rawType: string | null): TransactionType {
  const text = (rawType ?? '').toLowerCase();
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('fee')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('buy') || text.includes('trade')) return 'buy';
  if (text.includes('sell')) return 'sell';
  return 'other';
}

/** Revolut X Crypto Exchange API connector, read only. Uses a self-serve API key and an Ed25519 key pair. */
export class RevolutxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Revolut X',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developer.revolut.com/docs/guides/crypto-exchange/get-started/create-an-api-key',
    icon: 'assets/icons/REVOLUTX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Revolut X uses an API key and an Ed25519 key pair.', { brokerId: BROKER_ID });
    }
    const raw = request.auth.credentials;
    const credentials = normalizeCredentials(raw);
    await revolutxGet(request.http, credentials, '/balances', undefined, request.clock());
    return { status: 'connected', credentials: { ...raw, ...credentials }, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'revolutx-main', brokerId: BROKER_ID, name: 'Revolut X account', type: 'crypto', currency: 'EUR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await revolutxGet<unknown>(context.http, credentials, '/balances', undefined, context.clock());
    const rows = Array.isArray(response) ? response : asArray(asRecord(response).data);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const currency = requireString(BROKER_ID, raw.currency, 'balance.currency').toUpperCase();
      const available = optionalDecimalValue(raw.available) ?? '0';
      const total = optionalDecimalValue(raw.total) ?? available;
      if (Number(total) === 0 && Number(available) === 0) continue;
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
          cash: 'Reported total balance, or available when total is absent.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Revolut X balances are asset quantities without a quote-currency market value.',
          totalValue: 'Reported total balance.',
          reserved: optionalString(raw.reserved) === null && optionalString(raw.staked) === null ? 'Revolut X did not report reserved or staked amounts.' : undefined,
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
          currency: 'Revolut X balances do not give a quote currency per asset; EUR is the default label.',
          price: 'Revolut X balances endpoint does not return a price per unit.',
          averagePrice: 'Revolut X balances endpoint does not return an average cost.',
          costBasis: 'Revolut X balances endpoint does not return cost basis.',
          marketValue: 'Revolut X balances endpoint does not return a market value.',
          unrealizedPnl: 'Revolut X balances endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await revolutxGet<unknown>(context.http, credentials, '/transactions', undefined, context.clock());
    const rows = Array.isArray(response) ? response : asArray(asRecord(response).data);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      if (id === null) continue;
      const source = asRecord(raw.source);
      const destination = asRecord(raw.destination);
      const branch = optionalDecimalValue(destination.amount) !== null ? destination : source;
      const amountValue = optionalDecimalValue(branch.amount);
      const isOutgoing = optionalDecimalValue(destination.amount) === null && amountValue !== null;
      const type = mapTransactionType(optionalString(raw.type));
      const rawTime = raw.created_date ?? raw.processed_date ?? raw.created_at ?? raw.timestamp;
      const tradeDate = isoFromUnix(rawTime, 'ms') ?? requireIsoTimestamp(BROKER_ID, rawTime, 'transaction.created_date');
      output.push({
        id: `revolutx-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: optionalString(raw.status)?.toLowerCase() === 'completed' ? 'settled' : 'pending',
        symbol: null,
        name: optionalString(raw.type) ?? 'Revolut X transaction',
        currency: optionalString(branch.currency) ?? 'EUR',
        quantity: null,
        price: null,
        costBasis: null,
        amount: amountValue === null ? null : isOutgoing && type !== 'deposit' ? subtractDecimals('0', absDecimal(amountValue)) : amountValue,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: optionalString(raw.type) ?? 'Revolut X transaction',
        fieldNotes: notes({
          symbol: 'Revolut X transaction history rows do not carry a trading symbol.',
          quantity: 'Revolut X transaction history rows report cash amounts, not unit quantities.',
          price: 'Revolut X transaction history rows do not report a unit price.',
          costBasis: 'Revolut X transaction history rows do not report cost basis.',
          amount: 'Reported destination or source amount; outgoing source amounts are negative.',
          settlementDate: 'Revolut X transaction history rows do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Revolut X API keys are revoked by the user in the Revolut X web app.
  }
}
