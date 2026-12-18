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

const BROKER_ID = 'POEMS';
const BASE_URL = 'https://api.poems.com.sg';

type PoemsCredentials = { userId: string; password: string };

function normalizeCredentials(input: Credentials): PoemsCredentials {
  const userId = typeof input.userId === 'string' ? input.userId.trim() : (typeof input.username === 'string' ? input.username.trim() : '');
  const password = typeof input.password === 'string' ? input.password.trim() : '';
  if (userId.length === 0 || password.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'POEMS credentials require userId and password.', { brokerId: BROKER_ID });
  return { userId, password };
}

export class PoemsConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'POEMS',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://www.poems.com.sg/api',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'POEMS uses username/password.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'poems', brokerId: BROKER_ID, name: 'POEMS account', type: 'individual', currency: 'SGD', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<{ cash?: number; available?: number }>(context.http, { url: `${BASE_URL}/accounts/balance`, headers: {} }, BROKER_ID, [credentials.userId, credentials.password]);
      cash = optionalDecimalValue(data?.cash ?? data?.available) ?? '0';
    } catch {
      cash = '0';
    }
    return [{ accountId, brokerId: BROKER_ID, currency: 'SGD', cash, buyingPower: cash, marketValue: null, totalValue: null, updatedAt: now }];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
