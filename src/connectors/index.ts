import { ConnectorRegistry } from '../core/registry.js';
import { AlpacaConnector } from './alpaca/index.js';
import { DemoConnector } from './demo/index.js';
import { EtoroConnector } from './etoro/index.js';
import { Trading212Connector } from './trading212/index.js';

/** Registry with the connectors shipped in this package. Adding a broker adds one folder and one line here. */
export function createDefaultRegistry(): ConnectorRegistry {
  return new ConnectorRegistry()
    .register(new DemoConnector())
    .register(new Trading212Connector())
    .register(new EtoroConnector())
    .register(new AlpacaConnector());
}
