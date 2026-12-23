import { createHmac } from 'node:crypto';
import { absDecimal, addDecimals, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'COINMATE';
const BASE_URL = 'https://coinmate.io/api';
const FIAT = new Set(['CZK', 'EUR', 'USD', 'GBP']);

type CoinmateCredentials = { clientId: string; publicKey: string; privateKey: string };

function normalizeCredentials(input: Credentials): CoinmateCredentials {
  const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : '';
  const publicKey = typeof input.publicKey === 'string' ? input.publicKey.trim() : '';
  const privateKey = typeof input.privateKey === 'string' ? input.privateKey.trim() : '';
  if (clientId.length === 0 || publicKey.length === 0 || privateKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Coinmate credentials require clientId, publicKey and privateKey.', { brokerId: BROKER_ID });
  }
  return { clientId, publicKey, privateKey };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function mapTransactionType(rawType: string | null): TransactionType {
  const text = (rawType ?? '').toLowerCase();
  if (text.includes('buy')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('fee')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  return 'other';
}

/** Coinmate API connector, read only. Uses a self-serve API key pair and HMAC signing. */
export class CoinmateConnector implements Connector {
  private lastNonce = 0;

  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Coinmate',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.coinmate.io/',
    icon: 'assets/icons/COINMATE.png',
  };

  private nextNonce(now: Date): string {
    this.lastNonce = Math.max(now.getTime(), this.lastNonce + 1);
    return String(this.lastNonce);
  }

  private async post<T>(
    http: ConnectorContext['http'],
    credentials: CoinmateCredentials,
    path: string,
    body: Record<string, unknown>,
    now: Date,
  ): Promise<T> {
    const nonce = this.nextNonce(now);
    const signature = createHmac('sha256', credentials.privateKey)
      .update(`${nonce}${credentials.clientId}${credentials.publicKey}`)
      .digest('hex')
      .toUpperCase();
    const response = await requestJson<Record<string, unknown>>(
      http,
      {
        url: `${BASE_URL}${path}`,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'X-Coinmate-Client-ID': credentials.clientId,
          'X-Coinmate-Nonce': nonce,
          'X-Coinmate-Public-Key': credentials.publicKey,
          'X-Coinmate-Signature': signature,
        },
        body,
      },
      BROKER_ID,
      [credentials.clientId, credentials.publicKey, credentials.privateKey, signature],
    );
    if (response.error === true) {
      throw new OpenBrokerError('BROKER_ERROR', optionalString(response.errorMessage) ?? 'Coinmate rejected the request.', { brokerId: BROKER_ID });
    }
    return response.data as T;
  }

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Coinmate uses an API key pair.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await this.post(request.http, credentials, '/balances', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'coinmate-main', brokerId: BROKER_ID, name: 'Coinmate account', type: 'crypto', currency: 'EUR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = asRecord(await this.post<unknown>(context.http, credentials, '/balances', {}, context.clock()));
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const [symbolRaw, raw] of Object.entries(data)) {
      if (typeof raw !== 'object' || raw === null) continue;
      const row = raw as Record<string, unknown>;
      const currency = symbolRaw.toUpperCase();
      const balance = optionalDecimalValue(row.balance) ?? '0';
      const reserved = optionalDecimalValue(row.reserved) ?? '0';
      const total = addDecimals(balance, reserved);
      if (Number(total) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: total,
        buyingPower: balance,
        marketValue: null,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as reported balance + reserved in asset units.',
          buyingPower: 'Reported balance.',
          marketValue: 'Coinmate balances are asset quantities without a quote-currency market value.',
          totalValue: 'Derived as reported balance + reserved in asset units.',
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
          currency: 'Coinmate balances do not give a quote currency per asset; EUR is the default label.',
          price: 'Coinmate balances endpoint does not return a price per unit.',
          averagePrice: 'Coinmate balances endpoint does not return an average cost.',
          costBasis: 'Coinmate balances endpoint does not return cost basis.',
          marketValue: 'Coinmate balances endpoint does not return a market value.',
          unrealizedPnl: 'Coinmate balances endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const data = await this.post<unknown>(context.http, credentials, '/transactionHistory', {}, context.clock());
    const rows = Array.isArray(data) ? data : asArray(asRecord(data).transactions ?? asRecord(data).data);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const idRaw = raw.transactionId ?? raw.id;
      const id = optionalString(idRaw === undefined ? undefined : String(idRaw));
      if (id === null) continue;
      const symbol = optionalString(raw.currencyPair) ?? optionalString(raw.currency);
      const type = mapTransactionType(optionalString(raw.type) ?? optionalString(raw.transactionType));
      const rawTime = raw.timestamp ?? raw.date ?? raw.createdAt;
      const tradeDate = isoFromUnix(rawTime, 'ms') ?? requireIsoTimestamp(BROKER_ID, rawTime, 'transaction.date');
      const quantity = optionalDecimalValue(raw.amount);
      const price = optionalDecimalValue(raw.price);
      const fee = optionalDecimalValue(raw.fee);
      const gross = quantity !== null && price !== null ? multiplyDecimals(absDecimal(quantity), price) : null;
      output.push({
        id: `coinmate-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(raw.currency) ?? 'EUR',
        quantity: quantity === null ? null : absDecimal(quantity),
        price,
        costBasis: null,
        amount:
          gross === null
            ? quantity === null
              ? null
              : type === 'deposit'
                ? absDecimal(quantity)
                : type === 'withdrawal'
                  ? subtractDecimals('0', absDecimal(quantity))
                  : null
            : type === 'sell'
              ? absDecimal(gross)
              : subtractDecimals('0', absDecimal(gross)),
        fee,
        tradeDate,
        settlementDate: null,
        description: `Coinmate ${optionalString(raw.type) ?? 'transaction'}`,
        fieldNotes: notes({
          type: 'Mapped from the Coinmate transaction type; other when not stated.',
          currency: 'Reported currency, or EUR when absent.',
          costBasis: 'Coinmate transaction history does not report cost basis.',
          amount: 'Derived from amount × price for trades, or the signed asset amount for deposits and withdrawals.',
          settlementDate: 'Coinmate transaction history does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Coinmate API keys are revoked by the user under Account > API.
  }
}
