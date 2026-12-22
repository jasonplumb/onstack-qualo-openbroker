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

const BROKER_ID = 'POCKETFUL';
const BASE_URL = 'https://algo.pocketful.in';

type PocketfulCredentials = { accessToken: string; clientId: string };

function normalizeCredentials(input: Credentials): PocketfulCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : '';
  if (accessToken.length === 0 || clientId.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Pocketful credentials require accessToken and clientId.', {
      brokerId: BROKER_ID,
    });
  }
  return { accessToken, clientId };
}

async function pocketfulGet<T>(
  http: ConnectorContext['http'],
  credentials: PocketfulCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: { 'x-authorization-token': credentials.accessToken, 'x-device-type': 'WEB' },
      query: { client_id: credentials.clientId, ...query },
    },
    BROKER_ID,
    [credentials.accessToken, credentials.clientId],
  );
}

type PocketfulEnvelope = { status?: string; message?: string; data?: unknown };

function unwrap(response: PocketfulEnvelope): unknown {
  if (response.status !== undefined && response.status !== 'success') {
    throw new OpenBrokerError(
      'BROKER_ERROR',
      optionalString(response.message) ?? 'Pocketful rejected the request.',
      { brokerId: BROKER_ID },
    );
  }
  return response.data;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function mapSide(value: unknown): TransactionType {
  const text = (optionalString(value) ?? '').toLowerCase();
  if (text.includes('buy') || text === 'b') return 'buy';
  if (text.includes('sell') || text === 's') return 'sell';
  return 'other';
}

/** Pocketful trading API connector, read only. Uses the access token from the API portal. */
export class PocketfulConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Pocketful',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api.pocketful.in/',
    icon: 'assets/icons/POCKETFUL.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Pocketful uses an API portal access token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    unwrap(await pocketfulGet<PocketfulEnvelope>(request.http, credentials, '/api/v2/funds/view'));
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    return [
      {
        id: credentials.clientId,
        brokerId: BROKER_ID,
        name: `Pocketful ${credentials.clientId}`,
        type: 'margin',
        currency: 'INR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = asRecord(unwrap(await pocketfulGet<PocketfulEnvelope>(context.http, credentials, '/api/v2/funds/view')));
    const values = new Map<string, string>();
    for (const row of asArray(data.values)) {
      if (Array.isArray(row) && row.length >= 2) {
        const label = optionalString(row[0]);
        const amount = optionalDecimalValue(row[1]);
        if (label !== null && amount !== null) values.set(label.toLowerCase(), amount);
      }
    }
    const available = values.get('available') ?? '0';
    const total = values.get('net margin') ?? values.get('cash deposit') ?? null;
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash: available,
        buyingPower: available,
        marketValue: null,
        totalValue: total ?? available,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          currency: 'Pocketful trading accounts are denominated in INR.',
          cash: 'Reported Available value from the funds view.',
          buyingPower: 'Reported Available value.',
          marketValue: 'Pocketful funds view does not return a separate market value.',
          totalValue: 'Reported Net Margin, or Cash Deposit when Net Margin is absent, or the Available value.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    const holdingsData = asRecord(unwrap(await pocketfulGet<PocketfulEnvelope>(context.http, credentials, '/api/v1/holdings')));
    const positionsData = unwrap(
      await pocketfulGet<PocketfulEnvelope>(context.http, credentials, '/api/v1/positions', { type: 'live' }),
    );
    const output: Position[] = [];
    for (const row of asArray(holdingsData.holdings) as Array<Record<string, unknown>>) {
      const quantity = optionalDecimalValue(row.quantity) ?? '0';
      if (Number(quantity) === 0) continue;
      const symbol = optionalString(row.trading_symbol) ?? requireString(BROKER_ID, row.symbol, 'holding.symbol');
      const price = optionalDecimalValue(row.ltp);
      const averagePrice = optionalDecimalValue(row.buy_avg);
      const marketValue = price === null ? null : multiplyDecimals(quantity, price);
      const costBasis = averagePrice === null ? null : multiplyDecimals(quantity, averagePrice);
      output.push({
        id: `${accountId}:holding:${optionalString(row.exchange) ?? 'NSE'}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'equity',
        currency: 'INR',
        quantity: absDecimal(quantity),
        side: quantity.startsWith('-') ? 'short' : 'long',
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl: costBasis !== null && marketValue !== null ? subtractDecimals(marketValue, costBasis) : null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Pocketful holdings are denominated in INR.',
          marketValue: 'Derived as quantity × reported ltp.',
          costBasis: 'Derived as quantity × reported buy_avg.',
          unrealizedPnl: 'Derived as marketValue − costBasis.',
        }),
      });
    }
    for (const row of asArray(positionsData) as Array<Record<string, unknown>>) {
      const netQuantity = optionalDecimalValue(row.net_quantity) ?? '0';
      if (Number(netQuantity) === 0) continue;
      const symbol = optionalString(row.trading_symbol) ?? requireString(BROKER_ID, row.symbol, 'position.symbol');
      const price = optionalDecimalValue(row.ltp);
      const averagePrice = optionalDecimalValue(row.average_buy_price) ?? optionalDecimalValue(row.average_price);
      const quantity = absDecimal(netQuantity);
      output.push({
        id: `${accountId}:position:${optionalString(row.exchange) ?? 'NSE'}:${symbol}:${optionalString(row.product) ?? 'MIS'}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'equity',
        currency: 'INR',
        quantity,
        side: netQuantity.startsWith('-') ? 'short' : 'long',
        price,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(quantity, averagePrice),
        marketValue: price === null ? null : multiplyDecimals(quantity, price),
        unrealizedPnl: optionalDecimalValue(row.realized_mtm),
        asOf: now,
        fieldNotes: notes({
          currency: 'Pocketful positions are denominated in INR.',
          averagePrice: 'Reported average_buy_price, or average_price when absent.',
          costBasis: 'Derived as quantity × average price.',
          marketValue: 'Derived as quantity × reported ltp.',
          unrealizedPnl: 'Reported realized_mtm from the daywise position row.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const data = asRecord(unwrap(await pocketfulGet<PocketfulEnvelope>(context.http, credentials, '/api/v1/trades')));
    const rows = asArray(data.orders ?? data.trades ?? data);
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (typeof raw !== 'object' || raw === null) continue;
      const row = raw as Record<string, unknown>;
      const symbol = optionalString(row.trading_symbol) ?? optionalString(row.symbol) ?? 'UNKNOWN';
      const quantity = optionalDecimalValue(row.filled_quantity) ?? optionalDecimalValue(row.quantity);
      if (quantity === null || Number(quantity) === 0) continue;
      const price = optionalDecimalValue(row.trade_price) ?? optionalDecimalValue(row.average_price) ?? optionalDecimalValue(row.price);
      const side = mapSide(row.transaction_type ?? row.order_side ?? row.side ?? row.mode);
      const entry = row.order_entry_time;
      const tradeDate =
        isoFromUnix(entry, 's') ?? isoFromUnix(entry, 'ms') ?? requireIsoTimestamp(BROKER_ID, row.order_time ?? row.created_at ?? context.clock().toISOString(), 'trade.time');
      const gross = price === null ? null : multiplyDecimals(absDecimal(quantity), price);
      const amount = gross === null ? null : side === 'sell' ? absDecimal(gross) : subtractDecimals('0', absDecimal(gross));
      output.push({
        id: `pocketful-${optionalString(row.trade_id) ?? optionalString(row.oms_order_id) ?? `${optionalString(row.order_entry_time) ?? tradeDate}-${output.length}`}`,
        accountId,
        brokerId: BROKER_ID,
        type: side,
        status: 'settled',
        symbol,
        name: symbol,
        currency: 'INR',
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee) ?? optionalDecimalValue(row.total_charges),
        tradeDate,
        settlementDate: null,
        description: `Pocketful ${side} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from the trade book side field; other when the side is not stated.',
          currency: 'Pocketful trades are denominated in INR.',
          costBasis: 'Pocketful trade book does not report cost basis.',
          amount: 'Derived as filled quantity × trade price, signed by side.',
          fee: 'Reported fee or total_charges when present.',
          settlementDate: 'Pocketful trade book does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Pocketful access tokens are managed in the API portal.
  }
}
