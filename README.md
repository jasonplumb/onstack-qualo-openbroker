# @onstack/openbroker

OpenBroker is a reusable, read-only broker connector library for Node.js and TypeScript.
It normalises accounts, balances, positions, transactions and (where the broker reports them
read-only) orders from official broker APIs into one small, type-safe interface. It also provides
encrypted credential storage, a connector registry and a sync service. No connector places,
changes or cancels orders.

It powers the broker layer of [Qualo](https://qualo.io) and is distributed as a GitHub package only
(no npm registry release): `@onstack/openbroker` builds itself on install with the `prepare` script.

## Install

```bash
npm install github:jasonplumb/onstack-qualo-openbroker#v1.0.0
```

Pin the tag `v1.0.0`. npm runs `prepare` (`npm run build`) so `dist/src` is compiled on install.

## What it does

- **One interface.** Every connector implements `Connector` with `connect`, `listAccounts`,
  `getBalances`, `getPositions`, `getTransactions`, optional read-only `getOrders` and `disconnect`.
- **Normalised output.** Amounts are canonical decimal strings, timestamps are ISO 8601 UTC,
  ids and broker ids are stable, and every derived or missing field carries a `fieldNotes` entry.
- **Safe by default.** Connectors are read-only (`capabilities: { read: true, write: false }`),
  never log credentials, redact secrets from broker error messages and throw `OpenBrokerError`
  values with stable codes.
- **Encrypted credentials.** API keys are encrypted with AES-256-GCM per user and broker through a
  pluggable `StorageAdapter` (`MemoryStorage` is included for tests and demos).
- **Testable transport.** Connectors receive an injectable `HttpClient`, so every connector is
  unit tested against mocked responses with no network access.

## How it works

```
src/core/            types, errors, decimal math, encryption, HTTP, registry, OpenBroker service
src/connectors/      one folder per broker plus the registry (src/connectors/index.ts)
test/                node:test suites with MockHttpClient
assets/icons/        64x64 PNG logos for the supported brokers
```

The host creates one `OpenBroker` instance with a storage adapter and a stable encryption key,
connects each user's brokers, then calls `sync(userId)`. `OpenBroker` decrypts the credentials in
memory, passes a `ConnectorContext` to the connector and returns a `SyncResult`.

```js
import { createOpenBroker, generateEncryptionKey, MemoryStorage } from '@onstack/openbroker';

// MemoryStorage and a random key are for this local demo only.
// Production: use your database StorageAdapter and a stable key from a secret manager.
const openbroker = createOpenBroker({
  storage: new MemoryStorage(),
  encryptionKey: process.env.OPENBROKER_ENCRYPTION_KEY ?? generateEncryptionKey(),
});

const userId = 'user_123';

await openbroker.connect('DEMO', userId);
const result = await openbroker.sync(userId);
console.log(JSON.stringify(result, null, 2));
```

Connect a real broker with the user's own credentials:

```js
await openbroker.connect('TRADING212', userId, {
  apiKey: process.env.T212_API_KEY,
  apiSecret: process.env.T212_API_SECRET,
  accountType: 'invest', // or 'isa'
});

await openbroker.connect('CLEAR', userId, {
  apiKey: process.env.CLEAR_API_KEY,
  apiSecret: process.env.CLEAR_API_SECRET,
  privateKey: process.env.CLEAR_PRIVATE_KEY, // RSA private key in PEM format
});
```

A runnable demo is in [`examples/demo-sync.ts`](examples/demo-sync.ts). Run it with
`npm run example`. Set `ALPACA_API_KEY` and `ALPACA_API_SECRET` (and optionally
`ALPACA_ENVIRONMENT=paper`) to include a real Alpaca account in that sync.

## Required environment names

The library reads no environment variables itself. These are the names Qualo and the example use;
no key values are committed to this repository. Use a secret manager in production.

| Broker | Environment names | Credential fields |
| --- | --- | --- |
| host | `OPENBROKER_ENCRYPTION_KEY` (32 bytes hex/base64 or 32 chars) | `encryptionKey` option |
| `DEMO` | none | none |
| `ALPACA` | `ALPACA_API_KEY`, `ALPACA_API_SECRET`, `ALPACA_ENVIRONMENT` (optional, `paper` or `live`) | `apiKey`, `apiSecret`, `environment` |
| `INTERACTIVE_BROKERS` | `IBKR_FLEX_TOKEN`, `IBKR_FLEX_QUERY_ID` | `token`, `queryId` |
| `MOOMOO` | `MOOMOO_ACCESS_TOKEN` | `accessToken` |
| `QUESTRADE` | `QUESTRADE_REFRESH_TOKEN` | `refreshToken` (or `accessToken` + `apiServer`) |
| `TRADESTATION` | `TRADESTATION_ACCESS_TOKEN` | `accessToken`, `environment` (`live` or `sim`) |
| `TRADIER` | `TRADIER_ACCESS_TOKEN` | `accessToken`, `environment` (`live` or `sandbox`) |
| `WEBULL` | `WEBULL_APP_KEY`, `WEBULL_APP_SECRET`, `WEBULL_ACCESS_TOKEN` | `appKey`, `appSecret`, `accessToken`, `environment` |
| `ETORO` | `ETORO_API_KEY`, `ETORO_USER_KEY` | `apiKey`, `userKey` |
| `TRADING212` | `T212_API_KEY`, `T212_API_SECRET` | `apiKey`, `apiSecret`, `accountType` (`invest` or `isa`) |
| `BINANCE` | `BINANCE_API_KEY`, `BINANCE_API_SECRET` | `apiKey`, `apiSecret`, optional `symbols` |
| `COINBASE` | `COINBASE_API_KEY_NAME`, `COINBASE_PRIVATE_KEY` | `apiKeyName`, `privateKey` |
| `KRAKEN` | `KRAKEN_API_KEY`, `KRAKEN_API_SECRET` | `apiKey`, `apiSecret` |
| `UPSTOX` | `UPSTOX_ACCESS_TOKEN` | `accessToken` |
| `ZERODHA` | `ZERODHA_API_KEY`, `ZERODHA_ACCESS_TOKEN` | `apiKey`, `accessToken` |
| `CLEAR` | `CLEAR_API_KEY`, `CLEAR_API_SECRET`, `CLEAR_PRIVATE_KEY` | `apiKey`, `apiSecret`, `privateKey` (RSA PEM) |
| `TIGER` | `TIGER_CLIENT_ID`, `TIGER_CLIENT_SECRET`, `TIGER_UID` | `clientId`, `clientSecret`, `uid`, optional `accountId`, `baseUrl` |
| `OANDA` | `OANDA_API_TOKEN`, `OANDA_ACCOUNT_ID` (optional), `OANDA_ENVIRONMENT` | `apiToken`, `environment` (`live` or `practice`), optional `accountId` |
| `IG` | `IG_API_KEY`, `IG_IDENTIFIER`, `IG_PASSWORD`, `IG_ENVIRONMENT` | `apiKey`, `identifier`, `password`, `environment` (`live` or `demo`) |
| `ANGEL_ONE` | `ANGEL_ONE_API_KEY`, `ANGEL_ONE_CLIENT_CODE`, `ANGEL_ONE_PASSWORD`, `ANGEL_ONE_TOTP_SECRET` | `apiKey`, `clientCode`, `password`, `totp` or `totpSecret`, optional `accessToken` |
| `KIWOOM` | `KIWOOM_APP_KEY`, `KIWOOM_APP_SECRET`, `KIWOOM_ENVIRONMENT` | `appKey`, `appSecret`, optional `environment` (`live` or `mock`), optional `accountId` |
| `PPI` | `PPI_API_KEY`, `PPI_API_SECRET`, `PPI_AUTHORIZED_CLIENT`, `PPI_CLIENT_KEY`, `PPI_ENVIRONMENT` | `apiKey`, `apiSecret`, `authorizedClient`, `clientKey`, `environment` (`live` or `sandbox`) |
| `OKX` | `OKX_API_KEY`, `OKX_API_SECRET`, `OKX_PASSPHRASE` | `apiKey`, `apiSecret`, `passphrase` |
| `BYBIT` | `BYBIT_API_KEY`, `BYBIT_API_SECRET` | `apiKey`, `apiSecret` |
| `BITFLYER` | `BITFLYER_API_KEY`, `BITFLYER_API_SECRET` | `apiKey`, `apiSecret` |
| `GEMINI` | `GEMINI_API_KEY`, `GEMINI_API_SECRET`, `GEMINI_ENVIRONMENT` | `apiKey`, `apiSecret`, `environment` (`live` or `sandbox`) |
| `BTC_MARKETS` | `BTCMARKETS_API_KEY`, `BTCMARKETS_API_SECRET` | `apiKey`, `apiSecret` |
| `BITSTAMP` | `BITSTAMP_API_KEY`, `BITSTAMP_API_SECRET` | `apiKey`, `apiSecret` |
| `BITFINEX` | `BITFINEX_API_KEY`, `BITFINEX_API_SECRET` | `apiKey`, `apiSecret` |
| `KUCOIN` | `KUCOIN_API_KEY`, `KUCOIN_API_SECRET`, `KUCOIN_PASSPHRASE` | `apiKey`, `apiSecret`, `passphrase` |
| `GATEIO` | `GATEIO_API_KEY`, `GATEIO_API_SECRET` | `apiKey`, `apiSecret`, optional `symbol` |
| `CRYPTO_COM` | `CRYPTO_COM_API_KEY`, `CRYPTO_COM_API_SECRET` | `apiKey`, `apiSecret` |
| `BITGET` | `BITGET_API_KEY`, `BITGET_API_SECRET`, `BITGET_PASSPHRASE` | `apiKey`, `apiSecret`, `passphrase` |
| `MEXC` | `MEXC_API_KEY`, `MEXC_API_SECRET`, `MEXC_SYMBOL` | `apiKey`, `apiSecret`, optional `symbol` |
| `HTX` | `HTX_API_KEY`, `HTX_API_SECRET`, `HTX_SYMBOL` | `apiKey`, `apiSecret`, optional `symbol` |
| `UPBIT` | `UPBIT_API_KEY`, `UPBIT_API_SECRET` | `apiKey`, `apiSecret` |
| `BITHUMB` | `BITHUMB_API_KEY`, `BITHUMB_API_SECRET` | `apiKey`, `apiSecret` |
| `COINONE` | `COINONE_API_KEY`, `COINONE_API_SECRET`, `COINONE_QUOTE_CURRENCY`, `COINONE_TARGET_CURRENCY` | `apiKey`, `apiSecret`, optional `quoteCurrency`, `targetCurrency` |
| `KORBIT` | `KORBIT_API_KEY`, `KORBIT_API_SECRET`, `KORBIT_SYMBOL` | `apiKey`, `apiSecret`, optional `symbol` |
| `COINCHECK` | `COINCHECK_API_KEY`, `COINCHECK_API_SECRET` | `apiKey`, `apiSecret` |
| `BACKPACK` | `BACKPACK_API_KEY`, `BACKPACK_API_SECRET` | `apiKey` (public key), `apiSecret` (base64 Ed25519 secret) |
| `DERIBIT` | `DERIBIT_CLIENT_ID`, `DERIBIT_CLIENT_SECRET` | `apiKey`, `apiSecret` (OAuth2 client id and secret) |
| `BITMART` | `BITMART_API_KEY`, `BITMART_API_SECRET`, `BITMART_MEMO` | `apiKey`, `apiSecret`, optional `memo` |
| `LBANK` | `LBANK_API_KEY`, `LBANK_API_SECRET` | `apiKey`, `apiSecret` |
| `XT` | `XT_API_KEY`, `XT_API_SECRET`, `XT_SYMBOL` | `apiKey`, `apiSecret`, optional `symbol` |
| `PHEMEX` | `PHEMEX_API_KEY`, `PHEMEX_API_SECRET`, `PHEMEX_CURRENCY`, `PHEMEX_SYMBOL` | `apiKey`, `apiSecret`, optional `currency` (default USD), optional `symbol` |
| `INDEPENDENT_RESERVE` | `INDEPENDENT_RESERVE_API_KEY`, `INDEPENDENT_RESERVE_API_SECRET` | `apiKey`, `apiSecret` |
| `PUBLIC` | `PUBLIC_API_KEY` | `apiKey` (personal secret token), optional `currency` (default USD) |
| `TASTYTRADE` | `TASTYTRADE_CLIENT_ID`, `TASTYTRADE_CLIENT_SECRET`, `TASTYTRADE_REFRESH_TOKEN` | `clientId`, `clientSecret`, `refreshToken` |
| `CAPITAL_COM` | `CAPITAL_COM_API_KEY`, `CAPITAL_COM_IDENTIFIER`, `CAPITAL_COM_PASSWORD`, `CAPITAL_COM_ENVIRONMENT` | `apiKey`, `identifier`, `password`, `environment` (`live` or `demo`) |
| `NDAX` | `NDAX_API_KEY`, `NDAX_API_SECRET`, `NDAX_PASSPHRASE` | `apiKey`, `apiSecret`, `passphrase` |
| `FREEDOM` | `FREEDOM_API_KEY`, `FREEDOM_API_SECRET` | `apiKey` (public key), `apiSecret` (private key) |
| `FIO` | `FIO_API_KEY` | `apiKey` (Fio API token) |
| `INDEXA` | `INDEXA_API_KEY` | `apiKey` (read-only personal token) |
| `DHAN` | `DHAN_ACCESS_TOKEN` | `accessToken` (from web.dhan.co) |
| `FYERS` | `FYERS_CLIENT_ID`, `FYERS_ACCESS_TOKEN` | `clientId` (individual app id), `accessToken` |
| `TRADEJINI` | `TRADEJINI_API_KEY`, `TRADEJINI_ACCESS_TOKEN` | `apiKey`, `accessToken` |
| `BITBANK` | `BITBANK_API_KEY`, `BITBANK_API_SECRET`, `BITBANK_PAIR` (optional) | `apiKey`, `apiSecret`, optional `pair` |
| `GMOCOIN` | `GMOCOIN_API_KEY`, `GMOCOIN_API_SECRET` | `apiKey`, `apiSecret` |
| `POCKETFUL` | `POCKETFUL_ACCESS_TOKEN`, `POCKETFUL_CLIENT_ID` | `accessToken`, `clientId` |
| `LUNO` | `LUNO_API_KEY`, `LUNO_API_SECRET` | `apiKey`, `apiSecret` |
| `BITSO` | `BITSO_API_KEY`, `BITSO_API_SECRET` | `apiKey`, `apiSecret` |
| `PARIBU` | `PARIBU_API_KEY`, `PARIBU_API_SECRET` | `apiKey`, `apiSecret` |
| `COINDCX` | `COINDCX_API_KEY`, `COINDCX_API_SECRET` | `apiKey`, `apiSecret` |
| `BTCTURK` | `BTCTURK_API_KEY`, `BTCTURK_API_SECRET` | `apiKey`, `apiSecret` (base64 secret) |
| `VALR` | `VALR_API_KEY`, `VALR_API_SECRET` | `apiKey`, `apiSecret` |
| `COINSPOT` | `COINSPOT_API_KEY`, `COINSPOT_API_SECRET` | `apiKey`, `apiSecret` (read-only key) |
| `BITPANDA` | `BITPANDA_API_KEY` | `apiKey` (account API key with balance and transaction scopes) |
| `REVOLUTX` | `REVOLUTX_API_KEY`, `REVOLUTX_PRIVATE_KEY` | `apiKey`, `privateKey` (Ed25519 PEM) |
| `ROBINHOOD_CRYPTO` | `ROBINHOOD_API_KEY`, `ROBINHOOD_PRIVATE_KEY` | `apiKey`, `privateKey` (Ed25519 PEM or base64 seed) |
| `MERCADO_BITCOIN` | `MERCADO_BITCOIN_API_KEY`, `MERCADO_BITCOIN_API_SECRET` | `apiKey` (client id), `apiSecret` (client secret) |
| `BITVAVO` | `BITVAVO_API_KEY`, `BITVAVO_API_SECRET` | `apiKey`, `apiSecret` |
| `STOXKART` | `STOXKART_API_KEY`, `STOXKART_ACCESS_TOKEN` | `apiKey`, `accessToken` (or `apiSecret` + `reqToken` to exchange) |
| `SMC` | `SMC_API_KEY`, `SMC_ACCESS_TOKEN` | `apiKey`, `accessToken` (or `apiSecret` + `reqToken` to exchange) |
| `TRADESMART` | `TRADESMART_APP_KEY`, `TRADESMART_APP_SECRET`, `TRADESMART_USER_ID`, `TRADESMART_ACCESS_TOKEN` | `apiKey`, `apiSecret`, `userId`, `accessToken` (or `code` to exchange) |
| `FUTURA` | `FUTURA_API_TOKEN` | `apiKey` (read-only token) |
| `HITBTC` | `HITBTC_API_KEY`, `HITBTC_API_SECRET`, `HITBTC_SYMBOL` (optional) | `apiKey`, `apiSecret`, optional `symbol` |
| `COINMATE` | `COINMATE_CLIENT_ID`, `COINMATE_PUBLIC_KEY`, `COINMATE_PRIVATE_KEY` | `clientId`, `publicKey`, `privateKey` |
| `COINEX` | `COINEX_API_KEY`, `COINEX_API_SECRET` | `apiKey`, `apiSecret` |
| `WHITEBIT` | `WHITEBIT_API_KEY`, `WHITEBIT_API_SECRET` | `apiKey`, `apiSecret` |
| `BITKUB` | `BITKUB_API_KEY`, `BITKUB_API_SECRET` | `apiKey`, `apiSecret` |
| `ALTCOINTRADER` | `ALTCOINTRADER_API_KEY`, `ALTCOINTRADER_API_SECRET` | `apiKey`, `apiSecret` |
| `SWYFTX` | `SWYFTX_API_KEY` | `apiKey` (API key, exchanged for a JWT) |
| `FIVEWEST` | `FIVEWEST_API_KEY`, `FIVEWEST_API_SECRET` | `apiKey`, `apiSecret` |
| `PIONEX` | `PIONEX_API_KEY`, `PIONEX_API_SECRET`, `PIONEX_SYMBOL` (optional) | `apiKey`, `apiSecret`, optional `symbol` |
| `TOOBIT` | `TOOBIT_API_KEY`, `TOOBIT_API_SECRET` | `apiKey`, `apiSecret` |
| `HASHKEY` | `HASHKEY_API_KEY`, `HASHKEY_API_SECRET` | `apiKey`, `apiSecret` |
| `CEXIO` | `CEXIO_API_KEY`, `CEXIO_API_SECRET`, `CEXIO_USER_ID` | `apiKey`, `apiSecret`, `userId` (CEX.IO username) |
| `BITMEX` | `BITMEX_API_KEY`, `BITMEX_API_SECRET` | `apiKey`, `apiSecret` |
| `DELTA` | `DELTA_API_KEY`, `DELTA_API_SECRET` | `apiKey`, `apiSecret` |
| `NOVADAX` | `NOVADAX_API_KEY`, `NOVADAX_API_SECRET` | `apiKey`, `apiSecret` |
| `MAX` | `MAX_API_KEY`, `MAX_API_SECRET` | `apiKey`, `apiSecret` |
| `ICRYPEX` | `ICRYPEX_API_KEY`, `ICRYPEX_API_SECRET` | `apiKey`, `apiSecret` (base64 secret) |
| `ZAIF` | `ZAIF_API_KEY`, `ZAIF_API_SECRET` | `apiKey`, `apiSecret` |

`CLEAR_PRIVATE_KEY` is the RSA private key generated in the Clear portal
(https://portal.clear.com.br/smart-trader-api). A PEM value with literal `\\n` escapes is accepted.

## Supported brokers

OpenBroker ships **93 read-only broker connectors plus a key-free `DEMO` connector**. Each broker
has one folder in `src/connectors/` and a 64x64 PNG logo in `assets/icons/`. Connectors are
read-only: they never place orders.

### United States & Canada (10)

| | Broker | Id | Auth |
| --- | --- | --- | --- |
| <img src="assets/icons/ALPACA.png" width="64" height="64" alt="Alpaca">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Alpaca | `ALPACA` | API key + secret |
| <img src="assets/icons/INTERACTIVE_BROKERS.png" width="64" height="64" alt="Interactive Brokers">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Interactive Brokers | `INTERACTIVE_BROKERS` | Flex token + query id |
| <img src="assets/icons/MOOMOO.png" width="64" height="64" alt="moomoo">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | moomoo | `MOOMOO` | Access token |
| <img src="assets/icons/QUESTRADE.png" width="64" height="64" alt="Questrade">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Questrade | `QUESTRADE` | OAuth refresh token |
| <img src="assets/icons/TRADESTATION.png" width="64" height="64" alt="TradeStation">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | TradeStation | `TRADESTATION` | OAuth access token |
| <img src="assets/icons/TRADIER.png" width="64" height="64" alt="Tradier">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Tradier | `TRADIER` | OAuth access token |
| <img src="assets/icons/WEBULL.png" width="64" height="64" alt="Webull">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Webull | `WEBULL` | App key + secret + access token |
| <img src="assets/icons/PUBLIC.png" width="64" height="64" alt="Public.com">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Public.com | `PUBLIC` | Personal secret token |
| <img src="assets/icons/TASTYTRADE.png" width="64" height="64" alt="tastytrade">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | tastytrade | `TASTYTRADE` | OAuth2 personal app (read scope) |
| <img src="assets/icons/NDAX.png" width="64" height="64" alt="NDAX">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | NDAX | `NDAX` | API key + secret + passphrase |

### United Kingdom & Europe (7)

| | Broker | Id | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/ETORO.png" width="64" height="64" alt="eToro">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | eToro | `ETORO` | API key + user key | Yes | [docs](https://api-portal.etoro.com/) |
| <img src="assets/icons/TRADING212.png" width="64" height="64" alt="Trading 212">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Trading 212 | `TRADING212` | API key + secret | Yes | [docs](https://t212public-api-docs.redoc.ly/) |
| <img src="assets/icons/IG.png" width="64" height="64" alt="IG">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | IG | `IG` | API key + login (self-serve session tokens) | Yes | [docs](https://labs.ig.com/rest-trading-api-guide.html) |
| <img src="assets/icons/CAPITAL_COM.png" width="64" height="64" alt="Capital.com">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Capital.com | `CAPITAL_COM` | API key + login (session tokens) | Yes | [docs](https://open-api.capital.com/) |
| <img src="assets/icons/FREEDOM.png" width="64" height="64" alt="Freedom24">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Freedom24 | `FREEDOM` | Public key + private key (HMAC-SHA256) | Yes | [docs](https://freedom24.com/tradernet-api) |
| <img src="assets/icons/FIO.png" width="64" height="64" alt="Fio banka">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Fio banka | `FIO` | Internetbanking API token (account monitoring) | Yes | [docs](https://www.fio.cz/bankovni-sluzby/api-bankovnictvi) |
| <img src="assets/icons/INDEXA.png" width="64" height="64" alt="Indexa Capital">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Indexa Capital | `INDEXA` | Read-only personal token (GET only) | Yes | [docs](https://indexacapital.com/en/api-rest-v1) |

### Global / multi-region (2)

| | Broker | Id | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/TIGER.png" width="64" height="64" alt="Tiger Brokers">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Tiger Brokers | `TIGER` | OAuth client credentials + Tiger UID | Yes | [docs](https://enterprise-docs.itigerup.com/reference/overview) |
| <img src="assets/icons/OANDA.png" width="64" height="64" alt="OANDA">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | OANDA | `OANDA` | Personal API token | Yes | [docs](https://developer.oanda.com/rest-live-v20/introduction/) |

### Global crypto exchanges (28) — checked list in [docs/BROKER-CHECK-SHEET.md](docs/BROKER-CHECK-SHEET.md)

| | Broker | Id | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/BINANCE.png" width="64" height="64" alt="Binance">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Binance | `BINANCE` | API key + secret | Yes | [docs](https://developers.binance.com/en/docs/products/spot/rest-api) |
| <img src="assets/icons/COINBASE.png" width="64" height="64" alt="Coinbase">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Coinbase | `COINBASE` | API key name + private key | Yes | [docs](https://docs.cdp.coinbase.com/) |
| <img src="assets/icons/KRAKEN.png" width="64" height="64" alt="Kraken">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Kraken | `KRAKEN` | API key + private key | Yes | [docs](https://docs.kraken.com/exchange/guides/rest/api-keys) |
| <img src="assets/icons/OKX.png" width="64" height="64" alt="OKX">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | OKX | `OKX` | API key + secret + passphrase | Yes | [docs](https://www.okx.com/docs-v5/en/) |
| <img src="assets/icons/BYBIT.png" width="64" height="64" alt="Bybit">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Bybit | `BYBIT` | API key + secret | Yes | [docs](https://bybit-exchange.github.io/docs/v5/intro) |
| <img src="assets/icons/BITFLYER.png" width="64" height="64" alt="bitFlyer">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | bitFlyer | `BITFLYER` | API key + secret | Yes | [docs](https://lightning.bitflyer.com/docs) |
| <img src="assets/icons/GEMINI.png" width="64" height="64" alt="Gemini">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Gemini | `GEMINI` | API key + secret | Yes | [docs](https://docs.gemini.com/rest-api/) |
| <img src="assets/icons/BTC_MARKETS.png" width="64" height="64" alt="BTC Markets">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | BTC Markets | `BTC_MARKETS` | API key + secret | Yes | [docs](https://docs.btcmarkets.net/) |
| <img src="assets/icons/BITSTAMP.png" width="64" height="64" alt="Bitstamp">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Bitstamp | `BITSTAMP` | API key + secret | Yes | [docs](https://www.bitstamp.net/api/) |
| <img src="assets/icons/BITFINEX.png" width="64" height="64" alt="Bitfinex">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Bitfinex | `BITFINEX` | API key + secret | Yes | [docs](https://docs.bitfinex.com/docs) |
| <img src="assets/icons/KUCOIN.png" width="64" height="64" alt="KuCoin">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | KuCoin | `KUCOIN` | API key + secret + passphrase | Yes | [docs](https://www.kucoin.com/docs/beginners/introduction) |
| <img src="assets/icons/GATEIO.png" width="64" height="64" alt="Gate.io">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Gate.io | `GATEIO` | API key + secret | Yes | [docs](https://www.gate.io/docs/developers/apiv4/en/) |
| <img src="assets/icons/CRYPTO_COM.png" width="64" height="64" alt="Crypto.com Exchange">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Crypto.com Exchange | `CRYPTO_COM` | API key + secret | Yes | [docs](https://exchange-docs.crypto.com/exchange/v1/rest-ws/index.html) |
| <img src="assets/icons/BITGET.png" width="64" height="64" alt="Bitget">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Bitget | `BITGET` | API key + secret + passphrase | Yes | [docs](https://www.bitget.com/api-doc/common/intro) |
| <img src="assets/icons/MEXC.png" width="64" height="64" alt="MEXC">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | MEXC | `MEXC` | API key + secret | Yes | [docs](https://www.mexc.com/api-docs/spot-v3/overview) |
| <img src="assets/icons/HTX.png" width="64" height="64" alt="HTX">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | HTX | `HTX` | API key + secret | Yes | [docs](https://www.htx.com/en-us/opend/newApiPages/) |
| <img src="assets/icons/UPBIT.png" width="64" height="64" alt="Upbit">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Upbit | `UPBIT` | API key + secret (JWT) | Yes | [docs](https://docs.upbit.com/) |
| <img src="assets/icons/BITHUMB.png" width="64" height="64" alt="Bithumb">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Bithumb | `BITHUMB` | API key + secret (JWT) | Yes | [docs](https://apidocs.bithumb.com/) |
| <img src="assets/icons/COINONE.png" width="64" height="64" alt="Coinone">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Coinone | `COINONE` | API key + secret | Yes | [docs](https://docs.coinone.co.kr/) |
| <img src="assets/icons/KORBIT.png" width="64" height="64" alt="Korbit">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Korbit (Digital X) | `KORBIT` | API key + secret (HMAC-SHA256) | Yes | [docs](https://docs.korbit.co.kr/) |
| <img src="assets/icons/COINCHECK.png" width="64" height="64" alt="Coincheck">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Coincheck | `COINCHECK` | API key + secret | Yes | [docs](https://coincheck.com/documents/exchange/api) |
| <img src="assets/icons/BACKPACK.png" width="64" height="64" alt="Backpack">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Backpack Exchange | `BACKPACK` | API key + Ed25519 secret | Yes | [docs](https://docs.backpack.exchange/) |
| <img src="assets/icons/DERIBIT.png" width="64" height="64" alt="Deribit">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Deribit | `DERIBIT` | OAuth2 client credentials (read scopes) | Yes | [docs](https://docs.deribit.com/) |
| <img src="assets/icons/BITMART.png" width="64" height="64" alt="BitMart">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | BitMart | `BITMART` | API key + secret + optional memo | Yes | [docs](https://developer-pro.bitmart.com/en/) |
| <img src="assets/icons/LBANK.png" width="64" height="64" alt="LBank">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | LBank | `LBANK` | API key + secret | Yes | [docs](https://www.lbank.com/apidocs/guides/integration) |
| <img src="assets/icons/XT.png" width="64" height="64" alt="XT">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | XT | `XT` | API key + secret | Yes | [docs](https://doc.xt.com/) |
| <img src="assets/icons/PHEMEX.png" width="64" height="64" alt="Phemex">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Phemex | `PHEMEX` | API key + secret | Yes | [docs](https://phemex-docs.github.io/) |
| <img src="assets/icons/INDEPENDENT_RESERVE.png" width="64" height="64" alt="Independent Reserve">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Independent Reserve | `INDEPENDENT_RESERVE` | API key + secret | Yes | [docs](https://www.independentreserve.com/API) |

Some exchanges require a symbol or currency for history queries: MEXC, HTX, Korbit, Phemex and XT use the optional `symbol` credential, Coinone uses optional `quoteCurrency` and `targetCurrency` for completed orders, and Phemex uses optional `currency` for the contract account. Without the optional field, `getTransactions` for symbol-scoped endpoints returns an empty list. All crypto connectors are read-only and never call order endpoints. Batch 3 notes: `FREEDOM` and `INDEXA` return an empty transaction list because their official docs publish no transaction-history endpoint or schema; `FIO` is a bank-account API, so it returns no securities positions. `PUBLIC` balances use the reported portfolio `cash`, `buyingPower`, position value sum and `totalAccountValue`; `tastytrade` uses the OAuth2 `refresh_token` grant with a personal app and the `read` scope. Batch 4 notes: `DHAN` reads `/holdings`, `/positions`, `/fundlimit` and `/ledger`; `FYERS` reads `/profile`, `/funds`, `/holdings` and `/positions` and returns an empty transaction list because the ledger request shape is not stated on its public page; `TRADEJINI` reads `/api/oms/limits`, `/holdings` and `/positions` and returns an empty transaction list because trades report a time of day without a date; `BITBANK` reads `/user/assets` and `/user/spot/trade_history`; `GMOCOIN` reads `/v1/account/assets` and `/v1/latestExecutions`. Checked lists are in [docs/BROKER-CHECK-SHEET.md](docs/BROKER-CHECK-SHEET.md).

### India (6)

| | Broker | Id | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/UPSTOX.png" width="64" height="64" alt="Upstox">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Upstox | `UPSTOX` | OAuth access token | Yes | [docs](https://upstox.com/developer/api-documentation/) |
| <img src="assets/icons/ZERODHA.png" width="64" height="64" alt="Zerodha">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Zerodha | `ZERODHA` | API key + access token | Yes | [docs](https://kite.trade/docs/connect/v3/) |
| <img src="assets/icons/ANGEL_ONE.png" width="64" height="64" alt="Angel One">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Angel One | `ANGEL_ONE` | SmartAPI key + client login (password and TOTP) | Yes | [docs](https://smartapi.angelone.in/docs) |
| <img src="assets/icons/DHAN.png" width="64" height="64" alt="Dhan">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Dhan | `DHAN` | Self-serve access token from web.dhan.co | Yes | [docs](https://dhanhq.co/docs/v2/) |
| <img src="assets/icons/FYERS.png" width="64" height="64" alt="FYERS">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | FYERS | `FYERS` | Individual app id + daily access token | Yes | [docs](https://fyers.in/api-docs/v3/api/) |
| <img src="assets/icons/TRADEJINI.png" width="64" height="64" alt="Tradejini">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Tradejini | `TRADEJINI` | Individual app key + access token (static IP whitelist) | Yes | [docs](https://developer.tradejini.com/docs) |

### Asia-Pacific (3)

| | Broker | Id | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/KIWOOM.png" width="64" height="64" alt="Kiwoom Securities">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Kiwoom Securities | `KIWOOM` | App key + secret (OAuth token) | Yes | [docs](https://openapi.kiwoom.com/guide/apiguide?dummyVal=0) |
| <img src="assets/icons/BITBANK.png" width="64" height="64" alt="bitbank">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | bitbank (Japan) | `BITBANK` | API key + secret (HMAC-SHA256) | Yes | [docs](https://github.com/bitbankinc/bitbank-api-docs/blob/master/rest-api.md) |
| <img src="assets/icons/GMOCOIN.png" width="64" height="64" alt="GMO Coin">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | GMO Coin (Japan) | `GMOCOIN` | API key + secret (HMAC-SHA256) | Yes | [docs](https://api.coin.z.com/docs/en) |

### Brazil / South America (2)

| | Broker | Id | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/CLEAR.png" width="64" height="64" alt="Clear (XP)">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Clear (XP) | `CLEAR` | API key + secret + RSA private key (request body signing) | Yes | [docs](https://devs.clear.com.br/) |
| <img src="assets/icons/PPI.png" width="64" height="64" alt="PPI">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | PPI (Portfolio Personal Inversiones) | `PPI` | API key + secret + client credentials (Bearer token) | Yes | [docs](https://itatppi.github.io/ppi-official-api-docs/api/documentacionRest/) |

The Clear connector uses the official Smart Trader API (https://devs.clear.com.br/). It reads B3
variable income custody positions and average cost, guarantees (collateral) and order history.
Every REST request is signed with the customer's RSA private key (`BODY_SIGNATURE`, RSA-SHA256,
PKCS#1 v1.5, base64). It does not implement or call any order sending, replacement or cancellation
endpoint. The API has no cash balance or market price endpoint, so `cash` is `'0'`, `price` and
`marketValue` are `null`, and `buyingPower` maps `AvailableCollateral` per module; each of these
fields carries a `fieldNotes` explanation. Live testing needs a funded Clear account and the
customer's own keys from the Clear portal (https://portal.clear.com.br/smart-trader-api).

### Demo (1)

| | Broker | Id | Auth |
| --- | --- | --- | --- |
| <img src="assets/icons/DEMO.png" width="64" height="64" alt="Demo">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Demo | `DEMO` | none |

### Batches 3 and 4

The check sheet records every India and Asia-Pacific name checked on day 4 (37 and 40 names). Built connectors: `DHAN`, `FYERS`, `TRADEJINI`, `BITBANK`, `GMOCOIN`. Blocked names stay out of the code until their access is self-serve.

### Day 5 additions (8)

| | Broker | Id | Region | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/POCKETFUL.png" width="64" height="64" alt="Pocketful">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Pocketful | `POCKETFUL` | India | API portal access token + client id | Yes | [docs](https://api.pocketful.in/) |
| <img src="assets/icons/LUNO.png" width="64" height="64" alt="Luno">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Luno | `LUNO` | South Africa / global | API key + secret (Basic auth) | Yes | [docs](https://www.luno.com/developers/api) |
| <img src="assets/icons/BITSO.png" width="64" height="64" alt="Bitso">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Bitso | `BITSO` | Mexico / LatAm | API key + secret (HMAC-SHA256) | Yes | [docs](https://docs.bitso.com/bitso-api/docs/get-account-balance) |
| <img src="assets/icons/PARIBU.png" width="64" height="64" alt="Paribu">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Paribu | `PARIBU` | Turkey | API key + secret (HMAC-SHA256) | Yes | [docs](https://docs.paribu.com/api/getting-started/obtaining-api-keys) |
| <img src="assets/icons/COINDCX.png" width="64" height="64" alt="CoinDCX">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | CoinDCX | `COINDCX` | India | API key + secret (HMAC-SHA256) | Yes | [docs](https://docs.coindcx.com/) |
| <img src="assets/icons/BTCTURK.png" width="64" height="64" alt="BtcTurk">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | BtcTurk | `BTCTURK` | Turkey | API key + base64 secret (HMAC-SHA256) | Yes | [docs](https://global.btcturk.com/apidoc/general-information) |
| <img src="assets/icons/VALR.png" width="64" height="64" alt="VALR">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | VALR | `VALR` | South Africa | API key + secret (HMAC-SHA512) | Yes | [docs](https://docs.valr.com/) |
| <img src="assets/icons/COINSPOT.png" width="64" height="64" alt="CoinSpot">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | CoinSpot | `COINSPOT` | Australia | Read-only API key + secret (HMAC-SHA512) | Yes | [docs](https://www.coinspot.com.au/v2/api) |

Day 5 notes: `POCKETFUL` reads `/api/v2/funds/view`, `/api/v1/holdings`, `/api/v1/positions` and `/api/v1/trades`; `LUNO` uses Basic auth on `/api/1/balance` and `/api/1/transactions`; `BITSO` signs `/api/v3/balance/` and `/api/v3/user_trades/`; `PARIBU` reads `/user/assets` and `/trades/history`; `COINDCX` posts signed JSON to `/exchange/v1/users/balances` and `/exchange/v1/orders/trade_history`; `BTCTURK` reads `/api/v1/users/balances` and `/api/v1/users/transactions/trade`; `VALR` reads `/v1/account/balances` and returns an empty transaction list because the public page does not show the account trade-history schema; `COINSPOT` posts to read-only `/my/balances` and `/my/transactions`.

### Day 6 additions (12)

| | Broker | Id | Region | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/BITPANDA.png" width="64" height="64" alt="Bitpanda">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Bitpanda | `BITPANDA` | Austria / Europe | API key (`x-api-key`) | Yes | [docs](https://docs.public.bitpanda.com/) |
| <img src="assets/icons/REVOLUTX.png" width="64" height="64" alt="Revolut X">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Revolut X | `REVOLUTX` | UK / Europe | API key + Ed25519 key pair | Yes | [docs](https://developer.revolut.com/docs/guides/crypto-exchange/get-started/create-an-api-key) |
| <img src="assets/icons/ROBINHOOD_CRYPTO.png" width="64" height="64" alt="Robinhood Crypto">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Robinhood Crypto | `ROBINHOOD_CRYPTO` | United States | API key + Ed25519 key pair | Yes | [docs](https://docs.robinhood.com/crypto/trading) |
| <img src="assets/icons/MERCADO_BITCOIN.png" width="64" height="64" alt="Mercado Bitcoin">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Mercado Bitcoin | `MERCADO_BITCOIN` | Brazil / LatAm | API key id + secret (OAuth2 client credentials) | Yes | [docs](https://api.mercadobitcoin.net/api/v4/docs) |
| <img src="assets/icons/BITVAVO.png" width="64" height="64" alt="Bitvavo">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Bitvavo | `BITVAVO` | Netherlands / Europe | API key + secret (HMAC-SHA256) | Yes | [docs](https://docs.bitvavo.com/docs/rest-api/introduction) |
| <img src="assets/icons/STOXKART.png" width="64" height="64" alt="Stoxkart">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Stoxkart | `STOXKART` | India | API key + access token (or req token exchange) | Yes | [docs](https://developers.stoxkart.com/api-documentation) |
| <img src="assets/icons/SMC.png" width="64" height="64" alt="SMC Global">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | SMC Global (ACE) | `SMC` | India | API key + access token (or req token exchange) | Yes | [docs](https://smcaceapi.smctradeonline.com/api-documentation) |
| <img src="assets/icons/TRADESMART.png" width="64" height="64" alt="TradeSmart">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | TradeSmart | `TRADESMART` | India | App key + app secret + user id + OAuth access token | Yes | [docs](https://apidocs.tradesmartonline.in/v2) |
| <img src="assets/icons/FUTURA.png" width="64" height="64" alt="Futura Broker">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Futura Broker | `FUTURA` | Brazil / LatAm | Read-only bearer token | No (API is read-only) | [docs](https://developers.futurabroker.com/en/docs/api) |
| <img src="assets/icons/HITBTC.png" width="64" height="64" alt="HitBTC">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | HitBTC | `HITBTC` | Global | API key + secret (Basic auth) | Yes | [docs](https://api.hitbtc.com/) |
| <img src="assets/icons/COINMATE.png" width="64" height="64" alt="Coinmate">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Coinmate | `COINMATE` | Europe (Czechia) | Client id + public key + private key (HMAC-SHA256) | Yes | [docs](https://docs.coinmate.io/) |
| <img src="assets/icons/COINEX.png" width="64" height="64" alt="CoinEx">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | CoinEx | `COINEX` | Global | API key + secret (HMAC-SHA256) | Yes | [docs](https://docs.coinex.com/api/v2) |

### Day 8 additions (6)

| | Broker | Id | Region | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/BITMEX.png" width="64" height="64" alt="BitMEX">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | BitMEX | `BITMEX` | Global (Seychelles) | API key + secret (HMAC-SHA256) | Yes | [docs](https://docs.bitmex.com/api-explorer/bitmex-api) |
| <img src="assets/icons/DELTA.png" width="64" height="64" alt="Delta Exchange">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Delta Exchange | `DELTA` | India / global | API key + secret (HMAC-SHA256) | Yes | [docs](https://docs.delta.exchange/) |
| <img src="assets/icons/NOVADAX.png" width="64" height="64" alt="NovaDAX">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | NovaDAX | `NOVADAX` | Brazil | API key + secret (HMAC-SHA256) | Yes | [docs](https://doc.novadax.com/en-US) |
| <img src="assets/icons/MAX.png" width="64" height="64" alt="MAX Exchange">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | MAX Exchange | `MAX` | Taiwan | API key + secret (HMAC-SHA256) | Yes | [docs](https://max.maicoin.com/documents/api) |
| <img src="assets/icons/ICRYPEX.png" width="64" height="64" alt="ICRYPEX">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | ICRYPEX | `ICRYPEX` | Turkey | API key + secret (HMAC-SHA256) | Yes | [docs](https://github.com/icrypex-com/apidoc) |
| <img src="assets/icons/ZAIF.png" width="64" height="64" alt="Zaif">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Zaif | `ZAIF` | Japan | API key + secret (HMAC-SHA512) | Yes | [docs](https://zaif-api-document.readthedocs.io/ja/latest/TradingAPI.html) |

Day 8 notes: `BITMEX` signs `api-key` / `api-expires` / `api-signature` and reads `/api/v1/user/margin`, `/api/v1/position` and `/api/v1/user/walletHistory` (XBt satoshis are converted to BTC); `DELTA` signs `api-key` / `timestamp` / `signature` and reads `/v2/wallet/balances`, `/v2/positions/margined` and `/v2/wallet/transactions`; `NOVADAX` signs `X-Nova-*` headers and reads `/v1/account/getBalance` and `/v1/orders/fills`; `MAX` signs base64 `X-MAX-PAYLOAD` with `X-MAX-SIGNATURE` and reads `/api/v3/wallet/spot/accounts`, `/trades`, `/deposits` and `/withdrawals`; `ICRYPEX` signs base64 `ICX-SIGN` with `ICX-TS` and reads `/sapi/v1/wallet` and `/sapi/v1/trades`; `ZAIF` posts the signed form (`key` / `sign` headers) to `/tapi` with `get_info` and `trade_history`.

### Day 7 additions (9)

| | Broker | Id | Region | Auth | Write access | Docs |
| --- | --- | --- | --- | --- | --- | --- |
| <img src="assets/icons/WHITEBIT.png" width="64" height="64" alt="WhiteBIT">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | WhiteBIT | `WHITEBIT` | Europe / global | API key + secret (HMAC-SHA512) | Yes | [docs](https://docs.whitebit.com/api-reference/authentication) |
| <img src="assets/icons/BITKUB.png" width="64" height="64" alt="Bitkub">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Bitkub | `BITKUB` | Thailand | API key + secret (HMAC-SHA256) | Yes | [docs](https://github.com/bitkub/bitkub-official-api-docs/blob/master/rest-v4.md) |
| <img src="assets/icons/ALTCOINTRADER.png" width="64" height="64" alt="AltCoinTrader">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | AltCoinTrader | `ALTCOINTRADER` | South Africa | API key + secret (HMAC-SHA256) | Yes | [docs](https://docs.altcointrader.co.za/) |
| <img src="assets/icons/SWYFTX.png" width="64" height="64" alt="Swyftx">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Swyftx | `SWYFTX` | Australia | API key exchanged for a JWT | Yes | [docs](https://docs.swyftx.com.au/) |
| <img src="assets/icons/FIVEWEST.png" width="64" height="64" alt="FiveWest">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | FiveWest | `FIVEWEST` | South Africa | API key + secret exchanged for a bearer token | Yes | [docs](https://docs.fivewest.co.za/api-authentication/authentication) |
| <img src="assets/icons/PIONEX.png" width="64" height="64" alt="Pionex">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Pionex | `PIONEX` | Global | API key + secret (HMAC-SHA256) | Yes | [docs](https://www.pionex.com/docs/api-docs/trade-api/general-info/authentication) |
| <img src="assets/icons/TOOBIT.png" width="64" height="64" alt="Toobit">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Toobit | `TOOBIT` | Global | API key + secret (HMAC-SHA256) | Yes | [docs](https://api-docs.toobit.com/api/basic-information.html) |
| <img src="assets/icons/HASHKEY.png" width="64" height="64" alt="HashKey Exchange">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | HashKey Exchange | `HASHKEY` | Hong Kong | API key + secret (HMAC-SHA256, read-only key) | Yes | [docs](https://docs.hashkey.com/glb/en/restapi/get-started) |
| <img src="assets/icons/CEXIO.png" width="64" height="64" alt="CEX.IO">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | CEX.IO | `CEXIO` | Global | API key + secret + username (HMAC-SHA256) | Yes | [docs](https://cex.io/rest-api) |

Day 7 notes: `WHITEBIT` posts signed JSON to `/api/v4/main-account/balance` and `/api/v4/main-account/history`; `BITKUB` reads `/api/v4/wallet/balances`, `/api/v4/crypto/deposits` and `/api/v4/crypto/withdraws`; `ALTCOINTRADER` reads `/balances` and `/trades` with its documented `X-API-KEY` / `X-TIMESTAMP` / `X-SIGNATURE` headers; `SWYFTX` exchanges the API key at `/auth/refresh/` for a JWT and reads `/user/balance/`, `/history/deposit/` and `/history/withdraw/` (balance rows carry a numeric assetId); `FIVEWEST` exchanges the key at `/profile/api/v1/auth/token` and reads `/wallet/api/v1/balance`, `/deposits` and `/withdrawal_request`; `PIONEX` reads `/api/v1/account/balances` and `/api/v1/trade/fills` (fills need the optional `symbol` credential); `TOOBIT` reads `/api/v1/futures/balance`, `/api/v1/futures/positions` and `/api/v2/account/balance-flow`; `HASHKEY` reads `/api/v1/account` and `/api/v1/account/trades`; `CEXIO` posts the legacy signed form to `/balance/` and `/get_my_transaction_history/`.

Day 6 notes: `BITPANDA` reads `/v1/portfolio` and `/v1/operations` with read scopes; `REVOLUTX` signs `X-Revx-*` headers with Ed25519 and reads `/api/1.0/balances` and `/api/1.0/transactions`; `ROBINHOOD_CRYPTO` accepts a PEM Ed25519 key or base64 seed and reads `/api/v2/crypto/trading/accounts/`, `/holdings/` and `/orders/`; `MERCADO_BITCOIN` exchanges API key credentials at `/oauth2/token` and reads `/api/v4/accounts` and `/api/v4/accounts/{id}/balances` (its public docs publish no private transaction-history schema, so `getTransactions` returns `[]`); `BITVAVO` signs `Bitvavo-Access-*` headers and reads `/v2/balance` and `/v2/account/history`; `STOXKART`, `SMC` and `TRADESMART` follow the documented Indian portal flows; `FUTURA` reads `/account/balance` and `/trades` and has no open-position endpoint; `HITBTC` reads `/api/3/wallet/balance` and `/api/3/spot/history/trade`; `COINMATE` reads `/api/balances` and `/api/transactionHistory`; `COINEX` reads `/v2/assets/spot/balance`, `/v2/assets/deposit-history` and `/v2/assets/withdraw`.

### Brokers held back

The earlier draft of this repository listed 153 connectors. A connector audit found that only the
brokers above have a verified, official, documented, read-only API and a working connector.
The remaining entries were placeholder stubs (some with fixed `0`/`[]` responses and invented
endpoints) and were removed. Do not add a broker back until its official documentation and a
passing mocked test exist. Clear itself was previously an empty stub and is now implemented.

## Add a broker

1. Confirm the broker has an official, documented, read-only API that issues the customer their
   own keys or OAuth token. No scraping, no unofficial portals, no reverse-engineered private
   endpoints. Do not add order endpoints or order sending.
2. Create `src/connectors/<id>/index.ts` with a class that implements `Connector`:
   - `metadata` with `id`, `name`, `version`, `authType`, `capabilities: { read: true, write: false }`,
     `documentationUrl` and `icon: 'assets/icons/<ID>.png'`.
   - `connect` validates and normalises credentials (never logs them).
   - Read methods call `requestJson(http, request, BROKER_ID, sensitiveValues)` and map responses
     with the helpers in `src/connectors/util.ts`. Use `notes()` for derived or missing fields.
3. Add `test/<id>.test.ts` using `MockHttpClient` and `jsonBody` from `test/helpers.ts`. Cover
   metadata, connect validation, each read method, auth/permission/rate-limit errors and that
   credentials never leak into errors.
4. Add a 64x64 PNG logo at `assets/icons/<ID>.png` (official site favicon or logo; a monogram
   only when the broker has no obtainable logo).
5. Register the connector in `src/connectors/index.ts`, export it from `src/index.ts`, and add a
   row to the supported-broker table above under its region.
6. Run `npm test` and `npm run typecheck`.

## Tests, build and licence

```bash
npm install          # runs prepare -> build
npm test             # builds and runs node --test dist/test/*.test.js
npm run typecheck
npm run example      # key-free DEMO sync
```

The package is [MIT licensed](LICENSE). No credentials, user data or internal URLs are committed.
