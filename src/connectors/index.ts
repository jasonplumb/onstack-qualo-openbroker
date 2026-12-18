import { ConnectorRegistry } from '../core/registry.js';
import { AlpacaConnector } from './alpaca/index.js';
import { BinanceConnector } from './binance/index.js';
import { CoinbaseConnector } from './coinbase/index.js';
import { DemoConnector } from './demo/index.js';
import { EtoroConnector } from './etoro/index.js';
import { InteractiveBrokersConnector } from './interactive-brokers/index.js';
import { KrakenConnector } from './kraken/index.js';
import { MoomooConnector } from './moomoo/index.js';
import { QuestradeConnector } from './questrade/index.js';
import { Trading212Connector } from './trading212/index.js';
import { TradierConnector } from './tradier/index.js';
import { TradeStationConnector } from './tradestation/index.js';
import { UpstoxConnector } from './upstox/index.js';
import { WebullConnector } from './webull/index.js';
import { ZerodhaConnector } from './zerodha/index.js';

import { AngelOneConnector } from './angel-one/index.js';
import { BitflyerConnector } from './bitflyer/index.js';
import { BtcMarketsConnector } from './btcmarkets/index.js';
import { IgConnector } from './ig/index.js';
import { KisConnector } from './kis/index.js';
import { KiwoomConnector } from './kiwoom/index.js';
import { LunoConnector } from './luno/index.js';
import { OandaConnector } from './oanda/index.js';
import { OkxConnector } from './okx/index.js';
import { PpiConnector } from './ppi/index.js';
import { SahiConnector } from './sahi/index.js';
import { ShakepayConnector } from './shakepay/index.js';
import { TigerConnector } from './tiger/index.js';
import { UpbitConnector } from './upbit/index.js';
import { ValrConnector } from './valr/index.js';

/** Registry with the connectors shipped in this package. Adding a broker adds one folder and one line here. */
export function createDefaultRegistry(): ConnectorRegistry {
  return new ConnectorRegistry()
    .register(new DemoConnector())
    .register(new Trading212Connector())
    .register(new EtoroConnector())
    .register(new AlpacaConnector())
    .register(new InteractiveBrokersConnector())
    .register(new QuestradeConnector())
    .register(new CoinbaseConnector())
    .register(new MoomooConnector())
    .register(new BinanceConnector())
    .register(new KrakenConnector())
    .register(new TradeStationConnector())
    .register(new TradierConnector())
    .register(new UpstoxConnector())
    .register(new WebullConnector())
    .register(new ZerodhaConnector())
    .register(new TigerConnector())
    .register(new PpiConnector())
    .register(new OandaConnector())
    .register(new IgConnector())
    .register(new AngelOneConnector())
    .register(new KiwoomConnector())
    .register(new BitflyerConnector())
    .register(new BtcMarketsConnector())
    .register(new KisConnector())
    .register(new LunoConnector())
    .register(new OkxConnector())
    .register(new SahiConnector())
    .register(new ShakepayConnector())
    .register(new UpbitConnector())
    .register(new ValrConnector());
}
