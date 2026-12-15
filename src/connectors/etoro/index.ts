import { randomUUID } from 'node:crypto';
import {
  absDecimal,
  multiplyDecimals,
  toDecimal,
} from '../../core/decimal.js';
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
  OrderStatus,
  OrderType,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  filterOrders,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimal,
  optionalNumber,
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireNumber,
  requireString,
  sortTransactionsNewestFirst,
  utcDateOnly,
} from '../util.js';

const BASE_URL = 'https://public-api.etoro.com/api/v1';
const BROKER_ID = 'ETORO';
const PAGE_SIZE = 50;

type EtoroCredentials = Credentials & {
  apiKey: string;
  userKey: string;
};

interface EtoroBalancesResponse {
  balances?: Array<{
    accountId?: string | number | null;
    accountType?: string | null;
    currency?: string | null;
  }>;
}

interface EtoroPosition {
  positionID?: number;
  openDateTime?: string;
  openRate?: number;
  instrumentID?: number;
  isBuy?: boolean;
  units?: number;
  openConversionRate?: number;
  unrealizedPnL?: {
    pnL?: number;
    closeRate?: number;
    closeConversionRate?: number;
    timestamp?: string;
  } | null;
}

interface EtoroClientPortfolio {
  positions?: EtoroPosition[];
  credit?: number;
  unrealizedPnL?: number;
}

interface EtoroPnlResponse {
  clientPortfolio?: EtoroClientPortfolio;
}

interface EtoroPendingOrder {
  orderID?: number;
  openDateTime?: string;
  instrumentID?: number;
  isBuy?: boolean;
  rate?: number;
  stopLossRate?: number;
  takeProfitRate?: number;
  amount?: number;
  units?: number;
  executionType?: number;
}

interface EtoroPortfolioResponse {
  clientPortfolio?: {
    orders?: EtoroPendingOrder[];
  };
}

interface EtoroInstrumentsResponse {
  instrumentDisplayDatas?: Array<{
    instrumentID?: number;
    instrumentDisplayName?: string;
    symbolFull?: string;
  }>;
}

interface EtoroTrade {
  positionId?: number;
  instrumentId?: number;
  openRate?: number;
  closeRate?: number;
  openTimestamp?: string;
  closeTimestamp?: string;
  units?: number;
  netProfit?: number;
  fees?: number;
  orderId?: number;
}

interface InstrumentInfo {
  symbol: string;
  name: string | null;
}

function normalizeCredentials(input: Credentials): EtoroCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const userKey = typeof input.userKey === 'string' ? input.userKey.trim() : '';
  if (apiKey.length === 0 || userKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'eToro credentials require apiKey and userKey.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, userKey };
}

function authHeaders(credentials: EtoroCredentials): Record<string, string> {
  return {
    'x-api-key': credentials.apiKey,
    'x-user-key': credentials.userKey,
    'x-request-id': randomUUID(),
  };
}

function sensitiveValues(credentials: EtoroCredentials): string[] {
  return [credentials.apiKey, credentials.userKey];
}

function accountTypeFromEtoro(accountType: string | null): Account['type'] {
  switch (accountType) {
    case 'Trading':
      return 'individual';
    case 'Cash':
      return 'cash';
    case 'Crypto':
      return 'crypto';
    default:
      return 'other';
  }
}

async function fetchInstruments(
  http: HttpClient,
  credentials: EtoroCredentials,
  instrumentIds: number[],
): Promise<Map<string, InstrumentInfo>> {
  const map = new Map<string, InstrumentInfo>();
  if (instrumentIds.length === 0) return map;
  const response = await requestJson<EtoroInstrumentsResponse>(
    http,
    {
      url: `${BASE_URL}/market-data/instruments`,
      query: { instrumentIds: instrumentIds.map(String) },
      headers: authHeaders(credentials),
    },
    BROKER_ID,
    sensitiveValues(credentials),
  );
  if (
    typeof response !== 'object' ||
    response === null ||
    (response.instrumentDisplayDatas !== undefined &&
      !Array.isArray(response.instrumentDisplayDatas))
  ) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro returned invalid instrument data.', {
      brokerId: BROKER_ID,
    });
  }
  for (const item of response.instrumentDisplayDatas ?? []) {
    const id = optionalNumber(item.instrumentID);
    if (id === null) continue;
    const symbol = optionalString(item.symbolFull) ?? String(id);
    map.set(String(id), { symbol, name: optionalString(item.instrumentDisplayName) });
  }
  return map;
}

/**
 * eToro public API connector, read only.
 * Uses the real Trading account endpoints and the user's x-api-key and x-user-key.
 */
export class EtoroConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'eToro',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api-portal.etoro.com/',
  };

  private async fetchPendingOrders(
    http: HttpClient,
    credentials: EtoroCredentials,
  ): Promise<EtoroPendingOrder[]> {
    const response = await requestJson<EtoroPortfolioResponse>(
      http,
      { url: `${BASE_URL}/trading/info/real/portfolio`, headers: authHeaders(credentials) },
      BROKER_ID,
      sensitiveValues(credentials),
    );
    if (
      typeof response !== 'object' ||
      response === null ||
      typeof response.clientPortfolio !== 'object' ||
      response.clientPortfolio === null
    ) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro returned no portfolio data.', {
        brokerId: BROKER_ID,
      });
    }
    const orders = response.clientPortfolio.orders;
    if (orders !== undefined && !Array.isArray(orders)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro returned invalid orders.', {
        brokerId: BROKER_ID,
      });
    }
    return orders ?? [];
  }

  private async fetchPortfolio(
    http: HttpClient,
    credentials: EtoroCredentials,
  ): Promise<EtoroClientPortfolio> {
    const response = await requestJson<EtoroPnlResponse>(
      http,
      { url: `${BASE_URL}/trading/info/real/pnl`, headers: authHeaders(credentials) },
      BROKER_ID,
      sensitiveValues(credentials),
    );
    if (
      typeof response !== 'object' ||
      response === null ||
      typeof response.clientPortfolio !== 'object' ||
      response.clientPortfolio === null
    ) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro returned no portfolio data.', {
        brokerId: BROKER_ID,
      });
    }
    return response.clientPortfolio;
  }

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'eToro uses an API key and user key.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await this.fetchPortfolio(request.http, credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await requestJson<EtoroBalancesResponse>(
      context.http,
      {
        url: `${BASE_URL}/balances`,
        query: { accountTypes: 'Trading', includeZeroBalances: true, expand: 'equityDetails' },
        headers: authHeaders(credentials),
      },
      BROKER_ID,
      sensitiveValues(credentials),
    );
    if (
      typeof response !== 'object' ||
      response === null ||
      !Array.isArray(response.balances)
    ) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro returned no balances list.', {
        brokerId: BROKER_ID,
      });
    }
    const accounts = response.balances.map((entry) => {
      const accountType = optionalString(entry.accountType) ?? 'Trading';
      const accountId =
        entry.accountId === null || entry.accountId === undefined
          ? 'etoro-trading'
          : String(entry.accountId);
      return {
        id: accountId,
        brokerId: BROKER_ID,
        name: `eToro ${accountType} account`,
        type: accountTypeFromEtoro(accountType),
        currency: optionalString(entry.currency) ?? 'USD',
        isDemo: false,
        status: 'active' as const,
      };
    });
    if (accounts.length === 0) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro returned no Trading account.', {
        brokerId: BROKER_ID,
      });
    }
    return accounts;
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const portfolio = await this.fetchPortfolio(context.http, credentials);
    const credit = requireNumber(BROKER_ID, portfolio.credit, 'portfolio.credit');
    const cash = toDecimal(credit);

    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'USD',
        cash,
        buyingPower: cash,
        marketValue: null,
        totalValue: null,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'eToro reports available credit in USD. Pending orders may reduce spendable cash.',
          buyingPower: 'Set equal to eToro credit before pending orders.',
          marketValue:
            'Not supplied by the eToro PnL endpoint. Sum normalized positions for market value.',
          totalValue:
            'Not supplied by the eToro PnL endpoint. Compute cash plus market value from normalized data.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const portfolio = await this.fetchPortfolio(context.http, credentials);
    if (portfolio.positions !== undefined && !Array.isArray(portfolio.positions)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro returned invalid positions.', {
        brokerId: BROKER_ID,
      });
    }
    const rawPositions = portfolio.positions ?? [];
    const instrumentIds = [
      ...new Set(
        rawPositions
          .map((position) => optionalNumber(position.instrumentID))
          .filter((id): id is number => id !== null),
      ),
    ];
    const instruments = await fetchInstruments(context.http, credentials, instrumentIds);
    const now = context.clock().toISOString();

    return rawPositions.map((raw) => {
      const positionId = requireNumber(BROKER_ID, raw.positionID, 'position.positionID');
      const instrumentId = requireNumber(BROKER_ID, raw.instrumentID, 'position.instrumentID');
      const unitsNumber = requireNumber(BROKER_ID, raw.units, 'position.units');
      if (typeof raw.isBuy !== 'boolean') {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro position has no isBuy flag.', {
          brokerId: BROKER_ID,
        });
      }
      const instrument = instruments.get(String(instrumentId));
      const symbol = instrument?.symbol ?? String(instrumentId);
      const name = instrument?.name ?? null;
      const quantity = absDecimal(toDecimal(unitsNumber));
      const side: 'long' | 'short' = raw.isBuy ? 'long' : 'short';
      const openRate = optionalDecimal(raw.openRate);
      const openConversionRate = optionalDecimal(raw.openConversionRate);
      const averagePrice =
        openRate === null
          ? null
          : openConversionRate === null
            ? openRate
            : multiplyDecimals(openRate, openConversionRate);
      const costBasis = averagePrice === null ? null : multiplyDecimals(averagePrice, quantity);
      const closeRate = optionalDecimal(raw.unrealizedPnL?.closeRate);
      const closeConversionRate = optionalDecimal(raw.unrealizedPnL?.closeConversionRate);
      const price =
        closeRate === null
          ? null
          : closeConversionRate === null
            ? closeRate
            : multiplyDecimals(closeRate, closeConversionRate);
      const marketValue = price === null ? null : multiplyDecimals(price, quantity);
      const unrealizedPnl = optionalDecimal(raw.unrealizedPnL?.pnL);
      const asOf = optionalString(raw.unrealizedPnL?.timestamp) ?? now;
      const assetClass: AssetClass = 'other';

      return {
        id: String(positionId),
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name,
        assetClass,
        currency: 'USD',
        quantity,
        side,
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl,
        asOf,
        fieldNotes: notes({
          name:
            name === null
              ? 'eToro did not return instrument metadata for this instrumentID.'
              : undefined,
          assetClass:
            'eToro instrumentTypeID is not mapped to asset classes in this connector.',
          averagePrice:
            averagePrice === null
              ? 'eToro did not return openRate.'
              : openConversionRate === null
                ? 'eToro did not return openConversionRate; openRate is used without currency conversion.'
                : 'Derived as openRate × openConversionRate.',
          price:
            price === null
              ? 'Not supplied by the eToro PnL endpoint.'
              : closeConversionRate === null
                ? 'eToro did not return closeConversionRate; closeRate is used without currency conversion.'
                : 'Derived as closeRate × closeConversionRate.',
          costBasis:
            costBasis === null
              ? 'eToro did not return openRate, so costBasis cannot be derived.'
              : 'Derived as averagePrice × quantity; entry value, not a tax-lot cost basis.',
          marketValue:
            marketValue === null
              ? 'Derived from price when eToro returns closeRate.'
              : 'Derived as price × quantity, converted to USD when rates are available.',
          unrealizedPnl:
            unrealizedPnl === null
              ? 'Not supplied by the eToro PnL endpoint.'
              : 'Reported unrealizedPnL.pnL in account currency.',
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
    const now = context.clock();
    let minDate = utcDateOnly(new Date(now.getTime() - 364 * 86_400_000));
    if (query?.from !== undefined) {
      const parsed = Date.parse(query.from);
      if (!Number.isFinite(parsed)) {
        throw new OpenBrokerError('INVALID_INPUT', 'Transaction from date is not a valid date.');
      }
      minDate = utcDateOnly(new Date(parsed));
    }

    const rawTrades: EtoroTrade[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const pageTrades = await requestJson<unknown>(
        context.http,
        {
          url: `${BASE_URL}/trading/info/trade/history`,
          query: { minDate, page, pageSize: PAGE_SIZE },
          headers: authHeaders(credentials),
        },
        BROKER_ID,
        sensitiveValues(credentials),
      );
      if (!Array.isArray(pageTrades)) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro returned invalid trade history.', {
          brokerId: BROKER_ID,
        });
      }
      rawTrades.push(...(pageTrades as EtoroTrade[]));
      if (pageTrades.length < PAGE_SIZE) break;
    }

    const instrumentIds = [
      ...new Set(
        rawTrades
          .map((trade) => optionalNumber(trade.instrumentId))
          .filter((id): id is number => id !== null),
      ),
    ];
    const instruments = await fetchInstruments(context.http, credentials, instrumentIds);

    const transactions: Transaction[] = rawTrades.map((trade) => {
      const positionId = requireNumber(BROKER_ID, trade.positionId, 'trade.positionId');
      const closeTimestamp = requireString(BROKER_ID, trade.closeTimestamp, 'trade.closeTimestamp');
      const unitsNumber = optionalNumber(trade.units);
      const quantity = unitsNumber === null ? null : absDecimal(toDecimal(unitsNumber));
      const openRate = optionalDecimal(trade.openRate);
      const closeRate = optionalDecimal(trade.closeRate);
      const costBasis =
        openRate === null || unitsNumber === null
          ? null
          : multiplyDecimals(openRate, absDecimal(toDecimal(unitsNumber)));
      const amount = optionalDecimal(trade.netProfit);
      const fee = optionalDecimal(trade.fees);
      const instrumentId = optionalNumber(trade.instrumentId);
      const instrument = instrumentId === null ? undefined : instruments.get(String(instrumentId));
      const symbol =
        instrument?.symbol ?? (instrumentId === null ? null : String(instrumentId));
      const name = instrument?.name ?? null;
      const orderId = optionalNumber(trade.orderId);
      const id = `etoro-trade-${positionId}-${orderId === null ? closeTimestamp : orderId}`;

      return {
        id,
        accountId,
        brokerId: BROKER_ID,
        type: 'other',
        status: 'settled',
        symbol,
        name,
        currency: 'USD',
        quantity,
        price: closeRate,
        costBasis,
        amount,
        fee,
        tradeDate: closeTimestamp,
        settlementDate: null,
        description: 'Closed trade (eToro trade history)',
        fieldNotes: notes({
          name:
            name === null
              ? 'eToro did not return instrument metadata for this instrumentID.'
              : undefined,
          quantity: quantity === null ? 'eToro did not return trade units.' : undefined,
          price:
            closeRate === null
              ? 'eToro did not return closeRate.'
              : 'closeRate is in the instrument quote currency; trade history returns no conversion rate, so price is not converted to USD.',
          costBasis:
            costBasis === null
              ? 'eToro did not return openRate or units.'
              : 'Derived as openRate × units; not currency-converted and not a tax-lot cost basis.',
          amount:
            amount === null
              ? 'eToro trade history did not return netProfit.'
              : 'eToro trade history returns netProfit, not gross cash proceeds.',
          fee: fee === null ? 'eToro trade history did not return fees.' : undefined,
          settlementDate: 'eToro trade history does not return a settlement date.',
        }),
      };
    });

    return sortTransactionsNewestFirst(transactions.filter((tx) => inRange(tx.tradeDate, range))).slice(
      0,
      limit,
    );
  }

  async getOrders(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    const credentials = normalizeCredentials(context.credentials);
    const parsed = parseOrderQuery(query, context.clock());
    // eToro's public API has no list-all-orders endpoint. Closed trades are
    // returned by getTransactions; this method reads pending orders only.
    if (parsed.status === 'closed' || parsed.status === 'executed') return [];

    const rawOrders = await this.fetchPendingOrders(context.http, credentials);
    const instrumentIds = [
      ...new Set(
        rawOrders
          .map((order) => optionalNumber(order.instrumentID))
          .filter((id): id is number => id !== null),
      ),
    ];
    const instruments = await fetchInstruments(context.http, credentials, instrumentIds);
    const now = context.clock().toISOString();

    const orders = rawOrders.map((raw): Order => {
      if (typeof raw !== 'object' || raw === null) {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro returned an invalid order.', {
          brokerId: BROKER_ID,
        });
      }
      const orderId = requireNumber(BROKER_ID, raw.orderID, 'order.orderID');
      const instrumentId = requireNumber(BROKER_ID, raw.instrumentID, 'order.instrumentID');
      if (typeof raw.isBuy !== 'boolean') {
        throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'eToro order has no isBuy flag.', {
          brokerId: BROKER_ID,
        });
      }
      const createdAt = requireString(BROKER_ID, raw.openDateTime, 'order.openDateTime');
      if (!Number.isFinite(Date.parse(createdAt))) {
        throw new OpenBrokerError(
          'INVALID_BROKER_RESPONSE',
          'eToro returned an invalid timestamp for order.openDateTime.',
          { brokerId: BROKER_ID },
        );
      }
      const instrument = instruments.get(String(instrumentId));
      const symbol = instrument?.symbol ?? String(instrumentId);
      const name = instrument?.name ?? null;
      const unitsNumber = optionalNumber(raw.units);
      const quantity = unitsNumber === null ? null : absDecimal(toDecimal(unitsNumber));
      const triggerPrice = optionalDecimal(raw.rate);
      const side = raw.isBuy ? 'buy' : 'sell';
      const type: OrderType = 'other';
      const status: OrderStatus = 'open';
      const leg: OrderLeg = {
        symbol,
        name,
        assetClass: 'other',
        side,
        quantity,
        filledQuantity: null,
        averageFillPrice: null,
        status,
      };

      return {
        id: `etoro-order-${orderId}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name,
        assetClass: 'other',
        side,
        type,
        status,
        timeInForce: 'other',
        currency: 'USD',
        quantity,
        filledQuantity: null,
        limitPrice: null,
        stopPrice: null,
        triggerPrice,
        averageFillPrice: null,
        fee: null,
        createdAt,
        updatedAt: now,
        submittedAt: null,
        filledAt: null,
        cancelledAt: null,
        expiresAt: null,
        description: `eToro pending order ${orderId}`,
        legs: [leg],
        fieldNotes: notes({
          name:
            name === null
              ? 'eToro did not return instrument metadata for this instrumentID.'
              : undefined,
          assetClass:
            'eToro portfolio pending orders do not include a normalized asset class.',
          type: 'eToro portfolio pending orders do not include a normalized order type.',
          status: 'Pending orders from the eToro portfolio endpoint are reported as open.',
          timeInForce: 'eToro pending orders do not include a time-in-force field.',
          currency: 'eToro pending orders do not include a currency; USD is used for the account.',
          quantity:
            quantity === null
              ? 'eToro pending order did not include units.'
              : 'Reported units as an absolute value.',
          filledQuantity: 'eToro pending orders do not report a filled quantity.',
          limitPrice: 'eToro pending orders do not expose a separate limit price.',
          stopPrice: 'eToro pending orders do not expose a separate stop price.',
          triggerPrice:
            triggerPrice === null
              ? 'eToro pending order did not include a rate.'
              : 'Reported rate is the trigger rate for the pending order.',
          averageFillPrice: 'Pending orders have no average fill price.',
          fee: 'eToro pending orders do not include a fee.',
          updatedAt: 'Read time; eToro pending orders do not include an update timestamp.',
          submittedAt: 'eToro pending orders do not include a separate submitted timestamp.',
          filledAt: 'Pending orders are not filled.',
          cancelledAt: 'Pending orders do not include a cancelled timestamp.',
          expiresAt: 'eToro pending orders do not include an expiry timestamp.',
        }),
      };
    });

    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // eToro API keys are revoked by the user in the eToro API Key Management screen.
  }
}
