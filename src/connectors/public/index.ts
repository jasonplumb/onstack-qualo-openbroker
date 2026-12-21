import { absDecimal, addDecimals } from '../../core/decimal.js';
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
  Position,
  Transaction,
  TransactionQuery,
  TransactionType,
} from '../../core/types.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'PUBLIC';
const BASE_URL = 'https://api.public.com';

type PublicCredentials = { apiKey: string; currency: string };

function normalizeCredentials(input: Credentials): PublicCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Public credentials require apiKey (personal secret token).', {
      brokerId: BROKER_ID,
    });
  }
  const currency = typeof input.currency === 'string' && input.currency.trim().length > 0 ? input.currency.trim().toUpperCase() : 'USD';
  return { apiKey, currency };
}

/** Public money values are plain strings; some schemas use {value, currency} objects. */
function money(value: unknown): string | null {
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    return optionalDecimalValue(record.value) ?? optionalDecimalValue(record.amount);
  }
  return optionalDecimalValue(value);
}

async function publicGet<T>(
  http: ConnectorContext['http'],
  credentials: PublicCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  const tokenResponse = await requestJson<{ accessToken?: string }>(
    http,
    {
      url: `${BASE_URL}/userapiauthservice/personal/access-tokens`,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: { validityInMinutes: 60, secret: credentials.apiKey },
    },
    BROKER_ID,
    [credentials.apiKey],
  );
  const token = optionalString(tokenResponse.accessToken);
  if (token === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Public did not return an access token.', { brokerId: BROKER_ID });
  }
  return requestJson<T>(
    http,
    { url: `${BASE_URL}${path}`, headers: { Authorization: `Bearer ${token}` }, query },
    BROKER_ID,
    [credentials.apiKey, token],
  );
}

function mapAssetClass(raw: string | null): AssetClass {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('ETF')) return 'etf';
  if (text.includes('CRYPTO')) return 'crypto';
  if (text.includes('OPTION')) return 'option';
  if (text.includes('EQUITY') || text.includes('STOCK')) return 'equity';
  if (text.includes('MUTUAL') || text.includes('FUND')) return 'fund';
  if (text.includes('BOND') || text.includes('FIXED')) return 'bond';
  return 'other';
}

function mapTransactionType(rawType: string | null, side: string | null): TransactionType {
  const sideText = side?.toUpperCase() ?? '';
  if (sideText === 'BUY') return 'buy';
  if (sideText === 'SELL') return 'sell';
  const text = `${rawType ?? ''}`.toUpperCase();
  if (text.includes('DEPOSIT')) return 'deposit';
  if (text.includes('WITHDRAW')) return 'withdrawal';
  if (text.includes('DIVIDEND')) return 'dividend';
  if (text.includes('INTEREST')) return 'interest';
  if (text.includes('FEE') || text.includes('CHARGE')) return 'fee';
  if (text.includes('TRANSFER')) return 'transfer';
  if (text.includes('SPLIT')) return 'split';
  return 'other';
}

/** Public.com (Public Investing) read-only connector. Uses a user's self-serve personal API secret. */
export class PublicConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Public.com',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://public.com/api/docs',
    icon: 'assets/icons/PUBLIC.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Public uses a personal secret token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await publicGet(request.http, credentials, '/userapigateway/trading/account');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await publicGet<{ accounts?: unknown }>(context.http, credentials, '/userapigateway/trading/account');
    const accounts: Account[] = [];
    for (const row of asArray(response.accounts) as Array<Record<string, unknown>>) {
      const id = requireString(BROKER_ID, row.accountId, 'account.accountId');
      const kind = `${optionalString(row.accountType) ?? ''} ${optionalString(row.brokerageAccountType) ?? ''}`.toUpperCase();
      accounts.push({
        id,
        brokerId: BROKER_ID,
        name: optionalString(row.displayName) ?? `Public account ${id}`,
        type: kind.includes('IRA') || kind.includes('ROTH') ? 'retirement' : kind.includes('MARGIN') ? 'margin' : 'individual',
        currency: credentials.currency,
        isDemo: false,
        status: 'active',
      });
    }
    if (accounts.length > 0) return accounts;
    return [{ id: 'public-main', brokerId: BROKER_ID, name: 'Public account', type: 'individual', currency: credentials.currency, isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const portfolio = await publicGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/userapigateway/trading/${encodeURIComponent(accountId)}/portfolio/v2`,
    );
    let marketValue: string | null = null;
    for (const row of asArray(portfolio.positions) as Array<Record<string, unknown>>) {
      const value = money(row.currentValue);
      if (value === null) continue;
      marketValue = addDecimals(marketValue ?? '0', value);
    }
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: credentials.currency,
        cash: money(portfolio.cash) ?? '0',
        buyingPower: money(portfolio.buyingPower),
        marketValue,
        totalValue: money(portfolio.totalAccountValue),
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Reported portfolio cash value; 0 when the portfolio does not include a cash amount.',
          buyingPower: portfolio.buyingPower === undefined ? 'Public did not return buying power.' : 'Reported buying power.',
          marketValue: marketValue === null ? 'Public did not return position values.' : 'Sum of reported position currentValue.',
          totalValue: portfolio.totalAccountValue === undefined ? 'Public did not return totalAccountValue.' : 'Reported totalAccountValue.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const portfolio = await publicGet<Record<string, unknown>>(
      context.http,
      credentials,
      `/userapigateway/trading/${encodeURIComponent(accountId)}/portfolio/v2`,
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(portfolio.positions) as Array<Record<string, unknown>>) {
      const instrument = (row.instrument ?? {}) as Record<string, unknown>;
      const symbol = optionalString(instrument.symbol);
      if (symbol === null) continue;
      const rawQty = optionalDecimalValue(row.quantity) ?? '0';
      if (Number(rawQty) === 0) continue;
      const costBasis = (row.costBasis ?? {}) as Record<string, unknown>;
      const marketValue = money(row.currentValue);
      positions.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(instrument.name),
        assetClass: mapAssetClass(optionalString(instrument.type)),
        currency: credentials.currency,
        quantity: absDecimal(rawQty),
        side: rawQty.startsWith('-') ? 'short' : 'long',
        price: null,
        averagePrice: money(costBasis.unitCost),
        costBasis: money(costBasis.totalCost),
        marketValue,
        unrealizedPnl: money(costBasis.gainValue),
        asOf: now,
        fieldNotes: notes({
          price: 'Public portfolio returns a current position value, not a per-unit price.',
          averagePrice: costBasis.unitCost === undefined ? 'Public did not return a cost basis unit cost.' : 'Reported costBasis.unitCost.',
          costBasis: costBasis.totalCost === undefined ? 'Public did not return a cost basis total cost.' : 'Reported costBasis.totalCost.',
          marketValue: marketValue === null ? 'Public did not return currentValue.' : 'Reported currentValue.',
          unrealizedPnl: costBasis.gainValue === undefined ? 'Public did not return costBasis.gainValue.' : 'Reported costBasis.gainValue.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];
    let nextToken: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const response = await publicGet<{ transactions?: unknown; nextToken?: string }>(
        context.http,
        credentials,
        `/userapigateway/trading/${encodeURIComponent(accountId)}/history`,
        {
          pageSize: Math.min(limit, 100),
          start: range.fromMs === null ? undefined : new Date(range.fromMs).toISOString(),
          end: range.toMs === null ? undefined : new Date(range.toMs).toISOString(),
          nextToken,
        },
      );
      const rows = asArray(response.transactions) as Array<Record<string, unknown>>;
      for (const row of rows) {
        const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'transaction.id');
        const side = optionalString(row.side);
        const rawType = optionalString(row.type);
        const tradeDate = requireIsoTimestamp(BROKER_ID, row.timestamp, 'transaction.timestamp');
        output.push({
          id: `public-${id}`,
          accountId,
          brokerId: BROKER_ID,
          type: mapTransactionType(rawType, side),
          status: 'settled',
          symbol: optionalString(row.symbol),
          name: optionalString(row.description),
          currency: credentials.currency,
          quantity: optionalDecimalValue(row.quantity) === null ? null : absDecimal(optionalDecimalValue(row.quantity) ?? '0'),
          price: null,
          costBasis: null,
          amount: optionalDecimalValue(row.netAmount),
          fee: optionalDecimalValue(row.fees),
          tradeDate,
          settlementDate: null,
          description: optionalString(row.description) ?? rawType ?? 'Public transaction',
          fieldNotes: notes({
            type: 'Public transaction type and side are mapped to buy, sell, deposit, withdrawal, dividend, interest, fee, transfer, split or other.',
            price: 'Public history does not return a per-unit price on transactions.',
            costBasis: 'Public history does not report cost basis.',
            amount: 'Reported netAmount (signed cash amount).',
            fee: 'Reported fees when present.',
            settlementDate: 'Public history does not report a settlement date.',
          }),
        });
      }
      nextToken = optionalString(response.nextToken) ?? undefined;
      if (nextToken === undefined || rows.length === 0) break;
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Public personal secrets are revoked by the user in Account Settings > Security > API.
  }
}
