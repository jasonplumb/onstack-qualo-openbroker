import { createHmac, randomUUID } from 'node:crypto';
import { absDecimal, addDecimals, multiplyDecimals } from '../../core/decimal.js';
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
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BLOFIN';
const BASE_URL = 'https://openapi.blofin.com';

type BlofinCredentials = { apiKey: string; apiSecret: string; passphrase: string };

function normalizeCredentials(input: Credentials): BlofinCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const passphrase = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || passphrase.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'BloFin credentials require apiKey, apiSecret and passphrase.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, passphrase };
}

function sign(credentials: BlofinCredentials, timestamp: string, nonce: string, path: string): string {
  const hex = createHmac('sha256', credentials.apiSecret)
    .update(`${path}GET${timestamp}${nonce}`)
    .digest('hex');
  return Buffer.from(hex, 'utf8').toString('base64');
}

async function blofinGet<T>(
  http: ConnectorContext['http'],
  credentials: BlofinCredentials,
  path: string,
  query?: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    params.append(key, String(value));
  }
  const queryString = params.toString();
  const requestPath = `${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const timestamp = String(now.getTime());
  const nonce = randomUUID();
  const response = await requestJson<{ code?: string | number; msg?: string; data?: T }>(
    http,
    {
      url: `${BASE_URL}${requestPath}`,
      headers: {
        'ACCESS-KEY': credentials.apiKey,
        'ACCESS-SIGN': sign(credentials, timestamp, nonce, requestPath),
        'ACCESS-TIMESTAMP': timestamp,
        'ACCESS-NONCE': nonce,
        'ACCESS-PASSPHRASE': credentials.passphrase,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.passphrase],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'BloFin returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.code !== undefined && String(response.code) !== '0') {
    const message = optionalString(response.msg) ?? 'BloFin rejected the request.';
    if (String(response.code) === '401') {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { blofinCode: String(response.code) } });
    }
    if (String(response.code) === '429') {
      throw new OpenBrokerError('RATE_LIMITED', message, { brokerId: BROKER_ID, retryable: true });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { blofinCode: String(response.code) } });
  }
  return response.data as T;
}

/** BloFin REST API connector, read only. Self-serve API key with a READ permission. */
export class BlofinConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'BloFin',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.blofin.com/',
    icon: 'assets/icons/BLOFIN.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'BloFin uses an API key, secret and passphrase.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await blofinGet(request.http, credentials, '/api/v1/asset/balances', { accountType: 'funding' }, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'blofin-main', brokerId: BROKER_ID, name: 'BloFin account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const fundingRows = asArray(
      await blofinGet<unknown>(context.http, credentials, '/api/v1/asset/balances', { accountType: 'funding' }, context.clock()),
    ) as Array<Record<string, unknown>>;
    const futuresData = await blofinGet<{ details?: unknown }>(
      context.http,
      credentials,
      '/api/v1/account/balance',
      undefined,
      context.clock(),
    );
    const futuresRows = asArray(futuresData?.details) as Array<Record<string, unknown>>;
    const merged = new Map<string, { cash: string; buyingPower: string }>();
    const add = (currency: string, cash: string, buyingPower: string): void => {
      const current = merged.get(currency);
      merged.set(currency, {
        cash: addDecimals(current?.cash ?? '0', cash),
        buyingPower: addDecimals(current?.buyingPower ?? '0', buyingPower),
      });
    };
    for (const raw of fundingRows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.currency, 'balance.currency').toUpperCase();
      const balance = optionalDecimalValue(raw.balance) ?? '0';
      const available = optionalDecimalValue(raw.available) ?? '0';
      if (balance === '0' && available === '0') continue;
      add(currency, balance, available);
    }
    for (const raw of futuresRows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.currency, 'futuresBalance.currency').toUpperCase();
      const balance = optionalDecimalValue(raw.balance) ?? '0';
      const available = optionalDecimalValue(raw.available) ?? '0';
      if (balance === '0' && available === '0') continue;
      add(currency, balance, available);
    }
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const [currency, values] of merged) {
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: values.cash,
        buyingPower: values.buyingPower,
        marketValue: null,
        totalValue: values.cash,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Sum of funding balance and futures balance for the currency.',
          buyingPower: 'Sum of funding available and futures available for the currency.',
          marketValue: 'BloFin balances do not include a market value.',
          totalValue: 'Equal to the combined balance.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await blofinGet<unknown>(context.http, credentials, '/api/v1/account/positions', undefined, context.clock()),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const sizeRaw = optionalDecimalValue(raw.positions);
      if (sizeRaw === null || sizeRaw === '0') continue;
      const symbol = requireString(BROKER_ID, raw.instId, 'position.instId');
      const quantity = absDecimal(sizeRaw);
      const sideKey = optionalString(raw.positionSide)?.toLowerCase() ?? 'net';
      const isShort = sideKey === 'short' || (sideKey === 'net' && Number(sizeRaw) < 0);
      const averagePrice = optionalDecimalValue(raw.averagePrice);
      const markPrice = optionalDecimalValue(raw.markPrice);
      const quote = symbol.split('-')[1]?.toUpperCase() ?? 'USDT';
      output.push({
        id: `${accountId}:${optionalString(raw.positionId) ?? symbol}:${sideKey}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: quote,
        quantity,
        side: isShort ? 'short' : 'long',
        price: markPrice,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: markPrice === null ? null : multiplyDecimals(markPrice, quantity),
        unrealizedPnl: optionalDecimalValue(raw.unrealizedPnl),
        asOf: now,
        fieldNotes: notes({
          quantity: 'Absolute position size in contracts; side shows long or short. Position side net uses the sign of positions.',
          costBasis: averagePrice === null ? 'BloFin did not return averagePrice.' : 'Derived as averagePrice × positions; contract value is not applied.',
          marketValue: 'Derived as markPrice × positions; contract value is not applied.',
          unrealizedPnl: 'Reported unrealizedPnl.',
          currency: 'Quote currency parsed from instId, or USDT when absent.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const rows = asArray(
      await blofinGet<unknown>(context.http, credentials, '/api/v1/asset/bills', undefined, context.clock()),
    ) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const createdAt = isoFromUnix(raw.ts, 'ms');
      if (createdAt === null) continue;
      const currency = optionalString(raw.currency)?.toUpperCase() ?? 'USDT';
      const from = optionalString(raw.fromAccount) ?? 'unknown';
      const to = optionalString(raw.toAccount) ?? 'unknown';
      const id = optionalString(raw.transferId) ?? optionalString(raw.clientId) ?? `${createdAt}-${currency}`;
      output.push({
        id: `blofin-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: 'transfer',
        status: 'settled',
        symbol: null,
        name: null,
        currency,
        quantity: null,
        price: null,
        costBasis: null,
        amount: optionalDecimalValue(raw.amount),
        fee: null,
        tradeDate: createdAt,
        settlementDate: null,
        description: `BloFin transfer from ${from} to ${to}`,
        fieldNotes: notes({
          type: 'BloFin asset bills list funds transfers only.',
          symbol: 'Funds transfers are not tied to one instrument.',
          quantity: 'Transfers report cash movements only.',
          fee: 'BloFin funds transfer history does not report a fee.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // BloFin API keys are deleted by the user on the BloFin API page.
  }
}
