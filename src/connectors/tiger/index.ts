import { absDecimal, multiplyDecimals } from '../../core/decimal.js';
import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  AssetClass,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Credentials,
  HttpClient,
  Order,
  OrderLeg,
  OrderQuery,
  OrderSide,
  OrderStatus,
  OrderType,
  Position,
  TimeInForce,
  Transaction,
  TransactionQuery,
  TransactionType,
} from '../../core/types.js';
import {
  asArray,
  filterOrders,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalIsoTimestamp,
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'TIGER';
const BASE_URL = 'https://openapi.tigerfintech.com';

type TigerCredentials = Credentials & {
  accessToken: string;
  uid: string;
  accountId: string;
};

function normalizeCredentials(input: Credentials): TigerCredentials {
  const accessToken =
    typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Tiger credentials require accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  const uid = typeof input.uid === 'string' ? input.uid.trim() : '';
  const accountId = typeof input.accountId === 'string' ? input.accountId.trim() : '';
  return { accessToken, uid, accountId };
}

function headers(credentials: TigerCredentials): Record<string, string> {
  const h: Record<string, string> = {
    authorization: `Bearer ${credentials.accessToken}`,
    accept: 'application/json',
  };
  if (credentials.uid) h['X-TIGR-UID'] = credentials.uid;
  return h;
}

async function tigerGet<T>(
  http: HttpClient,
  credentials: TigerCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    {
      method: 'GET',
      url: `${BASE_URL}${path}`,
      query,
      headers: headers(credentials),
    },
    BROKER_ID,
    [credentials.accessToken],
  );
}

function accountType(raw: string | null): Account['type'] {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('cash')) return 'cash';
  if (text.includes('margin')) return 'margin';
  return 'individual';
}

function assetClassForSecType(raw: string | null): AssetClass {
  const text = raw?.toUpperCase() ?? '';
  if (text === 'OPT') return 'option';
  if (text === 'FUT' || text === 'FOP') return 'commodity';
  if (text === 'CRYPTO') return 'crypto';
  if (text === 'ETF') return 'etf';
  if (text === 'FUND') return 'fund';
  if (text === 'BOND') return 'bond';
  if (text === 'FOREX' || text === 'FX') return 'forex';
  return 'equity';
}

function transactionType(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('buy')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('interest') || text.includes('financing')) return 'interest';
  if (text.includes('fee') || text.includes('commission')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  return 'other';
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('fill')) return 'filled';
  if (text.includes('partial')) return 'partially_filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('expire')) return 'expired';
  if (text.includes('reject')) return 'rejected';
  if (text.includes('open') || text.includes('pending') || text.includes('new')) return 'open';
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase() ?? '';
  if (text === 'market' || text.includes('mkt')) return 'market';
  if (text === 'limit' || text.includes('lmt')) return 'limit';
  if (text.includes('stop') && text.includes('limit')) return 'stop_limit';
  if (text.includes('stop')) return 'stop';
  if (text.includes('trail')) return 'trailing_stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  const text = raw?.toLowerCase() ?? '';
  if (text === 'day') return 'day';
  if (text === 'gtc') return 'gtc';
  if (text === 'gtd') return 'gtd';
  if (text === 'ioc') return 'ioc';
  if (text === 'fok') return 'fok';
  if (text === 'opg') return 'opg';
  if (text === 'cls') return 'cls';
  return 'other';
}

export class TigerConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Tiger Brokers',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs-en.itigerup.com/docs/intro',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Tiger uses an access token passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const response = await tigerGet<{ data?: { accountStatuses?: unknown[] } }>(
      request.http,
      credentials,
      '/api/v1/accounts/status',
    );
    const statuses = response.data?.accountStatuses;
    const count = Array.isArray(statuses) ? statuses.length : 0;
    return { status: 'connected', credentials, accountCount: count };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tigerGet<{ data?: { accountStatuses?: Array<Record<string, unknown>> } }>(
      context.http,
      credentials,
      '/api/v1/accounts/status',
    );
    const statuses = response.data?.accountStatuses ?? [];
    return statuses.map((row) => {
      const accountId = requireString(BROKER_ID, row.accountId, 'accountStatus.accountId');
      const currency = optionalString(row.currency) ?? 'USD';
      const typeRaw = optionalString(row.type);
      return {
        id: accountId,
        brokerId: BROKER_ID,
        name: `Tiger account ${accountId}`,
        type: accountType(typeRaw),
        currency,
        isDemo: false,
        status: 'active' as const,
      };
    });
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tigerGet<{ data?: { accountStatuses?: Array<Record<string, unknown>> } }>(
      context.http,
      credentials,
      '/api/v1/accounts/status',
    );
    const statuses = response.data?.accountStatuses ?? [];
    const row = statuses.find((s) => optionalString(s.accountId) === accountId) ?? statuses[0] ?? {};
    const now = context.clock().toISOString();
    const gross = optionalDecimalValue(row.grossPositionValue);
    let cash = '0';
    let buyingPower: string | null = null;
    let totalValue: string | null = gross;
    try {
      const assets = await tigerGet<{ data?: Record<string, unknown> }>(
        context.http,
        credentials,
        `/api/v1/accounts/${encodeURIComponent(accountId)}/assets`,
      );
      const d = assets.data ?? {};
      cash = optionalDecimalValue(d.cash ?? d.cashBalance ?? d.availableFunds) ?? cash;
      buyingPower = optionalDecimalValue(d.buyingPower ?? d.availableFunds ?? d.netLiquidation);
      totalValue = optionalDecimalValue(d.netLiquidation ?? d.totalValue ?? d.equity) ?? totalValue;
    } catch {
      // ignore
    }
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(row.currency) ?? 'USD',
        cash,
        buyingPower,
        marketValue: gross,
        totalValue,
        updatedAt: now,
        fieldNotes: notes({
          cash: cash === '0' ? 'Tiger assets did not return a cash field.' : 'Reported by assets endpoint.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tigerGet<{ data?: { accountStatuses?: Array<Record<string, unknown>> } }>(
      context.http,
      credentials,
      '/api/v1/accounts/status',
    );
    const statuses = response.data?.accountStatuses ?? [];
    const row = statuses.find((s) => optionalString(s.accountId) === accountId) ?? statuses[0] ?? {};
    const now = context.clock().toISOString();
    const positions = Array.isArray(row.positions) ? row.positions : [];
    return positions.map((item) => {
      const p = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const contract = (typeof p.contract === 'object' && p.contract !== null ? p.contract : {}) as Record<string, unknown>;
      const symbol = requireString(BROKER_ID, contract.symbol, 'position.contract.symbol');
      const quantityRaw = optionalDecimalValue(p.position) ?? '0';
      const quantity = absDecimal(quantityRaw);
      const side: 'long' | 'short' = Number(quantityRaw) < 0 ? 'short' : 'long';
      const avgCost = optionalDecimalValue(p.averageCost);
      const costBasis = avgCost !== null ? multiplyDecimals(quantity, avgCost) : null;
      const price = optionalDecimalValue(p.latestPrice);
      const marketValue = optionalDecimalValue(p.marketValue);
      const unrealized = optionalDecimalValue(p.unrealizedPL);
      const assetClass = assetClassForSecType(optionalString(contract.secType));
      const currency = optionalString(contract.currency) ?? optionalString(row.currency) ?? 'USD';
      return {
        id: optionalString(p.id === undefined ? undefined : String(p.id)) ?? symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(contract.name),
        assetClass,
        currency,
        quantity,
        side,
        price,
        averagePrice: avgCost,
        costBasis,
        marketValue,
        unrealizedPnl: unrealized,
        asOf: now,
        fieldNotes: notes({}),
      };
    });
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const range = parseQueryRange(query);
    const limit = normalizeLimit(query?.limit, 100);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const out: Transaction[] = [];
    for (let page = 0; page < maxPages; page += 1) {
      const response = await tigerGet<{ data?: { transactions?: unknown[] } } | unknown>(
        context.http,
        credentials,
        '/api/v1/orders/transactions',
        { accountId, page: page + 1, pageSize: 100 },
      );
      const rec = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
      const data = (typeof rec.data === 'object' && rec.data !== null ? rec.data : {}) as Record<string, unknown>;
      const rows = Array.isArray(data.transactions)
        ? data.transactions
        : Array.isArray(rec.transactions)
          ? (rec.transactions as unknown[])
          : [];
      rows.forEach((item, index) => {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        const tradeDateRaw = row.time ?? row.tradeTime ?? row.transactTime ?? row.date;
        const tradeDate = optionalIsoTimestamp(BROKER_ID, tradeDateRaw, 'transaction.time');
        if (tradeDate === null) return;
        const typeRaw = optionalString(row.type ?? row.action ?? row.side);
        const type = transactionType(typeRaw);
        const quantity = optionalDecimalValue(row.quantity ?? row.qty ?? row.units);
        const price = optionalDecimalValue(row.price ?? row.avgPrice);
        const amount = optionalDecimalValue(row.amount ?? row.cashAmount ?? row.value);
        const currency = optionalString(row.currency) ?? 'USD';
        const symbol = optionalString(row.symbol);
        out.push({
          id: optionalString(row.id === undefined ? undefined : String(row.id)) ?? `tiger-${tradeDate}-${page}-${index}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol,
          name: optionalString(row.name),
          currency,
          quantity: type === 'buy' || type === 'sell' ? (quantity === null ? null : absDecimal(quantity)) : quantity,
          price,
          costBasis: optionalDecimalValue(row.costBasis),
          amount,
          fee: optionalDecimalValue(row.commission ?? row.fee),
          tradeDate,
          settlementDate: optionalIsoTimestamp(BROKER_ID, row.settleDate, 'transaction.settleDate'),
          description: optionalString(row.description) ?? `Tiger ${typeRaw ?? 'transaction'}`,
          fieldNotes: notes({}),
        });
      });
      if (rows.length < 100) {
        // break
      }
      if (rows.length < 100) break;
    }
    const filtered = out.filter((tx) => inRange(tx.tradeDate, range)).slice(0, limit);
    return sortTransactionsNewestFirst(filtered);
  }

  async getOrders(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    const credentials = normalizeCredentials(context.credentials);
    const parsed = parseOrderQuery(query, context.clock());
    const response = await tigerGet<{ data?: { orders?: unknown[] } } | unknown>(
      context.http,
      credentials,
      '/api/v1/orders',
      { accountId },
    );
    const rec = (typeof response === 'object' && response !== null ? response : {}) as Record<string, unknown>;
    const data = (typeof rec.data === 'object' && rec.data !== null ? rec.data : {}) as Record<string, unknown>;
    const rows = Array.isArray(data.orders)
      ? data.orders
      : Array.isArray(rec.orders)
        ? (rec.orders as unknown[])
        : [];
    const orders = rows
      .map((item) => {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        const id = optionalString(row.id === undefined ? undefined : String(row.orderId ?? row.id));
        if (id === null) return null;
        const symbol = optionalString(row.symbol);
        const sideRaw = optionalString(row.side ?? row.action);
        const side: OrderSide = sideRaw?.toLowerCase() === 'sell' || sideRaw?.toLowerCase() === 'sell_short' ? 'sell' : 'buy';
        const type = orderType(optionalString(row.orderType ?? row.type));
        const status = orderStatus(optionalString(row.status ?? row.orderStatus));
        const quantity = optionalDecimalValue(row.quantity ?? row.qty ?? row.totalQuantity);
        const filled = optionalDecimalValue(row.filledQuantity ?? row.filledQty);
        const limitPrice = optionalDecimalValue(row.limitPrice ?? row.price);
        const stopPrice = optionalDecimalValue(row.stopPrice);
        const avgFill = optionalDecimalValue(row.avgFillPrice ?? row.avgPrice);
        const currency = optionalString(row.currency) ?? 'USD';
        const createdAt =
          optionalIsoTimestamp(BROKER_ID, row.createTime ?? row.orderTime ?? row.submittedAt, 'order.createTime') ??
          context.clock().toISOString();
        const updatedAt = optionalIsoTimestamp(BROKER_ID, row.updateTime, 'order.updateTime');
        const assetClass = assetClassForSecType(optionalString(row.secType));
        const leg: OrderLeg = {
          symbol,
          name: optionalString(row.name),
          assetClass,
          side,
          quantity: quantity === null ? null : absDecimal(quantity),
          filledQuantity: filled === null ? null : absDecimal(filled),
          averageFillPrice: avgFill,
          status,
        };
        return {
          id,
          accountId,
          brokerId: BROKER_ID,
          symbol,
          name: optionalString(row.name),
          assetClass,
          side,
          type,
          status,
          timeInForce: timeInForce(optionalString(row.timeInForce ?? row.tif)),
          currency,
          quantity: quantity === null ? null : absDecimal(quantity),
          filledQuantity: filled === null ? null : absDecimal(filled),
          limitPrice,
          stopPrice,
          triggerPrice: null,
          averageFillPrice: avgFill,
          fee: optionalDecimalValue(row.commission ?? row.fee),
          createdAt,
          updatedAt,
          submittedAt: createdAt,
          filledAt: status === 'filled' ? updatedAt : null,
          cancelledAt: status === 'cancelled' ? updatedAt : null,
          expiresAt: null,
          description: `Tiger order for ${symbol ?? 'instrument'}`,
          legs: [leg],
          fieldNotes: notes({}),
        } as Order;
      })
      .filter((o): o is Order => o !== null);
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Tokens are revoked in the developer portal.
  }
}

export { TigerConnector as TigerBrokersConnector };
