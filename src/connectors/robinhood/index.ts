import { createPrivateKey, sign } from 'node:crypto';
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
  isoFromUnix,
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'ROBINHOOD_CRYPTO';
const BASE_URL = 'https://trading.robinhood.com';
const FIAT = new Set(['USD', 'USDC', 'USDT']);

type RobinhoodCredentials = { apiKey: string; privateKey: string };

function loadPrivateKey(raw: string) {
  const text = raw.replace(/\\n/g, '\n').trim();
  try {
    if (text.includes('BEGIN')) return createPrivateKey(text);
    const seed = Buffer.from(text, 'base64');
    if (seed.length !== 32) throw new Error('seed length');
    const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
    return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  } catch {
    throw new OpenBrokerError('INVALID_INPUT', 'Robinhood privateKey must be an Ed25519 PEM key or a base64 32-byte seed.', { brokerId: BROKER_ID });
  }
}

function normalizeCredentials(input: Credentials): RobinhoodCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const privateKey = typeof input.privateKey === 'string' ? input.privateKey.trim() : '';
  if (apiKey.length === 0 || privateKey.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Robinhood credentials require apiKey and privateKey (Ed25519).', { brokerId: BROKER_ID });
  }
  return { apiKey, privateKey };
}

async function robinhoodGet<T>(
  http: ConnectorContext['http'],
  credentials: RobinhoodCredentials,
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
  const fullPath = `${path}${queryString.length > 0 ? `?${queryString}` : ''}`;
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const message = `${credentials.apiKey}${timestamp}${fullPath}GET`;
  const signature = sign(null, Buffer.from(message, 'utf8'), loadPrivateKey(credentials.privateKey)).toString('base64');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${fullPath}`,
      headers: {
        'x-api-key': credentials.apiKey,
        'x-timestamp': timestamp,
        'x-signature': signature,
      },
    },
    BROKER_ID,
    [credentials.apiKey, credentials.privateKey, signature],
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function rowsOf(response: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(response)) return response as Array<Record<string, unknown>>;
  const record = asRecord(response);
  return asArray(record.results ?? record.data).filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
}

function mapSide(value: string | null): TransactionType {
  const text = (value ?? '').toLowerCase();
  if (text.includes('buy') || text === 'bid') return 'buy';
  if (text.includes('sell') || text === 'ask') return 'sell';
  return 'other';
}

/** Robinhood Crypto Trading API connector, read only. Uses a self-serve API key and an Ed25519 key pair. */
export class RobinhoodCryptoConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Robinhood Crypto',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.robinhood.com/crypto/trading',
    icon: 'assets/icons/ROBINHOOD_CRYPTO.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Robinhood Crypto uses an API key and an Ed25519 key pair.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const accounts = rowsOf(await robinhoodGet(request.http, credentials, '/api/v2/crypto/trading/accounts/', undefined, request.clock()));
    return { status: 'connected', credentials: request.auth.credentials, accountCount: Math.max(accounts.length, 1) };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const accounts = rowsOf(await robinhoodGet(context.http, credentials, '/api/v2/crypto/trading/accounts/', undefined, context.clock()));
    const output = accounts.map((row) => {
      const id = requireString(BROKER_ID, row.account_number, 'account.account_number');
      return {
        id,
        brokerId: BROKER_ID,
        name: `Robinhood Crypto account ${id}`,
        type: 'crypto' as const,
        currency: optionalString(row.buying_power_currency) ?? 'USD',
        isDemo: false,
        status: 'active' as const,
      };
    });
    if (output.length > 0) return output;
    return [{ id: 'robinhood-main', brokerId: BROKER_ID, name: 'Robinhood Crypto account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const accounts = rowsOf(await robinhoodGet(context.http, credentials, '/api/v2/crypto/trading/accounts/', undefined, context.clock()));
    const account = accounts.find((row) => optionalString(row.account_number) === accountId) ?? accounts[0];
    if (account === undefined) {
      throw new OpenBrokerError('NOT_FOUND', 'Robinhood Crypto account was not found.', { brokerId: BROKER_ID });
    }
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: optionalString(account.buying_power_currency) ?? 'USD',
        cash: optionalDecimalValue(account.buying_power) ?? '0',
        buyingPower: optionalDecimalValue(account.buying_power),
        marketValue: null,
        totalValue: null,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Reported buying_power for the crypto account.',
          buyingPower: optionalDecimalValue(account.buying_power) === null ? 'Robinhood did not return buying_power.' : 'Reported buying_power.',
          marketValue: 'Robinhood accounts endpoint does not return the market value of crypto holdings.',
          totalValue: 'Robinhood accounts endpoint does not return a total portfolio value.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await robinhoodGet(
      context.http,
      credentials,
      '/api/v2/crypto/trading/holdings/',
      { account_number: accountId },
      context.clock(),
    );
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const row of rowsOf(response)) {
      const asset = optionalString(row.asset_code);
      if (asset === null) continue;
      const quantityRaw = optionalDecimalValue(row.total_quantity) ?? '0';
      if (Number(quantityRaw) === 0) continue;
      positions.push({
        id: `${accountId}:${asset.toUpperCase()}`,
        accountId,
        brokerId: BROKER_ID,
        symbol: asset.toUpperCase(),
        name: asset.toUpperCase(),
        assetClass: 'crypto',
        currency: 'USD',
        quantity: absDecimal(quantityRaw),
        side: 'long',
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Robinhood holdings do not give a quote currency per asset; USD is the default label.',
          price: 'Robinhood holdings endpoint does not return a price per unit.',
          averagePrice: 'Robinhood holdings endpoint does not return an average cost.',
          costBasis: 'Robinhood holdings endpoint does not return cost basis.',
          marketValue: 'Robinhood holdings endpoint does not return a market value.',
          unrealizedPnl: 'Robinhood holdings endpoint does not return unrealized profit and loss.',
        }),
      });
    }
    return positions;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await robinhoodGet(
      context.http,
      credentials,
      '/api/v2/crypto/trading/orders/',
      { account_number: accountId },
      context.clock(),
    );
    const output: Transaction[] = [];
    for (const order of rowsOf(response)) {
      const orderId = optionalString(order.id === undefined ? undefined : String(order.id)) ?? optionalString(order.client_order_id);
      if (orderId === null) continue;
      const symbol = optionalString(order.symbol) ?? optionalString(order.asset_code);
      const side = mapSide(optionalString(order.side));
      const executions = asArray(order.executions).filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
      const filledQty = optionalDecimalValue(order.filled_asset_quantity);
      if (executions.length === 0) {
        const avgPrice = optionalDecimalValue(order.average_price) ?? optionalDecimalValue(order.price);
        const rawTime = order.updated_at ?? order.created_at;
        const tradeDate = isoFromUnix(rawTime, 'ms') ?? requireIsoTimestamp(BROKER_ID, rawTime, 'order.created_at');
        const gross = avgPrice !== null && filledQty !== null ? multiplyDecimals(avgPrice, absDecimal(filledQty)) : null;
        output.push({
          id: `robinhood-${orderId}`,
          accountId,
          brokerId: BROKER_ID,
          type: side,
          status: optionalString(order.state)?.toLowerCase() === 'filled' ? 'settled' : 'pending',
          symbol,
          name: symbol,
          currency: 'USD',
          quantity: filledQty === null ? null : absDecimal(filledQty),
          price: avgPrice,
          costBasis: null,
          amount: gross === null ? null : side === 'sell' ? gross : subtractDecimals('0', gross),
          fee: optionalDecimalValue(order.fee),
          tradeDate,
          settlementDate: null,
          description: `Robinhood Crypto ${side} ${symbol ?? 'order'}`,
          fieldNotes: notes({
            currency: 'Robinhood Crypto order amounts are in USD.',
            costBasis: 'Robinhood Crypto orders do not report cost basis.',
            amount: 'Derived as average price × filled quantity, signed by side.',
            settlementDate: 'Robinhood Crypto trades settle immediately.',
          }),
        });
        continue;
      }
      for (const [index, execution] of executions.entries()) {
        const execId = optionalString(execution.id === undefined ? undefined : String(execution.id)) ?? `${orderId}-${index}`;
        const price = optionalDecimalValue(execution.effective_price) ?? optionalDecimalValue(order.average_price);
        const quantity = optionalDecimalValue(execution.quantity) ?? filledQty;
        const rawTime = execution.timestamp ?? order.updated_at ?? order.created_at;
        const tradeDate = isoFromUnix(rawTime, 'ms') ?? requireIsoTimestamp(BROKER_ID, rawTime, 'execution.timestamp');
        const gross = price !== null && quantity !== null ? multiplyDecimals(price, absDecimal(quantity)) : null;
        output.push({
          id: `robinhood-${orderId}-${execId}`,
          accountId,
          brokerId: BROKER_ID,
          type: side,
          status: 'settled',
          symbol,
          name: symbol,
          currency: 'USD',
          quantity: quantity === null ? null : absDecimal(quantity),
          price,
          costBasis: null,
          amount: gross === null ? null : side === 'sell' ? gross : subtractDecimals('0', gross),
          fee: null,
          tradeDate,
          settlementDate: null,
          description: `Robinhood Crypto ${side} ${symbol ?? 'order'}`,
          fieldNotes: notes({
            currency: 'Robinhood Crypto order amounts are in USD.',
            costBasis: 'Robinhood Crypto orders do not report cost basis.',
            amount: 'Derived as effective price × execution quantity, signed by side.',
            settlementDate: 'Robinhood Crypto trades settle immediately.',
          }),
        });
      }
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Robinhood API credentials are revoked by the user in crypto account settings.
  }
}
