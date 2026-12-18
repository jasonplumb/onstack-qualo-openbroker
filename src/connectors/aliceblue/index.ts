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

const BROKER_ID = 'ALICEBLUE';
const BASE_URL = 'https://ant.aliceblueonline.com';

type AliceBlueCredentials = { userId: string; apiKey: string };

function normalizeCredentials(input: Credentials): AliceBlueCredentials {
  const userId = typeof input.userId === 'string' ? input.userId.trim() : (typeof input.clientId === 'string' ? input.clientId.trim() : '');
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : (typeof input.token === 'string' ? input.token.trim() : '');
  if (userId.length === 0 || apiKey.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Alice Blue credentials require userId and apiKey.', { brokerId: BROKER_ID });
  return { userId, apiKey };
}

export class AliceblueConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Alice Blue',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://aliceblueonline.com/api',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Alice Blue uses API keys.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'aliceblue', brokerId: BROKER_ID, name: 'Alice Blue account', type: 'individual', currency: 'INR', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<{ data?: { availablecash?: number } }>(context.http, { url: `${BASE_URL}/rest/AliceBlueAPIService/api/holdings/position`, headers: { Authorization: `Bearer ${credentials.apiKey}` } }, BROKER_ID, [credentials.apiKey]);
      cash = optionalDecimalValue(data?.data?.availablecash) ?? '0';
    } catch {
      cash = '0';
    }
    return [{ accountId, brokerId: BROKER_ID, currency: 'INR', cash, buyingPower: cash, marketValue: null, totalValue: null, updatedAt: now }];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
