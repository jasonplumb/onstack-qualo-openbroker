import { absDecimal, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  AccountStatus,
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
  isoFromUnix,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalIsoTimestamp,
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireDecimalValue,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'TRADESTATION';

type TradeStationCredentials = Credentials & {
  accessToken: string;
  environment: 'live' | 'sim';
};

function normalizeCredentials(input: Credentials): TradeStationCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'TradeStation credentials require accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  const rawEnv = optionalString(input.environment)?.toLowerCase();
  const environment = rawEnv === 'sim' || rawEnv === 'simulation' ? 'sim' : 'live';
  return { accessToken, environment };
}

function baseUrl(credentials: TradeStationCredentials): string {
  return credentials.environment === 'sim'
    ? 'https://sim-api.tradestation.com/v3'
    : 'https://api.tradestation.com/v3';
}

async function tsGet<T>(
  http: HttpClient,
  credentials: TradeStationCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    {
      url: `${baseUrl(credentials)}${path}`,
      query,
      headers: { authorization: `Bearer ${credentials.accessToken}` },
    },
    BROKER_ID,
    [credentials.accessToken],
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function accountType(raw: string | null): Account['type'] {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('MARGIN')) return 'margin';
  if (text.includes('CASH')) return 'cash';
  if (text.includes('IRA') || text.includes('RETIRE')) return 'retirement';
  return 'individual';
}

function accountStatus(raw: string | null): AccountStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('active')) return 'active';
  if (text.includes('closed')) return 'closed';
  return 'unknown';
}

function assetClassFrom(raw: string | null): AssetClass {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('STOCK') || text.includes('EQUITY')) return 'equity';
  if (text.includes('ETF')) return 'etf';
  if (text.includes('OPTION')) return 'option';
  if (text.includes('FUTURE')) return 'future';
  if (text.includes('FOREX') || text.includes('CURRENCY')) return 'forex';
  if (text.includes('CRYPTO')) return 'crypto';
  if (text.includes('MUTUAL') || text.includes('FUND')) return 'mutual_fund';
  if (text.includes('BOND') || text.includes('FIXED')) return 'bond';
  return 'other';
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('PART')) return 'partially_filled';
  if (text.includes('FILLED') || text === 'FLL') return 'filled';
  if (text.includes('CANCEL') || text.includes('OUT')) return 'cancelled';
  if (text.includes('EXPIRE')) return 'expired';
  if (text.includes('REJECT') || text.includes('FAIL')) return 'rejected';
  if (text.includes('OPEN') || text.includes('SENT') || text.includes('ACK') || text.includes('NEW') || text.includes('WORK')) {
    return 'open';
  }
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toUpperCase() ?? '';
  if (text === 'MARKET') return 'market';
  if (text === 'LIMIT') return 'limit';
  if (text.includes('STOP_LIMIT') || text.includes('STOPLIMIT')) return 'stop_limit';
  if (text.includes('STOP') || text.includes('TRAILINGSTOP')) return 'stop';
  if (text.includes('TRAIL')) return 'trailing_stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  const text = raw?.toUpperCase() ?? '';
  if (text === 'DAY') return 'day';
  if (text === 'GTC') return 'gtc';
  if (text === 'GTD') return 'gtd';
  if (text === 'OPG') return 'opg';
  if (text === 'CLO') return 'cls';
  if (text === 'IOC') return 'ioc';
  if (text === 'FOK') return 'fok';
  return 'other';
}

function transactionType(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('buy')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('fee') || text.includes('commission') || text.includes('charge')) return 'fee';
  if (text.includes('interest')) return 'interest';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  return 'other';
}

/**
 * TradeStation v3 connector, read only.
 * Uses an OAuth access token for the live or simulation (Paper) environment.
 */
export class TradeStationConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'TradeStation',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api.tradestation.com/docs/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'TradeStation uses an OAuth access token passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const accounts = await tsGet<unknown>(request.http, credentials, '/brokerage/accounts');
    const rows = asArray(asRecord(accounts).Accounts ?? accounts);
    return { status: 'connected', credentials, accountCount: rows.length };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tsGet<unknown>(context.http, credentials, '/brokerage/accounts');
    const rows = asArray(asRecord(response).Accounts ?? response);
    return rows.map((item) => {
      const row = asRecord(item);
      const id = requireString(BROKER_ID, row.AccountID, 'account.AccountID');
      const rawType = optionalString(row.AccountType);
      return {
        id,
        brokerId: BROKER_ID,
        name: optionalString(row.AccountType) ?? `TradeStation account ${id}`,
        type: accountType(rawType),
        currency: optionalString(row.Currency) ?? 'USD',
        isDemo: credentials.environment === 'sim',
        status: accountStatus(optionalString(row.Status)),
      };
    });
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tsGet<unknown>(
      context.http,
      credentials,
      `/brokerage/accounts/${encodeURIComponent(accountId)}/balances`,
    );
    const rows = asArray(asRecord(response).Balances ?? response);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const item of rows) {
      const row = asRecord(item);
      const currency = optionalString(row.Currency) ?? 'USD';
      let cash = optionalDecimalValue(row.CashBalance);
      let buyingPower = optionalDecimalValue(row.BuyingPower);
      let marketValue = optionalDecimalValue(row.MarketValue);
      let totalValue = null;
      for (const nestedKey of ['CashBalances', 'MarginBalances']) {
        const nested = asRecord(row[nestedKey]);
        if (Object.keys(nested).length === 0) continue;
        cash = optionalDecimalValue(nested.CashAvailable) ?? cash;
        buyingPower = optionalDecimalValue(nested.BuyingPower) ?? buyingPower;
        marketValue = optionalDecimalValue(nested.MarketValue) ?? marketValue;
        if (nestedKey === 'MarginBalances') totalValue = optionalDecimalValue(nested.Equity) ?? totalValue;
      }
      totalValue = optionalDecimalValue(row.Equity) ?? totalValue ?? null;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: cash ?? '0',
        buyingPower,
        marketValue,
        totalValue,
        updatedAt: now,
        fieldNotes: notes({
          cash: cash === null ? 'TradeStation did not return a cash balance.' : 'Reported cash balance.',
          buyingPower: buyingPower === null ? 'TradeStation did not return buying power.' : 'Reported buying power.',
          marketValue: marketValue === null ? 'TradeStation did not return a market value.' : 'Reported market value.',
          totalValue: totalValue === null ? 'TradeStation did not return an equity or total value.' : 'Reported equity as totalValue.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await tsGet<unknown>(
      context.http,
      credentials,
      `/brokerage/accounts/${encodeURIComponent(accountId)}/positions`,
    );
    const rows = asArray(asRecord(response).Positions ?? response);
    const now = context.clock().toISOString();
    return rows.map((item) => {
      const row = asRecord(item);
      const symbol = requireString(BROKER_ID, row.Symbol, 'position.Symbol');
      const rawQty = requireDecimalValue(BROKER_ID, row.Quantity, 'position.Quantity');
      const quantity = absDecimal(rawQty);
      const side: 'long' | 'short' = rawQty.trim().startsWith('-') ? 'short' : 'long';
      const assetClass = assetClassFrom(optionalString(row.AssetType));
      const price = optionalDecimalValue(row.Last);
      const averagePrice = optionalDecimalValue(row.AveragePrice);
      const marketValue = optionalDecimalValue(row.MarketValue);
      const unrealizedPnl = optionalDecimalValue(row.UnrealizedProfitLoss);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      return {
        id: optionalString(row.PositionID) ?? symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.Description) ?? optionalString(row.Symbol),
        assetClass,
        currency: 'USD',
        quantity,
        side,
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          name: optionalString(row.Description) === null ? 'TradeStation position did not include Description.' : undefined,
          assetClass:
            assetClass === 'other' && optionalString(row.AssetType) !== null
              ? `TradeStation AssetType ${optionalString(row.AssetType)} is not mapped to a more specific asset class.`
              : undefined,
          currency: 'TradeStation position payloads do not include a currency in this mapping; USD is used.',
          price: price === null ? 'TradeStation position did not include Last.' : 'Reported Last.',
          averagePrice: averagePrice === null ? 'TradeStation position did not include AveragePrice.' : 'Reported AveragePrice.',
          costBasis:
            costBasis === null
              ? 'TradeStation position did not include AveragePrice.'
              : 'Derived as AveragePrice × Quantity.',
          marketValue: marketValue === null ? 'TradeStation position did not include MarketValue.' : 'Reported MarketValue.',
          unrealizedPnl:
            unrealizedPnl === null
              ? 'TradeStation position did not include UnrealizedProfitLoss.'
              : 'Reported UnrealizedProfitLoss.',
        }),
      };
    });
  }

  async getTransactions(
    _context: ConnectorContext,
    _accountId: string,
    _query?: TransactionQuery,
  ): Promise<Transaction[]> {
    return [];
  }

  async getOrders(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    const credentials = normalizeCredentials(context.credentials);
    const parsed = parseOrderQuery(query, context.clock());
    const now = context.clock();
    const orders: Order[] = [];
    let nextToken: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < parsed.maxPages; page += 1) {
      const queryParts: string[] = ['pageSize=100'];
      if (nextToken !== undefined) queryParts.push(`nextToken=${encodeURIComponent(nextToken)}`);
      const response = await tsGet<unknown>(
        context.http,
        credentials,
        `/brokerage/accounts/${encodeURIComponent(accountId)}/orders?${queryParts.join('&')}`,
      );
      const body = asRecord(response);
      const rows = asArray(body.Orders);
      for (const item of rows) {
        const row = asRecord(item);
        const id = requireString(BROKER_ID, row.OrderID, 'order.OrderID');
        const symbol = requireString(BROKER_ID, row.Symbol, 'order.Symbol');
        const rawSide = optionalString(row.Side)?.toUpperCase();
        const side: OrderSide = rawSide === 'SELL' || rawSide === 'SELLSHORT' ? 'sell' : 'buy';
        const rawType = optionalString(row.OrderType);
        const type = orderType(rawType);
        const rawStatus = optionalString(row.Status);
        const status = orderStatus(rawStatus);
        const rawTif = optionalString(row.TimeInForce);
        const tif = timeInForce(rawTif);
        const quantity = optionalDecimalValue(row.Quantity);
        const filledQuantity = optionalDecimalValue(row.FilledQuantity);
        const limitPrice = optionalDecimalValue(row.LimitPrice);
        const stopPrice = optionalDecimalValue(row.StopPrice);
        const averageFillPrice = null;
        const createdAt =
          optionalIsoTimestamp(BROKER_ID, row.OpenedDateTime, 'order.OpenedDateTime') ?? now.toISOString();
        const updatedAt = optionalIsoTimestamp(BROKER_ID, row.ClosedDateTime, 'order.ClosedDateTime') ?? createdAt;
        const assetClass = assetClassFrom(optionalString(row.AssetType));
        const leg: OrderLeg = {
          symbol,
          name: optionalString(row.Description),
          assetClass,
          side,
          quantity,
          filledQuantity,
          averageFillPrice,
          status,
        };
        orders.push({
          id,
          accountId,
          brokerId: BROKER_ID,
          symbol,
          name: optionalString(row.Description),
          assetClass,
          side,
          type,
          status,
          timeInForce: tif,
          currency: 'USD',
          quantity,
          filledQuantity,
          limitPrice,
          stopPrice,
          triggerPrice: null,
          averageFillPrice,
          fee: null,
          createdAt,
          updatedAt,
          submittedAt: createdAt,
          filledAt: status === 'filled' ? updatedAt : null,
          cancelledAt: status === 'cancelled' ? updatedAt : null,
          expiresAt: null,
          description: optionalString(row.Description) ?? `TradeStation ${type} ${side} order for ${symbol}`,
          legs: [leg],
          fieldNotes: notes({
            name: optionalString(row.Description) === null ? 'TradeStation order did not include Description.' : undefined,
            assetClass:
              assetClass === 'other' && optionalString(row.AssetType) !== null
                ? `TradeStation AssetType ${optionalString(row.AssetType)} is not mapped to a more specific asset class.`
                : undefined,
            currency: 'TradeStation order payloads do not include a currency in this mapping; USD is used.',
            limitPrice: limitPrice === null ? 'TradeStation order did not include LimitPrice.' : 'Reported LimitPrice.',
            stopPrice: stopPrice === null ? 'TradeStation order did not include StopPrice.' : 'Reported StopPrice.',
            triggerPrice: 'TradeStation orders do not expose a separate trigger price in this mapping.',
            averageFillPrice: 'TradeStation order endpoint does not report an average fill price.',
            fee: 'TradeStation order payloads do not include a fee field.',
            updatedAt: optionalIsoTimestamp(BROKER_ID, row.ClosedDateTime, 'order.ClosedDateTime') === null
              ? 'TradeStation order did not include ClosedDateTime; OpenedDateTime is used.'
              : 'Reported ClosedDateTime.',
            filledAt: status === 'filled' ? 'The close or open time is used as filledAt.' : 'Order is not filled.',
            cancelledAt: status === 'cancelled' ? 'The close time is used as cancelledAt when present.' : 'Order is not cancelled.',
            expiresAt: 'TradeStation order endpoint does not report an expiry timestamp.',
            timeInForce:
              tif === 'other' && rawTif !== null
                ? `TradeStation TimeInForce ${rawTif} is not mapped to a normalized value.`
                : undefined,
            type:
              type === 'other' && rawType !== null
                ? `TradeStation OrderType ${rawType} is not mapped to a more specific order type.`
                : undefined,
            status:
              status === 'unknown' && rawStatus !== null
                ? `TradeStation Status ${rawStatus} is not mapped to a normalized status.`
                : undefined,
          }),
        });
      }
      const token = optionalString(body.NextToken);
      if (token === null || seen.has(token)) break;
      seen.add(token);
      nextToken = token;
    }
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // TradeStation OAuth tokens are revoked in the developer portal.
  }
}
