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

const BROKER_ID = 'NOVADAX';
const BASE_URL = 'https://api.novadax.com';
const FIAT = new Set(['BRL', 'USD', 'USDT', 'USDC', 'EUR']);

type NovadaxCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): NovadaxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'NovaDAX credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function novadaxGet<T>(
  http: ConnectorContext['http'],
  credentials: NovadaxCredentials,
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
  const timestamp = String(now.getTime());
  const signString = `GET\n${path}\n${queryString}\n${timestamp}`;
  const signature = createHmac('sha256', credentials.apiSecret).update(signString).digest('hex');
  const response = await requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: {
        'X-Nova-Access-Key': credentials.apiKey,
        'X-Nova-Signature': signature,
        'X-Nova-Timestamp': timestamp,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  const code = (response as Record<string, unknown> | null)?.code;
  if (typeof code === 'string' && code !== 'A10000') {
    throw new OpenBrokerError('BROKER_ERROR', 'NovaDAX returned an error response code.', {
      brokerId: BROKER_ID,
      details: { code },
    });
  }
  return response;
}

/** NovaDAX API connector, read only. Self-serve API key with Leitura e Consulta (read) permission. */
export class NovadaxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'NovaDAX',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://doc.novadax.com/en-US',
    icon: 'assets/icons/NOVADAX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'NovaDAX uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await novadaxGet(request.http, credentials, '/v1/account/getBalance', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'novadax-main', brokerId: BROKER_ID, name: 'NovaDAX account', type: 'crypto', currency: 'BRL', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await novadaxGet<unknown>(context.http, credentials, '/v1/account/getBalance', {}, context.clock());
    const rows = asArray((response as Record<string, unknown> | null)?.data);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.currency, 'balance.currency').toUpperCase();
      const balance = optionalDecimalValue(raw.balance) ?? '0';
      const available = optionalDecimalValue(raw.available);
      if (balance === '0' && (available ?? '0') === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: balance,
        buyingPower: available,
        marketValue: null,
        totalValue: balance,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported total balance, including funds held in orders.',
          buyingPower: 'Reported available balance.',
          marketValue: 'NovaDAX balances do not include a market value.',
          totalValue: 'Equal to the reported total balance.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances
      .filter((balance) => !FIAT.has(balance.currency))
      .map((balance) => ({
        id: `${accountId}:${balance.currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: balance.currency,
        name: balance.currency,
        assetClass: 'crypto' as const,
        currency: 'BRL',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'NovaDAX balances do not give a quote currency; BRL is the default label.',
          price: 'NovaDAX balance endpoint does not return a unit price.',
          averagePrice: 'NovaDAX balance endpoint does not return an average cost.',
          marketValue: 'NovaDAX balance endpoint does not return a market value.',
          unrealizedPnl: 'NovaDAX balance endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const now = context.clock();
    const fromTimestamp = range.fromMs === null ? now.getTime() - 30 * 86_400_000 : Math.floor(range.fromMs);
    const toTimestamp = range.toMs === null ? now.getTime() : Math.floor(range.toMs);
    const response = await novadaxGet<unknown>(
      context.http,
      credentials,
      '/v1/orders/fills',
      { fromTimestamp, toTimestamp, limit: Math.min(limit, 100) },
      now,
    );
    const rows = asArray((response as Record<string, unknown> | null)?.data);
    const output: Transaction[] = [];
    for (const raw of rows as Array<Record<string, unknown>>) {
      if (raw === null || typeof raw !== 'object') continue;
      const id = optionalString(raw.id === undefined ? undefined : String(raw.id));
      const createdAt = isoFromUnix(raw.timestamp, 'ms');
      if (id === null || createdAt === null) continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'fill.symbol').toUpperCase();
      const side = (optionalString(raw.side) ?? '').toLowerCase();
      const isBuy = side === 'buy' || side === 'bid';
      const quantity = optionalDecimalValue(raw.amount);
      const price = optionalDecimalValue(raw.price);
      const notional = quantity !== null && price !== null ? multiplyDecimals(quantity, price) : null;
      const fee = optionalDecimalValue(raw.feeAmount) ?? optionalDecimalValue(raw.fee);
      output.push({
        id: `novadax-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: 'settled',
        symbol,
        name: symbol,
        currency: symbol.includes('_') ? symbol.split('_')[1] ?? 'BRL' : 'BRL',
        quantity: quantity === null ? null : absDecimal(quantity),
        price,
        costBasis: null,
        amount: notional === null ? null : isBuy ? `-${absDecimal(notional)}` : absDecimal(notional),
        fee,
        tradeDate: createdAt,
        settlementDate: null,
        description: `NovaDAX ${isBuy ? 'buy' : 'sell'} ${symbol}`,
        fieldNotes: notes({
          type: 'Mapped from fill side; buy or bid rows are buys, other rows are sells.',
          amount: 'Buy fills are negative cash flow and sell fills are positive cash flow.',
          costBasis: 'NovaDAX fills do not report cost basis.',
          settlementDate: 'NovaDAX fills do not report a settlement date.',
          fee: optionalDecimalValue(raw.feeAmount) === null ? 'feeAmount is absent; the fee field is used when present.' : 'Reported feeAmount.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // NovaDAX API keys are removed by the user on the NovaDAX website.
  }
}
