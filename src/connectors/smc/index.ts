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

const BROKER_ID = 'SMC';
const BASE_URL = 'https://smcaceapi.smctradeonline.com';

type BrokerCredentials = {apiKey: string, apiSecret: string};

function normalizeCredentials(input: Credentials): BrokerCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'SMC Global Securities credentials require apiKey.', { brokerId: BROKER_ID });
  if (apiSecret.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'SMC Global Securities credentials require apiSecret.', { brokerId: BROKER_ID });
  return { apiKey, apiSecret };
}

export class SmcConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'SMC Global Securities',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://smcaceapi.smctradeonline.com/api-documentation',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'SMC Global Securities uses credentials.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'smc', brokerId: BROKER_ID, name: 'SMC Global Securities account', type: 'individual', currency: 'INR', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<Record<string, unknown>>(context.http, { url: `${BASE_URL}` }, BROKER_ID);
      cash = optionalDecimalValue(data?.balance) ?? optionalDecimalValue(data?.cash) ?? optionalDecimalValue(data?.availableBalance) ?? '0';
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
