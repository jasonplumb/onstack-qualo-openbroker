import { absDecimal, addDecimals, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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
  arrayAtKey,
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
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'QUESTRADE';
const TOKEN_URL = 'https://login.questrade.com/oauth2/token';
const DEFAULT_API_SERVER = 'https://api01.iq.questrade.com/';

type QuestradeCredentials = Credentials & {
  accessToken?: string;
  refreshToken?: string;
  apiServer?: string;
};

interface QuestradeTokenResponse {
  access_token?: string;
  refresh_token?: string;
  api_server?: string;
  expires_in?: number;
  token_type?: string;
}

function normalizeCredentials(input: Credentials): QuestradeCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  const refreshToken = typeof input.refreshToken === 'string' ? input.refreshToken.trim() : '';
  const apiServer = typeof input.apiServer === 'string' ? input.apiServer.trim() : '';
  if (accessToken.length === 0 && refreshToken.length === 0) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Questrade credentials require accessToken or refreshToken.',
      { brokerId: BROKER_ID },
    );
  }
  return {
    ...(accessToken.length > 0 ? { accessToken } : {}),
    ...(refreshToken.length > 0 ? { refreshToken } : {}),
    ...(apiServer.length > 0 ? { apiServer } : {}),
  };
}

function baseUrl(credentials: QuestradeCredentials): string {
  const server = (credentials.apiServer ?? DEFAULT_API_SERVER).replace(/\/+$/, '');
  return /\/v1$/i.test(server) ? server : `${server}/v1`;
}

async function redeemRefreshToken(
  http: HttpClient,
  refreshToken: string,
): Promise<{ accessToken: string; refreshToken: string | null; apiServer: string }> {
  const response = await requestJson<QuestradeTokenResponse>(
    http,
    {
      url: TOKEN_URL,
      method: 'POST',
      query: { grant_type: 'refresh_token', refresh_token: refreshToken },
    },
    BROKER_ID,
    [refreshToken],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Questrade returned no token response.', {
      brokerId: BROKER_ID,
    });
  }
  const accessToken = requireString(BROKER_ID, response.access_token, 'token.access_token');
  const apiServer = optionalString(response.api_server) ?? DEFAULT_API_SERVER;
  return { accessToken, refreshToken: optionalString(response.refresh_token), apiServer };
}

async function resolveAccess(
  http: HttpClient,
  credentials: QuestradeCredentials,
): Promise<{ token: string; base: string }> {
  if (credentials.accessToken !== undefined) {
    return { token: credentials.accessToken, base: baseUrl(credentials) };
  }
  const redeemed = await redeemRefreshToken(http, credentials.refreshToken!);
  return {
    token: redeemed.accessToken,
    base: baseUrl({ ...credentials, apiServer: redeemed.apiServer }),
  };
}

async function apiGet<T>(
  http: HttpClient,
  credentials: QuestradeCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const { token, base } = await resolveAccess(http, credentials);
  const sensitive = [token, credentials.refreshToken ?? '', credentials.accessToken ?? ''];
  return requestJson<T>(
    http,
    { url: `${base}${path}`, query, headers: { authorization: `Bearer ${token}` } },
    BROKER_ID,
    sensitive.filter((value) => value.length > 0),
  );
}

function accountType(raw: string | null): Account['type'] {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('CASH')) return 'cash';
  if (text.includes('MARGIN')) return 'margin';
  if (text.includes('TFSA')) return 'isa';
  if (text.includes('RRSP') || text.includes('RSP') || text.includes('LIRA') || text.includes('LIF')) {
    return 'retirement';
  }
  return 'individual';
}

function accountStatus(raw: string | null): AccountStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('active')) return 'active';
  if (text.includes('closed')) return 'closed';
  return 'unknown';
}

function questradeTime(value: unknown): string | null {
  if (typeof value === 'number') return isoFromUnix(value, 'ms');
  return optionalIsoTimestamp(BROKER_ID, value, 'timestamp');
}

function transactionType(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('buy') || text.includes('purchase')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('dividend') || text.includes('distribution')) return 'dividend';
  if (text.includes('deposit') || text.includes('contribution')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('fee') || text.includes('commission') || text.includes('tax')) return 'fee';
  if (text.includes('interest')) return 'interest';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  return 'other';
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('partial')) return 'partially_filled';
  if (text.includes('filled') || text.includes('executed')) return 'filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('expire')) return 'expired';
  if (text.includes('reject')) return 'rejected';
  if (text.includes('open') || text.includes('pending') || text.includes('working') || text.includes('accepted')) {
    return 'open';
  }
  if (text.includes('working')) return 'open';
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase() ?? '';
  if (text === 'market') return 'market';
  if (text === 'limit') return 'limit';
  if (text === 'stop' || text === 'stopmarket') return 'stop';
  if (text.includes('stoplimit') || text.includes('stop limit')) return 'stop_limit';
  if (text.includes('trail')) return 'trailing_stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  const text = raw?.toLowerCase() ?? '';
  if (text === 'day') return 'day';
  if (text === 'gtc' || text.includes('good till cancel')) return 'gtc';
  if (text === 'gtd' || text.includes('good till date')) return 'gtd';
  if (text === 'opg' || text.includes('on open')) return 'opg';
  if (text === 'cls' || text.includes('on close')) return 'cls';
  if (text === 'ioc') return 'ioc';
  if (text === 'fok') return 'fok';
  return 'other';
}

/**
 * Questrade API connector, read only.
 * Uses a user-created personal app refresh token (read_acc scope) or an access token.
 */
export class QuestradeConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Questrade',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.questrade.com/api',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Questrade uses a personal app token passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    let stored = credentials;
    if (credentials.refreshToken !== undefined) {
      const redeemed = await redeemRefreshToken(request.http, credentials.refreshToken);
      stored = {
        ...credentials,
        accessToken: redeemed.accessToken,
        apiServer: redeemed.apiServer,
        ...(redeemed.refreshToken === null ? {} : { refreshToken: redeemed.refreshToken }),
      };
    }
    const accounts = await apiGet<{ accounts?: unknown[] }>(
      request.http,
      stored,
      '/accounts',
    );
    const count = arrayAtKey(accounts, 'accounts').length;
    return { status: 'connected', credentials: stored, accountCount: count };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await apiGet<{ accounts?: Array<Record<string, unknown>> }>(
      context.http,
      credentials,
      '/accounts',
    );
    const rawAccounts = arrayAtKey(response, 'accounts');
    const accounts: Account[] = [];
    for (const item of rawAccounts) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Record<string, unknown>;
      const number = requireString(BROKER_ID, row.number, 'account.number');
      let currency = optionalString(row.currency);
      if (currency === null) {
        try {
          const balances = await apiGet<Record<string, unknown>>(
            context.http,
            credentials,
            `/accounts/${encodeURIComponent(number)}/balances`,
          );
          const perCurrency = arrayAtKey(balances, 'perCurrencyBalances');
          const first = perCurrency[0];
          if (typeof first === 'object' && first !== null) {
            currency = optionalString((first as Record<string, unknown>).currency);
          }
        } catch {
          currency = null;
        }
      }
      const clientType = optionalString(row.clientAccountType);
      accounts.push({
        id: number,
        brokerId: BROKER_ID,
        name: `Questrade ${optionalString(row.type) ?? 'account'} ${number}`,
        type: clientType !== null && clientType.toLowerCase().includes('corporate') ? 'other' : accountType(optionalString(row.type)),
        currency: currency ?? 'CAD',
        isDemo: false,
        status: accountStatus(optionalString(row.status)),
      });
    }
    return accounts;
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await apiGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/balances`,
    );
    const rows = arrayAtKey(response, 'perCurrencyBalances');
    const now = context.clock().toISOString();
    return rows.map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const currency = requireString(BROKER_ID, row.currency, 'balance.currency');
      return {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: optionalDecimalValue(row.cash) ?? '0',
        buyingPower: optionalDecimalValue(row.buyingPower),
        marketValue: optionalDecimalValue(row.marketValue),
        totalValue: optionalDecimalValue(row.totalEquity),
        updatedAt: now,
        fieldNotes: notes({
          cash: row.cash === undefined ? 'Questrade did not return cash for this currency.' : 'Reported per-currency cash.',
          buyingPower:
            row.buyingPower === undefined ? 'Questrade did not return buyingPower for this currency.' : 'Reported buyingPower.',
          marketValue:
            row.marketValue === undefined ? 'Questrade did not return marketValue for this currency.' : 'Reported marketValue.',
          totalValue:
            row.totalEquity === undefined ? 'Questrade did not return totalEquity for this currency.' : 'Reported totalEquity as totalValue.',
        }),
      };
    });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const [response, balanceResponse] = await Promise.all([
      apiGet<{ positions?: unknown[] }>(
        context.http,
        credentials,
        `/accounts/${encodeURIComponent(accountId)}/positions`,
      ),
      apiGet<Record<string, unknown>>(
        context.http,
        credentials,
        `/accounts/${encodeURIComponent(accountId)}/balances`,
      ).catch(() => ({})),
    ]);
    const balanceRows = arrayAtKey(balanceResponse, 'perCurrencyBalances');
    const firstBalance = balanceRows[0];
    const accountCurrency =
      typeof firstBalance === 'object' && firstBalance !== null
        ? optionalString((firstBalance as Record<string, unknown>).currency)
        : null;
    const now = context.clock().toISOString();
    return arrayAtKey(response, 'positions').map((item) => {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const quantityRaw = requireDecimalValue(BROKER_ID, row.openQuantity, 'position.openQuantity');
      const quantity = absDecimal(quantityRaw);
      const side: 'long' | 'short' = quantityRaw.trim().startsWith('-') ? 'short' : 'long';
      const price = optionalDecimalValue(row.currentPrice);
      const averagePrice = optionalDecimalValue(row.averageEntryPrice);
      const marketValue = optionalDecimalValue(row.currentMarketValue);
      const costBasis = optionalDecimalValue(row.totalCost);
      const unrealizedPnl = optionalDecimalValue(row.openPnl);
      return {
        id: optionalString(row.symbolId) ?? symbol,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: null,
        assetClass: 'other' as AssetClass,
        currency: accountCurrency ?? 'CAD',
        quantity,
        side,
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl,
        asOf: now,
        fieldNotes: notes({
          name: 'Questrade positions do not include an instrument name.',
          assetClass: 'Questrade positions do not classify instruments in this endpoint.',
          currency:
            accountCurrency === null
              ? 'Questrade positions do not include a currency; CAD is used.'
              : 'Questrade positions do not include a currency; the account balance currency is used.',
          price: price === null ? 'Questrade did not return currentPrice.' : 'Reported currentPrice.',
          averagePrice:
            averagePrice === null ? 'Questrade did not return averageEntryPrice.' : 'Reported averageEntryPrice.',
          costBasis: costBasis === null ? 'Questrade did not return totalCost.' : 'Reported totalCost.',
          marketValue:
            marketValue === null ? 'Questrade did not return currentMarketValue.' : 'Reported currentMarketValue.',
          unrealizedPnl: unrealizedPnl === null ? 'Questrade did not return openPnl.' : 'Reported openPnl.',
        }),
      };
    });
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const nowMs = context.clock().getTime();
    let cursor = range.fromMs ?? nowMs - 30 * 86_400_000;
    const end = range.toMs ?? nowMs;
    const output: Transaction[] = [];
    const windowMs = 31 * 86_400_000 - 1;

    for (let page = 0; page < maxPages && cursor <= end; page += 1) {
      const windowEnd = Math.min(cursor + windowMs, end);
      const response = await apiGet<{ activities?: unknown[] }>(
        context.http,
        credentials,
        `/accounts/${encodeURIComponent(accountId)}/activities`,
        {
          startTime: new Date(cursor).toISOString(),
          endTime: new Date(windowEnd).toISOString(),
        },
      );
      const activities = arrayAtKey(response, 'activities');
      activities.forEach((item, index) => {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        const rawType = optionalString(row.action) ?? optionalString(row.type);
        const type = transactionType(rawType);
        const tradeDate = questradeTime(row.tradeDate ?? row.transactionDate);
        if (tradeDate === null) return;
        const currency = optionalString(row.currency) ?? 'CAD';
        const rawQuantity = optionalDecimalValue(row.quantity);
        const quantity = rawQuantity === null ? null : absDecimal(rawQuantity);
        const price = optionalDecimalValue(row.price);
        const rawAmount = optionalDecimalValue(row.netAmount) ?? optionalDecimalValue(row.grossAmount);
        const amount =
          rawAmount === null
            ? null
            : type === 'buy'
              ? subtractDecimals('0', absDecimal(rawAmount))
              : type === 'withdrawal' || type === 'fee'
                ? subtractDecimals('0', absDecimal(rawAmount))
                : rawAmount;
        const commission = optionalDecimalValue(row.commission);
        const symbol = optionalString(row.symbol);
        const description = optionalString(row.description) ?? `Questrade ${rawType ?? 'activity'}`;
        const settlementDate = questradeTime(row.settlementDate);
        output.push({
          id: `questrade-${optionalString(row.symbolId) ?? symbol ?? 'cash'}-${tradeDate}-${index}`,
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
          amount,
          fee: commission === null ? null : absDecimal(commission),
          tradeDate,
          settlementDate,
          description,
          fieldNotes: notes({
            symbol: symbol === null ? 'Questrade activity did not include a symbol.' : undefined,
            name: 'Questrade activities do not include an instrument name.',
            quantity: quantity === null ? 'Questrade activity did not include quantity.' : 'Reported quantity as an absolute value.',
            price: price === null ? 'Questrade activity did not include price.' : 'Reported price.',
            costBasis: 'Questrade activities do not report per-transaction cost basis.',
            amount: amount === null ? 'Questrade activity did not include netAmount or grossAmount.' : 'Derived from Questrade netAmount or grossAmount, signed by type.',
            fee: commission === null ? 'Questrade activity did not include commission.' : 'Reported commission.',
            settlementDate: settlementDate === null ? 'Questrade activity did not include a settlement date.' : undefined,
            type:
              type === 'other' && rawType !== null
                ? `Questrade activity type ${rawType} is not mapped to a more specific type.`
                : undefined,
          }),
        });
      });
      cursor = windowEnd + 1;
    }

    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async getOrders(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    const credentials = normalizeCredentials(context.credentials);
    const parsed = parseOrderQuery(query, context.clock());
    const stateFilter =
      parsed.status === 'open' ? 'Open' : parsed.status === 'all' ? 'All' : 'Closed';
    const response = await apiGet<{ orders?: unknown[] }>(
      context.http,
      credentials,
      `/accounts/${encodeURIComponent(accountId)}/orders`,
      {
        startTime: new Date(parsed.range.fromMs ?? context.clock().getTime() - 30 * 86_400_000).toISOString(),
        endTime: new Date(parsed.range.toMs ?? context.clock().getTime()).toISOString(),
        stateFilter,
      },
    );
    const orders: Order[] = [];
    for (const item of arrayAtKey(response, 'orders')) {
      const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'order.id');
      const symbol = optionalString(row.symbol);
      const sideRaw = optionalString(row.side)?.toLowerCase() ?? '';
      const side: OrderSide = sideRaw.startsWith('sell') || sideRaw.startsWith('short') ? 'sell' : 'buy';
      const rawType = optionalString(row.orderType) ?? optionalString(row.type);
      const type = orderType(rawType);
      const rawStatus = optionalString(row.state) ?? optionalString(row.status);
      const status = orderStatus(rawStatus);
      const rawTif = optionalString(row.timeInForce);
      const tif = timeInForce(rawTif);
      const quantity = optionalDecimalValue(row.totalQuantity);
      const filledQuantity = optionalDecimalValue(row.filledQuantity);
      const limitPrice = optionalDecimalValue(row.limitPrice);
      const stopPrice = optionalDecimalValue(row.stopPrice);
      const averageFillPrice = optionalDecimalValue(row.avgExecPrice);
      const createdAt =
        questradeTime(row.creationTime) ?? context.clock().toISOString();
      const updatedAt = questradeTime(row.updateTime);
      const filledAt = status === 'filled' ? updatedAt : null;
      const cancelledAt = status === 'cancelled' ? updatedAt : null;
      const leg: OrderLeg = {
        symbol,
        name: null,
        assetClass: 'other',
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
        name: null,
        assetClass: 'other',
        side,
        type,
        status,
        timeInForce: tif,
        currency: null,
        quantity,
        filledQuantity,
        limitPrice,
        stopPrice,
        triggerPrice: optionalDecimalValue(row.triggerStopPrice),
        averageFillPrice,
        fee: optionalDecimalValue(row.commissionCharged),
        createdAt,
        updatedAt,
        submittedAt: createdAt,
        filledAt,
        cancelledAt,
        expiresAt: questradeTime(row.gtdDate),
        description: optionalString(row.clientReasonStr) ?? `Questrade ${type} ${side} order`,
        legs: [leg],
        fieldNotes: notes({
          name: 'Questrade orders do not include an instrument name.',
          assetClass: 'Questrade orders do not classify instruments in this endpoint.',
          currency: 'Questrade order payloads do not include a currency.',
          limitPrice: limitPrice === null ? 'Questrade did not return limitPrice.' : 'Reported limitPrice.',
          stopPrice: stopPrice === null ? 'Questrade did not return stopPrice.' : 'Reported stopPrice.',
          averageFillPrice: averageFillPrice === null ? 'Questrade did not return avgExecPrice.' : 'Reported avgExecPrice.',
          fee: row.commissionCharged === undefined ? 'Questrade order did not include commissionCharged.' : 'Reported commissionCharged.',
          filledAt: filledAt === null ? 'Order is not filled.' : 'The update time is used as filledAt.',
          cancelledAt: cancelledAt === null ? 'Order is not cancelled.' : 'The update time is used as cancelledAt.',
          expiresAt: row.gtdDate === undefined ? 'Questrade order has no gtdDate.' : 'Reported gtdDate.',
          timeInForce:
            tif === 'other' && rawTif !== null
              ? `Questrade timeInForce ${rawTif} is not mapped to a normalized value.`
              : undefined,
          type:
            type === 'other' && rawType !== null
              ? `Questrade order type ${rawType} is not mapped to a more specific order type.`
              : undefined,
          status:
            status === 'unknown' && rawStatus !== null
              ? `Questrade order state ${rawStatus} is not mapped to a normalized status.`
              : undefined,
        }),
      });
    }
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Questrade tokens are revoked by the user in API Centre.
  }
}
