# Broker connector check sheet

Running sheet for the daily connector check. The rule is strict:

- Official, documented, self-serve API that a user can use with their own API key and secret, or OAuth.
- Read-only access is enough: accounts, balances, positions or holdings, transactions where available.
- No scraping, no private or undocumented endpoints, no MCP-only services, no partner or B2B approval deals, no order placement, no paid plan required.

A broker that cannot be confirmed as self-serve and safe is recorded as blocked with the reason. No stubs are added.

## Tally (end of day 2)

| Group | Checked | Pass | Fail | Built | Still queued to build |
| --- | --- | --- | --- | --- | --- |
| Built before day 1 (15 brokers + `DEMO`) | 16 | 16 | 0 | 16 | 0 |
| Jay's chosen six (day 1) | 6 | 6 | 0 | 6 | 0 |
| Crypto list, 26 named exchanges | 26 | 25 | 1 | 25 | 0 |
| Rest of global candidate list | 0 | 0 | 0 | 0 | 0 (day 3+) |
| **Total checked** | **48** | **47** | **1** | **47** | **0** |

Built connectors now: 47 (`DEMO` + 46 live read-only connectors). Day 1 added 11 connectors (6 chosen brokers and 5 crypto exchanges). Day 2 added the other 20 crypto exchanges. The tally adds up: 47 pass-built + 1 fail = 48 checked.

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

## Rest of the global candidate list (day 3+)

Source: the earlier 153-entry draft list in git history. These are **not checked yet**; they are queued for day 3 onward, region by region. No connector is built for them until the rule is confirmed.

### United States & Canada
`PUBLIC`, `NDAX`, `SCHWAB`, `ETRADE`, `TASTYTRADE`

### United Kingdom & Europe
`CAPITAL_COM`, `FIO`, `FREEDOM`, `INDEXA`, `KUZEY`, `COMDIRECT`, `SAXO`, `EXNESS`, `DUKASCOPY`, `DIRECTA`, `SELLA`, `TRADEVILLE`, `FUTU`, `KOMERCNI`, `AIRBANK`, `MONETA`, `CSOB`, `CESKA`, `BANCO_INVEST`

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
