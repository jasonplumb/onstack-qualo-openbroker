import { createHmac } from 'node:crypto';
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
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'STOXKART';
const BASE_URL = 'https://openapi.stoxkart.com';

type StoxkartCredentials = { apiKey: string; apiSecret: string; accessToken: string; reqToken: string };

function normalizeCredentials(input: Credentials): StoxkartCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  const reqToken = typeof input.reqToken === 'string' ? input.reqToken.trim() : '';
  if (apiKey.length === 0 || (accessToken.length === 0 && (apiSecret.length === 0 || reqToken.length === 0))) {
    throw new OpenBrokerError('INVALID_INPUT', 'Stoxkart credentials require apiKey and accessToken, or apiKey, apiSecret and reqToken.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, accessToken, reqToken };
}

function stoxkartSignature(apiKey: string, reqToken: string, apiSecret: string): string {
  return createHmac('sha256', `${apiKey}${reqToken}`).update(apiSecret).digest('hex');
}

async function exchangeToken(http: ConnectorContext['http'], credentials: StoxkartCredentials): Promise<string> {
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${BASE_URL}/auth/token`,
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: {
        api_key: credentials.apiKey,
        signature: stoxkartSignature(credentials.apiKey, credentials.reqToken, credentials.apiSecret),
        req_token: credentials.reqToken,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.reqToken],
  );
  const data = (typeof response.data === 'object' && response.data !== null ? response.data : {}) as Record<string, unknown>;
  const token =
    optionalString(response.access_token) ??
    optionalString(response.accessToken) ??
    optionalString(response.token) ??
    optionalString(data.access_token) ??
    optionalString(data.accessToken) ??
    optionalString(data.token);
  if (token === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Stoxkart did not return an access token.', { brokerId: BROKER_ID });
  }
  return token;
}

async function resolveToken(http: ConnectorContext['http'], credentials: StoxkartCredentials): Promise<string> {
  return credentials.accessToken.length > 0 ? credentials.accessToken : exchangeToken(http, credentials);
}

function unwrap(response: unknown): unknown {
  if (typeof response !== 'object' || response === null) return response;
  const record = response as Record<string, unknown>;
  const status = record.status;
  const ok = status === undefined || status === true || status === 'Ok' || status === 'ok' || status === 'success' || status === 200;
  if (!ok) {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(record.message) ?? 'Stoxkart rejected the request.', { brokerId: BROKER_ID });
  }
  return record.data ?? response;
}

async function stoxkartGet<T>(
  http: ConnectorContext['http'],
  credentials: StoxkartCredentials,
  path: string,
): Promise<T> {
  const token = await resolveToken(http, credentials);
  const response = await requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: {
        accept: 'application/json',
        'X-Access-Token': token,
        'X-Platform': 'api',
        'X-Api-Key': credentials.apiKey,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, token, credentials.reqToken],
  );
  return unwrap(response) as T;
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

/** Stoxkart Superr API connector, read only. Uses a self-serve API key and access token. */
export class StoxkartConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Stoxkart',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://developers.stoxkart.com/api-documentation',
    icon: 'assets/icons/STOXKART.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Stoxkart uses an API key with a browser login token.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const token = await resolveToken(request.http, credentials);
    await stoxkartGet(request.http, { ...credentials, accessToken: token }, '/funds');
    const output: Credentials = { ...request.auth.credentials, accessToken: token };
    return { status: 'connected', credentials: output, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'stoxkart-main', brokerId: BROKER_ID, name: 'Stoxkart account', type: 'margin', currency: 'INR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = asRecord(await stoxkartGet<unknown>(context.http, credentials, '/funds'));
    const cash = optionalDecimalValue(data.cash) ?? '0';
    const available = optionalDecimalValue(data.available_limit) ?? cash;
    const total = optionalDecimalValue(data.net) ?? cash;
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash,
        buyingPower: available,
        marketValue: null,
        totalValue: total,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          currency: 'Stoxkart funds are denominated in INR.',
          cash: 'Reported cash value from the funds endpoint.',
          buyingPower: 'Reported available_limit, or cash when absent.',
          marketValue: 'Stoxkart funds endpoint does not return a separate market value.',
          totalValue: 'Reported net value, or cash when absent.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    const holdings = asArray(await stoxkartGet<unknown>(context.http, credentials, '/portfolio/holdings'));
    const positions = asArray(await stoxkartGet<unknown>(context.http, credentials, '/portfolio/positions'));
    const output: Position[] = [];
    for (const raw of holdings) {
      if (typeof raw !== 'object' || raw === null) continue;
      const row = raw as Record<string, unknown>;
      const quantity = optionalDecimalValue(row.quantity) ?? optionalDecimalValue(row.remaining_quantity) ?? '0';
      if (Number(quantity) === 0) continue;
      const symbol = optionalString(row.symbol) ?? requireString(BROKER_ID, row.token, 'holding.token');
      const price = optionalDecimalValue(row.last_trade_price);
      const averagePrice = optionalDecimalValue(row.average_price);
      const marketValue = optionalDecimalValue(row.market_value) ?? (price === null ? null : multiplyDecimals(quantity, price));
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
        side: 'long',
        price,
        averagePrice,
        costBasis,
        marketValue,
        unrealizedPnl: costBasis !== null && marketValue !== null ? subtractDecimals(marketValue, costBasis) : null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Stoxkart holdings are denominated in INR.',
          marketValue: optionalDecimalValue(row.market_value) === null ? 'Derived as quantity × reported last_trade_price.' : 'Reported market_value.',
          costBasis: 'Derived as quantity × reported average_price.',
          unrealizedPnl: 'Derived as marketValue − costBasis.',
        }),
      });
    }
    for (const raw of positions) {
      if (typeof raw !== 'object' || raw === null) continue;
      const row = raw as Record<string, unknown>;
      const netQuantity = optionalDecimalValue(row.net_quantity) ?? '0';
      if (Number(netQuantity) === 0) continue;
      const symbol = optionalString(row.symbol) ?? optionalString(row.trading_symbol) ?? requireString(BROKER_ID, row.token, 'position.token');
      const price = optionalDecimalValue(row.last_trade_price);
      const averagePrice = optionalDecimalValue(row.net_average_price) ?? optionalDecimalValue(row.avg_price);
      const quantity = absDecimal(netQuantity);
      output.push({
        id: `${accountId}:position:${optionalString(row.exchange) ?? 'NSE'}:${symbol}:${optionalString(row.product_type) ?? 'MIS'}`,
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
        marketValue: optionalDecimalValue(row.net_value) ?? (price === null ? null : multiplyDecimals(quantity, price)),
        unrealizedPnl: optionalDecimalValue(row.mark_to_market),
        asOf: now,
        fieldNotes: notes({
          currency: 'Stoxkart positions are denominated in INR.',
          averagePrice: 'Reported net_average_price, or avg_price when absent.',
          marketValue: optionalDecimalValue(row.net_value) === null ? 'Derived as quantity × reported last_trade_price.' : 'Reported net_value.',
          unrealizedPnl: 'Reported mark_to_market.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const rows = asArray(await stoxkartGet<unknown>(context.http, credentials, '/reports/trade-book'));
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (typeof raw !== 'object' || raw === null) continue;
      const row = raw as Record<string, unknown>;
      const symbol = optionalString(row.symbol) ?? requireString(BROKER_ID, row.token, 'trade.symbol');
      const quantity = optionalDecimalValue(row.quantity);
      if (quantity === null || Number(quantity) === 0) continue;
      const price = optionalDecimalValue(row.price);
      const type = mapSide(row.action);
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.order_date_time ?? context.clock().toISOString(), 'trade.order_date_time');
      const gross = price === null ? null : multiplyDecimals(absDecimal(quantity), price);
      output.push({
        id: `stoxkart-${optionalString(row.trade_id === undefined ? undefined : String(row.trade_id)) ?? optionalString(row.order_id === undefined ? undefined : String(row.order_id)) ?? `${tradeDate}-${output.length}`}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: symbol,
        currency: 'INR',
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: gross === null ? null : type === 'sell' ? absDecimal(gross) : subtractDecimals('0', absDecimal(gross)),
        fee: null,
        tradeDate,
        settlementDate: null,
        description: `Stoxkart ${type} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from the trade book action; other when the side is not stated.',
          currency: 'Stoxkart trades are denominated in INR.',
          costBasis: 'Stoxkart trade book does not report cost basis.',
          amount: 'Derived as quantity × price, signed by side.',
          fee: 'Stoxkart trade book does not report a fee.',
          settlementDate: 'Stoxkart trade book does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Stoxkart API keys are managed in the Superr developer portal.
  }
}
