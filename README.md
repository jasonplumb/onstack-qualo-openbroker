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

### United States & Canada (9)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/ALPACA.svg) | Alpaca | `ALPACA` |
| ![icon](assets/icons/INTERACTIVE_BROKERS.svg) | Interactive Brokers | `INTERACTIVE_BROKERS` |
| ![icon](assets/icons/MOOMOO.svg) | moomoo | `MOOMOO` |
| ![icon](assets/icons/PUBLIC.svg) | Public | `PUBLIC` |
| ![icon](assets/icons/QUESTRADE.svg) | Questrade | `QUESTRADE` |
| ![icon](assets/icons/TRADESTATION.svg) | TradeStation | `TRADESTATION` |
| ![icon](assets/icons/TRADIER.svg) | Tradier | `TRADIER` |
| ![icon](assets/icons/WEBULL.svg) | Webull | `WEBULL` |
| ![icon](assets/icons/NDAX.svg) | NDAX | `NDAX` |

### United Kingdom & Europe (7)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/CAPITAL_COM.svg) | Capital.com | `CAPITAL_COM` |
| ![icon](assets/icons/FIO.svg) | Fio banka | `FIO` |
| ![icon](assets/icons/FREEDOM.svg) | Freedom Broker | `FREEDOM` |
| ![icon](assets/icons/INDEXA.svg) | Indexa Capital | `INDEXA` |
| ![icon](assets/icons/KUZEY.svg) | Kuzey Menkul | `KUZEY` |
| ![icon](assets/icons/TRADING212.svg) | Trading 212 | `TRADING212` |
| ![icon](assets/icons/COMDIRECT.svg) | comdirect | `COMDIRECT` |

### Global / multi-region (6)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/ETORO.svg) | eToro | `ETORO` |
| ![icon](assets/icons/IG.svg) | IG | `IG` |
| ![icon](assets/icons/OANDA.svg) | OANDA | `OANDA` |
| ![icon](assets/icons/TIGER.svg) | Tiger Brokers | `TIGER` |
| ![icon](assets/icons/SAXO.svg) | Saxo Bank | `SAXO` |
| ![icon](assets/icons/EXNESS.svg) | Exness | `EXNESS` |

### India (35)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/ALICEBLUE.svg) | Alice Blue | `ALICEBLUE` |
| ![icon](assets/icons/ANGEL_ONE.svg) | Angel One | `ANGEL_ONE` |
| ![icon](assets/icons/DHAN.svg) | Dhan | `DHAN` |
| ![icon](assets/icons/ESPRESSO.svg) | Espresso | `ESPRESSO` |
| ![icon](assets/icons/FIVEPAISA.svg) | 5paisa | `FIVEPAISA` |
| ![icon](assets/icons/FLATTRADE.svg) | Flattrade | `FLATTRADE` |
| ![icon](assets/icons/FYERS.svg) | Fyers | `FYERS` |
| ![icon](assets/icons/ICICI_DIRECT.svg) | ICICI Direct | `ICICI_DIRECT` |
| ![icon](assets/icons/IIFL.svg) | IIFL Securities | `IIFL` |
| ![icon](assets/icons/INDMONEY.svg) | INDmoney | `INDMONEY` |
| ![icon](assets/icons/JMFINANCIAL.svg) | JM Financial | `JMFINANCIAL` |
| ![icon](assets/icons/KOTAK.svg) | Kotak Securities | `KOTAK` |
| ![icon](assets/icons/MOTILAL_OSWAL.svg) | Motilal Oswal | `MOTILAL_OSWAL` |
| ![icon](assets/icons/MSTOCK.svg) | m.Stock (Mirae Asset) | `MSTOCK` |
| ![icon](assets/icons/NUBRA.svg) | Nubra | `NUBRA` |
| ![icon](assets/icons/NUVAMA.svg) | Nuvama Wealth | `NUVAMA` |
| ![icon](assets/icons/PAYTM_MONEY.svg) | Paytm Money | `PAYTM_MONEY` |
| ![icon](assets/icons/PLCAPITAL.svg) | PL Capital | `PLCAPITAL` |
| ![icon](assets/icons/RUPEEZY.svg) | Rupeezy | `RUPEEZY` |
| ![icon](assets/icons/SAHI.svg) | Sahi | `SAHI` |
| ![icon](assets/icons/SAMCO.svg) | SAMCO Securities | `SAMCO` |
| ![icon](assets/icons/SHAREKHAN.svg) | Sharekhan | `SHAREKHAN` |
| ![icon](assets/icons/SHOONYA.svg) | Shoonya (Finvasia) | `SHOONYA` |
| ![icon](assets/icons/TRADEJINI.svg) | Tradejini | `TRADEJINI` |
| ![icon](assets/icons/UPSTOX.svg) | Upstox | `UPSTOX` |
| ![icon](assets/icons/VENTURA.svg) | Ventura Securities | `VENTURA` |
| ![icon](assets/icons/ZERODHA.svg) | Zerodha | `ZERODHA` |
| ![icon](assets/icons/GROWW.svg) | Groww | `GROWW` |
| ![icon](assets/icons/ZEBU.svg) | Zebu (MYNT) | `ZEBU` |
| ![icon](assets/icons/BIGUL.svg) | Bigul | `BIGUL` |
| ![icon](assets/icons/FIRSTOCK.svg) | Firstock | `FIRSTOCK` |
| ![icon](assets/icons/POCKETFUL.svg) | Pocketful | `POCKETFUL` |
| ![icon](assets/icons/DEFINEDGE.svg) | Definedge Securities | `DEFINEDGE` |
| ![icon](assets/icons/INDIRA.svg) | Indira Securities | `INDIRA` |
| ![icon](assets/icons/NIRMAL_BANG.svg) | Nirmal Bang | `NIRMAL_BANG` |

### Asia-Pacific (12)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/DB_SECURITIES.svg) | DB Securities | `DB_SECURITIES` |
| ![icon](assets/icons/DNSE.svg) | DNSE | `DNSE` |
| ![icon](assets/icons/INNOVESTX.svg) | InnovestX | `INNOVESTX` |
| ![icon](assets/icons/KIS.svg) | Korea Investment & Securities | `KIS` |
| ![icon](assets/icons/KIWOOM.svg) | Kiwoom Securities | `KIWOOM` |
| ![icon](assets/icons/LS_SECURITIES.svg) | LS Securities | `LS_SECURITIES` |
| ![icon](assets/icons/NH_INVESTMENT.svg) | NH Investment | `NH_INVESTMENT` |
| ![icon](assets/icons/POEMS.svg) | POEMS | `POEMS` |
| ![icon](assets/icons/SSI.svg) | SSI Securities | `SSI` |
| ![icon](assets/icons/TCBS.svg) | TCBS | `TCBS` |
| ![icon](assets/icons/KB_SECURITIES.svg) | KB Securities | `KB_SECURITIES` |
| ![icon](assets/icons/SETTRADE.svg) | Settrade Open API | `SETTRADE` |

### Latin America (3)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/IOL.svg) | InvertirOnline | `IOL` |
| ![icon](assets/icons/PPI.svg) | PPI | `PPI` |
| ![icon](assets/icons/CLEAR.svg) | Clear (XP) | `CLEAR` |

### Crypto exchanges (20)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/BINANCE.svg) | Binance | `BINANCE` |
| ![icon](assets/icons/BITFLYER.svg) | bitFlyer | `BITFLYER` |
| ![icon](assets/icons/BITPANDA.svg) | Bitpanda | `BITPANDA` |
| ![icon](assets/icons/BTC_MARKETS.svg) | BTC Markets | `BTC_MARKETS` |
| ![icon](assets/icons/COINBASE.svg) | Coinbase | `COINBASE` |
| ![icon](assets/icons/COINJAR.svg) | CoinJar | `COINJAR` |
| ![icon](assets/icons/COINSPOT.svg) | CoinSpot | `COINSPOT` |
| ![icon](assets/icons/INDEPENDENT_RESERVE.svg) | Independent Reserve | `INDEPENDENT_RESERVE` |
| ![icon](assets/icons/KRAKEN.svg) | Kraken | `KRAKEN` |
| ![icon](assets/icons/LUNO.svg) | Luno | `LUNO` |
| ![icon](assets/icons/OKX.svg) | OKX | `OKX` |
| ![icon](assets/icons/REVOLUTX.svg) | Revolut X | `REVOLUTX` |
| ![icon](assets/icons/SHAKEPAY.svg) | Shakepay | `SHAKEPAY` |
| ![icon](assets/icons/UPBIT.svg) | Upbit | `UPBIT` |
| ![icon](assets/icons/VALR.svg) | VALR | `VALR` |
| ![icon](assets/icons/ROBINHOOD_CRYPTO.svg) | Robinhood Crypto | `ROBINHOOD_CRYPTO` |
| ![icon](assets/icons/BTCTURK.svg) | BtcTurk | `BTCTURK` |
| ![icon](assets/icons/PARIBU.svg) | Paribu | `PARIBU` |
| ![icon](assets/icons/BITEXEN.svg) | Bitexen | `BITEXEN` |
| ![icon](assets/icons/BIT2C.svg) | Bit2C | `BIT2C` |

### Fourth batch (20)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/TACHIBANA.svg) | Tachibana e-shiten | `TACHIBANA` |
| ![icon](assets/icons/SINOPAC.svg) | SinoPac Securities | `SINOPAC` |
| ![icon](assets/icons/FUBON.svg) | Fubon Securities | `FUBON` |
| ![icon](assets/icons/YUANTA.svg) | Yuanta Securities | `YUANTA` |
| ![icon](assets/icons/ESUN.svg) | E.SUN Securities | `ESUN` |
| ![icon](assets/icons/TAISHIN.svg) | Taishin Securities | `TAISHIN` |
| ![icon](assets/icons/KGI.svg) | KGI Securities | `KGI` |
| ![icon](assets/icons/USMART.svg) | uSMART Securities | `USMART` |
| ![icon](assets/icons/VALUABLE_CAPITAL.svg) | Valuable Capital | `VALUABLE_CAPITAL` |
| ![icon](assets/icons/ARROW.svg) | Arrow | `ARROW` |
| ![icon](assets/icons/STOXKART.svg) | Stoxkart | `STOXKART` |
| ![icon](assets/icons/SMC.svg) | SMC Global Securities | `SMC` |
| ![icon](assets/icons/TRADESMART.svg) | TradeSmart | `TRADESMART` |
| ![icon](assets/icons/EFG_HERMES.svg) | EFG Hermes Younit | `EFG_HERMES` |
| ![icon](assets/icons/BITLO.svg) | Bitlo | `BITLO` |
| ![icon](assets/icons/BYBIT.svg) | Bybit | `BYBIT` |
| ![icon](assets/icons/BITHUMB.svg) | Bithumb | `BITHUMB` |
| ![icon](assets/icons/COINCHECK.svg) | Coincheck | `COINCHECK` |
| ![icon](assets/icons/BITBANK.svg) | bitbank | `BITBANK` |
| ![icon](assets/icons/GMOCOIN.svg) | GMO Coin | `GMOCOIN` |

### Fifth batch (20)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/KORBIT.svg) | Korbit | `KORBIT` |
| ![icon](assets/icons/COINONE.svg) | Coinone | `COINONE` |
| ![icon](assets/icons/MEGA.svg) | Mega Securities | `MEGA` |
| ![icon](assets/icons/MASTERLINK.svg) | Masterlink | `MASTERLINK` |
| ![icon](assets/icons/CONCORD.svg) | Concord Securities | `CONCORD` |
| ![icon](assets/icons/HUANAN.svg) | Huanan Securities | `HUANAN` |
| ![icon](assets/icons/FIRSTSEC.svg) | First Securities | `FIRSTSEC` |
| ![icon](assets/icons/PRESIDENT.svg) | President Securities | `PRESIDENT` |
| ![icon](assets/icons/CREDITAS.svg) | Creditas | `CREDITAS` |
| ![icon](assets/icons/FUTU.svg) | Futu | `FUTU` |
| ![icon](assets/icons/DUKASCOPY.svg) | Dukascopy | `DUKASCOPY` |
| ![icon](assets/icons/YUANTA_KR.svg) | Yuanta Securities (Korea) | `YUANTA_KR` |
| ![icon](assets/icons/FUTURA.svg) | Futura Broker | `FUTURA` |
| ![icon](assets/icons/NEWTON.svg) | Newton | `NEWTON` |
| ![icon](assets/icons/MERITZ.svg) | Meritz Securities | `MERITZ` |
| ![icon](assets/icons/HDFC_SECURITIES.svg) | HDFC Securities | `HDFC_SECURITIES` |
| ![icon](assets/icons/LONGRIDGE.svg) | Longbridge | `LONGRIDGE` |
| ![icon](assets/icons/KABU.svg) | Kabu | `KABU` |
| ![icon](assets/icons/RAKUTEN_WALLET.svg) | Rakuten Wallet | `RAKUTEN_WALLET` |
| ![icon](assets/icons/EGXAPI.svg) | EGXAPI | `EGXAPI` |

### Sixth batch (20)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/SCHWAB.svg) | Charles Schwab | `SCHWAB` |
| ![icon](assets/icons/ETRADE.svg) | E*TRADE | `ETRADE` |
| ![icon](assets/icons/TASTYTRADE.svg) | tastytrade | `TASTYTRADE` |
| ![icon](assets/icons/ANAND_RATHI.svg) | Anand Rathi | `ANAND_RATHI` |
| ![icon](assets/icons/TRADEPLUS.svg) | Tradeplus | `TRADEPLUS` |
| ![icon](assets/icons/TOSS.svg) | Toss Securities | `TOSS` |
| ![icon](assets/icons/TRADEWIZE.svg) | TradeWize | `TRADEWIZE` |
| ![icon](assets/icons/DARVAS.svg) | Darvas | `DARVAS` |
| ![icon](assets/icons/GOTRADE.svg) | Gotrade | `GOTRADE` |
| ![icon](assets/icons/TRADEVILLE.svg) | TradeVille | `TRADEVILLE` |
| ![icon](assets/icons/DIRECTA.svg) | Directa SIM | `DIRECTA` |
| ![icon](assets/icons/SELLA.svg) | Banca Sella | `SELLA` |
| ![icon](assets/icons/COINSQUARE.svg) | Coinsquare | `COINSQUARE` |
| ![icon](assets/icons/BITBUY.svg) | Bitbuy | `BITBUY` |
| ![icon](assets/icons/KOMERCNI.svg) | Komerční banka | `KOMERCNI` |
| ![icon](assets/icons/AIRBANK.svg) | Air Bank | `AIRBANK` |
| ![icon](assets/icons/MONETA.svg) | MONETA | `MONETA` |
| ![icon](assets/icons/CSOB.svg) | ČSOB | `CSOB` |
| ![icon](assets/icons/CESKA.svg) | Česká spořitelna | `CESKA` |
| ![icon](assets/icons/BANCO_INVEST.svg) | Banco Invest | `BANCO_INVEST` |

### Demo (1)

| | Broker | Id |
| --- | --- | --- |
| ![icon](assets/icons/DEMO.svg) | Demo (fake) | `DEMO` |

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
