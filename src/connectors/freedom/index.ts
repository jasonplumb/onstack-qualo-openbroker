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
import { optionalDecimalValue, optionalString, requireString } from '../util.js';

const BROKER_ID = 'FREEDOM';
const BASE_URL = 'https://freedombroker.kz/tradernet-api';

type FreedomCredentials = { publicKey: string; privateKey: string };

function normalizeCredentials(input: Credentials): FreedomCredentials {
  const publicKey = typeof input.publicKey === 'string' ? input.publicKey.trim() : (typeof input.apiKey === 'string' ? input.apiKey.trim() : '');
  const privateKey = typeof input.privateKey === 'string' ? input.privateKey.trim() : (typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '');
  if (publicKey.length === 0 || privateKey.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Freedom Broker credentials require publicKey and privateKey.', { brokerId: BROKER_ID });
  return { publicKey, privateKey };
}

export class FreedomConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Freedom Broker',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://freedombroker.kz/tradernet-api',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Freedom Broker uses API keys.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'freedom', brokerId: BROKER_ID, name: 'Freedom Broker account', type: 'individual', currency: 'USD', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<{ cash?: number; total?: number }>(context.http, { url: `${BASE_URL}/getPositionJson`, headers: { 'X-API-KEY': credentials.publicKey } }, BROKER_ID, [credentials.publicKey, credentials.privateKey]);
      cash = optionalDecimalValue(data?.cash) ?? '0';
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
