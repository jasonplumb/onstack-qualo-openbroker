# Brokers not buildable as openbroker connectors

Companion to [`docs/global-brokers.md`](global-brokers.md) (full detail, sources, and per-broker notes). This file lists only the brokers that openbroker **did not** ship as connectors, grouped by why.

## Group 2 — Needs app approval or partner agreement

Official API exists, but no self-serve retail credential that a third-party host app can use without approval, a partner/vendor contract, licensed-entity status, or a B2B relationship.

| Broker | Country / region | Reason not buildable self-serve |
| --- | --- | --- |
| Fidelity | US | Aggregator/partner only; no public retail API |
| Robinhood (general brokerage) | US, UK, Europe | MCP/agentic OAuth to a dedicated agentic account; no general REST API |
| Monex | Japan | Consumer MCP connectors only; no third-party developer registration |
| GBM | Mexico | Email approval by GBM; no self-serve portal |
| Trade Republic | Germany | Licensed TPP/AISP only (eIDAS QSeal + SCA) |
| Swissquote | Switzerland | Professional/institutional clients only |
| XP Investimentos | Brazil | Partner relationship required |
| BTG Pactual | Brazil | Live business (PJ) account; retail via partner onboarding |
| Genial | Brazil | B2B/commercial licensing only |
| B3 (exchange) | Brazil | B2B clients only |
| Fintual | Chile, Mexico | Access gated by T&Cs / Stage 0 pilot |
| Kuspit | Mexico | B2B/commercial only |
| Chaka | Nigeria | B2B SDK/API; contact sales |
| Bamboo | Nigeria | Partner onboarding; credentials from Bamboo |
| CMC Markets | UK, Australia | Institutional/partner only |
| Pepperstone | Australia, UK | Approved clients / cTrader route only |
| DriveWealth | US (B2B clearing) | Partner credentials + signed clearing agreement |
| iFAST | Singapore | Partner/commercial only |
| Hana Securities | South Korea | Pre-application; formal service targeted Jan 2027 |
| VPBankS | Vietnam | Contact for API permission + IP whitelist |
| Finhay Securities | Vietnam | Preview spec; pricing/eligibility UNCONFIRMED |
| OpenMarkets | Australia | Onboarding/contact required |
| Daiwa Securities | Japan | B2B electronic payment agent only |
| Ajaib Coin Exchange | Indonesia | Manual email approval; ECDSA keypair |
| Choice Equity Broking | India | Vendor onboarding for OAuth |
| Tradebulls | India | Self-serve/cost UNCONFIRMED |
| Mastertrust | India | Signup/cost UNCONFIRMED |
| Swastika Investmart | India | Onboarding via contact (partner-ish) |

## Group 3 — Not viable

No official read API found, or the official API is retired/closed. These can still be reached through aggregators (SnapTrade, Plaid, etc.) using the user's login credentials, which is outside openbroker's connector pattern (broker-issued keys/tokens or OAuth).

Representative examples (full list in `global-brokers.md` §3):

- **US:** Vanguard, Merrill Edge, TD Ameritrade (retired), SoFi Invest, Ally Invest, M1 Finance, Wealthfront, Betterment, Firstrade, Stash, Acorns, Cash App.
- **Canada:** Wealthsimple, TD Direct Investing, BMO InvestorLine, CIBC Investor's Edge, National Bank Direct Brokerage, Qtrade, Scotiabank iTrade, Desjardins, RBC Direct Investing.
- **UK/Europe:** Hargreaves Lansdown, AJ Bell, Freetrade, BUX, DEGIRO, XTB (retail xAPI retired), Nordnet (onboarding closed), Avanza, Bolero, Revolut (stocks/ETFs), Plus500, bank investment accounts (ING, ABN AMRO, Rabobank, KBC, Belfius, DNB).
- **Japan:** Rakuten Securities (Excel add-in), SBI Securities (suspended), Nomura, Matsui Securities, LINE Securities, SBI Neotrade (Excel add-in), Okasan Online Securities (retiring).
- **Korea:** Mirae Asset Securities, Samsung Securities, Kakao Pay Securities, Shinhan, Hanwha, eBest, Daishin, Kyobo, iM Securities.
- **Australia/NZ:** CommSec, Stake, nabtrade, Westpac, ANZ, Pearler, Superhero, Selfwealth, Sharesies, plus many smaller brokers.
- **Other markets:** Most Brazilian retail brokers (Rico, NuInvest, Avenue, Modalmais, Inter, Terra Investimentos), Mexican brokers (Actinver, GBX), Chilean/Colombian/Peruvian brokers, African brokers (EasyEquities, Trove), Gulf brokers, Turkish brokers, Polish brokers, and many others listed in `global-brokers.md`.

Reasons include: no public developer portal or API; retired/closed APIs (TD Ameritrade, XTB retail xAPI); Windows-only COM/Excel add-ins instead of web APIs; bank open-banking APIs covering payment accounts but not brokerage holdings; broker explicitly states no API is offered (Wealthsimple, DEGIRO); aggregator-only access.


## Additional verified blockers (2026-12-19 global expansion audit)

Verified against official documentation during the 2026-12-19 global expansion pass. None of these brokers met the safe self-serve criteria (official, documented, self-serve read-only API with user keys or OAuth), so no connector was added.

| Broker | Country / region | Reason not buildable self-serve |
| --- | --- | --- |
| Derayah Financial | Saudi Arabia | Open API (web.derayah.com/en/open-api) is a business/partner integration program (fintechs/institutions); sandbox credentials and production keys issued after an integration request, no self-serve retail registration |
| Philstocks Financial | Philippines | Token-based API (dev-api.philstocks.ph/Help) documents token auth but no public token-issuance procedure for retail clients; portfolio/balance endpoints not publicly documented |
| Monex | Japan | Official account-data API exists but is routed through approved FinTech providers (OAuth with provider contract); no self-serve retail developer portal or personal API keys |
| Pluang | Indonesia | MCP-only access (no REST broker API for retail accounts) |
| Ndovu | Kenya | Partner-gated API; no self-serve retail keys |
| Thndr | Egypt | MCP-only consumer connector; no general REST API |
| EasyEquities | South Africa | No public retail API; partner APIs only (Capitec/Discovery/Telkom) |
| MyStocks | Nigeria | Institutional/B2B only |
| Mono | Nigeria | Unconfirmed; no verified self-serve retail portfolio API |
| Drahmi | Morocco | Not broker-verified; no confirmed broker-issued read API |
| NASD (PLC) | Nigeria | Exchange level; no retail portfolio endpoint |
| Axi (Malaysia) | Malaysia | No self-serve retail broker API; Bursa CDS API is for participating organisations only |
| Bursa Malaysia retail brokers | Malaysia | No retail broker API found beyond moomoo/Webull/Gotrade (already shipped) |
| Indonesian retail brokers | Indonesia | No self-serve broker account API found |
| Fintual | Chile, Mexico | Access discretionary under T&Cs (Stage 0 pilot) |
| GBM / Actinver / GBX | Mexico | Email approval or B2B/commercial only |
| Pakistani retail brokers (Bhayani, pyPSX, StockIntel) | Pakistan | Vendor onboarding, aggregator, or closed onboarding; no self-serve retail API |
| Bangladeshi / Sri Lankan brokers | Bangladesh, Sri Lanka | No self-serve retail API found |

Result: no new connectors were added in this pass. Connector total remains **153**.
