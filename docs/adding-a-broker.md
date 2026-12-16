# Adding a broker

A new broker is one folder plus one registry line. Start read-only. Write access is not part of the connector interface yet.

## Before you start

1. Read the broker's official API docs. Do not rely on blog posts or SDK types alone.
2. Confirm whether a retail user can create their own key, or whether the broker requires a partner agreement.
3. Confirm which read endpoints exist: balances, positions, transactions and cost basis.
4. Confirm the auth headers, base URL, pagination style, rate limits and country restrictions.
5. Add or update the broker's row in [`brokers-with-api.md`](brokers-with-api.md) and [`read-write.md`](read-write.md). Mark anything you could not confirm as `UNCONFIRMED`.
6. Never commit real credentials or call a live broker from a test.

## Step 1: Create the folder

```text
src/connectors/<broker>/
  index.ts        # Connector implementation
  types.ts        # optional: raw broker response types
  map.ts          # optional: raw -> normalized mapping helpers
```

Use the broker id in upper case, for example `ALPACA`. Broker ids are case-insensitive at the host API and stored in upper case.

## Step 2: Implement the Connector interface

Every connector has these members:

```ts
interface Connector {
  readonly metadata: ConnectorMetadata;
  connect(request: ConnectRequest): Promise<ConnectResponse>;
  listAccounts(context: ConnectorContext): Promise<Account[]>;
  getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]>;
  getPositions(context: ConnectorContext, accountId: string): Promise<Position[]>;
  getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]>;
  getOrders?(
    context: ConnectorContext,
    accountId: string,
    query?: OrderQuery,
  ): Promise<Order[]>;
  disconnect(context: ConnectorContext): Promise<void>;
}
```

`getOrders` is optional so external connectors keep compiling. If the broker has order read endpoints, implement it and return normalized `Order` values with `legs` and `fieldNotes`. Keep the method read-only.

### Minimal skeleton

This is a read-only API-key connector template. Replace `example` paths, fields and mapping. It uses the shared HTTP helper so errors and redaction stay consistent.

```ts
import { OpenBrokerError } from '../../core/errors.js';
import { requestJson } from '../../core/http.js';
import type {
  Account,
  Balance,
  Connector,
  ConnectorContext,
  ConnectorMetadata,
  ConnectRequest,
  ConnectResponse,
  Position,
  Transaction,
  TransactionQuery,
} from '../../core/types.js';
import {
  inRange,
  normalizeLimit,
  normalizeMaxPages,
  notes,
  optionalDecimal,
  parseQueryRange,
  requireNumber,
  requireString,
  sortTransactionsNewestFirst,
} from '../util.js';

const BROKER_ID = 'EXAMPLE';
const BASE_URL = 'https://api.example-broker.com/v1';

type ExampleCredentials = Record<string, string> & {
  apiKey: string;
  apiSecret: string;
};

function credentialsOf(input: Record<string, string>): ExampleCredentials {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const apiSecret = typeof input.apiSecret === 'string' ? input.apiSecret.trim() : '';
  if (apiKey.length === 0 || apiSecret.length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', 'Example credentials require apiKey and apiSecret.', {
      brokerId: BROKER_ID,
    });
  }
  return { apiKey, apiSecret };
}

function headers(credentials: ExampleCredentials): Record<string, string> {
  return { authorization: `Bearer ${credentials.apiKey}:${credentials.apiSecret}` };
}

export class ExampleConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: BROKER_ID,
    name: 'Example Broker',
    version: '1.0.0',
    authType: 'credentials',
    capabilities: { read: true, write: false },
    documentationUrl: 'https://api.example-broker.com/docs',
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type === 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'Example uses an API key.', {
        brokerId: BROKER_ID,
      });
    }
    const credentials = credentialsOf(request.auth.credentials);
    await requestJson(
      request.http,
      { url: `${BASE_URL}/account`, headers: headers(credentials) },
      BROKER_ID,
      [credentials.apiKey, credentials.apiSecret],
    );
    return { status: 'connected', credentials };
  }

  async listAccounts(context: ConnectorContext): Promise<Account[]> {
    const credentials = credentialsOf(context.credentials);
    const raw = await requestJson<{ id?: string; currency?: string }>(
      context.http,
      { url: `${BASE_URL}/account`, headers: headers(credentials) },
      BROKER_ID,
      [credentials.apiKey, credentials.apiSecret],
    );
    return [
      {
        id: requireString(BROKER_ID, raw.id, 'account.id'),
        brokerId: BROKER_ID,
        name: 'Example account',
        type: 'individual',
        currency: requireString(BROKER_ID, raw.currency, 'account.currency'),
        isDemo: false,
        status: 'active',
      },
    ];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    const credentials = credentialsOf(context.credentials);
    const raw = await requestJson<{ cash?: number }>(
      context.http,
      { url: `${BASE_URL}/accounts/${encodeURIComponent(accountId)}/balances`, headers: headers(credentials) },
      BROKER_ID,
      [credentials.apiKey, credentials.apiSecret],
    );
    const cash = optionalDecimal(raw.cash);
    if (cash === null) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Example response is missing cash.', {
        brokerId: BROKER_ID,
      });
    }
    return [
      {
        accountId,
        brokerId: BROKER_ID,
        currency: 'USD',
        cash,
        buyingPower: null,
        marketValue: null,
        totalValue: null,
        updatedAt: context.clock().toISOString(),
        fieldNotes: notes({
          buyingPower: 'Example does not return buying power.',
          marketValue: 'Example does not return market value in its balance endpoint.',
          totalValue: 'Example does not return a total account value.',
        }),
      },
    ];
  }

  async getPositions(context: ConnectorContext, accountId: string): Promise<Position[]> {
    const credentials = credentialsOf(context.credentials);
    const raw = await requestJson<Array<{
      id?: string;
      symbol?: string;
      quantity?: number;
      price?: number;
      quantityAvailableForTrading?: number;
    }>>(
      context.http,
      { url: `${BASE_URL}/accounts/${encodeURIComponent(accountId)}/positions`, headers: headers(credentials) },
      BROKER_ID,
      [credentials.apiKey, credentials.apiSecret],
    );
    if (!Array.isArray(raw)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Example returned no positions list.', {
        brokerId: BROKER_ID,
      });
    }
    return raw.map((item) => {
      const quantity = requireNumber(BROKER_ID, item.quantity, 'position.quantity');
      return {
        id: requireString(BROKER_ID, item.id, 'position.id'),
        accountId,
        brokerId: BROKER_ID,
        symbol: requireString(BROKER_ID, item.symbol, 'position.symbol'),
        name: null,
        assetClass: 'other',
        currency: 'USD',
        quantity: String(Math.abs(quantity)),
        side: quantity < 0 ? 'short' : 'long',
        price: optionalDecimal(item.price),
        averagePrice: null,
        costBasis: null,
        marketValue: null,
        unrealizedPnl: null,
        asOf: context.clock().toISOString(),
        fieldNotes: notes({
          name: 'Example does not return instrument names here.',
          assetClass: 'Example does not classify instruments.',
          price: optionalDecimal(item.price) === null ? 'Example did not return price.' : undefined,
          averagePrice: 'Example does not return average price.',
          costBasis: 'Example does not return cost basis.',
          marketValue: 'This template does not derive market value.',
          unrealizedPnl: 'Example does not return unrealized P&L.',
        }),
      };
    });
  }

  async getTransactions(
    context: ConnectorContext,
    accountId: string,
    query?: TransactionQuery,
  ): Promise<Transaction[]> {
    const credentials = credentialsOf(context.credentials);
    const limit = normalizeLimit(query?.limit, 100);
    const maxPages = normalizeMaxPages(query?.maxPages, 5);
    const range = parseQueryRange(query);
    const raw = await requestJson<Array<{
      id?: string;
      date?: string;
      amount?: number;
      type?: string;
    }>>(
      context.http,
      { url: `${BASE_URL}/accounts/${encodeURIComponent(accountId)}/transactions`, headers: headers(credentials) },
      BROKER_ID,
      [credentials.apiKey, credentials.apiSecret],
    );
    if (!Array.isArray(raw)) {
      throw new OpenBrokerError('INVALID_BROKER_RESPONSE', 'Example returned no transactions list.', {
        brokerId: BROKER_ID,
      });
    }
    void maxPages; // pagination is omitted in this template; loop with a hard cap when needed
    const transactions: Transaction[] = raw.map((item) => {
      const tradeDate = requireString(BROKER_ID, item.date, 'transaction.date');
      return {
        id: requireString(BROKER_ID, item.id, 'transaction.id'),
        accountId,
        brokerId: BROKER_ID,
        type: 'other',
        status: 'settled',
        symbol: null,
        name: null,
        currency: 'USD',
        quantity: null,
        price: null,
        costBasis: null,
        amount: optionalDecimal(item.amount),
        fee: null,
        tradeDate,
        settlementDate: null,
        description: item.type ?? null,
        fieldNotes: notes({
          symbol: 'Not applicable to this example transaction.',
          name: 'Not applicable to this example transaction.',
          quantity: 'Not applicable to this example transaction.',
          price: 'Not applicable to this example transaction.',
          costBasis: 'Example does not return cost basis per transaction.',
          amount: optionalDecimal(item.amount) === null ? 'Example did not return an amount.' : undefined,
          fee: 'Example does not return fees.',
          settlementDate: 'Example does not return a settlement date.',
        }),
      };
    });
    return sortTransactionsNewestFirst(transactions.filter((tx) => inRange(tx.tradeDate, range))).slice(0, limit);
  }

  async disconnect(_context: ConnectorContext): Promise<void> {
    // Call a revoke endpoint if the broker has one. Otherwise document that the user revokes the key.
  }
}
```

In real code, use the exact currency from the broker, use `decimalFromNumber` / `multiplyDecimals` / `subtractDecimals` for derived values, and do not invent a currency when the broker response does not supply one.

## Step 3: Follow the normalization rules

### Accounts

- `id` must be stable for the broker and account. Prefix or scope ids if needed.
- `type` uses only `individual`, `isa`, `retirement`, `margin`, `cash`, `crypto`, `demo`, `other`.
- `isDemo` must be `true` for paper or demo accounts.
- `status` uses `active`, `closed` or `unknown`.

### Balances

- `cash`, `buyingPower`, `marketValue`, `totalValue` are decimal strings. Never use JS floating point for derived money values; use `addDecimals`, `subtractDecimals`, `multiplyDecimals`.
- If `totalValue` is not reported, return `null` with `fieldNotes.totalValue`. Do not guess.
- If cash is derived (for example, summing several broker cash fields), say so in `fieldNotes.cash`.

### Positions

- `quantity` is absolute and positive. Put direction in `side` (`long` or `short`).
- `currency` is the currency for every money field on the position. If the broker reports prices and cost in different currencies, convert them to one currency or mark the limitation; do not silently mix.
- `costBasis` is total cost, not cost per unit. `averagePrice` is cost per unit.
- If `costBasis` is derived, write the formula in `fieldNotes.costBasis`.
- If a nullable field is `null`, add a `fieldNotes` entry that says why. Nullable fields are `name`, `price`, `averagePrice`, `costBasis`, `marketValue`, `unrealizedPnl`.

### Transactions

- `tradeDate` and `settlementDate` are ISO timestamps where the broker gives them. If only a date is given, use a valid ISO timestamp consistent with the broker's convention.
- `amount` is a signed cash amount: positive is money in, negative is money out. If the broker returns P&L or another measure, state that in `fieldNotes.amount`.
- Returns are sorted newest first and limited by `query.limit`. Each transaction method must honor `limit`, `from`, `to` and `maxPages`.
- Use `fieldNotes` for every nullable field the broker cannot supply: `symbol`, `name`, `quantity`, `price`, `costBasis`, `amount`, `fee`, `settlementDate`, `description`.
- Cash movements should still have clear notes even though quantity, price and cost basis are not applicable.

### Orders

- Set `id`, `accountId`, `brokerId`, `symbol`, `side`, `type`, `status`, `timeInForce`, `createdAt` and `legs` (at least one leg).
- `quantity`, `filledQuantity` are absolute decimal strings; `side` is `buy` or `sell`.
- Use `fieldNotes` for missing prices, timestamps and fees, and when a value is derived.
- Honor `OrderQuery` filters (`status`, `from`/`to`/`days`, `limit`, `maxPages`) and keep reads GET-only.

### Field notes

`fieldNotes` is the contract for "the broker cannot supply this" and for "this value is derived". Use the exact field name as the key.

```json
{
  "costBasis": "Trading 212 historical orders do not report a cost basis for each fill.",
  "amount": "eToro trade history returns netProfit, not gross cash proceeds."
}
```

Do not put free-form secrets, raw response bodies or account numbers in notes.

## Step 4: Use only read endpoints

- The connector interface has no write methods. Do not add hidden write calls.
- Alpaca, Trading 212 and eToro connectors call only GET endpoints. A new read-only connector must do the same.
- If the broker has no read-only key mode (for example, some key-based brokers issue a full-access token), say this in the docs and keep the connector read-only by code. Never present it as a broker-enforced read-only key.
- If the broker's terms require an agreement, partner status, static IP or algo registration, document that before implementing.

## Step 5: Register one line

Add the connector to `createDefaultRegistry()` in `src/connectors/index.ts`:

```ts
import { ExampleConnector } from './example/index.js';

export function createDefaultRegistry(): ConnectorRegistry {
  return new ConnectorRegistry()
    .register(new DemoConnector())
    .register(new Trading212Connector())
    .register(new EtoroConnector())
    .register(new AlpacaConnector())
    .register(new ExampleConnector());
}
```

Do not add broker-specific logic to `OpenBroker`. If the host API needs a new capability, discuss it separately.

## Step 6: Add contract tests

Create `test/<broker>.contract.test.ts`. Use `MockHttpClient` from `test/helpers.ts`. Do not call the real broker. Do not use a real key.

### Tests a new connector must pass

| Test | What to assert |
| --- | --- |
| Metadata and registry | `metadata.id` is upper case, `capabilities` is `{ read: true, write: false }`, and `openbroker.connect('<ID>', ...)` can find it |
| Connect with valid credentials | `connect` returns `{ status: 'connected' }`; credentials are not logged or echoed; returned credentials are what should be stored |
| Connect with missing or invalid credentials | Rejects with `OpenBrokerError` code `INVALID_INPUT` before any HTTP call, or broker rejection maps to `AUTH_FAILED` / `PERMISSION_DENIED` |
| `listAccounts` | Returns normalized accounts with stable ids, ISO 4217 currency, correct `type` and `isDemo` |
| `getBalances` | Decimal strings, currency, timestamps, and `fieldNotes` for every null or derived field |
| `getPositions` | Absolute quantity, long/short side, one currency per position, correct cost basis/market value math, `fieldNotes` for nulls and derived values |
| `getTransactions` | Normalized types and signs, newest-first order, `limit`/date filters honored, `fieldNotes` for nulls, no unfilled orders as transactions |
| `getOrders` | Normalized status/type/side, prices, timestamps, one or more legs, `fieldNotes` for nulls, and `OrderQuery` filters honored |
| Pagination | `nextPagePath` or page params are followed; the call stops at `maxPages`; no infinite loops; repeated cursor loops are bounded |
| Read-only boundary | Every mocked request method is `GET` (or the connector has no write call); a mock handler that throws on non-GET requests never fires |
| Auth headers | Exact header names and values are present on every request (use fake values such as `test-api-key`) |
| Error mapping | 401 -> `AUTH_FAILED`; 403 -> `PERMISSION_DENIED`; 404 -> `NOT_FOUND`; 429 -> `RATE_LIMITED` with `retryable: true` and `retryAfterSeconds` when the header exists; 5xx -> `BROKER_UNAVAILABLE` with `retryable: true` |
| No secret leak | If the mock broker echoes a key/secret in an error body, it must not appear in `error.message` or `JSON.stringify(error.details)`; use `[redacted]` |
| Malformed responses | Missing required fields reject with `INVALID_BROKER_RESPONSE`, not a crash or `undefined` in normalized output |
| Disconnect | `disconnect` resolves (or calls the documented revoke endpoint and maps its errors) without throwing unexpectedly |
| `npm test` | All existing and new tests pass; `npm run typecheck` passes |

### Test skeleton

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExampleConnector, isOpenBrokerError } from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

test('Example connector reads normalized data against mocked HTTP', async () => {
  const credentials = { apiKey: 'test-api-key', apiSecret: 'test-api-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method ?? 'GET', 'GET');
    assert.equal(request.headers?.authorization, 'Bearer test-api-key:test-api-secret');
    if (url.pathname === '/v1/account') return jsonBody({ id: 'acct-1', currency: 'USD' });
    if (url.pathname === '/v1/accounts/acct-1/balances') return jsonBody({ cash: 100 });
    if (url.pathname === '/v1/accounts/acct-1/positions') return jsonBody([]);
    if (url.pathname === '/v1/accounts/acct-1/transactions') return jsonBody([]);
    throw new Error(`Unexpected URL ${url.toString()}`);
  });
  const clock = () => new Date('2026-12-15T12:00:00.000Z');
  const connector = new ExampleConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'acct-1');
  const balances = await connector.getBalances(context, 'acct-1');
  assert.equal(balances[0]?.cash, '100');
  assert.ok(balances[0]?.fieldNotes?.totalValue);
});

test('Example connector maps 401 to AUTH_FAILED without echoing keys', async () => {
  const credentials = { apiKey: 'test-api-key', apiSecret: 'test-api-secret' };
  const http = new MockHttpClient(() => jsonBody({ message: 'Bad key test-api-key' }, 401));
  const connector = new ExampleConnector();
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials },
        http,
        clock: () => new Date('2026-12-15T12:00:00.000Z'),
      }),
    (error: unknown) => {
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      assert.ok(!JSON.stringify({ message: error.message, details: error.details }).includes('test-api-key'));
      return true;
    },
  );
});
```

Add tests for each required row above. For a connector with more than one account type, test at least the default path and one edge account (for example, demo or ISA).

## Step 7: Update docs

- `README.md`: supported brokers table, live-check table and limitations if real behavior differs.
- `docs/api.md`: credentials shape and broker-specific notes.
- `docs/brokers-with-api.md`: key creation, permissions, regions, rate limits, cost, Qualo list status.
- `docs/read-write.md`: READ/WRITE table row with source link.
- `docs/architecture.md`: only if the design changes.

## Live checks

Add a live-check target for a new buildable connector in `src/cli/live-check.ts`, document the env var names in the README table, and keep credentials in env vars or `.env.live-check` only. Never commit real keys.

## Checklist

- [ ] Folder created at `src/connectors/<broker>/index.ts`
- [ ] `metadata.id` is upper case and `capabilities` is `{ read: true, write: false }`
- [ ] Credentials validated before network calls; error is `INVALID_INPUT`
- [ ] `connect` verifies credentials with a read-only broker call
- [ ] OAuth connectors return `oauth_required` on begin and encrypted tokens are returned as `credentials` on exchange
- [ ] Only read endpoints are called
- [ ] `listAccounts`, `getBalances`, `getPositions`, `getTransactions`, `disconnect` are implemented
- [ ] If the broker exposes order reads, `getOrders` is implemented with read-only GET calls and `OrderQuery` filters
- [ ] Money and quantities are decimal strings; derived values use decimal helpers
- [ ] `fieldNotes` explains every null and every derived field
- [ ] Results are sorted and limited as documented
- [ ] Every broker HTTP request goes through `requestJson` with sensitive values passed for redaction
- [ ] Connector is registered once in `src/connectors/index.ts`
- [ ] Contract tests cover the table above and use only mocked HTTP
- [ ] No real keys, secrets or live credentials in code, tests, docs or fixtures
- [ ] README, API, broker and read/write docs updated
- [ ] `npm run typecheck` and `npm test` pass
