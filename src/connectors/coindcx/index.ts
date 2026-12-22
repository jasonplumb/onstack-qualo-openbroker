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
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'COINDCX';
const BASE_URL = 'https://api.coindcx.com';
const FIAT = new Set(['INR', 'USDT', 'USDC', 'BUSD', 'USD']);

type CoindcxCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): CoindcxCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'CoinDCX credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function coindcxPost<T>(
  http: ConnectorContext['http'],
  credentials: CoindcxCredentials,
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  const serialized = JSON.stringify(body);
  const signature = createHmac('sha256', credentials.apiSecret).update(serialized).digest('hex');
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      method: 'POST',
      headers: {
        'X-AUTH-APIKEY': credentials.apiKey,
        'X-AUTH-SIGNATURE': signature,
        'content-type': 'application/json',
      },
      body: serialized,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

/** CoinDCX REST API connector, read only. Uses a self-serve API key and secret. */
export class CoindcxConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'CoinDCX',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://docs.coindcx.com/',
    icon: 'assets/icons/COINDCX.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'CoinDCX uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await coindcxPost(request.http, credentials, '/exchange/v1/users/balances', { timestamp: request.clock().getTime() });
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'coindcx-main', brokerId: BROKER_ID, name: 'CoinDCX account', type: 'crypto', currency: 'INR', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await coindcxPost<unknown>(context.http, credentials, '/exchange/v1/users/balances', {
      timestamp: context.clock().getTime(),
    });
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const currency = requireString(BROKER_ID, row.currency, 'balance.currency').toUpperCase();
      const balance = optionalDecimalValue(row.balance) ?? '0';
      const locked = optionalDecimalValue(row.locked_balance) ?? '0';
      if (Number(balance) === 0 && Number(locked) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash: balance,
        buyingPower: optionalDecimalValue(row.balance) ?? '0',
        marketValue: null,
        totalValue: balance,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported balance (usable amount).',
          buyingPower: 'Reported balance (usable amount); locked_balance is held by open orders.',
          marketValue: 'CoinDCX balances are asset quantities without a quote-currency market value.',
          totalValue: 'Reported balance (usable amount); locked_balance is reported separately.',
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
        currency: 'INR',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'CoinDCX balance rows do not give a quote currency per asset; INR is the default label.',
          price: 'CoinDCX balances endpoint does not return a price per unit.',
          averagePrice: 'CoinDCX balances endpoint does not return an average cost.',
          costBasis: 'CoinDCX balances endpoint does not return cost basis.',
          marketValue: 'CoinDCX balances endpoint does not return a market value.',
          unrealizedPnl: 'CoinDCX balances endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const now = context.clock().getTime();
    const rows = await coindcxPost<unknown>(context.http, credentials, '/exchange/v1/orders/trade_history', {
      from: range.fromMs ?? now - 30 * 86_400_000,
      to: range.toMs ?? now,
      limit: Math.min(limit, 100),
    });
    const output: Transaction[] = [];
    for (const row of asArray(rows) as Array<Record<string, unknown>>) {
      const id = optionalString(row.id === undefined ? undefined : String(row.id));
      if (id === null) continue;
      const symbol = optionalString(row.symbol) ?? 'UNKNOWN';
      const side = (optionalString(row.side) ?? '').toLowerCase();
      const isSell = side === 'sell';
      const quantity = absDecimal(optionalDecimalValue(row.quantity) ?? '0');
      const price = optionalDecimalValue(row.price);
      const gross = price === null ? null : multiplyDecimals(quantity, price);
      const tradeDate = isoFromUnix(row.timestamp, 'ms') ?? context.clock().toISOString();
      const quote = symbol.endsWith('INR') ? 'INR' : symbol.endsWith('USDT') ? 'USDT' : 'INR';
      output.push({
        id: `coindcx-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : side === 'buy' ? 'buy' : 'other',
        status: 'settled',
        symbol,
        name: symbol,
        currency: quote,
        quantity,
        price,
        costBasis: null,
        amount: gross === null ? null : isSell ? gross : subtractDecimals('0', gross),
        fee: optionalDecimalValue(row.fee_amount),
        tradeDate,
        settlementDate: null,
        description: `CoinDCX ${side || 'trade'} ${symbol}`,
        fieldNotes: notes({
          currency: 'Quote currency taken from the symbol suffix (INR or USDT); INR is the default label.',
          costBasis: 'CoinDCX trade history does not report cost basis.',
          amount: 'Derived as quantity × price, signed by side.',
          fee: 'Reported fee_amount.',
          settlementDate: 'CoinDCX spot trades settle immediately.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // CoinDCX API keys are deleted by the user on the website.
  }
}
