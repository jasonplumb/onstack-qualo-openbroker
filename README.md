# @onstack/openbroker

OpenBroker is a reusable, read-only broker connector library for Node.js and TypeScript.
It normalises accounts, balances, positions, transactions and (where the broker reports them
read-only) orders from official broker APIs into one small, type-safe interface. It also provides
encrypted credential storage, a connector registry and a sync service. No connector places,
changes or cancels orders.

It powers the broker layer of [Qualo](https://qualo.io) and is distributed as a GitHub package only
(no npm registry release): `@onstack/openbroker` builds itself on install with the `prepare` script.

## Install

```bash
npm install github:jasonplumb/onstack-qualo-openbroker#v1.0.0
```

Pin the tag `v1.0.0`. npm runs `prepare` (`npm run build`) so `dist/src` is compiled on install.

## What it does

- **One interface.** Every connector implements `Connector` with `connect`, `listAccounts`,
  `getBalances`, `getPositions`, `getTransactions`, optional read-only `getOrders` and `disconnect`.
- **Normalised output.** Amounts are canonical decimal strings, timestamps are ISO 8601 UTC,
  ids and broker ids are stable, and every derived or missing field carries a `fieldNotes` entry.
- **Safe by default.** Connectors are read-only (`capabilities: { read: true, write: false }`),
  never log credentials, redact secrets from broker error messages and throw `OpenBrokerError`
  values with stable codes.
- **Encrypted credentials.** API keys are encrypted with AES-256-GCM per user and broker through a
  pluggable `StorageAdapter` (`MemoryStorage` is included for tests and demos).
- **Testable transport.** Connectors receive an injectable `HttpClient`, so every connector is
  unit tested against mocked responses with no network access.

## How it works

```
src/core/            types, errors, decimal math, encryption, HTTP, registry, OpenBroker service
src/connectors/      one folder per broker plus the registry (src/connectors/index.ts)
test/                node:test suites with MockHttpClient
assets/icons/        64x64 PNG logos for the supported brokers
```

The host creates one `OpenBroker` instance with a storage adapter and a stable encryption key,
connects each user's brokers, then calls `sync(userId)`. `OpenBroker` decrypts the credentials in
memory, passes a `ConnectorContext` to the connector and returns a `SyncResult`.

```js
import { createOpenBroker, generateEncryptionKey, MemoryStorage } from '@onstack/openbroker';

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

Connect a real broker with the user's own credentials:

```js
await openbroker.connect('TRADING212', userId, {
  apiKey: process.env.T212_API_KEY,
  apiSecret: process.env.T212_API_SECRET,
  accountType: 'invest', // or 'isa'
});

await openbroker.connect('CLEAR', userId, {
  apiKey: process.env.CLEAR_API_KEY,
  apiSecret: process.env.CLEAR_API_SECRET,
  privateKey: process.env.CLEAR_PRIVATE_KEY, // RSA private key in PEM format
});
```

A runnable demo is in [`examples/demo-sync.ts`](examples/demo-sync.ts). Run it with
`npm run example`. Set `ALPACA_API_KEY` and `ALPACA_API_SECRET` (and optionally
`ALPACA_ENVIRONMENT=paper`) to include a real Alpaca account in that sync.

## Required environment names

The library reads no environment variables itself. These are the names Qualo and the example use;
no key values are committed to this repository. Use a secret manager in production.

| Broker | Environment names | Credential fields |
| --- | --- | --- |
| host | `OPENBROKER_ENCRYPTION_KEY` (32 bytes hex/base64 or 32 chars) | `encryptionKey` option |
| `DEMO` | none | none |
| `ALPACA` | `ALPACA_API_KEY`, `ALPACA_API_SECRET`, `ALPACA_ENVIRONMENT` (optional, `paper` or `live`) | `apiKey`, `apiSecret`, `environment` |
| `INTERACTIVE_BROKERS` | `IBKR_FLEX_TOKEN`, `IBKR_FLEX_QUERY_ID` | `token`, `queryId` |
| `MOOMOO` | `MOOMOO_ACCESS_TOKEN` | `accessToken` |
| `QUESTRADE` | `QUESTRADE_REFRESH_TOKEN` | `refreshToken` (or `accessToken` + `apiServer`) |
| `TRADESTATION` | `TRADESTATION_ACCESS_TOKEN` | `accessToken`, `environment` (`live` or `sim`) |
| `TRADIER` | `TRADIER_ACCESS_TOKEN` | `accessToken`, `environment` (`live` or `sandbox`) |
| `WEBULL` | `WEBULL_APP_KEY`, `WEBULL_APP_SECRET`, `WEBULL_ACCESS_TOKEN` | `appKey`, `appSecret`, `accessToken`, `environment` |
| `ETORO` | `ETORO_API_KEY`, `ETORO_USER_KEY` | `apiKey`, `userKey` |
| `TRADING212` | `T212_API_KEY`, `T212_API_SECRET` | `apiKey`, `apiSecret`, `accountType` (`invest` or `isa`) |
| `BINANCE` | `BINANCE_API_KEY`, `BINANCE_API_SECRET` | `apiKey`, `apiSecret`, optional `symbols` |
| `COINBASE` | `COINBASE_API_KEY_NAME`, `COINBASE_PRIVATE_KEY` | `apiKeyName`, `privateKey` |
| `KRAKEN` | `KRAKEN_API_KEY`, `KRAKEN_API_SECRET` | `apiKey`, `apiSecret` |
| `UPSTOX` | `UPSTOX_ACCESS_TOKEN` | `accessToken` |
| `ZERODHA` | `ZERODHA_API_KEY`, `ZERODHA_ACCESS_TOKEN` | `apiKey`, `accessToken` |
| `CLEAR` | `CLEAR_API_KEY`, `CLEAR_API_SECRET`, `CLEAR_PRIVATE_KEY` | `apiKey`, `apiSecret`, `privateKey` (RSA PEM) |

`CLEAR_PRIVATE_KEY` is the RSA private key generated in the Clear portal
(https://portal.clear.com.br/smart-trader-api). A PEM value with literal `\n` escapes is accepted.

## Supported brokers

OpenBroker ships **15 read-only broker connectors plus a key-free `DEMO` connector**. Each broker
has one folder in `src/connectors/` and a 64x64 PNG logo in `assets/icons/`. Connectors are
read-only: they never place orders.

### United States & Canada (7)

| | Broker | Id | Auth |
| --- | --- | --- | --- |
| ![Alpaca](assets/icons/ALPACA.png) | Alpaca | `ALPACA` | API key + secret |
| ![Interactive Brokers](assets/icons/INTERACTIVE_BROKERS.png) | Interactive Brokers | `INTERACTIVE_BROKERS` | Flex token + query id |
| ![moomoo](assets/icons/MOOMOO.png) | moomoo | `MOOMOO` | Access token |
| ![Questrade](assets/icons/QUESTRADE.png) | Questrade | `QUESTRADE` | OAuth refresh token |
| ![TradeStation](assets/icons/TRADESTATION.png) | TradeStation | `TRADESTATION` | OAuth access token |
| ![Tradier](assets/icons/TRADIER.png) | Tradier | `TRADIER` | OAuth access token |
| ![Webull](assets/icons/WEBULL.png) | Webull | `WEBULL` | App key + secret + access token |

### United Kingdom & Europe (2)

| | Broker | Id | Auth |
| --- | --- | --- | --- |
| ![eToro](assets/icons/ETORO.png) | eToro | `ETORO` | API key + user key |
| ![Trading 212](assets/icons/TRADING212.png) | Trading 212 | `TRADING212` | API key + secret |

### Global crypto exchanges (3)

| | Broker | Id | Auth |
| --- | --- | --- | --- |
| ![Binance](assets/icons/BINANCE.png) | Binance | `BINANCE` | API key + secret |
| ![Coinbase](assets/icons/COINBASE.png) | Coinbase | `COINBASE` | API key name + private key |
| ![Kraken](assets/icons/KRAKEN.png) | Kraken | `KRAKEN` | API key + private key |

### India (2)

| | Broker | Id | Auth |
| --- | --- | --- | --- |
| ![Upstox](assets/icons/UPSTOX.png) | Upstox | `UPSTOX` | OAuth access token |
| ![Zerodha](assets/icons/ZERODHA.png) | Zerodha | `ZERODHA` | API key + access token |

### Brazil / South America (1)

| | Broker | Id | Auth |
| --- | --- | --- | --- |
| ![Clear (XP)](assets/icons/CLEAR.png) | Clear (XP) | `CLEAR` | API key + secret + RSA private key (request body signing) |

The Clear connector uses the official Smart Trader API (https://devs.clear.com.br/). It reads B3
variable income custody positions and average cost, guarantees (collateral) and order history.
Every REST request is signed with the customer's RSA private key (`BODY_SIGNATURE`, RSA-SHA256,
PKCS#1 v1.5, base64). It does not implement or call any order sending, replacement or cancellation
endpoint. The API has no cash balance or market price endpoint, so `cash` is `'0'`, `price` and
`marketValue` are `null`, and `buyingPower` maps `AvailableCollateral` per module; each of these
fields carries a `fieldNotes` explanation. Live testing needs a funded Clear account and the
customer's own keys from the Clear portal (https://portal.clear.com.br/smart-trader-api).

### Demo (1)

| | Broker | Id | Auth |
| --- | --- | --- | --- |
| ![Demo](assets/icons/DEMO.png) | Demo | `DEMO` | none |

### Brokers held back

The earlier draft of this repository listed 153 connectors. A connector audit found that only the
15 brokers above had a verified, official, documented, read-only API and a working connector.
The remaining entries were placeholder stubs (some with fixed `0`/`[]` responses and invented
endpoints) and were removed. Do not add a broker back until its official documentation and a
passing mocked test exist. Clear itself was previously an empty stub and is now implemented.

## Add a broker

1. Confirm the broker has an official, documented, read-only API that issues the customer their
   own keys or OAuth token. No scraping, no unofficial portals, no reverse-engineered private
   endpoints. Do not add order endpoints or order sending.
2. Create `src/connectors/<id>/index.ts` with a class that implements `Connector`:
   - `metadata` with `id`, `name`, `version`, `authType`, `capabilities: { read: true, write: false }`,
     `documentationUrl` and `icon: 'assets/icons/<ID>.png'`.
   - `connect` validates and normalises credentials (never logs them).
   - Read methods call `requestJson(http, request, BROKER_ID, sensitiveValues)` and map responses
     with the helpers in `src/connectors/util.ts`. Use `notes()` for derived or missing fields.
3. Add `test/<id>.test.ts` using `MockHttpClient` and `jsonBody` from `test/helpers.ts`. Cover
   metadata, connect validation, each read method, auth/permission/rate-limit errors and that
   credentials never leak into errors.
4. Add a 64x64 PNG logo at `assets/icons/<ID>.png` (official site favicon or logo; a monogram
   only when the broker has no obtainable logo).
5. Register the connector in `src/connectors/index.ts`, export it from `src/index.ts`, and add a
   row to the supported-broker table above under its region.
6. Run `npm test` and `npm run typecheck`.

## Tests, build and licence

```bash
npm install          # runs prepare -> build
npm test             # builds and runs node --test dist/test/*.test.js
npm run typecheck
npm run example      # key-free DEMO sync
```

The package is [MIT licensed](LICENSE). No credentials, user data or internal URLs are committed.
