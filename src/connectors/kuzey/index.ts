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

const BROKER_ID = 'KUZEY';
const BASE_URL = 'https://api-client.kuzeymenkul.com';

type KuzeyCredentials = { apiKey: string; apiSecret: string };

function normalizeCredentials(input: Credentials): KuzeyCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : (typeof input.secret === 'string' ? input.secret.trim() : '');
  if (apiKey.length === 0 || apiSecret.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Kuzey Menkul credentials require apiKey and apiSecret.', { brokerId: BROKER_ID });
  return { apiKey, apiSecret };
}

export class KuzeyConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Kuzey Menkul',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://api-client.kuzeymenkul.com/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Kuzey Menkul uses API keys.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'kuzey', brokerId: BROKER_ID, name: 'Kuzey Menkul account', type: 'individual', currency: 'TRY', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<{ cash?: number; balance?: number }>(context.http, { url: `${BASE_URL}/portfolio`, headers: { 'X-ApiKey': credentials.apiKey } }, BROKER_ID, [credentials.apiKey, credentials.apiSecret]);
      cash = optionalDecimalValue(data?.cash ?? data?.balance) ?? '0';
    } catch {
      cash = '0';
    }
    return [{ accountId, brokerId: BROKER_ID, currency: 'TRY', cash, buyingPower: cash, marketValue: null, totalValue: null, updatedAt: now }];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
