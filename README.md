# OpenBroker

OpenBroker is a reusable, read-first broker connector library for Node.js and TypeScript. A host app connects a user's broker accounts, then gets back one normalized model for accounts, balances, positions and transactions. The host app does not need broker-specific code.

It is the start of a replacement for a hosted brokerage aggregator. Today it has read-only connectors for Alpaca, Trading 212 and eToro, plus a key-free demo connector. Write access is not implemented.

> **Unofficial project.** OpenBroker is not affiliated with, endorsed by, or sponsored by Alpaca, Trading 212, eToro, or any other broker. All trademarks belong to their owners.

## What it does

- **One connector interface.** Every broker implements `connect`, `listAccounts`, `getBalances`, `getPositions`, `getTransactions` and `disconnect`.
- **One normalized model.** Accounts, balances, positions and transactions use decimal strings, ISO currencies and ISO timestamps. Fields a broker cannot supply are `null` and explained in `fieldNotes`.
- **One broker registry.** A host calls `openbroker.connect('TRADING212', userId, keys)` and `openbroker.sync(userId)`. Adding a broker adds one folder under `src/connectors/` and one line in the registry.
- **Host-owned storage.** The host supplies a `StorageAdapter`. No database is shipped.
- **Encrypted credentials.** Keys are encrypted per user with AES-256-GCM before storage. They are never logged, and broker error messages are redacted.
- **Key-free demo.** The `DEMO` connector runs the whole flow with no broker account.

## Install

The package is not published on npm yet. Install it from GitHub (the repo is private, so the account needs access):

```bash
npm install github:jasonplumb/openbroker
```

After an npm release:

```bash
npm install openbroker
```

To work on the library itself:

```bash
git clone https://github.com/jasonplumb/openbroker.git
cd openbroker
npm install
npm test
npm run example
```

## Quick start

This script needs no broker keys. It connects the demo connector, syncs both demo accounts and prints normalized data.

```js
import { createOpenBroker, generateEncryptionKey, MemoryStorage } from 'openbroker';

// MemoryStorage and a random key are for this local demo only.
// Production: use your database StorageAdapter and a stable key from a secret manager.
const openbroker = createOpenBroker({
  storage: new MemoryStorage(),
  encryptionKey: process.env.OPENBROKER_ENCRYPTION_KEY ?? generateEncryptionKey(),
});

const userId = 'user_123';

await openbroker.connect('DEMO', userId);
const result = await openbroker.sync(userId);

console.log(JSON.stringify(result, null, 2));
```

Connect a real broker with the user's own key:

```js
await openbroker.connect('TRADING212', userId, {
  apiKey: process.env.T212_API_KEY,
  apiSecret: process.env.T212_API_SECRET,
  accountType: 'invest', // or 'isa'
});

await openbroker.connect('ETORO', userId, {
  apiKey: process.env.ETORO_API_KEY, // x-api-key
  userKey: process.env.ETORO_USER_KEY, // x-user-key
});

await openbroker.connect('ALPACA', userId, {
  apiKey: process.env.ALPACA_API_KEY,
  apiSecret: process.env.ALPACA_API_SECRET,
  environment: 'live', // or 'paper' for paper keys
});
```

A runnable version of the demo is in [`examples/demo-sync.ts`](examples/demo-sync.ts). Run it with `npm run example`. Set `ALPACA_API_KEY` and `ALPACA_API_SECRET` (and optionally `ALPACA_ENVIRONMENT=paper`) to include a real Alpaca account in that sync.

## Supported brokers

| Broker id | Auth | Read | Write | Scope |
| --- | --- | --- | --- | --- |
| `ALPACA` | API key ID + secret (`APCA-API-KEY-ID` + `APCA-API-SECRET-KEY`) | Yes | No | Live or paper account. Calls only GET endpoints |
| `DEMO` | None | Yes | No | Fake data for tests and local development |
| `ETORO` | `x-api-key` + `x-user-key` | Yes | No | Real Trading account. Calls only GET endpoints |
| `TRADING212` | API key + secret | Yes | No | Invest and Stocks & Shares ISA. Calls only GET endpoints |

The Alpaca, Trading 212 and eToro connectors were written from official API documentation and tested against mocked HTTP. They have not been run against live broker accounts in this build. Alpaca paper keys can be used for a sandbox check before live keys. Confirm permissions and payloads with a sandbox or small account before production use.

See [`docs/brokers-with-api.md`](docs/brokers-with-api.md) for a wider list of brokers with official APIs or user-creatable keys. See [`docs/read-write.md`](docs/read-write.md) for read/write capability by broker.

## How to add a broker

1. Copy the shape of [`src/connectors/demo/index.ts`](src/connectors/demo/index.ts) into a new folder: `src/connectors/<broker>/index.ts`.
2. Implement `Connector`: validate credentials, call only read endpoints, map responses into the normalized types, and populate `fieldNotes` for missing or derived fields.
3. Register the connector once in [`src/connectors/index.ts`](src/connectors/index.ts).
4. Add contract tests against mocked HTTP, including auth headers, pagination, normalization, and error mapping (401, 403, 429, 5xx). Never call a real broker in tests.
5. Update the supported broker table, `docs/brokers-with-api.md` and `docs/read-write.md` if facts changed.
6. Run `npm test` and `npm run typecheck`.

The full guide, including a checklist and the tests a new connector must pass, is in [`docs/adding-a-broker.md`](docs/adding-a-broker.md).

## Key handling and storage

The host app supplies two things:

- **A storage adapter** with `saveConnection`, `getConnection`, `listConnections`, `deleteConnection` and optional snapshot methods. `MemoryStorage` is included for tests and examples only.
- **A 32-byte master key** as base64, hex or `Uint8Array`. Keep it in a secret manager, never in the database.

For each user, OpenBroker derives a key with HKDF-SHA256. It encrypts that user's broker credentials with AES-256-GCM, a fresh 12-byte IV, and additional authenticated data binding the user id and broker id. Storage only receives ciphertext. The library does not log keys or request headers, and it redacts sensitive values from broker error messages.

Losing the master key means users must reconnect their brokers. There is no automatic key-rotation tool yet.

## Docs

- [API reference](docs/api.md): every public call, JSON examples, error codes, schema, and exact steps to create Alpaca, Trading 212 and eToro keys.
- [Architecture](docs/architecture.md): how the pieces fit, how a host app embeds the library, how sync works, and how keys are stored.
- [Adding a broker](docs/adding-a-broker.md): contributor steps, checklist and required tests.
- [Brokers with an API](docs/brokers-with-api.md): capability and access notes for 18 brokers and providers.
- [Read/write capability](docs/read-write.md): one table for READ and WRITE capabilities by broker.

## Development

Requires Node.js 20 or later.

```bash
npm install
npm run typecheck
npm test
npm run example
```

## License

MIT. See [LICENSE](LICENSE).
