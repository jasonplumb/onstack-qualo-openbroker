import { createHmac } from 'node:crypto';
import { absDecimal, multiplyDecimals } from '../../core/decimal.js';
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
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'OKJ';
const BASE_URL = 'https://api.okj.com';

type OkjCredentials = { apiKey: string; apiSecret: string; passphrase: string };

function normalizeCredentials(input: Credentials): OkjCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const passphrase = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || passphrase.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'OKJ credentials require apiKey, apiSecret and passphrase.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, passphrase };
}

function sign(credentials: OkjCredentials, timestamp: string, path: string): string {
  return createHmac('sha256', credentials.apiSecret).update(`${timestamp}GET${path}`).digest('base64');
}

async function okjGet<T>(
  http: ConnectorContext['http'],
  credentials: OkjCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T[]> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    params.append(key, String(value));
  }
  const queryString = params.toString();
  const requestPath = `${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const timestamp = now.toISOString();
  const response = await requestJson<{ code?: string; msg?: string; data?: T[] }>(
    http,
    {
      url: `${BASE_URL}${requestPath}`,
      headers: {
        'OK-ACCESS-KEY': credentials.apiKey,
        'OK-ACCESS-SIGN': sign(credentials, timestamp, requestPath),
        'OK-ACCESS-TIMESTAMP': timestamp,
        'OK-ACCESS-PASSPHRASE': credentials.passphrase,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.passphrase],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'OKJ returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.code !== undefined && response.code !== '0') {
    const message = optionalString(response.msg) ?? 'OKJ rejected the request.';
    if (['50101', '50103', '50104', '50105', '50109', '50112', '50113'].includes(response.code)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { okjCode: response.code } });
    }
    if (response.code === '50111') {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { okjCode: response.code } });
    }
    if (response.code === '50011') {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { okjCode: response.code } });
  }
  return asArray(response.data) as T[];
}

interface OkjBalanceDetail {
  ccy?: string;
  eq?: string;
  availEq?: string;
  cashBal?: string;
  eqUsd?: string;
}

interface OkjBill {
  billId?: string;
  instType?: string;
  instId?: string;
  type?: string;
  subType?: string;
  ts?: string;
  balChg?: string;
  bal?: string;
  sz?: string;
  px?: string;
  ccy?: string;
  fee?: string;
}

function mapBillType(type: string | null, subType: string | null): TransactionType {
  if (type === '2') return subType === '2' ? 'sell' : subType === '1' ? 'buy' : 'other';
  if (type === '1') return 'transfer';
  return 'other';
}

/** OKJ (formerly OKCoinJapan) v5 REST API connector, read only. Self-serve API key with Read permission. */
export class OkjConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'OKJ',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://dev.okj.com/apidoc/v5',
    icon: 'assets/icons/OKJ.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'OKJ uses an API key, secret and passphrase.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await okjGet(request.http, credentials, '/api/v5/account/balance', undefined, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'okj-main', brokerId: BROKER_ID, name: 'OKJ account', type: 'crypto', currency: 'JPY', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await okjGet<{ details?: OkjBalanceDetail[]; totalEq?: string }>(
      context.http,
      credentials,
      '/api/v5/account/balance',
      undefined,
      context.clock(),
    );
    const first = rows[0] ?? {};
    const now = context.clock().toISOString();
    const details = asArray(first.details) as OkjBalanceDetail[];
    return details
      .filter((detail) => Number(optionalDecimalValue(detail.eq) ?? '0') !== 0)
      .map((detail) => ({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, detail.ccy, 'balance.ccy').toUpperCase(),
        cash: optionalDecimalValue(detail.cashBal) ?? optionalDecimalValue(detail.eq) ?? '0',
        buyingPower: optionalDecimalValue(detail.availEq),
        marketValue: null,
        totalValue: optionalDecimalValue(detail.eq),
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported cashBal, or eq when cashBal is absent.',
          buyingPower: 'Reported availEq when present.',
          marketValue: 'OKJ returns per-currency USD equity (eqUsd) but not a per-currency market value in this mapping.',
          totalValue: 'Reported eq for the currency.',
        }),
      }));
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await okjGet<{
      instId?: string;
      posSide?: string;
      pos?: string;
      avgPx?: string;
      markPx?: string;
      upl?: string;
      notionalUsd?: string;
    }>(context.http, credentials, '/api/v5/account/positions', undefined, context.clock());
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of rows) {
      const rawPos = optionalDecimalValue(row.pos) ?? '0';
      if (Number(rawPos) === 0) continue;
      const symbol = requireString(BROKER_ID, row.instId, 'position.instId');
      const quantity = absDecimal(rawPos);
      const averagePrice = optionalDecimalValue(row.avgPx);
      const markPrice = optionalDecimalValue(row.markPx);
      const side: 'long' | 'short' =
        optionalString(row.posSide)?.toLowerCase() === 'short' || Number(rawPos) < 0 ? 'short' : 'long';
      positions.push({
        id: `${accountId}:${symbol}:${optionalString(row.posSide) ?? 'net'}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: symbol.split('-')[1]?.toUpperCase() ?? 'JPY',
        quantity,
        side,
        price: markPrice,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: optionalDecimalValue(row.notionalUsd) ?? (markPrice === null ? null : multiplyDecimals(markPrice, quantity)),
        unrealizedPnl: optionalDecimalValue(row.upl),
        asOf: now,
        fieldNotes: notes({
          quantity: 'Absolute position size in units; side shows long or short.',
          costBasis: averagePrice === null ? 'OKJ did not return avgPx.' : 'Derived as avgPx × pos.',
          marketValue: 'Reported notionalUsd, or markPx × pos when absent.',
          unrealizedPnl: 'Reported upl.',
          currency: 'Quote currency parsed from instId, or JPY when absent.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const rows = await okjGet<OkjBill>(
      context.http,
      credentials,
      '/api/v5/account/bills-archive',
      { instType: 'SPOT', limit: 100 },
      context.clock(),
    );
    const output: Transaction[] = [];
    for (const row of rows) {
      const billId = optionalString(row.billId);
      const createdAt = isoFromUnix(row.ts, 'ms');
      if (billId === null || createdAt === null) continue;
      const rawType = optionalString(row.type);
      const subType = optionalString(row.subType);
      const type = mapBillType(rawType, subType);
      const symbol = optionalString(row.instId);
      const isTrade = type === 'buy' || type === 'sell';
      output.push({
        id: `okj-${billId}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(row.ccy)?.toUpperCase() ?? (symbol === null ? 'JPY' : (symbol.split('-')[1]?.toUpperCase() ?? 'JPY')),
        quantity: isTrade ? optionalDecimalValue(row.sz) : null,
        price: isTrade ? optionalDecimalValue(row.px) : null,
        costBasis: null,
        amount: optionalDecimalValue(row.balChg),
        fee: optionalDecimalValue(row.fee),
        tradeDate: createdAt,
        settlementDate: null,
        description: `OKJ bill type ${rawType ?? 'unknown'}/${subType ?? 'unknown'}`,
        fieldNotes: notes({
          type: 'Bill type 2 is trade and maps by subType (1 buy, 2 sell); type 1 maps to transfer; other bill types map to other.',
          quantity: isTrade ? 'Reported sz for trade bills.' : 'Non-trade bills do not report a quantity.',
          price: isTrade ? 'Reported px for trade bills.' : 'Non-trade bills do not report a price.',
          amount: 'Reported balChg, the signed change in the account currency balance.',
          costBasis: 'OKJ bills do not report cost basis.',
          settlementDate: 'OKJ bills do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // OKJ API keys are deleted by the user on the OKJ My API page.
  }
}
