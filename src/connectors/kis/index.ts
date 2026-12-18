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
  HttpClient,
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
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'KIS';

type KisCredentials = {
  appKey: string;
  appSecret: string;
  environment: 'live' | 'mock';
  accountId: string;
  accountProductCode: string;
};

function normalizeCredentials(input: Credentials): KisCredentials {
  const appKey = typeof input.appKey === 'string' ? input.appKey.trim() : '';
  const appSecret = typeof input.appSecret === 'string' ? input.appSecret.trim() : '';
  if (appKey.length === 0 || appSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'KIS credentials require appKey and appSecret.', {
      brokerId: BROKER_ID,
    });
  }
  const environmentRaw = typeof input.environment === 'string' ? input.environment.trim().toLowerCase() : 'live';
  const environment: 'live' | 'mock' = environmentRaw === 'mock' ? 'mock' : 'live';
  const accountId = typeof input.accountId === 'string' ? input.accountId.trim() : '';
  const accountProductCode = typeof input.accountProductCode === 'string' ? input.accountProductCode.trim() : '01';
  return { appKey, appSecret, environment, accountId, accountProductCode };
}

function baseUrl(credentials: KisCredentials): string {
  return credentials.environment === 'mock'
    ? 'https://openapivts.koreainvestment.com:29443'
    : 'https://openapi.koreainvestment.com:9443';
}

interface TokenResponse {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
}

async function kisToken(http: HttpClient, credentials: KisCredentials): Promise<string> {
  const response = await requestJson<TokenResponse>(
    http,
    {
      url: `${baseUrl(credentials)}/oauth2/tokenP`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        appkey: credentials.appKey,
        appsecret: credentials.appSecret,
      }),
    },
    BROKER_ID,
    [credentials.appKey, credentials.appSecret],
  );
  const token = typeof response?.access_token === 'string' ? response.access_token : '';
  if (token.length === 0) {
    throw new OpenBrokerError('AUTH_FAILED', 'KIS token exchange returned no access token.', { brokerId: BROKER_ID });
  }
  return token;
}

async function kisGet<T>(
  http: HttpClient,
  credentials: KisCredentials,
  path: string,
  params: Record<string, string>,
  trId: string,
): Promise<T> {
  const token = await kisToken(http, credentials);
  const query = new URLSearchParams(params);
  return requestJson<T>(
    http,
    {
      url: `${baseUrl(credentials)}${path}?${query.toString()}`,
      headers: {
        Authorization: `Bearer ${token}`,
        appkey: credentials.appKey,
        appsecret: credentials.appSecret,
        tr_id: trId,
      },
    },
    BROKER_ID,
    [credentials.appKey, credentials.appSecret],
  );
}

interface KisPosition {
  pdno?: string;
  prdt_name?: string;
  hldg_qty?: string;
  pchs_avg_pric?: string;
  prpr?: string;
  evlu_amt?: string;
  evlu_pfls_amt?: string;
}

interface KisBalanceOutput2 {
  dnca_tot_amt?: string;
  nxdy_excc_amt?: string;
  prvs_rcdl_excc_amt?: string;
  tot_evlu_amt?: string;
}

interface KisBalanceResponse {
  rt_cd?: string;
  msg1?: string;
  output1?: KisPosition[];
  output2?: KisBalanceOutput2;
}

export class KisConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Korea Investment & Securities',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://apiportal.koreainvestment.com',
  };

  private trId(credentials: KisCredentials, liveId: string, mockId: string): string {
    return credentials.environment === 'mock' ? mockId : liveId;
  }

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'KIS uses an app key and secret.', { brokerId: BROKER_ID });
    }
    const credentials = normalizeCredentials(request.auth.credentials);
    await kisToken(request.http, credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = normalizeCredentials(context.credentials);
    await kisToken(context.http, credentials);
    const id = credentials.accountId.length > 0 ? credentials.accountId : 'kis-account';
    return [
      {
        id,
        brokerId: BROKER_ID,
        name: 'KIS account',
        type: 'individual',
        currency: 'KRW',
        isDemo: credentials.environment === 'mock',
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const cano = credentials.accountId.length > 0 ? credentials.accountId : accountId;
    const response = await kisGet<KisBalanceResponse>(
      context.http,
      credentials,
      '/uapi/domestic-stock/v1/trading/inquire-balance',
      {
        CANO: cano,
        ACNT_PRDT_CD: credentials.accountProductCode,
        AFHR_FLPR_YN: 'N',
        OFL_YN: '',
        INQR_DVSN: '02',
        UNPR_DVSN: '01',
        FUND_STTL_ICLD_YN: 'N',
        FNCG_AMT_AUTO_RDPT_YN: 'N',
        PRCS_DVSN: '00',
        CTX_AREA_FK100: '',
        CTX_AREA_NK100: '',
      },
      this.trId(credentials, 'TTTC8434R', 'VTTC8434R'),
    );
    const now = context.clock().toISOString();
    const output2 = response?.output2;
    const cash = optionalDecimalValue(output2?.dnca_tot_amt ?? output2?.nxdy_excc_amt) ?? '0';
    const total = optionalDecimalValue(output2?.tot_evlu_amt);
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'KRW',
        cash,
        buyingPower: cash,
        marketValue: total,
        totalValue: total,
        updatedAt: now,
        fieldNotes: notes({
          marketValue: total === null ? 'KIS did not report a total evaluation amount.' : 'Reported total evaluation amount.',
          totalValue: total === null ? 'KIS did not report a total evaluation amount.' : 'Reported total evaluation amount.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = normalizeCredentials(context.credentials);
    const cano = credentials.accountId.length > 0 ? credentials.accountId : accountId;
    const response = await kisGet<KisBalanceResponse>(
      context.http,
      credentials,
      '/uapi/domestic-stock/v1/trading/inquire-balance',
      {
        CANO: cano,
        ACNT_PRDT_CD: credentials.accountProductCode,
        AFHR_FLPR_YN: 'N',
        OFL_YN: '',
        INQR_DVSN: '02',
        UNPR_DVSN: '01',
        FUND_STTL_ICLD_YN: 'N',
        FNCG_AMT_AUTO_RDPT_YN: 'N',
        PRCS_DVSN: '00',
        CTX_AREA_FK100: '',
        CTX_AREA_NK100: '',
      },
      this.trId(credentials, 'TTTC8434R', 'VTTC8434R'),
    );
    const now = context.clock().toISOString();
    const rows = Array.isArray(response?.output1) ? response.output1 : [];
    return rows.map((p) => {
      const symbol = requireString(BROKER_ID, optionalString(p.pdno), 'position.pdno');
      const name = optionalString(p.prdt_name);
      const quantity = optionalDecimalValue(p.hldg_qty) ?? '0';
      const avgPrice = optionalDecimalValue(p.pchs_avg_pric);
      const price = optionalDecimalValue(p.prpr);
      const marketValue = optionalDecimalValue(p.evlu_amt);
      const pnl = optionalDecimalValue(p.evlu_pfls_amt);
      return {
        id: `${accountId}:${symbol}`,
        accountId,
        brokerId: BROKER_ID,
        symbol,
        name,
        assetClass: 'equity',
        currency: 'KRW',
        quantity,
        side: Number(quantity) < 0 ? ('short' as const) : ('long' as const),
        price,
        averagePrice: avgPrice,
        costBasis: null,
        marketValue,
        unrealizedPnl: pnl,
        asOf: now,
        fieldNotes: notes({
          costBasis: 'KIS positions do not return a cost basis in this mapping.',
        }),
      };
    });
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // KIS access tokens expire after 24 hours; no explicit revoke endpoint used here.
  }
}
