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
  requireDecimalValue,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'OANDA';

type OandaEnvironment = 'live' | 'practice';

type OandaCredentials = Credentials & {
  accessToken: string;
  environment?: OandaEnvironment;
};

function normalizeCredentials(input: Credentials): OandaCredentials {
  const accessToken =
    typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'OANDA credentials require accessToken.', {
      brokerId: BROKER_ID,
    });
  }
  const envRaw =
    typeof input.environment === 'string'
      ? input.environment.trim().toLowerCase()
      : typeof input.env === 'string'
        ? input.env.trim().toLowerCase()
        : 'live';
  if (envRaw !== 'live' && envRaw !== 'practice' && envRaw !== 'demo') {
    throw new OpenBrokerError('INVALID_INPUT', 'OANDA environment must be live or practice.', {
      brokerId: BROKER_ID,
    });
  }
  const environment: OandaEnvironment =
    envRaw === 'practice' || envRaw === 'demo' ? 'practice' : 'live';
  return { accessToken, environment };
}

function baseUrl(credentials: OandaCredentials): string {
  return credentials.environment === 'practice'
    ? 'https://api-fxpractice.oanda.com'
    : 'https://api-fxtrade.oanda.com';
}

async function oandaGet<T>(
  http: HttpClient,
  credentials: OandaCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    {
      method: 'GET',
      url: `${baseUrl(credentials)}${path}`,
      query,
      headers: {
        authorization: `Bearer ${credentials.accessToken}`,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.accessToken],
  );
}

function accountType(): Account['type'] {
  return 'margin';
}

function transactionType(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('buy') || text.includes('marketorder') || text.includes('limitorder')) {
  }
  if (text === 'order_fill' || text === 'market_order' || text.includes('buy')) {
  }
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('interest') || text.includes('financing')) return 'interest';
  if (text.includes('fee') || text.includes('commission')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  if (text === 'order_fill') return 'buy';
  return 'other';
}

function mapTransactionType(raw: string | null, side?: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('dividend')) return 'dividend';
  if (text.includes('interest') || text.includes('financing')) return 'interest';
  if (text.includes('fee') || text.includes('commission')) return 'fee';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('split')) return 'split';
  if (text === 'order_fill') {
    const s = side?.toLowerCase() ?? '';
    if (s === 'sell' || s === 'short') return 'sell';
    return 'buy';
  }
  return 'other';
}

function orderStatus(raw: string | null): OrderStatus {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('fill')) return 'filled';
  if (text.includes('cancel')) return 'cancelled';
  if (text.includes('expire')) return 'expired';
  if (text.includes('reject')) return 'rejected';
  if (text.includes('pending') || text.includes('open') || text === '') return 'open';
  if (text === 'filled') return 'filled';
  return 'unknown';
}

function orderType(raw: string | null): OrderType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('market')) return 'market';
  if (text.includes('limit')) return 'limit';
  if (text.includes('stop') && text.includes('limit')) return 'stop_limit';
  if (text.includes('stop')) return 'stop';
  if (text.includes('trail')) return 'trailing_stop';
  return 'other';
}

function timeInForce(raw: string | null): TimeInForce {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('gtc')) return 'gtc';
  if (text.includes('gtd')) return 'gtd';
  if (text.includes('ioc')) return 'ioc';
  if (text.includes('fok')) return 'fok';
  if (text.includes('day')) return 'day';
  return 'other';
}

export class OandaConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'OANDA',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developer.oanda.com/rest-live-v20/introduction/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'OANDA uses a personal access token passed as credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const response = await oandaGet<{ accounts?: Array<{ id?: string }> }>(
      request.http,
      credentials,
      '/v3/accounts',
    );
    const count = Array.isArray(response.accounts) ? response.accounts.length : 0;
    return { status: 'connected', credentials, accountCount: count };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await oandaGet<{ accounts?: Array<{ id?: string }> }>(
      context.http,
      credentials,
      '/v3/accounts',
    );
    const ids = (response.accounts ?? [])
      .map((a) => (typeof a?.id === 'string' ? a.id : ''))
      .filter((id) => id.length > 0);
    const accounts: Account[] = [];
    for (const id of ids) {
      let currency = 'USD';
      try {
        const detail = await oandaGet<{ account?: { currency?: string } }>(
          context.http,
          credentials,
          `/v3/accounts/${encodeURIComponent(id)}`,
        );
        currency = detail.account?.currency ?? currency;
      } catch {
        // keep default
      }
      accounts.push({
        id,
        brokerId: BROKER_ID,
        name: `OANDA account ${id}`,
        type: accountType(),
        currency,
        isDemo: credentials.environment === 'practice',
        status: 'active',
      });
    }
    return accounts;
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await oandaGet<{
      account?: {
        currency?: string;
        balance?: string | number;
        NAV?: string | number;
        marginAvailable?: string | number;
        marginUsed?: string | number;
        unrealizedPL?: string | number;
      };
    }>(context.http, credentials, `/v3/accounts/${encodeURIComponent(accountId)}`);
    const acct = response.account ?? {};
    const currency = acct.currency ?? 'USD';
    const cash = optionalDecimalValue(acct.balance) ?? '0';
    const buyingPower = optionalDecimalValue(acct.marginAvailable);
    const totalValue = optionalDecimalValue(acct.NAV);
    const marketValue = optionalDecimalValue(acct.unrealizedPL);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower,
        marketValue,
        totalValue,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: acct.balance === undefined ? 'OANDA did not return balance.' : 'Reported balance.',
          buyingPower:
            acct.marginAvailable === undefined
              ? 'OANDA did not return marginAvailable.'
              : 'Reported marginAvailable.',
          marketValue:
            acct.unrealizedPL === undefined
              ? 'OANDA does not report a separate market value; unrealizedPL used.'
              : 'Reported unrealizedPL.',
          totalValue: acct.NAV === undefined ? 'OANDA did not return NAV.' : 'Reported NAV.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await oandaGet<{
      positions?: Array<Record<string, unknown>>;
    }>(context.http, credentials, `/v3/accounts/${encodeURIComponent(accountId)}/positions`);
    const now = context.clock().toISOString();
    const out: Position[] = [];
    for (const row of response.positions ?? []) {
      const instrument = optionalString(row.instrument);
      if (instrument === null) continue;
      const longUnits = optionalDecimalValue(row.longUnits) ?? '0';
      const shortUnits = optionalDecimalValue(row.shortUnits) ?? '0';
      const longNum = Number(longUnits);
      const shortNum = Number(shortUnits);
      let quantity = '0';
      let side: 'long' | 'short' = 'long';
      if (longNum > 0) {
        quantity = longUnits;
        side = 'long';
      } else if (shortNum > 0) {
        quantity = shortUnits;
        side = 'short';
      } else {
        continue;
      }
      const avgPrice = optionalDecimalValue(row.averagePrice);
      const costBasis =
        avgPrice !== null ? multiplyDecimals(quantity, avgPrice) : null;
      const unrealized = optionalDecimalValue(row.unrealizedPL);
      out.push({
        id: optionalString(row.id === undefined ? undefined : String(row.id)) ?? instrument,
        accountId,
        brokerId: BROKER_ID,
        symbol: instrument,
        name: null,
        assetClass: 'forex',
        currency: optionalString(row.currency) ?? 'USD',
        quantity,
        side,
        price: null,
        averagePrice: avgPrice,
        costBasis,
        marketValue: null,
        unrealizedPnl: unrealized,
        asOf: now,
        fieldNotes: notes({
          name: 'OANDA positions do not include an instrument name.',
          assetClass: 'OANDA v20 instruments are FX/CFD; classified as forex.',
          price: 'OANDA position payload does not include a current price.',
          marketValue: 'OANDA position payload does not include a current market value.',
        }),
      });
    }
    return out;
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
    let fromId: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const q: Record<string, string | number | undefined> = { pageSize: 500 };
      if (fromId !== undefined) q.from = fromId;
      const response = await oandaGet<{
        transactions?: Array<Record<string, unknown>>;
        pages?: { next?: string };
      }>(context.http, credentials, `/v3/accounts/${encodeURIComponent(accountId)}/transactions`, q);
      const txs = response.transactions ?? [];
      for (const row of txs) {
        const id = optionalString(row.id === undefined ? undefined : String(row.id)) ?? `oanda-${page}`;
        const typeRaw = optionalString(row.type);
        const time = optionalIsoTimestamp(BROKER_ID, row.time, 'transaction.time');
        if (time === null) continue;
        const units = optionalDecimalValue(row.units);
        const price = optionalDecimalValue(row.price);
        const pl = optionalDecimalValue(row.pl);
        const financing = optionalDecimalValue(row.financing);
        const commission = optionalDecimalValue(row.commission);
        const amount = pl ?? financing;
        const side = optionalString(row.side) ?? (units !== null && Number(units) < 0 ? 'sell' : 'buy');
        const type = mapTransactionType(typeRaw, side);
        const currency = optionalString(row.currency) ?? 'USD';
        const instrument = optionalString(row.instrument);
        out.push({
          id,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol: instrument,
          name: null,
          currency,
          quantity: units === null ? null : absDecimal(units),
          price,
          costBasis: null,
          amount,
          fee: commission,
          tradeDate: time,
          settlementDate: null,
          description: optionalString(row.description) ?? `OANDA ${typeRaw ?? 'transaction'}`,
          fieldNotes: notes({
            symbol: instrument === null ? 'OANDA transaction did not include instrument.' : undefined,
            name: 'OANDA transactions do not include an instrument name.',
            amount: amount === null ? 'OANDA transaction did not include pl/financing.' : 'Reported pl or financing.',
          }),
        });
      }
      const next = response.pages?.next;
      if (!next || txs.length < 500) break;
      break;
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
    const response = await oandaGet<{ orders?: Array<Record<string, unknown>> }>(
      context.http,
      credentials,
      `/v3/accounts/${encodeURIComponent(accountId)}/orders`,
    );
    const orders = (response.orders ?? [])
      .map((row) => {
        const id = optionalString(row.id === undefined ? undefined : String(row.id));
        if (id === null) return null;
        const instrument = optionalString(row.instrument);
        const unitsRaw = optionalDecimalValue(row.units);
        const units = unitsRaw === null ? null : absDecimal(unitsRaw);
        const side: OrderSide =
          unitsRaw !== null && Number(unitsRaw) < 0 ? 'sell' : 'buy';
        const typeRaw = optionalString(row.type);
        const type = orderType(typeRaw);
        const price = optionalDecimalValue(row.price);
        const tif = timeInForce(optionalString(row.timeInForce));
        const createdAt =
          optionalIsoTimestamp(BROKER_ID, row.createTime, 'order.createTime') ??
          context.clock().toISOString();
        const currency = optionalString(row.currency) ?? 'USD';
        const leg: OrderLeg = {
          symbol: instrument,
          name: null,
          assetClass: 'forex',
          side,
          quantity: units,
          filledQuantity: null,
          averageFillPrice: null,
          status: 'open',
        };
        return {
          id,
          accountId,
          brokerId: BROKER_ID,
          symbol: instrument,
          name: null,
          assetClass: 'forex' as AssetClass,
          side,
          type,
          status: 'open' as OrderStatus,
          timeInForce: tif,
          currency,
          quantity: units,
          filledQuantity: null,
          limitPrice: type === 'limit' || type === 'stop_limit' ? price : null,
          stopPrice: type === 'stop' || type === 'stop_limit' ? price : null,
          triggerPrice: null,
          averageFillPrice: null,
          fee: null,
          createdAt,
          updatedAt: null,
          submittedAt: createdAt,
          filledAt: null,
          cancelledAt: null,
          expiresAt: optionalIsoTimestamp(BROKER_ID, row.gtdTime, 'order.gtdTime'),
          description: `OANDA order for ${instrument ?? 'instrument'}`,
          legs: [leg],
          fieldNotes: notes({
            status: 'OANDA /orders returns pending orders only.',
          }),
        } as Order;
      })
      .filter((o): o is Order => o !== null);
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Personal tokens are revoked by the user in the AMP.
  }
}

export { OandaConnector as OANDAConnector };
