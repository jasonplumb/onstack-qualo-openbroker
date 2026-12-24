import { createDefaultRegistry } from '../connectors/index.js';
import { OpenBrokerError, toErrorInfo } from './errors.js';
import { FetchHttpClient } from './http.js';
import {
  decryptCredentials,
  encryptCredentials,
  parseEncryptionKey,
  type EncryptionKeyInput,
} from './keys.js';
import { ConnectorRegistry, normalizeBrokerId } from './registry.js';
import type { StorageAdapter } from './storage.js';
import type {
  Account,
  AccountHoldings,
  Balance,
  BrokerId,
  BrokerSyncResult,
  ConnectionSummary,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectResponse,
  Credentials,
  HttpClient,
  OAuthCallback,
  OAuthStart,
  Order,
  OrderQuery,
  PlaceOrderRequest,
  Position,
  SyncAccountResult,
  SyncResult,
  Transaction,
  TransactionQuery,
} from './types.js';

export interface SyncDefaults {
  transactionLimit?: number;
  maxTransactionPages?: number;
}

export interface OpenBrokerOptions {
  /** Host-owned storage for encrypted connections and optional sync snapshots. */
  storage: StorageAdapter;
  /** 32-byte master key: base64, hex or Uint8Array. Keep it outside the database. */
  encryptionKey: EncryptionKeyInput;
  /** Optional HTTP transport override, useful for tests, proxies or tracing. */
  httpClient?: HttpClient;
  /** Extra connectors, for example a broker implemented in your own repo. */
  connectors?: Connector[];
  clock?: () => Date;
  syncDefaults?: SyncDefaults;
}

function assertUserId(userId: string): void {
  if (typeof userId !== 'string' || userId.trim().length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'userId must be a non-empty string.');
  }
}

function assertConnectionSummary(record: {
  brokerId: BrokerId;
  userId: string;
  connectedAt: string;
  updatedAt: string;
}): ConnectionSummary {
  return {
    brokerId: record.brokerId,
    userId: record.userId,
    connectedAt: record.connectedAt,
    updatedAt: record.updatedAt,
  };
}

function positiveInteger(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 1) {
    throw new OpenBrokerError('INVALID_INPUT', `${field} must be a positive integer.`);
  }
  return Math.floor(value);
}

/**
 * Host-facing API. A host app creates one OpenBroker instance with its own storage
 * and master key, then connects and syncs brokers without broker-specific code.
 */
export class OpenBroker {
  readonly registry: ConnectorRegistry;
  private readonly storage: StorageAdapter;
  private readonly masterKey: Buffer;
  private readonly http: HttpClient;
  private readonly clock: () => Date;
  private readonly transactionLimit: number;
  private readonly maxTransactionPages: number;

  constructor(options: OpenBrokerOptions) {
    if (options === null || typeof options !== 'object') {
      throw new OpenBrokerError('INVALID_INPUT', 'OpenBroker options are required.');
    }
    if (options.storage === undefined) {
      throw new OpenBrokerError('INVALID_INPUT', 'A storage adapter is required.');
    }
    this.storage = options.storage;
    this.masterKey = parseEncryptionKey(options.encryptionKey);
    this.http = options.httpClient ?? new FetchHttpClient();
    this.clock = options.clock ?? (() => new Date());
    this.transactionLimit = positiveInteger(
      options.syncDefaults?.transactionLimit ?? 100,
      'syncDefaults.transactionLimit',
    );
    this.maxTransactionPages = positiveInteger(
      options.syncDefaults?.maxTransactionPages ?? 5,
      'syncDefaults.maxTransactionPages',
    );

    this.registry = createDefaultRegistry();
    for (const connector of options.connectors ?? []) {
      this.registry.register(connector);
    }
  }

  listConnectors(): ConnectorMetadata[] {
    return this.registry.list();
  }

  private nowIso(): string {
    return this.clock().toISOString();
  }

  private async readConnection(userId: string, brokerId: string) {
    try {
      return await this.storage.getConnection(userId, normalizeBrokerId(brokerId));
    } catch (error) {
      throw new OpenBrokerError('STORAGE_ERROR', 'Could not read the stored connection.', {
        brokerId: normalizeBrokerId(brokerId),
        cause: error,
      });
    }
  }

  private async writeConnection(record: Parameters<StorageAdapter['saveConnection']>[0]) {
    try {
      await this.storage.saveConnection(record);
    } catch (error) {
      throw new OpenBrokerError('STORAGE_ERROR', 'Could not save the connection.', {
        brokerId: record.brokerId,
        cause: error,
      });
    }
  }

  private async removeConnection(userId: string, brokerId: BrokerId) {
    try {
      await this.storage.deleteConnection(userId, brokerId);
    } catch (error) {
      throw new OpenBrokerError('STORAGE_ERROR', 'Could not delete the stored connection.', {
        brokerId,
        cause: error,
      });
    }
  }

  private async persistConnected(
    brokerId: BrokerId,
    userId: string,
    result: ConnectResponse,
  ): Promise<ConnectionSummary> {
    if (result.status !== 'connected') {
      throw new OpenBrokerError('OAUTH_REQUIRED', 'This broker needs OAuth before it can connect.', {
        brokerId,
        details: {
          authorizationUrl: result.authorizationUrl,
          state: result.state,
        },
      });
    }
    if (typeof result.credentials !== 'object' || result.credentials === null) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Connector did not return credentials.', {
        brokerId,
      });
    }
    const existing = await this.readConnection(userId, brokerId);
    const now = this.nowIso();
    const encrypted = encryptCredentials(result.credentials, this.masterKey, userId, brokerId);
    const record = {
      userId,
      brokerId,
      connectedAt: existing?.connectedAt ?? now,
      updatedAt: now,
      credentials: encrypted,
    };
    await this.writeConnection(record);
    return assertConnectionSummary(record);
  }

  /** Connect with a user's own API key/secret or other broker credentials. */
  async connect(
    brokerId: string,
    userId: string,
    credentials: Credentials = {},
  ): Promise<ConnectionSummary> {
    assertUserId(userId);
    const connector = this.registry.require(brokerId);
    const id = normalizeBrokerId(connector.metadata.id);
    const result = await connector.connect({
      userId,
      auth: { type: 'credentials', credentials },
      http: this.http,
      clock: this.clock,
    });
    return this.persistConnected(id, userId, result);
  }

  /** Start an OAuth connection. The host redirects the user to `authorizationUrl`. */
  async beginOAuth(brokerId: string, userId: string, redirectUri?: string): Promise<OAuthStart> {
    assertUserId(userId);
    const connector = this.registry.require(brokerId);
    const auth = redirectUri === undefined
      ? { type: 'oauth' as const, stage: 'begin' as const }
      : { type: 'oauth' as const, stage: 'begin' as const, redirectUri };
    const result = await connector.connect({
      userId,
      auth,
      http: this.http,
      clock: this.clock,
    });
    if (result.status !== 'oauth_required') {
      throw new OpenBrokerError(
        'INVALID_BROKER_RESPONSE',
        'Connector did not start an OAuth flow.',
        { brokerId: connector.metadata.id },
      );
    }
    return {
      authorizationUrl: result.authorizationUrl,
      state: result.state,
      redirectUri: result.redirectUri ?? redirectUri,
      transaction: result.transaction,
    };
  }

  /** Finish an OAuth connection with the callback parameters from the redirect. */
  async completeOAuth(
    brokerId: string,
    userId: string,
    callback: OAuthCallback,
  ): Promise<ConnectionSummary> {
    assertUserId(userId);
    if (typeof callback?.code !== 'string' || callback.code.length === 0) {
      throw new OpenBrokerError('INVALID_INPUT', 'OAuth callback code is required.');
    }
    const connector = this.registry.require(brokerId);
    const result = await connector.connect({
      userId,
      auth: {
        type: 'oauth',
        stage: 'exchange',
        code: callback.code,
        state: callback.state,
        redirectUri: callback.redirectUri,
        transaction: callback.transaction,
      },
      http: this.http,
      clock: this.clock,
    });
    if (result.status !== 'connected') {
      throw new OpenBrokerError('OAUTH_FAILED', 'OAuth did not return a connected broker.', {
        brokerId: connector.metadata.id,
      });
    }
    return this.persistConnected(normalizeBrokerId(connector.metadata.id), userId, result);
  }

  /** Return public connection metadata. Credentials are never returned. */
  async getConnection(userId: string, brokerId: string): Promise<ConnectionSummary | null> {
    assertUserId(userId);
    const record = await this.readConnection(userId, brokerId);
    return record === null ? null : assertConnectionSummary(record);
  }

  /** List public connection metadata for a user, sorted by broker id. */
  async listConnections(userId: string): Promise<ConnectionSummary[]> {
    assertUserId(userId);
    let connections;
    try {
      connections = await this.storage.listConnections(userId);
    } catch (error) {
      throw new OpenBrokerError('STORAGE_ERROR', 'Could not list stored connections.', {
        cause: error,
      });
    }
    return [...connections]
      .sort((a, b) => a.brokerId.localeCompare(b.brokerId))
      .map(assertConnectionSummary);
  }

  private async readThroughConnection<T>(
    userId: string,
    brokerId: string,
    read: (connector: Connector, context: ConnectorContext) => Promise<T>,
  ): Promise<T> {
    assertUserId(userId);
    const id = normalizeBrokerId(brokerId);
    const record = await this.readConnection(userId, id);
    if (record === null) {
      throw new OpenBrokerError('NOT_CONNECTED', `No ${id} connection exists for this user.`, {
        brokerId: id,
      });
    }
    const credentials = decryptCredentials(record.credentials, this.masterKey, userId, id);
    const connector = this.registry.require(id);
    return read(connector, {
      userId,
      credentials,
      http: this.http,
      clock: this.clock,
    });
  }

  /** List accounts for one connection, or for all connections when brokerId is omitted. */
  async listAccounts(userId: string, brokerId?: string): Promise<Account[]> {
    assertUserId(userId);
    if (brokerId !== undefined) {
      return this.readThroughConnection(userId, brokerId, (connector, context) =>
        connector.listAccounts(context),
      );
    }
    const connections = await this.listConnections(userId);
    const accounts: Account[] = [];
    for (const connection of connections) {
      const brokerAccounts = await this.readThroughConnection(
        userId,
        connection.brokerId,
        (connector, context) => connector.listAccounts(context),
      );
      accounts.push(...brokerAccounts);
    }
    return accounts;
  }

  /** Return one normalized account or throw NOT_FOUND. */
  async getAccount(userId: string, brokerId: string, accountId: string): Promise<Account> {
    const accounts = await this.listAccounts(userId, brokerId);
    const account = accounts.find((entry) => entry.id === accountId);
    if (account === undefined) {
      throw new OpenBrokerError(
        'NOT_FOUND',
        `Account ${accountId} was not found for ${normalizeBrokerId(brokerId)}.`,
        { brokerId: normalizeBrokerId(brokerId) },
      );
    }
    return account;
  }

  async getBalances(userId: string, brokerId: string, accountId: string): Promise<Balance[]> {
    return this.readThroughConnection(userId, brokerId, (connector, context) =>
      connector.getBalances(context, accountId),
    );
  }

  async getPositions(userId: string, brokerId: string, accountId: string): Promise<Position[]> {
    return this.readThroughConnection(userId, brokerId, (connector, context) =>
      connector.getPositions(context, accountId),
    );
  }

  async getTransactions(
    userId: string,
    brokerId: string,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    return this.readThroughConnection(userId, brokerId, (connector, context) =>
      connector.getTransactions(context, accountId, query),
    );
  }

  async getOrders(
    userId: string,
    brokerId: string,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]> {
    const id = normalizeBrokerId(brokerId);
    return this.readThroughConnection(userId, id, (connector, context) => {
      if (connector.getOrders === undefined) {
        throw new OpenBrokerError('NOT_SUPPORTED', `${id} does not support order reads.`, {
          brokerId: id,
        });
      }
      return connector.getOrders(context, accountId, query);
    });
  }

  /**
   * Read one order by id. Uses the connector's getOrder when it has one, otherwise searches a
   * bounded order list through getOrders.
   */
  async getOrder(
    userId: string,
    brokerId: string,
    accountId: string,
    orderId: string,
  ): Promise<Order> {
    if (typeof orderId !== 'string' || orderId.trim().length === 0) {
      throw new OpenBrokerError('INVALID_INPUT', 'orderId must be a non-empty string.');
    }
    const id = normalizeBrokerId(brokerId);
    const wanted = orderId.trim();
    return this.readThroughConnection(userId, id, async (connector, context) => {
      if (connector.getOrder !== undefined) {
        return connector.getOrder(context, accountId, wanted);
      }
      if (connector.getOrders === undefined) {
        throw new OpenBrokerError('NOT_SUPPORTED', `${id} does not support order reads.`, {
          brokerId: id,
        });
      }
      const orders = await connector.getOrders(context, accountId, {
        status: 'all',
        limit: 500,
        maxPages: 5,
      });
      const order = orders.find((entry) => entry.id === wanted);
      if (order === undefined) {
        throw new OpenBrokerError(
          'NOT_FOUND',
          `Order ${wanted} was not found for ${id} account ${accountId}.`,
          { brokerId: id },
        );
      }
      return order;
    });
  }

  /**
   * Place an order through a connector that supports writes. This call is not idempotent and is
   * never retried here: a timeout can still mean the broker accepted the order.
   */
  async placeOrder(
    userId: string,
    brokerId: string,
    accountId: string,
    request: PlaceOrderRequest,
  ): Promise<Order> {
    assertUserId(userId);
    if (typeof accountId !== 'string' || accountId.trim().length === 0) {
      throw new OpenBrokerError('INVALID_INPUT', 'accountId must be a non-empty string.');
    }
    if (request === null || typeof request !== 'object') {
      throw new OpenBrokerError('INVALID_INPUT', 'Order request is required.');
    }
    const id = normalizeBrokerId(brokerId);
    return this.readThroughConnection(userId, id, (connector, context) => {
      if (connector.placeOrder === undefined) {
        throw new OpenBrokerError('NOT_SUPPORTED', `${id} does not support placing orders.`, {
          brokerId: id,
        });
      }
      return connector.placeOrder(context, accountId, request);
    });
  }

  /** Cancel a pending order through a connector that supports writes. */
  async cancelOrder(
    userId: string,
    brokerId: string,
    accountId: string,
    orderId: string,
  ): Promise<void> {
    assertUserId(userId);
    if (typeof orderId !== 'string' || orderId.trim().length === 0) {
      throw new OpenBrokerError('INVALID_INPUT', 'orderId must be a non-empty string.');
    }
    const id = normalizeBrokerId(brokerId);
    return this.readThroughConnection(userId, id, (connector, context) => {
      if (connector.cancelOrder === undefined) {
        throw new OpenBrokerError('NOT_SUPPORTED', `${id} does not support cancelling orders.`, {
          brokerId: id,
        });
      }
      return connector.cancelOrder(context, accountId, orderId.trim());
    });
  }

  /** Return balances, positions and orders for one account. */
  async getHoldings(userId: string, brokerId: string, accountId: string): Promise<AccountHoldings> {
    const account = await this.getAccount(userId, brokerId, accountId);
    const balances = await this.getBalances(userId, brokerId, accountId);
    const positions = await this.getPositions(userId, brokerId, accountId);
    const orders = await this.getOrders(userId, brokerId, accountId);
    return { account, balances, positions, orders };
  }

  /**
   * Read every connected broker for a user, normalize all data and optionally save a snapshot.
   * A failing broker is reported in its own result; other brokers still sync.
   */
  async sync(userId: string): Promise<SyncResult> {
    assertUserId(userId);
    let connections;
    try {
      connections = await this.storage.listConnections(userId);
    } catch (error) {
      throw new OpenBrokerError('STORAGE_ERROR', 'Could not list stored connections.', {
        cause: error,
      });
    }

    const brokers: BrokerSyncResult[] = [];
    for (const record of [...connections].sort((a, b) => a.brokerId.localeCompare(b.brokerId))) {
      try {
        const connector = this.registry.require(record.brokerId);
        const credentials = decryptCredentials(
          record.credentials,
          this.masterKey,
          record.userId,
          record.brokerId,
        );
        const context = {
          userId: record.userId,
          credentials,
          http: this.http,
          clock: this.clock,
        };
        const accounts = await connector.listAccounts(context);
        const accountResults: SyncAccountResult[] = [];
        for (const account of accounts) {
          const balances = await connector.getBalances(context, account.id);
          const positions = await connector.getPositions(context, account.id);
          const transactions = await connector.getTransactions(context, account.id, {
            limit: this.transactionLimit,
            maxPages: this.maxTransactionPages,
          });
          accountResults.push({ account, balances, positions, transactions });
        }
        brokers.push({ brokerId: record.brokerId, status: 'ok', accounts: accountResults });
      } catch (error) {
        brokers.push({
          brokerId: record.brokerId,
          status: 'error',
          accounts: [],
          error: toErrorInfo(error, record.brokerId),
        });
      }
    }

    const snapshot: SyncResult = { userId, syncedAt: this.nowIso(), brokers };
    if (this.storage.saveSyncSnapshot !== undefined) {
      try {
        await this.storage.saveSyncSnapshot(userId, snapshot);
      } catch (error) {
        throw new OpenBrokerError('STORAGE_ERROR', 'Could not save the sync snapshot.', {
          cause: error,
        });
      }
    }
    return snapshot;
  }

  /** Revoke at the broker when supported, then always delete local encrypted credentials. */
  async disconnect(brokerId: string, userId: string): Promise<void> {
    assertUserId(userId);
    const id = normalizeBrokerId(brokerId);
    const record = await this.readConnection(userId, id);
    if (record === null) {
      throw new OpenBrokerError('NOT_CONNECTED', `No ${id} connection exists for this user.`, {
        brokerId: id,
      });
    }

    let credentials: Credentials;
    try {
      credentials = decryptCredentials(record.credentials, this.masterKey, userId, id);
    } catch (error) {
      await this.removeConnection(userId, id);
      throw error;
    }

    let disconnectError: unknown;
    const connector = this.registry.get(id);
    if (connector !== undefined) {
      try {
        await connector.disconnect({
          userId,
          credentials,
          http: this.http,
          clock: this.clock,
        });
      } catch (error) {
        disconnectError = error;
      }
    }
    await this.removeConnection(userId, id);
    if (disconnectError !== undefined) throw disconnectError;
  }
}

/** Create an OpenBroker instance. Same as `new OpenBroker(options)`. */
export function createOpenBroker(options: OpenBrokerOptions): OpenBroker {
  return new OpenBroker(options);
}
