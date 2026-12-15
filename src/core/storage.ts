import type { EncryptedPayload } from './keys.js';
import type { BrokerId, SyncResult } from './types.js';

/** Encrypted credentials plus connection metadata. Plaintext keys are never passed to storage. */
export interface StoredConnection {
  userId: string;
  brokerId: BrokerId;
  connectedAt: string;
  updatedAt: string;
  credentials: EncryptedPayload;
}

/**
 * Storage is supplied by the host app. Implement these methods with your own database or secret store.
 * The library ships MemoryStorage only for tests, examples and local development.
 */
export interface StorageAdapter {
  saveConnection(connection: StoredConnection): Promise<void>;
  getConnection(userId: string, brokerId: BrokerId): Promise<StoredConnection | null>;
  listConnections(userId: string): Promise<StoredConnection[]>;
  deleteConnection(userId: string, brokerId: BrokerId): Promise<void>;
  /** Optional: OpenBroker.sync calls this with normalized data. No credentials are included. */
  saveSyncSnapshot?(userId: string, snapshot: SyncResult): Promise<void>;
  getSyncSnapshot?(userId: string): Promise<SyncResult | null>;
}

/** Non-durable in-memory adapter for tests, examples and local development. */
export class MemoryStorage implements StorageAdapter {
  private readonly connections = new Map<string, StoredConnection>();
  private readonly snapshots = new Map<string, SyncResult>();

  private static connectionKey(userId: string, brokerId: BrokerId): string {
    return JSON.stringify([userId, brokerId]);
  }

  async saveConnection(connection: StoredConnection): Promise<void> {
    this.connections.set(
      MemoryStorage.connectionKey(connection.userId, connection.brokerId),
      structuredClone(connection),
    );
  }

  async getConnection(userId: string, brokerId: BrokerId): Promise<StoredConnection | null> {
    const record = this.connections.get(MemoryStorage.connectionKey(userId, brokerId));
    return record === undefined ? null : structuredClone(record);
  }

  async listConnections(userId: string): Promise<StoredConnection[]> {
    return [...this.connections.values()]
      .filter((record) => record.userId === userId)
      .sort((a, b) => a.brokerId.localeCompare(b.brokerId))
      .map((record) => structuredClone(record));
  }

  async deleteConnection(userId: string, brokerId: BrokerId): Promise<void> {
    this.connections.delete(MemoryStorage.connectionKey(userId, brokerId));
  }

  async saveSyncSnapshot(userId: string, snapshot: SyncResult): Promise<void> {
    this.snapshots.set(userId, structuredClone(snapshot));
  }

  async getSyncSnapshot(userId: string): Promise<SyncResult | null> {
    const snapshot = this.snapshots.get(userId);
    return snapshot === undefined ? null : structuredClone(snapshot);
  }
}
