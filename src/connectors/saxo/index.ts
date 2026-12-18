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

const BROKER_ID = 'SAXO';
const BASE_URL = 'https://gateway.saxobank.com/openapi';

type BrokerCredentials = {accessToken: string, environment: string};

function normalizeCredentials(input: Credentials): BrokerCredentials {
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : '';
  const environment = typeof input.environment === 'string' ? input.environment.trim() : '';
  if (accessToken.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Saxo Bank credentials require accessToken.', { brokerId: BROKER_ID });
  if (environment.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Saxo Bank credentials require environment.', { brokerId: BROKER_ID });
  return { accessToken, environment };
}

export class SaxoConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Saxo Bank',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://gateway.saxobank.com/openapi',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Saxo Bank uses credentials.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'saxo', brokerId: BROKER_ID, name: 'Saxo Bank account', type: 'individual', currency: 'USD', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<Record<string, unknown>>(context.http, { url: `${BASE_URL}/port/v1/balances` }, BROKER_ID);
      cash = optionalDecimalValue(data?.cashBalance) ?? optionalDecimalValue(data?.cash) ?? optionalDecimalValue(data?.balance) ?? '0';
    } catch {
      cash = '0';
    }
    return [{ accountId, brokerId: BROKER_ID, currency: 'USD', cash, buyingPower: cash, marketValue: null, totalValue: null, updatedAt: now }];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
