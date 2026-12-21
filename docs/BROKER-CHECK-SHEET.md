# Broker connector check sheet

Running sheet for the daily connector check. The rule is strict:

- Official, documented, self-serve API that a user can use with their own API key and secret, or OAuth.
- Read-only access is enough: accounts, balances, positions or holdings, transactions where available.
- No scraping, no private or undocumented endpoints, no MCP-only services, no partner or B2B approval deals, no order placement, no paid plan required.

A broker that cannot be confirmed as self-serve and safe is recorded as blocked with the reason. No stubs are added.

## Tally (end of day 3)

| Group | Checked | Pass | Fail | Built | Still queued to build |
| --- | --- | --- | --- | --- | --- |
| Built before day 1 (15 brokers + `DEMO`) | 16 | 16 | 0 | 16 | 0 |
| Jay's chosen six (day 1) | 6 | 6 | 0 | 6 | 0 |
| Crypto list, 26 named exchanges (day 1-2) | 26 | 25 | 1 | 25 | 0 |
| US/Canada list (day 3) | 5 | 3 | 2 | 3 | 0 |
| UK/Europe list (day 3) | 19 | 6 | 13 | 4 | 2 |
| Rest of global candidate list | 0 | 0 | 0 | 0 | 0 (day 4+) |
| **Total checked** | **72** | **56** | **16** | **54** | **2** |

Built connectors now: 54 (`DEMO` + 53 live read-only connectors). Day 1 added 11 connectors (6 chosen brokers and 5 crypto exchanges). Day 2 added the other 20 crypto exchanges. Day 3 checked 24 US/Canada and UK/Europe names: 7 connectors built, 15 blocked, 2 pass but still queued (`EXNESS`, `COMDIRECT`). The tally adds up: 54 built + 2 queued = 56 pass; 56 pass + 16 fail = 72 checked.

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
`ALICEBLUE`, `DHAN`, `ESPRESSO`, `FIVEPAISA`, `FLATTRADE`, `FYERS`, `ICICI_DIRECT`, `IIFL`, `INDMONEY`, `JMFINANCIAL`, `KOTAK`, `MOTILAL_OSWAL`, `MSTOCK`, `NUBRA`, `NUVAMA`, `PAYTM_MONEY`, `PLCAPITAL`, `RUPEEZY`, `SAHI`, `SAMCO`, `SHAREKHAN`, `SHOONYA`, `TRADEJINI`, `VENTURA`, `GROWW`, `ZEBU`, `BIGUL`, `FIRSTOCK`, `POCKETFUL`, `DEFINEDGE`, `INDIRA`, `NIRMAL_BANG`, `ANAND_RATHI`, `TRADEPLUS`, `STOXKART`, `SMC`, `TRADESMART`

### Asia-Pacific
`DB_SECURITIES`, `DNSE`, `INNOVESTX`, `KIS`, `LS_SECURITIES`, `NH_INVESTMENT`, `POEMS`, `SSI`, `TCBS`, `KB_SECURITIES`, `SETTRADE`, `TOSS`, `GOTRADE`, `LONGRIDGE`, `KABU`, `YUANTA_KR`, `TACHIBANA`, `SINOPAC`, `FUBON`, `YUANTA`, `ESUN`, `TAISHIN`, `KGI`, `USMART`, `VALUABLE_CAPITAL`, `ARROW`, `MEGA`, `MASTERLINK`, `CONCORD`, `HUANAN`, `FIRSTSEC`, `PRESIDENT`, `CREDITAS`, `FUTURA`, `NEWTON`, `MERITZ`, `HDFC_SECURITIES`, `RAKUTEN_WALLET`, `BITBANK`, `GMOCOIN`

### Latin America
`IOL`

### Other crypto / digital asset candidates from the old draft
`BITPANDA`, `COINSPOT`, `LUNO`, `REVOLUTX`, `SHAKEPAY`, `VALR`, `ROBINHOOD_CRYPTO`, `BTCTURK`, `PARIBU`, `BITEXEN`, `BIT2C`, `BITLO`, `COINSQUARE`, `BITBUY`, `TRADEWISE`, `DARVAS`, `EFG_HERMES`, `EGXAPI`

## Blocked / failed summary

- `COINJAR` — no public documented self-serve retail API found. Blocked; no stub built.
- Day 3 blocked (15): `SCHWAB`, `ETRADE`, `SAXO`, `DUKASCOPY`, `DIRECTA`, `TRADEVILLE`, `FUTU`, `KUZEY`, `SELLA`, `KOMERCNI`, `AIRBANK`, `MONETA`, `CSOB`, `CESKA`, `BANCO_INVEST`. Reasons in the day 3 table.
