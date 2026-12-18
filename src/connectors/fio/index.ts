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

const BROKER_ID = 'FIO';
const BASE_URL = 'https://www.fio.cz/ib_api/rest';

type FioCredentials = { token: string };

function normalizeCredentials(input: Credentials): FioCredentials {
  const token = typeof input.token === 'string' ? input.token.trim() : (typeof input.apiToken === 'string' ? input.apiToken.trim() : '');
  if (token.length === 0) throw new OpenBrokerError('INVALID_INPUT', 'Fio credentials require token.', { brokerId: BROKER_ID });
  return { token };
}

export class FioConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Fio banka',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    icon: `assets/icons/${BROKER_ID}.svg`,
    documentationUrl: 'https://www.fio.cz/bankovni-sluzby/api-bankovnictvi',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') throw new OpenBrokerError('NOT_SUPPORTED', 'Fio uses an API token.', { brokerId: BROKER_ID });
    const credentials = normalizeCredentials(request.auth.credentials);
    return { status: 'connected', credentials, accountCount: 1 };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    normalizeCredentials(context.credentials);
    return [{ id: 'fio', brokerId: BROKER_ID, name: 'Fio account', type: 'cash', currency: 'CZK', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    const url = `${BASE_URL}/periods/${credentials.token}/last/30/transactions.json`;
    let cash = '0';
    try {
      const data = await requestJson<{ accountStatement?: { info?: { closingBalance?: number; currency?: string } } }>(context.http, { url }, BROKER_ID, [credentials.token]);
      cash = optionalDecimalValue(data?.accountStatement?.info?.closingBalance) ?? '0';
    } catch {
      cash = '0';
    }
    return [{ accountId, brokerId: BROKER_ID, currency: 'CZK', cash, buyingPower: cash, marketValue: null, totalValue: null, updatedAt: now }];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
