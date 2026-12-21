import { ConnectorRegistry } from '../core/registry.js';
import { AlpacaConnector } from './alpaca/index.js';
import { AngelOneConnector } from './angelone/index.js';
import { BinanceConnector } from './binance/index.js';
import { BitflyerConnector } from './bitflyer/index.js';
import { BtcMarketsConnector } from './btcmarkets/index.js';
import { BybitConnector } from './bybit/index.js';
import { ClearConnector } from './clear/index.js';
import { CoinbaseConnector } from './coinbase/index.js';
import { DemoConnector } from './demo/index.js';
import { EtoroConnector } from './etoro/index.js';
import { GeminiConnector } from './gemini/index.js';
import { GenericBrokerConnector } from './generic/index.js';
import { IgConnector } from './ig/index.js';
import { InteractiveBrokersConnector } from './interactive-brokers/index.js';
import { KiwoomConnector } from './kiwoom/index.js';
import { KrakenConnector } from './kraken/index.js';
import { MoomooConnector } from './moomoo/index.js';
import { OandaConnector } from './oanda/index.js';
import { OkxConnector } from './okx/index.js';
import { PpiConnector } from './ppi/index.js';
import { QuestradeConnector } from './questrade/index.js';
import { TradeStationConnector } from './tradestation/index.js';
import { TradierConnector } from './tradier/index.js';
import { TigerConnector } from './tiger/index.js';
import { Trading212Connector } from './trading212/index.js';
import { UpstoxConnector } from './upstox/index.js';
import { WebullConnector } from './webull/index.js';
import { ZerodhaConnector } from './zerodha/index.js';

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
    .register(new ClearConnector())
    .register(new TigerConnector())
    .register(new OandaConnector())
    .register(new IgConnector())
    .register(new AngelOneConnector())
    .register(new KiwoomConnector())
    .register(new PpiConnector())
    .register(new OkxConnector())
    .register(new BybitConnector())
    .register(new BitflyerConnector())
    .register(new GeminiConnector())
    .register(new BtcMarketsConnector());
}
