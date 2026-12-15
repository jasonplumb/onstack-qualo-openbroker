# OpenBroker

OpenBroker is a reusable, read-first broker connector library for Node.js and TypeScript. A host app connects a user's broker accounts, then gets back one normalized model for accounts, balances, positions and transactions. The host app does not need broker-specific code.

It is the start of a replacement for a hosted brokerage aggregator. Today it has read-only connectors for Alpaca, Trading 212 and eToro, plus a key-free demo connector. It reads accounts, balances, positions, transactions and orders. Write access is not implemented.

> **Unofficial project.** OpenBroker is not affiliated with, endorsed by, or sponsored by Alpaca, Trading 212, eToro, or any other broker. All trademarks belong to their owners.

## What it does

- **One connector interface.** Every broker implements `connect`, `listAccounts`, `getBalances`, `getPositions`, `getTransactions` and `disconnect`. Brokers that expose orders also implement `getOrders`.
- **One normalized model.** Accounts, balances, positions, transactions and orders use decimal strings, ISO currencies and ISO timestamps. Fields a broker cannot supply are `null` and explained in `fieldNotes`.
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

## Live checks

`npm run live-check` connects one connector with your own keys, runs one real `sync`, and prints a short JSON summary: account count, balance count, position count, transaction count, or a safe error. It does not print or save keys, and it never commits them.

```bash
# Uses process env, or a local .env.live-check file when present.
npm run live-check -- --broker ALPACA
npm run live-check -- --broker TRADING212
npm run live-check -- --broker ETORO
npm run live-check -- --broker DEMO

# Read a specific local env file instead.
npm run live-check -- --broker ALPACA --file .env.live-check

# See the help text.
npm run live-check -- --help
```

Put keys in environment variables or in `.env.live-check` in the repo root. `.env.live-check` is ignored by Git. Process environment variables override values from the file. If `--broker` is omitted, the command picks the only real broker whose required variables are all set.

| Broker id | Required env vars | Optional env vars |
| --- | --- | --- |
| `ALPACA` | `ALPACA_API_KEY`, `ALPACA_API_SECRET` | `ALPACA_ENVIRONMENT=live` (default) or `paper` |
| `TRADING212` | `T212_API_KEY`, `T212_API_SECRET` | `T212_ACCOUNT_TYPE=invest` (default) or `isa`; `T212_ENVIRONMENT=live` (default), `demo`, or `practice` (`practice` uses the demo host) |
| `ETORO` | `ETORO_API_KEY`, `ETORO_USER_KEY` | None. Real Trading account only. |
| `DEMO` | None | None |

Example `.env.live-check` (never commit real values):

```dotenv
ALPACA_API_KEY=your_api_key_id
ALPACA_API_SECRET=your_api_secret
ALPACA_ENVIRONMENT=paper
```

Or for Trading 212:

```dotenv
T212_API_KEY=your_api_key
T212_API_SECRET=your_api_secret
T212_ACCOUNT_TYPE=invest
T212_ENVIRONMENT=demo
```

Or for eToro:

```dotenv
ETORO_API_KEY=your_api_key
ETORO_USER_KEY=your_user_key
```

This live check has not been run with real broker keys in this build. The connectors and live-check command are covered by mocked-HTTP tests only. Run `npm run live-check -- --broker DEMO` first to confirm the command works, then run one real broker with your own keys.

## Supported brokers

| Broker id | Auth | Read | Orders | Write | Scope |
| --- | --- | --- | --- | --- | --- |
| `ALPACA` | API key ID + secret (`APCA-API-KEY-ID` + `APCA-API-SECRET-KEY`) | Yes | Yes (`GET /v2/orders`) | No | Live or paper account. Calls only GET endpoints |
| `DEMO` | None | Yes | Yes (fixed sample orders) | No | Fake data for tests and local development |
| `ETORO` | `x-api-key` + `x-user-key` | Yes | Pending orders only | No | Real Trading account. Calls only GET endpoints |
| `TRADING212` | API key + secret | Yes | Yes (active + history) | No | Invest and ISA, or Practice with `environment: 'demo'`. Calls only GET endpoints |

The Alpaca, Trading 212 and eToro connectors were written from official API documentation and tested against mocked HTTP. They have not been run against live broker accounts in this build. Alpaca paper keys can be used for a sandbox check before live keys; Trading 212 Practice keys can be used with `environment: 'demo'`. Use `npm run live-check` with your own keys, then confirm permissions and payloads with a sandbox or small account before production use.

eToro's public API has no list-all-orders endpoint. Its connector returns pending orders from the portfolio endpoint; closed trades are returned by `getTransactions`. See [`docs/snaptrade-api-parity.md`](docs/snaptrade-api-parity.md) for the full SnapTrade read API comparison.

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
- [SnapTrade API parity](docs/snaptrade-api-parity.md): every SnapTrade read endpoint, the openbroker equivalent, and what is still missing.
- [SnapTrade broker coverage](docs/snaptrade-coverage.md): broker coverage counts and next connectors to build.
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
npm run live-check -- --broker DEMO
npm run live-check -- --help
```

## License

MIT. See [LICENSE](LICENSE).
