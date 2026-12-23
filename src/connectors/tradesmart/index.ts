import { createHash } from 'node:crypto';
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

const BROKER_ID = 'TRADESMART';
const BASE_URL = 'https://v2api.tradesmartonline.in/NorenWClientAPIv2';

type TradesmartCredentials = { apiKey: string; apiSecret: string; userId: string; accessToken: string; code: string };

function normalizeCredentials(input: Credentials): TradesmartCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  const code = typeof input.code === 'string' ? input.code.trim() : '';
  if (apiKey.length === 0 || (accessToken.length === 0 && (apiSecret.length === 0 || code.length === 0 || userId.length === 0))) {
    throw new OpenBrokerError('INVALID_INPUT', 'TradeSmart credentials require apiKey, userId and accessToken, or apiKey, apiSecret, userId and code.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret, userId, accessToken, code };
}

async function exchangeToken(http: ConnectorContext['http'], credentials: TradesmartCredentials): Promise<string> {
  const checksum = createHash('sha256').update(`${credentials.apiKey}${credentials.apiSecret}${credentials.code}`).digest('hex');
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${BASE_URL}/GenAcsTok`,
      method: 'POST',
      headers: { 'content-type': 'text/plain', accept: 'application/json' },
      body: `jData=${JSON.stringify({ code: credentials.code, checksum })}`,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.code, checksum],
  );
  const token = optionalString(response.access_token) ?? optionalString(response.accessToken) ?? optionalString(response.susertoken);
  if (token === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'TradeSmart did not return an access token.', { brokerId: BROKER_ID });
  }
  return token;
}

async function tradesmartPost<T>(
  http: ConnectorContext['http'],
  credentials: TradesmartCredentials,
  path: string,
  payload: Record<string, unknown>,
): Promise<T> {
  const token = credentials.accessToken.length > 0 ? credentials.accessToken : await exchangeToken(http, credentials);
  const response = await requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'text/plain',
        accept: 'application/json',
      },
      body: `jData=${JSON.stringify(payload)}`,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.code, token],
  );
  if (typeof response === 'object' && response !== null) {
    const record = response as Record<string, unknown>;
    if (typeof record.stat === 'string' && record.stat.toLowerCase() !== 'ok' && record.stat.toLowerCase() !== 'success') {
      throw new OpenBrokerError('BROKER_ERROR', optionalString(record.emsg) ?? 'TradeSmart rejected the request.', { brokerId: BROKER_ID });
    }
  }
  return response;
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

/** TradeSmart v2 API connector, read only. Uses a self-serve app key and OAuth token. */
export class TradesmartConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'TradeSmart',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://apidocs.tradesmartonline.in/v2',
    icon: 'assets/icons/TRADESMART.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'TradeSmart uses an app key with an OAuth code exchange supplied as credentials.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const token = credentials.accessToken.length > 0 ? credentials.accessToken : await exchangeToken(request.http, credentials);
    await tradesmartPost(request.http, { ...credentials, accessToken: token }, '/UserDetails', { uid: credentials.userId });
    const output: Credentials = { ...request.auth.credentials, accessToken: token };
    return { status: 'connected', credentials: output, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'tradesmart-main', brokerId: BROKER_ID, name: 'TradeSmart account', type: 'margin', currency: 'INR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const data = await tradesmartPost<Record<string, unknown>>(context.http, credentials, '/Limits', {
      uid: credentials.userId,
      actid: credentials.userId,
    });
    const cash = optionalDecimalValue(data.cash) ?? '0';
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash,
        buyingPower: optionalDecimalValue(data.daycash) ?? cash,
        marketValue: null,
        totalValue: cash,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          currency: 'TradeSmart limits are denominated in INR.',
          cash: 'Reported cash value from the Limits endpoint.',
          buyingPower: 'Reported daycash, or cash when absent.',
          marketValue: 'TradeSmart Limits does not return a separate market value.',
          totalValue: 'Reported cash value.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    const holdings = await tradesmartPost<Record<string, unknown>>(context.http, credentials, '/Holdings', {
      uid: credentials.userId,
      actid: credentials.userId,
      prd: 'C',
    });
    const positionBook = await tradesmartPost<Record<string, unknown>>(context.http, credentials, '/PositionBook', {
      uid: credentials.userId,
      actid: credentials.userId,
    });
    const output: Position[] = [];
    const holdingRows = asArray(holdings.exch_tsym);
    if (holdingRows.length === 0 && optionalString(holdings.tsym) !== null) holdingRows.push(holdings);
    for (const raw of holdingRows) {
      if (typeof raw !== 'object' || raw === null) continue;
      const row = raw as Record<string, unknown>;
      const nested = asRecord(row.exch_tsym);
      const meta = Object.keys(nested).length > 0 ? nested : row;
      const symbolRaw = optionalString(meta.tsym) ?? optionalString(row.tsym) ?? optionalString(row.symbol);
      if (symbolRaw === null) continue;
      const quantity = optionalDecimalValue(row.holdqty) ?? optionalDecimalValue(row.quantity) ?? optionalDecimalValue(holdings.holdqty) ?? '0';
      if (Number(quantity) === 0) continue;
      const price = optionalDecimalValue(meta.lp) ?? optionalDecimalValue(holdings.lp);
      const averagePrice = optionalDecimalValue(meta.pp) ?? optionalDecimalValue(row.upldprc) ?? optionalDecimalValue(holdings.upldprc);
      const marketValue = price === null ? null : multiplyDecimals(absDecimal(quantity), price);
      const costBasis = averagePrice === null ? null : multiplyDecimals(absDecimal(quantity), averagePrice);
      output.push({
        id: `${accountId}:holding:${optionalString(meta.exch) ?? optionalString(holdings.exch) ?? 'NSE'}:${symbolRaw}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: symbolRaw,
        name: optionalString(meta.cname) ?? optionalString(meta.dname) ?? symbolRaw,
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
          currency: 'TradeSmart holdings are denominated in INR.',
          averagePrice: 'Reported exch_tsym.pp, or upldprc when absent.',
          marketValue: 'Derived as quantity × reported exch_tsym.lp.',
          costBasis: 'Derived as quantity × averagePrice.',
          unrealizedPnl: 'Derived as marketValue − costBasis.',
        }),
      });
    }
    const positionRows = Array.isArray(positionBook) ? positionBook : asArray(positionBook);
    for (const raw of positionRows) {
      if (typeof raw !== 'object' || raw === null) continue;
      const row = raw as Record<string, unknown>;
      const netQuantity = optionalDecimalValue(row.netqty) ?? '0';
      if (Number(netQuantity) === 0) continue;
      const symbol = requireString(BROKER_ID, row.tsym, 'position.tsym');
      const quantity = absDecimal(netQuantity);
      const averagePrice = optionalDecimalValue(row.netavgprc);
      const price = optionalDecimalValue(row.lp);
      output.push({
        id: `${accountId}:position:${optionalString(row.exch) ?? 'NSE'}:${symbol}:${optionalString(row.prd) ?? 'MIS'}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.cname) ?? symbol,
        assetClass: 'equity',
        currency: 'INR',
        quantity,
        side: netQuantity.startsWith('-') ? 'short' : 'long',
        price,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(quantity, averagePrice),
        marketValue: price === null ? null : multiplyDecimals(quantity, price),
        unrealizedPnl: optionalDecimalValue(row.unrealisedpnl) ?? optionalDecimalValue(row.mtom),
        asOf: now,
        fieldNotes: notes({
          currency: 'TradeSmart positions are denominated in INR.',
          price: price === null ? 'TradeSmart PositionBook did not return lp.' : 'Reported lp when present.',
          costBasis: 'Derived as quantity × reported netavgprc.',
          marketValue: price === null ? 'TradeSmart PositionBook did not return lp.' : 'Derived as quantity × lp.',
          unrealizedPnl: 'Reported unrealisedpnl or mtom when present.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await tradesmartPost<unknown>(context.http, credentials, '/TradeBook', {
      uid: credentials.userId,
      actid: credentials.userId,
    });
    const responseRecord = asRecord(response);
    const rows = Array.isArray(response)
      ? response
      : optionalString(responseRecord.tsym) !== null
        ? [responseRecord]
        : asArray(responseRecord.exch_tsym ?? responseRecord.data);
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (typeof raw !== 'object' || raw === null) continue;
      const row = raw as Record<string, unknown>;
      const symbol = optionalString(row.tsym) ?? optionalString(row.symbol);
      if (symbol === null) continue;
      const quantity = optionalDecimalValue(row.qty) ?? optionalDecimalValue(row.quantity) ?? optionalDecimalValue(row.filledqty);
      const price = optionalDecimalValue(row.prc) ?? optionalDecimalValue(row.price) ?? optionalDecimalValue(row.avgprc);
      if (quantity === null || Number(quantity) === 0) continue;
      const rawSide = optionalString(row.trantype) ?? optionalString(row.side) ?? optionalString(row.action);
      const type = mapSide(rawSide);
      const rawTime = row.norentm ?? row.ordenttm ?? row.trade_time ?? row.time;
      const tradeDate = requireIsoTimestamp(BROKER_ID, rawTime ?? context.clock().toISOString(), 'trade.norentm');
      const gross = price === null ? null : multiplyDecimals(absDecimal(quantity), price);
      output.push({
        id: `tradesmart-${optionalString(row.norenordno === undefined ? undefined : String(row.norenordno)) ?? optionalString(row.tradeid === undefined ? undefined : String(row.tradeid)) ?? `${tradeDate}-${output.length}`}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: optionalString(row.cname) ?? symbol,
        currency: 'INR',
        quantity: absDecimal(quantity),
        price,
        costBasis: null,
        amount: gross === null ? null : type === 'sell' ? absDecimal(gross) : subtractDecimals('0', absDecimal(gross)),
        fee: optionalDecimalValue(row.fee) ?? optionalDecimalValue(row.charges),
        tradeDate,
        settlementDate: null,
        description: `TradeSmart ${type} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from trantype or side; other when the side is not stated.',
          currency: 'TradeSmart trades are denominated in INR.',
          costBasis: 'TradeSmart TradeBook does not report cost basis.',
          amount: 'Derived as quantity × price, signed by side.',
          settlementDate: 'TradeSmart TradeBook does not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // TradeSmart app keys are managed in the account API section.
  }
}
