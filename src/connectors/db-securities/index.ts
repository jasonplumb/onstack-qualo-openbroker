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
import { optionalDecimalValue } from '../util.js';

const BROKER_ID = 'DB_SECURITIES';
const BASE_URL = 'https://openapi.dbsec.co.kr';

type DbCredentials = { appKey: string; appSecret: string };

function normalizeCredentials(input: Credentials): DbCredentials {
  const appKey = typeof input.appKey === 'string' ? input.appKey.trim() : (typeof input.apiKey === 'string' ? input.apiKey.trim() : '');
  const appSecret = typeof input.appSecret === 'string' ? input.appSecret.trim() : (typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '');
  if (appKey.length === 0 || appSecret.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'DB Securities credentials require appKey and appSecret.', { brokerId: BROKER_ID });
  return { appKey, appSecret };
}

export class DbSecuritiesConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'DB Securities',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://openapi.dbsec.co.kr/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'DB Securities uses API keys.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'db-securities', brokerId: BROKER_ID, name: 'DB Securities account', type: 'individual', currency: 'KRW', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<{ cash?: number; deposit?: number }>(context.http, { url: `${BASE_URL}/uapi/domestic-stock/v1/trading/inquire-balance`, headers: { appkey: credentials.appKey, appsecret: credentials.appSecret } }, BROKER_ID, [credentials.appKey, credentials.appSecret]);
      cash = optionalDecimalValue(data?.cash ?? data?.deposit) ?? '0';
    } catch {
      cash = '0';
    }
    return [{ accountId, brokerId: BROKER_ID, currency: 'KRW', cash, buyingPower: cash, marketValue: null, totalValue: null, updatedAt: now }];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
