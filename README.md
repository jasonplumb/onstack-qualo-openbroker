# OpenBroker

OpenBroker is a reusable, read-first broker connector library for Node.js and TypeScript. A host app connects a user's broker accounts, then gets back one normalized model for accounts, balances, positions and transactions. The host app does not need broker-specific code.

It is the start of a replacement for a hosted brokerage aggregator. Today it has 14 read-only broker connectors: Alpaca, Trading 212, eToro, Interactive Brokers (Flex Web Service), Questrade, Coinbase, moomoo, Binance, Kraken, TradeStation (live and sim), Tradier (live and sandbox), Upstox, Webull (live and sandbox), and Zerodha. It also has a key-free demo connector. It reads accounts, balances, positions, transactions and orders. Write access is not implemented.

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

await openbroker.connect('INTERACTIVE_BROKERS', userId, {
  token: process.env.IBKR_FLEX_TOKEN,
  queryId: process.env.IBKR_FLEX_QUERY_ID,
});

await openbroker.connect('QUESTRADE', userId, {
  refreshToken: process.env.QUESTRADE_REFRESH_TOKEN,
  // or: accessToken: '...', apiServer: 'https://api01.iq.questrade.com/'
});

await openbroker.connect('COINBASE', userId, {
  apiKeyName: process.env.COINBASE_API_KEY_NAME,
  privateKey: process.env.COINBASE_PRIVATE_KEY,
});

await openbroker.connect('MOOMOO', userId, { accessToken: process.env.MOOMOO_ACCESS_TOKEN });

await openbroker.connect('BINANCE', userId, {
  apiKey: process.env.BINANCE_API_KEY,
  apiSecret: process.env.BINANCE_API_SECRET,
  symbols: 'BTCUSDT,ETHUSDT', // optional, used for trade/order history
});

await openbroker.connect('KRAKEN', userId, {
  apiKey: process.env.KRAKEN_API_KEY,
  apiSecret: process.env.KRAKEN_API_SECRET, // base64 private key from Kraken
});

await openbroker.connect('TRADESTATION', userId, {
  accessToken: process.env.TRADESTATION_ACCESS_TOKEN,
  environment: 'live', // or 'sim' for TradeStation Simulated Trading
});

await openbroker.connect('TRADIER', userId, {
  accessToken: process.env.TRADIER_ACCESS_TOKEN,
  environment: 'live', // or 'sandbox'
});

await openbroker.connect('UPSTOX', userId, { accessToken: process.env.UPSTOX_ACCESS_TOKEN });

await openbroker.connect('WEBULL', userId, {
  appKey: process.env.WEBULL_APP_KEY,
  appSecret: process.env.WEBULL_APP_SECRET,
  accessToken: process.env.WEBULL_ACCESS_TOKEN,
  environment: 'live', // or 'sandbox'
});

await openbroker.connect('ZERODHA', userId, {
  apiKey: process.env.ZERODHA_API_KEY,
  accessToken: process.env.ZERODHA_ACCESS_TOKEN,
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
npm run live-check -- --broker INTERACTIVE_BROKERS
npm run live-check -- --broker QUESTRADE
npm run live-check -- --broker COINBASE
npm run live-check -- --broker MOOMOO
npm run live-check -- --broker BINANCE
npm run live-check -- --broker KRAKEN
npm run live-check -- --broker TRADESTATION
npm run live-check -- --broker TRADIER
npm run live-check -- --broker UPSTOX
npm run live-check -- --broker WEBULL
npm run live-check -- --broker ZERODHA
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
| `INTERACTIVE_BROKERS` (alias `IBKR`) | `IBKR_FLEX_TOKEN`, `IBKR_FLEX_QUERY_ID` | None |
| `QUESTRADE` | `QUESTRADE_REFRESH_TOKEN`, or `QUESTRADE_ACCESS_TOKEN` + `QUESTRADE_API_SERVER` | `QUESTRADE_API_SERVER` with a refresh token |
| `COINBASE` | `COINBASE_API_KEY_NAME`, `COINBASE_PRIVATE_KEY` | None |
| `MOOMOO` | `MOOMOO_ACCESS_TOKEN` | `MOOMOO_CURRENCY` (default `USD`), `MOOMOO_MARKET` (default `US`) |
| `BINANCE` | `BINANCE_API_KEY`, `BINANCE_API_SECRET` | `BINANCE_SYMBOLS` (comma list for trade/order history), `BINANCE_QUOTE_CURRENCY` (default `USDT`) |
| `KRAKEN` | `KRAKEN_API_KEY`, `KRAKEN_API_SECRET` | None |
| `TRADESTATION` | `TRADESTATION_ACCESS_TOKEN` | `TRADESTATION_ENVIRONMENT=live` (default) or `sim` |
| `TRADIER` | `TRADIER_ACCESS_TOKEN` | `TRADIER_ENVIRONMENT=live` (default) or `sandbox` |
| `UPSTOX` | `UPSTOX_ACCESS_TOKEN` | None |
| `WEBULL` | `WEBULL_APP_KEY`, `WEBULL_APP_SECRET`, `WEBULL_ACCESS_TOKEN` | `WEBULL_ENVIRONMENT=live` (default) or `sandbox` |
| `ZERODHA` (alias `KITE`) | `ZERODHA_API_KEY`, `ZERODHA_ACCESS_TOKEN` | None |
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
| `BINANCE` | API key + secret, HMAC-SHA256 signed GET | Yes | Yes | No | Spot account. Read-only by code. `symbols` needed for trade/order history |
| `COINBASE` | CDP Secret API key name + ECDSA private key, local ES256 JWT | Yes | Yes | No | Advanced Trade spot account. Use a `view` permission key |
| `DEMO` | None | Yes | Yes (fixed sample orders) | No | Fake data for tests and local development |
| `ETORO` | `x-api-key` + `x-user-key` | Yes | Pending orders only | No | Real Trading account. Calls only GET endpoints |
| `INTERACTIVE_BROKERS` | Flex Web Service token + query ID | Yes | Yes | No | Funded IBKR Pro account. XML Flex report; not real-time |
| `KRAKEN` | API key + base64 private key, HMAC-SHA512 signed POST reads | Yes | Yes | No | Spot account; margin positions via `OpenPositions`. Needs query permissions only |
| `MOOMOO` | OAuth access token (Bearer) | Yes | Yes | No | Real accounts; `trade:read` scope. Defaults to USD/US |
| `QUESTRADE` | Refresh token (or access token + API server) | Yes | Yes | No | Canadian Questrade accounts; `read_acc` scope |
| `TRADESTATION` | OAuth access token, `environment: 'live' \| 'sim'` | Yes | Yes | No | Funded live account or simulated account. No transaction-history endpoint, so `getTransactions` returns `[]` |
| `TRADIER` | Personal access token, `environment: 'live' \| 'sandbox'` | Yes | Yes | No | US equities/options. Personal token has full broker access; read-only by code |
| `TRADING212` | API key + secret | Yes | Yes (active + history) | No | Invest and ISA, or Practice with `environment: 'demo'`. Calls only GET endpoints |
| `UPSTOX` | OAuth access token or Analytics Token (Bearer) | Yes | Yes | No | India. Analytics Tokens need a registered static IP |
| `WEBULL` | App key + app secret + access token, HMAC-SHA256 signed GET | Yes | Yes | No | Approved individual OpenAPI app; live or sandbox. No transaction-history endpoint, so `getTransactions` returns `[]` |
| `ZERODHA` | Kite API key + access token | Yes | Yes | No | India. Orders and trades are current-day only |

All connectors were written from official API documentation and tested against mocked HTTP. They have not been run against live broker accounts in this build. Use `npm run live-check` with your own keys, then confirm permissions and payloads with a sandbox or small account before production use. Interactive Brokers Flex, TradeStation, Tradier, Upstox, Webull, Questrade and moomoo have account, application, key-request or IP gates; see [`docs/snaptrade-coverage.md`](docs/snaptrade-coverage.md) for the gate on each.

eToro's public API has no list-all-orders endpoint. Its connector returns pending orders from the portfolio endpoint; closed trades are returned by `getTransactions`. TradeStation and Webull have no read transaction-history endpoint in this mapping, so their `getTransactions` returns an empty list. Kraken private reads and the Questrade token refresh use POST because those brokers require POST; no connector calls a write, order-placement or cancel endpoint. See [`docs/snaptrade-api-parity.md`](docs/snaptrade-api-parity.md) for the full SnapTrade read API comparison and [`docs/snaptrade-coverage.md`](docs/snaptrade-coverage.md) for broker coverage (17 of 54 SnapTrade integrations from 14 connectors).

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

- [API reference](docs/api.md): every public call, JSON examples, error codes, schema, and credential shapes for every shipped connector.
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
