import { createHmac } from 'node:crypto';
import { absDecimal, subtractDecimals } from '../../core/decimal.js';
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
  normalizeLimit,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireIsoTimestamp,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'COINSPOT';
const BASE_URL = 'https://www.coinspot.com.au/api/v2/ro';

type CoinspotCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): CoinspotCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'CoinSpot credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function coinspotPost<T>(
  http: ConnectorContext['http'],
  credentials: CoinspotCredentials,
  path: string,
  clock: () => Date,
): Promise<T> {
  const body = JSON.stringify({ nonce: clock().getTime() });
  const signature = createHmac('sha512', credentials.apiSecret).update(body).digest('hex');
  const response = await requestJson<{ status?: string; message?: string } & T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      method: 'POST',
      headers: { key: credentials.apiKey, sign: signature, 'content-type': 'application/json' },
      body,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  if (response.status !== undefined && response.status !== 'ok') {
    throw new OpenBrokerError('BROKER_ERROR', optionalString(response.message) ?? 'CoinSpot rejected the request.', {
      brokerId: BROKER_ID,
    });
  }
  return response as T;
}

/** CoinSpot read-only API v2 connector. Uses a read-only API key from account settings. */
export class CoinspotConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'CoinSpot',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.coinspot.com.au/v2/api',
    icon: 'assets/icons/COINSPOT.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'CoinSpot uses a read-only API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await coinspotPost(request.http, credentials, '/my/balances', request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'coinspot-main', brokerId: BROKER_ID, name: 'CoinSpot account', type: 'crypto', currency: 'AUD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await coinspotPost<{ balances?: unknown }>(context.http, credentials, '/my/balances', context.clock);
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const entry of asArray(response.balances)) {
      if (typeof entry !== 'object' || entry === null) continue;
      for (const [coin, raw] of Object.entries(entry as Record<string, unknown>)) {
        if (typeof raw !== 'object' || raw === null) continue;
        const row = raw as Record<string, unknown>;
        const balance = optionalDecimalValue(row.balance) ?? '0';
        if (Number(balance) === 0) continue;
        const audValue = optionalDecimalValue(row.audbalance);
        const rate = optionalDecimalValue(row.rate);
        output.push({
          accountId,
          brokerId: BROKER_ID,
          currency: coin.toUpperCase(),
          cash: balance,
          buyingPower: balance,
          marketValue: coin.toUpperCase() === 'AUD' ? null : audValue,
          totalValue: audValue ?? balance,
          updatedAt: now,
          fieldNotes: notes({
            cash: 'Reported balance in coin units (AUD cash for the AUD row).',
            buyingPower: 'Reported balance; the balances endpoint returns total balance.',
            marketValue: 'Reported audbalance converted at the reported rate; null for AUD cash.',
            totalValue: 'Reported audbalance (AUD value) when present, otherwise the coin balance.',
            price: rate === null ? undefined : 'Reported rate in AUD per coin.',
          }),
        });
      }
    }
    return output;
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await coinspotPost<{ balances?: unknown }>(context.http, credentials, '/my/balances', context.clock);
    const now = context.clock().toISOString();
    const output: Position[] = [];
    for (const entry of asArray(response.balances)) {
      if (typeof entry !== 'object' || entry === null) continue;
      for (const [coin, raw] of Object.entries(entry as Record<string, unknown>)) {
        if (coin.toUpperCase() === 'AUD') continue;
        if (typeof raw !== 'object' || raw === null) continue;
        const row = raw as Record<string, unknown>;
        const balance = optionalDecimalValue(row.balance) ?? '0';
        if (Number(balance) === 0) continue;
        output.push({
          id: `${accountId}:${coin.toUpperCase()}`,
          accountId,
          brokerId: BROKER_ID,
          symbol: coin.toUpperCase(),
          name: coin.toUpperCase(),
          assetClass: 'crypto',
          currency: 'AUD',
          quantity: absDecimal(balance),
          side: 'long',
          price: optionalDecimalValue(row.rate),
          averagePrice: null,
          costBasis: null,
          marketValue: optionalDecimalValue(row.audbalance),
          unrealizedPnl: null,
          asOf: now,
          fieldNotes: notes({
            currency: 'CoinSpot reports coin balances with an AUD value.',
            price: 'Reported rate in AUD per coin.',
            averagePrice: 'CoinSpot balances endpoint does not return an average cost.',
            costBasis: 'CoinSpot balances endpoint does not return cost basis.',
            marketValue: 'Reported audbalance.',
            unrealizedPnl: 'CoinSpot balances endpoint does not return unrealized profit and loss.',
          }),
        });
      }
    }
    return output;
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const response = await coinspotPost<{ transactions?: unknown }>(context.http, credentials, '/my/transactions', context.clock);
    const output: Transaction[] = [];
    for (const row of asArray(response.transactions) as Array<Record<string, unknown>>) {
      if (typeof row !== 'object' || row === null) continue;
      const id = optionalString(row.id === undefined ? undefined : String(row.id)) ?? `${output.length}`;
      const coin = (optionalString(row.coin) ?? 'AUD').toUpperCase();
      const isDeposit = row.deposit === true || (optionalString(row.type) ?? '').toLowerCase().includes('deposit');
      const amount = optionalDecimalValue(row.amount);
      const tradeDate = requireIsoTimestamp(BROKER_ID, row.datetime ?? row.created_at, 'transaction.datetime');
      output.push({
        id: `coinspot-tx-${id}`,
        accountId,
        brokerId: BROKER_ID,
        type: isDeposit ? 'deposit' : 'withdrawal',
        status: 'settled',
        symbol: null,
        name: coin,
        currency: coin,
        quantity: null,
        price: null,
        costBasis: null,
        amount: amount === null ? null : isDeposit ? absDecimal(amount) : subtractDecimals('0', absDecimal(amount)),
        fee: optionalDecimalValue(row.fee),
        tradeDate,
        settlementDate: null,
        description: `CoinSpot ${isDeposit ? 'deposit' : 'withdrawal'} ${coin}`,
        fieldNotes: notes({
          type: 'Mapped from the transaction deposit flag; false maps to withdrawal.',
          symbol: 'CoinSpot transaction rows are coin ledger entries and have no security symbol.',
          quantity: 'CoinSpot transaction rows report a coin amount, not a unit quantity.',
          price: 'CoinSpot transaction rows do not report a price per unit.',
          costBasis: 'CoinSpot transaction rows do not report cost basis.',
          amount: 'Reported amount, positive for deposits and negative for withdrawals.',
          fee: 'Reported fee.',
          settlementDate: 'CoinSpot transaction rows do not report a settlement date.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // CoinSpot API keys are deleted by the user in account settings.
  }
}
