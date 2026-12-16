# SnapTrade read API parity with openbroker

Checked on **2026-12-15** against the official SnapTrade API reference and guides at [docs.snaptrade.com](https://docs.snaptrade.com/), the published [OpenAPI spec](https://docs.snaptrade.com/openapi.yaml) and [API status](https://docs.snaptrade.com/reference/API%20Status/ApiStatus_check). This is an engineering comparison only. No SnapTrade code, SDK or branding is copied into openbroker. SnapTrade is a hosted multi-broker aggregation service; openbroker is a local connector library.

## Short answer

openbroker now exposes direct read methods for accounts, balances, positions, transactions, orders, connections and a combined holdings view. The existing `connect`, `sync`, `getConnection`, `disconnect` and registry calls keep working. The host API additions are listed in [`api.md`](api.md#read-methods).

openbroker still does not match SnapTrade's hosted product model. It has no user registry, no connection portal, no managed login flow, no cached data while a connection is disabled, no tax-lot fields, no market-data or symbol search, and no account kinds other than investment-style accounts. It also cannot read data from a broker API that does not expose it (for example, eToro closed order history).

## Auth and user model

| SnapTrade model | How SnapTrade works | openbroker equivalent | Gap |
| --- | --- | --- | --- |
| Commercial API key | App sends signed requests with `clientId` and `consumerKey`, plus `userId` and `userSecret` on user-scoped calls. Used when one app manages many end users. | Host app owns its own `userId`. Each broker connection stores AES-256-GCM encrypted credentials per user. Library calls use the host's `storage` and `encryptionKey`. | No request signing, consumer keys, partner accounts or app-level user secret. The host owns auth and user IDs. |
| Personal API key | Same signature, with no `userId` or `userSecret`; one person reads their own linked accounts. | `connect(brokerId, userId, credentials)` stores the person's own broker keys locally. `npm run live-check` uses the same flow for one connector. | No SnapTrade personal key or hosted linking. The user must create broker keys directly. |
| OAuth app | Authorization code + PKCE, access token (10 hours) and rotating refresh token; scope `read` is required. | `beginOAuth` and `completeOAuth` are part of the connector contract. No shipped connector uses OAuth yet. | No OAuth app flow or token refresh hook for real brokers. Alpaca, Trading 212 and eToro connectors use user-created keys. |
| User registration | Commercial keys call `registerUser` to get `userId` and `userSecret`; `login` returns a short-lived Connection Portal URL. | Host app assigns `userId`. Users connect a broker with `openbroker.connect(...)`, or a future OAuth connector with `beginOAuth`/`completeOAuth`. | No registration, portal URL, connection callback or hosted onboarding UI. |
| Connection / brokerage authorization | A connection is a brokerage login (usually one institution) with one or more accounts. List and detail calls return id, brokerage, type, disabled state and freshness. | One stored connection per `(userId, brokerId)`. `listConnections(userId)` and `getConnection(userId, brokerId)` return `brokerId`, `userId`, `connectedAt` and `updatedAt`. `listAccounts(userId, brokerId)` returns accounts for one connection. | Connection id is the broker id, not a UUID. No remote disabled state, read/trade mode, brokerage logo/name or freshness mode. |
| Request signing | `clientId`, Unix `timestamp`, and `Signature = base64(HMAC-SHA256(consumerKey, canonicalJSON))`. | Broker connectors sign with each broker's own auth (API key/secret, Basic auth or HMAC headers). | Not applicable; openbroker does not proxy through one signing layer. |

Sources: [authentication methods](https://docs.snaptrade.com/docs/authentication-methods), [request signatures](https://docs.snaptrade.com/docs/request-signatures), [OAuth apps](https://docs.snaptrade.com/docs/oauth-apps), [terminology](https://docs.snaptrade.com/docs/terminology), [OpenAPI spec](https://docs.snaptrade.com/openapi.yaml).

## Read endpoint mapping

### Account information

| SnapTrade read endpoint | openbroker equivalent | Status and gaps |
| --- | --- | --- |
| `GET /accounts/all` — [list all user accounts](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_listAllUserAccounts) | `openbroker.listAccounts(userId)` returns all accounts across the user's connections, or `openbroker.listAccounts(userId, brokerId)` for one connection. | **Partial.** openbroker returns normalized `Account` objects (`id`, `brokerId`, `name`, `type`, `currency`, `isDemo`, `status`). SnapTrade account kinds (`deposit`, `line_of_credit`, `annuity`, `mortgage`, `stock_plan`) are not modeled. SnapTrade's `connection_id`, masked account number, institution ids, opening date, sync status and account-level balance/net value are not in the openbroker `Account` shape. |
| `GET /accounts/{accountId}/details` — [get account details](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAccountDetails) | `openbroker.getAccount(userId, brokerId, accountId)` returns the normalized `Account`. | **Partial.** Same account fields as above. No extra detail endpoint call; openbroker reads the broker's account list endpoint and picks the account. |
| `GET /accounts/{accountId}/balances/v2` — [list balances](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAccountBalancesV2) | `openbroker.getBalances(userId, brokerId, accountId)` returns normalized `Balance[]`. | **Partial.** openbroker has one primary currency per balance (`cash`, `buyingPower`, `marketValue`, `totalValue`, timestamps and `fieldNotes`). SnapTrade supports a list of cash currencies, margin loan balances, buying-power basis and a `data_freshness.as_of` timestamp. openbroker derives or marks missing values per connector. |
| `GET /accounts/{accountId}/positions/all` — [list all positions](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAccountPositions) and [legacy positions](https://docs.snaptrade.com/reference/Account_Information/AccountInformation_getUserAccountPositions) | `openbroker.getPositions(userId, brokerId, accountId)` returns normalized `Position[]`. | **Partial.** openbroker maps symbol, name, asset class, currency, quantity, side, price, average price, cost basis, market value, unrealized P&L, `asOf` and notes. Tax lots, FIGI/instrument ids, exchange metadata, option/future contract details and multi-leg position detail are not modeled. |
| `GET /accounts/{accountId}/orders/all` — [list all account orders](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAllAccountOrders) | `openbroker.getOrders(userId, brokerId, accountId, query?)` returns normalized `Order[]`. Query supports `status`, `from`, `to`, `days`, `limit` and `maxPages`. | **Partial by broker.** `status` accepts `all`, `open`, `closed` and `executed` (filled). `days` defaults to 30 and is capped at 90; `from` overrides it. Orders include one leg in `legs[]` for single-leg orders. **Alpaca:** reads `GET /v2/orders` with open/closed/all and ID-cursor paging. **Trading 212:** combines `GET /equity/orders` (active) and `GET /equity/history/orders` (history). **eToro:** reads pending orders from `GET /api/v1/trading/info/real/portfolio`; its public API has no list-all-orders endpoint. Missing: SnapTrade `group.id` for OCO/OTO groups, true multi-leg nesting, cancel/replace quantity fields, `price_effect`, and `data_freshness`. |
| `GET /accounts/{accountId}/orders/recent` — [recent orders](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAllAccountRecentOrders) | `openbroker.getOrders(userId, brokerId, accountId, { status: 'executed', from: <last 24 hours> })`. | **Partial.** Same data shape as `getOrders`, filtered locally or upstream. No dedicated realtime `only_executed` flag and no claim of realtime freshness. |
| `GET /accounts/{accountId}/orders/{brokerageOrderId}` — [order detail](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAccountOrder) | `openbroker.getOrder(userId, brokerId, accountId, orderId)` returns one normalized `Order`, or throws `NOT_FOUND`. | **Partial.** openbroker scans a bounded `getOrders` result (500 per page, up to 5 pages, default last 30 days) instead of a guaranteed direct order lookup. Alpaca and eToro expose single-order endpoints, but openbroker does not call them yet. Closed eToro orders cannot be found because eToro's public API has no list-all-orders endpoint. |
| `GET /accounts/{accountId}/transactions` — [list account transactions](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAccountTransactions) | `openbroker.getTransactions(userId, brokerId, accountId, query?)` returns normalized `Transaction[]` with `from`, `to`, `limit` and `maxPages`. | **Partial.** openbroker maps trade and cash activity into normalized types, signed amount, fee, dates and notes. SnapTrade has a comma-separated `type` filter and offset pagination with a `total`; openbroker has no transaction type filter and uses bounded page reads. SnapTrade's transaction field list is richer (for example `fx_rate`, option fields, `external_reference_id`). |
| `GET /accounts/{accountId}/activities` — [list account activities](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAccountActivities) | `openbroker.getTransactions(userId, brokerId, accountId, query?)`. | **Unified.** openbroker has one transaction/activity model instead of separate transactions and activities endpoints. Alpaca uses account activities; Trading 212 uses orders, cash movements and dividends; eToro uses closed trade history. The SnapTrade reference says activities are not deprecated, while its `/transactions` description calls them deprecated, so mapping both to one method is deliberate. |
| `GET /accounts/{accountId}/balanceHistory` — [historical account value](https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAccountBalanceHistory) (beta) | None. | **Missing.** No `getBalanceHistory` method. Alpaca has a portfolio history endpoint; Trading 212 and eToro do not expose the same simple `{date, total_value}` history in the endpoints used here. |

### Connections

| SnapTrade read endpoint | openbroker equivalent | Status and gaps |
| --- | --- | --- |
| `GET /authorizations` — [list brokerage authorizations](https://docs.snaptrade.com/reference/Connections/Connections_listBrokerageAuthorizations) | `openbroker.listConnections(userId)` returns sorted `ConnectionSummary[]` (`brokerId`, `userId`, `connectedAt`, `updatedAt`). | **Partial.** No disabled flag, disabled date, `type` (`read`/`trade`), brokerage display metadata or data freshness. openbroker connections are local broker-key links. |
| `GET /authorizations/{authorizationId}` — [authorization detail](https://docs.snaptrade.com/reference/Connections/Connections_detailBrokerageAuthorization) | `openbroker.getConnection(userId, brokerId)` returns the summary or `null`. | **Partial.** Same limits as above. The connection id is the broker id. |
| `GET /connections/{connectionId}/accounts` — [list connection accounts](https://docs.snaptrade.com/reference/Connections/Connections_listConnectionAccounts) | `openbroker.listAccounts(userId, brokerId)` returns accounts for one connection. | **Partial.** Same account fields and missing metadata as `/accounts/all`. |

### Users and app-level reads

| SnapTrade endpoint | openbroker equivalent | Status and gaps |
| --- | --- | --- |
| `GET /snapTrade/listUsers` — [list users](https://docs.snaptrade.com/reference/Authentication/Authentication_listSnapTradeUsers) | Host owns users. openbroker can list connections for one known `userId` with `listConnections(userId)`. | **Not applicable / missing.** No user table or list-users API. |
| `POST /snapTrade/registerUser` — register user | Host creates its own `userId`; no openbroker call is needed before `connect`. | **Not applicable.** No user secrets to register or reset. |
| `POST /snapTrade/login` — [generate portal URL](https://docs.snaptrade.com/reference/Authentication/Authentication_loginSnapTradeUser) | `openbroker.connect` for API keys; `openbroker.beginOAuth` / `completeOAuth` for OAuth connectors. | **Missing hosted portal.** No temporary connection URL and no broker login UI. No shipped OAuth broker yet. |
| `POST /snapTrade/resetUserSecret` and user delete | Host rotates or deletes its own users. `openbroker.disconnect` removes one local connection. | **Not applicable.** No user-secret rotation or delete-user endpoint. |
| `GET /snapTrade/partners` — [client info](https://docs.snaptrade.com/reference/Reference%20Data/ReferenceData_getPartnerInfo) | `openbroker.listConnectors()` returns shipped connector metadata and capabilities. | **Partial / not applicable.** No partner slug, allowed-brokerage entitlements, redirect URI or access flags. |
| `GET /management/stats` — usage stats (beta) | Host can inspect its own storage and snapshots. | **Missing.** No aggregate usage, connection, asset or OAuth stats endpoint. |
| `GET /` — API status | None; openbroker is a library, not a hosted service. | **Not applicable.** No service status endpoint. |

### Reference data and market data reads

| SnapTrade read endpoint | openbroker equivalent | Status and gaps |
| --- | --- | --- |
| `POST /symbols` — [search symbols](https://docs.snaptrade.com/reference/Reference%20Data/ReferenceData_getSymbols) (read-only POST) | None. | **Missing.** No symbol search or universal symbol model. |
| `GET /symbols/{query}` — [symbol detail](https://docs.snaptrade.com/reference/Reference%20Data/ReferenceData_getSymbolsByTicker) | None. | **Missing.** |
| `POST /accounts/{accountId}/symbols` — [search account symbols](https://docs.snaptrade.com/reference/Reference%20Data/ReferenceData_symbolSearchUserAccount) (read-only POST) | None. | **Missing.** |
| `GET /brokerages/{slug}/instruments` — [brokerage instruments](https://docs.snaptrade.com/reference/Reference%20Data/ReferenceData_listAllBrokerageInstruments) | None. | **Missing.** |
| `GET /accounts/{accountId}/quotes` — [equity quotes](https://docs.snaptrade.com/reference/Trading/Trading_getUserAccountQuotes) | None. | **Missing.** Market data is out of scope for the current read-first connector set; Trading 212 and Alpaca have quote endpoints, but openbroker does not normalize quotes. |
| `GET /accounts/{accountId}/trading/instruments/cryptocurrencyPairs` and `.../{instrumentSymbol}/quote` | None. | **Missing.** No crypto instrument catalog or pair quote method. |

### Legacy and deprecated reads

These remain in the SnapTrade reference or SDKs, but new code should not depend on them. openbroker maps the useful data to the same normalized model and does not add duplicate legacy methods.

| SnapTrade legacy endpoint | openbroker equivalent | Status / notes |
| --- | --- | --- |
| `GET /accounts` (deprecated; 410 for customers signed up after 2026-12-01) | `openbroker.listAccounts(userId)` | Covered by the current list method. |
| `GET /accounts/{accountId}` (deprecated) | `openbroker.getAccount(userId, brokerId, accountId)` | Covered. |
| `GET /accounts/{accountId}/holdings` (410 for customers signed up after 2026-05-11) | `openbroker.getHoldings(userId, brokerId, accountId)` returns `{ account, balances, positions, orders }` | Added as a convenience composition. It makes three read calls (balances, positions, orders) plus the account lookup. |
| `GET /accounts/{accountId}/balances` (legacy) | `openbroker.getBalances(...)` | Covered by the current method. |
| `GET /api/v1/accounts/{accountId}/positions` (legacy) | `openbroker.getPositions(...)` | Covered. |
| `GET /accounts/{accountId}/options` (superseded by positions) | `openbroker.getPositions(...)` with `assetClass: 'option'` where the broker supplies it | No separate option-holdings method. |
| `GET /accounts/{accountId}/orders` and `POST /accounts/{accountId}/orders/details` (legacy) | `openbroker.getOrders(...)` and `openbroker.getOrder(...)` | Covered by current methods. |
| `GET /accounts/{accountId}/activities` (legacy alternative) | `openbroker.getTransactions(...)` | Covered by the single transaction/activity model. |

## What changed in openbroker

- **Normalized `Order` model** with id, account/broker ids, symbol, name, asset class, side, type, status, time in force, currency, requested and filled quantity, limit/stop/trigger/average fill prices, fee, timestamps, description, one or more `legs`, and `fieldNotes`.
- **`getOrders` connector method** (optional on the interface so external connectors keep compiling) and **host methods**:
  - `listConnections(userId)`
  - `listAccounts(userId, brokerId?)`
  - `getAccount(userId, brokerId, accountId)`
  - `getBalances(userId, brokerId, accountId)`
  - `getPositions(userId, brokerId, accountId)`
  - `getTransactions(userId, brokerId, accountId, query?)`
  - `getOrders(userId, brokerId, accountId, query?)`
  - `getOrder(userId, brokerId, accountId, orderId)`
  - `getHoldings(userId, brokerId, accountId)`
- **Order reads by connector**:
  - Alpaca: `GET /v2/orders` (open, closed or all; ID-cursor paging; read-only).
  - Trading 212: `GET /equity/orders` and `GET /equity/history/orders` (read-only). The connector now also accepts `environment: 'live' | 'demo'`, so Practice uses `https://demo.trading212.com/api/v0`.
  - eToro: pending orders from `GET /api/v1/trading/info/real/portfolio` (read-only). Closed trades remain in `getTransactions`.
  - Demo: two fixed sample orders so the new read path works without keys.
- **`OrderQuery`** uses SnapTrade-like request filters: `status` (`all`, `open`, `closed`, `executed`), recent `days` (default 30, cap 90) or `from`/`to`, plus `limit` and `maxPages` bounds.
- **Existing API preserved**: `connect`, `beginOAuth`, `completeOAuth`, `getConnection`, `sync`, `disconnect`, `listConnectors`, `registry`, storage and normalized account/balance/position/transaction fields keep their existing shapes. `sync` still fetches accounts, balances, positions and transactions; orders are read through `getOrders` or `getHoldings`.

## What is still missing

1. **Hosted onboarding and user management**: no registration, connection portal URL, broker login UI, user secret rotation, or partner entitlements.
2. **OAuth brokers**: contract support exists, but no shipped connector uses OAuth, PKCE or token refresh.
3. **Connection health and freshness**: no disabled/reconnect state, no read/trade mode per connection, and no data freshness metadata (`asOf` is available on balances/positions, not as a SnapTrade-style snapshot freshness block).
4. **Richer account metadata**: no deposit/credit/annuity/mortgage kinds, masked numbers, institution account ids or opening dates in `Account`.
5. **Tax lots and instrument metadata**: no tax-lot arrays on positions, no universal symbols, FIGI/exchange metadata, options chains or futures contracts.
6. **Full transaction filters and shape**: no `type` filter, no offset/total pagination, and no FX rate or option-specific fields.
7. **Balance history and market data**: no historical total-value series, symbol search, instrument catalog, equity quotes or crypto pair quotes.
8. **Multi-leg and order-detail fidelity**: order legs are single-leg for the shipped connectors; no group ids, cancel/replace quantities or direct order lookup on every broker.
9. **Broker-specific limits that openbroker cannot fix**:
   - eToro's public API has no list-all-orders endpoint, so closed orders are only visible as closed trades in transactions.
   - Trading 212 exposes active orders and historical orders on separate endpoints; history is bounded by `maxPages`.
   - Alpaca orders use USD for currency because order payloads do not carry a currency; account activities do not include per-fill cost basis.
   - SnapTrade's bank-account rows are outside openbroker's investment-account model.

## Live verification

The new order reads and the existing sync paths were tested with mocked HTTP only. No real broker keys were used in this build. Use [`npm run live-check`](../README.md#live-checks) with Jay's own keys to confirm live payloads. It runs `connect` plus one `sync`; it does not yet call `getOrders`.
