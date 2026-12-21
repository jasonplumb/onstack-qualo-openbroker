import { createHmac } from 'node:crypto';
import { absDecimal, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'INDEPENDENT_RESERVE';
const BASE_URL = 'https://api.independentreserve.com';

type IndependentReserveCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): IndependentReserveCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Independent Reserve credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function independentReservePost<T>(
  http: ConnectorContext['http'],
  credentials: IndependentReserveCredentials,
  method: string,
  params: Record<string, unknown>,
  clock: () => Date,
): Promise<T> {
  const url = `${BASE_URL}/Private/${method}`;
  const nonce = String(clock().getTime());
  const orderedKeys = Object.keys(params).sort();
  const pieces = [url, nonce];
  for (const key of orderedKeys) {
    const value = params[key];
    if (value !== undefined && value !== null) pieces.push(String(value));
  }
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(pieces.join(','))
    .digest('hex')
    .toUpperCase();
  return requestJson<T>(
    http,
    {
      url,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: credentials.apiKey, nonce, signature, ...params }),
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

function listFrom(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  if (typeof value === 'object' && value !== null) {
    return asArray((value as Record<string, unknown>).Data) as Array<Record<string, unknown>>;
  }
  return [];
}

/** Independent Reserve REST API connector, read only. Uses a user API key with Trade Read Only access. */
export class IndependentReserveConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Independent Reserve',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.independentreserve.com/API',
    icon: 'assets/icons/INDEPENDENT_RESERVE.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Independent Reserve uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await independentReservePost(request.http, credentials, 'GetAccounts', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await independentReservePost<unknown>(context.http, credentials, 'GetAccounts', {}, context.clock);
    const accounts: Account[] = [];
    for (const row of listFrom(response)) {
      const guid = optionalString(row.AccountGuid);
      if (guid === null) continue;
      accounts.push({
        id: guid,
        brokerId: BROKER_ID,
        name: `${optionalString(row.CurrencyCode) ?? 'Digital currency'} account`,
        type: 'crypto',
        currency: optionalString(row.CurrencyCode) ?? 'AUD',
        isDemo: false,
        status: optionalString(row.AccountStatus)?.toLowerCase() === 'active' ? 'active' : 'unknown',
      });
    }
    if (accounts.length > 0) return accounts;
    return [
      { id: 'independentreserve-main', brokerId: BROKER_ID, name: 'Independent Reserve account', type: 'crypto', currency: 'AUD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await independentReservePost<unknown>(context.http, credentials, 'GetAccounts', {}, context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of listFrom(response)) {
      const total = optionalDecimalValue(row.TotalBalance) ?? '0';
      if (Number(total) === 0) continue;
      const guid = optionalString(row.AccountGuid) ?? accountId;
      output.push({
        accountId: guid,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, row.CurrencyCode, 'account.CurrencyCode').toUpperCase(),
        cash: total,
        buyingPower: optionalDecimalValue(row.AvailableBalance),
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported TotalBalance in asset units.',
          buyingPower: 'Reported AvailableBalance.',
          marketValue: 'Independent Reserve accounts are asset quantities without a quote-currency market value.',
          totalValue: 'Independent Reserve accounts do not return a total account value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances.map((balance) => ({
      id: `${balance.accountId}:${balance.currency}`,
      accountId: balance.accountId,
      brokerId: BROKER_ID,
      symbol: balance.currency,
      name: balance.currency,
      assetClass: 'crypto' as const,
      currency: balance.currency,
      quantity: absDecimal(balance.cash),
      side: 'long' as const,
      price: null,
      averagePrice: null,
      costBasis: null,
      marketValue: null,
      unrealizedPnl: null,
      asOf: now,
      fieldNotes: notes({
        currency: 'Independent Reserve spot holdings use the asset itself as currency.',
        price: 'Independent Reserve accounts endpoint does not return a price per unit.',
        averagePrice: 'Independent Reserve accounts endpoint does not return an average cost.',
        costBasis: 'Independent Reserve accounts endpoint does not return cost basis.',
        marketValue: 'Independent Reserve accounts endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'Independent Reserve accounts endpoint does not return unrealized profit and loss.',
      }),
    }));
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const params: Record<string, unknown> = {
      accountGuid: accountId,
      pageIndex: 1,
      pageSize: Math.min(limit, 100),
    };
    if (range.fromMs !== null) params.fromTimestampUtc = new Date(range.fromMs).toISOString();
    if (range.toMs !== null) params.toTimestampUtc = new Date(range.toMs).toISOString();
    const response = await independentReservePost<unknown>(context.http, credentials, 'GetTransactions', params, context.clock);
    const output: Transaction[] = [];
    for (const row of listFrom(response)) {
      const id =
        optionalString(row.CorrelationId) ??
        optionalString(row.TransactionGuid) ??
        `${optionalString(row.CreatedTimestampUtc) ?? ''}-${output.length}`;
      const rawType = (optionalString(row.Type) ?? '').toLowerCase();
      const credit = optionalDecimalValue(row.Credit) ?? '0';
      const debit = optionalDecimalValue(row.Debit) ?? '0';
      const hasCredit = Number(credit) !== 0;
      const hasDebit = Number(debit) !== 0;
      let type: Transaction['type'] = 'other';
      if (rawType.includes('deposit')) type = 'deposit';
      else if (rawType.includes('withdraw')) type = 'withdrawal';
      else if (rawType.includes('trade')) type = hasCredit ? 'sell' : 'buy';
      else if (rawType.includes('fee')) type = 'fee';
      const rawAmount = hasDebit ? debit : credit;
      const amount = hasDebit ? subtractDecimals('0', absDecimal(rawAmount)) : absDecimal(rawAmount);
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.CreatedTimestampUtc, 'transaction.CreatedTimestampUtc');
      const settleRaw = optionalString(row.SettleTimestampUtc);
      const settlementDate = settleRaw === null ? null : requireIsoTimestamp(BROKER_ID, settleRaw, 'transaction.SettleTimestampUtc');
      output.push({
        id: `independentreserve-tx-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: (optionalString(row.Status) ?? '').toLowerCase() === 'complete' ? 'settled' : 'pending',
        symbol: optionalString(row.CurrencyCode)?.toUpperCase() ?? null,
        name: optionalString(row.CurrencyCode)?.toUpperCase() ?? null,
        currency: optionalString(row.CurrencyCode)?.toUpperCase() ?? 'AUD',
        quantity: null,
        price: null,
        costBasis: null,
        amount,
        fee: null,
        tradeDate,
        settlementDate,
        description: optionalString(row.Type) ?? 'Independent Reserve transaction',
        fieldNotes: notes({
          type: 'Independent Reserve transaction type is mapped to deposit, withdrawal, buy, sell, fee or other.',
          quantity: 'Independent Reserve transactions report a cash credit or debit, not a unit quantity.',
          price: 'Independent Reserve transactions do not report a unit price.',
          costBasis: 'Independent Reserve transactions do not report cost basis.',
          amount: 'Reported Debit (negative) or Credit (positive).',
          settlementDate: 'Reported SettleTimestampUtc when present.',
        }),
      });
    }
    void multiplyDecimals;
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Independent Reserve API keys are deleted by the user in Settings > API Keys.
  }
}
