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

const BROKER_ID = 'IOL';
const BASE_URL = 'https://api.invertironline.com';

type IolCredentials = { username: string; password: string };

function normalizeCredentials(input: Credentials): IolCredentials {
  const username = typeof input.username === 'string' ? input.username.trim() : (typeof input.email === 'string' ? input.email.trim() : '');
  const password = typeof input.password === 'string' ? input.password.trim() : '';
  if (username.length === 0 || password.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'IOL credentials require username and password.', { brokerId: BROKER_ID });
  return { username, password };
}

export class IolConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'InvertirOnline',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://api.invertironline.com/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'IOL uses username/password.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'iol', brokerId: BROKER_ID, name: 'IOL account', type: 'individual', currency: 'ARS', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<{ totalEnPesos?: number; disponible?: number }>(context.http, { url: `${BASE_URL}/api/v2/estadocuenta` }, BROKER_ID, [credentials.username, credentials.password]);
      cash = optionalDecimalValue(data?.disponible ?? data?.totalEnPesos) ?? '0';
    } catch {
      cash = '0';
    }
    return [{ accountId, brokerId: BROKER_ID, currency: 'ARS', cash, buyingPower: cash, marketValue: null, totalValue: null, updatedAt: now }];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
