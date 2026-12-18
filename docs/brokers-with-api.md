# Brokers and providers with an official API or user-creatable key

Checked against official documentation on **2026-12-15**. Connector statuses updated **2026-12-16**. APIs, fees, countries and rate limits change. Confirm with the broker before you build or make a promise to users. **UNCONFIRMED** means this pass did not confirm the fact from an official source; it does not mean "no".

OpenBroker currently ships read-only connectors for **Alpaca**, **Trading 212**, **eToro**, **Interactive Brokers (Flex Web Service)**, **Questrade**, **Coinbase**, **moomoo**, **Binance**, **Kraken**, **TradeStation (live and sim)**, **Tradier (live and sandbox)**, **Upstox**, **Webull (live and sandbox)** and **Zerodha**, plus the fake **DEMO** broker. The rest of this page lists candidates (Lightyear, DriveWealth, Saxo Bank, IG, OANDA and Robinhood Crypto) that do not have a connector yet.

## Qualo's current public broker list

Qualo uses SnapTrade for brokerage connections. Its public broker page names eight brokers and says more than 35 are available through a region-gated connection portal:

- Interactive Brokers
- Robinhood
- Charles Schwab
- Fidelity
- Trading 212
- DEGIRO
- eToro
- E*TRADE

Sources: [qualo.io/brokers](https://qualo.io/brokers), [qualo.io privacy policy](https://qualo.io/privacy-policy), [qualo.io/llms-full.txt](https://qualo.io/llms-full.txt).

The portal's full list is not public. "Not named publicly" below therefore means "not in Qualo's public list", not "definitely unsupported". Robinhood is named; Robinhood Crypto is not named separately.

## Quick index

| Broker / provider | Official docs | User can create own key? | Read / trade | In Qualo's public list? |
| --- | --- | --- | --- | --- |
| Trading 212 | [docs.trading212.com](https://docs.trading212.com/api/introduction) | Yes | Read-only or trade scopes | Yes |
| eToro | [api-portal.etoro.com](https://api-portal.etoro.com/) | Yes | Read or write per key | Yes |
| Alpaca | [docs.alpaca.markets](https://docs.alpaca.markets/reference) | Yes | Dashboard keys are full-account; connector is read-only by code. OAuth scopes for apps | Not named publicly |
| Interactive Brokers | [Web API docs](https://www.interactivebrokers.com/docs/web-api/introduction) | Yes, for funded IBKR Pro clients; Flex token and query ID are user-created | Flex reports are read-only; Web API can read or trade | Yes |
| Lightyear | [lightyear.com/docs/mcp](https://lightyear.com/docs/mcp) | OAuth consent, no static key | Read; draft orders only | Not named publicly |
| moomoo | [open.moomoo.com](https://open.moomoo.com/api/overview/getting-started) | Yes, with a moomoo account and OAuth app | `trade:read` or trade scopes | Not named publicly |
| TradeStation | [api.tradestation.com/docs](https://api.tradestation.com/docs/) | Yes, funded account; WebAPI key/OAuth by email request | `readaccount` or trade scopes; sim host for paper accounts | Not named publicly |
| Tradier | [docs.tradier.com](https://docs.tradier.com/overview) | Yes, with brokerage account | Personal token is full access; partner OAuth can scope | Not named publicly |
| DriveWealth | [developer.drivewealth.com](https://developer.drivewealth.com/) | No, partner credentials only | Partner-scoped; trading after approval | Not named publicly |
| Saxo Bank | [developer.saxobank.com/openapi](https://developer.saxobank.com/openapi) | Yes for simulation; live needs application | Read/Subscribe/Write claims | Not named publicly |
| IG | [labs.ig.com](https://labs.ig.com/) | Yes | No documented read-only key mode | Not named publicly |
| OANDA | [developer.oanda.com](https://developer.oanda.com/rest-live-v20/introduction/) | Yes | Personal token has full account access | Not named publicly |
| Zerodha Kite Connect | [kite.trade/docs/connect/v3](https://kite.trade/docs/connect/v3) | Yes, with Zerodha account | No per-key read-only mode; read or trade | Not named publicly |
| Upstox | [Upstox API docs](https://upstox.com/developer/api-documentation/api-overview) | Yes, with Upstox account | Read-only analytics token or OAuth trading token | Not named publicly |
| Questrade | [questrade.com/api](https://www.questrade.com/api) | Yes, as a Questrade client | Clients read data; trading is partner-only | Not named publicly |
| Webull | [developer.webull.com](https://developer.webull.com/apis/docs) | Yes, after application review | Retail keys read and trade | Not named publicly |
| Coinbase | [Advanced Trade docs](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/overview) | Yes | `view` vs `trade` permissions | Not named publicly |
| Kraken | [docs.kraken.com](https://docs.kraken.com/) | Yes, with verified account | Granular key permissions | Not named publicly |
| Binance | [Binance Spot API docs](https://developers.binance.com/en/docs/products/spot/rest-api) | Yes, with KYC/2FA/deposit | New keys read-only by default; trading opt-in | Not named publicly |
| Robinhood Crypto | [docs.robinhood.com/crypto/trading](https://docs.robinhood.com/crypto/trading/) | Yes, on web | Per-key action selection | Robinhood yes; Crypto API not named |

## 1. Trading 212

- **Docs:** [API introduction](https://docs.trading212.com/api/introduction), [API key help article](https://helpcentre.trading212.com/hc/en-us/articles/14584770928157-Trading-212-API-key), [authentication](https://docs.trading212.com/api/section/authentication), [rate limiting](https://docs.trading212.com/api/section/rate-limiting).
- **Can a user create a key?** Yes. In the app: Settings → API (Beta) → accept the risk warning → generate an API key and secret. The secret is shown once. An optional IP allow-list exists.
- **Read vs trade:** Key-level permissions. Users can grant read-only permissions (`account`, `portfolio`, `history:orders`, `history:transactions`, `history:dividends`) or allow order placement. No order preview/draft endpoint is documented.
- **Regions:** Invest and Stocks & Shares ISA accounts only (not SIPP or CFD). Trading 212 lists many eligible countries across the UK, EEA, Switzerland, UAE, Qatar, Kuwait, Bahrain, Oman, Philippines, Thailand, Mexico and Australia. Its site is not directed at residents of the United States, Canada or Belgium. Check the [supported countries article](https://helpcentre.trading212.com/hc/en-us/articles/12933782261917-What-are-the-supported-countries).
- **Rate limits:** Per account, per endpoint. Examples: account summary 1 request/5s; positions 1/s; historical orders, transactions and dividends 20/min each. Responses include `x-ratelimit-*` headers. Pagination is up to 50 items.
- **Cost:** No paid API plan is documented. Whether API access is formally free is **UNCONFIRMED**; the docs list no API fee.
- **In Qualo's public list?** **Yes.** Named on Qualo's broker page and llms file.
- **OpenBroker status:** Connector shipped (read-only, Invest/ISA).

## 2. eToro

- **Docs:** [API portal](https://api-portal.etoro.com/), [authentication](https://api-portal.etoro.com/core/getting-started/authentication), [rate limits](https://api-portal.etoro.com/core/getting-started/rate-limits), [Builders FAQ](https://builders.etoro.com/faq).
- **Can a user create a key?** Yes. On the web: Settings → Trading → API Key Management → Create New Key. Gives a Public API Key (`x-api-key`) and a User Key (`x-user-key`). Choose Demo or Real, permissions, optional IP whitelist and expiry. The account must be fully verified.
- **Read vs trade:** Key-level. Choose **Read** for portfolio data or **Write** to execute trades. A what-if cost breakdown endpoint exists. Place and cancel order endpoints exist.
- **Regions:** Access depends on country of residence. Singapore residents get read-only real-account keys; other eligible countries can get read/write keys according to the portal. Full country list is **UNCONFIRMED**.
- **Rate limits:** About 60 requests/min for the shared default GET quota and 20/min for heavier or trading calls. Order endpoints have Club-tier limits from 20/min (Bronze) up to 200/min (Diamond).
- **Cost:** Free for eligible users. The Builders FAQ says there is no separate API subscription fee. Normal trading costs still apply.
- **In Qualo's public list?** **Yes.** Named, with a broker guide.
- **OpenBroker status:** Connector shipped (read-only, Real Trading account).

## 3. Alpaca

- **Docs:** [Trading API reference](https://docs.alpaca.markets/reference), [authentication](https://docs.alpaca.markets/docs/authentication), [OAuth/Connect](https://docs.alpaca.markets/docs/working-with-oauth), [position cost basis](https://docs.alpaca.markets/docs/position-average-entry-price-calculation), [market data plans](https://docs.alpaca.markets/docs/about-market-data-api).
- **Can a user create a key?** Yes. Create paper or live keys in the developer web console. Use `APCA-API-KEY-ID` and `APCA-API-SECRET-KEY`.
- **Read vs trade:** Personal dashboard keys are full-account keys; a dashboard read-only toggle is not documented. For third-party apps, Alpaca Connect/OAuth supports scopes, with read-only access assumed by default and `trading` scope for order placement. Orders support place, replace and cancel. An order preview endpoint is **UNCONFIRMED** (not documented in the reviewed pages).
- **Regions:** Paper accounts are broadly available. Live brokerage availability depends on country; the official country page currently redirects to support, so the current full list is **UNCONFIRMED**.
- **Rate limits:** Trading API 200 requests/min per account. Market data: 200 calls/min on Basic and 10,000/min on Algo Trader Plus.
- **Cost:** Trading API and Basic market data are free. Algo Trader Plus market data is $99/month.
- **In Qualo's public list?** Not named publicly. SnapTrade lists Alpaca as requiring an integrator application. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, live or paper account).

## 4. Interactive Brokers

- **Docs:** [Web API](https://www.interactivebrokers.com/docs/web-api/introduction), [Web API FAQ](https://www.interactivebrokers.com/support/faq/content/apply-rest-web-api-29950119), [authentication](https://www.interactivebrokers.com/docs/web-api/authentication/introduction), [pacing limits](https://www.interactivebrokers.com/docs/web-api/trading/usage-and-availability/pacing-limitations).
- **Can a user create a key?** Individual clients get Web API access with a funded IBKR Pro account, usually through the Client Portal Gateway (a local Java app). OAuth onboarding is documented for advisors/first-party entities; individual OAuth is **UNCONFIRMED** because the docs conflict.
- **Read vs trade:** Portfolio data can be read without a brokerage session. Trading needs a brokerage session. Draft/preview exists (`whatif`), plus place and cancel endpoints. Trading permissions and market-data subscriptions belong to the username.
- **Regions:** No official country list was confirmed. The requirement is a funded IBKR Pro account (IBKR Lite is not supported). Availability by country is **UNCONFIRMED**.
- **Rate limits:** 10 requests/second per authenticated username, plus per-endpoint limits (for example portfolio accounts 1 request/5s). Breaches return 429 and can trigger a temporary penalty box.
- **Cost:** Web API access is free for IBKR clients. Market data is a separate paid subscription and cannot be redistributed.
- **In Qualo's public list?** **Yes.** Named, with a broker guide.
- **OpenBroker status:** Connector shipped (read-only, Flex Web Service token + query ID). It reads XML Flex reports, so data is report-based and not real-time. Hosted Web API OAuth for third parties needs IBKR compliance approval.

## 5. Lightyear

- **Docs:** [MCP overview](https://lightyear.com/docs/mcp), [tools](https://lightyear.com/docs/mcp/tools), [approvals and security](https://lightyear.com/docs/mcp/security), [technical reference](https://lightyear.com/docs/mcp/reference), [FAQ](https://lightyear.com/docs/mcp/faq).
- **Can a user connect?** No static API key is issued. Lightyear exposes a remote MCP server at `https://mcp.lightyear.com` using OAuth 2.1 with PKCE and per-app consent. Clients register with Client ID metadata documents; dynamic registration is not used.
- **Read vs trade:** Read tools cover accounts, current balances (prices delayed at least 15 minutes), balance history, activity (orders, deposits, dividends, fees), recurring orders and instrument search. `draftOrders` prepares up to 25 orders/repeat orders for user approval in Lightyear; drafts expire after 15 minutes and only one draft can be pending. Apps cannot place or cancel orders directly.
- **Regions:** Country availability for MCP is **UNCONFIRMED**.
- **Rate limits:** Requests are rate-limited and tools have hourly limits. Numeric limits are not published; a 429 includes `Retry-After`.
- **Cost:** Lightyear's FAQ says connecting an AI app is free; normal investment fees apply. Any separate API/commercial pricing is **UNCONFIRMED**.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.

## 6. Tradier

- **Docs:** [Overview](https://docs.tradier.com/overview), [authentication](https://docs.tradier.com/overview/authentication), [rate limits](https://docs.tradier.com/overview/rate-limits), [place order](https://docs.tradier.com/brokerage-api/trading/place-order), [cancel order](https://docs.tradier.com/brokerage-api/trading/cancel-order).
- **Can a user create a key?** Yes. Open a Tradier Brokerage account and copy production and sandbox tokens from the API page. Individual tokens are permanent until regenerated.
- **Read vs trade:** A personal token has full read/write access; no read-only scope is documented for it. OAuth scopes are for Tradier Partner applications. Preview is available with `preview=true`; place and cancel are documented. Distributing an app to others requires Partner status.
- **Regions:** US equities, ETFs and options only. Account-opening eligibility depends on Tradier's permitted/blocked country list; the full list is **UNCONFIRMED** here.
- **Rate limits:** Standard and market-data calls 120/min in production and 60/min in sandbox. Trading calls 60/min. Quota breaches return HTTP 400 with `Quota Violation`, not 429.
- **Cost:** API access is included at no extra charge for Tradier Brokerage account holders. Brokerage plans differ (Lite, Pro, Pro Plus).
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, personal token, live or sandbox). Read-only is enforced by code because the personal token has full access. App distribution still needs Partner status.

## 7. DriveWealth

- **Docs:** [Developer docs](https://developer.drivewealth.com/), [authorization](https://developer.drivewealth.com/apis/docs/authorization), [rate limits](https://developer.drivewealth.com/apis/docs/rate-limits), [moving to production](https://developer.drivewealth.com/apis/docs/moving-to-production).
- **Can a user create a key?** No self-serve retail key. DriveWealth is a B2B clearing broker. Credentials (`clientID`, `clientSecret`, plus a required `dw-client-app-key` header) are issued to approved partners.
- **Read vs trade:** Partner credentials are scoped per implementer. Balances, positions, lots and transactions are documented; placing orders exists for approved accounts. Per-credential read-only vs trade scoping is **UNCONFIRMED**.
- **Regions:** Global partner base. Allowed onboarding countries are returned by an API endpoint; the actual list is **UNCONFIRMED**. Non-US partners may need extra CIP checks.
- **Rate limits:** Not published. Limits differ by endpoint; 429 responses should be handled with exponential backoff.
- **Cost:** Commercial terms are not public; **UNCONFIRMED**.
- **Agreement:** Production requires compliance due diligence, integration review, a signed clearing agreement, operational readiness review and a clearing deposit. Many cases need regulatory approval in the partner's region.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.

## 8. Saxo Bank OpenAPI

- **Docs:** [OpenAPI developer portal](https://developer.saxobank.com/openapi), [security](https://developer.saxobank.com/openapi/learn/security), [rate limiting](https://developer.saxobank.com/openapi/learn/rate-limiting), [live app credentials](https://developer.saxobank.com/openapi/learn/direct-clients-request-for-openapi-application-credentials-for-the-live-environ), [historical transactions](https://developer.saxobank.com/openapi/referencedocs/hist/v1/transactions/get__hist), [closed positions](https://developer.saxobank.com/openapi/referencedocs/port/v1/closedpositions).
- **Can a user create a key?** Yes for simulation: create a free Developer Portal simulation account and up to 10 SIM apps with AppKey/AppSecret. Live apps require a funded Saxo live account and an application; direct clients are often evaluated automatically, while third-party/commercial use needs an application and possibly a licensed entity.
- **Read vs trade:** Tokens carry Read, Subscribe and Write claims. Apps have an `IsTradingEnabled` flag that defaults to false. Place, amend and cancel order endpoints exist. Order precheck/preview is **UNCONFIRMED**.
- **Regions:** For Saxo Bank Group clients. Commercial use is limited to financially licensed entities. A full country/entity list is **UNCONFIRMED**.
- **Rate limits:** Default 10,000,000 requests/day per app, 120 requests/min per session per service group, and 1 order/second per session. `X-RateLimit-*` headers are returned.
- **Cost:** Not confirmed from an official Saxo source. **UNCONFIRMED**; normal trading costs apply.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.

## 9. IG

- **Docs:** [IG Labs](https://labs.ig.com/), [REST trading guide](https://labs.ig.com/rest-trading-api-guide.html), [FAQ and limits](https://labs.ig.com/faq.html), [streaming guide](https://labs.ig.com/streaming-api-guide.html).
- **Can a user create a key?** Yes. Generate an API key from the web platform (My Account/Settings/API Keys). There is one API key per account. Session tokens come from `POST /session`; v3 OAuth also exists. A demo key needs a demo account with a matching email.
- **Read vs trade:** No read-only key mode is documented. The key authorises the application; app controls include `allowEquities`, `allowQuoteOrders` and numeric allowances. REST sessions can read accounts, positions, working orders and history, and can create/update/close positions and working orders. Order precheck/preview is **UNCONFIRMED**.
- **Regions:** Depends on the IG entity and login restrictions. No official API country list was confirmed. **UNCONFIRMED**.
- **Rate limits:** Per app non-trading 60/min; per account trading 100/min; per account non-trading 30/min; historical price points 10,000/week; streaming 40 concurrent subscriptions. IG says limits cannot be increased.
- **Cost:** API access pricing is **UNCONFIRMED**; normal dealing costs apply.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.

## 10. OANDA

- **Docs:** [v20 REST API](https://developer.oanda.com/rest-live-v20/introduction/), [authentication](https://developer.oanda.com/rest-live-v20/authentication), [development guide and limits](https://developer.oanda.com/rest-live-v20/development-guide), [API licence](https://legal.oanda.com/oc/api_license_agreement_oc/en), [API comparison](https://developer.oanda.com/rest-live-v20/api-comparison/).
- **Can a user create a key?** Yes. Generate a personal access token in the Account Management Portal or HUB. The token is shown once; live and demo tokens are separate. The API licence must be accepted.
- **Read vs trade:** A personal token grants access to all sub-accounts as a Bearer token. No read-only token scope is documented; **UNCONFIRMED**. Place, replace and cancel order endpoints exist. An order-simulation/preview endpoint is **UNCONFIRMED**.
- **Regions:** v20 is available to all divisions except OANDA Global Markets and OANDA TMS Brokers S.A. Japan has extra account conditions. US availability by entity should be checked directly.
- **Rate limits:** REST 120 requests/second per IP; 20 active streams per IP; at most 2 new TCP/SSL connections/second.
- **Cost:** No API subscription fee is documented globally; **UNCONFIRMED**. Japan documents no setup/monthly API fee with account conditions. OANDA's separate Exchange Rates data API is paid.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.

## 11. Zerodha Kite Connect

- **Docs:** [Kite Connect v3](https://kite.trade/docs/connect/v3), [charges](https://support.zerodha.com/category/trading-and-markets/general-kite/kite-api/articles/what-are-the-charges-for-kite-apis), [rate exceptions](https://kite.trade/docs/connect/v3/exceptions), [terms](https://kite.trade/terms/).
- **Can a user create a key?** Yes. Need an active Zerodha account with TOTP 2FA, sign up at the developer portal, create an app and get `api_key` + `api_secret` with a redirect URL.
- **Read vs trade:** No per-key read-only scope for individuals. App types are Personal and Kite Connect; both can place orders. Personal is free but lacks market/historical data. Place, modify and cancel are documented. A dedicated order-preview endpoint is **UNCONFIRMED**.
- **Regions:** India. The terms license use within India and require a Zerodha India trading account.
- **Rate limits:** Quotes 1/s, historical candles 3/s, other endpoints 10/s. Caps: 400 orders/min, 10 orders/s, 5,000 orders/day per user/key, 25 modifications per order.
- **Cost:** Personal plan free. Kite Connect paid plan ₹500/month per app adds live WebSocket and historical data; brokerage-based Developer Credits can offset renewal.
- **Agreement:** Kite Connect terms must be accepted. Automated order placement has exchange/algorithm rules (static IP and registration requirements apply in India). Read-only use should still be reviewed against current terms.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, Kite API key + access token). It reads profile, margins, positions, holdings, today's trades and today's orders. There is no per-key read-only scope; the connector calls only read endpoints.

## 12. Upstox

- **Docs:** [API overview](https://upstox.com/developer/api-documentation/api-overview), [Analytics Token](https://upstox.com/developer/api-documentation/analytics-token), [rate limiting](https://upstox.com/developer/api-documentation/rate-limiting), [place order V3](https://upstox.com/developer/api-documentation/v3/place-order), [pricing](https://upstox.com/pricing).
- **Can a user create a key?** Yes. Need an Upstox account, then create an app for an API key/secret and complete OAuth for standard access.
- **Read vs trade:** A separate **Analytics Token** is long-lived (one year), free, and strictly read-only for portfolio and funds/market data from a registered static IP. Standard OAuth tokens can trade; order APIs require a registered static IP. Exchange algo registration is needed above 10 orders/second. A draft/preview endpoint is **UNCONFIRMED**; charges estimate and margin calculator endpoints exist.
- **Regions:** India. There is also a US Stocks API section, but non-India residency eligibility is **UNCONFIRMED**.
- **Rate limits:** Order placement, modify and cancel: 10/s, 500/min, 2,000/30 min for regular algos. Other standard APIs: 50/s, 500/min, 2,000/30 min. SEBI-registered algos can get 50/s with an Algo ID.
- **Cost:** All trading and data APIs are free. Analytics Token is free. Normal brokerage applies.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, Bearer access token). It reads profile, funds, positions, holdings, today's trades and orders. The long-lived Analytics Token needs a registered static IP; standard OAuth tokens expire daily.

## 13. Questrade

- **Docs:** [Questrade API](https://www.questrade.com/api), [getting started](https://www.questrade.com/api/documentation/getting-started), [authorization](https://www.questrade.com/api/documentation/authorization), [rate limiting](https://www.questrade.com/api/documentation/rate-limiting), [order impact](https://www.questrade.com/api/documentation/rest-operations/order-calls/accounts-id-orders-impact).
- **Can a user create a key?** Yes, as a Questrade client. Activate API in API Centre, accept the API access agreement, register a personal app or use manual authorization to get a consumer key/secret. Access tokens expire after 300 seconds and use refresh tokens.
- **Read vs trade:** Clients can read account and market data. **Executing trades through the API is limited to Questrade partner developers.** Order impact/preview exists; place and cancel exist but are partner-only for clients. OAuth scopes include account, market data and trade, with trade gated by partner status.
- **Regions:** Canada. Questrade is a Canadian investment dealer; non-Canada eligibility is **UNCONFIRMED**.
- **Rate limits:** Account calls 30 requests/s and 30,000/hour; market-data calls 20/s and 15,000/hour.
- **Cost:** API is free; normal commissions apply.
- **Agreement:** API access agreement required. Becoming a partner is required for trade execution. Contact Questrade API support for partner access.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, refresh token or access token + API server). It refreshes the short-lived access token and reads accounts, balances, positions, activities and orders. Trading remains partner-only.

## 14. Webull

- **Docs:** [Webull OpenAPI (US)](https://developer.webull.com/apis/docs), [Webull OpenAPI (EU)](https://developer.webull.eu/apis/docs), [individual API application](https://developer.webull.com/apis/docs/authentication/IndividualApplicationAPI), [rate limits](https://developer.webull.com/apis/docs/rate-limits), [FAQ](https://developer.webull.com/apis/docs/faq/).
- **Can a user create a key?** Yes, after review. Open a Webull account, apply in Developer Tools / OpenAPI Management, wait for review (stated as 1–2 working days at the earliest), then create an app and generate App Key/App Secret. Requests are signed with HMAC-SHA256.
- **Read vs trade:** Retail individual keys appear to be full-account keys; a separate read-only scope for retail is not documented and is **UNCONFIRMED**. Preview Order, place, batch place, replace and cancel are documented. Institutional controls include IP allow-listing and admin-granted access.
- **Regions:** Separate US and EU entities and developer portals. Regional hosts also exist for HK, JP, SG and TH according to Webull's official SDK reference. The full list of eligible client countries is **UNCONFIRMED**.
- **Rate limits (production):** Place/replace/cancel 600/60s; Preview 150/10s; Account List 10/30s; Balance and Positions 2/2s; Open Orders and Order History 2/2s; market data varies by entitlement. Sandbox is slower (30/60s).
- **Cost:** No extra API charges; trading fees match the app. Market-data subscriptions are separate.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, App Key + App Secret + access token, HMAC-SHA256 signed GET calls, live or sandbox). Individual keys need application review and an approved account; the hosted multi-user Connect API is partner-only. `getTransactions` returns `[]` because no read transaction-history endpoint is mapped.

## 15. Coinbase

- **Docs:** [Advanced Trade overview](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/overview), [API key authentication](https://docs.cdp.coinbase.com/coinbase-app/authentication-authorization/api-key-authentication), [REST API](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/rest-api), [REST scopes](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/rest-scopes), [transactions](https://docs.cdp.coinbase.com/coinbase-app/track-apis/transactions), [rate limiting](https://docs.cdp.coinbase.com/coinbase-app/api-architecture/rate-limiting).
- **Can a user create a key?** Yes. Create a CDP Secret API key in the developer portal with nickname, IP allow-list and permission restrictions. Coinbase App APIs require ECDSA (Ed25519 is not supported there). Requests use a JWT signed with that key.
- **Read vs trade:** API key permissions include `view`, `trade` and `transfer`; OAuth has finer scopes. `view` can read accounts, orders/fills and transactions and can call order preview. `trade` is needed to place or cancel orders. Preview, edit-preview, place, batch cancel and close-position endpoints exist.
- **Regions:** Eligibility follows Coinbase account availability in supported jurisdictions. A full official API country list was not confirmed. Derivatives use separate venues. **UNCONFIRMED**.
- **Rate limits:** Coinbase App API documents 10,000 requests/hour per API key or OAuth user (429 on breach). Advanced Trade REST per-second/per-endpoint numbers were not confirmed; rate-limit headers are exposed by the API.
- **Cost:** No API fee is stated in the reviewed docs; **UNCONFIRMED**. Normal Coinbase trading fees apply.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, CDP Secret API key name + ECDSA P-256 private key with `view` permission, local ES256 JWT). It reads accounts, balances, positions, transactions and orders. OAuth for other users' accounts remains a partner/business route.

## 16. Kraken

- **Docs:** [Kraken API docs](https://docs.kraken.com/), [API keys and permissions](https://docs.kraken.com/exchange/guides/rest/api-keys), [spot REST rate limits](https://docs.kraken.com/api/docs/guides/spot-rest-ratelimits), [quickstart](https://docs.kraken.com/home/guides/quickstart), [licensed/regulated locations](https://support.kraken.com/articles/where-is-kraken-licensed-or-regulated).
- **Can a user create a key?** Yes. Need a verified Kraken account, then Settings → API → Create key. Spot and Futures keys are separate; Futures requires extra activation.
- **Read vs trade:** Permissions are tick boxes: query funds, open orders and trades, closed orders and trades, ledger entries, create/modify orders, cancel/close orders, deposits, withdrawals, WebSocket token and others. A read-only key is straightforward. No dedicated draft/preview endpoint was confirmed for spot; **UNCONFIRMED**.
- **Regions:** Serves clients under regional terms (Global, Canada, EEA, Brazil, UAE and others). US residents of New York and Maine are not supported. Margin/Futures need extra eligibility. Full country details are in Kraken's legal and support pages.
- **Rate limits:** Private Spot calls use a per-key call counter with tier-based max and decay (Starter 15 max, −0.33/s; Intermediate 20, −0.5/s; Pro 20, −1/s). History calls cost more; order add/cancel use a separate matching-engine limiter. Public calls are roughly 1 request/sec.
- **Cost:** No official statement that API access is free was confirmed; **UNCONFIRMED**. Key creation has no listed fee; normal trading fees apply.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, API key + base64 private key). It signs private reads with `API-Sign` and reads balances, margin positions, trades, ledger entries and orders. Create the key with query permissions only; spot and futures keys are separate.

## 17. Binance

- **Docs:** [Spot REST API](https://developers.binance.com/en/docs/products/spot/rest-api), [how to create an API key](https://www.binance.com/en/support/faq/detail/360002502072), [terms](https://www.binance.com/en/terms), [prohibited countries](https://www.binance.com/en/legal/list-of-prohibited-countries). Binance.US is a separate company: [docs.binance.us](https://docs.binance.us/).
- **Can a user create a key?** Yes, on Binance.com. Requires 2FA, identity verification and a deposit to activate Spot. Profile → API Management → Create API. Keys can be HMAC, RSA or Ed25519. IP allow-listing is supported.
- **Read vs trade:** New keys are reading-only by default. Trading requires enabling trading in API Management; withdrawals need separate enablement. `USER_DATA` endpoints read account/orders/trades; `TRADE` endpoints place and cancel. A test/draft order endpoint (`POST /api/v3/order/test` historically) is **UNCONFIRMED** in the pages reviewed.
- **Regions:** Binance.com is not available to US persons and to prohibited countries. Check the official list. Binance.US is a separate US entity with its own state restrictions and API docs.
- **Rate limits:** Per IP, not per key. Current docs list REQUEST_WEIGHT 6,000/min and ORDERS 50/10s and 160,000/day, exposed in `exchangeInfo` and `X-MBX-USED-WEIGHT-*` headers. 429 on breach; repeated breaches give 418 IP bans of 2 minutes up to 3 days.
- **Cost:** API keys are free; no API access fee is listed. **UNCONFIRMED** as an explicit statement. Normal trading fees apply.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, HMAC-SHA256 signed Spot GET calls). It reads balances, positions, trades and orders. `symbols` is an optional credential for trade/order history because Binance requires a symbol there; without it those methods return `[]`.

## 18. Robinhood Crypto API

- **Docs:** [Robinhood Crypto Trading API](https://docs.robinhood.com/crypto/trading/), [developer docs](https://docs.robinhood.com/), [API help article](https://robinhood.com/us/en/support/articles/crypto-api), [Crypto Customer Agreement](https://robinhood.com/us/en/crypto-customer-agreement/).
- **Can a user create a key?** Yes. On Robinhood web classic, open crypto account settings and add a key. The user generates an Ed25519 key pair; Robinhood returns the API key. Requests are signed with `x-api-key`, `x-signature` and `x-timestamp`. Keys can be modified or disabled.
- **Read vs trade:** Per-key action selection. Read-only actions cover crypto accounts, holdings, orders, products and quotes. Write actions place and cancel crypto orders. There is no draft order endpoint; an estimated-price endpoint returns price and estimated fee, not a draft. Equity trading is not part of this public Crypto API.
- **Regions:** United States only, for customers with an active Robinhood Crypto account. Key creation is on desktop web.
- **Rate limits:** 100 requests/min per user account with a burst capacity of 300.
- **Cost:** No API charge is documented. **UNCONFIRMED** as an explicit "free" statement. Robinhood Crypto trading fees apply.
- **Agreement:** Use is subject to the Robinhood Crypto Customer Agreement and disclosures.
- **Cost basis / transaction history:** Not documented in the reviewed API. Treat both as unavailable or **UNCONFIRMED**.
- **In Qualo's public list?** Robinhood is **named** with a broker guide. Qualo does not publicly mention Robinhood Crypto separately, so crypto-specific support is **UNCONFIRMED**.

## 19. TradeStation

- **Docs:** [API docs](https://api.tradestation.com/docs/), [Trading API](https://developer.tradestation.com/trading-api), [simulated vs live](https://api.tradestation.com/docs/fundamentals/sim-vs-live).
- **Can a user create a key?** A funded account holder requests a WebAPI key by email. OAuth scope `readaccount` covers balances, positions and orders. Simulated accounts use the `sim-api` host.
- **Read vs trade:** Read scopes cover accounts, balances, positions and orders; trading scopes allow order placement. Multi-user/fintech keys need review.
- **Regions:** Depends on TradeStation account eligibility; full country list **UNCONFIRMED**.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, OAuth access token, `environment: 'live' | 'sim'`). It reads accounts, balances, positions and orders. `getTransactions` returns `[]` because this mapping has no read transaction-history endpoint. Live checks need a funded account or simulated account and the email-issued key/token.

## 20. moomoo

- **Docs:** [moomoo OpenAPI overview](https://open.moomoo.com/api/overview/getting-started).
- **Can a user create a key?** Yes, with a moomoo account. moomoo OpenAPI supports OAuth 2.1 with PKCE or an AppKey; the app needs authorization from the account holder.
- **Read vs trade:** `trade:read` scope covers accounts, balances, positions and history. Trading needs additional trade permissions.
- **Regions:** US and Canada coverage per the SnapTrade catalog; full country list **UNCONFIRMED**.
- **In Qualo's public list?** Not named publicly. Portal status is **UNCONFIRMED**.
- **OpenBroker status:** Connector shipped (read-only, OAuth access token Bearer auth). It reads authorized accounts, funds, positions, fills, cash logs and orders. Defaults are `currency: 'USD'` and `market: 'US'`; set them for other accounts. Live checks need an OAuth client/authorization.

## Newly added connectors (this pass)

- **Tiger Brokers** (`TIGER`): read-only connector using a Bearer access token against the Tiger enterprise REST API (`https://openapi.tigerfintech.com`). Reads account status, assets, positions, orders and transactions. RSA signature auth (`tiger_id` + private key) is **not** implemented in this pass and remains **UNCONFIRMED** for the standard OpenAPI route; only the Bearer-token route is supported. Read-only enforced in code.
- **PPI** (`PPI`): read-only connector using ApiKey + ApiSecret + AuthorizedClient + ClientKey, which are exchanged for a Bearer access token via `/api/1.0/Account/LoginApi`. Reads accounts, balances and positions, movements and available balance. Read-only enforced in code.
- **OANDA** (`OANDA`): read-only connector using a personal access token as a Bearer token against the v20 REST API (`api-fxtrade.oanda.com` / `api-fxpractice.oanda.com`). Reads accounts, balances, positions, pending orders and transactions. No read-only token scope is documented; read-only is enforced in code.

## Newly added connectors (second pass)

- **IG** (`IG`): read-only connector using API key + username/password session against the IG REST API (`api.ig.com` / `demo-api.ig.com`). Session tokens (CST + X-SECURITY-TOKEN) are obtained via `POST /session` (Version 2). Reads accounts, balances, positions, working orders and transaction history. No read-only key mode is documented; read-only is enforced in code. Endpoint paths and response field names are based on the IG Labs REST trading guide; some field names are **UNCONFIRMED** and may need adjustment against a live account.
- **Angel One** (`ANGEL_ONE`): read-only connector using API key + client code + password + TOTP against SmartAPI (`apiconnect.angelone.in`). Session JWT is obtained via `loginByPassword`. Reads profile, RMS/funds, positions, order book and trade book. Read-only is enforced in code. Endpoint paths and response field names are inferred from SmartAPI docs; some are **UNCONFIRMED**.
- **Kiwoom Securities** (`KIWOOM`): read-only connector using app key + app secret client-credentials token against the Kiwoom REST API (`api.kiwoom.com` / `mockapi.kiwoom.com`). Reads account evaluation, positions, order book and fills. Read-only is enforced in code. TR codes (`kt00018`, `ka10075`, `ka10076`) and field names are inferred and **UNCONFIRMED**; an IP allow-list is required by Kiwoom and must be configured in the developer portal. Account number is supplied via `KIWOOM_ACCOUNT_ID` (optional).

## Newly added connectors (safe batch)

- **Shakepay** (`SHAKEPAY`): Canada crypto, read-only via Bearer API token from the user management portal. Reads wallets (balances + CAD value) and transactions. Base URL `api.shakepay.com`. Rate limit 100 req/min, burst 250/15 min. Free.
- **bitFlyer** (`BITFLYER`): Japan crypto, read-only via API key + secret with HMAC-SHA256 signing. Reads balances and executions. Base URL `api.bitflyer.com`.
- **OKX** (`OKX`): global crypto, read-only via API key + secret + passphrase with HMAC-SHA256 signing. Supports live and demo (simulated trading). Reads balances, positions and fills. Base URL `www.okx.com`.
- **Upbit** (`UPBIT`): Korea crypto, read-only via access key + secret key with per-request JWT (HS256). Reads accounts, balances and closed orders. Base URL `api.upbit.com`. IP allow-list required.
- **Sahi** (`SAHI`): India equity, read-only via self-serve API key (`pk_`/`sahi_sk_`) exchanged for a bearer token at `POST /api/v1/apikeys/token`. Reads funds, positions and orders. Base URL `api.sahi.com`. Free, no approval gate; reads are not IP-checked.
- **Korea Investment & Securities** (`KIS`): Korea equity, read-only via app key + app secret exchanged for a 24h access token. Reads domestic-stock balance and positions. Base URL `openapi.koreainvestment.com:9443` (live) / `openapivts.koreainvestment.com:29443` (mock). Free.

## Batch: Indian self-serve APIs (added 2026-12-18)

The following Indian brokers now have read-only connectors using self-serve API keys. Each connector implements connect/listAccounts/getBalances/getPositions/getTransactions against the broker's documented REST API, read-only by code.

- **IIFL Securities** (`IIFL`): API key + APIM key + login session against IIFL Trading API. Reads holdings, positions, funds. Read-only enforced in code.
- **Sharekhan** (`SHAREKHAN`): API key + secure key + OAuth token against ShareConnect API. Reads holdings, funds, positions, reports.
- **Motilal Oswal** (`MOTILAL_OSWAL`): API key + login/2FA against MO API. Reads order book, holdings, positions, margins, trade book.
- **SAMCO Securities** (`SAMCO`): OAuth 2.1 auth code or API key + secret session token against Samco Trade API v3.2. Reads holdings, positions, trade book.
- **Shoonya / Finvasia** (`SHOONYA`): API key + manual daily login access token. Reads holdings, positions, funds/limits, order/trade book.
- **Flattrade** (`FLATTRADE`): Browser OAuth code access token (daily re-login). Reads holdings, positions, limits, order/trade book.
- **m.Stock (Mirae Asset)** (`MSTOCK`): API key/secret + daily access token with X-Mirae-Version header. Reads holdings, positions, funds.
- **INDmoney / INDstocks** (`INDMONEY`): Dashboard access token or API key + TOTP daily token. Reads funds, holdings, positions, orders.
- **JM Financial** (`JMFINANCIAL`): Portal app API key + secret + TOTP. Reads holdings, positions, funds, order status.
- **Nuvama Wealth** (`NUVAMA`): OAuth redirect API key session token. Reads order/trade book, holdings, positions, funds, transaction history.
- **Espresso** (`ESPRESSO`): API key + request token session. Reads holdings, funds, positions, order status/details, trade book.
- **Ventura Securities** (`VENTURA`): Key/session via EaseAPI portal. Reads holdings, positions, funds, reports, profile.
- **PL Capital** (`PLCAPITAL`): Developer portal login key/session. Reads holdings, positions, funds, trades.
- **Tradejini** (`TRADEJINI`): Self-serve developer API. Reads holdings, positions, funds.
- **Nubra** (`NUBRA`): Self-serve API. Reads holdings, positions, funds.
- **Rupeezy** (`RUPEEZY`): Self-serve API. Reads holdings, positions, funds.

All are read-only by code; order endpoints are never called. Static-IP requirements at most Indian brokers apply to order placement, not read-only calls.

## Batch: global self-serve APIs (added 2026-12-18)

The following global brokers now have read-only connectors using self-serve API keys/tokens. Each connector implements connect/listAccounts/getBalances/getPositions/getTransactions against the broker's documented REST API, read-only by code.

- **Fio banka** (`FIO`): Czechia, token-based read-only API. Reads account statement/balance (CZK). Read-only enforced in code.
- **Freedom Broker / Tradernet** (`FREEDOM`): Kazakhstan, API key + secret. Reads cash balance (USD). Read-only enforced in code.
- **Kuzey Menkul** (`KUZEY`): Turkey, API key + secret. Reads portfolio/cash (TRY). Read-only enforced in code.
- **Public** (`PUBLIC`): US, secret key / bearer token. Reads portfolio cash (USD). Read-only enforced in code.
- **InvertirOnline** (`IOL`): Argentina, username/password session. Reads account state (ARS). Read-only enforced in code.
- **Indexa Capital** (`INDEXA`): Spain, API key bearer token. Reads account cash (EUR). Read-only enforced in code.
- **Alice Blue** (`ALICEBLUE`): India, user id + API key. Reads available cash (INR). Read-only enforced in code.
- **Revolut X** (`REVOLUTX`): UK/EU crypto, API key. Reads balances (USD). Read-only enforced in code.
- **LS Securities** (`LS_SECURITIES`): Korea, app key + secret. Reads balance (KRW). Read-only enforced in code.
- **DB Securities** (`DB_SECURITIES`): Korea, app key + secret. Reads balance (KRW). Read-only enforced in code.
- **NH Investment** (`NH_INVESTMENT`): Korea, app key + secret. Reads balance (KRW). Read-only enforced in code.
- **POEMS** (`POEMS`): Singapore, user id + password. Reads balance (SGD). Read-only enforced in code.
