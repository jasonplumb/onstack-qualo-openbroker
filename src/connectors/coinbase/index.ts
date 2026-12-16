import { createSign, randomBytes } from 'node:crypto';
import { absDecimal, addDecimals, subtractDecimals } from '../../core/decimal.js';
import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  AccountStatus,
  AssetClass,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Credentials,
  HttpClient,
  Order,
  OrderLeg,
  OrderQuery,
  OrderSide,
  OrderStatus,
  OrderType,
  Position,
  TimeInForce,
  Transaction,
  TransactionQuery,
  TransactionType,
} from '../../core/types.js';
import {
  arrayAtKey,
  filterOrders,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalIsoTimestamp,
  optionalString,
  parseOrderQuery,
  parseQueryRange,
  requireDecimalValue,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'COINBASE';
const API_HOST = 'api.coinbase.com';
const BASE_URL = `https://${API_HOST}`;
const BROKERAGE_PATH = '/api/v3/brokerage';

type CoinbaseCredentials = Credentials & { apiKeyName: string; privateKey: string };

function normalizeCredentials(input: Credentials): CoinbaseCredentials {
  const apiKeyName = (
    typeof input.apiKeyName === 'string'
      ? input.apiKeyName
      : typeof input.keyName === 'string'
        ? input.keyName
        : ''
  ).trim();
  const privateKey = (
    typeof input.privateKey === 'string'
      ? input.privateKey
      : typeof input.keySecret === 'string'
        ? input.keySecret
        : ''
  )
    .trim()
    .replace(/\\n/g, '\n');
  if (apiKeyName.length === 0 || privateKey.length === 0) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Coinbase credentials require apiKeyName and privateKey (ECDSA P-256).',
      { brokerId: BROKER_ID },
    );
  }
  return { apiKeyName, privateKey };
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function buildJwt(
  credentials: CoinbaseCredentials,
  method: string,
  path: string,
  clock: () => Date,
): string {
  const now = Math.floor(clock().getTime() / 1000);
  const header = {
    alg: 'ES256',
    typ: 'JWT',
    kid: credentials.apiKeyName,
    nonce: randomBytes(16).toString('hex'),
  };
  const payload = {
    sub: credentials.apiKeyName,
    iss: 'cdp',
    nbf: now,
    exp: now + 120,
    uri: `${method} ${API_HOST}${path}`,
  };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  try {
    const signer = createSign('SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign({
      key: credentials.privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    return `${signingInput}.${signature.toString('base64url')}`;
  } catch {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      'Coinbase privateKey is not a valid ECDSA P-256 private key.',
      { brokerId: BROKER_ID },
    );
  }
}

async function coinbaseGet<T>(
  http: HttpClient,
  credentials: CoinbaseCredentials,
  pathWithQuery: string,
  clock: () => Date,
): Promise<T> {
  const url = `${BASE_URL}${pathWithQuery}`;
  const path = new URL(url).pathname;
  const jwt = buildJwt(credentials, 'GET', path, clock);
  return requestJson<T>(
    http,
    { url, headers: { authorization: `Bearer ${jwt}` } },
    BROKER_ID,
    [credentials.apiKeyName, credentials.privateKey],
  );
}

interface CoinbaseAccount {
  uuid?: string;
  name?: string;
  currency?: string;
  type?: string;
  active?: boolean;
  ready?: boolean;
  available_balance?: { value?: string; currency?: string };
  hold?: { value?: string; currency?: string };
}

interface CoinbaseAccountsResponse {
  accounts?: CoinbaseAccount[];
  has_next?: boolean;
  cursor?: string;
}

interface CoinbaseActiveAccount {
  account: CoinbaseAccount;
  currency: string;
}

async function fetchAccount(
  http: HttpClient,
  credentials: CoinbaseCredentials,
  accountId: string,
  clock: () => Date,
): Promise<CoinbaseActiveAccount> {
  const response = await coinbaseGet<Record<string, unknown>>(
    http,
    credentials,
    `${BROKERAGE_PATH}/accounts/${encodeURIComponent(accountId)}`,
    clock,
  );
  const raw =
    typeof response.account === 'object' && response.account !== null
      ? (response.account as CoinbaseAccount)
      : (response as CoinbaseAccount);
  if (typeof raw.uuid !== 'string' || raw.uuid.length === 0) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Coinbase returned no account data.', {
      brokerId: BROKER_ID,
    });
  }
  return { account: raw, currency: requireString(BROKER_ID, raw.currency, 'account.currency') };
}

function accountType(raw: string | null): Account['type'] {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('CRYPTO') || text.includes('VAULT')) return 'crypto';
  if (text.includes('FIAT')) return 'cash';
  if (text.includes('PERP') || text.includes('FUTURE')) return 'margin';
  return 'other';
}

function accountStatus(raw: CoinbaseAccount): AccountStatus {
  if (raw.active === true || raw.ready === true) return 'active';
  return 'unknown';
}

function orderStatusFromCoinbase(raw: string | null): OrderStatus {
  const text = raw?.toUpperCase() ?? '';
  if (text.includes('PARTIAL')) return 'partially_filled';
  if (text === 'FILLED') return 'filled';
  if (text.includes('CANCEL')) return 'cancelled';
  if (text.includes('EXPIRE')) return 'expired';
  if (text.includes('FAIL') || text.includes('REJECT')) return 'rejected';
  if (text.includes('OPEN') || text.includes('PENDING') || text.includes('ACTIVE')) return 'open';
  return 'unknown';
}

function orderTypeFromCoinbase(configurationKey: string | null): OrderType {
  const text = configurationKey?.toLowerCase() ?? '';
  if (text.includes('market')) return 'market';
  if (text.includes('stop_limit') || text.includes('stop-limit')) return 'stop_limit';
  if (text.includes('limit')) return 'limit';
  if (text.includes('stop')) return 'stop';
  if (text.includes('trigger')) return 'stop';
  return 'other';
}

function timeInForceFromCoinbase(raw: string | null): TimeInForce {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('gtc')) return 'gtc';
  if (text.includes('gtd')) return 'gtd';
  if (text.includes('ioc')) return 'ioc';
  if (text.includes('fok')) return 'fok';
  if (text.includes('day')) return 'day';
  return 'other';
}

function transactionTypeFromCoinbase(raw: string | null): TransactionType {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('buy') || text.includes('purchase')) return 'buy';
  if (text.includes('sell')) return 'sell';
  if (text.includes('send') || text.includes('withdraw')) return 'withdrawal';
  if (text.includes('receive') || text.includes('deposit')) return 'deposit';
  if (text.includes('transfer') || text.includes('exchange')) return 'transfer';
  if (text.includes('fee') || text.includes('charge')) return 'fee';
  if (text.includes('interest') || text.includes('staking')) return 'interest';
  if (text.includes('dividend') || text.includes('reward')) return 'dividend';
  return 'other';
}

function transactionStatusFromCoinbase(raw: string | null): Transaction['status'] {
  const text = raw?.toLowerCase() ?? '';
  if (text.includes('complete') || text.includes('settled')) return 'settled';
  if (text.includes('pending') || text.includes('waiting')) return 'pending';
  if (text.includes('cancel') || text.includes('failed')) return 'cancelled';
  return 'unknown';
}

function nestedRecord(
  value: unknown,
  key: string,
): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null;
  const nested = (value as Record<string, unknown>)[key];
  return typeof nested === 'object' && nested !== null ? (nested as Record<string, unknown>) : null;
}

/**
 * Coinbase Advanced Trade connector, read only.
 * Uses a user-created CDP Secret API key with the view permission (ES256 JWT).
 */
export class CoinbaseConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Coinbase',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/rest-api',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Coinbase uses a CDP Secret API key with view permission.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const response = await coinbaseGet<CoinbaseAccountsResponse>(
      request.http,
      credentials,
      `${BROKERAGE_PATH}/accounts?limit=1`,
      request.clock,
    );
    return {
      status: 'connected',
      credentials,
      accountCount: arrayAtKey(response, 'accounts').length,
    };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const output: Account[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < 20; page += 1) {
      const query = `limit=250${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
      const response = await coinbaseGet<CoinbaseAccountsResponse>(
        context.http,
        credentials,
        `${BROKERAGE_PATH}/accounts?${query}`,
        context.clock,
      );
      const accounts = arrayAtKey(response, 'accounts') as CoinbaseAccount[];
      for (const item of accounts) {
        const id = requireString(BROKER_ID, item.uuid, 'account.uuid');
        const currency = requireString(BROKER_ID, item.currency, 'account.currency');
        output.push({
          id,
          brokerId: BROKER_ID,
          name: optionalString(item.name) ?? `Coinbase ${currency} account`,
          type: accountType(optionalString(item.type)),
          currency,
          isDemo: false,
          status: accountStatus(item),
        });
      }
      if (response.has_next !== true || typeof response.cursor !== 'string' || seen.has(response.cursor)) break;
      seen.add(response.cursor);
      cursor = response.cursor;
    }
    return output;
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const { account, currency } = await fetchAccount(
      context.http,
      credentials,
      accountId,
      context.clock,
    );
    const available = optionalDecimalValue(account.available_balance?.value) ?? '0';
    const hold = optionalDecimalValue(account.hold?.value) ?? '0';
    const cash = addDecimals(available, hold);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: account.available_balance?.currency ?? currency,
        cash,
        buyingPower: available,
        marketValue: null,
        totalValue: null,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash:
            account.hold?.value === undefined
              ? 'Derived from available_balance.value; Coinbase did not return hold.'
              : 'Derived as available_balance.value + hold.value.',
          buyingPower: 'Coinbase reports available_balance; it is used as buyingPower for spot accounts.',
          marketValue: 'Coinbase account balances are asset quantities, not a fiat market value.',
          totalValue: 'Coinbase does not report a fiat total value on the account endpoint.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const { account, currency } = await fetchAccount(
      context.http,
      credentials,
      accountId,
      context.clock,
    );
    const available = optionalDecimalValue(account.available_balance?.value) ?? '0';
    const hold = optionalDecimalValue(account.hold?.value) ?? '0';
    const total = addDecimals(available, hold);
    if (Number(total) === 0) return [];
    const typeText = optionalString(account.type)?.toUpperCase() ?? '';
    const assetClass: AssetClass = typeText.includes('CRYPTO') || typeText.includes('VAULT')
      ? 'crypto'
      : typeText.includes('FIAT')
        ? 'other'
        : 'other';
    const quantity = absDecimal(total);
    return [
      {
        id: `${accountId}:${currency}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: currency,
        name: optionalString(account.name),
        assetClass,
        currency: account.available_balance?.currency ?? currency,
        quantity,
        side: total.trim().startsWith('-') ? 'short' : 'long',
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: context.clock().toISOString(),
        fieldNotes: notes({
          name: optionalString(account.name) === null ? 'Coinbase did not return an account name.' : undefined,
          assetClass:
            assetClass === 'other' ? 'Coinbase account type does not identify this balance as crypto.' : undefined,
          currency: 'The account balance is in asset units; no fiat quote price is returned by this endpoint.',
          price: 'Coinbase account endpoints do not return a price per unit.',
          averagePrice: 'Coinbase account endpoints do not return an average cost.',
          costBasis: 'Coinbase account endpoints do not return a cost basis.',
          marketValue: 'Coinbase account endpoints do not return a fiat market value.',
          unrealizedPnl: 'Coinbase account endpoints do not return unrealized profit and loss.',
        }),
      },
    ];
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
    let nextPath: string | null = `/v2/accounts/${encodeURIComponent(accountId)}/transactions?limit=100`;

    for (let page = 0; page < maxPages && nextPath !== null; page += 1) {
      const response = await coinbaseGet<Record<string, unknown>>(
        context.http,
        credentials,
        nextPath,
        context.clock,
      );
      for (const item of arrayAtKey(response, 'data')) {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        const id = requireString(BROKER_ID, row.id, 'transaction.id');
        const rawType = optionalString(row.type);
        const type = transactionTypeFromCoinbase(rawType);
        const amountRecord = nestedRecord(row, 'amount');
        const nativeRecord = nestedRecord(row, 'native_amount');
        const currency = optionalString(amountRecord?.currency) ?? 'USD';
        const rawQuantity = optionalDecimalValue(amountRecord?.amount);
        const quantity = rawQuantity === null ? null : absDecimal(rawQuantity);
        const nativeAmount = optionalDecimalValue(nativeRecord?.amount);
        const amount =
          nativeAmount === null
            ? null
            : type === 'buy' || type === 'withdrawal' || type === 'fee'
              ? subtractDecimals('0', absDecimal(nativeAmount))
              : absDecimal(nativeAmount);
        const price: string | null = null;
        const tradeDate = requireIsoTimestamp(BROKER_ID, row.created_at, 'transaction.created_at');
        const symbol = quantity === null ? null : currency;
        const description = optionalString(row.description) ?? optionalString(row.details) ?? `Coinbase ${rawType ?? 'transaction'}`;
        const settlementDate = optionalIsoTimestamp(BROKER_ID, row.updated_at, 'transaction.updated_at');
        output.push({
          id: `coinbase-${id}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: transactionStatusFromCoinbase(optionalString(row.status)),
          symbol: type === 'buy' || type === 'sell' ? symbol : null,
          name: null,
          currency,
          quantity: type === 'buy' || type === 'sell' ? quantity : null,
          price: type === 'buy' || type === 'sell' ? price : null,
          costBasis: null,
          amount,
          fee: null,
          tradeDate,
          settlementDate,
          description,
          fieldNotes: notes({
            symbol: symbol === null ? 'Coinbase transaction did not include an asset amount.' : undefined,
            name: 'Coinbase transactions do not include an instrument name.',
            quantity: quantity === null ? 'Coinbase transaction did not include amount.amount.' : 'Reported amount.amount as an absolute value.',
            price: 'Coinbase transaction payloads do not include a unit price; amount and native_amount are reported separately.',
            costBasis: 'Coinbase transactions do not report cost basis.',
            amount:
              nativeAmount === null
                ? 'Coinbase transaction did not include native_amount.amount.'
                : 'Derived from native_amount.amount, signed by transaction type.',
            fee: 'Coinbase transaction payloads do not include a separate fee in this mapping.',
            settlementDate: settlementDate === null ? 'Coinbase transaction did not include updated_at.' : 'Reported updated_at.',
            type:
              type === 'other' && rawType !== null
                ? `Coinbase transaction type ${rawType} is not mapped to a more specific type.`
                : undefined,
          }),
        });
      }
      const pagination = nestedRecord(response, 'pagination');
      const nextUri = optionalString(pagination?.next_uri);
      nextPath = nextUri === null ? null : new URL(nextUri, BASE_URL).pathname + new URL(nextUri, BASE_URL).search;
    }

    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async getOrders(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    const credentials = normalizeCredentials(context.credentials);
    const { account, currency } = await fetchAccount(
      context.http,
      credentials,
      accountId,
      context.clock,
    );
    const parsed = parseOrderQuery(query, context.clock());
    const orders: Order[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < parsed.maxPages; page += 1) {
      const queryParts = ['limit=100'];
      if (cursor !== undefined) queryParts.push(`cursor=${encodeURIComponent(cursor)}`);
      if (parsed.range.fromMs !== null) {
        queryParts.push(`start_date=${encodeURIComponent(new Date(parsed.range.fromMs).toISOString())}`);
      }
      if (parsed.range.toMs !== null) {
        queryParts.push(`end_date=${encodeURIComponent(new Date(parsed.range.toMs).toISOString())}`);
      }
      const response = await coinbaseGet<Record<string, unknown>>(
        context.http,
        credentials,
        `${BROKERAGE_PATH}/orders/historical/batch?${queryParts.join('&')}`,
        context.clock,
      );
      for (const item of arrayAtKey(response, 'orders')) {
        const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
        const productId = requireString(BROKER_ID, row.product_id, 'order.product_id');
        const baseCurrency = productId.split('-')[0] ?? productId;
        if (baseCurrency !== account.currency && baseCurrency !== currency) continue;
        const id = requireString(BROKER_ID, row.order_id, 'order.order_id');
        const sideRaw = optionalString(row.side)?.toUpperCase();
        const side: OrderSide = sideRaw === 'SELL' ? 'sell' : 'buy';
        const configuration =
          typeof row.order_configuration === 'object' && row.order_configuration !== null
            ? (row.order_configuration as Record<string, unknown>)
            : {};
        const configKey = Object.keys(configuration)[0] ?? null;
        const config = configKey === null ? null : nestedRecord(row.order_configuration, configKey);
        const type = orderTypeFromCoinbase(configKey);
        const rawStatus = optionalString(row.status);
        const status = orderStatusFromCoinbase(rawStatus);
        const rawTif = optionalString(row.time_in_force) ?? configKey;
        const tif = timeInForceFromCoinbase(rawTif);
        const quantity = optionalDecimalValue(config?.base_size) ?? optionalDecimalValue(config?.quote_size);
        const filledQuantity = optionalDecimalValue(row.filled_size);
        const limitPrice = optionalDecimalValue(config?.limit_price);
        const stopPrice =
          optionalDecimalValue(config?.stop_price) ?? optionalDecimalValue(config?.stop_trigger_price);
        const averageFillPrice = optionalDecimalValue(row.average_filled_price);
        const quoteCurrency = productId.split('-')[1] ?? 'USD';
        const createdAt = requireIsoTimestamp(BROKER_ID, row.created_time, 'order.created_time');
        const updatedAt = optionalIsoTimestamp(BROKER_ID, row.last_fill_time, 'order.last_fill_time');
        const leg: OrderLeg = {
          symbol: productId,
          name: null,
          assetClass: 'crypto',
          side,
          quantity,
          filledQuantity,
          averageFillPrice,
          status,
        };
        orders.push({
          id,
          accountId,
          brokerId: BROKER_ID,
          symbol: productId,
          name: null,
          assetClass: 'crypto',
          side,
          type,
          status,
          timeInForce: tif,
          currency: quoteCurrency,
          quantity,
          filledQuantity,
          limitPrice,
          stopPrice,
          triggerPrice: null,
          averageFillPrice,
          fee: optionalDecimalValue(row.total_fees),
          createdAt,
          updatedAt,
          submittedAt: createdAt,
          filledAt: status === 'filled' ? updatedAt ?? createdAt : null,
          cancelledAt: status === 'cancelled' ? updatedAt : null,
          expiresAt: null,
          description: `Coinbase ${type} ${side} order for ${productId}`,
          legs: [leg],
          fieldNotes: notes({
            name: 'Coinbase orders do not include an instrument name.',
            currency: `Derived from product_id ${productId}; the quote currency is used.`,
            quantity:
              quantity === null ? 'Order configuration did not include base_size or quote_size.' : 'Reported base_size or quote_size.',
            filledQuantity: filledQuantity === null ? 'Coinbase order did not include filled_size.' : 'Reported filled_size.',
            limitPrice: limitPrice === null ? 'Order configuration did not include limit_price.' : 'Reported limit_price.',
            stopPrice: stopPrice === null ? 'Order configuration did not include a stop price.' : 'Reported stop price.',
            triggerPrice: 'Coinbase order configuration does not expose a separate trigger price in this mapping.',
            averageFillPrice:
              averageFillPrice === null ? 'Coinbase order did not include average_filled_price.' : 'Reported average_filled_price.',
            fee: row.total_fees === undefined ? 'Coinbase order did not include total_fees.' : 'Reported total_fees.',
            updatedAt:
              updatedAt === null ? 'Coinbase order did not include last_fill_time; created_time is used.' : 'Reported last_fill_time.',
            filledAt: status === 'filled' ? 'The last fill or creation time is used as filledAt.' : 'Order is not filled.',
            cancelledAt: status === 'cancelled' ? 'The last fill time is used as cancelledAt when present.' : 'Order is not cancelled.',
            expiresAt: 'Coinbase order payloads do not include an expiry timestamp in this mapping.',
            timeInForce:
              tif === 'other' && rawTif !== null
                ? `Coinbase time-in-force ${rawTif} is not mapped to a normalized value.`
                : undefined,
            type:
              type === 'other' && configKey !== null
                ? `Coinbase order configuration ${configKey} is not mapped to a more specific order type.`
                : undefined,
            status:
              status === 'unknown' && rawStatus !== null
                ? `Coinbase order status ${rawStatus} is not mapped to a normalized status.`
                : undefined,
          }),
        });
      }
      if (response.has_next !== true || typeof response.cursor !== 'string' || seen.has(response.cursor)) break;
      seen.add(response.cursor);
      cursor = response.cursor;
    }
    return filterOrders(orders, parsed);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Coinbase CDP API keys are deleted by the user in CDP portal.
  }
}
