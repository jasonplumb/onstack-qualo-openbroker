# Read and write capability by broker

This table describes what each **broker's own API** can do. OpenBroker itself is read-only in this build: its connector interface has no write methods, and every shipped connector calls only read endpoints. Kraken private reads and the Questrade token refresh use POST because those brokers require POST for those calls; no connector calls a write, order-placement or cancel endpoint. "Place order" or "Cancel order" below does not mean OpenBroker already implements it.

Values: **Yes** = documented; **Partial** = some capability or data only; **No** = documented as unavailable or impossible; **Unconfirmed** = not confirmed from official docs in this pass (2026-12-15). A draft/preview column includes order preview and what-if endpoints, not only a saved draft. All sources are official docs unless marked.

| Broker / provider | Balances | Positions | Transactions | Cost basis | Draft / preview order | Place order | Cancel order | Region | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Trading 212 | Yes | Yes | Partial | Partial | No | Yes | Yes | Invest & Stocks ISA only; UK/EEA and other listed countries; not US, Canada, Belgium | [docs.trading212.com](https://docs.trading212.com/api/introduction) |
| eToro | Yes | Yes | Partial | Partial | Partial | Yes | Yes | Verified accounts; rules vary by country; Singapore real keys are read-only | [api-portal.etoro.com](https://api-portal.etoro.com/) |
| Alpaca | Yes | Yes | Yes | Yes | Unconfirmed | Yes | Yes | Paper broadly available; live varies by country (list unconfirmed) | [docs.alpaca.markets](https://docs.alpaca.markets/reference) |
| Interactive Brokers | Yes | Yes | Partial | Unconfirmed | Yes | Yes | Yes | Funded IBKR Pro; country list unconfirmed | [Web API docs](https://www.interactivebrokers.com/docs/web-api/introduction) |
| Lightyear | Yes | Partial | Yes | Unconfirmed | Yes | No | No | Lightyear account; country availability unconfirmed | [Lightyear MCP tools](https://lightyear.com/docs/mcp/tools) |
| Tradier | Yes | Yes | Yes | Yes | Yes | Yes | Yes | US equities, ETFs and options; account country eligibility list unconfirmed | [docs.tradier.com](https://docs.tradier.com/overview) |
| DriveWealth | Yes | Yes | Yes | Yes | Unconfirmed | Yes | Unconfirmed | B2B partners; onboarding countries returned by API, full list unconfirmed | [developer.drivewealth.com](https://developer.drivewealth.com/) |
| Saxo Bank OpenAPI | Yes | Yes | Yes | Yes | Unconfirmed | Yes | Yes | Saxo clients; commercial use needs licensed entity; country list unconfirmed | [developer.saxobank.com](https://developer.saxobank.com/openapi) |
| IG | Yes | Yes | Yes | Partial | Unconfirmed | Yes | Yes | Depends on IG entity; official API country list unconfirmed | [labs.ig.com](https://labs.ig.com/) |
| OANDA | Yes | Yes | Yes | Partial | Unconfirmed | Yes | Yes | v20 except OANDA Global Markets and TMS Brokers S.A.; Japan conditions apply | [developer.oanda.com](https://developer.oanda.com/rest-live-v20/introduction/) |
| Zerodha Kite Connect | Yes | Yes | Partial | Yes | Unconfirmed | Yes | Yes | India | [kite.trade](https://kite.trade/docs/connect/v3) |
| Upstox | Yes | Yes | Partial | Unconfirmed | Unconfirmed | Yes | Yes | India | [Upstox API docs](https://upstox.com/developer/api-documentation/api-overview) |
| Questrade | Yes | Yes | Yes | Yes | Yes | Partial | Partial | Canada | [questrade.com/api](https://www.questrade.com/api) |
| Webull | Yes | Yes | Partial | Unconfirmed | Yes | Yes | Yes | Separate US and EU portals; full country list unconfirmed | [developer.webull.com](https://developer.webull.com/apis/docs) |
| Coinbase | Yes | Partial | Yes | Unconfirmed | Yes | Yes | Yes | Eligibility by Coinbase jurisdiction; API country list unconfirmed | [Advanced Trade REST API](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/rest-api) |
| Kraken | Yes | Partial | Yes | Unconfirmed | Unconfirmed | Yes | Yes | Global with restrictions; US not NY or ME; margin/futures extra eligibility | [Kraken API keys](https://docs.kraken.com/exchange/guides/rest/api-keys) |
| Binance | Yes | Partial | Partial | Unconfirmed | Unconfirmed | Yes | Yes | Not for US persons or prohibited countries; Binance.US is separate | [Binance Spot API](https://developers.binance.com/en/docs/products/spot/rest-api) |
| Robinhood Crypto | Yes | Partial | Partial | Unconfirmed | Partial | Yes | Yes | United States only (Robinhood Crypto accounts) | [Robinhood Crypto API](https://docs.robinhood.com/crypto/trading/) |

## Notes behind Partial and Unconfirmed

- **Trading 212**
  - Balances: account summary gives cash fields and investment value. Positions: `/equity/positions`.
  - Transactions: filled historical orders, cash movements and dividends are documented, but not every possible corporate action or tax lot.
  - Cost basis: positions expose `averagePricePaid` and wallet `totalCost`; per-fill cost basis is not returned.
  - Draft: no preview/draft endpoint appears in the API reference. Place and cancel exist. Read source: [Trading 212 API reference](https://docs.trading212.com/api/reference).

- **eToro**
  - Transactions: closed trades come from trade history. Cash activity and balances are available through separate balance/history endpoints; it is not one complete ledger.
  - Cost basis: positions expose `openRate` and opening conversion rates; this is entry value, not tax-lot cost basis.
  - Draft: there is a what-if trading cost breakdown, not a saved draft order. Place and cancel exist for real and demo.
  - Sources: [eToro PnL/portfolio](https://api-portal.etoro.com/api-reference/trading--real/get-account-pnl-and-portfolio-details), [trading history](https://api-portal.etoro.com/api-reference/trading--real/list-trading-history), [what-if costs](https://api-portal.etoro.com/api-reference/trading--real/get-what-if-trading-cost-breakdown).

- **Alpaca**
  - Read connector: `/v2/account`, `/v2/positions` and `/v2/account/activities` cover balances, positions, cost basis and transaction history. Cost basis: positions expose `avg_entry_price` and `cost_basis`; account activities do not report per-transaction cost basis.
  - Dashboard keys are full-account keys without a documented read-only toggle. The connector calls only GET endpoints, so read-only is enforced by code, not by key scope.
  - Draft: no order preview endpoint was confirmed from reviewed docs. Order place/cancel are documented; preview is left **Unconfirmed**. Sources: [Alpaca positions](https://docs.alpaca.markets/reference/positions), [account activities](https://docs.alpaca.markets/docs/account-activities).

- **Interactive Brokers**
  - Transactions: trades and orders are documented; a complete cash/ledger history was not confirmed here. Cost basis field-level support is **Unconfirmed**.
  - Draft/preview is `whatif`; place and cancel endpoints are documented. Sources: [orders](https://www.interactivebrokers.com/docs/web-api/v1/endpoints/orders/place-order), [preview](https://www.interactivebrokers.com/docs/web-api/v1/endpoints/orders/preview-order-what-if-order).

- **Lightyear**
  - Positions: `getBalances` shows what an account holds, but there is no separate `getPositions` tool; cost basis is not named.
  - Draft: `draftOrders` is an Approve tool. The user must approve the draft in Lightyear within 15 minutes. An app cannot submit or cancel orders directly, so Place and Cancel are **No** for the API.
  - Source: [approvals and security](https://lightyear.com/docs/mcp/security).

- **Tradier**
  - Cost basis is included in positions. `preview=true` gives a preview before placement. Place and cancel are documented. Source: [positions](https://docs.tradier.com/positions/get-account-positions), [cancel order](https://docs.tradier.com/brokerage-api/trading/cancel-order).

- **DriveWealth**
  - Lots and transactions are documented. Place order is documented for trading-enabled accounts. A draft/preview endpoint and cancel endpoint were not confirmed in this pass.
  - Read source: [balances and positions](https://developer.drivewealth.com/apis/docs/getting-balances-and-positions); write source: [creating an order](https://developer.drivewealth.com/apis/docs/creating-an-order).

- **Saxo Bank OpenAPI**
  - Transactions: historical transactions and closed positions are documented. Cost basis: closed positions expose `CostOpening` / `CostOpeningInBaseCurrency`; open positions expose opening price and costs. Draft/preview is **Unconfirmed**.
  - Sources: [historical transactions](https://developer.saxobank.com/openapi/referencedocs/hist/v1/transactions/get__hist), [closed positions](https://developer.saxobank.com/openapi/referencedocs/port/v1/closedpositions), [orders](https://developer.saxobank.com/openapi/referencedocs/trade/v2/orders).

- **IG**
  - Cost basis: position payloads expose opening-level fields, but exact cost-basis semantics were not confirmed. Draft/preview is **Unconfirmed**. Place/cancel cover positions and working orders.
  - Source: [REST trading reference](https://labs.ig.com/rest-trading-api-reference.html).

- **OANDA**
  - Cost basis: position payloads have average price and unrealized P&L fields; a dedicated cost-basis field is **Unconfirmed**. Draft/preview is **Unconfirmed**. Place, replace and cancel are documented.
  - Source: [order endpoints](https://developer.oanda.com/rest-live-v20/order-ep), [positions](https://developer.oanda.com/rest-live-v20/position-ep).

- **Zerodha Kite Connect**
  - Transactions: orders and trades are documented; a single complete ledger is not confirmed. Cost basis: holdings and positions return `average_price`. Draft/preview is **Unconfirmed**.
  - Source: [portfolio](https://kite.trade/docs/connect/v3/portfolio), [orders](https://kite.trade/docs/connect/v3/orders).

- **Upstox**
  - Read-only Analytics Token covers funds and portfolio reads from a static IP. Transactions: order book and trades are documented; a complete ledger is not confirmed. Cost basis and draft/preview are **Unconfirmed**; charges estimate and margin calculator exist. Place and cancel are documented.
  - Sources: [Analytics Token](https://upstox.com/developer/api-documentation/analytics-token), [sandbox](https://upstox.com/developer/api-documentation/sandbox).

- **Questrade**
  - Draft/preview is the order-impact endpoint. Clients can read account data, but **placing and cancelling orders is available to Questrade partner developers only**. Cost basis: positions include `averageEntryPrice` and `totalCost`.
  - Sources: [authorization](https://www.questrade.com/api/documentation/authorization), [order impact](https://www.questrade.com/api/documentation/rest-operations/order-calls/accounts-id-orders-impact), [positions](https://www.questrade.com/api/documentation/rest-operations/account-calls/accounts-id-positions).

- **Webull**
  - Preview Order, place and cancel are documented. Transactions: order history is documented; a complete cash/ledger history is not confirmed. Cost basis is **Unconfirmed**.
  - Source: [trading overview](https://developer.webull.com/apis/docs/trade-api/overview).

- **Coinbase**
  - Positions: spot balances are holdings; derivatives position support is separate and some INTX endpoints are retired. Transactions: fills and App API transaction endpoints are documented. Cost basis is **Unconfirmed**.
  - Draft: order preview and edit-preview exist. Place and batch cancel exist. Source: [REST API](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/rest-api).

- **Kraken**
  - Positions: spot balances are not positions; `OpenPositions` covers margin positions and Futures is separate. Transactions: `TradesHistory` and `Ledgers` are documented. Cost basis is **Unconfirmed** (derive from history if needed). Draft/preview is **Unconfirmed**.
  - Source: [API key permissions and endpoints](https://docs.kraken.com/exchange/guides/rest/api-keys).

- **Binance**
  - Positions: spot balances are available; futures positions were not confirmed in this scope. Transactions: `myTrades` is documented; a complete cash ledger is **Partial/Unconfirmed**. Cost basis and draft/preview are **Unconfirmed**. Place and cancel exist under `TRADE` permission.
  - Sources: [Spot REST API](https://developers.binance.com/en/docs/products/spot/rest-api), [API key FAQ](https://www.binance.com/en/support/faq/detail/360002502072).

- **Robinhood Crypto**
  - Positions: crypto holdings only; no equities. Transactions: orders are documented; full transfer/tax history is not confirmed. Cost basis is **Unconfirmed/not documented**. Draft: estimated price and fee quote exists, not a draft order.
  - Source: [Crypto API help](https://robinhood.com/us/en/support/articles/crypto-api), [docs](https://docs.robinhood.com/crypto/trading/).

## What this means for OpenBroker

- **Read now:** OpenBroker ships 14 read-only broker connectors: Alpaca (live and paper), Trading 212 (Invest/ISA and Practice), eToro (Real Trading, pending orders only), Interactive Brokers (Flex Web Service reports), Questrade, Coinbase (view-only CDP key), moomoo, Binance, Kraken, TradeStation (live and sim), Tradier (live and sandbox), Upstox, Webull (live and sandbox) and Zerodha. All map accounts, balances, positions and transactions; all also implement `getOrders`. TradeStation and Webull do not expose a read transaction-history endpoint in this mapping, so their `getTransactions` returns `[]`. The demo connector has no external API. `sync` reads accounts, balances, positions and transactions.
- **Coverage:** These 14 connectors cover 17 of 54 SnapTrade integrations (31%). The buildable-now SnapTrade group is fully covered; the remaining 22 integrations are partner only and 15 have no API. Lightyear and Robinhood Crypto are outside that SnapTrade buildable group and still have platform gates.
- **Approval or gate for live use:** Interactive Brokers Flex is report-based and hosted third-party Web API access needs compliance approval. Questrade needs an API access agreement and personal app; trade execution is partner only. Tradier personal tokens are full access and read-only is enforced by code; distributing an app needs Partner status. Upstox Analytics Tokens need a registered static IP; order APIs also have static-IP/algo rules. Webull individual keys need application review, and the hosted multi-user Connect API is partner only. TradeStation needs a funded account and a WebAPI key/OAuth by email request. moomoo needs an OAuth client/authorization. Zerodha Kite Connect terms tie API use to the account holder's own Zerodha account. DriveWealth needs a clearing agreement and due diligence, and Saxo live/commercial apps need an application and often a licensed entity.
