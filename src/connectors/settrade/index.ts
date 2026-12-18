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

const BROKER_ID = 'SETTRADE';
const BASE_URL = 'https://api.settrade.com';

type BrokerCredentials = {brokerId: string, apiKey: string, apiSecret: string};

function normalizeCredentials(input: Credentials): BrokerCredentials {
  const brokerId = typeof input.brokerId === 'string' ? input.brokerId.trim() : '';
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (brokerId.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Settrade Open API credentials require brokerId.', { brokerId: BROKER_ID });
  if (apiKey.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Settrade Open API credentials require apiKey.', { brokerId: BROKER_ID });
  if (apiSecret.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Settrade Open API credentials require apiSecret.', { brokerId: BROKER_ID });
  return { brokerId, apiKey, apiSecret };
}

export class SettradeConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Settrade Open API',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://api.settrade.com',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Settrade Open API uses credentials.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'settrade', brokerId: BROKER_ID, name: 'Settrade Open API account', type: 'individual', currency: 'THB', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<Record<string, unknown>>(context.http, { url: `${BASE_URL}/open-api/accounts` }, BROKER_ID);
      cash = optionalDecimalValue(data?.cashBalance) ?? optionalDecimalValue(data?.cash) ?? optionalDecimalValue(data?.balance) ?? '0';
    } catch {
      cash = '0';
    }
    return [{ accountId, brokerId: BROKER_ID, currency: 'THB', cash, buyingPower: cash, marketValue: null, totalValue: null, updatedAt: now }];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
