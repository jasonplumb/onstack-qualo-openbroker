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

const BROKER_ID = 'BITPANDA';
const BASE_URL = 'https://api.public.bitpanda.com';
const FIAT = new Set(['EUR', 'USD', 'GBP', 'CHF', 'AUD', 'CAD', 'JPY']);

type BitpandaCredentials = { apiKey: string };

function normalizeCredentials(input: Credentials): BitpandaCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bitpanda credentials require apiKey.', { brokerId: BROKER_ID });
  }
  return { apiKey };
}

/** Bitpanda money values are strings, numbers or objects with a value field. */
function money(value: unknown): string | null {
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    return optionalDecimalValue(record.value) ?? optionalDecimalValue(record.amount);
  }
  return optionalDecimalValue(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

async function bitpandaGet<T>(
  http: ConnectorContext['http'],
  credentials: BitpandaCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    { url: `${BASE_URL}${path}`, headers: { 'x-api-key': credentials.apiKey }, query },
    BROKER_ID,
    [credentials.apiKey],
  );
}

function mapTransactionType(rawType: string | null, flow: string | null): TransactionType {
  const text = `${rawType ?? ''} ${flow ?? ''}`.toLowerCase();
  if (text.includes('sell')) return 'sell';
  if (text.includes('buy')) return 'buy';
  if (text.includes('deposit') || text.includes('incoming') || text.includes('credit')) return 'deposit';
  if (text.includes('withdraw') || text.includes('outgoing') || text.includes('debit')) return 'withdrawal';
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('interest') || text.includes('reward') || text.includes('staking')) return 'interest';
  if (text.includes('fee')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  return 'other';
}

/** Bitpanda Public API connector, read only. Uses a self-serve account API key with read scopes. */
export class BitpandaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitpanda',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.public.bitpanda.com/',
    icon: 'assets/icons/BITPANDA.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bitpanda uses an API key created in account settings.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitpandaGet(request.http, credentials, '/v1/portfolio');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitpanda-main', brokerId: BROKER_ID, name: 'Bitpanda account', type: 'crypto', currency: 'EUR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await bitpandaGet<{ data?: unknown }>(context.http, credentials, '/v1/portfolio');
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of asArray(response.data) as Array<Record<string, unknown>>) {
      const asset = requireString(BROKER_ID, raw.asset_id, 'portfolio.asset_id').toUpperCase();
      const balance = money(raw.balance) ?? '0';
      const available = money(raw.available_balance) ?? balance;
      const value = money(raw.currency_balance);
      if (Number(balance) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: asset,
        cash: balance,
        buyingPower: available,
        marketValue: value,
        totalValue: value,
        updatedAt: now,
        fieldNotes: notes({
          currency: 'Reported asset_id for the portfolio row.',
          cash: 'Reported balance in asset units.',
          buyingPower: 'Reported available_balance, or balance when absent.',
          marketValue: value === null ? 'Bitpanda portfolio did not return currency_balance.' : 'Reported currency_balance equivalent value.',
          totalValue: value === null ? 'Bitpanda portfolio did not return currency_balance.' : 'Reported currency_balance equivalent value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await bitpandaGet<{ data?: unknown }>(context.http, credentials, '/v1/portfolio');
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const raw of asArray(response.data) as Array<Record<string, unknown>>) {
      const asset = requireString(BROKER_ID, raw.asset_id, 'portfolio.asset_id').toUpperCase();
      if (FIAT.has(asset)) continue;
      const balance = money(raw.balance) ?? '0';
      if (Number(balance) === 0) continue;
      const averagePrice = money(raw.average_buy_price);
      const costBasis = money(raw.invested_amount);
      const marketValue = money(raw.currency_balance);
      const unrealizedPnl = money(raw.total_return) ?? (costBasis !== null && marketValue !== null ? subtractDecimals(marketValue, costBasis) : null);
      positions.push({
        id: `${accountId}:${asset}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: asset,
        name: asset,
        assetClass: 'crypto',
        currency: 'EUR',
        quantity: absDecimal(balance),
        side: 'long',
        price: null,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          currency: 'Bitpanda portfolio values default to EUR when equivalent_currency_id is not set.',
          price: 'Bitpanda portfolio does not return a separate current per-unit price.',
          averagePrice: averagePrice === null ? 'Bitpanda portfolio did not return average_buy_price.' : 'Reported average_buy_price.',
          costBasis: costBasis === null ? 'Bitpanda portfolio did not return invested_amount.' : 'Reported invested_amount.',
          marketValue: marketValue === null ? 'Bitpanda portfolio did not return currency_balance.' : 'Reported currency_balance.',
          unrealizedPnl: 'Reported total_return, or derived as marketValue − costBasis.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await bitpandaGet<{ data?: unknown }>(context.http, credentials, '/v1/operations', {
      page_size: Math.min(limit, 100),
      ...(query?.from === undefined ? {} : { from: query.from }),
      ...(query?.to === undefined ? {} : { to: query.to }),
    });
    const rows = Array.isArray(response) ? response : asArray(response.data);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id)) ?? optionalString(raw.operation_id === undefined ? undefined : String(raw.operation_id)) ?? optionalString(raw.transaction_id === undefined ? undefined : String(raw.transaction_id));
      if (id === null) continue;
      const assetAmount = asRecord(raw.asset_amount);
      const quantity = money(raw.asset_amount);
      const symbolRaw = optionalString(assetAmount.asset_id) ?? optionalString(raw.asset_id);
      const flow = optionalString(raw.flow);
      const type = mapTransactionType(optionalString(raw.transaction_type), flow);
      const rawTime = raw.credited_at ?? raw.timestamp ?? raw.created_at ?? raw.time;
      const tradeDate = isoFromUnix(rawTime, 'ms') ?? requireIsoTimestamp(BROKER_ID, rawTime, 'operation.credited_at');
      const signedAmount = quantity === null ? null : flow?.toLowerCase().includes('out') ? subtractDecimals('0', absDecimal(quantity)) : type === 'sell' ? absDecimal(quantity) : quantity;
      output.push({
        id: `bitpanda-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: symbolRaw === null ? null : symbolRaw.toUpperCase(),
        name: symbolRaw === null ? null : symbolRaw.toUpperCase(),
        currency: optionalString(assetAmount.currency_id) ?? 'EUR',
        quantity: quantity === null ? null : absDecimal(quantity),
        price: null,
        costBasis: null,
        amount: signedAmount,
        fee: money(raw.fee_amount),
        tradeDate,
        settlementDate: null,
        description: `Bitpanda ${optionalString(raw.transaction_type) ?? 'operation'}`,
        fieldNotes: notes({
          type: 'Mapped from transaction_type and flow; other when not stated.',
          currency: 'Reported currency_id of asset_amount, or EUR when absent.',
          price: 'Bitpanda operations do not return a per-unit price.',
          costBasis: 'Bitpanda operations do not report cost basis.',
          amount: 'Reported asset_amount value signed by flow or trade side.',
          settlementDate: 'Bitpanda operations do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bitpanda API keys are revoked by the user in account settings.
  }
}

// Keep decimal helpers referenced for future field changes.
void multiplyDecimals;
