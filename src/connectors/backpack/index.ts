import { createPrivateKey, sign as signBytes } from 'node:crypto';
import { absDecimal, addDecimals, multiplyDecimals, subtractDecimals } from '../../core/decimal.js';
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

const BROKER_ID = 'BACKPACK';
const BASE_URL = 'https://api.backpack.exchange';
const WINDOW = '5000';
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

type BackpackCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BackpackCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Backpack credentials require apiKey (public key) and apiSecret (base64 Ed25519 secret key).', {
      brokerId: BROKER_ID,
    });
  }
  const raw = Buffer.from(apiSecret, 'base64');
  if (raw.length !== 32 && raw.length !== 64) {
    throw new OpenBrokerError('INVALID_INPUT', 'Backpack apiSecret must be a base64 Ed25519 secret key.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

function signMessage(credentials: BackpackCredentials, message: string): string {
  const raw = Buffer.from(credentials.apiSecret, 'base64');
  const seed = raw.subarray(0, 32);
  const key = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  return signBytes(null, Buffer.from(message, 'utf8'), key).toString('base64');
}

function signedString(
  instruction: string,
  params: Record<string, string | number | undefined>,
  timestamp: string,
  window: string,
): string {
  const parts = [`instruction=${instruction}`];
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (value !== undefined && value !== null) parts.push(`${key}=${String(value)}`);
  }
  parts.push(`timestamp=${timestamp}`, `window=${window}`);
  return parts.join('&');
}

async function backpackGet<T>(
  http: ConnectorContext['http'],
  credentials: BackpackCredentials,
  instruction: string,
  path: string,
  params: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const timestamp = String(clock().getTime());
  const message = signedString(instruction, params, timestamp, WINDOW);
  const signature = signMessage(credentials, message);
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const suffix = search.toString();
  const response = await requestJson<T & { code?: string | number; message?: string }>(
    http,
    {
      url: `${BASE_URL}${path}${suffix.length > 0 ? `?${suffix}` : ''}`,
      headers: {
        'X-API-Key': credentials.apiKey,
        'X-Signature': signature,
        'X-Timestamp': timestamp,
        'X-Window': WINDOW,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  const record = response as Record<string, unknown> | null;
  if (record !== null && typeof record === 'object' && typeof record.code === 'string' && typeof record.message === 'string') {
    const code = record.code;
    const messageText = record.message;
    if (/auth|signature|key|timestamp/i.test(code) || /auth|signature|key/i.test(messageText)) {
      throw new OpenBrokerError('AUTH_FAILED', messageText, { brokerId: BROKER_ID, details: { backpackCode: code } });
    }
    if (/permission/i.test(code) || /permission/i.test(messageText)) {
      throw new OpenBrokerError('PERMISSION_DENIED', messageText, { brokerId: BROKER_ID, details: { backpackCode: code } });
    }
    throw new OpenBrokerError('BROKER_ERROR', messageText, { brokerId: BROKER_ID, details: { backpackCode: code } });
  }
  return response;
}

/** Backpack Exchange REST connector, read only. Uses a user API key with read permission. */
export class BackpackConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Backpack Exchange',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.backpack.exchange/',
    icon: 'assets/icons/BACKPACK.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Backpack uses an API key and Ed25519 secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await backpackGet(request.http, credentials, 'balanceQuery', '/api/v1/capital', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'backpack-main', brokerId: BROKER_ID, name: 'Backpack account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await backpackGet<Record<string, unknown>>(
      context.http,
      credentials,
      'balanceQuery',
      '/api/v1/capital',
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const [asset, raw] of Object.entries(response)) {
      if (asset === 'code' || asset === 'message') continue;
      if (typeof raw !== 'object' || raw === null) continue;
      const row = raw as Record<string, unknown>;
      const available = optionalDecimalValue(row.available) ?? '0';
      const locked = optionalDecimalValue(row.locked) ?? '0';
      const staked = optionalDecimalValue(row.staked) ?? '0';
      const cash = addDecimals(addDecimals(available, locked), staked);
      if (Number(cash) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: asset.toUpperCase(),
        cash,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Derived as available + locked + staked.',
          buyingPower: 'Reported available balance.',
          marketValue: 'Backpack balances are asset quantities without a quote-currency market value.',
          totalValue: 'Backpack balances do not return a total account value.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await backpackGet<unknown>(
      context.http,
      credentials,
      'positionQuery',
      '/api/v1/position',
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of asArray(response) as Array<Record<string, unknown>>) {
      const rawQty = optionalDecimalValue(row.netQty) ?? optionalDecimalValue(row.quantity) ?? '0';
      if (Number(rawQty) === 0) continue;
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const quantity = absDecimal(rawQty);
      const markPrice = optionalDecimalValue(row.markPrice);
      const netCost = optionalDecimalValue(row.netCost);
      positions.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: 'USD',
        quantity,
        side: rawQty.startsWith('-') ? 'short' : 'long',
        price: markPrice,
        averagePrice: null,
        costBasis: netCost === null ? null : absDecimal(netCost),
        marketValue: markPrice === null ? null : multiplyDecimals(markPrice, quantity),
        unrealizedPnl: optionalDecimalValue(row.unrealizedPnl),
        asOf: now,
        fieldNotes: notes({
          currency: 'Backpack position rows do not include a quote currency; USD is used.',
          averagePrice: 'Backpack position rows do not report an average price directly.',
          costBasis: 'Derived from reported netCost.',
          marketValue: markPrice === null ? 'Backpack did not return markPrice.' : 'Derived as markPrice × net quantity.',
          unrealizedPnl: 'Reported unrealizedPnl when present.',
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
    const range = parseQueryRange(query);
    const params: Record<string, string | number | undefined> = { limit: Math.min(limit, 100) };
    if (range.fromMs !== null) params.from = range.fromMs;
    if (range.toMs !== null) params.to = range.toMs;
    const response = await backpackGet<unknown>(
      context.http,
      credentials,
      'fillHistoryQueryAll',
      '/wapi/v1/history/fills',
      params,
      context.clock,
    );
    const rows = Array.isArray(response)
      ? (response as Array<Record<string, unknown>>)
      : (asArray((response as Record<string, unknown>)?.fills) as Array<Record<string, unknown>>);
    const output: Transaction[] = [];
    for (const row of rows) {
      const id = requireString(
        BROKER_ID,
        row.fillId === undefined ? (row.id === undefined ? undefined : String(row.id)) : String(row.fillId),
        'fill.fillId',
      );
      const symbol = requireString(BROKER_ID, row.symbol, 'fill.symbol');
      const sideText = (optionalString(row.side) ?? '').toLowerCase();
      const isSell = sideText === 'ask' || sideText === 'sell';
      const quantity = absDecimal(optionalDecimalValue(row.quantity) ?? '0');
      const price = optionalDecimalValue(row.price);
      const amount =
        price === null
          ? null
          : isSell
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate = isoFromUnix(row.timestamp, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `backpack-fill-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : 'buy',
        status: 'settled',
        symbol,
        name: symbol,
        currency: optionalString(row.feeSymbol) ?? 'USDC',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `Backpack ${isSell ? 'sell' : 'buy'} ${quantity} ${symbol}`,
        fieldNotes: notes({
          currency: 'Fee asset is used as the transaction currency; quote currency may differ.',
          costBasis: 'Backpack fills do not report cost basis.',
          amount: 'Derived as price × quantity, signed by side.',
          fee: 'Reported fee.',
          settlementDate: 'Backpack fills do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Backpack API keys are deleted by the user in Settings > API Keys.
  }
}
