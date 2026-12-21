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
  TransactionType,
} from '../../core/types.js';
import {
  asArray,
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimalValue,
  optionalString,
  parseQueryRange,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'KIWOOM';
const LIVE_URL = 'https://api.kiwoom.com';
const MOCK_URL = 'https://mockapi.kiwoom.com';

type KiwoomCredentials = {
  appKey: string;
  appSecret: string;
  environment: 'live' | 'mock';
  accountId: string;
  accessToken: string;
};

function normalizeCredentials(input: Credentials): KiwoomCredentials {
  const appKey = typeof input.appKey === 'string' ? input.appKey.trim() : '';
  const appSecret = typeof input.appSecret === 'string' ? input.appSecret.trim() : '';
  if (appKey.length === 0 || appSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Kiwoom credentials require appKey and appSecret.', {
      brokerId: BROKER_ID,
    });
  }
  const rawEnv = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  if (rawEnv !== 'live' && rawEnv !== 'mock') {
    throw new OpenBrokerError('INVALID_INPUT', 'Kiwoom environment must be live or mock.', {
      brokerId: BROKER_ID,
    });
  }
  return {
    appKey,
    appSecret,
    environment: rawEnv,
    accountId: typeof input.accountId === 'string' ? input.accountId.trim() : '',
    accessToken: typeof input.accessToken === 'string' ? input.accessToken.trim() : '',
  };
}

function baseUrl(credentials: KiwoomCredentials): string {
  return credentials.environment === 'mock' ? MOCK_URL : LIVE_URL;
}

async function fetchToken(
  http: ConnectorContext['http'],
  credentials: KiwoomCredentials,
): Promise<string> {
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${baseUrl(credentials)}/oauth2/token`,
      method: 'POST',
      headers: { 'content-type': 'application/json;charset=UTF-8', accept: 'application/json' },
      body: { grant_type: 'client_credentials', appkey: credentials.appKey, secretkey: credentials.appSecret },
    },
    BROKER_ID,
    [credentials.appKey, credentials.appSecret],
  );
  const token = optionalString(response.token) ?? optionalString(response.access_token);
  if (token === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Kiwoom did not return an access token.', {
      brokerId: BROKER_ID,
    });
  }
  return token;
}

async function kiwoomPost<T>(
  http: ConnectorContext['http'],
  credentials: KiwoomCredentials,
  apiId: string,
  body: Record<string, unknown>,
): Promise<T> {
  const token = credentials.accessToken.length > 0 ? credentials.accessToken : await fetchToken(http, credentials);
  const response = await requestJson<Record<string, unknown>>(
    http,
    {
      url: `${baseUrl(credentials)}/api/dostk/acnt`,
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'api-id': apiId,
        'content-type': 'application/json;charset=UTF-8',
        accept: 'application/json',
      },
      body,
    },
    BROKER_ID,
    [credentials.appKey, credentials.appSecret, token],
  );
  if (typeof response !== 'object' || response === null) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Kiwoom returned no response data.', {
      brokerId: BROKER_ID,
    });
  }
  const code = response.return_code;
  if (code !== undefined && code !== null && String(code) !== '0' && String(code) !== '200') {
    throw new OpenBrokerError(
      'BROKER_ERROR',
      optionalString(response.return_msg) ?? 'Kiwoom rejected the request.',
      { brokerId: BROKER_ID, details: { returnCode: String(code) } },
    );
  }
  return response as T;
}

async function fetchAccountIds(
  http: ConnectorContext['http'],
  credentials: KiwoomCredentials,
): Promise<string[]> {
  if (credentials.accountId.length > 0) return [credentials.accountId];
  const response = await kiwoomPost<Record<string, unknown>>(http, credentials, 'ka00001', {});
  const rows = asArray(response.acnt_no_lst);
  const ids = rows
    .map((row) => {
      if (typeof row === 'string') return optionalString(row);
      if (typeof row !== 'object' || row === null) return null;
      const record = row as Record<string, unknown>;
      return optionalString(record.acnt_no) ?? optionalString(record.account);
    })
    .filter((id): id is string => id !== null);
  if (ids.length === 0) {
    const fallback = optionalString(response.acctNo) ?? optionalString(response.acntNo);
    if (fallback !== null) return [fallback];
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Kiwoom returned no accounts.', {
      brokerId: BROKER_ID,
    });
  }
  return ids;
}

function compactDate(raw: unknown, brokerId: string, field: string): string {
  const value = requireString(brokerId, raw, field).replace(/\D/g, '');
  if (value.length !== 8) {
    throw new OpenBrokerError('INVALID_BROKER_RESPONSE', `Kiwoom returned an invalid date for ${field}.`, {
      brokerId,
    });
  }
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T00:00:00.000Z`;
}

function normalizeStockCode(raw: string): string {
  return /^[AJQ]\d{6}$/.test(raw) ? raw.slice(1) : raw;
}

function transactionType(row: Record<string, unknown>): TransactionType {
  const text = `${optionalString(row.trde_kind_nm) ?? ''} ${optionalString(row.rmrk_nm) ?? ''}`.toLowerCase();
  if (text.includes('매수') || text.includes('buy')) return 'buy';
  if (text.includes('매도') || text.includes('sell')) return 'sell';
  if (text.includes('입금') || text.includes('deposit')) return 'deposit';
  if (text.includes('출금') || text.includes('withdraw')) return 'withdrawal';
  if (text.includes('배당') || text.includes('dividend')) return 'dividend';
  if (text.includes('이자') || text.includes('interest')) return 'interest';
  if (text.includes('수수료') || text.includes('세')) return 'fee';
  return 'other';
}

/** Kiwoom Securities REST API connector, read only. Uses the user's app key and secret. */
export class KiwoomConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Kiwoom Securities',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://openapi.kiwoom.com/guide/apiguide?dummyVal=0',
    icon: 'assets/icons/KIWOOM.png',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Kiwoom uses app key and secret credentials.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    const token = await fetchToken(request.http, credentials);
    const withToken = { ...credentials, accessToken: token };
    const ids = await fetchAccountIds(request.http, withToken);
    const normalized: Credentials = {
      appKey: credentials.appKey,
      appSecret: credentials.appSecret,
      environment: credentials.environment,
      accessToken: token,
    };
    if (credentials.accountId.length > 0) normalized.accountId = credentials.accountId;
    return { status: 'connected', credentials: normalized, accountCount: ids.length };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    const ids = await fetchAccountIds(context.http, credentials);
    return ids.map((id) => ({
      id,
      brokerId: BROKER_ID,
      name: `Kiwoom account ${id}`,
      type: 'individual' as const,
      currency: 'KRW',
      isDemo: credentials.environment === 'mock',
      status: 'active' as const,
    }));
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const account = await kiwoomPost<Record<string, unknown>>(context.http, credentials, 'kt00018', {
      qry_tp: '1',
      dmst_stex_tp: 'KRX',
    });
    const cashResponse = await kiwoomPost<Record<string, unknown>>(context.http, credentials, 'kt00001', {
      qry_tp: '3',
    });
    const cash =
      optionalDecimalValue(cashResponse.dnca_tot_amt) ??
      optionalDecimalValue(cashResponse.d2_entra) ??
      optionalDecimalValue(cashResponse.tot_dnca) ??
      '0';
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'KRW',
        cash,
        buyingPower: null,
        marketValue: optionalDecimalValue(account.tot_evlt_amt),
        totalValue: optionalDecimalValue(account.prsm_dpst_aset_amt),
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          cash: 'Derived from the Kiwoom deposit detail response (kt00001).',
          buyingPower: 'Kiwoom kt00018 does not return buying power.',
          marketValue: 'Reported total evaluation amount (tot_evlt_amt).',
          totalValue: 'Reported estimated deposit assets (prsm_dpst_aset_amt).',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const account = await kiwoomPost<Record<string, unknown>>(context.http, credentials, 'kt00018', {
      qry_tp: '1',
      dmst_stex_tp: 'KRX',
    });
    const now = context.clock().toISOString();
    const positions: Position[] = [];
    for (const raw of asArray(account.acnt_evlt_remn_indv_tot)) {
      const row = raw as Record<string, unknown>;
      const rawCode = requireString(BROKER_ID, row.stk_cd, 'position.stk_cd');
      const symbol = normalizeStockCode(rawCode);
      const rawQty = optionalDecimalValue(row.rmnd_qty) ?? '0';
      if (Number(rawQty) === 0) continue;
      const quantity = absDecimal(rawQty);
      const averagePrice = optionalDecimalValue(row.pur_pric);
      const price = optionalDecimalValue(row.cur_prc) ?? optionalDecimalValue(row.pred_close_pric);
      const marketValue = optionalDecimalValue(row.evltv_amt) ?? optionalDecimalValue(row.evlt_amt);
      positions.push({
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name: optionalString(row.stk_nm),
        assetClass: 'equity',
        currency: 'KRW',
        quantity,
        side: 'long',
        price,
        averagePrice,
        costBasis: averagePrice === null ? null : multiplyDecimals(averagePrice, quantity),
        marketValue,
        unrealizedPnl: optionalDecimalValue(row.evltv_prft),
        asOf: now,
        fieldNotes: notes({
          symbol: rawCode !== symbol ? 'Kiwoom stock codes include a leading market prefix (A, J or Q); the prefix is removed.' : undefined,
          price: price === null ? 'Kiwoom kt00018 did not return a current price.' : 'Reported current or previous close price.',
          costBasis: averagePrice === null ? 'Kiwoom kt00018 did not return a purchase price.' : 'Derived as purchase price × quantity.',
          marketValue: marketValue === null ? 'Kiwoom kt00018 did not return evaluation amount.' : 'Reported evaluation amount.',
          unrealizedPnl: optionalDecimalValue(row.evltv_prft) === null ? 'Kiwoom kt00018 did not return evaluation profit.' : 'Reported evaluation profit.',
        }),
      });
    }
    return positions;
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
    const now = context.clock();
    const startMs = range.fromMs ?? now.getTime() - 30 * 86_400_000;
    const endMs = range.toMs ?? now.getTime();
    const compact = (ms: number): string => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
    const response = await kiwoomPost<Record<string, unknown>>(context.http, credentials, 'kt00015', {
      strt_dt: compact(startMs),
      end_dt: compact(endMs),
      tp: '0',
    });
    void maxPages;
    const output: Transaction[] = [];
    for (const raw of asArray(response.trst_ovrl_trde_prps_array)) {
      const row = raw as Record<string, unknown>;
      const tradeDate = compactDate(row.trde_dt, BROKER_ID, 'transaction.trde_dt');
      const dealNo = optionalString(row.trde_no === undefined ? undefined : String(row.trde_no)) ?? '0';
      const type = transactionType(row);
      const quantityRaw = optionalDecimalValue(row.qty) ?? optionalDecimalValue(row.trde_qty);
      const amount = optionalDecimalValue(row.exct_amt) ?? optionalDecimalValue(row.trde_amt);
      const symbolRaw = optionalString(row.stk_cd);
      const stockName = optionalString(row.stk_nm);
      output.push({
        id: `kiwoom-${dealNo}-${tradeDate.slice(0, 10)}`,
        accountId,
        brokerId: BROKER_ID,
        type,
        status: 'settled',
        symbol: symbolRaw === null ? null : normalizeStockCode(symbolRaw),
        name: stockName,
        currency: optionalString(row.crnc_cd) ?? 'KRW',
        quantity: quantityRaw === null ? null : absDecimal(quantityRaw),
        price: null,
        costBasis: null,
        amount,
        fee: null,
        tradeDate,
        settlementDate: null,
        description: optionalString(row.rmrk_nm) ?? optionalString(row.trde_kind_nm) ?? `Kiwoom trade ${dealNo}`,
        fieldNotes: notes({
          symbol: symbolRaw === null ? 'Kiwoom kt00015 did not include a stock code for this movement.' : undefined,
          quantity: quantityRaw === null ? 'Kiwoom kt00015 did not include a quantity for this movement.' : 'Reported quantity.',
          price: 'Kiwoom kt00015 does not report a trade price per unit in this mapping.',
          costBasis: 'Kiwoom kt00015 does not report cost basis.',
          amount: amount === null ? 'Kiwoom kt00015 did not include a settlement or trade amount.' : 'Reported settlement or trade amount.',
          fee: 'Kiwoom kt00015 reports taxes separately and they are not mapped to fee.',
          settlementDate: 'Kiwoom kt00015 does not report a separate settlement date.',
          type: 'Transaction type is derived from the Korean trade kind and remark fields.',
        }),
      });
    }
    return sortTransactionsNewestFirst(output.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Kiwoom app keys and tokens are managed in the Kiwoom developer portal.
  }
}
