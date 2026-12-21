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
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'ANGEL_ONE';
const BASE_URL = 'https://apiconnect.angelone.in';

type AngelOneCredentials = {
  apiKey: string;
  clientCode: string;
  password: string;
  totp: string;
  totpSecret: string;
  accessToken: string;
  localIp: string;
  publicIp: string;
  macAddress: string;
};

function normalizeCredentials(input: Credentials): AngelOneCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const clientCode = typeof input.clientCode === 'string' ? input.clientCode.trim() : '';
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  if (apiKey.length === 0 || clientCode.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Angel One credentials require apiKey and clientCode.', {
      brokerId: BROKER_ID,
    });
  }
  const password = typeof input.password === 'string' ? input.password : '';
  const totp = typeof input.totp === 'string' ? input.totp.trim() : '';
  const totpSecret = typeof input.totpSecret === 'string' ? input.totpSecret.trim().replace(/\s+/g, '') : '';
  if (accessToken.length === 0) {
    if (password.length === 0 || (totp.length === 0 && totpSecret.length === 0)) {
      throw new OpenBrokerError(
        'INVALID_INPUT',
        'Angel One credentials require accessToken, or password with totp or totpSecret.',
        { brokerId: BROKER_ID },
      );
    }
  }
  return {
    apiKey,
    clientCode,
    password,
    totp,
    totpSecret,
    accessToken,
    localIp: typeof input.localIp === 'string' && input.localIp.trim().length > 0 ? input.localIp.trim() : '127.0.0.1',
    publicIp: typeof input.publicIp === 'string' && input.publicIp.trim().length > 0 ? input.publicIp.trim() : '127.0.0.1',
    macAddress:
      typeof input.macAddress === 'string' && input.macAddress.trim().length > 0
        ? input.macAddress.trim()
        : '00:00:00:00:00:00',
  };
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) {
      throw new OpenBrokerError('INVALID_INPUT', 'Angel One totpSecret is not valid base32.', {
        brokerId: BROKER_ID,
      });
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotp(secret: string, now: Date): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(now.getTime() / 30_000);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 0x1_0000_0000), 0);
  buffer.writeUInt32BE(counter % 0x1_0000_0000, 4);
  const digest = createHmac('sha1', key).update(buffer).digest();
  const offset = (digest[digest.length - 1] as number) & 0x0f;
  const binary =
    ((digest[offset] as number) & 0x7f) * 0x1000000 +
    ((digest[offset + 1] as number) << 16) +
    ((digest[offset + 2] as number) << 8) +
    (digest[offset + 3] as number);
  return String(binary % 1_000_000).padStart(6, '0');
}

function headers(credentials: AngelOneCredentials, authenticated: boolean): Record<string, string> {
  const output: Record<string, string> = {
    'x-privatekey': credentials.apiKey,
    'x-usertype': 'USER',
    'x-sourceid': 'WEB',
    'x-clientlocalip': credentials.localIp,
    'x-clientpublicip': credentials.publicIp,
    'x-macaddress': credentials.macAddress,
    accept: 'application/json',
    'content-type': 'application/json',
  };
  if (authenticated) output.authorization = `Bearer ${credentials.accessToken}`;
  return output;
}

interface AngelResponse<T> {
  status?: boolean;
  message?: string;
  errorcode?: string;
  data?: T;
}

async function angelRequest<T>(
  http: ConnectorContext['http'],
  credentials: AngelOneCredentials,
  method: 'GET' | 'POST',
  path: string,
  options: { query?: Record<string, string | number | undefined>; body?: unknown; authenticated?: boolean; sensitive?: string[] } = {},
): Promise<T> {
  const authenticated = options.authenticated ?? true;
  const response = await requestJson<AngelResponse<T>>(
    http,
    {
      url: `${BASE_URL}${path}`,
      method,
      headers: headers(credentials, authenticated),
      query: options.query,
      body: options.body,
    },
    BROKER_ID,
    [
      credentials.apiKey,
      credentials.password,
      credentials.totp,
      credentials.totpSecret,
      credentials.accessToken,
      ...(options.sensitive ?? []),
    ],
  );
  if (typeof response !== 'object' || response === null || response.status === false) {
    const rawMessage = optionalString(response?.message) ?? 'Angel One rejected the request.';
    const secrets = [
      credentials.apiKey,
      credentials.password,
      credentials.totp,
      credentials.totpSecret,
      credentials.accessToken,
      ...(options.sensitive ?? []),
    ]
      .filter((value) => value.length >= 4)
      .sort((a, b) => b.length - a.length);
    let message = rawMessage;
    for (const secret of secrets) message = message.split(secret).join('[redacted]');
    const lower = message.toLowerCase();
    if (lower.includes('invalid') && (lower.includes('token') || lower.includes('key') || lower.includes('credential'))) {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID });
  }
  return response.data as T;
}

async function login(
  http: ConnectorContext['http'],
  credentials: AngelOneCredentials,
  clock: () => Date,
): Promise<{ accessToken: string; refreshToken: string }> {
  const totp = credentials.totp.length > 0 ? credentials.totp : generateTotp(credentials.totpSecret, clock());
  const data = await angelRequest<{ jwtToken?: string; refreshToken?: string }>(
    http,
    credentials,
    'POST',
    '/rest/auth/angelbroking/user/v1/loginByPassword',
    {
      authenticated: false,
      body: { clientcode: credentials.clientCode, password: credentials.password, totp },
      sensitive: [totp],
    },
  );
  const accessToken = optionalString(data?.jwtToken);
  if (accessToken === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Angel One login did not return a JWT token.', {
      brokerId: BROKER_ID,
    });
  }
  return { accessToken, refreshToken: optionalString(data?.refreshToken) ?? '' };
}

async function ensureToken(
  http: ConnectorContext['http'],
  credentials: AngelOneCredentials,
  clock: () => Date,
): Promise<AngelOneCredentials> {
  if (credentials.accessToken.length > 0) return credentials;
  const token = await login(http, credentials, clock);
  return { ...credentials, accessToken: token.accessToken };
}

function transactionType(row: Record<string, unknown>): TransactionType {
  const action = (optionalString(row.orderaction) ?? '').toLowerCase();
  if (action === 'buy') return 'buy';
  if (action === 'sell') return 'sell';
  return 'other';
}

/** Angel One SmartAPI connector, read only. Uses the user's self-serve SmartAPI key. */
export class AngelOneConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Angel One',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://smartapi.angelone.in/docs',
    icon: 'assets/icons/ANGEL_ONE.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Angel One uses SmartAPI login credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    let accessToken = credentials.accessToken;
    let refreshToken = typeof request.auth.credentials.refreshToken === 'string' ? request.auth.credentials.refreshToken : '';
    if (accessToken.length === 0) {
      const token = await login(request.http, credentials, request.clock);
      accessToken = token.accessToken;
      refreshToken = token.refreshToken;
    }
    const withToken = { ...credentials, accessToken };
    await angelRequest<unknown>(request.http, withToken, 'GET', '/rest/secure/angelbroking/user/v1/getProfile');
    const normalized: Credentials = {
      apiKey: credentials.apiKey,
      clientCode: credentials.clientCode,
      accessToken,
      localIp: credentials.localIp,
      publicIp: credentials.publicIp,
      macAddress: credentials.macAddress,
    };
    if (credentials.password.length > 0) normalized.password = credentials.password;
    if (credentials.totpSecret.length > 0) normalized.totpSecret = credentials.totpSecret;
    if (refreshToken.length > 0) normalized.refreshToken = refreshToken;
    return { status: 'connected', credentials: normalized, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = await ensureToken(context.http, normalizeCredentials(context.credentials), context.clock);
    const profile = await angelRequest<Record<string, unknown>>(
      context.http,
      credentials,
      'GET',
      '/rest/secure/angelbroking/user/v1/getProfile',
    );
    const id = optionalString(profile?.clientcode) ?? credentials.clientCode;
    return [
      {
        id,
        brokerId: BROKER_ID,
        name: optionalString(profile?.name) ?? `Angel One ${id}`,
        type: 'individual',
        currency: 'INR',
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = await ensureToken(context.http, normalizeCredentials(context.credentials), context.clock);
    const rms = await angelRequest<Record<string, unknown>>(
      context.http,
      credentials,
      'GET',
      '/rest/secure/angelbroking/user/v1/getRMS',
    );
    const cash = optionalDecimalValue(rms?.availablecash) ?? '0';
    const available = optionalDecimalValue(rms?.availablelimitmargin) ?? optionalDecimalValue(rms?.availableintradaypayin);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'INR',
        cash,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Reported availablecash from Angel One RMS.',
          buyingPower:
            available === null ? 'Angel One RMS did not return available margin.' : 'Reported availablelimitmargin or intraday payin.',
          marketValue: 'Angel One RMS does not return position market value.',
          totalValue: 'Angel One RMS does not return a total portfolio value.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = await ensureToken(context.http, normalizeCredentials(context.credentials), context.clock);
    const now = context.clock().toISOString();
    const holdings = await angelRequest<Array<Record<string, unknown>>>(
      context.http,
      credentials,
      'GET',
      '/rest/secure/angelbroking/portfolio/v1/getHolding',
    );
    const netPositions = await angelRequest<Array<Record<string, unknown>>>(
      context.http,
      credentials,
      'GET',
      '/rest/secure/angelbroking/order/v1/getPosition',
    );
    const positions: Position[] = [];
    for (const row of asArray(holdings) as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, row.symbol, 'holding.symbol');
      const quantity = absDecimal(optionalDecimalValue(row.quantity) ?? '0');
      if (Number(quantity) === 0) continue;
      const averagePrice = optionalDecimalValue(row.averageprice);
      const price = optionalDecimalValue(row.ltp);
      positions.push({
        id: `${accountId}:holding:${symbol}:${optionalString(row.exchange) ?? ''}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.symbolname),
        assetClass: 'equity',
        currency: 'INR',
        quantity,
        side: 'long',
        price,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: price === null ? null : multiplyDecimals(price, quantity),
        unrealizedPnl: optionalDecimalValue(row.profitandloss),
        asOf: now,
        fieldNotes: notes({
          price: price === null ? 'Angel One holding did not return LTP.' : 'Reported LTP.',
          costBasis: averagePrice === null ? 'Angel One holding did not return averageprice.' : 'Derived as averageprice × quantity.',
          marketValue: price === null ? 'Angel One holding did not return LTP.' : 'Derived as LTP × quantity.',
          unrealizedPnl: optionalDecimalValue(row.profitandloss) === null ? 'Angel One holding did not return profitandloss.' : 'Reported profitandloss.',
        }),
      });
    }
    for (const row of asArray(netPositions) as Array<Record<string, unknown>>) {
      const symbol = requireString(BROKER_ID, row.symbol, 'position.symbol');
      const netQty = optionalDecimalValue(row.netqty) ?? '0';
      if (Number(netQty) === 0) continue;
      const quantity = absDecimal(netQty);
      const averagePrice = optionalDecimalValue(row.avgprice);
      const price = optionalDecimalValue(row.ltp);
      positions.push({
        id: `${accountId}:position:${symbol}:${optionalString(row.producttype) ?? ''}:${optionalString(row.exchange) ?? ''}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.tradingsymbol) ?? optionalString(row.symbolname),
        assetClass: optionalString(row.exchange)?.toUpperCase().includes('NFO') ? 'option' : 'equity',
        currency: 'INR',
        quantity,
        side: Number(netQty) < 0 ? 'short' : 'long',
        price,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: price === null ? null : multiplyDecimals(price, quantity),
        unrealizedPnl: optionalDecimalValue(row.unrealised),
        asOf: now,
        fieldNotes: notes({
          assetClass: 'Asset class is inferred from the exchange code; NFO is treated as option.',
          price: price === null ? 'Angel One position did not return LTP.' : 'Reported LTP.',
          costBasis: averagePrice === null ? 'Angel One position did not return avgprice.' : 'Derived as avgprice × quantity.',
          marketValue: price === null ? 'Angel One position did not return LTP.' : 'Derived as LTP × quantity.',
          unrealizedPnl: optionalDecimalValue(row.unrealised) === null ? 'Angel One position did not return unrealised.' : 'Reported unrealised.',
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
    const credentials = await ensureToken(context.http, normalizeCredentials(context.credentials), context.clock);
    const limit = normalizeLimit(query?.limit, 100);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const trades = await angelRequest<Array<Record<string, unknown>>>(
      context.http,
      credentials,
      'GET',
      '/rest/secure/angelbroking/order/v1/getTradeBook',
    );
    void maxPages;
    const output: Transaction[] = [];
    for (const row of asArray(trades) as Array<Record<string, unknown>>) {
      const tradeId = requireString(
        BROKER_ID,
        row.tradeid === undefined ? (row.orderid === undefined ? undefined : String(row.orderid)) : String(row.tradeid),
        'trade.tradeid',
      );
      const symbol = optionalString(row.symbol) ?? optionalString(row.tradingsymbol);
      const type = transactionType(row);
      const quantity = absDecimal(optionalDecimalValue(row.quantity) ?? '0');
      const price = optionalDecimalValue(row.price);
      const amount =
        price === null
          ? null
          : type === 'sell'
            ? multiplyDecimals(price, quantity)
            : subtractDecimals('0', multiplyDecimals(price, quantity));
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.tradetime, 'trade.tradetime');
      output.push({
        id: `angel-${tradeId}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol,
        name: optionalString(row.symbolname),
        currency: 'INR',
        quantity,
        price,
        costBasis: null,
        amount,
        fee: optionalDecimalValue(row.commission) ?? optionalDecimalValue(row.totalcharges),
        tradeDate,
        settlementDate: null,
        description: `Angel One ${type} ${symbol ?? 'trade'}`,
        fieldNotes: notes({
          costBasis: 'Angel One trade book does not report cost basis.',
          amount: 'Derived as price × quantity, signed by action.',
          fee: 'Fee is commission or totalcharges when reported.',
          settlementDate: 'Angel One trade book does not report a settlement date.',
          type: type === 'other' ? 'Angel One orderaction is not buy or sell.' : undefined,
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Angel One sessions expire daily; API keys are managed in the SmartAPI portal.
  }
}
