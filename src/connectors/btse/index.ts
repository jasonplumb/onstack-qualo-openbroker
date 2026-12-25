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
  TransactionStatus,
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

const BROKER_ID = 'BTSE';
const BASE_URL = 'https://api.btse.com';

type BtseCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BtseCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'BTSE credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function btseGet<T>(
  http: ConnectorContext['http'],
  credentials: BtseCredentials,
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
  const nonce = String(now.getTime());
  const signature = createHmac('sha384', credentials.apiSecret).update(`${path}${nonce}`).digest('hex');
  const response = await requestJson<{ success?: boolean; code?: number; msg?: string; data?: T }>(
    http,
    {
      url: `${BASE_URL}${path}${queryString.length > 0 ? `?${queryString}` : ''}`,
      headers: {
        'request-api': credentials.apiKey,
        'request-nonce': nonce,
        'request-sign': signature,
        'Content-Type': 'application/json',
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (response !== null && typeof response === 'object' && response.success === false) {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.msg) ?? 'BTSE rejected the request.', {
      brokerId: BROKER_ID,
      details: response.code === undefined ? undefined : { btseCode: String(response.code) },
    });
  }
  return (response?.data ?? response) as T;
}

function mapType(rawType: string | null): TransactionType {
  const text = (rawType ?? '').toLowerCase();
  if (text.includes('deposit')) return 'deposit';
  if (text.includes('withdraw')) return 'withdrawal';
  if (text.includes('transfer')) return 'transfer';
  if (text.includes('fee')) return 'fee';
  return 'other';
}

function mapStatus(rawStatus: string | null): TransactionStatus {
  const text = (rawStatus ?? '').toLowerCase();
  if (text === 'completed' || text === 'settled') return 'settled';
  if (text === 'pending' || text === 'processing') return 'pending';
  if (text === 'failed' || text === 'canceled' || text === 'cancelled') return 'cancelled';
  return 'unknown';
}

/** BTSE REST API connector, read only. Self-serve API key with a Read permission. */
export class BtseConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'BTSE',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.btse.com/authentication',
    icon: 'assets/icons/BTSE.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'BTSE uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await btseGet(request.http, credentials, '/public-api/wallet/v1/user/assets', undefined, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'btse-main', brokerId: BROKER_ID, name: 'BTSE account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await btseGet<unknown>(context.http, credentials, '/public-api/wallet/v1/user/assets', undefined, context.clock()),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const currency = requireString(BROKER_ID, raw.asset, 'userAssets.asset').toUpperCase();
      const cash = optionalDecimalValue(raw.totalAmount) ?? '0';
      const buyingPower = optionalDecimalValue(raw.availableAmount);
      if (cash === '0' && (buyingPower ?? '0') === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower,
        marketValue: null,
        totalValue: cash,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported totalAmount.',
          buyingPower: 'Reported availableAmount.',
          marketValue: 'BTSE wallet assets do not include a market value.',
          totalValue: 'Equal to the reported totalAmount.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await btseGet<unknown>(
      context.http,
      credentials,
      '/futures/api/v3/trade/positions',
      undefined,
      context.clock(),
    );
    const rows = asArray(
      (response as Record<string, unknown> | null)?.data ?? response,
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const sizeRaw = optionalDecimalValue(raw.size);
      if (sizeRaw === null || sizeRaw === '0') continue;
      const symbol = requireString(BROKER_ID, raw.symbol, 'position.symbol');
      const quantity = absDecimal(sizeRaw);
      const entryPrice = optionalDecimalValue(raw.entryPrice);
      const markPrice = optionalDecimalValue(raw.markPrice);
      const side: 'long' | 'short' = (optionalString(raw.side) ?? '').toUpperCase() === 'SELL' ? 'short' : 'long';
      output.push({
        id: `${accountId}:${optionalString(raw.positionId) ?? symbol}:${side}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: optionalString(raw.settleWithAsset)?.toUpperCase() ?? 'USD',
        quantity,
        side,
        price: markPrice,
        averagePrice: entryPrice,
        costBasis: entryPrice === null ? null : multiplyDecimals(entryPrice, quantity),
        marketValue: optionalDecimalValue(raw.notionalValue) ?? (markPrice === null ? null : multiplyDecimals(markPrice, quantity)),
        unrealizedPnl: optionalDecimalValue(raw.unrealizedProfitLoss),
        asOf: now,
        fieldNotes: notes({
          quantity: 'Absolute contract size; side shows long or short.',
          costBasis: entryPrice === null ? 'BTSE did not return entryPrice.' : 'Derived as entryPrice × size; contract multipliers are not applied.',
          marketValue: 'Reported notionalValue, or markPrice × size when absent.',
          unrealizedPnl: 'Reported unrealizedProfitLoss.',
          currency: 'Reported settleWithAsset, or USD when absent.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const assets = asArray(
      await btseGet<unknown>(context.http, credentials, '/public-api/wallet/v1/user/assets', undefined, context.clock()),
    ) as Array<Record<string, unknown>>;
    const output: Transaction[] = [];
    for (const asset of assets.slice(0, 20)) {
      const currency = optionalString(asset?.asset);
      if (currency === null) continue;
      const total = optionalDecimalValue(asset?.totalAmount) ?? '0';
      const available = optionalDecimalValue(asset?.availableAmount) ?? '0';
      if (total === '0' && available === '0') continue;
      const rows = asArray(
        await btseGet<unknown>(
          context.http,
          credentials,
          '/public-api/wallet/v1/user/walletHistory',
          { walletType: 'SPOT', asset: currency },
          context.clock(),
        ),
      ) as Array<Record<string, unknown>>;
      for (const raw of rows) {
        if (raw === null || typeof raw !== 'object') continue;
        const createdAt = isoFromUnix(raw.transactionTime, 'ms');
        if (createdAt === null) continue;
        const rawType = optionalString(raw.type);
        const ref = optionalString(raw.transactionRef);
        const assetCode = optionalString(raw.asset)?.toUpperCase() ?? currency.toUpperCase();
        output.push({
          id: `btse-${ref ?? `${createdAt}-${assetCode}`}`,
          accountId,
          brokerId: BROKER_ID,
          type: mapType(rawType),
          status: mapStatus(optionalString(raw.status)),
          symbol: null,
          name: null,
          currency: assetCode,
          quantity: null,
          price: null,
          costBasis: null,
          amount: optionalDecimalValue(raw.netAmount) ?? optionalDecimalValue(raw.amount),
          fee: optionalDecimalValue(raw.fee) ?? optionalDecimalValue(raw.fees),
          tradeDate: createdAt,
          settlementDate: null,
          description: optionalString(raw.description) ?? rawType,
          fieldNotes: notes({
            type: 'Mapped from wallet history type; deposit, withdraw, transfer and fee are mapped.',
            symbol: 'Wallet history rows are not tied to one instrument.',
            quantity: 'Wallet history reports cash movements only.',
            amount: 'Reported netAmount, or amount when netAmount is absent.',
            fee: 'Reported fee, or fees when fee is absent.',
          }),
        });
      }
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // BTSE API keys are deleted by the user on the BTSE API page.
  }
}
