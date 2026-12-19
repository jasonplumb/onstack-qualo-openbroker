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
  HttpClient,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import { absDecimal } from '../../core/decimal.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BITPANDA';
const BASE_URL = 'https://api.public.bitpanda.com';

type BitpandaCredentials = { apiKey: string };

function normalizeCredentials(input: Credentials): BitpandaCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Bitpanda credentials require apiKey.', { brokerId: BROKER_ID });
  return { apiKey };
}

async function bitpandaGet<T>(http: HttpClient, credentials: BitpandaCredentials, path: string): Promise<T> {
  return requestJson<T>(http, { url: `${BASE_URL}${path}`, headers: { 'x-api-key': credentials.apiKey } }, BROKER_ID, [credentials.apiKey]);
}

interface MoneyValue { value?: string | number; asset_id?: string; currency_id?: string }

function moneyValue(value: unknown): string | null {
  if (typeof value === 'object' && value !== null) {
    return optionalDecimalValue((value as MoneyValue).value);
  }
  return optionalDecimalValue(value);
}

interface BitpandaPortfolioRow {
  asset_id?: string;
  currency_id?: string;
  balance?: MoneyValue | string | number;
  available_balance?: MoneyValue | string | number;
  invested_amount?: MoneyValue | string | number;
  average_buy_price?: MoneyValue | string | number;
  currency_balance?: MoneyValue | string | number;
  total_return?: MoneyValue | string | number;
  total_return_percent?: string;
}

interface BitpandaOperation {
  operation_id?: string;
  id?: string;
  operation_type?: string;
  type?: string;
  timestamp?: string;
  transactions?: BitpandaTransaction[];
}

interface BitpandaTransaction {
  transaction_id?: string;
  id?: string;
  status?: string;
  asset_id?: string;
  currency_id?: string;
  transaction_type?: string;
  type?: string;
  flow?: string;
  asset_amount?: MoneyValue | string | number;
  amount?: string | number;
  fee_amount?: MoneyValue | string | number;
  fee?: string | number;
  credited_at?: string;
  created_at?: string;
  timestamp?: string;
  trade?: { rate?: MoneyValue | string | number; fee?: MoneyValue | string | number };
}

function mapTransactionType(raw: string | null | undefined): Transaction['type'] {
  const value = (raw ?? '').toLowerCase();
  if (value.includes('buy')) return 'buy';
  if (value.includes('sell')) return 'sell';
  if (value.includes('deposit')) return 'deposit';
  if (value.includes('withdraw')) return 'withdrawal';
  if (value.includes('dividend')) return 'dividend';
  if (value.includes('fee') || value.includes('premium')) return 'fee';
  if (value.includes('interest') || value.includes('reward') || value.includes('staking')) return 'interest';
  if (value.includes('transfer')) return 'transfer';
  return 'other';
}

export class BitpandaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitpanda',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://docs.public.bitpanda.com/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Bitpanda uses an API key.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    const data = await bitpandaGet<{ data?: BitpandaPortfolioRow[] }>(request.http, credentials, '/v1/portfolio');
    if (!data || typeof data !== 'object') throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Bitpanda returned no data.', { brokerId: BROKER_ID });
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await bitpandaGet<{ data?: BitpandaPortfolioRow[] }>(context.http, credentials, '/v1/portfolio');
    return [{ id: 'bitpanda', brokerId: BROKER_ID, name: 'Bitpanda account', type: 'crypto', currency: 'EUR', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await bitpandaGet<{ data?: BitpandaPortfolioRow[] }>(context.http, credentials, '/v1/portfolio');
    const now = context.clock().toISOString();
    const rows = Array.isArray(data?.data) ? data.data : [];
    const output: Balance[] = [];
    for (const row of rows) {
      const assetId = optionalString(row.asset_id);
      const currencyId = optionalString(row.currency_id);
      if (assetId !== null) continue;
      const cash = moneyValue(row.balance) ?? moneyValue(row.available_balance) ?? '0';
      const available = moneyValue(row.available_balance) ?? cash;
      const currency = currencyId ?? 'EUR';
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower: available,
        marketValue: null,
        totalValue: moneyValue(row.currency_balance),
        updatedAt: now,
        fieldNotes: notes({
          marketValue: 'Bitpanda portfolio endpoint does not return a separate market value for cash.',
        }),
      });
    }
    if (output.length === 0) {
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: 'EUR',
        cash: '0',
        buyingPower: '0',
        marketValue: null,
        totalValue: null,
        updatedAt: now,
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await bitpandaGet<{ data?: BitpandaPortfolioRow[] }>(context.http, credentials, '/v1/portfolio');
    const now = context.clock().toISOString();
    const rows = Array.isArray(data?.data) ? data.data : [];
    const output: Position[] = [];
    for (const row of rows) {
      const assetId = optionalString(row.asset_id);
      if (assetId === null) continue;
      const quantity = absDecimal(moneyValue(row.balance) ?? '0');
      const currencyId = optionalString(row.currency_id);
      output.push({
        id: `${accountId}:${assetId}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: assetId,
        name: null,
        assetClass: 'other',
        currency: currencyId ?? 'EUR',
        quantity,
        side: 'long' as const,
        price: moneyValue(row.average_buy_price),
        averagePrice: moneyValue(row.average_buy_price),
        costBasis: moneyValue(row.invested_amount),
        marketValue: moneyValue(row.currency_balance),
        unrealizedPnl: moneyValue(row.total_return),
        asOf: now,
        fieldNotes: notes({
          name: 'Bitpanda portfolio endpoint does not include an asset name.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const data = await bitpandaGet<{ data?: BitpandaOperation[] }>(context.http, credentials, '/v1/operations');
    const output: Transaction[] = [];
    const operations = Array.isArray(data?.data) ? data.data : [];
    const flatRows: BitpandaOperation[] = operations.length === 0 && Array.isArray(data as unknown) ? (data as unknown as BitpandaOperation[]) : operations;

    for (const op of flatRows) {
      const opType = op.operation_type ?? op.type;
      const txs = Array.isArray(op.transactions) && op.transactions.length > 0 ? op.transactions : [op as unknown as BitpandaTransaction];
      for (const tx of txs) {
        const id = requireString(BROKER_ID, optionalString(tx.transaction_id ?? tx.id ?? op.operation_id ?? op.id), 'operation.id');
        const type = mapTransactionType(tx.transaction_type ?? tx.type ?? opType);
        const assetAmount = moneyValue(tx.asset_amount) ?? (typeof tx.amount === 'number' || typeof tx.amount === 'string' ? optionalDecimalValue(tx.amount) : null);
        const quantity = assetAmount === null ? null : absDecimal(assetAmount);
        const fee = moneyValue(tx.fee_amount) ?? (typeof tx.fee === 'number' || typeof tx.fee === 'string' ? optionalDecimalValue(tx.fee) : null);
        const price = moneyValue(tx.trade?.rate);
        const tradeDate = optionalString(tx.credited_at ?? tx.created_at ?? tx.timestamp ?? op.timestamp) ?? context.clock().toISOString();
        const currency = optionalString(tx.currency_id) ?? 'EUR';
        const symbol = optionalString(tx.asset_id);
        output.push({
          id: `bitpanda-${id}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol,
          name: null,
          currency,
          quantity,
          price,
          costBasis: null,
          amount: null,
          fee,
          tradeDate,
          settlementDate: null,
          description: optionalString(tx.transaction_type ?? opType),
          fieldNotes: notes({
            name: 'Bitpanda operations do not include an asset name.',
            amount: 'Bitpanda operations do not report a gross cash amount.',
            costBasis: 'Bitpanda operations do not report cost basis.',
            settlementDate: 'Bitpanda operations do not report a settlement date.',
          }),
        });
      }
    }

    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
