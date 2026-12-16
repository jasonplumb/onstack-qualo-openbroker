# SnapTrade broker coverage vs openbroker

Checked on **2026-12-15**. Updated **2026-12-16** after shipping the 12 buildable-now integrations as 11 new read-only connectors.

## Scope and method

SnapTrade's public institution catalog returns **54 integrations**. The public support table also says "Count 54". Some companies appear more than once (for example Alpaca and Alpaca Paper, Webull US and Webull Canada, Bank of America brands). The catalog has **46 distinct provider brands**.

Sources for the list:

- [SnapTrade public institution catalog](https://api.snaptrade.com/institutions) (unauthenticated JSON endpoint)
- [SnapTrade Institution Support table](https://support.snaptrade.com/brokerages)
- [SnapTrade Broker Access Guide](https://docs.snaptrade.com/docs/broker-access-guide)

For each integration, the question is: **can a third-party portfolio tracker read a user's accounts, balances, positions and transactions with the user's own credentials and read-only access?**

| Mark | Meaning |
| --- | --- |
| **Already covered** | openbroker already ships a connector for this broker, and the connector covers the SnapTrade integration. |
| **Buildable next** | A public or user-facing API exists. An individual account holder can get their own key or consent in self-serve steps, and read-only access is possible. Some rows have extra friction (email request, review, static IP or report-based data). |
| **Partner only** | A direct integration needs a commercial or partner agreement, app approval, or an approved open-banking/aggregator agreement. The broker may have an official API, but not one a small third-party tracker can use with a user's own self-serve credentials. |
| **No API** | No public or partner developer API for retail investment accounts was found. Login credential access, screen-scraping or file export would be needed. |

"SnapTrade auth" below is SnapTrade's own connection method from its catalog: `CREDENTIALS` means SnapTrade uses the user's login details (managed credential connection), `OAUTH` means an OAuth/consent flow (official or via an aggregator), and `API_KEY` means API credentials.

## Counts

| Group | Integrations | Share |
| --- | ---: | ---: |
| Already covered | 17 | 31% |
| Buildable next | 0 | 0% |
| Partner only | 22 | 41% |
| No API | 15 | 28% |
| **Total** | **54** | **100%** |

At provider level, the 17 covered rows are **14 connectors**:

- **Previously shipped (3 connectors):** Alpaca covers live and paper; eToro; Trading 212 covers live and Practice (`environment: 'demo'`).
- **New (11 connectors):** Interactive Brokers (Flex), Questrade, Coinbase, moomoo, Binance, Kraken, TradeStation (covers live and sim with `environment: 'live' | 'sim'`), Tradier, Upstox, Webull and Zerodha.

All **12 buildable-now** rows are now covered, so **buildable next is 0**. openbroker covers **17 of 54 integrations (31%)**. The other **37 (69%)** need a partner agreement or screen-scraping.

## Previously covered (5 integrations)

| Broker (SnapTrade slug) | SnapTrade auth | Notes | Source |
| --- | --- | --- | --- |
| Alpaca (`ALPACA`) | OAuth | Shipped `ALPACA` connector. Uses the user's API key ID and secret. Live host. | [Alpaca Trading API](https://docs.alpaca.markets/reference), [SnapTrade](https://snaptrade.com/brokerage-integrations/alpaca-api) |
| Alpaca Paper (`ALPACA-PAPER`) | OAuth | Same connector with `environment: 'paper'`. Paper host. | [Alpaca Trading API](https://docs.alpaca.markets/reference), [SnapTrade](https://snaptrade.com/brokerage-integrations/alpaca-api) |
| eToro (`ETORO`) | OAuth | Shipped `ETORO` connector. Real Trading account, read-only keys (`x-api-key` + `x-user-key`). | [eToro API portal](https://api-portal.etoro.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/etoro-api) |
| Trading 212 (`TRADING212`) | API key | Shipped `TRADING212` connector. Invest and Stocks & Shares ISA. Read-only key scopes are available. | [Trading 212 API docs](https://docs.trading212.com/api/introduction), [SnapTrade](https://snaptrade.com/brokerage-integrations/trading212-api) |
| Trading 212 Practice (`TRADING212-PRACTICE`) | API key | Same connector with `environment: 'demo'`. Uses the separate demo host and demo key pair. | [Trading 212 API environments](https://docs.trading212.com/api/section/general-information/api-environments), [SnapTrade](https://snaptrade.com/brokerage-integrations/trading212-api) |

## Added from the buildable group (12 integrations)

All rows below now ship as read-only connectors. Live use still needs the keys, applications or gate listed in the last column.

| Broker (SnapTrade slug) | SnapTrade auth | Why buildable / gates | Source |
| --- | --- | --- | --- |
| Binance (`BINANCE`) | API key | User creates API keys in API Management after 2FA, identity checks and a funded Spot wallet. New keys are read-only by default; `USER_DATA` GET endpoints cover balances and history. | [Binance Spot API](https://developers.binance.com/en/docs/products/spot/rest-api), [How to create API keys](https://www.binance.com/en/support/faq/detail/360002502072), [SnapTrade](https://snaptrade.com/brokerage-integrations/binance-api) |
| Coinbase (`COINBASE`) | OAuth | User creates a CDP Secret API key with `view` permission (read-only). JWT signing is needed. OAuth for other users' accounts is a partner/business route, but user-pasted view-only keys work. | [Coinbase Advanced Trade](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/overview), [API key auth](https://docs.cdp.coinbase.com/coinbase-app/authentication-authorization/api-key-authentication), [SnapTrade](https://snaptrade.com/brokerage-integrations/coinbase-api) |
| Interactive Brokers (`INTERACTIVE-BROKERS-FLEX`) | API key | SnapTrade itself uses the Flex Web Service. A retail user can create a Flex token and query ID for read-only reports. Report-based and not real-time; hosted Web API OAuth for third parties needs IBKR compliance approval. | [Flex Web Service](https://www.interactivebrokers.com/docs/web-api/flex-web-service/introduction), [Third-party access](https://www.interactivebrokers.com/docs/web-api/trading/getting-started/trading-access-for-third-parties), [SnapTrade](https://snaptrade.com/brokerage-integrations/ibkr-api) |
| Kraken (`KRAKEN`) | API key | Verified users create API keys with granular permissions. Read-only needs Query Funds, Query Open/Closed Orders and Trades, and Query Ledger Entries. Spot and Futures keys are separate. | [Kraken API keys and permissions](https://docs.kraken.com/exchange/guides/rest/api-keys), [How to create a key](https://support.kraken.com/articles/360000919966-how-to-create-an-api-key), [SnapTrade](https://snaptrade.com/brokerage-integrations/kraken-api) |
| moomoo (`MOOMOO`) | OAuth | moomoo OpenAPI supports self-serve OAuth 2.1 with PKCE or an AppKey. `trade:read` alone is enough for accounts, balances, positions and history. US and Canada coverage. | [moomoo OpenAPI overview](https://open.moomoo.com/api/overview/getting-started), [SnapTrade](https://snaptrade.com/brokerage-integrations/moomoo-api) |
| Questrade (`QUESTRADE`) | OAuth | A Questrade client activates API access in API Centre and creates a personal app (consumer key/secret). `read_acc` covers accounts, balances, positions and activities. Trading scope is partner-only. | [Questrade API](https://www.questrade.com/api), [Getting started](https://www.questrade.com/api/documentation/getting-started), [SnapTrade](https://snaptrade.com/brokerage-integrations/questrade-api) |
| TradeStation (`TRADESTATION`) | OAuth | Funded account holders request a WebAPI key by email. OAuth scope `readaccount` covers balances, positions and orders. Multi-user/fintech keys need review. | [TradeStation API docs](https://api.tradestation.com/docs/), [Trading API](https://developer.tradestation.com/trading-api), [SnapTrade](https://snaptrade.com/brokerage-integrations/tradestation-api) |
| TradeStation Sim (`TRADESTATION-SIM`) | OAuth | Same API on the `sim-api` host, so paper accounts can share one TradeStation connector. | [Simulated vs live](https://api.tradestation.com/docs/fundamentals/sim-vs-live), [SnapTrade](https://snaptrade.com/brokerage-integrations/tradestation-api) |
| Tradier (`TRADIER`) | OAuth | Account holders create a personal token in the web portal. The personal token is full access with no read-only scope, so read-only must be enforced by code. Partner OAuth is scoped. | [Tradier authentication](https://docs.tradier.com/overview/authentication), [SnapTrade](https://snaptrade.com/brokerage-integrations/tradier-api) |
| Upstox (`UPSTOX`) | OAuth | Upstox app with OAuth2, or the read-only Analytics Token. Analytics Token is long-lived and read-only but needs a registered static IP. India only. | [Upstox API overview](https://upstox.com/developer/api-documentation/api-overview), [Analytics Token](https://upstox.com/developer/api-documentation/analytics-token), [SnapTrade](https://snaptrade.com/brokerage-integrations/upstox-api) |
| Webull (`WEBULL`) | OAuth | US individual OpenAPI after account review (stated 1-2 business days, active account, minimum net value). App Key/App Secret with HMAC signing. Hosted multi-user Connect API is partner-only. | [Webull individual API application](https://developer.webull.com/apis/docs/authentication/IndividualApplicationAPI), [Webull APIs FAQ](https://www.webull.com/help/faq/10512-Application-Programming-Interfaces-APIs), [SnapTrade](https://snaptrade.com/brokerage-integrations/webull-api) |
| Zerodha (`ZERODHA`) | OAuth | Retail account holders create a Kite Connect app (api_key/api_secret). Read endpoints cover holdings, positions, funds and profile. Personal plan is free; Kite Connect is paid. Terms tie API use to the account holder's own Zerodha account. | [Kite Connect v3](https://kite.trade/docs/connect/v3/), [Kite Connect FAQ](https://support.zerodha.com/category/trading-and-markets/general-kite/kite-api/articles/kite-connect-api-faqs), [SnapTrade](https://snaptrade.com/brokerage-integrations/zerodha-api) |

## Partner only (22 integrations)

| Broker (SnapTrade slug) | SnapTrade auth | Why partner only / gate | Source |
| --- | --- | --- | --- |
| Bank of America (`BANK-OF-AMERICA`) | OAuth | Open banking/investment APIs are for Open Banking Partners; consumer data sharing runs through a BofA-hosted consent flow for approved third parties. No self-serve retail keys. | [Bank of America developer](https://developer.bankofamerica.com/), [Data Services portal](https://dataservicesapi.bankofamerica.com/ds6/portal), [SnapTrade](https://snaptrade.com/brokerage-integrations/bank-of-america-api) |
| Bank of America Benefits Online (`BANK-OF-AMERICA-BENEFITS-ONLINE`) | OAuth | SnapTrade lists it as a separate Beta OAuth integration. No public developer docs for Benefits Online were found. | [Bank of America developer](https://developer.bankofamerica.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/bank-of-america-benefits-online-api) |
| Bank of America Private Bank (`BANK-OF-AMERICA-PRIVATE-BANK`) | OAuth | SnapTrade lists it as a separate Beta OAuth integration. No public developer docs for Private Bank were found. | [Bank of America developer](https://developer.bankofamerica.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/bank-of-america-private-bank-api) |
| Capital One (`CAPITAL-ONE`) | OAuth | DevExchange production access needs a Capital One contact, compliance review and contract. No investment/brokerage API; credit-card/checking data only. | [Capital One developer](https://developer.capitalone.com/), [Enterprise access](https://developer.capitalone.com/enterprise), [SnapTrade](https://snaptrade.com/brokerage-integrations/capital-one-api) |
| Chase (`CHASE`) | OAuth | "Chase APIs are currently available to existing partners only"; production access needs a signed agreement. No self-serve retail investment API. | [Chase partner process](https://developer.chase.com/solutions/chase-our-process), [Chase FAQs](https://developer.chase.com/support/faqs), [SnapTrade](https://snaptrade.com/brokerage-integrations/chase-api) |
| Citi (`CITI`) | OAuth | Citi developer portal requires a company name and institutional email; sandbox/production access is granted by a Citi representative. No retail brokerage API. | [Citi developer](https://developer.citi.com/), [Citi FAQs](https://developer.citi.com/guide/FAQs), [SnapTrade](https://snaptrade.com/brokerage-integrations/citi-api) |
| Edward Jones (`EDWARD-JONES`) | OAuth | No public developer portal found. Open-banking data arrives through approved aggregators such as ByAllAccounts/Akoya. Low confidence because the evidence is the aggregator listing, not an Edward Jones developer page. | [ByAllAccounts sources](https://developers.byallaccounts.morningstar.com/docs/open_banking_sources), [SnapTrade](https://snaptrade.com/brokerage-integrations/edward-jones-api) |
| Empower (`EMPOWER`) | OAuth | Developer portal requires approval and a company contact; guides are business-to-business, with a separate B2C discussion. OAuth2 FDX/balance APIs are read-only. | [Empower developer get started](https://developer.empower-retirement.com/docs/get-started), [Empower Balance API](https://developer.empower.com/api-catalog/balance-api), [SnapTrade](https://snaptrade.com/brokerage-integrations/empower-api) |
| E*TRADE (`ETRADE`) | OAuth | Individual developer keys are free but work only for the holder's own user ID. Distributing an app needs a vendor/API agreement, survey, demo and approval. | [E*TRADE getting started](https://developer.etrade.com/getting-started), [E*TRADE docs](https://developer.etrade.com/documentation), [SnapTrade](https://snaptrade.com/brokerage-integrations/etrade-api) |
| Fidelity (`FIDELITY`) | OAuth | No public retail API. Fidelity's developer portal is institutional (Wealthscape); consumer data sharing goes through Fidelity Access/approved aggregators. | [Fidelity developer](https://developer.fidelity.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/fidelity-api) |
| Merrill (`MERRILL`) | OAuth | No retail developer API. Bank of America's portal is commercial/treasury; Merrill data sharing is consent-based through approved aggregators. | [Bank of America developer](https://developer.bankofamerica.com/), [Merrill](https://www.ml.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/merrill-api) |
| PNC (`PNC`) | OAuth | PNC developer products need a relationship manager/PINACLE entitlement; PNC Investments has no public retail API. | [PNC developer](https://developer.pnc.com/), [PNC API FAQs](https://www.pnc.com/insights/corporate-institutional/gain-market-insight/application-program-interface-api-faqs.html), [SnapTrade](https://snaptrade.com/brokerage-integrations/pnc-api) |
| Public (`PUBLIC`) | OAuth | Public's API is self-serve, but the Individual API Program is for the account holder's own personal use. Serving other users needs a commercial API licence/partnership. | [Public API](https://public.com/api), [Individual API Program](https://public.com/disclosures/individual-API-program), [SnapTrade](https://snaptrade.com/brokerage-integrations/public-api) |
| Robinhood (`ROBINHOOD`) | OAuth | No public REST API for equity/brokerage accounts. The official general route is partner OAuth/FDX consent; the separate Robinhood Crypto API is buildable but covers crypto only. | [Robinhood external agents](https://robinhood.com/us/en/support/articles/onboarding-an-external-agent), [Robinhood Crypto docs](https://docs.robinhood.com/crypto/trading/), [SnapTrade](https://snaptrade.com/brokerage-integrations/robinhood-api) |
| Robinhood Agentic Trading (`ROBINHOOD-AGENTIC`) | OAuth | Official MCP OAuth route (`agent.robinhood.com/mcp/trading`). Requires a supported platform/partner allowlist and a dedicated MCP account; no self-serve OAuth client registration. | [Robinhood external agents](https://robinhood.com/us/en/support/articles/onboarding-an-external-agent), [SnapTrade](https://snaptrade.com/brokerage-integrations/robinhood-agentic-api) |
| Schwab (`SCHWAB`) | OAuth | Individual Developer role is limited to a single app for the holder's own account. Serving other users needs Schwab's Commercial Trader API and approval. | [Schwab products](https://developer.schwab.com/products), [Individual developer role](https://developer.schwab.com/user-guides/individual-developer/about-individual-developer-role), [SnapTrade](https://snaptrade.com/brokerage-integrations/schwab-api) |
| tastytrade (`TASTYTRADE`) | OAuth | Personal OAuth applications are restricted to the holder's own account. Apps that other customers authorize need verified trusted-third-party review. | [tastytrade OAuth](https://developer.tastytrade.com/oauth), [tastytrade API](https://tastytrade.com/api), [SnapTrade](https://snaptrade.com/brokerage-integrations/tastytrade-api) |
| TIAA (`TIAA`) | OAuth | TIAA Gateway/FDX uses OAuth 2.0 for approved financial entities. Registration and approval required; no self-serve retail key. | [TIAA FDX](https://developer.tiaa.org/public/fdx), [SnapTrade](https://snaptrade.com/brokerage-integrations/tiaa-api) |
| Transamerica (`TRANSAMERICA`) | OAuth | No public Transamerica developer portal found; partner/open-banking access appears to be through aggregators. Low confidence. | [SnapTrade](https://snaptrade.com/brokerage-integrations/transamerica-api), [Morningstar ByAllAccounts sources](https://developers.byallaccounts.morningstar.com/docs/open_banking_sources) |
| U.S. Bank (`US-BANK`) | OAuth | Data Toolbox (FDX v6) documents brokerage, IRA, holdings and transactions, but access is limited to qualified partners with an agreement. | [U.S. Bank Data Toolbox](https://developer.usbank.com/products/data-toolbox/v2), [SnapTrade](https://snaptrade.com/brokerage-integrations/us-bank-api) |
| Webull Canada (`WEBULL-CANADA`) | OAuth | Webull Connect API is OAuth 2.0 for approved third-party platforms (application, business review, sandbox sign-off). Individual Trading API Canada eligibility was not confirmed. | [Webull Connect API](https://developer.webull.com/apis/docs/connect-api/about-connect-api), [SnapTrade](https://snaptrade.com/brokerage-integrations/webull-ca-api) |
| Wells Fargo (`WELLS-FARGO`) | OAuth | Production needs approval and a signed agreement, plus a business banking relationship. Brokerage APIs exist for approved partners. | [Wells Fargo brokerage API](https://developer.wellsfargo.com/products/overview/brokerage), [How-to and approval](https://developer.wellsfargo.com/guides/user-guides/how-to/how-to), [SnapTrade](https://snaptrade.com/brokerage-integrations/wellsfargo-api) |

## No API (15 integrations)

For these rows, the evidence is the absence of official developer documentation plus SnapTrade using login credentials (`CREDENTIALS`). The source links show the broker's site or help page, and the SnapTrade page that shows credential-based access.

| Broker (SnapTrade slug) | SnapTrade auth | Why no API | Source |
| --- | --- | --- | --- |
| AJ Bell (`AJ-BELL`) | Credentials | No current public API. A 2018 developer hub had approval-gated API/sandbox access, but the hub did not load in this pass and no current docs were found. Low confidence. | [AJ Bell 2018 developer hub](https://www.ajbell.co.uk/group/news/aj-bell-launches-developer-hub-link-open-banking), [SnapTrade](https://snaptrade.com/brokerage-integrations/aj-bell-api) |
| BMO InvestorLine (`BMO-INVESTORLINE`) | Credentials | BMO's developer portal is for commercial/online banking, not InvestorLine self-directed brokerage. No InvestorLine API docs found. | [BMO developer](https://developer.bmo.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/bmo-api) |
| Bux (`BUX`) | Credentials | No developer portal or public API found. Community clients use undocumented mobile endpoints. | [BUX](https://getbux.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/bux-api) |
| CIBC Investor's Edge (`CIBC-INVESTORS-EDGE`) | Credentials | No CIBC developer portal or API docs for Investor's Edge found. | [CIBC Investor's Edge](https://www.investorsedge.cibc.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/cibc-api) |
| CommSec (`COMMSEC`) | Credentials | CommBank's developer portal is banking/CDR (ACCC accreditation and customer consent). No CommSec brokerage API found. | [CommBank developer](https://developer.commbank.com.au/), [CommSec](https://www.commsec.com.au/), [SnapTrade](https://snaptrade.com/brokerage-integrations/commsec-api) |
| DEGIRO (`DEGIRO`) | Credentials | DEGIRO's own help page says it does not offer an API and its account cannot be connected to another application. | [DEGIRO API help page](https://www.degiro.com/uk/helpdesk/trading-platform/does-degiro-offer-api), [SnapTrade](https://snaptrade.com/brokerage-integrations/degiro-api) |
| Hargreaves Lansdown (`HARGREAVES-LANSDOWN`) | Credentials | HL only offers an Open Banking API for the Active Savings cash hub, not for ISA/SIPP/Fund & Share holdings. | [HL savings service information](https://www.hl.co.uk/savings/savings-account/service-information), [HL Open Banking summary](https://www.hl.co.uk/__data/assets/pdf_file/0009/14616729/Open-Banking-API-Summary.pdf), [SnapTrade](https://snaptrade.com/brokerage-integrations/hargreaves-lansdown-api) |
| National Bank Direct Brokerage (`NATIONAL-BANK-DIRECT-BROKERAGE`) | Credentials | No official API docs found. SnapTrade uses login credentials and an SMS/email one-time code. | [National Bank Direct Brokerage](https://nbdb.ca/), [SnapTrade](https://snaptrade.com/brokerage-integrations/national-bank-direct-brokerage-api) |
| Qtrade Direct Investing (`QTRADE-DIRECT-INVESTING`) | Credentials | No official API docs found. SnapTrade uses login credentials, and each fresh login needs an SMS code. | [Qtrade](https://www.qtrade.ca/), [SnapTrade](https://snaptrade.com/brokerage-integrations/qtrade-api) |
| Stake Australia (`STAKEAUS`) | Credentials | No public developer portal or API found. Community clients are unofficial. | [Stake Australia](https://hellostake.com/au), [SnapTrade](https://snaptrade.com/brokerage-integrations/stake-aus-api) |
| TD Direct Investing (`TD-DIRECT-INVESTING`) | Credentials | No public TD Direct Investing API docs found. TD has bank data-access agreements with Plaid/Yodlee/Finicity, but SnapTrade uses login credentials for TD Direct Investing. Low confidence on whether those agreements cover brokerage data. | [TD Direct Investing](https://www.td.com/ca/en/investing/direct-investing), [TD/Plaid announcement](https://td.mediaroom.com/2023-12-14-TD-Bank-Group-and-Plaid-enter-into-North-American-data-access-agreement), [SnapTrade](https://snaptrade.com/brokerage-integrations/tddirectinvesting-api) |
| Vanguard UK (`VANGUARD-UK`) | Credentials | No developer portal or public API found; the UK site offers transaction-history downloads. SnapTrade lists it as Beta credential access. | [Vanguard UK](https://www.vanguardinvestor.co.uk/), [SnapTrade](https://snaptrade.com/brokerage-integrations/vanguard-uk-api) |
| Vanguard US (`VANGUARD`) | Credentials | No public retail developer API found. Advisor/institutional portals and aggregators exist, but SnapTrade uses credential access for retail accounts. | [Vanguard](https://investor.vanguard.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/vanguard-api) |
| Wealthsimple Trade (`WEALTHSIMPLETRADE`) | Credentials | No official API found. Community libraries are reverse-engineered, and Wealthsimple's terms prohibit scraping/mirroring. | [Wealthsimple terms](https://www.wealthsimple.com/en-ca/legal/terms), [SnapTrade](https://snaptrade.com/brokerage-integrations/wealthsimple-api) |
| XTB (`XTB`) | Credentials | XTB's help center says the xAPI/automation interface was discontinued on 14 March 2025. Only file export remains. | [XTB help article](https://intercom-help.eu/xtb/en/articles/3868-does-xtb-offer-investment-automation-tools), [XTB](https://www.xtb.com/), [SnapTrade](https://snaptrade.com/brokerage-integrations/xtb-api) |

## Where I am unsure

- **AJ Bell**: the 2018 developer hub may still exist for approved partners. I counted it as no API because current docs were not available.
- **TD Direct Investing**: TD's data-access agreements may cover some brokerage data through aggregators. SnapTrade's TD Direct Investing integration uses login credentials, so I counted it as no API. If a partner route covers TD Direct Investing, it moves to partner only.
- **Transamerica and Edward Jones**: the partner route comes from aggregator documentation, not a broker developer page. Both could be no API.
- **Bank of America Benefits Online and Private Bank**: SnapTrade lists both as Beta OAuth integrations, but I found no public developer docs. I assumed the same partner route as Bank of America.
- **Webull Canada**: Webull's individual Trading API appears US-focused. I could not confirm whether Canadian residents can get individual keys; the Connect API is clearly partner-only.
- **Robinhood general brokerage**: the official MCP/agent route can read all accounts, but it is not a self-serve OAuth API for a third-party tracker. The Robinhood Crypto API is separate and buildable now, but it does not cover equities.
- **Public, tastytrade, Schwab, E\*TRADE**: self-serve keys exist, but only for the account holder's own use (or a single personal app). For a multi-user product like Qualo, I counted them as partner only. For a single-user personal tool, they would be buildable now.
- **Interactive Brokers**: the Flex token is user-created and read-only, but report-based. IBKR publishes no explicit policy blessing third-party consumption of Flex tokens.
- **TradeStation and Webull (US)**: key issuance needs an email request or account review. That is user-facing, but not instant, and multi-user use may need approval.
- **IBKR, Webull, SnapTrade auth columns**: some OAuth labels may describe an aggregator-hosted consent flow rather than a broker-owned OAuth app.

## What this means for openbroker

- **Already covered:** 17 integrations (Alpaca live, Alpaca Paper, eToro, Trading 212, Trading 212 Practice, Interactive Brokers Flex, Questrade, Coinbase, moomoo, Binance, Kraken, TradeStation, TradeStation Sim, Tradier, Upstox, Webull and Zerodha) from 14 shipped connectors.
- **Buildable next:** 0 integrations. The 12 rows in the buildable group are now covered by 11 new connectors plus the TradeStation Sim mode.
- **Partner only:** 22 integrations. These need a commercial agreement or approved aggregator route. Examples: Robinhood, Schwab, Fidelity, E*TRADE, Public, tastytrade, and most large US banks.
- **No API:** 15 integrations. Direct support would need screen-scraping or file import. Examples: DEGIRO, Wealthsimple, Vanguard, Hargreaves Lansdown, TD Direct Investing and XTB.

Some SnapTrade rows are bank accounts rather than investment accounts (for example Capital One and parts of Bank of America). openbroker's normalized model is built for investment accounts. Those rows may not fit the model even with a partner agreement.

Remaining gaps are the partner-only and no-API rows. TradeStation and Webull connectors return `[]` from `getTransactions` because those APIs do not expose a read transaction-history endpoint in this mapping. Kraken private reads and the Questrade token refresh use POST as required by those APIs; all other data calls use GET and no connector calls a write endpoint.
