import { createHmac } from 'node:crypto';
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
  TransactionStatus,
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

const BROKER_ID = 'DEEPCOIN';
const BASE_URL = 'https://api.deepcoin.com';

type DeepcoinCredentials = { apiKey: string; apiSecret: string; passphrase: string };

function normalizeCredentials(input: Credentials): DeepcoinCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  const passphrase = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0 || passphrase.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'DeepCoin credentials require apiKey, apiSecret and passphrase.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret, passphrase };
}

async function deepcoinGet<T>(
  http: ConnectorContext['http'],
  credentials: DeepcoinCredentials,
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
  const timestamp = now.toISOString();
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${timestamp}GET${requestPath}`)
    .digest('base64');
  const response = await requestJson<{ code?: string | number; msg?: string; data?: T }>(
    http,
    {
      url: `${BASE_URL}${requestPath}`,
      headers: {
        'DC-ACCESS-KEY': credentials.apiKey,
        'DC-ACCESS-SIGN': signature,
        'DC-ACCESS-TIMESTAMP': timestamp,
        'DC-ACCESS-PASSPHRASE': credentials.passphrase,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, credentials.passphrase, signature],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'DeepCoin returned no response data.', { brokerId: BROKER_ID });
  }
  if (response.code !== undefined && String(response.code) !== '0') {
    const message = optionalString(response.msg) ?? 'DeepCoin rejected the request.';
    if (String(response.code) === '401') {
      throw new OpenBrokerError('AUTH_FAILED', message, { brokerId: BROKER_ID, details: { deepcoinCode: String(response.code) } });
    }
    throw new OpenBrokerError('BROKER_ERROR', message, { brokerId: BROKER_ID, details: { deepcoinCode: String(response.code) } });
  }
  return response.data as T;
}

function mapStatus(rawState: string | null): TransactionStatus {
  const text = (rawState ?? '').toLowerCase();
  if (text === 'filled') return 'settled';
  if (text === 'canceled' || text === 'cancelled' || text === 'rejected') return 'cancelled';
  if (text === 'live' || text === 'partially_filled') return 'pending';
  return 'unknown';
}

/** DeepCoin REST API connector, read only. Self-serve API key with a Read Only permission. */
export class DeepcoinConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'DeepCoin',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.deepcoin.com/docs/authentication',
    icon: 'assets/icons/DEEPCOIN.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'DeepCoin uses an API key, secret and passphrase.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await deepcoinGet(request.http, credentials, '/deepcoin/account/balances', { instType: 'SPOT' }, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'deepcoin-main', brokerId: BROKER_ID, name: 'DeepCoin account', type: 'crypto', currency: 'USDT', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const merged = new Map<string, { cash: string; buyingPower: string }>();
    for (const instType of ['SPOT', 'SWAP']) {
      const rows = asArray(
        await deepcoinGet<unknown>(
          context.http,
          credentials,
          '/deepcoin/account/balances',
          { instType },
          context.clock(),
        ),
      ) as Array<Record<string, unknown>>;
      for (const raw of rows) {
        if (raw === null || typeof raw !== 'object') continue;
        const currency = requireString(BROKER_ID, raw.ccy, 'balance.ccy').toUpperCase();
        const cash = optionalDecimalValue(raw.bal) ?? '0';
        const available = optionalDecimalValue(raw.availBal) ?? '0';
        if (cash === '0' && available === '0') continue;
        const current = merged.get(currency);
        merged.set(currency, {
          cash: addDecimals(current?.cash ?? '0', cash),
          buyingPower: addDecimals(current?.buyingPower ?? '0', available),
        });
      }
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
          cash: 'Sum of SPOT and SWAP account balances for the currency.',
          buyingPower: 'Sum of SPOT and SWAP available balances for the currency.',
          marketValue: 'DeepCoin balances do not include a market value.',
          totalValue: 'Equal to the combined balance.',
        }),
      });
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = asArray(
      await deepcoinGet<unknown>(
        context.http,
        credentials,
        '/deepcoin/account/positions',
        { instType: 'SWAP' },
        context.clock(),
      ),
    ) as Array<Record<string, unknown>>;
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const raw of rows) {
      if (raw === null || typeof raw !== 'object') continue;
      const posRaw = optionalDecimalValue(raw.pos);
      if (posRaw === null || posRaw === '0') continue;
      const symbol = requireString(BROKER_ID, raw.instId, 'position.instId');
      const quantity = absDecimal(posRaw);
      const side: 'long' | 'short' =
        optionalString(raw.posSide)?.toLowerCase() === 'short' || Number(posRaw) < 0 ? 'short' : 'long';
      const averagePrice = optionalDecimalValue(raw.avgPx);
      const lastPx = optionalDecimalValue(raw.lastPx);
      output.push({
        id: `${accountId}:${symbol}:${optionalString(raw.posId) ?? side}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: symbol,
        assetClass: 'crypto',
        currency: optionalString(raw.ccy)?.toUpperCase() ?? 'USDT',
        quantity,
        side,
        price: lastPx,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue: lastPx === null ? null : multiplyDecimals(lastPx, quantity),
        unrealizedPnl: optionalDecimalValue(raw.unrealizedProfit),
        asOf: now,
        fieldNotes: notes({
          quantity: 'Absolute position size in contracts; side shows long or short.',
          costBasis: averagePrice === null ? 'DeepCoin did not return avgPx.' : 'Derived as avgPx × pos; contract value is not applied.',
          marketValue: 'Derived as lastPx × pos; contract value is not applied.',
          unrealizedPnl: 'Reported unrealizedProfit.',
          currency: 'Reported margin currency ccy, or USDT when absent.',
        }),
      });
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];
    for (const instType of ['SPOT', 'SWAP']) {
      const rows = asArray(
        await deepcoinGet<unknown>(
          context.http,
          credentials,
          '/deepcoin/trade/orders-history',
          { instType, limit: 100 },
          context.clock(),
        ),
      ) as Array<Record<string, unknown>>;
      for (const raw of rows) {
        if (raw === null || typeof raw !== 'object') continue;
        const quantity = optionalDecimalValue(raw.accFillSz);
        if (quantity === null || Number(quantity) === 0) continue;
        const ordId = optionalString(raw.ordId === undefined ? undefined : String(raw.ordId));
        const tradeDate = isoFromUnix(raw.fillTime, 'ms');
        if (ordId === null || tradeDate === null) continue;
        const instId = requireString(BROKER_ID, raw.instId, 'order.instId');
        const isBuy = (optionalString(raw.side) ?? '').toLowerCase() === 'buy';
        const price = optionalDecimalValue(raw.avgPx) ?? optionalDecimalValue(raw.fillPx) ?? optionalDecimalValue(raw.px);
        const total = price === null ? null : multiplyDecimals(price, quantity);
        const currency = optionalString(raw.feeCcy)?.toUpperCase() ?? instId.split('-')[1]?.toUpperCase() ?? 'USDT';
        output.push({
          id: `deepcoin-${ordId}`,
          accountId,
          brokerId: BROKER_ID,
          type: isBuy ? 'buy' : 'sell',
          status: mapStatus(optionalString(raw.state)),
          symbol: instId,
          name: instId,
          currency,
          quantity: absDecimal(quantity),
          price,
          costBasis: null,
          amount: total === null ? null : isBuy ? `-${absDecimal(total)}` : absDecimal(total),
          fee: optionalDecimalValue(raw.fee),
          tradeDate,
          settlementDate: null,
          description: `DeepCoin ${isBuy ? 'buy' : 'sell'} ${quantity} ${instId}`,
          fieldNotes: notes({
            type: 'Mapped from side; buy is buy, sell is sell.',
            quantity: 'Reported accumulated filled size accFillSz.',
            amount: 'Derived as price × quantity; buys are negative and sells positive.',
            costBasis: 'DeepCoin order history does not report cost basis.',
            settlementDate: 'DeepCoin order history does not report a settlement date.',
            currency: 'Uses feeCcy, or the quote currency parsed from instId.',
          }),
        });
      }
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // DeepCoin API keys are deleted by the user on the DeepCoin API management page.
  }
}
