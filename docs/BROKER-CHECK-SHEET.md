# Broker connector check sheet

Running sheet for the daily connector check. The rule is strict:

- Official, documented, self-serve API that a user can use with their own API key and secret, or OAuth.
- Read-only access is enough: accounts, balances, positions or holdings, transactions where available.
- No scraping, no private or undocumented endpoints, no MCP-only services, no partner or B2B approval deals, no order placement, no paid plan required.

A broker that cannot be confirmed as self-serve and safe is recorded as blocked with the reason. No stubs are added.

## Tally (end of day 10)

| Group | Checked | Pass | Fail | Built | Still queued to build |
| --- | --- | --- | --- | --- | --- |
| Built before day 1 (15 brokers + `DEMO`) | 16 | 16 | 0 | 16 | 0 |
| Jay's chosen six (day 1) | 6 | 6 | 0 | 6 | 0 |
| Crypto list, 26 named exchanges (day 1-2) | 26 | 25 | 1 | 25 | 0 |
| US/Canada list (day 3) | 5 | 3 | 2 | 3 | 0 |
| UK/Europe list (day 3) | 19 | 4 | 15 | 4 | 0 |
| India list (day 4) | 37 | 7 | 30 | 7 | 0 |
| Asia-Pacific list (day 4) | 40 | 2 | 38 | 2 | 0 |
| Old crypto / digital asset candidates (day 5) | 18 | 7 | 11 | 8 | 0 |
| New global candidates (day 5) | 18 | 4 | 14 | 3 | 0 |
| Latin America `IOL` recheck (day 5) | 1 | 0 | 1 | 0 | 0 |
| New global candidates (day 6, after day 7 resolution of the queue) | 30 | 13 | 17 | 5 | 0 |
| Day 7 queued builds (names already counted in day 6) | — | — | — | 8 | — |
| New global candidates (day 7) | 6 | 1 | 5 | 1 | 0 |
| New global candidates (day 8) | 10 | 6 | 4 | 6 | 0 |
| New global candidates (day 9) | 8 | 8 | 0 | 8 | 0 |
| New global candidates (day 10) | 6 | 6 | 0 | 6 | 0 |
| **Total checked** | **246** | **108** | **138** | **108** | **0** |

Note on the day 6 row: the 14 queued passes from day 6 were resolved on day 7. 8 are built and 6 moved to fail, so the day 6 row now shows 13 pass and 17 fail (19 pass minus 6, 11 fail plus 6). The 8 builds show in the next row and do not add to the checked count. The total is 216 checked after day 6 plus 6 new global candidates on day 7 = 222 checked; pass = 88 built, fail = 134, built = 88 (`DEMO` + 87 live read-only connectors), queued = 0.

Built connectors now: 88 (`DEMO` + 87 live read-only connectors). Day 1 added 11 connectors (6 chosen brokers and 5 crypto exchanges). Day 2 added the other 20 crypto exchanges. Day 3 added 7 (US/Canada and UK/Europe). Day 4 added 5 (`DHAN`, `FYERS`, `TRADEJINI`, `BITBANK`, `GMOCOIN`). Day 5 added 8 (`POCKETFUL`, `LUNO`, `BITSO`, `PARIBU`, `COINDCX`, `BTCTURK`, `VALR`, `COINSPOT`) and moved `ALICEBLUE`, `FIRSTOCK` and `IOL` from pass to fail. Day 6 built 12: `STOXKART`, `SMC`, `TRADESMART`, `BITPANDA`, `REVOLUTX`, `ROBINHOOD_CRYPTO`, `MERCADO_BITCOIN`, `BITVAVO`, `FUTURA`, `HITBTC`, `COINMATE`, `COINEX`; moved `ZEBU`, `DEFINEDGE`, `EXNESS`, `COMDIRECT`, `QUIDAX` and `FOXBIT` to fail with reasons below. Day 7 built 9: `WHITEBIT`, `BITKUB`, `ALTCOINTRADER`, `SWYFTX`, `FIVEWEST`, `CEXIO`, `PIONEX`, `TOOBIT` (8 from the day 6 queue) and `HASHKEY` (new candidate); moved `COINSTASH`, `SAHI`, `KOINKOIN`, `BINGX`, `POLONIEX` and `COINW` from pass to fail.

Day 8 added 6 built connectors (`BITMEX`, `DELTA`, `NOVADAX`, `MAX`, `ICRYPEX`, `ZAIF`) and recorded 4 new failures (`ASCENDEX`, `WISE`, `FXCM`, `BITCOIN_DE`). Built connectors now: 94 (`DEMO` + 93 live read-only connectors).

Day 9 added 8 built connectors (`BITOPRO`, `BTSE`, `BLOFIN`, `ZEBPAY`, `RIPIO`, `BUDA`, `DEEPCOIN`, `OKJ`), re-checked the day 8 blocked names (all stay blocked) and swept 28 more countries (A–B block before British Indian Ocean Territory; only Argentina passed, through Ripio, already counted above). Built connectors now: 102 (`DEMO` + 101 live read-only connectors).

Day 10 added 6 built connectors (`BITRUE`, `CRYPTOMKT`, `GOPAX`, `WOOX`, `BITUNIX`, `COINTR`), re-checked the day 8 blocked names (all stay blocked) and swept 30 remaining territories and special regions (all failed). Built connectors now: 108 (`DEMO` + 107 live read-only connectors).

The tally adds up: 108 built + 0 queued = 108 pass; 108 pass + 138 fail = 246 checked. The country sweep count is tracked in `plans/country-broker-research.md` and is reported separately from the global candidate tally.

## Already built before day 1 (skip)

Used as the baseline. All pass the rule and stay registered: `alpaca`, `binance`, `clear`, `coinbase`, `etoro`, `interactive-brokers`, `kraken`, `moomoo`, `questrade`, `tradestation`, `tradier`, `trading212`, `upstox`, `webull`, `zerodha`, plus `demo` and `generic`.

## Batch 1 — Jay's chosen six (2026-12-21)

All six pass the rule: official docs, self-serve credentials or OAuth, read access to accounts, balances, positions and history.

| Broker | Id | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Tiger Brokers | `TIGER` | pass | Official OpenAPI REST reference; OAuth client credentials + `X-TIGR-UID`; accounts, assets, positions, order transactions | Yes (Tiger developer portal) | Yes | Yes | https://enterprise-docs.itigerup.com/reference/overview |
| OANDA | `OANDA` | pass | Official v20 REST API; personal access token; accounts, summary, open positions, transactions | Yes (account portal) | Yes | Yes | https://developer.oanda.com/rest-live-v20/introduction/ |
| IG | `IG` | pass | Official REST API; self-serve API key from My Account; login returns CST and X-SECURITY-TOKEN; accounts, positions, transactions | Yes | Yes | Yes | https://labs.ig.com/rest-trading-api-guide.html |
| Angel One | `ANGEL_ONE` | pass | Official SmartAPI; self-serve API key; client login with password + TOTP; RMS, holdings, positions, trade book | Yes | Yes | Yes | https://smartapi.angelone.in/docs |
| Kiwoom Securities | `KIWOOM` | pass | Official REST API; app key + secret OAuth token; account list, balance, transaction history | Yes (Kiwoom developer portal) | Yes | Yes | https://openapi.kiwoom.com/guide/apiguide?dummyVal=0 |
| PPI | `PPI` | pass | Official REST API v1; self-serve API credentials from PPI portal; accounts, balances and positions, movements | Yes (PPI portal) | Yes | Yes | https://itatppi.github.io/ppi-official-api-docs/api/documentacionRest/ |

PPI notes: the official production host used by the connector is `https://clientapi.portfoliopersonal.com` and the sandbox host is `https://clientapi_sandbox.portfoliopersonal.com` (the sandbox Swagger is linked from the official docs; confirm the live host in the PPI portal before live use).

## Batch 2 — Crypto exchanges (26 named in the brief)

Day 1 built 5 of these. Day 2 built the other 20. All 25 passing exchanges are now built.

| Exchange | Id | Result | Why | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- |
| Bitstamp | `BITSTAMP` | pass | Official REST API v2, self-serve API key + secret, balance and user transactions | Yes | Yes | https://www.bitstamp.net/api/ |
| Bitfinex | `BITFINEX` | pass | Official v2 REST API, self-serve key + secret, wallets, positions and trade history | Yes | Yes | https://docs.bitfinex.com/docs |
| OKX | `OKX` | pass | Official v5 REST API, self-serve key + secret + passphrase, balances, positions, fills, bills | Yes | Yes | https://www.okx.com/docs-v5/en/ |
| Bybit | `BYBIT` | pass | Official v5 REST API, self-serve key + secret, wallet balance, positions, executions | Yes | Yes | https://bybit-exchange.github.io/docs/v5/intro |
| KuCoin | `KUCOIN` | pass | Official REST API, self-serve key + secret + passphrase, accounts, fills | Yes | Yes | https://www.kucoin.com/docs/beginners/introduction |
| Gate.io | `GATEIO` | pass | Official API v4, self-serve key + secret, spot accounts, spot trades | Yes | Yes | https://www.gate.io/docs/developers/apiv4/en/ |
| Gemini | `GEMINI` | pass | Official REST API, self-serve key + secret, balances, positions, transfers | Yes | Yes | https://docs.gemini.com/rest-api/ |
| Crypto.com Exchange | `CRYPTO_COM` | pass | Official Exchange API v2, self-serve key + secret, account, positions, trades | Yes | Yes | https://exchange-docs.crypto.com/exchange/v1/rest-ws/index.html |
| Bitget | `BITGET` | pass | Official v2 REST API, self-serve key + secret + passphrase, assets, positions, fills | Yes | Yes | https://www.bitget.com/api-doc/common/intro |
| MEXC | `MEXC` | pass | Official REST API v3, self-serve key + secret, account balance, my trades (symbol required) | Yes | Yes | https://www.mexc.com/api-docs/spot-v3/overview |
| HTX (Huobi) | `HTX` | pass | Official REST API, self-serve key + secret, accounts, balance, match results (symbol required) | Yes | Yes | https://www.htx.com/en-us/opend/newApiPages/ |
| Upbit | `UPBIT` | pass | Official REST API, self-serve key + secret, JWT HS256, accounts/balances, closed orders | Yes | Yes | https://docs.upbit.com/ |
| Bithumb | `BITHUMB` | pass | Official REST API v1, self-serve key + secret, JWT HS256, accounts and orders | Yes | Yes | https://apidocs.bithumb.com/ |
| Coinone | `COINONE` | pass | Official REST API v2.1, self-serve key + secret, balances and completed orders | Yes | Yes | https://docs.coinone.co.kr/ |
| Korbit | `KORBIT` | pass | Official REST API v2 (Digital X, Mirae Asset), self-serve key + secret, balances and my trades | Yes | Yes | https://docs.korbit.co.kr/ |
| Coincheck | `COINCHECK` | pass | Official REST API, self-serve key + secret, balance and transaction history | Yes | Yes | https://coincheck.com/documents/exchange/api |
| bitFlyer | `BITFLYER` | pass | Official REST API, self-serve key + secret, balance, positions, executions | Yes | Yes | https://lightning.bitflyer.com/docs |
| Backpack | `BACKPACK` | pass | Official exchange API, self-serve API key + Ed25519 secret, capital, positions, fills | Yes | Yes | https://docs.backpack.exchange/ |
| Deribit | `DERIBIT` | pass | Official JSON-RPC API, OAuth2 client credentials with read-only scopes, summaries, positions, transaction log | Yes | Yes | https://docs.deribit.com/ |
| BitMart | `BITMART` | pass | Official REST API, self-serve key + secret + memo, spot wallet and trades | Yes | Yes | https://developer-pro.bitmart.com/en/ |
| LBank | `LBANK` | pass | Official REST API v3, self-serve key + secret, wallet balance, positions, trade history | Yes | Yes | https://www.lbank.com/apidocs/guides/integration |
| XT | `XT` | pass | Official REST API v4, self-serve key + secret, balances and trade history | Yes | Yes | https://doc.xt.com/ |
| Phemex | `PHEMEX` | pass | Official REST API, self-serve key + secret, account positions and spot trades | Yes | Yes | https://phemex-docs.github.io/ |
| CoinJar | — | fail | No public documented self-serve retail API found (no open developer docs or self-serve key portal) | — | No | — |
| Independent Reserve | `INDEPENDENT_RESERVE` | pass | Official REST API, self-serve key + secret, accounts, balances and transactions | Yes | Yes | https://www.independentreserve.com/API |
| BTC Markets | `BTC_MARKETS` | pass | Official REST API v3, self-serve key + secret, balances and trades | Yes | Yes | https://docs.btcmarkets.net/ |

Crypto build status after day 2: all 25 passing exchanges are built. 1 failed (`COINJAR`). Notes from the day 2 doc check: Korbit docs now use the Digital X (Mirae Asset) host `https://api.digitalx.miraeasset.com`; MEXC, HTX, Korbit, Phemex and XT need an optional `symbol` credential for trade history; Coinone needs optional `quoteCurrency` and `targetCurrency`; Phemex defaults to the `USD` contract account unless `currency` is set.

## Day 3 — United States/Canada and United Kingdom/Europe (2026-12-21)

### Built in batch 3 (7)

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Public.com | `PUBLIC` | US | pass | Official API docs; personal secret token in Account Settings > Security > API, no approval required; accounts, portfolio v2 (balance, positions), history | Yes | Yes | Yes | https://public.com/api/docs |
| tastytrade | `TASTYTRADE` | US | pass | Official developer docs; personal OAuth application in account with `read` scope and refresh-token grant; accounts, balances, positions, transactions | Yes | Yes | Yes | https://developer.tastytrade.com/ |
| NDAX | `NDAX` | Canada | pass | Official v3 REST docs (public); API key created in the NDAX account with permissions; key + secret + passphrase HMAC signing; accounts, positions, account movements | Yes | Yes | Yes | https://docs.ndax.in/ |
| Capital.com | `CAPITAL_COM` | UK/Europe | pass | Official OpenAPI docs; API key in Settings > API integrations plus login; accounts, positions, transaction history | Yes | Yes | Yes | https://open-api.capital.com/ |
| Freedom24 | `FREEDOM` | UK/Europe | pass | Official Tradernet API docs; customer-generated public/private API key pair, HMAC-SHA256 signing; `getPositionJson` cash and positions | Yes | Yes | Yes | https://freedom24.com/tradernet-api |
| Fio banka | `FIO` | Czechia | pass | Official API PDF; token created by the customer in Internetbanking with account-monitoring (read) permission; account statement and movements | Yes | Yes (bank API) | Yes | https://www.fio.cz/bankovni-sluzby/api-bankovnictvi |
| Indexa Capital | `INDEXA` | Spain | pass | Official API REST docs; read-only personal token in User settings > Applications, GET only; accounts, portfolio overview and positions | Yes | Yes | Yes | https://indexacapital.com/en/api-rest-v1 |

Day 3 notes: `FREEDOM` and `INDEXA` return `[]` from `getTransactions` because their official docs publish no transaction-history endpoint or schema. `FIO` is a bank-account token API, so `getPositions` returns `[]`. `NDAX` uses the documented `X-NDAX-*` headers and HMAC-SHA256 over timestamp + method + route + body with the base64-decoded secret. `CAPITAL_COM` exchanges the API key and login for `CST` and `X-SECURITY-TOKEN` session headers.

### Pass but still queued to build (2)

| Broker | Id | Why queued |
| --- | --- | --- |
| Exness | `EXNESS` | Pass: official API docs, self-serve API key with a Trading Read-only scope, Ed25519 request signing and access-point discovery. The official snapshot endpoint docs are script-rendered and the `account_state` / position field names could not be read from public docs, so no field mapping was written yet. |
| comdirect | `COMDIRECT` | Pass: official REST API page says customers register in the personal area and download OAuth client credentials; Swagger documents balances, depot positions and transactions. The login needs a session-TAN second factor. A connector needs a design for the TAN step before build. |

### Blocked in batch 3 (15)

| Broker | Region | Reason |
| --- | --- | --- |
| Charles Schwab | US | Individual Developer role exists, but Trader API product access and app approval are reviewed by Schwab (about two business days); refresh token lasts 7 days. Not self-serve at the access step. |
| E*TRADE | US | Official docs require a key request/questionnaire and production key issuance; not instant self-serve. |
| Saxo Bank | Europe | OpenAPI live application needs an application request and may need evaluation and approval; simulation is open. |
| Dukascopy | Europe | JForex is a Java client SDK, not a documented self-serve REST API key. |
| Directa SIM | Italy | API needs a service agreement and is subject to provider control; no public self-serve key REST docs found. |
| TradeVille | Romania | API for personal use needs a signed contract addendum through the helpdesk. |
| Futu / moomoo group | Europe/Asia | Futu OpenAPI is a local OpenD gateway plus SDK with questionnaire and agreements; the newer REST OAuth client self-registration for retail users was not confirmed. |
| Kuzey Menkul | Turkey | API key issuance is not shown as self-serve and access has a monthly fee unless a commission threshold is met. |
| Banca Sella | Italy | PSD2/OpenAPI access is through Fabrick/third-party onboarding, not a retail self-serve key. |
| Komercni banka | Czechia | PSD2 AIS API needs a PSD2 licence and qualified certificate; business add-on is fee-based. |
| Air Bank | Czechia | Official AISP docs: access only for entities with a PSD2 licence. |
| MONETA Money Bank | Czechia | API token is for business accounts only, with service activation and contract. |
| CSOB | Czechia | Real-data API needs a Czech National Bank licence and certificate. |
| Ceska sporitelna | Czechia | Premium Accounts API v3 exists, but portal says production credentials are generated after approval and Premium APIs may need a bank contract; natural-person self-serve production access is not confirmed. |
| Banco Invest | Portugal | Portal registration and sandbox exist, but live PSD2 use needs an eIDAS certificate and TPP status. |

## Rest of the global candidate list (day 4+)

Source: the earlier 153-entry draft list in git history. These are **not checked yet**; they are queued for day 4 onward, region by region. No connector is built for them until the rule is confirmed.

### United States & Canada
All 5 names were checked on day 3 (3 built, 2 blocked). No names remain.

### United Kingdom & Europe
All 19 names were checked on day 3 (4 built, 2 pass queued, 13 blocked). No names remain.

### India
All 37 names were checked on day 4 (3 built, 8 pass queued, 26 blocked). No names remain.

### Asia-Pacific
All 40 names were checked on day 4 (2 built, 38 blocked). No names remain.

### Latin America
`IOL`

### Other crypto / digital asset candidates from the old draft
`BITPANDA`, `COINSPOT`, `LUNO`, `REVOLUTX`, `SHAKEPAY`, `VALR`, `ROBINHOOD_CRYPTO`, `BTCTURK`, `PARIBU`, `BITEXEN`, `BIT2C`, `BITLO`, `COINSQUARE`, `BITBUY`, `TRADEWISE`, `DARVAS`, `EFG_HERMES`, `EGXAPI`

## Day 4 — India and Asia-Pacific (2026-12-21)

### Built in batch 4 (5)

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Dhan | `DHAN` | India | pass | Official DhanHQ v2 docs: individual user generates an access token at web.dhan.co, trading APIs are free; `/profile`, `/holdings`, `/positions`, `/fundlimit`, `/ledger` | Yes | Yes | Yes | https://dhanhq.co/docs/v2/ |
| FYERS | `FYERS` | India | pass | Official API v3 docs: individual app created in the API dashboard, standard API access is free; `/profile`, `/funds`, `/holdings`, `/positions` | Yes | Yes | Yes | https://fyers.in/api-docs/v3/api/ |
| Tradejini | `TRADEJINI` | India | pass | Official developer docs: active retail account registers an Individual app, token exchange, static IP whitelist; `/api/oms/limits`, `/holdings`, `/positions`, `/trades` | Yes | Yes | Yes | https://developer.tradejini.com/docs |
| bitbank | `BITBANK` | Japan | pass | Official bitbank API docs: self-serve API key and secret, HMAC-SHA256 nonce signing; `/user/assets`, `/user/spot/trade_history` | Yes | Yes | Yes | https://github.com/bitbankinc/bitbank-api-docs/blob/master/rest-api.md |
| GMO Coin | `GMOCOIN` | Japan | pass | Official GMO Coin docs: account holder creates API keys in the member page with permissions, HMAC-SHA256 signing; `/v1/account/assets`, `/v1/latestExecutions` | Yes | Yes | Yes | https://api.coin.z.com/docs/en |

Day 4 notes: `DHAN` reads the ledger for transactions. `FYERS` returns `[]` from `getTransactions` because the public reference does not state the ledger request path or HTTP method. `TRADEJINI` returns `[]` from `getTransactions` because its trades rows carry a time of day without a date. `BITBANK` takes an optional `pair` credential for trade history. `GMOCOIN` uses the documented `API-KEY` / `API-TIMESTAMP` / `API-SIGN` headers.

### Pass but still queued to build (8 India names)

| Broker | Id | Why queued |
| --- | --- | --- |
| Alice Blue | `ALICEBLUE` | Pass: individual app key and secret are self-serve. The v2 API read endpoint paths and response fields were not verified in public docs in this pass. |
| Zebu | `ZEBU` | Pass: client id and secret key are generated in the MYNT app. OAuth code exchange and token refresh need a redirect-flow design. |
| Firstock | `FIRSTOCK` | Pass: self-serve API key, login with SHA-256 password and TOTP; limits and position book fields verified, holdings fields incomplete in docs. |
| Pocketful | `POCKETFUL` | Pass: app id and secret created in Pocketful Web, API described as free. Endpoint paths and fields not verified yet. |
| Definedge | `DEFINEDGE` | Pass: credentials from MyAccount > API Config. Holdings, positions and trades paths listed; login detail not fully verified. |
| Stoxkart | `STOXKART` | Pass: Superr API signup, API described as free. Login redirect and token exchange need a design pass. |
| SMC | `SMC` | Pass: ACE API signup, FAQ says free. Token exchange detail not verified yet. |
| TradeSmart | `TRADESMART` | Pass: v2 docs say personal apps work with no review and API access is free. Endpoint paths and fields not verified yet. |

### Blocked in batch 4 (64) and reason kind

**No official public retail API found (32):** `ESPRESSO`, `IIFL`, `INDMONEY`, `JMFINANCIAL`, `KOTAK`, `MOTILAL_OSWAL`, `MSTOCK`, `NUBRA`, `NUVAMA`, `PAYTM_MONEY`, `PLCAPITAL`, `RUPEEZY`, `SAHI`, `SAMCO`, `VENTURA`, `TRADEPLUS` (India); `GOTRADE`, `KABU`, `YUANTA_KR`, `TACHIBANA`, `SINOPAC`, `KGI`, `VALUABLE_CAPITAL`, `ARROW`, `CONCORD`, `HUANAN`, `FIRSTSEC`, `CREDITAS`, `FUTURA`, `NEWTON`, `HDFC_SECURITIES`, `RAKUTEN_WALLET` (Asia-Pacific).

**Approval, contract or partner access (18):** `FIVEPAISA` (Developer API tied to an all-in-one account, self-serve issuance not confirmed), `FLATTRADE` (API key creation follows an order-frequency procedure), `SHAREKHAN` (email and signed terms, manual activation), `NIRMAL_BANG` (App Key and Secret Key need admin approval), `ANAND_RATHI` (dashboard subscription and broker approval); `KIS` (terms describe use through an intermediary or partner), `POEMS` (API portal aimed at partner integrations), `SSI` (FastConnect for clients and partners), `TCBS` (retail self-serve not confirmed), `SETTRADE` (customer must request activation through the broker, market-data fees may apply), `LONGRIDGE` (developer verification and OpenAPI permission application), `YUANTA` (risk disclosure, API test and broker assistance), `ESUN` (API application and risk declaration), `TAISHIN` (online risk signing and API verification), `USMART` (application and API authorization agreement), `MEGA` (risk declaration, application and emailed approval), `MASTERLINK` (API permission application), `PRESIDENT` (application and approval after testing).

**Paid plan or fee (1):** `GROWW` (official docs require an active Trading API subscription that the user buys).

**Needs Jay's decision or verification (13):** `SHOONYA` (key from PRISM portal, but API subscription pricing and free status not confirmed), `BIGUL` (individual apps exist, IP whitelisting and API eligibility terms need confirmation), `ICICI_DIRECT` (Breeze API exists; retail self-serve key issuance and complete read schema not confirmed), `INDIRA` (REST docs exist; self-serve credential issuance not confirmed); `DB_SECURITIES` (online app with account-specific key, read-only scope not confirmed), `DNSE` (self-serve key, read-only-only scope not confirmed), `INNOVESTX` (self-serve key, brokerage data coverage not confirmed), `LS_SECURITIES` (needs XingAPI application), `NH_INVESTMENT` (account-holder API application, read-only scope not confirmed), `KB_SECURITIES` (personal-customer API beta with online application), `TOSS` (key issuance for account holders, read-only-only permission not confirmed), `FUBON` (certificate login, self-serve key issuance not confirmed), `MERITZ` (free app key for individuals, exact read fields not verified).

### EXNESS and COMDIRECT recheck

Both stay queued. `EXNESS`: the snapshot endpoint and top-level keys (`account_state`, `positions`, `orders`) are public, but the nested balance and position field lists are still not shown in public docs. `COMDIRECT`: the official guide confirms a TAN second factor is needed to set up the API session before any read call, so the connector needs a TAN design.

## Blocked / failed summary

- `COINJAR` — no public documented self-serve retail API found. Blocked; no stub built.
- Day 3 blocked (15): `SCHWAB`, `ETRADE`, `SAXO`, `DUKASCOPY`, `DIRECTA`, `TRADEVILLE`, `FUTU`, `KUZEY`, `SELLA`, `KOMERCNI`, `AIRBANK`, `MONETA`, `CSOB`, `CESKA`, `BANCO_INVEST`. Reasons in the day 3 table.
- Day 4 blocked (64): split above by reason kind (32 no public API, 18 approval or partner, 1 fee, 13 needs Jay's decision).

## Day 5 — queued names, old crypto draft and new global pool (2026-12-22)

### Built in batch 5 (8)

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Pocketful | `POCKETFUL` | India | pass | Official API docs: app id and secret created in Pocketful Web, API is free; funds, holdings, positions and trades paths and fields verified | Yes | Yes | Yes | https://api.pocketful.in/ |
| Luno | `LUNO` | South Africa / global | pass | Official API docs: API key and secret created in account settings, Basic auth; `/api/1/balance` and `/api/1/transactions` | Yes | Yes | Yes | https://www.luno.com/developers/api |
| Bitso | `BITSO` | Mexico / LatAm | pass | Official API docs: API key and secret created in account, HMAC-SHA256 signing; `/api/v3/balance/`, `/api/v3/user_trades/` | Yes | Yes | Yes | https://docs.bitso.com/bitso-api/docs/get-account-balance |
| Paribu | `PARIBU` | Turkey | pass | Official API docs: API key and secret created in account, HMAC-SHA256 signing; `/user/assets`, `/trades/history` | Yes | Yes | Yes | https://docs.paribu.com/api/getting-started/obtaining-api-keys |
| CoinDCX | `COINDCX` | India | pass | Official API docs: API key and secret created in account, HMAC-SHA256 over JSON body; `/exchange/v1/users/balances`, `/exchange/v1/orders/trade_history` | Yes | Yes | Yes | https://docs.coindcx.com/ |
| BtcTurk | `BTCTURK` | Turkey | pass | Official API docs: API key and base64 secret created in account, HMAC-SHA256 stamp signature; `/api/v1/users/balances`, `/api/v1/users/transactions/trade` | Yes | Yes | Yes | https://global.btcturk.com/apidoc/general-information |
| VALR | `VALR` | South Africa | pass | Official API docs: API key and secret with View permission, HMAC-SHA512 signing; `/v1/account/balances` | Yes | Yes | Yes | https://docs.valr.com/ |
| CoinSpot | `COINSPOT` | Australia | pass | Official API v2 docs: read-only API key and secret created in account settings, HMAC-SHA512 sign; `/api/v2/ro/my/balances`, `/api/v2/ro/my/transactions` | Yes | Yes | Yes | https://www.coinspot.com.au/v2/api |

Day 5 notes: `VALR` returns an empty transaction list because the public docs do not show the account trade-history response schema. `POCKETFUL` sends `x-authorization-token` and `x-device-type: WEB`. `BTCTURK` decodes the base64 secret before HMAC signing. `COINSPOT` uses read-only endpoints only.

### Queued names resolved

- `ALICEBLUE` — fail: API access needs an email request to Alice Blue support, so key issuance is not self-serve.
- `FIRSTOCK` — fail: Firstock public docs do not confirm self-serve key issuance for retail users; access goes through a vendor or API key issued on request.
- `IOL` — fail: API activation needs a request to IOL; access is not self-serve.
- `POCKETFUL` — pass, built (see above).
- `ZEBU`, `DEFINEDGE`, `STOXKART`, `SMC`, `TRADESMART`, `EXNESS`, `COMDIRECT` — stay pass and queued. Reasons are unchanged: `ZEBU` needs an OAuth redirect design; `DEFINEDGE` and `STOXKART` need the token exchange and field detail verified; `SMC` and `TRADESMART` need token exchange and endpoint field verification; `EXNESS` needs nested position and balance field names; `COMDIRECT` needs a TAN session design.

### Old crypto / digital asset candidates (18)

Pass and built (5): `COINSPOT`, `LUNO`, `VALR`, `BTCTURK`, `PARIBU`.

Pass but queued (3): `BITPANDA` (self-serve API key; portfolio and operations return asset UUIDs with no symbol lookup endpoint), `REVOLUTX` (retail API keys in app, Ed25519 signing; endpoint paths not fully verified), `ROBINHOOD_CRYPTO` (US only, API key plus signature; endpoint field schema not verified).

Fail (10):

| Name | Reason kind | Reason |
| --- | --- | --- |
| `SHAKEPAY` | No public API | No official public API docs found for retail accounts |
| `BITEXEN` | Unverified private schema | Private request signing string and history fields not verified in public docs |
| `BIT2C` | Unverified private schema | Private signing scheme and private trade history fields not verified |
| `BITLO` | Manual access | API key is issued by customer support on request |
| `COINSQUARE` | Approval | API access limited to approved or eligible clients |
| `BITBUY` | No public API | No official public API docs found |
| `TRADEWISE` | No public API | No unambiguous provider or public docs found |
| `DARVAS` | Partner contract | Broker integration contract with partner onboarding |
| `EFG_HERMES` | No public API | No public retail API docs found |
| `EGXAPI` | Not a broker API | Separate EGX data and trading service with its own keys, not a read-only broker account API |

### New global candidates (18)

Pass and built (2): `BITSO` (Mexico), `COINDCX` (India).

Pass but queued (3): `QUIDAX` (self-serve account developer keys with IP allowlist; base URL and auth schema not verified), `MERCADO_BITCOIN` (API key and OAuth2; balances documented, trade history schema not verified), `FOXBIT` (API key plus HMAC/Ed25519; accounts and trades paths exist, balances schema not verified).

Fail (13):

| Name | Region | Reason kind | Reason |
| --- | --- | --- | --- |
| `REVOLUT` (personal) | UK / Europe | No public API | Personal accounts publish no public API; Revolut X is queued as a separate product |
| `REVOLUT_BUSINESS` | UK / Europe | Paid plan | Business API needs a paid Grow or above plan |
| `SCALABLE_CAPITAL` | Germany | No public API | No official public API found |
| `TRADE_REPUBLIC` | Germany | No public API | No official public API found |
| `DEGIRO` | Netherlands | No public API | DEGIRO offers no API |
| `AVANZA` | Sweden | No public API | No official public API found |
| `NORDNET` | Nordics | Not onboarding | Nordnet is not onboarding new API customers |
| `BELO` | Argentina | Partner agreement | B2B agreement only |
| `BUSHA` | Nigeria | Business account | Business or verified merchant account required; retail self-serve not confirmed |
| `INDODAX` | Indonesia | No public API | No official public private-account API docs found |
| `PINTU` | Indonesia | No public API | No official public API docs found |
| `COINS_PH` | Philippines | Unverified self-serve | Private API details and self-serve key issuance not verified |
| `WAZIRX` | India | Unverified self-serve | Signed private endpoints exist, but retail self-serve key issuance not confirmed |

### Country sweep from British Indian Ocean Territory (35 countries)

The plan file `plans/country-broker-research.md` was not present in the repository, so it was created with a 35-row table starting at British Indian Ocean Territory and continuing in alphabetical order through Ethiopia (Brunei, Bulgaria, Burkina Faso, Burundi, Cambodia, Cameroon, Cape Verde, Cayman Islands, Central African Republic, Chad, Chile, China, Colombia, Comoros, Congo, Cook Islands, Costa Rica, Croatia, Cuba, Curacao, Cyprus, Czechia, Denmark, Djibouti, Dominica, Dominican Republic, Ecuador, Egypt, El Salvador, Equatorial Guinea, Eritrea, Estonia, Eswatini, Ethiopia). Every row was filled with candidates checked, pass/fail, connector built and reason on fail. All 35 rows failed this pass: no local retail broker or exchange with an official self-serve API was found beyond already-built global providers. Tally for the sweep: 0 pass, 35 fail, 0 built.

## Day 6 — queued resolution, country sweep and new global pool (2026-12-23)

### Queued names resolved (13)

Built (7):

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Stoxkart | `STOXKART` | India | pass | Official Superr docs: self-serve developer signup, free API; profile, funds, holdings, positions, order book and trade book paths and fields documented | Yes (Superr portal) | Yes | Yes | https://developers.stoxkart.com/api-documentation |
| SMC Global | `SMC` | India | pass | Official ACE docs: free API signup; profile, funds, holdings, positions, order book and trade book paths and fields documented | Yes (ACE portal) | Yes | Yes | https://smcaceapi.smctradeonline.com/api-documentation |
| TradeSmart | `TRADESMART` | India | pass | Official v2 docs: app key and secret created in the account; OAuth code exchange and POST read endpoints documented | Yes (account API menu) | Yes | Yes | https://apidocs.tradesmartonline.in/v2 |
| Bitpanda | `BITPANDA` | Austria / Europe | pass | Official Public API docs: self-serve key with `balance` and `transaction` scopes; `/v1/portfolio` and `/v1/operations` fields documented | Yes | Yes | Yes | https://docs.public.bitpanda.com/ |
| Revolut X | `REVOLUTX` | UK / Europe | pass | Official developer docs: API key created in the Revolut X web app plus Ed25519 key; balances, orders, trades and transactions paths and signing documented | Yes | Yes | Yes | https://developer.revolut.com/docs/guides/crypto-exchange/get-started/create-an-api-key |
| Robinhood Crypto | `ROBINHOOD_CRYPTO` | United States | pass | Official Crypto Trading API docs: credentials created in crypto account settings, Ed25519 signing, all read-only actions available on v2; accounts, holdings, orders | Yes (US only) | Yes | Yes | https://docs.robinhood.com/crypto/trading |
| Mercado Bitcoin | `MERCADO_BITCOIN` | Brazil / LatAm | pass | Official v4 docs: free API key id and secret self-created on the platform, OAuth2 client credentials; accounts and balances fields documented | Yes | Yes | Yes | https://api.mercadobitcoin.net/api/v4/docs |

Moved to fail (6):

| Broker | Id | Reason kind | Reason |
| --- | --- | --- | --- |
| Zebu | `ZEBU` | Unverified self-serve | Official OAuth and portfolio pages exist, but the token exchange path, free/self-serve access and complete read schemas are not published |
| Definedge | `DEFINEDGE` | Unverified schema | Official docs name the login flow, but the read endpoint paths and response fields are not published in the public docs |
| Exness | `EXNESS` | Unverified schema | Official docs confirm read-only key scope and Ed25519 signing, but the snapshot, position and order field schema is script-rendered and not published |
| comdirect | `COMDIRECT` | Not read-only | Official Swagger marks depot positions and order listing as `BROKERAGE_RW` (read and write), and the login needs a session-TAN second factor |
| Quidax | `QUIDAX` | Retail not confirmed | Official key-creation guide refers to a merchant account; retail self-serve read-only key access is not confirmed |
| Foxbit | `FOXBIT` | Unverified schema | Official docs confirm read permission, HMAC/Ed25519 signing and paths, but do not publish response schemas for accounts, trades or histories |

### New global candidates (30 checked)

Pass and built (5):

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Bitvavo | `BITVAVO` | Netherlands / Europe | pass | Official REST v2 docs: self-created API key with read permissions, HMAC-SHA256 signing; `/balance` and `/account/history` | Yes | Yes | Yes | https://docs.bitvavo.com/docs/rest-api/introduction |
| Futura Broker | `FUTURA` | Brazil / LatAm | pass | Official read-only API docs: self-serve token in Settings > Integrations, bearer auth; `/account/balance` and `/trades` fields documented; keys cannot trade or withdraw | Yes | No (API is read-only) | Yes | https://developers.futurabroker.com/en/docs/api |
| HitBTC | `HITBTC` | Global | pass | Official v3 docs: self-created key with separate read rights; Basic or HS256 auth; `/wallet/balance` and `/spot/history/trade` fields documented | Yes | Yes | Yes | https://api.hitbtc.com/ |
| Coinmate | `COINMATE` | Europe (Czechia) | pass | Official docs: API key pair generated in Account > API, HMAC-SHA256 signing; `/balances`, `/transactionHistory` | Yes | Yes | Yes | https://docs.coinmate.io/ |
| CoinEx | `COINEX` | Global | pass | Official API v2 docs: holder creates key in Developer Console, HMAC-SHA256 signing; spot balance, deposit and withdrawal history fields documented | Yes | Yes | Yes | https://docs.coinex.com/api/v2 |

Pass but still queued (14):

| Broker | Id | Region | Why queued |
| --- | --- | --- | --- |
| WhiteBIT | `WHITEBIT` | Europe / global | Pass: self-created key and HMAC-SHA512 signing documented. Exact balance and history response fields are not shown in public docs. |
| Bitkub | `BITKUB` | Thailand | Pass: account-settings key creation and HMAC-SHA256 signing documented, `/api/v4/wallet/balances` listed. Response fields not verified. |
| AltCoinTrader | `ALTCOINTRADER` | South Africa | Pass: account-created key with `read` permission and HMAC-SHA256 signing documented. Only `/balances` path verified; history paths not published. |
| Swyftx | `SWYFTX` | Australia | Pass: self-created API key and read scopes documented, balance and history paths listed. JWT refresh path and response fields not fully verified. |
| FiveWest | `FIVEWEST` | South Africa | Pass: API key and secret in profile API Management, bearer token; `/wallet/api/v1/balance` and trades fields documented. Trades host path needs confirmation. |
| Coinstash | `COINSTASH` | Australia | Pass: self-created bearer token with account reads on by default and trade/withdraw opt-in. GraphQL queries and fields documented; transaction search input needs detail. |
| Sahi | `SAHI` | India | Pass: self-serve key, selectable scopes, read scopes need no static IP; positions and holdings paths listed. Full response schema not verified. |
| KoinKoin | `KOINKOIN` | Nigeria / Ghana | Pass: Get API Key link and `X-API-Key`, private balance and history paths listed. Permission granularity and response fields not published. |
| CEX.IO | `CEXIO` | Global | Pass: Spot API key with Read permission, `get_my_transaction_history` documented. Balance path and full item fields not verified. |
| Pionex | `PIONEX` | Global | Pass: docs separate read permission, `/api/v1/account/balances` listed. Signing detail and response fields not yet verified. |
| BingX | `BINGX` | Global | Pass: new keys are read-only by default, HMAC signing and read endpoints documented. Full response fields not verified. |
| Poloniex | `POLONIEX` | Global | Pass: read permissions separate from write, `/accounts/balances` listed. Signing detail and response fields not yet verified. |
| Toobit | `TOOBIT` | Global | Pass: read-only keys need no KYC, account reads listed. Full endpoint paths and fields not yet verified. |
| CoinW | `COINW` | Global | Pass: new keys default to read-only, KYC C0 sufficient. Read endpoint paths and fields not yet verified. |

Fail (11):

| Name | Region | Reason kind | Reason |
| --- | --- | --- | --- |
| `LCX` | Liechtenstein | Unverified self-serve | Official docs describe key registration and `/api/balances`, but self-serve and read-only key access are not confirmed |
| `BITRUE` | Global | Unverified self-serve | Docs show `USER_DATA` endpoints but do not confirm self-serve retail key creation with read rights |
| `BIT2ME` | Spain | Sales contact | Official API description says to contact the sales team for API keys, so self-serve access is not established |
| `UPHOLD` | Global | Partner onboarding | Official API is enterprise OAuth with application onboarding, not confirmed self-serve for retail users |
| `WOO_X` | Global | Pre-generated key | Docs say the API key is pre-generated and must be requested from the provider |
| `EXMO` | Global | Unverified self-serve | Official reference does not verify self-serve read-only key creation or exact auth/schema |
| `PROBIT` | Global | Service status | Official site shows a service-termination notice and API access disabled; signing detail also unverified |
| `BITOASIS` | UAE / MENA | Unverified read-only | Token creation for Tier 1 accounts exists, but read-only permissions and balance read path are not verified |
| `LONG_BRIDGE` | Hong Kong / Singapore | Unverified self-serve | OpenAPI docs exist, but retail self-serve access and read paths were not confirmed |
| `COINHAKO` | Singapore | Contact required | Official docs require contacting a representative to arrange API access and register the key |
| `BITUNIX` | Global | Unverified self-serve | Docs require logging in to apply for an API key; self-serve without approval is not established |

### Country sweep day 6 (46 more countries)

The plan file `plans/country-broker-research.md` continued from the next country after Ethiopia and added 46 rows: Falkland Islands, Faroe Islands, Fiji, Finland, France, Gabon, Gambia, Georgia, Germany, Ghana, Greece, Greenland, Guatemala, Guinea, Guyana, Haiti, Honduras, Hong Kong, Hungary, Iceland, India, Indonesia, Iran, Iraq, Ireland, Israel, Italy, Ivory Coast, Jamaica, Japan, Jordan, Kazakhstan, Kenya, Kuwait, Kyrgyzstan, Laos, Latvia, Lebanon, Lesotho, Liberia, Libya, Liechtenstein, Lithuania, Luxembourg, Macau and Madagascar. Each row lists real local candidates checked for brokers, banks and crypto exchanges. No new connector came from the local sweep; global providers already built serve these markets. The one pass found in the sweep was KoinKoin in Ghana, which is recorded in the new global candidate list above. Sweep tally: 0 pass, 46 fail, 0 built.

## Day 7 — queued resolution, country sweep and new global pool (2026-12-24)

### Queued names resolved (14)

Built (8):

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WhiteBIT | `WHITEBIT` | Europe / global | pass | Official v4 docs: self-created key with endpoint access restrictions; HMAC-SHA512 signing; `/api/v4/main-account/balance` fields and `/api/v4/main-account/history` fields documented | Yes | Yes | Yes | https://docs.whitebit.com/api-reference/authentication |
| Bitkub | `BITKUB` | Thailand | pass | Official v4 docs: key created in API Management (level-1 verified account), HMAC-SHA256 signing; `/api/v4/wallet/balances`, `/api/v4/crypto/deposits` and `/api/v4/crypto/withdraws` fields documented | Yes | Yes | Yes | https://github.com/bitkub/bitkub-official-api-docs/blob/master/rest-v4.md |
| AltCoinTrader | `ALTCOINTRADER` | South Africa | pass | Official OpenAPI: key with `read` permission, HMAC-SHA256 signing over timestamp, method, path and body; `/balances` and `/trades` fields documented | Yes | Yes | Yes | https://docs.altcointrader.co.za/ |
| Swyftx | `SWYFTX` | Australia | pass | Official docs: API key from Profile > API keys with read scopes, exchanged at `/auth/refresh/` for a JWT; `/user/balance/`, `/history/deposit/` and `/history/withdraw/` fields documented | Yes | Yes | Yes | https://docs.swyftx.com.au/ |
| FiveWest | `FIVEWEST` | South Africa | pass | Official docs: key and secret from the dashboard API tab (level-1 verification), bearer token from `/profile/api/v1/auth/token`; balance, deposit and withdrawal request fields documented | Yes | Yes | Yes | https://docs.fivewest.co.za/api-authentication/authentication |
| CEX.IO | `CEXIO` | Global | pass | Official legacy REST docs and support key guide: self-created key with the Read permission; HMAC-SHA256 signing; `/balance/` fields documented and `get_my_transaction_history` path documented | Yes | Yes | Yes | https://cex.io/rest-api |
| Pionex | `PIONEX` | Global | pass | Official Trade API docs: key with "Enable reading" permission; HMAC-SHA256 signing; `/api/v1/account/balances` and `/api/v1/trade/fills` fields documented | Yes | Yes | Yes | https://www.pionex.com/docs/api-docs/trade-api/general-info/authentication |
| Toobit | `TOOBIT` | Global | pass | Official docs: self-created read-only key (no KYC), `X-BB-APIKEY` and HMAC-SHA256 signing; `/api/v1/futures/balance`, `/api/v1/futures/positions` and `/api/v2/account/balance-flow` fields documented | Yes | Yes | Yes | https://api-docs.toobit.com/api/basic-information.html |

Moved to fail (6):

| Broker | Id | Reason kind | Reason |
| --- | --- | --- | --- |
| Coinstash | `COINSTASH` | Unverified read-only | Official GraphQL docs show a self-created bearer token, but do not confirm that a token can be limited to read-only scopes; full response fields are not published |
| Sahi | `SAHI` | Unverified schema | Official docs list read scopes, but key creation needs 2FA plus daily approval and the balance/history endpoint paths and full response schema are not published |
| KoinKoin | `KOINKOIN` | Unverified read-only | Official developer page shows `X-API-Key` endpoints, but does not confirm selectable read-only permissions or publish response schemas |
| BingX | `BINGX` | Unverified read-only | Official docs describe key creation and signing, but read-only permission settings and balance/history response fields are not confirmed in the public docs |
| Poloniex | `POLONIEX` | Unverified schema | Official API docs list `/accounts/balances`, but self-serve key permissions and the canonical signing string are not published in the reviewed docs |
| CoinW | `COINW` | Unverified schema | Key creation defaults to read-only, but the private request signing algorithm and deposit/withdrawal response fields are not published in the reviewed docs |

### New global candidates (6 checked)

Pass and built (1):

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| HashKey Exchange | `HASHKEY` | Hong Kong | pass | Official REST API docs: user-created API key with READ-ONLY permission or READ/WRITE; HMAC-SHA256 signing; `/api/v1/account` balances and `/api/v1/account/trades` fields documented | Yes | Yes | Yes | https://docs.hashkey.com/glb/en/restapi/get-started |

Fail (5):

| Name | Region | Reason kind | Reason |
| --- | --- | --- | --- |
| `RAIN` | MENA | No production account API | Public docs found cover development and staging environments for a different Rain product; no production self-serve account API verified |
| `COINMENA` | MENA | No public API | No official primary docs found for user-created read-only account credentials or OAuth |
| `TOKOCRYPTO` | Indonesia | Unverified read-only | Official docs show signed account endpoints, but do not confirm a separate read-only key permission or publish balance/history response fields |
| `WALLBIT` | LatAm / global | Unverified schema | Developer docs list API keys with `read` permission and a balance endpoint, but the transaction endpoint path and response fields are not published |
| `LMAX` | Global | Partner access | Account API docs exist with API-key management, but retail self-serve access without approval or a partner relationship is not established |

### Country sweep day 7 (46 more countries)

The plan file `plans/country-broker-research.md` continued from the next country after Madagascar and added 46 rows: Malawi, Malaysia, Maldives, Mali, Malta, Marshall Islands, Mauritania, Mauritius, Mexico, Micronesia, Moldova, Monaco, Mongolia, Montenegro, Morocco, Mozambique, Myanmar, Namibia, Nauru, Nepal, Netherlands, New Zealand, Nicaragua, Niger, Nigeria, North Korea, North Macedonia, Norway, Oman, Pakistan, Palau, Palestine, Panama, Papua New Guinea, Paraguay, Peru, Philippines, Poland, Portugal, Puerto Rico, Qatar, Romania, Russia, Rwanda, Saint Kitts and Nevis and Saint Lucia. Each row lists real local candidates checked for brokers, banks and crypto exchanges. No new connector came from the local sweep; global providers already built serve these markets. Sweep tally: 0 pass, 46 fail, 0 built.

## Remaining worldwide list (day 8+)

- Queued passes to build: none. All pass names checked so far are built.
- Country table: continue from the next country after Saint Lucia in `plans/country-broker-research.md`.
- More crypto exchanges to check next: BitMEX, GOPAX, Zaif, Bitcoin.com Exchange, Bit2Me (sales contact), BitOasis and other exchanges with published read-only key permissions and public response schemas.
- Banks and neobrokers: Monzo, bunq and other bank APIs did not have a verified self-serve retail read-only path yet. Wallbit needs the transaction path and response fields published.
- Jay's target is over 150 working connectors. The checked pool is now exhausted except for new names, so day 8 needs more new exchanges and brokers with public read-only API docs.

## Day 8 — country sweep and new global pool (2026-12-24)

Country sweep continued from Saint Vincent and the Grenadines onward in `plans/country-broker-research.md`: 43 countries were added, each with candidates checked and a pass/fail result. All 43 failed: no local retail broker, bank or crypto exchange with an official, documented, self-serve read-only API was found beyond already-built global providers. Sweep tally for day 8: 0 pass, 43 fail, 0 built.

Blocked today and why:

| Broker | Id | Reason kind | Reason |
| --- | --- | --- | --- |
| AscendEX | `ASCENDEX` | Service closed | Exchange shut down in July 2026 and the API is closed |
| Wise | `WISE` | Not self-serve read-only | Personal API tokens are limited to business accounts and specific endpoints; balance statements are only for US/CA/AU/NZ/SG/MY business accounts |
| FXCM | `FXCM` | Unverified self-serve path | Public REST docs cover the legacy socket.io API; the FCLite key/OAuth path is not confirmed as self-serve read-only |
| Bitcoin.de | `BITCOIN_DE` | Not built / unverified | Official read-only key docs were not confirmed this run, so no connector was built; recorded as fail until verified |

### New global candidates (10 checked)

Pass and built (6):

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BitMEX | `BITMEX` | Global (Seychelles) | pass | Official REST API docs: user-created API keys, HMAC-SHA256 signing; `/user/margin`, `/position` and `/user/walletHistory` fields documented | Yes | Yes | Yes | https://docs.bitmex.com/api-explorer/bitmex-api |
| Delta Exchange | `DELTA` | India / global | pass | Official REST API v2 docs: self-serve API key with Read Data permission, HMAC-SHA256 signing; `/v2/wallet/balances`, `/v2/positions/margined` and `/v2/wallet/transactions` documented | Yes | Yes | Yes | https://docs.delta.exchange/ |
| NovaDAX | `NOVADAX` | Brazil | pass | Official API docs: self-serve key with Leitura e Consulta (read) permission, HMAC-SHA256 signing; `/v1/account/getBalance` and `/v1/orders/fills` documented | Yes | Yes | Yes | https://doc.novadax.com/en-US |
| MAX Exchange | `MAX` | Taiwan | pass | Official API v3 docs: self-serve API token after KYC, HMAC-SHA256 payload signing; `/api/v3/wallet/spot/accounts`, `/trades`, `/deposits` and `/withdrawals` documented | Yes | Yes | Yes | https://max.maicoin.com/documents/api |
| ICRYPEX | `ICRYPEX` | Turkey | pass | Official API docs: self-serve key at account API management, HMAC-SHA256 base64 signature; `/sapi/v1/wallet` and `/sapi/v1/trades` documented | Yes | Yes | Yes | https://github.com/icrypex-com/apidoc |
| Zaif | `ZAIF` | Japan | pass | Official Trading API docs: self-serve API key, HMAC-SHA512 signing; `get_info` and `trade_history` documented | Yes | Yes | Yes | https://zaif-api-document.readthedocs.io/ja/latest/TradingAPI.html |

Fail (4): see the blocked table above (`ASCENDEX`, `WISE`, `FXCM`, `BITCOIN_DE`).

## Day 9 — country sweep and new global pool (2026-12-26)

Queued passes to build: none. The four names blocked on day 8 were re-checked (`ASCENDEX`, `WISE`, `FXCM`, `BITCOIN_DE`) and stay blocked for the same reasons: AscendEX is closed, Wise personal tokens are business-only or limited to specific endpoints, FXCM publishes no confirmed self-serve read-only key or OAuth path, and Bitcoin.de read-only key docs are still not confirmed.

Blocked today and why:

| Broker | Id | Reason kind | Reason |
| --- | --- | --- | --- |
| AscendEX | `ASCENDEX` | Service closed | Exchange shut down in July 2026 and the API is closed |
| Wise | `WISE` | Not self-serve read-only | Personal API tokens are limited to business accounts and specific endpoints; balance statements are only for US/CA/AU/NZ/SG/MY business accounts |
| FXCM | `FXCM` | Unverified self-serve path | Public REST docs cover the legacy socket.io API; the FCLite key/OAuth path is not confirmed as self-serve read-only |
| Bitcoin.de | `BITCOIN_DE` | Unverified | Official read-only key docs could not be confirmed this run; recorded as fail until verified |

Country sweep continued with the unswept A–B block before British Indian Ocean Territory in `plans/country-broker-research.md`: 28 countries were added (Afghanistan through British Virgin Islands, skipping Australia, Austria, Belgium and Brazil already covered on earlier days). Argentina passed through Ripio, which is counted in the day 9 global list below; the other 27 failed because no local retail broker, bank or crypto exchange with an official self-serve read-only API was found. Sweep tally for day 9: 1 pass (already counted), 27 fail, 1 built.

### New global candidates (8 checked)

Pass and built (8):

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BitoPro | `BITOPRO` | Taiwan | pass | Official API v3 docs: self-serve key created in API Management with selectable read permission, HMAC-SHA384 payload signature; `/accounts/balance` and `/orders/trades/{pair}` fields documented | Yes | Yes | Yes | https://github.com/bitoex/bitopro-official-api-docs |
| BTSE | `BTSE` | Global | pass | Official REST and OpenAPI docs: self-created API key with a separate Read permission, HMAC-SHA384 signing; `/public-api/wallet/v1/user/assets`, `/user/walletHistory` and `/futures/api/v3/trade/positions` fields documented | Yes | Yes | Yes | https://docs.btse.com/authentication |
| BloFin | `BLOFIN` | Global | pass | Official API docs: self-created key with a separate READ permission, HMAC-SHA256 signing; `/api/v1/asset/balances`, `/api/v1/account/balance`, `/api/v1/account/positions` and `/api/v1/asset/bills` fields documented | Yes | Yes | Yes | https://docs.blofin.com/ |
| ZebPay | `ZEBPAY` | India | pass | Official API docs and client: API key created in API Trading with Read permission, HMAC-SHA256 query signing; `/api/v2/account/balance` and `/api/v2/ex/orders` fields documented | Yes | Yes | Yes | https://github.com/zebpay/zebpay-api-references |
| Ripio | `RIPIO` | Argentina / LatAm | pass | Official Retail API docs: self-created API credentials in the profile API tab with read scopes (`balance_read`, `general_data_read`, `trading_read`), HMAC-SHA256 signing; `/wallet/balance/` and `/wallet/transactions/` fields documented | Yes | Yes | Yes | https://apidocs.ripio.com/static/api/overview |
| Buda | `BUDA` | Chile / Colombia / Peru | pass | Official REST API v2 docs: self-created API key in account settings with selectable permission levels, HMAC-SHA384 signing; `/api/v2/balances` and `/api/v2/markets/<market>/orders` fields documented | Yes | Yes | Yes | http://api.buda.com/en |
| DeepCoin | `DEEPCOIN` | Global | pass | Official API docs: self-created API key with a Read Only permission, HMAC-SHA256 signing; `/deepcoin/account/balances`, `/deepcoin/account/positions` and `/deepcoin/trade/orders-history` fields documented | Yes | Yes | Yes | https://www.deepcoin.com/docs/authentication |
| OKJ | `OKJ` | Japan | pass | Official v5 API docs: self-created key in My API with a Read permission, HMAC-SHA256 signing; `/api/v5/account/balance`, `/api/v5/account/positions` and `/api/v5/account/bills-archive` fields documented | Yes | Yes | Yes | https://dev.okj.com/apidoc/v5 |

Fail (0) on the global list. Other names checked and not built: Tapbit (`TAPBIT`, API key requested by email to api@tapbit.com, not self-serve).

## Day 10 — blocked recheck, country sweep and new global pool (2026-12-27)

### Day 8 blocked names rechecked

| Name | Status | Reason |
| --- | --- | --- |
| `ASCENDEX` | fail | AscendEX ceased operations on 1 July 2026 and the API service is closed; no new keys can be created. |
| `WISE` | fail | Official docs limit personal API tokens to business accounts and payouts endpoints; personal balance statements are blocked by PSD2 for EU/UK users. Not a self-serve read-only portfolio API. |
| `FXCM` | fail | Official API page still lists FIX, Java and ForexConnect only; no self-serve REST read-only key path. |
| `BITCOIN_DE` | fail | Official docs still do not confirm a self-serve read-only account API key with published read endpoints. |

### Country sweep day 10 (30 territories and special regions)

`plans/country-broker-research.md` now includes the last unswept block: 30 remaining territories and special regions (Kosovo, Aland Islands, Ashmore and Cartier Islands, Baker Island, Christmas Island, Clipperton Island, Cocos (Keeling) Islands, Coral Sea Islands, French Guiana, French Polynesia, Gibraltar, Guadeloupe, Guernsey, Heard Island and McDonald Islands, Howland Island, Isle of Man, Jarvis Island, Jersey, Johnston Atoll, Kingman Reef, Martinique, Mayotte, Midway Islands, New Caledonia, Niue, Norfolk Island, Northern Mariana Islands, Palmyra Atoll, Pitcairn Islands and Reunion). Each row lists candidates checked for brokers, banks and crypto exchanges. All 30 failed: no local retail broker, bank or crypto exchange with an official, documented, self-serve read-only API was found. Sweep tally for day 10: 0 pass, 30 fail, 0 built.

### New global candidates (6 checked)

Pass and built (6):

| Broker | Id | Region | Result | Why | Self-serve auth | Write (docs) | Built | Docs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Bitrue | `BITRUE` | Global | pass | Official Spot API docs and key guide: user-created API key with read-only option, `X-MBX-APIKEY` and HMAC-SHA256 query signing; `/api/v1/account` and `/api/v2/myTrades` fields documented | Yes | Yes | Yes | https://github.com/Bitrue-exchange/Spot-official-api-docs |
| CryptoMarket (Notbank) | `CRYPTOMKT` | Chile / LatAm | pass | Official API v3 docs: API keys created in API Settings with read scopes, `HS256` HMAC-SHA256 authorization; `/wallet/balance`, `/spot/balance`, `/spot/history/trade` and `/wallet/transactions` fields documented | Yes | Yes | Yes | https://api.exchange.cryptomkt.com/ |
| Gopax | `GOPAX` | South Korea | pass | Official REST API docs: API key issued in the Gopax account, base64 HMAC-SHA512 signing; `/balances`, `/trades` and `/deposit-withdrawal-status` fields documented | Yes | Yes | Yes | https://gopax.github.io/API/index.en.html |
| WOO X | `WOOX` | Global | pass | Official v3 API docs: API key created in the WOO X console with READ permission, HMAC-SHA256 signing; `/v3/asset/balances`, `/v3/positions` and `/v3/trade/transactionHistory` fields documented | Yes | Yes | Yes | https://developer.woox.io/api-reference/guide |
| Bitunix | `BITUNIX` | Global | pass | Official OpenAPI docs: API key created in API management, double SHA-256 signing with nonce and timestamp; `/api/v1/futures/account`, pending positions and history trades fields documented | Yes | Yes | Yes | https://www.bitunix.com/api-docs |
| CoinTR | `COINTR` | Turkey | pass | Official Spot API v2 docs: API key with Read-Only permission created in API Key Management, base64 HMAC-SHA256 signing; `/api/v2/spot/account/info`, `/api/v2/spot/account/assets` and `/api/v2/spot/trade/fills` fields documented | Yes | Yes | Yes | https://www.cointr.com/api-doc/common/quick-start |

Fail (0) on the global list.
