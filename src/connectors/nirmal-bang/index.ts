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

const BROKER_ID = 'NIRMAL_BANG';
const BASE_URL = 'https://nbtrade.nirmalbang.trade';

type BrokerCredentials = {apiKey: string, sessionToken: string};

function normalizeCredentials(input: Credentials): BrokerCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const sessionToken = typeof input.sessionToken === 'string' ? input.sessionToken.trim() : '';
  if (apiKey.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Nirmal Bang credentials require apiKey.', { brokerId: BROKER_ID });
  if (sessionToken.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Nirmal Bang credentials require sessionToken.', { brokerId: BROKER_ID });
  return { apiKey, sessionToken };
}

export class NirmalBangConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Nirmal Bang',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://nbtrade.nirmalbang.trade',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Nirmal Bang uses credentials.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'nirmal_bang', brokerId: BROKER_ID, name: 'Nirmal Bang account', type: 'individual', currency: 'INR', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<Record<string, unknown>>(context.http, { url: `${BASE_URL}/doc.b2capi/portfolio` }, BROKER_ID);
      cash = optionalDecimalValue(data?.availableMargin) ?? optionalDecimalValue(data?.cash) ?? optionalDecimalValue(data?.balance) ?? '0';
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
