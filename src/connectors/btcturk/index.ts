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

const BROKER_ID = 'BTCTURK';
const BASE_URL = 'https://api.global.btcturk.com';
const FIAT = new Set(['TRY', 'USDT', 'USDC', 'EUR', 'USD']);

type BtcturkCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BtcturkCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'BtcTurk credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function btcturkGet<T>(
  http: ConnectorContext['http'],
  credentials: BtcturkCredentials,
  path: string,
  query: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T[]> {
  const stamp = String(clock().getTime());
  const secretKey = Buffer.from(credentials.apiSecret, 'base64');
  const signature = createHmac('sha256', secretKey).update(`${credentials.apiKey}${stamp}`).digest('base64');
  const response = await requestJson<{ success?: boolean; message?: string; data?: unknown }>(
    http,
    {
      url: `${BASE_URL}${path}`,
      headers: { 'X-PCK': credentials.apiKey, 'X-Stamp': stamp, 'X-Signature': signature },
      query,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, secretKey.toString('utf8'), signature],
  );
  if (response.success === false) {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.message) ?? 'BtcTurk rejected the request.', {
      brokerId: BROKER_ID,
    });
  }
  return asArray(response.data) as T[];
}

/** BtcTurk Global REST API connector, read only. Uses a self-serve API key and secret. */
export class BtcturkConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'BtcTurk',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://global.btcturk.com/apidoc/general-information',
    icon: 'assets/icons/BTCTURK.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'BtcTurk uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await btcturkGet(request.http, credentials, '/api/v1/users/balances', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'btcturk-main', brokerId: BROKER_ID, name: 'BtcTurk account', type: 'crypto', currency: 'TRY', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await btcturkGet<Record<string, unknown>>(context.http, credentials, '/api/v1/users/balances', {}, context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const row of rows) {
      const asset = requireString(BROKER_ID, row.asset, 'balance.asset').toUpperCase();
      const free = optionalDecimalValue(row.free) ?? '0';
      const locked = optionalDecimalValue(row.locked) ?? '0';
      if (Number(free) === 0 && Number(locked) === 0) continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency: asset,
        cash: free,
        buyingPower: free,
        marketValue: null,
        totalValue: null,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported free balance.',
          buyingPower: 'Reported free balance.',
          marketValue: 'BtcTurk balances endpoint does not return a market value.',
          totalValue: 'BtcTurk balances endpoint does not state a total balance field.',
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
        currency: 'TRY',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'BtcTurk balances do not give a quote currency per asset; TRY is the default label.',
          price: 'BtcTurk balances endpoint does not return a price per unit.',
          averagePrice: 'BtcTurk balances endpoint does not return an average cost.',
          costBasis: 'BtcTurk balances endpoint does not return cost basis.',
          marketValue: 'BtcTurk balances endpoint does not return a market value.',
          unrealizedPnl: 'BtcTurk balances endpoint does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const now = context.clock().getTime();
    const rows = await btcturkGet<Record<string, unknown>>(
      context.http,
      credentials,
      '/api/v1/users/transactions/trade',
      {
        startDate: range.fromMs ?? now - 30 * 86_400_000,
        endDate: range.toMs ?? now,
      },
      context.clock,
    );
    const output: Transaction[] = [];
    for (const row of rows) {
      const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'trade.id');
      const numerator = optionalString(row.numeratorSymbol) ?? 'UNKNOWN';
      const denominator = optionalString(row.denominatorSymbol) ?? 'TRY';
      const side = (optionalString(row.orderType) ?? '').toLowerCase();
      const isSell = side === 'sell';
      const quantity = absDecimal(optionalDecimalValue(row.amount) ?? '0');
      const price = optionalDecimalValue(row.price);
      const gross = price === null ? null : multiplyDecimals(quantity, price);
      const tradeDate = isoFromUnix(row.timestamp, 'ms') ?? context.clock().toISOString();
      output.push({
        id: `btcturk-trade-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isSell ? 'sell' : side === 'buy' ? 'buy' : 'other',
        status: 'settled',
        symbol: `${numerator}/${denominator}`,
        name: `${numerator}/${denominator}`,
        currency: denominator.toUpperCase(),
        quantity,
        price,
        costBasis: null,
        amount: gross === null ? null : isSell ? gross : subtractDecimals('0', gross),
        fee: row.fee === undefined ? null : absDecimal(optionalDecimalValue(row.fee) ?? '0'),
        tradeDate,
        settlementDate: null,
        description: `BtcTurk ${side || 'trade'} ${numerator}/${denominator}`,
        fieldNotes: notes({
          currency: 'Denominator symbol of the trade pair.',
          costBasis: 'BtcTurk trade transactions do not report cost basis.',
          amount: 'Derived as amount × price, signed by side.',
          fee: 'Reported fee, as an absolute amount.',
          settlementDate: 'BtcTurk spot trades settle immediately.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // BtcTurk API keys are managed by the user in the account API access page.
  }
}
