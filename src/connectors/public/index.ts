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

const BROKER_ID = 'PUBLIC';
const BASE_URL = 'https://api.public.com';

type PublicCredentials = { secretKey: string; accessToken?: string };

function normalizeCredentials(input: Credentials): PublicCredentials {
  const secretKey = typeof input.secretKey === 'string' ? input.secretKey.trim() : (typeof input.apiKey === 'string' ? input.apiKey.trim() : '');
  if (secretKey.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Public credentials require secretKey.', { brokerId: BROKER_ID });
  const accessToken = typeof input.accessToken === 'string' ? input.accessToken.trim() : undefined;
  return { secretKey, accessToken };
}

export class PublicConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Public',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://public.com/api/docs',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Public uses a secret key.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'public', brokerId: BROKER_ID, name: 'Public account', type: 'individual', currency: 'USD', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<{ portfolio?: { equity?: number; cash?: number } }>(context.http, { url: `${BASE_URL}/userapigateway/trading/account`, headers: { Authorization: `Bearer ${credentials.accessToken ?? credentials.secretKey}` } }, BROKER_ID, [credentials.secretKey]);
      cash = optionalDecimalValue(data?.portfolio?.cash) ?? '0';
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
