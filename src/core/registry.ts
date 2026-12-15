import { OpenBrokerError } from './errors.js';
import type { BrokerId, Connector, ConnectorMetadata } from './types.js';

/** Broker ids are case-insensitive and stored in upper case. */
export function normalizeBrokerId(brokerId: string): BrokerId {
  return brokerId.trim().toUpperCase();
}

/** Broker registry. Hosts call brokers through OpenBroker; each broker registers one Connector. */
export class ConnectorRegistry {
  private readonly connectors = new Map<BrokerId, Connector>();

  register(connector: Connector): this {
    const id = normalizeBrokerId(connector.metadata.id);
    if (id.length === 0) {
      throw new OpenBrokerError('INVALID_INPUT', 'Connector metadata.id must not be empty.');
    }
    if (this.connectors.has(id)) {
      throw new OpenBrokerError('INVALID_INPUT', `Connector ${id} is already registered.`, {
        brokerId: id,
      });
    }
    this.connectors.set(id, connector);
    return this;
  }

  get(brokerId: string): Connector | undefined {
    return this.connectors.get(normalizeBrokerId(brokerId));
  }

  require(brokerId: string): Connector {
    const id = normalizeBrokerId(brokerId);
    const connector = this.connectors.get(id);
    if (connector === undefined) {
      throw new OpenBrokerError('UNKNOWN_BROKER', `No connector is registered for ${id}.`, {
        brokerId: id,
      });
    }
    return connector;
  }

  has(brokerId: string): boolean {
    return this.connectors.has(normalizeBrokerId(brokerId));
  }

  list(): ConnectorMetadata[] {
    return [...this.connectors.values()]
      .map((connector) => ({
        ...connector.metadata,
        id: normalizeBrokerId(connector.metadata.id),
        capabilities: { ...connector.metadata.capabilities },
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
}
