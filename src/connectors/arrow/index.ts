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

const BROKER_ID = 'ARROW';
const BASE_URL = 'https://docs.arrow.trade';

type BrokerCredentials = {appId: string, appSecret: string};

function normalizeCredentials(input: Credentials): BrokerCredentials {
  const appId = typeof input.appId === 'string' ? input.appId.trim() : '';
const appSecret = typeof input.appSecret === 'string' ? input.appSecret.trim() : '';
  if (appId.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Arrow credentials require appId.', { brokerId: BROKER_ID });
  if (appSecret.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Arrow credentials require appSecret.', { brokerId: BROKER_ID });
  return { appId, appSecret };
}

export class ArrowConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Arrow',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://docs.arrow.trade/',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Arrow uses credentials.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'arrow', brokerId: BROKER_ID, name: 'Arrow account', type: 'individual', currency: 'INR', isDemo: false, status: 'active' }];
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
