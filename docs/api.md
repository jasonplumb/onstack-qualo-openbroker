# OpenBroker API reference

Version `0.1.0`. Node.js 20 or later, ESM. Import everything from the package root.

- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Host API](#host-api)
- [Read methods](#read-methods)
- [Broker registry](#broker-registry)
- [Storage and keys](#storage-and-keys)
- [Connector interface](#connector-interface)
- [Normalized schema](#normalized-schema)
- [Error codes](#error-codes)
- [Broker credentials and key setup](#broker-credentials-and-key-setup)
- [Helper exports](#helper-exports)

## Quick start

Copy this into an `.mjs` file after installing `openbroker` (or into a TS file in this repo and import from `./src/index.js`). It needs no broker keys.

```js
import { createOpenBroker, generateEncryptionKey, MemoryStorage } from 'openbroker';

const openbroker = createOpenBroker({
  storage: new MemoryStorage(),
  encryptionKey: generateEncryptionKey(),
});

const userId = 'user_123';
await openbroker.connect('DEMO', userId);
const result = await openbroker.sync(userId);

console.log(JSON.stringify(result, null, 2));
```

For production, replace `MemoryStorage` with your own `StorageAdapter` and use a stable key:

```js
const openbroker = createOpenBroker({
  storage: myDatabaseStorage,
  encryptionKey: process.env.OPENBROKER_ENCRYPTION_KEY, // 32-byte key, base64 or 64-char hex
});
```

## Configuration

`createOpenBroker(options)` returns an `OpenBroker` instance. `new OpenBroker(options)` does the same.

| Option | Type | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `storage` | `StorageAdapter` | Yes | - | Host-owned persistence for encrypted connections and optional snapshots |
| `encryptionKey` | `string \| Uint8Array` | Yes | - | Exactly 32 bytes: base64, 64-char hex, or `Uint8Array`/`Buffer` |
| `httpClient` | `HttpClient` | No | `new FetchHttpClient()` | Inject a mock for tests or a wrapper for tracing/proxying |
| `connectors` | `Connector[]` | No | `[]` | Extra connectors added after `DEMO`, `TRADING212`, `ETORO`, `ALPACA` |
| `clock` | `() => Date` | No | `() => new Date()` | Injectable time source for tests |
| `syncDefaults.transactionLimit` | `number` | No | `100` | Passed to every `getTransactions` call during sync |
| `syncDefaults.maxTransactionPages` | `number` | No | `5` | Upstream page cap per broker endpoint |

Invalid options throw `OpenBrokerError` with code `INVALID_INPUT`.

## Host API

### `openbroker.connect(brokerId, userId, credentials = {})`

Verify a user's broker credentials with a read-only broker call, encrypt them, and save the connection through `storage`. Returns public connection metadata only. Credentials are never returned or logged.

**Input**

```json
{
  "brokerId": "TRADING212",
  "userId": "user_123",
  "credentials": {
    "apiKey": "API_KEY_FROM_T212",
    "apiSecret": "API_SECRET_FROM_T212",
    "accountType": "isa"
  }
}
```

**Output**

```json
{
  "brokerId": "TRADING212",
  "userId": "user_123",
  "connectedAt": "2026-12-15T12:00:00.000Z",
  "updatedAt": "2026-12-15T12:00:00.000Z"
}
```

- `brokerId` is case-insensitive. `'demo'` becomes `DEMO`.
- `credentials` defaults to `{}`; the demo connector needs no fields.
- Reconnecting the same broker updates `updatedAt`, replaces the encrypted payload, and keeps the original `connectedAt`.
- If the connector needs OAuth, this call throws `OAUTH_REQUIRED` with `details.authorizationUrl` and `details.state`. Use `beginOAuth` instead.

### `openbroker.beginOAuth(brokerId, userId, redirectUri?)`

Start an OAuth flow. No connector shipped in this build uses OAuth, but the contract and host API are ready for one.

**Input**

```json
{
  "brokerId": "LIGHTYEAR",
  "userId": "user_123",
  "redirectUri": "https://app.example.com/oauth/callback"
}
```

**Output**

```json
{
  "authorizationUrl": "https://broker.example.com/oauth/authorize?client_id=...&state=...",
  "state": "opaque-state-value",
  "redirectUri": "https://app.example.com/oauth/callback",
  "transaction": "opaque-connector-data"
}
```

Store `state` and `transaction` with the user's pending login. Do not put secrets in them. Throws `NOT_SUPPORTED` if the connector is API-key only, `UNKNOWN_BROKER` if the id is unknown, and `INVALID_BROKER_RESPONSE` if the connector does not return `oauth_required`.

### `openbroker.completeOAuth(brokerId, userId, callback)`

Exchange the OAuth callback for tokens, encrypt and save them.

**Input**

```json
{
  "brokerId": "LIGHTYEAR",
  "userId": "user_123",
  "callback": {
    "code": "authorization-code-from-broker",
    "state": "opaque-state-value",
    "redirectUri": "https://app.example.com/oauth/callback",
    "transaction": "opaque-connector-data"
  }
}
```

**Output**: same `ConnectionSummary` shape as `connect`.

Throws `INVALID_INPUT` if `code` is empty, `OAUTH_FAILED` if the connector does not return `connected`, and connector-specific auth errors if token exchange fails.

### `openbroker.getConnection(userId, brokerId)`

Return public connection metadata or `null`. Never returns credentials.

**Input**

```json
{
  "userId": "user_123",
  "brokerId": "TRADING212"
}
```

**Output**

```json
{
  "brokerId": "TRADING212",
  "userId": "user_123",
  "connectedAt": "2026-12-15T12:00:00.000Z",
  "updatedAt": "2026-12-15T12:00:00.000Z"
}
```

### Read methods

These calls decrypt the stored connection in memory for one read, then return normalized data. They do not save a snapshot. Errors such as `NOT_CONNECTED`, `AUTH_FAILED`, `PERMISSION_DENIED`, `RATE_LIMITED` and `NOT_FOUND` are thrown. Use `sync` when you want one failing broker to be reported without stopping the others.

| Call | Input | Output | Notes |
| --- | --- | --- | --- |
| `listConnections(userId)` | user id | `Promise<ConnectionSummary[]>` | Sorted by broker id. Public metadata only. |
| `listAccounts(userId, brokerId?)` | user id, optional broker id | `Promise<Account[]>` | All accounts across connections when `brokerId` is omitted; one connection when set. |
| `getAccount(userId, brokerId, accountId)` | user id, broker id, account id | `Promise<Account>` | Throws `NOT_FOUND` if the account id is not returned by that broker. |
| `getBalances(userId, brokerId, accountId)` | user id, broker id, account id | `Promise<Balance[]>` | Calls the connector's `getBalances`. |
| `getPositions(userId, brokerId, accountId)` | user id, broker id, account id | `Promise<Position[]>` | Calls the connector's `getPositions`. |
| `getTransactions(userId, brokerId, accountId, query?)` | user id, broker id, account id, `TransactionQuery` | `Promise<Transaction[]>` | Supports `from`, `to`, `limit`, `maxPages`. |
| `getOrders(userId, brokerId, accountId, query?)` | user id, broker id, account id, `OrderQuery` | `Promise<Order[]>` | Throws `NOT_SUPPORTED` if the connector has no `getOrders`. |
| `getOrder(userId, brokerId, accountId, orderId)` | user id, broker id, account id, order id | `Promise<Order>` | Scans a bounded order list (500 per page, up to 5 pages, default last 30 days); throws `NOT_FOUND` if absent. |
| `getHoldings(userId, brokerId, accountId)` | user id, broker id, account id | `Promise<AccountHoldings>` | Returns `{ account, balances, positions, orders }`. |

Input example for `getOrders`:

```json
{
  "userId": "user_123",
  "brokerId": "ALPACA",
  "accountId": "1d9eed04-be39-4e01-9b84-a48ac5bbafcf",
  "query": {
    "status": "all",
    "days": 30,
    "limit": 100,
    "maxPages": 5
  }
}
```

`listAccounts`, `getAccount` and the direct read methods return broker ids in each item. Connection ids are broker ids in openbroker. To read all accounts for every connection, call `listAccounts(userId)` without a broker id.

### `openbroker.sync(userId)`

Read all connections for a user, call the relevant connectors, and return normalized data. A failing broker is reported in its own `brokers[]` entry and does not stop other brokers.

**Input**

```json
{
  "userId": "user_123"
}
```

**Output (truncated but structurally complete)**

```json
{
  "userId": "user_123",
  "syncedAt": "2026-12-15T12:00:00.000Z",
  "brokers": [
    {
      "brokerId": "ETORO",
      "status": "ok",
      "accounts": [
        {
          "account": {
            "id": "98765",
            "brokerId": "ETORO",
            "name": "eToro Trading account",
            "type": "individual",
            "currency": "USD",
            "isDemo": false,
            "status": "active"
          },
          "balances": [
            {
              "accountId": "98765",
              "brokerId": "ETORO",
              "currency": "USD",
              "cash": "1000",
              "buyingPower": "1000",
              "marketValue": null,
              "totalValue": null,
              "updatedAt": "2026-12-15T12:00:00.000Z",
              "fieldNotes": {
                "marketValue": "Not supplied by the eToro PnL endpoint. Sum normalized positions for market value.",
                "totalValue": "Not supplied by the eToro PnL endpoint. Compute cash plus market value from normalized data."
              }
            }
          ],
          "positions": [],
          "transactions": []
        }
      ]
    },
    {
      "brokerId": "TRADING212",
      "status": "error",
      "accounts": [],
      "error": {
        "code": "PERMISSION_DENIED",
        "message": "The API key does not have the permission required for this request.",
        "retryable": false,
        "brokerId": "TRADING212",
        "details": {
          "httpStatus": 403,
          "brokerMessage": "Scope( portfolio ) missing for API key"
        }
      }
    }
  ]
}
```

- If no brokers are connected, `brokers` is `[]`.
- `brokers[]` is sorted by `brokerId`.
- Accounts, balances, positions and transactions are in the connector's order (transactions are newest first).
- If `storage.saveSyncSnapshot` exists, it is called with this object. No credentials are included.
- If `storage.listConnections` or `saveSyncSnapshot` fails, `sync` throws `STORAGE_ERROR`.
- Sync makes sequential calls. It does not retry automatically.

### `openbroker.disconnect(brokerId, userId)`

Decrypt the stored credentials, call the connector's `disconnect` hook, then delete the local connection. If the hook fails, local credentials are still deleted and the connector error is rethrown.

**Input**

```json
{
  "brokerId": "TRADING212",
  "userId": "user_123"
}
```

**Output**: none (`void`). The method resolves to `undefined`.

Throws `NOT_CONNECTED` if the user has no stored connection for that broker. Broker ids are case-insensitive.

### `openbroker.listConnectors()`

List registered connectors, sorted by id.

**Input**: none.

**Output**

```json
[
  {
    "id": "ALPACA",
    "name": "Alpaca",
    "version": "1.0.0",
    "authType": "credentials",
    "capabilities": { "read": true, "write": false },
    "documentationUrl": "https://docs.alpaca.markets/reference"
  },
  {
    "id": "DEMO",
    "name": "Demo (fake broker)",
    "version": "1.0.0",
    "authType": "none",
    "capabilities": { "read": true, "write": false }
  },
  {
    "id": "ETORO",
    "name": "eToro",
    "version": "1.0.0",
    "authType": "credentials",
    "capabilities": { "read": true, "write": false },
    "documentationUrl": "https://api-portal.etoro.com/"
  },
  {
    "id": "TRADING212",
    "name": "Trading 212",
    "version": "1.0.0",
    "authType": "credentials",
    "capabilities": { "read": true, "write": false },
    "documentationUrl": "https://docs.trading212.com/api/introduction"
  }
]
```

### `openbroker.registry`

The public `ConnectorRegistry` instance, for advanced use.

| Call | Input | Output / behavior |
| --- | --- | --- |
| `registry.register(connector)` | A `Connector` | Returns the registry for chaining. Throws `INVALID_INPUT` on a duplicate id. Ids are normalised to upper case. |
| `registry.get(brokerId)` | `string` | Returns `Connector \| undefined`. |
| `registry.require(brokerId)` | `string` | Returns `Connector` or throws `UNKNOWN_BROKER`. |
| `registry.has(brokerId)` | `string` | Returns `boolean`. |
| `registry.list()` | none | Returns `ConnectorMetadata[]`, sorted by upper-case id. |

Example:

```json
{
  "brokerId": "TRADING212"
}
```

`registry.get('trading212')` returns the connector object; `registry.list()` returns the same metadata array as `openbroker.listConnectors()`.

## Storage and keys

### `StorageAdapter`

Implement this interface with your database or secret store. The library never supplies a database. All methods are async.

| Method | Input | Output |
| --- | --- | --- |
| `saveConnection(connection)` | `StoredConnection` | `Promise<void>` |
| `getConnection(userId, brokerId)` | strings | `Promise<StoredConnection \| null>` |
| `listConnections(userId)` | string | `Promise<StoredConnection[]>` |
| `deleteConnection(userId, brokerId)` | strings | `Promise<void>` |
| `saveSyncSnapshot(userId, snapshot)` (optional) | string, `SyncResult` | `Promise<void>` |
| `getSyncSnapshot(userId)` (optional) | string | `Promise<SyncResult \| null>` |

`StoredConnection` input example (the encrypted payload is the only form storage receives):

```json
{
  "userId": "user_123",
  "brokerId": "TRADING212",
  "connectedAt": "2026-12-15T12:00:00.000Z",
  "updatedAt": "2026-12-15T12:00:00.000Z",
  "credentials": {
    "alg": "aes-256-gcm",
    "version": 1,
    "iv": "base64-12-byte-iv",
    "tag": "base64-16-byte-tag",
    "ciphertext": "base64-ciphertext"
  }
}
```

`MemoryStorage` is an in-memory `StorageAdapter` with optional snapshot methods. Use it only for tests, examples and local development. It returns deep copies so callers cannot mutate stored records by reference.

### Key helpers

| Call | Input | Output | Notes |
| --- | --- | --- | --- |
| `generateEncryptionKey()` | none | `string` | Random 32-byte key as base64. |
| `parseEncryptionKey(input)` | base64 string, 64-char hex, `Uint8Array`, `Buffer` | `Buffer` | Validates length is 32 bytes; throws `INVALID_INPUT` otherwise. |
| `encryptCredentials(credentials, masterKey, userId, brokerId)` | credentials object, 32-byte `Buffer`, user id, broker id | `EncryptedPayload` | Fresh IV each call; AAD binds user and broker. |
| `decryptCredentials(payload, masterKey, userId, brokerId)` | `EncryptedPayload`, `Buffer`, strings | `Credentials` | Throws `KEY_DECRYPTION_FAILED` on wrong key, wrong user/broker, or tampering. |

Encrypted payload example:

```json
{
  "alg": "aes-256-gcm",
  "version": 1,
  "iv": "base64-12-byte-iv",
  "tag": "base64-16-byte-tag",
  "ciphertext": "base64-ciphertext"
}
```

Hosts normally do not call the encrypt/decrypt helpers directly. See [`architecture.md`](architecture.md#how-keys-are-stored) for the key derivation details.

## Connector interface

Every broker implements this interface. Built-in connectors are stateless; `http` and `clock` arrive in the request/context.

| Method | Input | Output |
| --- | --- | --- |
| `metadata` | readonly property | `ConnectorMetadata` |
| `connect(request)` | `ConnectRequest` | `Promise<ConnectResponse>` |
| `listAccounts(context)` | `ConnectorContext` | `Promise<Account[]>` |
| `getBalances(context, accountId)` | context, account id | `Promise<Balance[]>` |
| `getPositions(context, accountId)` | context, account id | `Promise<Position[]>` |
| `getTransactions(context, accountId, query?)` | context, account id, `TransactionQuery` | `Promise<Transaction[]>` |
| `getOrders?(context, accountId, query?)` | context, account id, `OrderQuery` | `Promise<Order[]>` | Optional read extension for brokers that expose orders. |
| `disconnect(context)` | `ConnectorContext` | `Promise<void>` |

`ConnectRequest` JSON example:

```json
{
  "userId": "user_123",
  "auth": {
    "type": "credentials",
    "credentials": {
      "apiKey": "API_KEY",
      "apiSecret": "API_SECRET"
    }
  }
}
```

`ConnectRequest` for OAuth begin or exchange uses `auth.type = "oauth"`:

```json
{
  "userId": "user_123",
  "auth": {
    "type": "oauth",
    "stage": "exchange",
    "code": "authorization-code",
    "state": "opaque-state-value",
    "redirectUri": "https://app.example.com/oauth/callback",
    "transaction": "opaque-connector-data"
  }
}
```

`ConnectResponse` is one of:

```json
{
  "status": "connected",
  "credentials": {
    "apiKey": "API_KEY",
    "apiSecret": "API_SECRET"
  },
  "accountCount": 1
}
```

```json
{
  "status": "oauth_required",
  "authorizationUrl": "https://broker.example.com/oauth/authorize?...",
  "state": "opaque-state-value",
  "redirectUri": "https://app.example.com/oauth/callback",
  "transaction": "opaque-connector-data"
}
```

`ConnectorContext` contains `userId`, decrypted `credentials` (in memory only), `http`, and `clock`.

`TransactionQuery`:

```json
{
  "from": "2026-01-01",
  "to": "2026-12-15",
  "limit": 100,
  "maxPages": 5
}
```

`from` and `to` are inclusive. `to` as a date-only string includes the full UTC day. Invalid dates throw `INVALID_INPUT`. `limit` and `maxPages` must be positive integers.

Built-in `AlpacaConnector`, `Trading212Connector`, `EtoroConnector` and `DemoConnector` classes are exported for tests or advanced use. A host normally uses `openbroker.registry` or `connect`.

## Normalized schema

All connectors return the same four models.

### Rules

- **Money and quantity are decimal strings**, not JSON numbers: `"1234.56"`, not `1234.56`. They never use exponent notation. Use the exported decimal helpers for arithmetic.
- **Currency is an ISO 4217 code**, upper case, for example `USD`, `GBP`, `EUR`.
- **Timestamps are ISO 8601 strings** with a timezone, for example `2026-12-15T12:00:00.000Z`.
- **Account ids are unique within a broker.** The host keys data by `(brokerId, accountId)`.
- **`null` means the broker did not supply the value** or it cannot be derived. `fieldNotes` explains why. Notes are also used when a value is derived.
- **Positions use one currency for every money field.** `quantity` is absolute; `side` carries direction.
- **Transactions are newest first.** `amount` is a signed cash amount unless `fieldNotes.amount` says otherwise.

### Account

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | Yes | Stable broker account id |
| `brokerId` | string | Yes | Upper-case broker id |
| `name` | string | Yes | Display name |
| `type` | enum | Yes | `individual`, `isa`, `retirement`, `margin`, `cash`, `crypto`, `demo`, `other` |
| `currency` | string | Yes | Primary account currency |
| `isDemo` | boolean | Yes | True for paper/demo |
| `status` | enum | Yes | `active`, `closed`, `unknown` |

```json
{
  "id": "demo-invest",
  "brokerId": "DEMO",
  "name": "Demo Invest",
  "type": "individual",
  "currency": "USD",
  "isDemo": true,
  "status": "active"
}
```

### Balance

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `accountId` | string | Yes | Account this balance belongs to |
| `brokerId` | string | Yes | Broker id |
| `currency` | string | Yes | Currency of all money fields in this balance |
| `cash` | decimal string | Yes | Total cash, including reserved cash if reported |
| `buyingPower` | decimal string \| null | Yes | Spendable amount when reported |
| `marketValue` | decimal string \| null | Yes | Value of open positions when reported |
| `totalValue` | decimal string \| null | Yes | Total account value when reported |
| `updatedAt` | ISO timestamp | Yes | When the value was read |
| `fieldNotes` | object | No | Notes keyed by field name |

```json
{
  "accountId": "98765",
  "brokerId": "ETORO",
  "currency": "USD",
  "cash": "1000",
  "buyingPower": "1000",
  "marketValue": null,
  "totalValue": null,
  "updatedAt": "2026-12-15T12:00:00.000Z",
  "fieldNotes": {
    "marketValue": "Not supplied by the eToro PnL endpoint. Sum normalized positions for market value.",
    "totalValue": "Not supplied by the eToro PnL endpoint. Compute cash plus market value from normalized data."
  }
}
```

### Position

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | Yes | Stable position id within the broker/account |
| `accountId` | string | Yes | Account id |
| `brokerId` | string | Yes | Broker id |
| `symbol` | string | Yes | Broker symbol or ticker |
| `name` | string \| null | Yes | Instrument name |
| `assetClass` | enum | Yes | `equity`, `etf`, `fund`, `crypto`, `option`, `forex`, `bond`, `commodity`, `other` |
| `currency` | string | Yes | Currency for all money fields in this position |
| `quantity` | decimal string | Yes | Absolute units, greater than or equal to zero |
| `side` | enum | Yes | `long` or `short` |
| `price` | decimal string \| null | Yes | Current price per unit |
| `averagePrice` | decimal string \| null | Yes | Average cost per unit |
| `costBasis` | decimal string \| null | Yes | Total cost (`averagePrice × quantity` when derived) |
| `marketValue` | decimal string \| null | Yes | Current value |
| `unrealizedPnl` | decimal string \| null | Yes | Unrealized profit/loss |
| `asOf` | ISO timestamp | Yes | Price/value timestamp |
| `fieldNotes` | object | No | Notes keyed by field name |

```json
{
  "id": "VWRL_LSE_ETF",
  "accountId": "123456",
  "brokerId": "TRADING212",
  "symbol": "VWRL_LSE_ETF",
  "name": "Vanguard FTSE All-World UCITS ETF",
  "assetClass": "other",
  "currency": "GBP",
  "quantity": "12",
  "side": "long",
  "price": "112.4",
  "averagePrice": "101.25",
  "costBasis": "1215",
  "marketValue": "1348.8",
  "unrealizedPnl": "133.8",
  "asOf": "2026-12-15T12:00:00.000Z",
  "fieldNotes": {
    "assetClass": "Trading 212 does not classify instruments as stock, ETF or other in this endpoint.",
    "costBasis": "Derived as averagePricePaid × quantity, in instrument currency.",
    "marketValue": "Derived as currentPrice × quantity, in instrument currency.",
    "unrealizedPnl": "Derived as marketValue − costBasis, in instrument currency."
  }
}
```

### Transaction

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | Yes | Stable transaction id within the broker/account |
| `accountId` | string | Yes | Account id |
| `brokerId` | string | Yes | Broker id |
| `type` | enum | Yes | `buy`, `sell`, `dividend`, `deposit`, `withdrawal`, `fee`, `interest`, `transfer`, `split`, `other` |
| `status` | enum | Yes | `settled`, `pending`, `cancelled`, `unknown` |
| `symbol` | string \| null | Yes | Instrument symbol if applicable |
| `name` | string \| null | Yes | Instrument name if applicable |
| `currency` | string | Yes | Currency of money fields on this transaction |
| `quantity` | decimal string \| null | Yes | Units bought, sold or held for a dividend |
| `price` | decimal string \| null | Yes | Price per unit when supplied |
| `costBasis` | decimal string \| null | Yes | Cost basis attributed to the transaction when supplied/derived |
| `amount` | decimal string \| null | Yes | Signed cash movement, or another measure noted in `fieldNotes.amount` |
| `fee` | decimal string \| null | Yes | Fee when supplied |
| `tradeDate` | ISO timestamp | Yes | Trade, payment or movement time |
| `settlementDate` | ISO timestamp \| null | Yes | Settlement time if supplied |
| `description` | string \| null | Yes | Human-readable description |
| `fieldNotes` | object | No | Notes keyed by field name |

```json
{
  "id": "demo-tx-2",
  "accountId": "demo-invest",
  "brokerId": "DEMO",
  "type": "buy",
  "status": "settled",
  "symbol": "AAPL",
  "name": "Apple Inc.",
  "currency": "USD",
  "quantity": "5",
  "price": "205",
  "costBasis": "1025",
  "amount": "-1025",
  "fee": "0",
  "tradeDate": "2026-02-10T14:30:00.000Z",
  "settlementDate": "2026-02-12T14:30:00.000Z",
  "description": "Buy 5 AAPL"
}
```

Cash movement with no applicable instrument fields:

```json
{
  "id": "demo-tx-1",
  "accountId": "demo-invest",
  "brokerId": "DEMO",
  "type": "deposit",
  "status": "settled",
  "symbol": null,
  "name": null,
  "currency": "USD",
  "quantity": null,
  "price": null,
  "costBasis": null,
  "amount": "5000",
  "fee": null,
  "tradeDate": "2026-01-05T10:00:00.000Z",
  "settlementDate": "2026-01-05T10:00:00.000Z",
  "description": "Initial demo deposit",
  "fieldNotes": {
    "symbol": "Not applicable to a cash deposit.",
    "name": "Not applicable to a cash deposit.",
    "quantity": "Not applicable to a cash deposit.",
    "price": "Not applicable to a cash deposit.",
    "costBasis": "Not applicable to a cash deposit.",
    "fee": "No fee was charged on this deposit."
  }
}
```

### Order

Orders use the same decimal-string and ISO-timestamp rules as the other models. `quantity` and `filledQuantity` are absolute; `side` carries direction.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | Yes | Stable order id within the broker |
| `accountId` | string | Yes | Account id |
| `brokerId` | string | Yes | Broker id |
| `symbol` | string \| null | Yes | Instrument symbol if supplied |
| `name` | string \| null | Yes | Instrument name if supplied |
| `assetClass` | enum | Yes | Same asset classes as positions |
| `side` | enum | Yes | `buy` or `sell` |
| `type` | enum | Yes | `market`, `limit`, `stop`, `stop_limit`, `trailing_stop`, `other` |
| `status` | enum | Yes | `open`, `partially_filled`, `filled`, `cancelled`, `expired`, `rejected`, `unknown` |
| `timeInForce` | enum | Yes | `day`, `gtc`, `gtd`, `opg`, `cls`, `ioc`, `fok`, `other` |
| `currency` | string \| null | Yes | Currency for prices and cash fields |
| `quantity` | decimal string \| null | Yes | Absolute requested units |
| `filledQuantity` | decimal string \| null | Yes | Absolute filled units |
| `limitPrice` | decimal string \| null | Yes | Limit price when applicable |
| `stopPrice` | decimal string \| null | Yes | Stop price when applicable |
| `triggerPrice` | decimal string \| null | Yes | Separate trigger or reference rate when reported |
| `averageFillPrice` | decimal string \| null | Yes | Average fill price when reported |
| `fee` | decimal string \| null | Yes | Fee when supplied |
| `createdAt` | ISO timestamp | Yes | Order creation time |
| `updatedAt` | ISO timestamp \| null | Yes | Last update time when supplied; some connectors use read time with a note |
| `submittedAt` | ISO timestamp \| null | Yes | Submission time when supplied |
| `filledAt` | ISO timestamp \| null | Yes | Fill time when supplied |
| `cancelledAt` | ISO timestamp \| null | Yes | Cancel time when supplied |
| `expiresAt` | ISO timestamp \| null | Yes | Expiry time when supplied |
| `description` | string \| null | Yes | Human-readable description |
| `legs` | `OrderLeg[]` | Yes | At least one leg. Shipped connectors map single-leg orders. |
| `fieldNotes` | object | No | Notes keyed by field name |

```json
{
  "id": "order-1",
  "accountId": "demo-invest",
  "brokerId": "DEMO",
  "symbol": "AAPL",
  "name": "Apple Inc.",
  "assetClass": "equity",
  "side": "buy",
  "type": "market",
  "status": "filled",
  "timeInForce": "day",
  "currency": "USD",
  "quantity": "5",
  "filledQuantity": "5",
  "limitPrice": null,
  "stopPrice": null,
  "triggerPrice": null,
  "averageFillPrice": "205",
  "fee": "0",
  "createdAt": "2026-12-10T14:30:00.000Z",
  "updatedAt": "2026-12-10T14:30:00.000Z",
  "submittedAt": "2026-12-10T14:30:00.000Z",
  "filledAt": "2026-12-10T14:30:00.000Z",
  "cancelledAt": null,
  "expiresAt": null,
  "description": "Buy 5 AAPL",
  "legs": [
    {
      "symbol": "AAPL",
      "name": "Apple Inc.",
      "assetClass": "equity",
      "side": "buy",
      "quantity": "5",
      "filledQuantity": "5",
      "averageFillPrice": "205",
      "status": "filled"
    }
  ],
  "fieldNotes": {
    "limitPrice": "Not applicable to a market order.",
    "stopPrice": "Not applicable to a market order.",
    "triggerPrice": "Not applicable to a market order."
  }
}
```

`OrderQuery` fields:

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `status` | `all` \| `open` \| `closed` \| `executed` | `all` | `executed` means filled orders. |
| `from` | date or ISO timestamp | 30 days ago, or `days` | Inclusive start. Overrides `days`. |
| `to` | date or ISO timestamp | now | Inclusive end. Date-only includes the full UTC day. |
| `days` | positive number | `30` | Capped at 90. Ignored when `from` is set. |
| `limit` | positive integer | `100` | Capped at 10000. |
| `maxPages` | positive integer | `5` | Capped at 50 per upstream endpoint. |

### SyncResult

| Field | Type | Notes |
| --- | --- | --- |
| `userId` | string | Host user id |
| `syncedAt` | ISO timestamp | Start of snapshot assembly |
| `brokers` | `BrokerSyncResult[]` | Sorted by broker id |
| `brokers[].brokerId` | string | Broker id |
| `brokers[].status` | `ok` \| `error` | Per-broker status |
| `brokers[].accounts` | `SyncAccountResult[]` | Empty on error |
| `brokers[].accounts[].account` | `Account` | Account |
| `brokers[].accounts[].balances` | `Balance[]` | Balances |
| `brokers[].accounts[].positions` | `Position[]` | Positions |
| `brokers[].accounts[].transactions` | `Transaction[]` | Transactions |
| `brokers[].error` | `SyncErrorInfo` | Present when `status` is `error` |

`SyncErrorInfo` is `{ code, message, retryable, brokerId?, details? }`.

## Error codes

All library errors are `OpenBrokerError` instances with `code`, `message`, `retryable`, optional `brokerId`, and optional `details`.

```json
{
  "name": "OpenBrokerError",
  "code": "RATE_LIMITED",
  "message": "Broker rate limit reached. Retry later.",
  "retryable": true,
  "brokerId": "TRADING212",
  "details": {
    "httpStatus": 429,
    "brokerMessage": "Limited",
    "retryAfterSeconds": 30
  }
}
```

| Code | Meaning | Default `retryable` |
| --- | --- | --- |
| `INVALID_INPUT` | Missing or invalid caller input, credential fields or encryption key | false |
| `UNKNOWN_BROKER` | No connector is registered for that id | false |
| `NOT_CONNECTED` | No stored connection exists for that user and broker | false |
| `AUTH_FAILED` | Broker rejected the credentials (HTTP 401) | false |
| `PERMISSION_DENIED` | Key lacks the required permission (HTTP 403) | false |
| `OAUTH_REQUIRED` | The connector needs OAuth; `details` includes authorization URL and state | false |
| `OAUTH_FAILED` | OAuth exchange did not return a connected result | false |
| `NOT_FOUND` | Broker resource was not found (HTTP 404) | false |
| `RATE_LIMITED` | Broker rate limit reached (HTTP 429) | true |
| `BROKER_UNAVAILABLE` | Broker returned HTTP 5xx | true |
| `BROKER_ERROR` | Other non-2xx broker response or unexpected connector failure | false |
| `INVALID_BROKER_RESPONSE` | Broker returned a malformed or incomplete payload | false |
| `NETWORK_ERROR` | Timeout, transport failure or HTTP 408 | true |
| `NOT_SUPPORTED` | Connector does not support that auth method | false |
| `STORAGE_ERROR` | Host `StorageAdapter` failed | false |
| `KEY_DECRYPTION_FAILED` | Wrong master key, wrong user/broker, or tampered ciphertext | false |

Useful helpers:

- `isOpenBrokerError(value)` returns `true` for `OpenBrokerError` instances.
- `toErrorInfo(error, brokerId?)` returns a safe, JSON-ready `SyncErrorInfo`. Unknown errors become a generic `BROKER_ERROR`; their raw message is not echoed.

## Broker credentials and key setup

### DEMO

No credentials. Call:

```json
{
  "brokerId": "DEMO",
  "userId": "user_123",
  "credentials": {}
}
```

It returns two fake accounts (`demo-invest` in USD and `demo-isa` in GBP) with fixed data.

### ALPACA

Credentials:

```json
{
  "apiKey": "APCA_API_KEY_ID_FROM_ALPACA",
  "apiSecret": "APCA_API_SECRET_KEY_FROM_ALPACA",
  "environment": "live"
}
```

- `apiKey` and `apiSecret` are required strings. Alpaca calls them the API key ID and secret key.
- `environment` is optional: `live` (default) or `paper`. Use `paper` for paper keys and `live` for live keys. Paper requests go to `https://paper-api.alpaca.markets`; live requests go to `https://api.alpaca.markets`. A key pair only works on its matching host.
- Authentication uses the `APCA-API-KEY-ID` and `APCA-API-SECRET-KEY` headers.
- `connect` verifies the key pair with `GET /v2/account`.
- The connector calls only these GET endpoints: `/v2/account`, `/v2/positions`, `/v2/account/activities`, `/v2/orders`.
- `getOrders` reads open, closed or all orders with `limit=500`, `direction=desc`, `nested=false`, and ID-cursor paging. It maps order type, status, side, quantities, limit/stop/fill prices and timestamps. `status: 'executed'` returns filled orders.
- `listAccounts` returns one account. Paper accounts have `isDemo: true` and the name `Alpaca paper account`; live accounts have `isDemo: false` and the name `Alpaca account`.
- `getBalances` maps `cash`, `buying_power`, `equity` (or deprecated `portfolio_value`) and derives `marketValue` as `long_market_value + short_market_value`. If those fields are missing it uses `position_market_value`, otherwise `null` with a note.
- `getPositions` maps `qty`, `side`, `current_price`, `avg_entry_price`, `cost_basis`, `market_value` and `unrealized_pl` as decimal strings. `asset_class` maps `us_equity` to `equity`, `us_option` to `option` and `crypto` to `crypto`. Alpaca positions do not return a currency or instrument name, so `currency` is `USD` and `name` is `null`, both with notes.
- `getTransactions` reads account activities with `page_size=100`, `direction=desc` and `page_token` pagination, bounded by `maxPages`. `FILL` activities map to `buy` or `sell` (including `sell_short` as `sell`); `DIV*`/`CGD` map to `dividend`; `CSD` to `deposit`; `CSW` to `withdrawal`; `INT` to `interest`; fees and withholding to `fee`; journals and ACATS to `transfer`; `SPLIT`/`SSP` to `split`; anything else to `other`. FILL `amount` is derived as `price × quantity`, signed by side. Activities do not include per-transaction cost basis, instrument names or a separate settlement date, so those fields are `null` with notes. Non-trade `date` values without a time are set to midnight UTC with a note.
- Dashboard key pairs are full-account keys. Alpaca Connect (OAuth) is not implemented. The connector is read-only because it calls only GET endpoints, not because of a key scope.
- `disconnect` does not call Alpaca. Delete or regenerate the key pair in the Alpaca dashboard to revoke it.

**Create an Alpaca key (paper or live)**

1. Sign in to the Alpaca dashboard at [app.alpaca.markets](https://app.alpaca.markets/).
2. Choose the **Paper** or **Live** account you want to connect.
3. Open the API keys page for that account and generate a new key pair.
4. Copy the **API key ID** and **secret key** immediately. The secret key is shown once.
5. Store both values in your secret manager. Call `openbroker.connect('ALPACA', userId, { apiKey, apiSecret, environment: 'live' | 'paper' })` with the environment that matches the key pair.
6. For a safe first check, use paper keys with `environment: 'paper'` and the paper host.
7. To revoke access, delete or regenerate the key pair in the Alpaca dashboard, then call `openbroker.disconnect('ALPACA', userId)` to remove the stored connection.

Official references: [Alpaca authentication](https://docs.alpaca.markets/docs/authentication) and [Trading API reference](https://docs.alpaca.markets/reference).

### TRADING212

Credentials:

```json
{
  "apiKey": "API_KEY_FROM_T212",
  "apiSecret": "API_SECRET_FROM_T212",
  "accountType": "invest",
  "environment": "live"
}
```

- `apiKey` and `apiSecret` are required strings.
- `accountType` is optional: `invest` (default) or `isa`. Use `isa` for a Stocks & Shares ISA. It sets the normalized account type. Trading 212's API is limited to Invest and Stocks & Shares ISA accounts, not SIPP or CFD accounts.
- `environment` is optional: `live` (default) or `demo`. Use `demo` with a Practice key pair. Live requests go to `https://live.trading212.com/api/v0`; practice requests go to `https://demo.trading212.com/api/v0`. Demo accounts have `isDemo: true`.
- Authentication is HTTP Basic with `apiKey:apiSecret`.
- The connector calls only these read endpoints: `/equity/account/summary`, `/equity/positions`, `/equity/orders` (active orders), `/equity/history/orders`, `/equity/history/transactions`, `/equity/history/dividends`.
- `getOrders` combines active orders and historical orders. Active orders have `status: 'open'` or another mapped status; historical items use `fill.price` as `averageFillPrice` and `fill.filledAt` as `filledAt`.
- Trades are mapped from filled historical orders; cost basis per fill is not supplied, so `costBasis` is `null` with a note.
- Cash movements map deposits, withdrawals, fees, transfers and interest. Dividends come from the dividends endpoint.
- `assetClass` is `other` with a note because the endpoint does not distinguish stocks from ETFs.

**Create a Trading 212 key (read-only)**

1. Sign in to Trading 212 on the web and open the Invest or Stocks & Shares ISA account you want to connect.
2. Open **Settings → API (Beta)**.
3. Read and accept the API risk warning and API terms. Trading 212 requires this before it shows the key controls.
4. Choose **Generate API key**. When choosing permissions, keep only the read permissions needed by this connector:
   - `account` for the account summary and cash;
   - `portfolio` for positions;
   - `orders:read` for active orders;
   - `history:orders` for historical orders/fills;
   - `history:transactions` for cash movements;
   - `history:dividends` for dividends.
   Do **not** enable order placement or any write/order permission.
5. Copy the **API key** and **API secret** straight away. The secret is shown once. Optionally add an IP allow-list.
6. Store both values in your secret manager. Call `openbroker.connect('TRADING212', userId, { apiKey, apiSecret, accountType: 'invest' | 'isa' })`.
7. To revoke access, delete the key in **Settings → API (Beta)**, then call `openbroker.disconnect('TRADING212', userId)` to remove the stored connection.

The UI label can change. Official references: [Trading 212 API key help article](https://helpcentre.trading212.com/hc/en-us/articles/14584770928157-Trading-212-API-key) and [API authentication docs](https://docs.trading212.com/api/section/authentication).

### ETORO

Credentials:

```json
{
  "apiKey": "PUBLIC_API_KEY_FROM_ETORO",
  "userKey": "USER_KEY_FROM_ETORO"
}
```

- `apiKey` is the eToro **Public API Key**, sent as `x-api-key`.
- `userKey` is the **User Key**, sent as `x-user-key`.
- The connector also sends a fresh `x-request-id` UUID on every request.
- It calls only these read endpoints: `/api/v1/balances`, `/api/v1/trading/info/real/pnl`, `/api/v1/market-data/instruments`, `/api/v1/trading/info/trade/history`, and `/api/v1/trading/info/real/portfolio` for pending orders.
- It uses the real Trading account. Demo keys are not supported by this connector yet.
- `getOrders` returns pending orders from the real portfolio endpoint. eToro's public API has no list-all-orders endpoint, so `status: 'closed'` and `status: 'executed'` return `[]`; closed trades remain in `getTransactions`.
- Positions are normalized to USD when eToro returns `openConversionRate` / `closeConversionRate`. If a rate is missing, the note in `fieldNotes` says so.
- Trade history does not return a conversion rate. `price`, `costBasis` and `netProfit` usage are explained in `fieldNotes`; closed trades use transaction type `other`.

**Create an eToro key (read-only)**

1. Sign in to eToro on the web. Key management is in the website, not the mobile app. Your account must be fully verified.
2. Open **Settings → Trading → API Key Management**.
3. Choose **Create New Key**.
4. Enter a name, choose the **Real** environment (this connector uses real Trading endpoints), and choose **Read** permission only. Do **not** select **Write** or trading permission.
5. Optionally set an expiry and IP allow-list.
6. Create the key and copy both the **Public API Key** (`x-api-key`) and the **User Key** (`x-user-key`). Store them in your secret manager.
7. Call `openbroker.connect('ETORO', userId, { apiKey, userKey })`.
8. To revoke access, delete the key in **API Key Management**, then call `openbroker.disconnect('ETORO', userId)`.

Country rules vary. For example, eToro documents that Singapore residents with real-account keys get read-only access. Check the official [authentication guide](https://api-portal.etoro.com/core/getting-started/authentication) and [help article](https://help.etoro.com/s/article/Does-eToro-offer-an-API?language=en_GB).

## Helper exports

### `FetchHttpClient`

Default transport built on global `fetch`.

```ts
const client = new FetchHttpClient(15000); // optional default timeout in ms
const response = await client.request({
  method: 'GET',
  url: 'https://example.test/resource',
  query: { limit: 50 },
  headers: { accept: 'application/json' },
  timeoutMs: 10000,
});
```

Output (`HttpResponse`):

```json
{
  "status": 200,
  "headers": { "content-type": "application/json" },
  "data": {}
}
```

Non-2xx responses are returned, not thrown, by `request`. Network failures and timeouts throw `NETWORK_ERROR` (retryable). Requests and responses are not logged.

### `requestJson(http, request, brokerId, sensitiveValues?)`

Connector helper. Calls `http.request`, returns `response.data` on 2xx, and maps non-2xx statuses to safe `OpenBrokerError`s (401, 403, 404, 429, 408, 5xx, other). Pass credential strings in `sensitiveValues`; sensitive header values are collected automatically. Any matching text in broker error messages is replaced with `[redacted]`.

### Decimal helpers

| Call | Example input | Example output |
| --- | --- | --- |
| `toDecimal(value)` | `0.0000001` or `"001.2500"` | `"0.0000001"` or `"1.25"` |
| `addDecimals(a, b)` | `"0.1"`, `"0.2"` | `"0.3"` |
| `subtractDecimals(a, b)` | `"1157.5"`, `"1025"` | `"132.5"` |
| `multiplyDecimals(a, b)` | `"101.25"`, `"12"` | `"1215"` |
| `absDecimal(value)` | `"-12.50"` | `"12.5"` |
| `isNegativeDecimal(value)` | `"-1.5"` | `true` |

All accept a numeric string or finite number and return a normalized decimal string. Invalid input throws `INVALID_INPUT`. They use BigInt integer arithmetic, not floating point.
