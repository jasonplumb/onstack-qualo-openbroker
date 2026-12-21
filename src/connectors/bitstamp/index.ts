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
  requireIsoTimestamp,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'BITSTAMP';
const BASE_URL = 'https://www.bitstamp.net';

type BitstampCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): BitstampCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Bitstamp credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

async function bitstampPost<T>(
  http: ConnectorContext['http'],
  credentials: BitstampCredentials,
  path: string,
  params: Record<string, string | number | undefined>,
  clock: () => Date,
): Promise<T> {
  const nonce = String(clock().getTime());
  const signature = createHmac('sha256', credentials.apiSecret)
    .update(`${nonce}${credentials.apiKey}`)
    .digest('hex')
    .toUpperCase();
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) form.append(key, String(value));
  }
  return requestJson<T>(
    http,
    {
      url: `${BASE_URL}${path}`,
      method: 'POST',
      headers: {
        'X-Auth': `BITSTAMP ${credentials.apiKey}`,
        'X-Auth-Signature': signature,
        'X-Auth-Nonce': nonce,
        'X-Auth-Timestamp': nonce,
        'X-Auth-Version': '2.0',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
}

/** Bitstamp REST API v2 connector, read only. Uses a user API key with read permission. */
export class BitstampConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Bitstamp',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://www.bitstamp.net/api/',
    icon: 'assets/icons/BITSTAMP.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Bitstamp uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await bitstampPost(request.http, credentials, '/api/v2/account_balances/', {}, request.clock);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'bitstamp-main', brokerId: BROKER_ID, name: 'Bitstamp account', type: 'crypto', currency: 'USD', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const rows = await bitstampPost<unknown>(
      context.http,
      credentials,
      '/api/v2/account_balances/',
      {},
      context.clock,
    );
    const now = context.clock().toISOString();
    return (asArray(rows) as Array<Record<string, unknown>>)
      .filter((row) => Number(optionalDecimalValue(row.total) ?? '0') !== 0)
      .map((row) => {
        const total = optionalDecimalValue(row.total) ?? '0';
        const available = optionalDecimalValue(row.available) ?? '0';
        return {
          accountId,
          brokerId: BROKER_ID,
          currency: requireString(BROKER_ID, row.currency, 'balance.currency'),
          cash: total,
          buyingPower: available,
          marketValue: null,
          totalValue: null,
          updatedAt: now,
          fieldNotes: notes({
            cash: 'Reported total balance in asset units.',
            buyingPower: 'Reported available balance.',
            marketValue: 'Bitstamp balances are asset quantities without a quote-currency market value.',
            totalValue: 'Bitstamp balances do not return a total account value.',
          }),
        };
      });
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const balances = await this.getBalances(context, accountId);
    const now = context.clock().toISOString();
    return balances.map((balance) => ({
      id: `${accountId}:${balance.currency}`,
      accountId,
      brokerId: BROKER_ID,
      symbol: balance.currency,
      name: balance.currency,
      assetClass: 'crypto' as const,
      currency: balance.currency,
      quantity: absDecimal(balance.cash),
      side: 'long' as const,
      price: null,
      averagePrice: null,
      costBasis: null,
      marketValue: null,
      unrealizedPnl: null,
      asOf: now,
      fieldNotes: notes({
        currency: 'Bitstamp returns spot asset quantities; the asset itself is used as currency.',
        price: 'Bitstamp balance endpoint does not return a price per unit.',
        averagePrice: 'Bitstamp balance endpoint does not return an average cost.',
        costBasis: 'Bitstamp balance endpoint does not return cost basis.',
        marketValue: 'Bitstamp balance endpoint does not return a quote-currency market value.',
        unrealizedPnl: 'Bitstamp balance endpoint does not return unrealized profit and loss.',
      }),
    }));
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const output: Transaction[] = [];
    let offset = 0;
    for (let page = 0; page < 5; page += 1) {
      const rows = await bitstampPost<unknown>(
        context.http,
        credentials,
        '/api/v2/user_transactions/',
        {
          limit: 100,
          offset,
          sort: 'desc',
          since: range.fromMs === null ? undefined : Math.floor(range.fromMs / 1000),
        },
        context.clock,
      );
      const list = asArray(rows) as Array<Record<string, unknown>>;
      for (const row of list) {
        const id = requireString(BROKER_ID, row.id === undefined ? undefined : String(row.id), 'transaction.id');
        const rawType = optionalString(row.type) ?? '';
        const currency = requireString(BROKER_ID, row.currency, 'transaction.currency');
        const amountAsset = optionalDecimalValue(row.amount);
        const usdValue = optionalDecimalValue(row.usd);
        const tradeDate =
          isoFromUnix(row.datetime, 's') ??
          requireIsoTimestamp(BROKER_ID, row.datetime, 'transaction.datetime');
        const isTrade = rawType === '2';
        const isDeposit = rawType === '0';
        let type: Transaction['type'] = 'transfer';
        if (isTrade) type = amountAsset !== null && amountAsset.startsWith('-') ? 'sell' : 'buy';
        else if (isDeposit) type = 'deposit';
        else if (rawType === '1') type = 'withdrawal';
        let signedAmount: string | null = null;
        if (usdValue !== null) {
          signedAmount = isTrade
            ? amountAsset !== null && amountAsset.startsWith('-') ? absDecimal(usdValue) : subtractDecimals('0', absDecimal(usdValue))
            : isDeposit
              ? absDecimal(usdValue)
              : subtractDecimals('0', absDecimal(usdValue));
        }
        output.push({
          id: `bitstamp-tx-${id}`,
          accountId,
          brokerId: BROKER_ID,
          type,
          status: 'settled',
          symbol: currency,
          name: currency,
          currency,
          quantity: amountAsset === null ? null : absDecimal(amountAsset),
          price: null,
          costBasis: null,
          amount: signedAmount,
          fee: optionalDecimalValue(row.fee),
          tradeDate,
          settlementDate: null,
          description: `Bitstamp ${type} ${currency}`,
          fieldNotes: notes({
            price: 'Bitstamp user transactions do not report a unit price.',
            costBasis: 'Bitstamp user transactions do not report cost basis.',
            amount: 'Derived from the reported USD value, signed by flow direction.',
            settlementDate: 'Bitstamp user transactions do not report a settlement date.',
          }),
        });
      }
      if (list.length < 100) break;
      offset += list.length;
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Bitstamp API keys are deleted by the user in Account > API Access.
  }
}
