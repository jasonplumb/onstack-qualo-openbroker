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
} from '../../core/types.js';
import {
  asArray,
  inRange,
  isoFromUnix,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'OKX';
const BASE_URL = 'https://www.okx.com';

type OkxCredentials = { apiKey: string; apiSecret: string; passphrase: string };

function normalizeCredentials(input: Credentials): OkxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const passphrase = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || passphrase.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'OKX credentials require apiKey, apiSecret and passphrase.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, passphrase };
}

function sign(credentials: OkxCredentials, timestamp: string, method: string, path: string, body: string): string {
  return createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}${method}${path}${body}`)
    .digest('base64');
}

async function okxGet<T>(
  http: ConnectorContext['http'],
  credentials: OkxCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
): Promise<T[]> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) search.append(key, String(value));
  }
  const suffix = search.toString();
  const requestPath = `${path}${suffix.length > 0 ? `?${suffix}` : ''}`;
  const timestamp = new Date().toISOString();
  const response = await requestJson<{ code?: string; msg?: string; data?: T[] }>(
    http,
    {
      url: `${BASE_URL}${requestPath}`,
      headers: {
        'ok-access-key': credentials.apiKey,
        'ok-access-sign': sign(credentials, timestamp, 'GET', requestPath, ''),
        'ok-access-timestamp': timestamp,
        'ok-access-passphrase': credentials.passphrase,
        accept: 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.passphrase],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'OKX returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.code !== undefined && response.code !== '0') {
    const message = optionalString(response.msg) ?? 'OKX rejected the request.';
    if (['50101', '50103', '50104', '50105', '50109', '50112', '50113'].includes(response.code)) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { okxCode: response.code } });
    }
    if (response.code === '50111') {
      throw new OpenBrokerError('PERMISSION_DENIED', message, { brokerId: BROKER_ID, details: { okxCode: response.code } });
    }
    if (response.code === '50011') {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { okxCode: response.code } });
  }
  return asArray(response.data) as T[];
}

interface OkxBalanceDetail {
  ccy?: string;
  eq?: string;
  availEq?: string;
  cashBal?: string;
  eqUsd?: string;
}

/** OKX v5 connector, read only. Uses a user API key with read permission and passphrase. */
export class OkxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'OKX',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.okx.com/docs-v5/en/',
    icon: 'assets/icons/OKX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'OKX uses API key, secret and passphrase.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await okxGet(request.http, credentials, '/api/v5/account/balance');
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'okx-main', brokerId: BROKER_ID, name: 'OKX account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await okxGet<{ details?: OkxBalanceDetail[]; totalEq?: string }>(
      context.http,
      credentials,
      '/api/v5/account/balance',
    );
    const first = rows[0] ?? {};
    const now = context.clock().toISOString();
    const details = asArray(first.details) as OkxBalanceDetail[];
    return details
      .filter((detail) => Number(optionalDecimalValue(detail.eq) ?? '0') !== 0)
      .map((detail) => ({
        accountId,
        brokerId: BROKER_ID,
        currency: requireString(BROKER_ID, detail.ccy, 'balance.ccy'),
        cash: optionalDecimalValue(detail.cashBal) ?? optionalDecimalValue(detail.eq) ?? '0',
        buyingPower: optionalDecimalValue(detail.availEq),
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported cashBal, or eq when cashBal is absent.',
          buyingPower: 'Reported availEq when present.',
          marketValue: 'OKX returns per-currency USD equity (eqUsd) but not a per-currency market value in this mapping.',
          totalValue: 'OKX totalEq is reported on the account level, not per currency.',
        }),
      }));
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await okxGet<{
      instId?: string;
      posSide?: string;
      pos?: string;
      avgPx?: string;
      markPx?: string;
      upl?: string;
      notionalUsd?: string;
      marginMode?: string;
      ccy?: string;
    }>(context.http, credentials, '/api/v5/account/positions');
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of rows) {
      const rawPos = optionalDecimalValue(row.pos) ?? '0';
      if (Number(rawPos) === 0) continue;
      const symbol = requireString(BROKER_ID, row.instId, 'position.instId');
      const quantity = absDecimal(rawPos);
      const averagePrice = optionalDecimalValue(row.avgPx);
      const side: 'long' | 'short' =
        optionalString(row.posSide)?.toLowerCase() === 'short' || Number(rawPos) < 0 ? 'short' : 'long';
      positions.push({
        id: `${accountId}:${symbol}:${optionalString(row.posSide) ?? 'net'}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: 'USD',
        quantity,
        side,
        price: optionalDecimalValue(row.markPx),
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: optionalDecimalValue(row.notionalUsd),
        unrealizedPnl: optionalDecimalValue(row.upl),
        asOf: now,
        fieldNotes: notes({
          currency: 'OKX positions report notionalUsd and upl without a quote currency; USD is used.',
          costBasis: averagePrice === null ? 'OKX did not return avgPx.' : 'Derived as avgPx × quantity (contracts).',
          marketValue: 'Reported notionalUsd.',
          unrealizedPnl: 'Reported upl.',
        }),
      });
    }
    return positions;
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
    const output: Transaction[] = [];
    let after: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const rows = await okxGet<{
        tradeId?: string;
        instId?: string;
        side?: string;
        fillPx?: string;
        fillSz?: string;
        ts?: string | number;
        fee?: string;
        feeCcy?: string;
      }>(context.http, credentials, '/api/v5/trade/fills', { instType: 'ANY', limit: 100, after });
      for (const row of rows) {
        const tradeId = requireString(BROKER_ID, row.tradeId, 'fill.tradeId');
        const instId = requireString(BROKER_ID, row.instId, 'fill.instId');
        const isSell = optionalString(row.side)?.toLowerCase() === 'sell';
        const quantity = absDecimal(optionalDecimalValue(row.fillSz) ?? '0');
        const price = optionalDecimalValue(row.fillPx);
        const amount =
          price === null
            ? null
            : isSell
              ? multiplyDecimals(price, quantity)
              : subtractDecimals('0', multiplyDecimals(price, quantity));
        const tradeDate = isoFromUnix(row.ts, 'ms') ?? context.clock().toISOString();
        output.push({
          id: `okx-trade-${tradeId}`,
          accountId,
          brokerId: BROKER_ID,
          type: isSell ? 'sell' : 'buy',
          status: 'settled',
          symbol: instId,
          name: instId,
          currency: optionalString(row.feeCcy) ?? 'USD',
          quantity,
          price,
          costBasis: null,
          amount,
          fee: optionalDecimalValue(row.fee),
          tradeDate,
          settlementDate: null,
          description: `OKX ${isSell ? 'sell' : 'buy'} ${quantity} ${instId}`,
          fieldNotes: notes({
            currency: 'OKX fills do not include a quote currency; feeCcy is used when present, otherwise USD.',
            costBasis: 'OKX fills do not report cost basis.',
            amount: 'Derived as price × quantity, signed by side.',
            fee: 'Reported fee; fee can be negative (rebate).',
            settlementDate: 'OKX fills do not report a settlement date.',
          }),
        });
      }
      const last = rows[rows.length - 1];
      const next = optionalString(last?.tradeId === undefined ? undefined : String(last.tradeId));
      if (next === null || rows.length < 100) break;
      after = next;
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // OKX API keys are deleted by the user in API settings.
  }
}
