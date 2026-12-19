# OpenBroker

OpenBroker is a reusable, read-only broker connector library for Node.js and TypeScript. A host app connects a user's broker accounts with the user's own API keys or OAuth tokens. It then returns one normalized model for accounts, balances, positions and transactions. The host app does not need broker-specific code. OpenBroker does not place orders.

It is the start of a replacement for a hosted brokerage aggregator. Today it ships 153 read-only connectors across the United States, Canada, the United Kingdom, Europe, India, Asia-Pacific, Latin America and global crypto exchanges, plus a key-free `DEMO` connector. It reads accounts, balances, positions, transactions and (where the broker exposes them) orders. Write access is not implemented.

> **Unofficial project.** OpenBroker is not affiliated with, endorsed by, or sponsored by Alpaca, Trading 212, eToro, or any other broker. All trademarks belong to their owners.

## What it does

- **One connector interface.** Every broker implements `connect`, `listAccounts`, `getBalances`, `getPositions`, `getTransactions` and `disconnect`. Brokers that expose orders also implement `getOrders`.
- **One normalized model.** Accounts, balances, positions, transactions and orders use decimal strings, ISO currencies and ISO timestamps. Fields a broker cannot supply are `null` and explained in `fieldNotes`.
- **One broker registry.** A host calls `openbroker.connect('TRADING212', userId, keys)` and `openbroker.sync(userId)`. Adding a broker adds one folder under `src/connectors/` and one line in the registry.
- **Host-owned storage.** The host supplies a `StorageAdapter`. No database is shipped.
- **Encrypted credentials.** Keys are encrypted per user with AES-256-GCM before storage. They are never logged, and broker error messages are redacted.
- **Key-free demo.** The `DEMO` connector runs the whole flow with no broker account.

## Install

The package is not published on npm yet. Install it from GitHub (the repo is private, so the account needs access):

```bash
npm install github:jasonplumb/openbroker
```

After an npm release:

```bash
npm install openbroker
```

To work on the library itself:

```bash
git clone https://github.com/jasonplumb/openbroker.git
cd openbroker
npm install
npm test
npm run example
```

## Quick start

This script needs no broker keys. It connects the demo connector, syncs both demo accounts and prints normalized data.

```js
import { createOpenBroker, generateEncryptionKey, MemoryStorage } from 'openbroker';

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

Connect a real broker with the user's own key:

```js
await openbroker.connect('TRADING212', userId, {
  apiKey: process.env.T212_API_KEY,
  apiSecret: process.env.T212_API_SECRET,
  accountType: 'invest', // or 'isa'
});

await openbroker.connect('ETORO', userId, {
  apiKey: process.env.ETORO_API_KEY, // x-api-key
  userKey: process.env.ETORO_USER_KEY, // x-user-key
});

await openbroker.connect('ALPACA', userId, {
  apiKey: process.env.ALPACA_API_KEY,
  apiSecret: process.env.ALPACA_API_SECRET,
  environment: 'live', // or 'paper' for paper keys
});

await openbroker.connect('INTERACTIVE_BROKERS', userId, {
  token: process.env.IBKR_FLEX_TOKEN,
  queryId: process.env.IBKR_FLEX_QUERY_ID,
});

await openbroker.connect('QUESTRADE', userId, {
  refreshToken: process.env.QUESTRADE_REFRESH_TOKEN,
  // or: accessToken: '...', apiServer: 'https://api01.iq.questrade.com/'
});

await openbroker.connect('COINBASE', userId, {
  apiKeyName: process.env.COINBASE_API_KEY_NAME,
  privateKey: process.env.COINBASE_PRIVATE_KEY,
});

await openbroker.connect('MOOMOO', userId, { accessToken: process.env.MOOMOO_ACCESS_TOKEN });

await openbroker.connect('BINANCE', userId, {
  apiKey: process.env.BINANCE_API_KEY,
  apiSecret: process.env.BINANCE_API_SECRET,
  symbols: 'BTCUSDT,ETHUSDT', // optional, used for trade/order history
});

await openbroker.connect('KRAKEN', userId, {
  apiKey: process.env.KRAKEN_API_KEY,
  apiSecret: process.env.KRAKEN_API_SECRET, // base64 private key from Kraken
});

await openbroker.connect('TRADESTATION', userId, {
  accessToken: process.env.TRADESTATION_ACCESS_TOKEN,
  environment: 'live', // or 'sim' for TradeStation Simulated Trading
});

await openbroker.connect('TRADIER', userId, {
  accessToken: process.env.TRADIER_ACCESS_TOKEN,
  environment: 'live', // or 'sandbox'
});

await openbroker.connect('UPSTOX', userId, { accessToken: process.env.UPSTOX_ACCESS_TOKEN });

await openbroker.connect('WEBULL', userId, {
  appKey: process.env.WEBULL_APP_KEY,
  appSecret: process.env.WEBULL_APP_SECRET,
  accessToken: process.env.WEBULL_ACCESS_TOKEN,
  environment: 'live', // or 'sandbox'
});

await openbroker.connect('ZERODHA', userId, {
  apiKey: process.env.ZERODHA_API_KEY,
  accessToken: process.env.ZERODHA_ACCESS_TOKEN,
});
```

A runnable version of the demo is in [`examples/demo-sync.ts`](examples/demo-sync.ts). Run it with `npm run example`. Set `ALPACA_API_KEY` and `ALPACA_API_SECRET` (and optionally `ALPACA_ENVIRONMENT=paper`) to include a real Alpaca account in that sync.

## Supported brokers

OpenBroker ships **153 connectors** (including a key-free `DEMO` connector). Each broker below has a connector in `src/connectors/` and an icon in `assets/icons/`. Connectors are read-only: they never place orders.

**Write access column.** This column states whether that broker's *official API* allows write access to place or change orders. `Yes` means the official API supports placing or amending orders, even though OpenBroker connectors stay read-only today and never use that capability. `No` means the official API is read-only, has no documented order-placement endpoint, or write access could not be verified from official documentation. OpenBroker itself remains read-only: no connector places or changes orders.

### United States & Canada (9)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/ALPACA.png) | Alpaca | `ALPACA` | Yes |
| ![icon](assets/icons/INTERACTIVE_BROKERS.png) | Interactive Brokers | `INTERACTIVE_BROKERS` | Yes |
| ![icon](assets/icons/MOOMOO.png) | moomoo | `MOOMOO` | Yes |
| ![icon](assets/icons/PUBLIC.png) | Public | `PUBLIC` | Yes |
| ![icon](assets/icons/QUESTRADE.png) | Questrade | `QUESTRADE` | Yes |
| ![icon](assets/icons/TRADESTATION.png) | TradeStation | `TRADESTATION` | Yes |
| ![icon](assets/icons/TRADIER.png) | Tradier | `TRADIER` | Yes |
| ![icon](assets/icons/WEBULL.png) | Webull | `WEBULL` | Yes |
| ![icon](assets/icons/NDAX.png) | NDAX | `NDAX` | Yes |

### United Kingdom & Europe (7)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/CAPITAL_COM.png) | Capital.com | `CAPITAL_COM` | Yes |
| ![icon](assets/icons/FIO.png) | Fio banka | `FIO` | No |
| ![icon](assets/icons/FREEDOM.png) | Freedom Broker | `FREEDOM` | Yes |
| ![icon](assets/icons/INDEXA.png) | Indexa Capital | `INDEXA` | No |
| ![icon](assets/icons/KUZEY.png) | Kuzey Menkul | `KUZEY` | Yes |
| ![icon](assets/icons/TRADING212.png) | Trading 212 | `TRADING212` | Yes |
| ![icon](assets/icons/COMDIRECT.png) | comdirect | `COMDIRECT` | Yes |

### Global / multi-region (6)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/ETORO.png) | eToro | `ETORO` | Yes |
| ![icon](assets/icons/IG.png) | IG | `IG` | Yes |
| ![icon](assets/icons/OANDA.png) | OANDA | `OANDA` | Yes |
| ![icon](assets/icons/TIGER.png) | Tiger Brokers | `TIGER` | Yes |
| ![icon](assets/icons/SAXO.png) | Saxo Bank | `SAXO` | Yes |
| ![icon](assets/icons/EXNESS.png) | Exness | `EXNESS` | Yes |

### India (35)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/ALICEBLUE.png) | Alice Blue | `ALICEBLUE` | Yes |
| ![icon](assets/icons/ANGEL_ONE.png) | Angel One | `ANGEL_ONE` | Yes |
| ![icon](assets/icons/DHAN.png) | Dhan | `DHAN` | Yes |
| ![icon](assets/icons/ESPRESSO.png) | Espresso | `ESPRESSO` | Yes |
| ![icon](assets/icons/FIVEPAISA.png) | 5paisa | `FIVEPAISA` | Yes |
| ![icon](assets/icons/FLATTRADE.png) | Flattrade | `FLATTRADE` | Yes |
| ![icon](assets/icons/FYERS.png) | Fyers | `FYERS` | Yes |
| ![icon](assets/icons/ICICI_DIRECT.png) | ICICI Direct | `ICICI_DIRECT` | Yes |
| ![icon](assets/icons/IIFL.png) | IIFL Securities | `IIFL` | Yes |
| ![icon](assets/icons/INDMONEY.png) | INDmoney | `INDMONEY` | Yes |
| ![icon](assets/icons/JMFINANCIAL.png) | JM Financial | `JMFINANCIAL` | Yes |
| ![icon](assets/icons/KOTAK.png) | Kotak Securities | `KOTAK` | Yes |
| ![icon](assets/icons/MOTILAL_OSWAL.png) | Motilal Oswal | `MOTILAL_OSWAL` | Yes |
| ![icon](assets/icons/MSTOCK.png) | m.Stock (Mirae Asset) | `MSTOCK` | Yes |
| ![icon](assets/icons/NUBRA.png) | Nubra | `NUBRA` | Yes |
| ![icon](assets/icons/NUVAMA.png) | Nuvama Wealth | `NUVAMA` | Yes |
| ![icon](assets/icons/PAYTM_MONEY.png) | Paytm Money | `PAYTM_MONEY` | Yes |
| ![icon](assets/icons/PLCAPITAL.png) | PL Capital | `PLCAPITAL` | Yes |
| ![icon](assets/icons/RUPEEZY.png) | Rupeezy | `RUPEEZY` | Yes |
| ![icon](assets/icons/SAHI.png) | Sahi | `SAHI` | Yes |
| ![icon](assets/icons/SAMCO.png) | SAMCO Securities | `SAMCO` | Yes |
| ![icon](assets/icons/SHAREKHAN.png) | Sharekhan | `SHAREKHAN` | Yes |
| ![icon](assets/icons/SHOONYA.png) | Shoonya (Finvasia) | `SHOONYA` | Yes |
| ![icon](assets/icons/TRADEJINI.png) | Tradejini | `TRADEJINI` | Yes |
| ![icon](assets/icons/UPSTOX.png) | Upstox | `UPSTOX` | Yes |
| ![icon](assets/icons/VENTURA.png) | Ventura Securities | `VENTURA` | Yes |
| ![icon](assets/icons/ZERODHA.png) | Zerodha | `ZERODHA` | Yes |
| ![icon](assets/icons/GROWW.png) | Groww | `GROWW` | Yes |
| ![icon](assets/icons/ZEBU.png) | Zebu (MYNT) | `ZEBU` | Yes |
| ![icon](assets/icons/BIGUL.png) | Bigul | `BIGUL` | Yes |
| ![icon](assets/icons/FIRSTOCK.png) | Firstock | `FIRSTOCK` | Yes |
| ![icon](assets/icons/POCKETFUL.png) | Pocketful | `POCKETFUL` | Yes |
| ![icon](assets/icons/DEFINEDGE.png) | Definedge Securities | `DEFINEDGE` | Yes |
| ![icon](assets/icons/INDIRA.png) | Indira Securities | `INDIRA` | Yes |
| ![icon](assets/icons/NIRMAL_BANG.png) | Nirmal Bang | `NIRMAL_BANG` | Yes |

### Asia-Pacific (12)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/DB_SECURITIES.png) | DB Securities | `DB_SECURITIES` | Yes |
| ![icon](assets/icons/DNSE.png) | DNSE | `DNSE` | Yes |
| ![icon](assets/icons/INNOVESTX.png) | InnovestX | `INNOVESTX` | Yes |
| ![icon](assets/icons/KIS.png) | Korea Investment & Securities | `KIS` | Yes |
| ![icon](assets/icons/KIWOOM.png) | Kiwoom Securities | `KIWOOM` | Yes |
| ![icon](assets/icons/LS_SECURITIES.png) | LS Securities | `LS_SECURITIES` | Yes |
| ![icon](assets/icons/NH_INVESTMENT.png) | NH Investment | `NH_INVESTMENT` | Yes |
| ![icon](assets/icons/POEMS.png) | POEMS | `POEMS` | Yes |
| ![icon](assets/icons/SSI.png) | SSI Securities | `SSI` | Yes |
| ![icon](assets/icons/TCBS.png) | TCBS | `TCBS` | Yes |
| ![icon](assets/icons/KB_SECURITIES.png) | KB Securities | `KB_SECURITIES` | Yes |
| ![icon](assets/icons/SETTRADE.png) | Settrade Open API | `SETTRADE` | Yes |

### Latin America (3)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/IOL.png) | InvertirOnline | `IOL` | Yes |
| ![icon](assets/icons/PPI.png) | PPI | `PPI` | Yes |
| ![icon](assets/icons/CLEAR.png) | Clear (XP) | `CLEAR` | Yes |

### Crypto exchanges (20)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/BINANCE.png) | Binance | `BINANCE` | Yes |
| ![icon](assets/icons/BITFLYER.png) | bitFlyer | `BITFLYER` | Yes |
| ![icon](assets/icons/BITPANDA.png) | Bitpanda | `BITPANDA` | Yes |
| ![icon](assets/icons/BTC_MARKETS.png) | BTC Markets | `BTC_MARKETS` | Yes |
| ![icon](assets/icons/COINBASE.png) | Coinbase | `COINBASE` | Yes |
| ![icon](assets/icons/COINJAR.png) | CoinJar | `COINJAR` | Yes |
| ![icon](assets/icons/COINSPOT.png) | CoinSpot | `COINSPOT` | Yes |
| ![icon](assets/icons/INDEPENDENT_RESERVE.png) | Independent Reserve | `INDEPENDENT_RESERVE` | Yes |
| ![icon](assets/icons/KRAKEN.png) | Kraken | `KRAKEN` | Yes |
| ![icon](assets/icons/LUNO.png) | Luno | `LUNO` | Yes |
| ![icon](assets/icons/OKX.png) | OKX | `OKX` | Yes |
| ![icon](assets/icons/REVOLUTX.png) | Revolut X | `REVOLUTX` | Yes |
| ![icon](assets/icons/SHAKEPAY.png) | Shakepay | `SHAKEPAY` | Yes |
| ![icon](assets/icons/UPBIT.png) | Upbit | `UPBIT` | Yes |
| ![icon](assets/icons/VALR.png) | VALR | `VALR` | Yes |
| ![icon](assets/icons/ROBINHOOD_CRYPTO.png) | Robinhood Crypto | `ROBINHOOD_CRYPTO` | Yes |
| ![icon](assets/icons/BTCTURK.png) | BtcTurk | `BTCTURK` | Yes |
| ![icon](assets/icons/PARIBU.png) | Paribu | `PARIBU` | Yes |
| ![icon](assets/icons/BITEXEN.png) | Bitexen | `BITEXEN` | Yes |
| ![icon](assets/icons/BIT2C.png) | Bit2C | `BIT2C` | Yes |

### Fourth batch (20)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/TACHIBANA.png) | Tachibana e-shiten | `TACHIBANA` | Yes |
| ![icon](assets/icons/SINOPAC.png) | SinoPac Securities | `SINOPAC` | Yes |
| ![icon](assets/icons/FUBON.png) | Fubon Securities | `FUBON` | Yes |
| ![icon](assets/icons/YUANTA.png) | Yuanta Securities | `YUANTA` | Yes |
| ![icon](assets/icons/ESUN.png) | E.SUN Securities | `ESUN` | Yes |
| ![icon](assets/icons/TAISHIN.png) | Taishin Securities | `TAISHIN` | Yes |
| ![icon](assets/icons/KGI.png) | KGI Securities | `KGI` | Yes |
| ![icon](assets/icons/USMART.png) | uSMART Securities | `USMART` | Yes |
| ![icon](assets/icons/VALUABLE_CAPITAL.png) | Valuable Capital | `VALUABLE_CAPITAL` | No |
| ![icon](assets/icons/ARROW.png) | Arrow | `ARROW` | Yes |
| ![icon](assets/icons/STOXKART.png) | Stoxkart | `STOXKART` | Yes |
| ![icon](assets/icons/SMC.png) | SMC Global Securities | `SMC` | Yes |
| ![icon](assets/icons/TRADESMART.png) | TradeSmart | `TRADESMART` | Yes |
| ![icon](assets/icons/EFG_HERMES.png) | EFG Hermes Younit | `EFG_HERMES` | Yes |
| ![icon](assets/icons/BITLO.png) | Bitlo | `BITLO` | No |
| ![icon](assets/icons/BYBIT.png) | Bybit | `BYBIT` | Yes |
| ![icon](assets/icons/BITHUMB.png) | Bithumb | `BITHUMB` | Yes |
| ![icon](assets/icons/COINCHECK.png) | Coincheck | `COINCHECK` | Yes |
| ![icon](assets/icons/BITBANK.png) | bitbank | `BITBANK` | Yes |
| ![icon](assets/icons/GMOCOIN.png) | GMO Coin | `GMOCOIN` | Yes |

### Fifth batch (20)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/KORBIT.png) | Korbit | `KORBIT` | Yes |
| ![icon](assets/icons/COINONE.png) | Coinone | `COINONE` | Yes |
| ![icon](assets/icons/MEGA.png) | Mega Securities | `MEGA` | Yes |
| ![icon](assets/icons/MASTERLINK.png) | Masterlink | `MASTERLINK` | No |
| ![icon](assets/icons/CONCORD.png) | Concord Securities | `CONCORD` | No |
| ![icon](assets/icons/HUANAN.png) | Huanan Securities | `HUANAN` | No |
| ![icon](assets/icons/FIRSTSEC.png) | First Securities | `FIRSTSEC` | No |
| ![icon](assets/icons/PRESIDENT.png) | President Securities | `PRESIDENT` | No |
| ![icon](assets/icons/CREDITAS.png) | Creditas | `CREDITAS` | No |
| ![icon](assets/icons/FUTU.png) | Futu | `FUTU` | Yes |
| ![icon](assets/icons/DUKASCOPY.png) | Dukascopy | `DUKASCOPY` | Yes |
| ![icon](assets/icons/YUANTA_KR.png) | Yuanta Securities (Korea) | `YUANTA_KR` | Yes |
| ![icon](assets/icons/FUTURA.png) | Futura Broker | `FUTURA` | No |
| ![icon](assets/icons/NEWTON.png) | Newton | `NEWTON` | No |
| ![icon](assets/icons/MERITZ.png) | Meritz Securities | `MERITZ` | No |
| ![icon](assets/icons/HDFC_SECURITIES.png) | HDFC Securities | `HDFC_SECURITIES` | No |
| ![icon](assets/icons/LONGRIDGE.png) | Longbridge | `LONGRIDGE` | No |
| ![icon](assets/icons/KABU.png) | Kabu | `KABU` | No |
| ![icon](assets/icons/RAKUTEN_WALLET.png) | Rakuten Wallet | `RAKUTEN_WALLET` | No |
| ![icon](assets/icons/EGXAPI.png) | EGXAPI | `EGXAPI` | No |

### Sixth batch (20)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/SCHWAB.png) | Charles Schwab | `SCHWAB` | Yes |
| ![icon](assets/icons/ETRADE.png) | E*TRADE | `ETRADE` | Yes |
| ![icon](assets/icons/TASTYTRADE.png) | tastytrade | `TASTYTRADE` | Yes |
| ![icon](assets/icons/ANAND_RATHI.png) | Anand Rathi | `ANAND_RATHI` | Yes |
| ![icon](assets/icons/TRADEPLUS.png) | Tradeplus | `TRADEPLUS` | Yes |
| ![icon](assets/icons/TOSS.png) | Toss Securities | `TOSS` | Yes |
| ![icon](assets/icons/TRADEWIZE.png) | TradeWize | `TRADEWIZE` | Yes |
| ![icon](assets/icons/DARVAS.png) | Darvas | `DARVAS` | No |
| ![icon](assets/icons/GOTRADE.png) | Gotrade | `GOTRADE` | Yes |
| ![icon](assets/icons/TRADEVILLE.png) | TradeVille | `TRADEVILLE` | No |
| ![icon](assets/icons/DIRECTA.png) | Directa SIM | `DIRECTA` | Yes |
| ![icon](assets/icons/SELLA.png) | Banca Sella | `SELLA` | Yes |
| ![icon](assets/icons/COINSQUARE.png) | Coinsquare | `COINSQUARE` | No |
| ![icon](assets/icons/BITBUY.png) | Bitbuy | `BITBUY` | Yes |
| ![icon](assets/icons/KOMERCNI.png) | Komerční banka | `KOMERCNI` | No |
| ![icon](assets/icons/AIRBANK.png) | Air Bank | `AIRBANK` | No |
| ![icon](assets/icons/MONETA.png) | MONETA | `MONETA` | No |
| ![icon](assets/icons/CSOB.png) | ČSOB | `CSOB` | No |
| ![icon](assets/icons/CESKA.png) | Česká spořitelna | `CESKA` | No |
| ![icon](assets/icons/BANCO_INVEST.png) | Banco Invest | `BANCO_INVEST` | No |

### Demo (1)

| | Broker | Id | Write access |
| --- | --- | --- | --- |
| ![icon](assets/icons/DEMO.png) | Demo (fake) | `DEMO` | No |

## Brokers with no verified write access

The following brokers are marked `No` in the Write access column: their official APIs are read-only, have no documented order-placement endpoint, or write access could not be verified from official documentation.

`AIRBANK`, `BANCO_INVEST`, `BITLO`, `CESKA`, `COINSQUARE`, `CONCORD`, `CREDITAS`, `CSOB`, `DARVAS`, `DEMO`, `EGXAPI`, `FIO`, `FIRSTSEC`, `FUTURA`, `HDFC_SECURITIES`, `HUANAN`, `INDEXA`, `KABU`, `KOMERCNI`, `LONGRIDGE`, `MASTERLINK`, `MERITZ`, `MONETA`, `NEWTON`, `PRESIDENT`, `RAKUTEN_WALLET`, `TRADEVILLE`, `VALUABLE_CAPITAL`

## Live checks

`npm run live-check` connects one connector with your own keys, runs one real `sync`, and prints a short JSON summary: account count, balance count, position count, transaction count, or a safe error. It does not print or save keys, and it never commits them.

```bash
npm run live-check -- --broker ALPACA
npm run live-check -- --broker TRADING212
npm run live-check -- --broker ETORO
npm run live-check -- --broker INTERACTIVE_BROKERS
npm run live-check -- --broker QUESTRADE
npm run live-check -- --broker COINBASE
npm run live-check -- --broker MOOMOO
npm run live-check -- --broker BINANCE
npm run live-check -- --broker KRAKEN
npm run live-check -- --broker TRADESTATION
npm run live-check -- --broker TRADIER
npm run live-check -- --broker UPSTOX
npm run live-check -- --broker WEBULL
npm run live-check -- --broker ZERODHA
npm run live-check -- --broker DEMO
npm run live-check -- --broker ALPACA --file .env.live-check
npm run live-check -- --help
```

Put keys in environment variables or in `.env.live-check` in the repo root. `.env.live-check` is ignored by Git. Process environment variables override values from the file.

## Contributing

Contributions are welcome. To add a broker, create a folder under `src/connectors/<broker-id>/`, implement the `Connector` interface, register it in `src/connectors/index.ts` and `src/index.ts`, add an icon at `assets/icons/<BROKER_ID>.svg`, and update `test/demo-sync.test.ts`. Run `npm run typecheck`, `npm run build` and `npm test` before opening a pull request. Only add brokers with an official, documented, read-only-capable API and self-serve credentials. Never commit real keys.

## Licence

Licence not yet decided. The repository is private for now; it will be open-sourced later. All trademarks belong to their respective owners.
