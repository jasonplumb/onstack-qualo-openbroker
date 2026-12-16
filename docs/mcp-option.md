# MCP as an option for openbroker and Qualo

Checked against official documentation on **2026-12-16**. APIs, permissions, terms and client support change quickly. Confirm with the broker before you depend on a server or make a promise to users. **UNCONFIRMED** means this pass did not confirm the fact from an official source; it does not mean "no".

This report is research only. It does not add an MCP client or connector to openbroker.

## Short answer

- **MCP is a partial option, not a replacement for openbroker connectors or a direct API.** It gives a standard way for an MCP client to discover and call tools on a broker-hosted server. It does not give a standard account, position or transaction schema, and it does not give a commercial right to connect a multi-user product.
- **For a third-party portfolio tracker such as Qualo, relatively few MCP servers are open without a client allowlist or personal-use limit.** The clearest cases that accept any MCP-compatible client are Lightyear, Interactive Brokers, Alpaca, moomoo, Scalable Capital and Saxo Bank; even there, commercial terms and partner routes are mostly **UNCONFIRMED** or restricted. Coinbase, Robinhood, eToro, Public, Questrade, tastytrade, Webull and TradeStation gate access through approved clients, named assistants, individual-use programmes or partner routes.
- **MCP adds little broker coverage that openbroker does not already have through user-issued keys.** openbroker ships 14 read-only connectors covering 17 of SnapTrade's 54 integrations. Most of those brokers already have direct APIs or user keys. MCP-only names found in this pass are mostly US-focused or personal-use servers (for example Robinhood, Public, tastytrade and Schwab), or UK/EU brokers with personal-use terms (Lightyear and Scalable Capital). MCP does not open the no-API UK names: Plum, Moneybox, InvestEngine, Freetrade, Bux and XTB.
- **Lightyear is the exception worth watching for the UK.** It has a live official MCP server at `https://mcp.lightyear.com`, usable with any MCP-compatible client that supports its sign-in. It can be read-only and it can authorise a user's own account. But Lightyear's UK customer terms restrict Market Data to the user's own personal, non-professional use and prohibit commercial use or providing services to others with it. No partner or commercial MCP programme was found. **Technical connection: yes. Safe general route for Qualo without an agreement: UNCONFIRMED, and the terms point against it.**

## 1. What MCP offers, what each side implements, and where it does not fit

### What MCP is

MCP is a client-server protocol. A server publishes tools, resources and prompts. A client connects, discovers capabilities such as `tools/list`, and calls a tool such as `listAccounts` or `getBalances`. The current specification is `2026-07-28`. It is an interface standard, not a data standard: each broker defines its own tool names, inputs and output shapes.

Sources: [MCP specification](https://modelcontextprotocol.io/specification/2026-07-28), [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [Lightyear tools example](https://lightyear.com/docs/mcp/tools), [Lightyear technical reference](https://lightyear.com/docs/mcp/reference).

### What each side must implement

| Side | Minimum work | Real-world examples |
| --- | --- | --- |
| Broker / MCP server | Hosted Streamable HTTP or local stdio server; tool definitions and read tools; OAuth 2.1 resource-server checks or API-key checks; scopes and permissions; token audience validation; rate limits and revocation; audit and user consent UI | [Lightyear reference](https://lightyear.com/docs/mcp/reference), [Coinbase MCP](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/coinbase-mcp), [Kraken local MCP](https://docs.kraken.com/home/mcp) |
| MCP client (Qualo, openbroker, an AI assistant) | Transport client; OAuth 2.1 with PKCE and discovery; client registration (CIMD, dynamic registration or pre-registration); token storage and refresh; tool discovery; tool-call mapping; pagination, rate-limit and error handling; read-only tool allowlist; user reconnect UI | [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [client registration](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration), [Lightyear reference](https://lightyear.com/docs/mcp/reference) |
| openbroker host | Per-user OAuth consent and callback; token storage; normalised mapping; `fieldNotes` for delays or missing fields; reconnect when access expires; no background sync before the user reconnects | [openbroker connector guide](adding-a-broker.md), [openbroker read/write notes](read-write.md) |

The MCP authorization spec treats the MCP server as an OAuth 2.1 resource server and the client as an OAuth 2.1 client acting for the user. The server must validate that an access token was issued for it and reject tokens for another audience. Clients discover protected-resource metadata (RFC 9728) and send the RFC 8707 `resource` parameter. Invalid or expired tokens get HTTP 401. Registration can be pre-registration, Client ID Metadata Documents (CIMD), or Dynamic Client Registration (DCR), in that priority order.

Sources: [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [security considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations), [client registration](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration).

### Auth models seen in broker MCPs

| Model | How it works | Examples |
| --- | --- | --- |
| OAuth 2.1 + PKCE + CIMD | User signs in at the broker, picks accounts and scopes, app receives per-user tokens | [Lightyear](https://lightyear.com/docs/mcp/reference) |
| OAuth 2.1 + DCR, with client allowlist | App can register dynamically, but the broker still approves clients before use | [Coinbase](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/coinbase-mcp) |
| OAuth 2.1, pre-registered/CIMD clients | Broker supports a named list of clients and some pre-registered clients | [Questrade technical reference](https://www.questrade.com/learning/using-questrade/questrade-mcp-technical-reference), [IBKR AI integrations](https://www.interactivebrokers.com/en/trading/ai-integrations.php) |
| API key and secret or HMAC, local server | User supplies broker API key to a local stdio MCP server | [Kraken MCP](https://docs.kraken.com/home/mcp), [Alpaca local MCP](https://docs.alpaca.markets/docs/alpaca-mcp-server), [eToro builder MCP](https://builders.etoro.com/tools/mcp) |
| No auth or public data only | Market data tools only, or public catalogue tools | [Kraken default market/paper services](https://docs.kraken.com/home/mcp), [MyInvestor public MCP](https://mcp.myinvestor.es/en) |

Lightyear's protected-resource metadata advertises `account:read`, `investment_plan:read/write`, `order_proposal:write`, `price_alert:read/write` and `watchlist:read/write`, with a bearer token in the HTTP header. Coinbase says DCR is supported but **not** unrestricted self-service access; successful registration does not grant every account, scope or tool.

Sources: [Lightyear metadata](https://mcp.lightyear.com/.well-known/oauth-protected-resource), [Lightyear reference](https://lightyear.com/docs/mcp/reference), [Coinbase MCP](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/coinbase-mcp).

### Where MCP does not fit

1. **No shared data model.** MCP standardises discovery and calls, not fields. One broker calls a tool `getBalances`; another calls it `get_account_balance`, `get-account-positions` or exposes only a generic route tool. openbroker must still map each server to `Account`, `Balance`, `Position`, `Transaction` and `Order`.
2. **One server per broker, usually one user per consent.** It is not an aggregation layer. A single OAuth client ID does not give access to all users; each user still connects and consents. [Lightyear security](https://lightyear.com/docs/mcp/security), [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
3. **MCP is not a commercial licence.** A server can be technically callable and still be restricted by terms, client allowlists or partner rules. [Lightyear terms](https://lightyear.com/en-gb/terms), [Robinhood customer agreement §29](https://cdn.robinhood.com/assets/robinhood/legal/Robinhood-Customer-Agreement.pdf), [Coinbase MCP](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/coinbase-mcp).
4. **Data completeness varies.** Lightyear has no separate positions tool; `getBalances` shows holdings with prices delayed by at least 15 minutes, and there is no named cost-basis field. [Lightyear tools](https://lightyear.com/docs/mcp/tools). Robinhood's MCP reads all Robinhood accounts but can trade only in a dedicated MCP account. [Robinhood external agents](https://robinhood.com/us/en/support/articles/agentic-trading-overview).
5. **Background sync is weak.** Per-user OAuth consent and expiry do not fit an unattended server sync. Lightyear access ends 90 days after connect or 30 days without use. [Lightyear security](https://lightyear.com/docs/mcp/security).
6. **Local stdio servers do not fit a hosted multi-user app.** Kraken and tastytrade run locally, not as hosted multi-user endpoints. [Kraken MCP](https://docs.kraken.com/home/mcp), [tastytrade MCP](https://developer.tastytrade.com/docs/sdks-and-tools/mcp-server/).
7. **Tools, permissions and availability change.** Many servers launched or changed in 2026, and some are beta, alpha or personal-use only. See section 5.

## 2. Lightyear

### Verdict

**Lightyear has an official, hosted MCP server today.** It can read the user's own accounts and holdings, can be restricted to read-only, and is not technically limited to a named AI assistant: Lightyear documents Claude, ChatGPT, Gemini, Claude Code, Codex, Antigravity and Grok Bot, and says "other apps may work too" and "any MCP client" that supports its sign-in. However, **no partner or commercial MCP programme was found**, and the UK customer terms limit Market Data to the user's own personal, non-professional use. A multi-user commercial tracker such as Qualo should not assume it may connect without Lightyear's agreement. **UNCONFIRMED** whether Lightyear would approve Qualo as a Connected App or commercial data recipient.

### What it exposes

| Area | Tools | Notes |
| --- | --- | --- |
| Portfolio information | `listAccounts`, `getBalances`, `getBalanceHistory`, `listActivity`, `listRecurringOrders`, `searchInstruments` | Read-only. `getBalances` uses prices delayed by at least 15 minutes. `getBalanceHistory` is end-of-day up to yesterday. `listActivity` covers orders, deposits, dividends, fees and other activity. No separate `getPositions` tool. |
| Orders | `draftOrders`, `getOrderDraft` | `draftOrders` prepares up to 25 orders/repeat orders on one account for user approval in Lightyear. Drafts expire after 15 minutes and only one draft can be pending across apps and accounts. Apps cannot submit, amend or cancel orders. |
| Plans | `listInvestmentPlans`, `createInvestmentPlanDraft`, `updateInvestmentPlan` | Some actions happen immediately; updates to an active plan need approval. A new plan stays a draft until the user starts it in Lightyear. |
| Watchlists and price alerts | `listWatchlists`, `getWatchlist`, `createWatchlist`, `updateWatchlist`, `updateWatchlistItems`, `deleteWatchlist`, `listPriceAlerts`, `createPriceAlert`, `cancelPriceAlert` | Changes happen without order approval; apps are asked to check with the user first. |
| Feedback | `submitFeedback` | Changes nothing on the account. |

Sources: [Lightyear tools](https://lightyear.com/docs/mcp/tools), [approvals and security](https://lightyear.com/docs/mcp/security), [Lightyear FAQ](https://lightyear.com/docs/mcp/faq).

### Can a user authorise their own account?

Yes. The user signs in on Lightyear, chooses which accounts to share and can grant fewer scopes than the client asks for. The app never sees the Lightyear password. Lightyear emails the user when an app connects and shows the app in Connected apps.

Auth: OAuth 2.1 with PKCE. Client registration uses Client ID Metadata Documents (CIMD); dynamic client registration is not used. Endpoint: `https://mcp.lightyear.com`; Streamable HTTP; Tools capability. Protected-resource metadata: `https://mcp.lightyear.com/.well-known/oauth-protected-resource`. Authorisation server metadata is at `https://api.lightyear.com/.well-known/oauth-authorization-server`.

Sources: [technical reference](https://lightyear.com/docs/mcp/reference), [approvals and security](https://lightyear.com/docs/mcp/security), [protected-resource metadata](https://mcp.lightyear.com/.well-known/oauth-protected-resource).

### Can it be read-only?

Yes. Set **Draft orders** to Off, and **Plans**, **Watchlists** and **Price alerts** to Read or Off. Portfolio information cannot be turned off if the app connects. Read tools change nothing. Draft orders still need user approval in Lightyear. Apps cannot deposit or withdraw money, trade crypto, cancel orders, repeat orders or plans, change settings, or see accounts the user did not share.

Sources: [approvals and security](https://lightyear.com/docs/mcp/security), [tools](https://lightyear.com/docs/mcp/tools).

### Region and app requirements

Agentic Investing launched on 7 December 2026 and works on all Lightyear personal and business accounts. Lightyear says personal accounts are available in 26 countries: Austria, Belgium, Bulgaria, Croatia, Cyprus, Denmark, Estonia, Finland, France, Germany, Greece, Hungary, Ireland, Italy, Latvia, Lithuania, Luxembourg, Malta, the Netherlands, Norway, Portugal, Slovakia, Slovenia, Spain, Sweden and the United Kingdom. It cannot offer services to US residents/citizens or people outside that area. A separate MCP-specific country list was not found (**UNCONFIRMED**); the account-availability list is the evidence used here.

Sources: [Agentic Investing help (EU)](https://lightyear.com/en-eu/help/trading-and-investments/agentic-investing), [where Lightyear offers services](https://lightyear.com/en-eu/help/getting-verified/what-services-do-you-offer-and-who-is-eligible), [launch post](https://lightyear.com/en-eu/blog/agentic-investing-is-live).

Supported clients documented: Claude, ChatGPT, Gemini, Claude Code, Codex, Antigravity, Grok Bot. Lightyear also has an "Another app" section with the server URL and a note that if an app cannot connect, it may not support Lightyear's sign-in yet. Apps Lightyear has verified show as a **Recognised agent**; other apps get a trust prompt. That is a verification label, not a partner programme.

Sources: [connect your app](https://lightyear.com/docs/mcp/connect), [FAQ](https://lightyear.com/docs/mcp/faq), [approvals and security](https://lightyear.com/docs/mcp/security).

### Can a third-party app such as Qualo connect?

**Technically, a third-party MCP client can attempt a per-user OAuth connection if it supports Lightyear's sign-in, CIMD and redirect flow.** There is no client allowlist in Lightyear's public docs, and "Another app" is documented. **Commercially, this is not confirmed and the terms point against a general third-party tracker using Market Data commercially.**

Lightyear UK customer terms (from 4 December 2026):

- Automated access is allowed only through a Connected App (clause 4.1.7).
- You must not use the account to trade on behalf of third parties unless Lightyear expressly permits it (clause 4.1.8).
- Market Data is strictly for the user's own personal, non-professional purposes. The user must not use it commercially, publish or share it with third parties, or use it on behalf of or to provide services to others. Market Data may be given to a Connected App solely so it can provide information to the user for their own personal use (clause 4.1.10).
- Business terms are separate.

No Lightyear developer API or commercial MCP partner programme was found in this pass. Treat a Qualo integration as requiring a direct agreement with Lightyear. **UNCONFIRMED.**

Sources: [Lightyear UK terms](https://lightyear.com/en-gb/terms), [Lightyear business terms](https://lightyear.com/en-gb/terms-business), [tools](https://lightyear.com/docs/mcp/tools).

### Access lifetime and limits

Access ends 90 days after connect or after 30 days without use. Resetting a password, changing a passcode or closing the account disconnects every app at once. Some apps ask the user to reconnect sooner. Requests are rate-limited; a 429 includes `Retry-After`; tools have hourly limits, but numeric limits are not published. Access/refresh token TTLs are not published.

Sources: [approvals and security](https://lightyear.com/docs/mcp/security), [technical reference](https://lightyear.com/docs/mcp/reference).

Connecting an AI app is free; normal Lightyear fees apply to orders.

Source: [Lightyear FAQ](https://lightyear.com/docs/mcp/faq).

## 3. Other brokers and investing apps

Verdicts use four marks:

- **Third-party app***: a third-party MCP client can start a per-user connection from public docs without a client allowlist or partner gate. The asterisk means commercial/partner terms are still **UNCONFIRMED** or restricted.
- **Personal use only**: an official MCP exists, but it is aimed at personal assistants, limited to named/pre-registered clients, requires a personal-use account or individual-use programme, or has no commercial multi-user route documented.
- **API only**: no official MCP server was found; an official API or user key exists.
- **Nothing**: no official public API or MCP server was found.

### Brokers and apps with an official MCP server

| Broker / app | Official MCP and what it exposes | Limits and reach | Verdict | Sources |
| --- | --- | --- | --- | --- |
| **Lightyear** | Hosted Streamable HTTP at `https://mcp.lightyear.com`; OAuth 2.1 PKCE + CIMD; read portfolio/activity, plans, watchlists, alerts; draft orders need approval | UK/EU, 26 countries; read-only possible; 90-day / 30-day-inactive access; personal-use Market Data terms; no partner programme found | **Third-party app*** (technical); personal-use terms | [reference](https://lightyear.com/docs/mcp/reference), [tools](https://lightyear.com/docs/mcp/tools), [terms](https://lightyear.com/en-gb/terms) |
| **Robinhood** | Hosted Trading MCP at `https://agent.robinhood.com/mcp/trading`; OAuth; reads all Robinhood accounts, positions, balances and transactions; trades only in a dedicated MCP account | US; named AI platforms, other platforms told to contact support; third-party connections/API products need Robinhood's written consent | **Personal use only** | [external agents](https://robinhood.com/us/en/support/articles/agentic-trading-overview), [third-party connections](https://robinhood.com/us/en/support/articles/third-party-connections), [customer agreement §29](https://cdn.robinhood.com/assets/robinhood/legal/Robinhood-Customer-Agreement.pdf) |
| **Interactive Brokers** | Hosted MCP at `https://api.ibkr.com/v1/api/mcp-public` (and `/mcp` in connector directories); OAuth; portfolio, positions, balances, P&L, orders, transactions; standard mode only prepares instructions for review | Any MCP-capable AI app; one account per connection; only one AI platform per account at a time; not available in India or Japan; instructions expire after 7 days; autonomous trading is separate and opt-in | **Third-party app*** (technical); one-connection limit | [IBKR AI integrations](https://www.interactivebrokers.com/en/trading/ai-integrations.php), [FAQ](https://www.interactivebrokers.com/support/faq/content/connecting-ibkr-account-ai-platform-1437187133), [press release](https://www.interactivebrokers.com/en/general/about/mediaRelations/7-28-26.php) |
| **Coinbase** | Hosted remote MCP at `https://agents.coinbase.com/mcp`; OAuth; read portfolios, orders, trades, balances; write scopes for orders/transfers; no withdrawals; local CLI/CDP path | Remote MCP uses a client allowlist (ChatGPT, Claude, Codex, Grok, etc.); DCR/CIMD supported but DCR is not unrestricted self-service; other tools use CLI with CDP API key; global, ChatGPT plugin US-only | **Personal use only** (allowlist) | [Coinbase MCP](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/coinbase-mcp), [Coinbase help](https://help.coinbase.com/en/coinbase/trading-and-funding/connect-ai-agent), [Coinbase overview](https://docs.cdp.coinbase.com/ai-agents/overview) |
| **Kraken** | Official `kraken-mcp` local stdio server, installed with `kraken-cli`; API key/secret or browser auth; market, account, paper, and optional trade/futures/funding services | Local only; 152 tools; default set places no live orders; docs say not to expose, tunnel or share the server; availability and tool set can change | **Personal use only** (local) | [Kraken MCP docs](https://docs.kraken.com/home/mcp), [kraken-cli](https://github.com/krakenfx/kraken-cli) |
| **Alpaca** | Hosted MCP at `https://api.alpaca.markets/mcp` (live) and `https://paper-api.alpaca.markets/mcp` (paper); local `alpaca-mcp-server` with API keys; OAuth "Sign in with Alpaca" on hosted; accounts, orders, positions, watchlists, market data | Supports listed MCP clients and local/remote connections; Broker API MCP is beta for select broker partners; commercial third-party MCP terms not found | **Third-party app*** (technical) | [Alpaca agentic tools](https://docs.alpaca.markets/us/docs/agentic), [Trading API MCP](https://docs.alpaca.markets/us/docs/trading-api-mcp), [local server](https://docs.alpaca.markets/docs/alpaca-mcp-server) |
| **eToro** | Consumer MCP connectors launched 8 Oct 2026 for Claude, ChatGPT, Grok and Grok Bot; sign in with eToro; read-only or read-and-act with approval; separate builder MCP at `https://mcp.public-api.etoro.com` (API keys or OAuth) | Consumer connectors are documented for named assistants, not any client; availability varies by assistant and jurisdiction; actions need review; builder MCP is aimed at API documentation/keys | **Personal use only** (consumer MCP); **API only** for builder keys | [eToro launch](https://www.etoro.com/news-and-analysis/press-releases/your-ai-already-runs-day-now-it-knows-your-portfolio), [eToro MCP](https://mcp.etoro.app/), [builder MCP](https://builders.etoro.com/tools/mcp) |
| **moomoo** | Hosted MCP at `https://mcp.moomoo.com/mcp`; OAuth 2.1; scopes `quote:read`, `quote:write`, `trade:read`, `trade:write`; quotes, account balance, positions, orders, trading | Docs say any MCP client supporting HTTP transport can connect; clients include Claude Desktop, Claude Code, Cursor; access tokens typically 2 hours, refresh after 14 days inactivity; no partner/commercial route found | **Third-party app*** (technical) | [moomoo MCP overview](https://open.moomoo.com/mcp-docs/overview), [authentication](https://open.moomoo.com/mcp-docs/authentication), [quick start](https://open.moomoo.com/mcp-docs/quick-start) |
| **Questrade** | Hosted MCP at `https://mcp.questrade.com/v1/brokerage/mcp`; Streamable HTTP, stateless; CIMD or pre-registered clients; account/positions/market data; drafts orders with user push approval | Supported agents list (Claude, ChatGPT, Cursor, VS Code, Codex CLI); user signs in on Questrade; agent cannot place, change or cancel orders; Canada | **Personal use only** (named agents) | [Questrade MCP setup](https://www.questrade.com/learning/using-questrade/connect-your-questrade-account-to-ai), [technical reference](https://www.questrade.com/learning/using-questrade/questrade-mcp-technical-reference) |
| **Scalable Capital** | Hosted MCP at `https://mcp.scalable.capital/mcp`; browser sign-in with 2FA; access levels No access / Read-only / Limited changes / Full access; portfolios, market data, watchlists, alerts, plans, orders | Compatible AI application; orders need preview and a separate 2FA confirmation in the Scalable app; no money movement; access is time-limited and needs reconnect; full access can place supported orders | **Third-party app*** (technical) | [Scalable agentic investing](https://scalable.capital/en/agentic-investing), [connect FAQ](https://help.scalable.capital/en/agentic-investing-aac939f8/how-do-i-connect-to-scalable-mcp-75fc6a40), [permissions FAQ](https://help.scalable.capital/en/agentic-investing-aac939f8/what-can-my-ai-assistant-do-with-the-scalable-mcp-28d8129c) |
| **TradeStation** | MCP for existing TradeStation accounts, OAuth-secured; balances, positions, market data, order staging/trading within permissions | Funded clients; request access on the Platforms page; Claude Pro/ChatGPT Plus and custom agents documented; multi-user/fintech keys need review; not a general open third-party app route | **Personal use only** | [TradeStation MCP](https://www.tradestation.com/platforms-and-tools/mcp), [ChatGPT setup](https://www.tradestation.com/insights/2026/07/16/mcp-chatgpt), [institutional MCP](https://institutional.tradestation.com/technology/institutional-ai-trading/) |
| **Public** | Hosted MCP at `https://mcp.public.com/mcp`; OAuth; read/trade/account data; public API also exists | Individual API Program is for the account holder's own personal use; serving other users needs a commercial API licence/partnership; hosted MCP docs target named AI platforms | **Personal use only** (individual programme) | [Public hosted MCP](https://public.com/api/docs/templates/hosted-mcp), [Public MCP page](https://public.com/mcp-trading), [Individual API Program](https://public.com/disclosures/individual-API-program) |
| **tastytrade** | Official open-source, self-hosted MCP server; OAuth-scoped; 84 tools; accounts, balances, positions, quotes, orders; dry-run-first order flow | No hosted endpoint; personal OAuth apps restricted to the holder's own account; apps other customers authorise need verified trusted-third-party review | **Personal use only** (self-hosted) | [tastytrade MCP docs](https://developer.tastytrade.com/docs/sdks-and-tools/mcp-server/), [tastytrade API](https://tastytrade.com/api), [OAuth](https://developer.tastytrade.com/oauth) |
| **Webull** | Hosted cloud MCP at `https://api.webull.com/mcp` and local MCP; OAuth; Non-Trading and Trading capability levels; account balances, positions, watchlists, market data, orders | Individual OpenAPI needs account review; multi-user Connect API and hosted app access are partner-only; no general third-party MCP route found | **Personal use only** | [Webull cloud MCP](https://developer.webull.com/apis/docs/AI-friendly-Resources/mcp), [local MCP](https://developer.webull.com/apis/docs/AI-friendly-Resources/local-mcp), [individual API application](https://developer.webull.com/apis/docs/authentication/IndividualApplicationAPI) |
| **Binance** | Hosted MCP at `https://agent.binance.com/mcp/agentic`; dedicated Agentic sub-account; market data, account, trade, transfers inside the sub-account; no withdrawal scope | Every trade/transfer needs confirmation; only Agentic sub-account plus optional read-only main account; designed as personal agent connection, not a commercial multi-user connector | **Personal use only** | [Binance MCP](https://developers.binance.com/en/docs/agent-native/mcp-server/agentic) |
| **Saxo Bank** | Hosted remote MCP at `https://mcp.saxobank.com/mcp` (read-only) and `/mcp/trade` (trade ticket); Streamable HTTP; OAuth 2.0; positions, performance, transactions, market data, orders, watchlists, alerts | Compatible AI clients; Saxo OpenAPI commercial use is limited to licensed entities; not a general consumer third-party app route | **Third-party app*** (technical); commercial use needs Saxo arrangement | [Saxo MCP docs](https://mcp.saxobank.com/docs), [Saxo OpenAPI](https://developer.saxobank.com/openapi) |
| **Capital.com** | Official local MCP via its AI integration; API key + 2FA; trading disabled by default | Personal/developer setup; trading must be enabled; no multi-user hosted route found | **Personal use only** | [Capital.com AI integration](https://capital.com/en-gb/trading-platforms/ai-integration), [Capital.com OpenAPI](https://open-api.capital.com/) |
| **Bitpanda** | Hosted MCP at `https://mcp.public.bitpanda.com`; API key or OAuth; market and account tools | Personal/developer MCP; no partner or commercial multi-user route found | **Personal use only** | [Bitpanda MCP docs](https://docs.bitpanda.com/mcp-server-371916m0), [Bitpanda Public API MCP guide](https://docs.public.bitpanda.com/mcp-getting-started) |
| **IG (Australia)** | ChatGPT app / read-only AI assistant for Australian clients | Australia-only; not a general MCP/partner route for UK or Qualo | **Personal use only** (AU) | [IG AU AI assistant](https://www.ig.com/au/trading-platforms/ai-assistant) |
| **ThinkMarkets (UK)** | ChelseaAI MCP integration from ThinkMarkets | Personal trading integration; no third-party app route found | **Personal use only** | [ThinkMarkets ChelseaAI](https://www.thinkmarkets.com/uk/ai-trading/chelsea-ai/) |
| **MyInvestor** | Public MCP catalogue at `https://mcp.myinvestor.es/en`; read-only catalogue/market information | Public catalogue tools; no account access confirmed in this pass | **API only** / public MCP, no account connector confirmed | [MyInvestor MCP](https://mcp.myinvestor.es/en) |

Charles Schwab was reported by third-party directories as running an MCP pilot limited to Claude and selected clients, but I did not confirm this from an official Schwab page in this pass (**UNCONFIRMED**), so it is not counted in the table. [Third-party broker-MCP summary](https://portfolio-terminal.com/blog/connect-brokerage-portfolio-to-claude-chatgpt-mcp).

### Named UK/EU apps with no first-party MCP found

| Broker / app | What exists | Verdict | Sources |
| --- | --- | --- | --- |
| **Trading 212** | Official public API (beta) for Invest and Stocks ISA; Basic auth key/secret; separate demo/live; official Agent Skills plugin for coding agents, but skills are not MCP | **API only** (no official MCP found) | [Trading 212 API](https://docs.trading212.com/api/reference), [Agent Skills](https://github.com/trading212-labs/agent-skills), [Community notice](https://community.trading212.com/t/trading-212s-api-can-now-integrate-with-ai/90278) |
| **Plum** | App-only savings/investing; no public API or MCP found | **Nothing** | [Plum help](https://help.withplum.com/en/articles/8286794-plum-availability), [API profile (third party)](https://apis.io/providers/plum) |
| **Moneybox** | No first-party API/MCP found; read-only consented access appears through the Anessa aggregator MCP catalogue | **Nothing** direct; aggregator only | [Moneybox](https://www.moneyboxapp.com/), [Anessa UK catalogue](https://docs.anessa.co/catalog/uk/) |
| **InvestEngine** | No public API or MCP found; users have requested read-only API access | **Nothing** | [InvestEngine community request](https://community.investengine.com/t/read-only-api-access-would-improve-both-customer-experience-and-retention/3310), [InvestEngine](https://investengine.com/) |
| **Freetrade** | No first-party API/MCP found; appears in Anessa's UK aggregator MCP catalogue | **Nothing** direct; aggregator only | [Anessa UK catalogue](https://docs.anessa.co/catalog/uk/), [Freetrade](https://freetrade.io/) |
| **Bux** | No public developer API or first-party MCP found; no-API credential access via SnapTrade and read-only aggregator coverage | **Nothing** direct; aggregator only | [Bux](https://getbux.com/), [SnapTrade Bux page](https://snaptrade.com/brokerage-integrations/bux-api) |
| **Swissquote** | Institutional FIX/REST/OpenWealth APIs; no consumer or third-party MCP found | **API only** (institutional/partner) | [Swissquote APIs](https://www.swissquote.com/en/institutional/solutions/technology/apis) |
| **Trade Republic** | PSD2 third-party-provider API for cash accounts; no public retail MCP found | **API only** (regulated TPP/partner) | [Trade Republic TPP API guide](https://assets.traderepublic.com/assets/files/TPP_API_Guide_v2.pdf) |
| **XTB** | xAPI/automation interface discontinued on 14 March 2025; file export remains | **Nothing** | [XTB help](https://www.xtb.com/int/help-center/our-platforms-5-1/do-you-offer-api-1) |

### Aggregator MCPs are a separate route

These are not first-party broker MCP servers, and they do not change the broker table above.

- **SnapTrade** hosts a read-only portfolio MCP (`https://agent.snaptrade.com/mcp/portfolio`) and a trading MCP (`/mcp/trading`). It is for **SnapTrade Personal** users only, not SnapTrade developer/partner API keys. Qualo already uses SnapTrade as its aggregator, so SnapTrade's own MCP is not a route for Qualo's commercial users.
- **Anessa** (formerly Insurely) hosts a read-only MCP at `https://mcp.anessa.co` with consented UK wealth data. Its UK catalogue lists Freetrade, Moneybox, Trading 212, eToro, IG, Hargreaves Lansdown and others. Commercial terms were not assessed in this pass (**UNCONFIRMED**).
- **Synci** hosts a read-only MCP at `https://api.synci.io/mcp`. **BankSync** has a UK account-data MCP. **TrueLayer for Agents** covers UK banks only, not investments.

Sources: [SnapTrade MCP](https://docs.snaptrade.com/docs/mcp-server), [SnapTrade Personal vs Commercial](https://docs.snaptrade.com/docs/personal-vs-commercial), [Anessa MCP quick start](https://docs.anessa.co/integration/mcp/quick-start), [Anessa UK catalogue](https://docs.anessa.co/catalog/uk/), [Synci MCP](https://synci.io/destinations/mcp), [BankSync MCP](https://banksync.io/product/mcp), [TrueLayer for Agents](https://agents.truelayer.com/).

## 4. Practical comparison for Qualo and inside openbroker

### Which route gives more broker coverage with user-issued credentials?

**openbroker connectors, for a third-party tracker.** openbroker already normalises read-only data from 14 connectors covering 17 of SnapTrade's 54 integrations. Its model assumes a host collects credentials or OAuth tokens per user and calls read-only methods. Most MCP servers found either duplicate brokers openbroker already covers, require a named client or allowlist, serve only personal AI assistants, or have terms that do not permit commercial multi-user use.

Sources: [SnapTrade coverage](snaptrade-coverage.md), [brokers with API](brokers-with-api.md), [Connector interface](../src/core/types.ts).

| Question | openbroker connectors | MCP servers |
| --- | --- | --- |
| Broker coverage | 14 connectors / 17 of 54 SnapTrade integrations; gaps are partner-only or no-API brokers | Adds official servers for Lightyear, Robinhood, Public, tastytrade, Schwab (unconfirmed pilot), Scalable, Saxo and others, but most are personal or regional. It does not add the UK no-API names |
| User credentials | User-created API keys, OAuth tokens or reports, depending on broker; read-only is enforced by keys or code | Per-user OAuth consent or API keys; scopes vary; some servers expose write/trade tools and need a read-only allowlist |
| Multi-user suitability | Designed for host-managed per-user credentials and server-side sync | Mostly designed for a user's own AI assistant; allowlists, named clients, single-connection limits and personal-use terms get in the way |
| Data model | Normalised `Account`, `Balance`, `Position`, `Transaction`, `Order` with `fieldNotes` | Each broker defines tool names and JSON shapes; mapping is per server |
| Stability | Existing connectors and contract tests; REST APIs with documented rate limits | Many 2026 launches, betas and personal-use services; terms and client support can change quickly |
| New coverage for UK | Trading 212, eToro, Interactive Brokers, Alpaca, Kraken, Coinbase, moomoo, Questrade, TradeStation, Webull, Binance, etc. | Lightyear and Scalable are useful new UK/EU names, but both need commercial clarification; Robinhood is US; Trading 212 has no official MCP |

For **Qualo specifically**, openbroker connectors and SnapTrade's commercial API are the better base. MCP is worth considering only as an optional, explicit per-broker route after the broker confirms that a commercial portfolio tracker may use its server. Lightyear should be treated as a business-development question first, not a connector-building task.

### What an MCP-based connector would look like in openbroker

openbroker's `Connector` interface is already close enough for a **hosted Streamable HTTP MCP** server. The current runtime gives the connector an injectable `HttpClient` and `clock`, and `connect` already supports OAuth begin/exchange. The current runtime does not spawn a local process, so a stdio-only server such as Kraken or tastytrade would need a runtime change or a sidecar.

Sources: [types.ts](../src/core/types.ts), [adding a broker](adding-a-broker.md).

| Connector member | MCP implementation |
| --- | --- |
| `metadata` | `id: 'LIGHTYEAR'` or similar; `authType: 'oauth'`; `capabilities: { read: true, write: false }` |
| `connect` | Begin: generate PKCE verifier/challenge, state and transaction data, return `oauth_required` with the broker authorization URL and redirect URI. Exchange: swap code for tokens, validate with `tools/list` or a read tool, return tokens as `credentials` for the host to store. For Lightyear, host a CIMD metadata document; no DCR |
| `listAccounts(context)` | MCP `initialize`, then `tools/call` for `listAccounts`; map the result to `Account[]` |
| `getBalances(context, accountId)` | Call `getBalances`; map cash and holdings to `Balance[]`. Put price delay (at least 15 minutes for Lightyear) and missing total value in `fieldNotes` |
| `getPositions(context, accountId)` | Use the server's positions tool if it has one. For Lightyear, derive holdings from `getBalances`; mark any missing cost basis and delayed price in `fieldNotes` |
| `getTransactions(context, accountId, query)` | Call `listActivity` (or the broker's equivalent); map types, dates, amounts and fees; apply `from`/`to`/`limit`/`maxPages` locally if the tool does not support them |
| `getOrders?` | Optional. Use a read-only orders/draft-status tool if one exists; never call order-writing or order-drafting tools from a read connector |
| `disconnect(context)` | Call a revoke endpoint if the broker documents one; otherwise delete local tokens and tell the user to disconnect in broker settings. Lightyear documents user-side disconnect, not a public MCP revoke endpoint (**UNCONFIRMED**) |

A small shared MCP client helper would be needed inside `src/connectors/<broker>/` or `src/core/`: JSON-RPC over Streamable HTTP, `initialize` / `notifications/initialized`, `tools/list`, `tools/call`, session headers if present, SSE handling if the server uses it, and error mapping to openbroker errors (401 to `AUTH_FAILED`, 403 to `PERMISSION_DENIED`, 429 to `RATE_LIMITED` with `retryAfterSeconds`, 5xx to `BROKER_UNAVAILABLE`). Only an explicit allowlist of read tools should be callable. The connector must not call `draftOrders`, `createInvestmentPlanDraft`, watchlist edits or alert changes.

For Lightyear, the connector also needs to handle:

- No dynamic client registration. The host needs a publicly hosted client metadata document (CIMD).
- Per-user consent and account selection. The host needs a browser callback page and a reconnect prompt.
- 90-day access, 30-day inactivity timeout and password-reset disconnects. Background sync will fail until the user reconnects.
- 429 responses with `Retry-After` and per-tool hourly limits.
- No cost-basis field confirmed and delayed prices. Those must be explicit in `fieldNotes`, not silently approximated.

Sources: [Lightyear reference](https://lightyear.com/docs/mcp/reference), [Lightyear security](https://lightyear.com/docs/mcp/security), [Lightyear tools](https://lightyear.com/docs/mcp/tools), [openbroker errors and tests](adding-a-broker.md).

## 5. Risks and limits

### Terms and third-party access

| Risk | Evidence | Effect on Qualo/openbroker |
| --- | --- | --- |
| Personal-use only terms | Lightyear limits Market Data to personal, non-professional use and prohibits commercial use, publishing/sharing or providing services to others with it. Scalable describes MCP/CLI as technical interfaces to independent AI agents for the user's own account. Robinhood requires written consent for API/MCP licensee products. Public's Individual API Program is personal-use only. | A multi-user commercial app cannot assume it may use these servers under personal terms. Get written confirmation or a partner agreement. |
| Client allowlists and named assistants | Coinbase approves clients through an allowlist; Robinhood, Questrade, Public and eToro document specific AI platforms; Coinbase says DCR is not unrestricted access. | A new client such as Qualo may be rejected or blocked even if it implements OAuth correctly. |
| One-account / one-client limits | Interactive Brokers allows only one AI platform per IBKR account at a time and one connection per user; Robinhood requires a dedicated MCP account for trading. | A tracker connection can displace the user's assistant. A per-user tracker may conflict with the assistant use case. |
| No commercial route confirmed | No partner/commercial MCP programme was found for Lightyear, IBKR, Alpaca, moomoo, Scalable or Saxo. This is an absence of evidence, not proof that none exists. **UNCONFIRMED.** | Do not market an MCP connector as an approved multi-user route without a broker agreement. |

Sources: [Lightyear UK terms](https://lightyear.com/en-gb/terms), [Lightyear tools](https://lightyear.com/docs/mcp/tools), [Scalable permissions](https://help.scalable.capital/en/agentic-investing-aac939f8/what-can-my-ai-assistant-do-with-the-scalable-mcp-28d8129c), [Robinhood customer agreement](https://cdn.robinhood.com/assets/robinhood/legal/Robinhood-Customer-Agreement.pdf), [Robinhood third-party connections](https://robinhood.com/us/en/support/articles/third-party-connections), [Public Individual API Program](https://public.com/disclosures/individual-API-program), [Coinbase MCP](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/coinbase-mcp), [IBKR FAQ](https://www.interactivebrokers.com/support/faq/content/connecting-ibkr-account-ai-platform-1437187133), [Saxo OpenAPI](https://developer.saxobank.com/openapi).

### Rate limits

| Broker | Published MCP limit | Notes |
| --- | --- | --- |
| Lightyear | Numeric limit not published | 429 with `Retry-After`; tool hourly limits; client must handle backoff. [Reference](https://lightyear.com/docs/mcp/reference) |
| moomoo | Not published for MCP calls | OAuth token lifecycle documented (2h access, 14 days inactivity refresh). [Auth](https://open.moomoo.com/mcp-docs/authentication) |
| IBKR | Not confirmed for MCP calls | Connection and instruction limits documented, but not MCP request-per-minute limits. [FAQ](https://www.interactivebrokers.com/support/faq/content/connecting-ibkr-account-ai-platform-1437187133) |
| Coinbase | Spend limits per order and per rolling 24h; MCP call rate limit not confirmed | Spend limits apply to orders, not data reads. [Coinbase MCP](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/coinbase-mcp) |
| Robinhood | Not confirmed | Third-party terms and account limits apply. [External agents](https://robinhood.com/us/en/support/articles/agentic-trading-overview) |
| Alpaca | Trading API REST limits are documented; MCP-specific limits not confirmed | Treat MCP calls as API calls and back off on 429. [Alpaca agentic tools](https://docs.alpaca.markets/us/docs/agentic) |
| eToro, Scalable, Questrade, Saxo, Public, Webull, TradeStation, tastytrade | MCP-specific numeric limits not confirmed in this pass | Existing API rate limits likely apply; confirm before bulk sync. |

### Token and session lifetime

| Broker / method | Lifetime or disconnect rule | Source |
| --- | --- | --- |
| Lightyear OAuth access | Access ends 90 days after connect or 30 days without use; password/passcode reset or account closure disconnects all apps; OAuth token TTLs not published | [Lightyear security](https://lightyear.com/docs/mcp/security) |
| Lightyear order drafts | Expire after 15 minutes | [Lightyear security](https://lightyear.com/docs/mcp/security) |
| IBKR AI instructions | Expire after 7 days if not acted on; one AI platform per account; new connection disconnects previous one | [IBKR FAQ](https://www.interactivebrokers.com/support/faq/content/connecting-ibkr-account-ai-platform-1437187133) |
| moomoo OAuth | Access token typically 2 hours; refresh handled by client; 14 days inactivity expiry by default | [moomoo auth](https://open.moomoo.com/mcp-docs/authentication) |
| tastytrade | Access tokens 15 minutes; refresh token/client credentials kept by local server | [tastytrade MCP FAQ](https://tastytrade.com/mcp) |
| Scalable | Access is time-limited; reconnect required when prompted; exact TTL not published | [Scalable reconnect FAQ](https://help.scalable.capital/en/agentic-investing-aac939f8/why-do-i-need-to-reconnect-to-the-scalable-mcp-and-how-3930888c) |
| Coinbase, Robinhood, Alpaca, eToro, Questrade, Saxo, Public, Webull | OAuth token lifetime not confirmed in this pass | Official docs linked above |

### Stability and security

- **Maturity is mixed.** Lightyear Agentic Investing launched on 7 December 2026. Robinhood Agentic Trading launched in beta in May 2026. Kraken's MCP is local and is not a hosted service. Scalable's Agentic Investing documentation is from 2026. IBKR opened MCP to any compatible tool in July 2026. Coinbase's client allowlist is still expanding. Assume tool names, scopes and client rules can change.
- **No SLA or commercial support level was confirmed** for any broker MCP server in this pass. **UNCONFIRMED.**
- **Data leaves the broker.** Lightyear says the connected app sends data it reads, such as balances and activity, to its provider, and Lightyear cannot delete that data after disconnect. Token storage, logging and retention become Qualo/openbroker responsibilities. [Lightyear security](https://lightyear.com/docs/mcp/security)
- **Use only official servers.** Community MCP servers built on login credentials, private endpoints or scraping can breach terms and add password risk. The official services above are the only ones assessed here.
- **Do not grant write scopes by default.** Several servers can trade or change watchlists/alerts. A read-only client must request read scopes where offered and enforce a read-only tool allowlist where scopes are broad.

## What I could not confirm

- Whether **Lightyear** would permit **Qualo** or another commercial multi-user tracker to use its MCP server. The terms restrict commercial/personal-use Market Data; no partner or developer programme was found.
- Lightyear's numeric MCP rate limits, OAuth access/refresh token TTLs, a public revocation endpoint, whether cost basis is available through `getBalances`, and an MCP-specific country list. The 26-country account-availability list was used instead.
- Commercial/partner terms for **Interactive Brokers, Alpaca, moomoo, Questrade, Scalable Capital and Saxo Bank** MCP servers when used by a third-party app for other users. No partner programme was found for these in this pass; absence is not proof.
- Exact MCP rate limits and OAuth token lifetimes for most brokers, including Coinbase, Robinhood, Alpaca, eToro, Questrade, Saxo, Public, Webull, TradeStation and Scalable.
- **Charles Schwab** MCP availability; reported as a limited Claude pilot, but not confirmed from an official Schwab page.
- Whether **Plum, Moneybox, InvestEngine, Freetrade, Bux, Swissquote, Trade Republic or XTB** have an unreleased or private MCP server. The "nothing" or "API only" marks reflect public documentation found on 2026-12-16.
- Official MCP status for some smaller brokers and app-only providers not named in the question.

## Bottom line for Jay

MCP does not change the openbroker coverage picture enough to replace connectors. It is an extra connection type for specific first-party servers, and most of those are personal-assistant products rather than commercial developer APIs. Lightyear is the most relevant UK example: official, live, read-only-capable and open to per-user authorisation, but the terms keep it personal-use and no partner route is documented. Ask Lightyear directly before treating it as a Qualo integration. Keep openbroker's direct connectors as the default, and add an MCP connector only for a broker that confirms both read-only access and commercial use.
