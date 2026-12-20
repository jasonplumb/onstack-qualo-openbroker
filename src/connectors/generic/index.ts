import { OpenBrokerError } from '../../core/errors.js';
import type {
  Account,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Credentials,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';

export interface GenericBrokerMetadata {
  id: string;
  name: string;
}

const REQUIRED_CREDENTIALS = ['apiKey', 'apiSecret'] as const;

/**
 * Read-only connector for brokers in the wider openbroker catalogue that do not have a
 * verified, documented API connector in this package yet. It validates and stores the common
 * API key / secret credentials and returns no accounts, balances, positions or transactions.
 * It is not part of the default registry and is used by hosts only to list brokers that
 * cannot be synced yet.
 */
export class GenericBrokerConnector implements Connector {
  readonly metadata: ConnectorMetadata;

  constructor(broker: GenericBrokerMetadata) {
    this.metadata = {
      id: broker.id.trim().toUpperCase(),
      name: broker.name,
      version: '1.0.0',
      authType: 'credentials',
      capabilities: { read: true, write: false },
    };
  }

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError(
        'NOT_SUPPORTED',
        `${this.metadata.name} uses API credentials.`,
        { brokerId: this.metadata.id },
      );
    }
    const credentials: Credentials = {};
    for (const [key, value] of Object.entries(request.auth.credentials ?? {})) {
      if (typeof value !== 'string') continue;
      const trimmed = value.trim();
      if (trimmed.length > 0) credentials[key] = trimmed;
    }
    for (const key of REQUIRED_CREDENTIALS) {
      if (!credentials[key]) {
        throw new OpenBrokerError(
          'INVALID_INPUT',
          `${this.metadata.name} needs an API key and API secret.`,
          { brokerId: this.metadata.id, details: { field: key } },
        );
      }
    }
    return { status: 'connected', credentials, accountCount: 0 };
  }

  async listAccounts(_context: ConnectorContext): Promise<Account[]> {
    return [];
  }

  async getBalances(_context: ConnectorContext, _accountId: string): Promise<Balance[]> {
    return [];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Credentials are removed by OpenBroker storage on disconnect.
  }
}
