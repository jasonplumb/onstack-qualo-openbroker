import { absDecimal } from '../../core/decimal.js';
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
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'DHAN';
const BASE_URL = 'https://api.dhan.co/v2';

type DhanCredentials = { accessToken: string };

function normalizeCredentials(input: Credentials): DhanCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (accessToken.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Dhan credentials require accessToken.', { brokerId: BROKER_ID });
  }
  return { accessToken };
}

async function dhanGet<T>(
  http: ConnectorContext['http'],
  credentials: DhanCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T> {
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: { 'access-token': credentials.accessToken, accept: 'application/json' },
      query,
    },
    BROKER_ID,
    [credentials.accessToken],
  );
}

function mapLedgerType(narration: string, debit: string | null): TransactionType {
  const text = narration.toUpperCase();
  if (text.includes('BROKERAGE') || text.includes('CHARGES') || text.includes('STT') || text.includes('GST')) {
    return 'fee';
  }
  if (debit !== null && Number(debit) > 0) return 'withdrawal';
  return 'deposit';
}

/** DhanHQ v2 connector, read only. Uses the self-serve access token from web.dhan.co. */
export class DhanConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Dhan',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://dhanhq.co/docs/v2/',
    icon: 'assets/icons/DHAN.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Dhan uses a self-serve access token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await dhanGet(request.http, credentials, '/fundlimit');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await dhanGet<Record<string, unknown>>(context.http, credentials, '/fundlimit');
    const clientId = optionalString(response.dhanClientId) ?? 'dhan-main';
    return [
      {
        id: clientId,
        brokerId: BROKER_ID,
        name: `Dhan ${clientId}`,
        type: 'margin',
        currency: 'INR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await dhanGet<Record<string, unknown>>(context.http, credentials, '/fundlimit');
    const available = optionalDecimalValue(response.availabelBalance) ?? optionalDecimalValue(response.availableBalance) ?? '0';
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash: available,
        buyingPower: available,
        marketValue: optionalDecimalValue(response.collateralAmount),
        totalValue: optionalDecimalValue(response.sodLimit) ?? available,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          currency: 'Dhan trading accounts are denominated in INR.',
          cash: 'Reported availabelBalance (available amount to trade).',
          buyingPower: 'Reported availabelBalance.',
          marketValue: 'Reported collateralAmount (margin value of pledged holdings).',
          totalValue: 'Reported sodLimit (start of day balance).',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    const holdingsResponse = await dhanGet<unknown>(context.http, credentials, '/holdings');
    const positionsResponse = await dhanGet<unknown>(context.http, credentials, '/positions');
    const positions: Position[] = [];
    for (const row of asArray(holdingsResponse) as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, row.tradingSymbol, 'holding.tradingSymbol');
      const quantity = optionalDecimalValue(row.totalQty) ?? '0';
      if (Number(quantity) === 0) continue;
      positions.push({
        id: `${accountId}:holding:${optionalString(row.exchange) ?? 'NSE'}:${optionalString(row.securityId) ?? symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'equity',
        currency: 'INR',
        quantity: absDecimal(quantity),
        side: quantity.startsWith('-') ? 'short' : 'long',
        price: null,
        averagePrice: optionalDecimalValue(row.avgCostPrice),
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Dhan holdings are denominated in INR.',
          price: 'Dhan holdings do not return a market price.',
          costBasis: 'Dhan holdings do not return total cost basis.',
          marketValue: 'Dhan holdings do not return market value.',
          unrealizedPnl: 'Dhan holdings do not return unrealised profit and loss.',
        }),
      });
    }
    for (const row of asArray(positionsResponse) as Array<Record<string, unknown>>) {
      const netQty = optionalDecimalValue(row.netQty) ?? '0';
      if (Number(netQty) === 0) continue;
      const symbol = requireString(BROKER_ID, row.tradingSymbol, 'position.tradingSymbol');
      const exchange = optionalString(row.exchangeSegment) ?? 'NSE';
      positions.push({
        id: `${accountId}:position:${exchange}:${optionalString(row.securityId) ?? symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: exchange.includes('COMM') ? 'commodity' : exchange.includes('CURRENCY') ? 'forex' : 'equity',
        currency: exchange.includes('CURRENCY') || exchange.includes('COMM') ? optionalString(row.exchangeSegment) ?? 'INR' : 'INR',
        quantity: absDecimal(netQty),
        side: netQty.startsWith('-') ? 'short' : 'long',
        price: null,
        averagePrice: optionalDecimalValue(row.netAvg) ?? optionalDecimalValue(row.costPrice) ?? optionalDecimalValue(row.buyAvg),
        costBasis: null,
        marketValue: null,
        unrealizedPnl: optionalDecimalValue(row.unrealizedProfit),
        asOf: now,
        fieldNotes: notes({
          price: 'Dhan positions do not return a market price.',
          averagePrice: 'Derived from netAvg, costPrice or buyAvg when present.',
          costBasis: 'Dhan positions do not return total cost basis.',
          marketValue: 'Dhan positions do not return market value.',
          unrealizedPnl: row.unrealizedProfit === undefined ? 'Dhan did not return unrealizedProfit.' : 'Reported unrealizedProfit.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const now = context.clock().getTime();
    const fromDate = new Date(range.fromMs ?? now - 30 * 86_400_000).toISOString().slice(0, 10);
    const toDate = new Date(range.toMs ?? now).toISOString().slice(0, 10);
    const response = await dhanGet<unknown>(context.http, credentials, '/ledger', { 'from-date': fromDate, 'to-date': toDate });
    const output: Transaction[] = [];
    for (const row of asArray(response) as Array<Record<string, unknown>>) {
      const credit = optionalDecimalValue(row.credit);
      const debit = optionalDecimalValue(row.debit);
      const narration = optionalString(row.narration) ?? optionalString(row.voucherdesc) ?? 'Dhan ledger entry';
      const voucherNumber = optionalString(row.vouchernumber) ?? `${output.length}`;
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.voucherdate, 'ledger.voucherdate');
      const amount = credit !== null && Number(credit) > 0 ? credit : debit === null ? null : `-${debit}`;
      output.push({
        id: `dhan-${voucherNumber}-${tradeDate}`,
        accountId,
        brokerId: BROKER_ID,
        type: mapLedgerType(narration, debit),
        status: 'settled',
        symbol: null,
        name: narration,
        currency: 'INR',
        quantity: null,
        price: null,
        costBasis: null,
        amount,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: narration,
        fieldNotes: notes({
          type: 'Dhan ledger narration is mapped to fee for charge entries, withdrawal for debit rows and deposit for credit rows.',
          symbol: 'Dhan ledger rows are cash entries and have no security symbol.',
          quantity: 'Dhan ledger rows report a cash amount, not a unit quantity.',
          price: 'Dhan ledger rows do not report a price per unit.',
          costBasis: 'Dhan ledger rows do not report cost basis.',
          amount: 'Reported credit as a positive amount, or debit as a negative amount.',
          fee: 'Dhan ledger rows do not report a separate fee field.',
          settlementDate: 'Dhan ledger rows do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Dhan access tokens expire after 24 hours or are regenerated in web.dhan.co.
  }
}
