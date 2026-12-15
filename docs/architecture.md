# Architecture

OpenBroker is a small library, not a service. A host app owns the database, the master encryption key, the user session and the UI. OpenBroker owns the broker contract, normalization, credential encryption and the sync loop.

## Pieces

```text
Host app (Qualo, another repo, CLI, worker)
  |
  |  createOpenBroker({ storage, encryptionKey, httpClient?, connectors? })
  v
OpenBroker  (src/core/openbroker.ts)
  |-- ConnectorRegistry (src/core/registry.ts)
  |     |-- DEMO       -> src/connectors/demo/
  |     |-- ALPACA     -> src/connectors/alpaca/
  |     |-- TRADING212 -> src/connectors/trading212/
  |     `-- ETORO      -> src/connectors/etoro/
  |-- KeyVault (src/core/keys.ts)
  |     `-- HKDF per user -> AES-256-GCM
  |-- StorageAdapter (supplied by the host)
  |     `-- connections (encrypted) + optional normalized snapshots
  `-- HttpClient (fetch by default, injectable for tests)
        `-- broker REST APIs (read-only GET calls)
```

| Piece | File | Job |
| --- | --- | --- |
| Types | `src/core/types.ts` | Connector interface, normalized models, sync results, HTTP types |
| Errors | `src/core/errors.ts` | Stable error codes and safe JSON error info |
| Decimal | `src/core/decimal.ts` | Exact decimal-string add, subtract and multiply |
| Keys | `src/core/keys.ts` | Key parsing, per-user derivation, AES-256-GCM encrypt/decrypt |
| Storage | `src/core/storage.ts` | `StorageAdapter` contract and in-memory test adapter |
| HTTP | `src/core/http.ts` | Fetch transport, status mapping, credential redaction |
| Registry | `src/core/registry.ts` | Register, look up and list connectors by broker id |
| Host API | `src/core/openbroker.ts` | Connect, OAuth, direct reads, sync, disconnect and snapshot persistence |
| Connectors | `src/connectors/<broker>/` | One folder per broker: auth, endpoints, mapping, field notes |
| Utilities | `src/connectors/util.ts` | Validation, pagination helpers, date filtering, field notes |

## How a host app embeds it

Create one `OpenBroker` instance for the process. It is safe to share across requests because it holds no per-user mutable state. Keep the master key in a secret manager and pass it at startup.

```ts
import { createOpenBroker, type StorageAdapter } from 'openbroker';
import { dbStorage } from './my-storage.js'; // implements StorageAdapter

const openbroker = createOpenBroker({
  storage: dbStorage as StorageAdapter,
  encryptionKey: process.env.OPENBROKER_ENCRYPTION_KEY!,
  // httpClient: myInspectedHttpClient, // optional
  // connectors: [new MyExtraBrokerConnector()], // optional
  syncDefaults: { transactionLimit: 100, maxTransactionPages: 5 },
});

await openbroker.connect('TRADING212', userId, {
  apiKey: userApiKey,
  apiSecret: userApiSecret,
  accountType: 'invest',
});

const snapshot = await openbroker.sync(userId);
```

The host should:

1. Authenticate the user in its own app and pass a stable `userId`.
2. Collect broker keys over a secure connection, or run `beginOAuth` / `completeOAuth`.
3. Call `sync` from a background job or request handler.
4. Store the returned normalized snapshot in its own schema if it needs history.
5. Call `disconnect` when a user removes a connection.

### StorageAdapter

`StorageAdapter` is an interface. The library does not ship a database adapter. `MemoryStorage` exists only for tests and examples.

```ts
interface StorageAdapter {
  saveConnection(connection: StoredConnection): Promise<void>;
  getConnection(userId: string, brokerId: string): Promise<StoredConnection | null>;
  listConnections(userId: string): Promise<StoredConnection[]>;
  deleteConnection(userId: string, brokerId: string): Promise<void>;
  saveSyncSnapshot?(userId: string, snapshot: SyncResult): Promise<void>;
  getSyncSnapshot?(userId: string): Promise<SyncResult | null>;
}
```

A host database table needs these columns: `user_id`, `broker_id`, `connected_at`, `updated_at`, and a JSON/text column for the encrypted payload (`alg`, `version`, `iv`, `tag`, `ciphertext`). The primary key is `(user_id, broker_id)`. Snapshots contain normalized data only; they never contain credentials.

## How sync works

`openbroker.sync(userId)` runs this sequence:

```text
for each stored connection for the user (sorted by broker id):
  1. Find the connector in the registry. If missing -> broker result error UNKNOWN_BROKER.
  2. Decrypt this user's credentials with the per-user key.
  3. Call connector.listAccounts(context).
  4. For each account, in order:
       getBalances(context, account.id)
       getPositions(context, account.id)
       getTransactions(context, account.id, { limit, maxPages })
  5. Collect normalized account results.
  On any error: record { status: 'error', error: {...} } for this broker and continue.
After all brokers:
  build SyncResult { userId, syncedAt, brokers }
  if StorageAdapter.saveSyncSnapshot exists, save it (normalized data only)
  return SyncResult
```

Key points:

- **One failing broker does not stop the sync.** Its result has `status: "error"` and a safe `error` object. Other brokers still sync.
- **Sync reads accounts, balances, positions and transactions.** Orders are read with `getOrders` or `getHoldings`; `sync` does not fetch them by default.
- **Calls are sequential.** This is deliberate: broker rate limits apply per account or key, and a first build should not burst requests.
- **No automatic retries.** Errors marked `retryable: true` (`RATE_LIMITED`, `BROKER_UNAVAILABLE`, `NETWORK_ERROR`) are left for the host to schedule. A retry should re-run `sync`, not a partial request.
- **Transaction windows are bounded.** Defaults are 100 transactions and at most 5 upstream pages per endpoint. The host can change `syncDefaults`. Connector methods never loop without a page cap.
- **Snapshot save failure is an error.** If `saveSyncSnapshot` throws, `sync` throws `STORAGE_ERROR`; broker data was fetched but the snapshot was not confirmed saved.

`SyncResult` shape:

```json
{
  "userId": "user_123",
  "syncedAt": "2026-12-15T12:00:00.000Z",
  "brokers": [
    {
      "brokerId": "DEMO",
      "status": "ok",
      "accounts": [
        {
          "account": {},
          "balances": [],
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
        "code": "RATE_LIMITED",
        "message": "Broker rate limit reached. Retry later.",
        "retryable": true,
        "brokerId": "TRADING212",
        "details": { "httpStatus": 429, "retryAfterSeconds": 30 }
      }
    }
  ]
}
```

## How keys are stored

Credentials are encrypted before `StorageAdapter.saveConnection` is called. Storage never receives plaintext.

### Derivation and encryption

1. The host passes a 32-byte master key (`base64`, 64-character hex, or `Uint8Array`).
2. `parseEncryptionKey` validates the length.
3. For each user, the library derives a 32-byte key with HKDF-SHA256:
   - salt: `openbroker:key:v1`
   - info: `user:<userId>`
4. For each connection, the library encrypts the credential JSON with AES-256-GCM:
   - fresh random 12-byte IV for every encryption
   - 16-byte authentication tag
   - additional authenticated data: JSON array `[userId, brokerId]`
5. The stored payload is only:

```json
{
  "alg": "aes-256-gcm",
  "version": 1,
  "iv": "<base64>",
  "tag": "<base64>",
  "ciphertext": "<base64>"
}
```

Binding `userId` and `brokerId` in the additional data means ciphertext copied to another user or broker fails authentication. A wrong master key, tampered ciphertext, or unsupported payload version throws `KEY_DECRYPTION_FAILED`.

### No logging

- The library has no `console` logging and no logging dependency.
- `FetchHttpClient` does not log requests, headers or responses.
- `requestJson` builds safe error details. It never puts request headers, request bodies or raw credentials into error messages.
- Broker error text is limited to 300 characters. Values from sensitive headers (`authorization`, `x-api-key`, `x-user-key`, `cookie`) and connector-supplied secret values are replaced with `[redacted]` before they enter `error.details.brokerMessage`.
- Unknown thrown values become a generic error, so an arbitrary error string cannot leak into `SyncErrorInfo`.

### Operational notes

- Use a stable key. If the master key is lost, stored credentials cannot be decrypted and users must reconnect.
- Do not store the master key in the same database or backup as the ciphertext.
- There is no key re-encryption or rotation tool in this build. Rotating the master key requires decrypting and re-saving each connection (or asking users to reconnect).
- `disconnect` decrypts credentials, calls the connector's `disconnect` hook, and deletes the local record even if the broker request fails. For Alpaca, Trading 212 and eToro, revocation is done by the user in the broker's UI; the connector hook is a no-op.

## OAuth

OAuth is part of the connector contract and host API, although no OAuth connector ships in this build.

1. Host calls `beginOAuth(brokerId, userId, redirectUri)`.
2. Connector returns an authorization URL, a `state` value and optional opaque `transaction` data.
3. Host redirects the user and stores `state`/`transaction` for the callback.
4. Host calls `completeOAuth(brokerId, userId, { code, state, redirectUri, transaction })`.
5. Connector exchanges the code and returns `{ status: 'connected', credentials: tokens }`.
6. OpenBroker encrypts the returned tokens and stores the connection like any other.

A future OAuth connector is responsible for PKCE and token refresh inside its own `connect` and read calls. If refresh returns new credentials, the connector has no storage write access in this version; a refresh design should be added before shipping a broker whose tokens expire quickly.

## Error handling model

- Connectors call `requestJson` for every broker request.
- HTTP status mapping is central: 401 -> `AUTH_FAILED`, 403 -> `PERMISSION_DENIED`, 404 -> `NOT_FOUND`, 429 -> `RATE_LIMITED` (retryable), 5xx -> `BROKER_UNAVAILABLE` (retryable), 408 -> `NETWORK_ERROR` (retryable), other non-2xx -> `BROKER_ERROR`.
- Transport failures become `NETWORK_ERROR` (retryable) without exposing the underlying exception text.
- Malformed or incomplete payloads become `INVALID_BROKER_RESPONSE`.
- Host-facing methods use `error.details` for small safe facts such as `httpStatus`, `brokerMessage` and `retryAfterSeconds`.

See [`api.md`](api.md#error-codes) for the full list.

## Read-only boundary

The connector interface has no write methods. Alpaca, Trading 212 and eToro connectors call only GET endpoints for data reads, including order reads. This is a code-level safeguard against accidental trading in the read-only phase, not a substitute for using read-only key permissions at the broker. Trading 212 and eToro both let the user limit key permissions. Alpaca dashboard keys are full-account keys without a documented read-only toggle, so use paper keys for testing and treat the code-level boundary as the only limit.

## Connector folder layout

```text
src/connectors/
  demo/index.ts
  alpaca/index.ts
  trading212/index.ts
  etoro/index.ts
  index.ts        # default registry; one register line per connector
  util.ts         # shared validation and field helpers
```

A connector receives `http` and `clock` in its context, so the built-ins are stateless and need no constructor arguments. External connectors can be passed through `OpenBrokerOptions.connectors`.

## Current limitations

- Alpaca, Trading 212 and eToro connectors are based on official documentation and mocked tests only. They have not been verified against live accounts in this build. Use `npm run live-check` with your own keys.
- Direct read methods decrypt credentials for each call and do not save a snapshot. `sync` still reads accounts, balances, positions and transactions only; read orders with `getOrders` or `getHoldings`.
- Trading 212 Practice is supported with `environment: 'demo'` on the demo host. eToro demo keys are not supported; eToro order reads return pending orders only.
- Alpaca positions do not return a currency or instrument name; the connector uses USD and `null` with `fieldNotes`. `us_equity` maps to `equity`; ETF and stock are not distinguished.
- Alpaca transactions come from the account activities endpoint. FILL activities map to buy or sell with `amount` derived from price × quantity; non-trade dates that Alpaca returns as a date only are set to midnight UTC. Per-transaction cost basis and instrument names are not supplied.
- Alpaca credentials support `environment: 'live' | 'paper'`; each key pair must match its host.
- Trading 212 `assetClass` is `other` because the API does not classify instruments as stock, ETF or other in the endpoints used.
- eToro positions convert price fields to USD when `openConversionRate` / `closeConversionRate` are present. eToro trade history has no conversion rate, so `price` and `costBasis` on those transactions are marked as not converted in `fieldNotes`.
- eToro closed trades map to transaction type `other`; `amount` is `netProfit` and is documented as P&L, not gross proceeds.
- eToro supports a Real or Demo key, but this connector calls the real Trading endpoints only.
- There are no write methods, order drafts, webhooks or background schedulers.
- No database adapter, HTTP server, OAuth login UI or token-refresh storage hook is included.
