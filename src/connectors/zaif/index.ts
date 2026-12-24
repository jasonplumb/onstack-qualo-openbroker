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

const BROKER_ID = 'ZAIF';
const BASE_URL = 'https://api.zaif.jp/tapi';
const FIAT = new Set(['JPY', 'USD', 'EUR', 'USDT', 'USDC']);

type ZaifCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): ZaifCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Zaif credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  }
  return { apiKey, apiSecret };
}

async function zaifPost<T>(
  http: ConnectorContext['http'],
  credentials: ZaifCredentials,
  method: string,
  params: Record<string, string | number | undefined>,
  now: Date = new Date(),
): Promise<T> {
  const form = new URLSearchParams();
  form.append('nonce', String(now.getTime()));
  form.append('method', method);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    form.append(key, String(value));
  }
  const body = form.toString();
  const signature = createHmac('sha512', credentials.apiSecret).update(body).digest('hex');
  const response = await requestJson<T>(
    http,
    {
      method: 'POST',
      url: BASE_URL,
      headers: { key: credentials.apiKey, sign: signature, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    },
    BROKER_ID,
    [credentials.apiKey, credentials.apiSecret, signature],
  );
  const record = response as Record<string, unknown> | null;
  if (record !== null && typeof record === 'object' && record.success !== 1) {
    throw new OpenBrokerError('BROKER_ERROR', 'Zaif returned an unsuccessful response.', { brokerId: BROKER_ID });
  }
  return ((record?.return ?? {}) as T);
}

/** Zaif REST API connector, read only. Self-serve API key from the Zaif API keys page. */
export class ZaifConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Zaif',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://zaif-api-document.readthedocs.io/ja/latest/TradingAPI.html',
    icon: 'assets/icons/ZAIF.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Zaif uses an API key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await zaifPost(request.http, credentials, 'get_info', {}, request.clock());
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [
      { id: 'zaif-main', brokerId: BROKER_ID, name: 'Zaif account', type: 'crypto', currency: 'JPY', isDemo: false, status: 'active' },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const response = await zaifPost<Record<string, unknown>>(context.http, credentials, 'get_info', {}, context.clock());
    const funds = (response.funds as Record<string, unknown> | null) ?? {};
    const deposit = (response.deposit as Record<string, unknown> | null) ?? {};
    const now = context.clock().toISOString();
    const output: Balance[] = [];
    for (const [rawCurrency, rawValue] of Object.entries(funds)) {
      const currency = rawCurrency.toUpperCase();
      const cash = optionalDecimalValue(rawValue) ?? '0';
      const buyingPower = optionalDecimalValue(deposit[rawCurrency]) ?? cash;
      if (cash === '0' && buyingPower === '0') continue;
      output.push({
        accountId,
        brokerId: BROKER_ID,
        currency,
        cash,
        buyingPower,
        marketValue: null,
        totalValue: buyingPower,
        updatedAt: now,
        fieldNotes: notes({
          cash: 'Reported funds balance, excluding open order holds.',
          buyingPower: 'Reported deposit balance (funds plus open order amounts) when present.',
          marketValue: 'Zaif get_info does not return a market value.',
          totalValue: 'Equal to the deposit balance.',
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
        currency: 'JPY',
        quantity: absDecimal(balance.cash),
        side: 'long' as const,
        price: null,
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: now,
        fieldNotes: notes({
          currency: 'Zaif get_info does not give a quote currency; JPY is the default label.',
          price: 'Zaif get_info does not return a unit price.',
          averagePrice: 'Zaif get_info does not return an average cost.',
          marketValue: 'Zaif get_info does not return a market value.',
          unrealizedPnl: 'Zaif get_info does not return unrealized profit and loss.',
        }),
      }));
  }

  async getTransactions(context: ConnectorContext, accountId: string, query?: TransactionQuery): Promise<Transaction[]> {
    const credentials = normalizeCredentials(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const range = parseQueryRange(query);
    const params: Record<string, string | number | undefined> = {
      count: Math.min(limit, 1000),
      order: 'DESC',
    };
    if (range.fromMs !== null) params.since = Math.floor(range.fromMs / 1000);
    if (range.toMs !== null) params.end = Math.floor(range.toMs / 1000);
    const response = await zaifPost<Record<string, unknown>>(context.http, credentials, 'trade_history', params, context.clock());
    const output: Transaction[] = [];
    for (const [tradeKey, rawValue] of Object.entries(response ?? {})) {
      if (rawValue === null || typeof rawValue !== 'object') continue;
      const raw = rawValue as Record<string, unknown>;
      const createdAt = isoFromUnix(raw.timestamp, 's');
      if (createdAt === null) continue;
      const pair = requireString(BROKER_ID, raw.currency_pair, 'trade_history.currency_pair').toUpperCase();
      const symbol = pair.includes('_') ? pair.replace('_', '') : pair;
      const action = (optionalString(raw.your_action) ?? optionalString(raw.action) ?? '').toLowerCase();
      const isBuy = action === 'bid';
      const quantity = optionalDecimalValue(raw.amount);
      const price = optionalDecimalValue(raw.price);
      const notional = quantity !== null && price !== null ? multiplyDecimals(quantity, price) : null;
      output.push({
        id: `zaif-${tradeKey}`,
        accountId,
        brokerId: BROKER_ID,
        type: isBuy ? 'buy' : 'sell',
        status: 'settled',
        symbol,
        name: symbol,
        currency: pair.includes('_') ? (pair.split('_')[1] ?? 'JPY').toUpperCase() : 'JPY',
        quantity: quantity === null ? null : absDecimal(quantity),
        price,
        costBasis: null,
        amount: notional === null ? null : isBuy ? `-${absDecimal(notional)}` : absDecimal(notional),
        fee: optionalDecimalValue(raw.fee_amount) ?? optionalDecimalValue(raw.fee),
        tradeDate: createdAt,
        settlementDate: null,
        description: optionalString(raw.comment) ?? `Zaif ${isBuy ? 'buy' : 'sell'} ${symbol}`,
        fieldNotes: notes({
          id: 'The trade_history response key is used as the trade id.',
          type: 'Mapped from your_action; bid is buy, ask is sell.',
          amount: 'Buy trades are negative cash flow and sell trades are positive cash flow.',
          costBasis: 'Zaif trade history does not report cost basis.',
          settlementDate: 'Zaif trade history does not report a settlement date.',
          fee: 'Reported fee_amount, or fee when fee_amount is absent.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Zaif API keys are deleted by the user on the Zaif API keys page.
  }
}
