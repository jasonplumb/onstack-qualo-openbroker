import { ConnectorRegistry } from '../core/registry.js';
import { AlpacaConnector } from './alpaca/index.js';
import { BinanceConnector } from './binance/index.js';
import { CoinbaseConnector } from './coinbase/index.js';
import { DemoConnector } from './demo/index.js';
import { DhanConnector } from './dhan/index.js';
import { DnseConnector } from './dnse/index.js';
import { FivePaisaConnector } from './fivepaisa/index.js';
import { FyersConnector } from './fyers/index.js';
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
import { BitpandaConnector } from './bitpanda/index.js';
import { CapitalComConnector } from './capitalcom/index.js';
import { CoinJarConnector } from './coinjar/index.js';
import { CoinSpotConnector } from './coinspot/index.js';
import { BtcMarketsConnector } from './btcmarkets/index.js';
import { IciciDirectConnector } from './icicidirect/index.js';
import { IgConnector } from './ig/index.js';
import { IndependentReserveConnector } from './independentreserve/index.js';
import { InnovestXConnector } from './innovestx/index.js';
import { KisConnector } from './kis/index.js';
import { KotakConnector } from './kotak/index.js';
import { LunoConnector } from './luno/index.js';
import { KiwoomConnector } from './kiwoom/index.js';
import { OandaConnector } from './oanda/index.js';
import { OkxConnector } from './okx/index.js';
import { PaytmMoneyConnector } from './paytmmoney/index.js';
import { PpiConnector } from './ppi/index.js';
import { SahiConnector } from './sahi/index.js';
import { SsiConnector } from './ssi/index.js';
import { ShakepayConnector } from './shakepay/index.js';
import { TcbsConnector } from './tcbs/index.js';
import { TigerConnector } from './tiger/index.js';
import { UpbitConnector } from './upbit/index.js';
import { ValrConnector } from './valr/index.js';

import { EspressoConnector } from './espresso/index.js';
import { FlattradeConnector } from './flattrade/index.js';
import { IiflConnector } from './iifl/index.js';
import { IndmoneyConnector } from './indmoney/index.js';
import { JmfinancialConnector } from './jmfinancial/index.js';
import { MotilalOswalConnector } from './motilal-oswal/index.js';
import { MstockConnector } from './mstock/index.js';
import { NubraConnector } from './nubra/index.js';
import { NuvamaConnector } from './nuvama/index.js';
import { PlcapitalConnector } from './plcapital/index.js';
import { RupeezyConnector } from './rupeezy/index.js';
import { SamcoConnector } from './samco/index.js';
import { SharekhanConnector } from './sharekhan/index.js';
import { ShoonyaConnector } from './shoonya/index.js';
import { TradejiniConnector } from './tradejini/index.js';
import { VenturaConnector } from './ventura/index.js';

import { FioConnector } from './fio/index.js';
import { FreedomConnector } from './freedom/index.js';
import { KuzeyConnector } from './kuzey/index.js';
import { PublicConnector } from './public/index.js';
import { IolConnector } from './iol/index.js';
import { IndexaConnector } from './indexa/index.js';
import { AliceblueConnector } from './aliceblue/index.js';
import { RevolutxConnector } from './revolutx/index.js';
import { LsSecuritiesConnector } from './ls-securities/index.js';
import { DbSecuritiesConnector } from './db-securities/index.js';
import { NhInvestmentConnector } from './nh-investment/index.js';
import { PoemsConnector } from './poems/index.js';

import { GrowwConnector } from './groww/index.js';
import { ZebuConnector } from './zebu/index.js';
import { BigulConnector } from './bigul/index.js';
import { FirstockConnector } from './firstock/index.js';
import { PocketfulConnector } from './pocketful/index.js';
import { DefinedgeConnector } from './definedge/index.js';
import { IndiraConnector } from './indira/index.js';
import { NirmalBangConnector } from './nirmal-bang/index.js';
import { NdaxConnector } from './ndax/index.js';
import { KbSecuritiesConnector } from './kb-securities/index.js';
import { SaxoConnector } from './saxo/index.js';
import { ExnessConnector } from './exness/index.js';
import { ClearConnector } from './clear/index.js';
import { RobinhoodCryptoConnector } from './robinhood-crypto/index.js';
import { BtcturkConnector } from './btcturk/index.js';
import { ParibuConnector } from './paribu/index.js';
import { BitexenConnector } from './bitexen/index.js';
import { Bit2cConnector } from './bit2c/index.js';
import { ComdirectConnector } from './comdirect/index.js';
import { SettradeConnector } from './settrade/index.js';
import { TachibanaConnector } from './tachibana/index.js';
import { SinopacConnector } from './sinopac/index.js';
import { FubonConnector } from './fubon/index.js';
import { YuantaConnector } from './yuanta/index.js';
import { EsunConnector } from './esun/index.js';
import { TaishinConnector } from './taishin/index.js';
import { KgiConnector } from './kgi/index.js';
import { UsmartConnector } from './usmart/index.js';
import { ValuableCapitalConnector } from './valuable-capital/index.js';
import { ArrowConnector } from './arrow/index.js';
import { StoxkartConnector } from './stoxkart/index.js';
import { SmcConnector } from './smc/index.js';
import { TradesmartConnector } from './tradesmart/index.js';
import { EfgHermesConnector } from './efg-hermes/index.js';
import { BitloConnector } from './bitlo/index.js';
import { BybitConnector } from './bybit/index.js';
import { BithumbConnector } from './bithumb/index.js';
import { CoincheckConnector } from './coincheck/index.js';
import { BitbankConnector } from './bitbank/index.js';
import { GmocoinConnector } from './gmocoin/index.js';

import { KorbitConnector } from './korbit/index.js';
import { CoinoneConnector } from './coinone/index.js';
import { MegaConnector } from './mega/index.js';
import { MasterlinkConnector } from './masterlink/index.js';
import { ConcordConnector } from './concord/index.js';
import { HuananConnector } from './huanan/index.js';
import { FirstsecConnector } from './firstsec/index.js';
import { PresidentConnector } from './president/index.js';
import { CreditasConnector } from './creditas/index.js';
import { FutuConnector } from './futu/index.js';
import { DukascopyConnector } from './dukascopy/index.js';
import { YuantaKrConnector } from './yuanta-kr/index.js';
import { FuturaConnector } from './futura/index.js';
import { NewtonConnector } from './newton/index.js';
import { MeritzConnector } from './meritz/index.js';
import { HdfcSecuritiesConnector } from './hdfc-securities/index.js';
import { LongbridgeConnector } from './longbridge/index.js';
import { KabuConnector } from './kabu/index.js';
import { RakutenWalletConnector } from './rakuten-wallet/index.js';

import { EgxapiConnector } from './egxapi/index.js';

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
    .register(new ValrConnector())
    .register(new BitpandaConnector())
    .register(new CapitalComConnector())
    .register(new CoinJarConnector())
    .register(new CoinSpotConnector())
    .register(new DhanConnector())
    .register(new DnseConnector())
    .register(new FivePaisaConnector())
    .register(new FyersConnector())
    .register(new IciciDirectConnector())
    .register(new IndependentReserveConnector())
    .register(new InnovestXConnector())
    .register(new KotakConnector())
    .register(new PaytmMoneyConnector())
    .register(new SsiConnector())
    .register(new TcbsConnector())
    .register(new EspressoConnector())
    .register(new FlattradeConnector())
    .register(new IiflConnector())
    .register(new IndmoneyConnector())
    .register(new JmfinancialConnector())
    .register(new MotilalOswalConnector())
    .register(new MstockConnector())
    .register(new NubraConnector())
    .register(new NuvamaConnector())
    .register(new PlcapitalConnector())
    .register(new RupeezyConnector())
    .register(new SamcoConnector())
    .register(new SharekhanConnector())
    .register(new ShoonyaConnector())
    .register(new TradejiniConnector())
    .register(new VenturaConnector())
    .register(new FioConnector())
    .register(new FreedomConnector())
    .register(new KuzeyConnector())
    .register(new PublicConnector())
    .register(new IolConnector())
    .register(new IndexaConnector())
    .register(new AliceblueConnector())
    .register(new RevolutxConnector())
    .register(new LsSecuritiesConnector())
    .register(new DbSecuritiesConnector())
    .register(new NhInvestmentConnector())
    .register(new PoemsConnector())
    .register(new GrowwConnector())
    .register(new ZebuConnector())
    .register(new BigulConnector())
    .register(new FirstockConnector())
    .register(new PocketfulConnector())
    .register(new DefinedgeConnector())
    .register(new IndiraConnector())
    .register(new NirmalBangConnector())
    .register(new NdaxConnector())
    .register(new KbSecuritiesConnector())
    .register(new SaxoConnector())
    .register(new ExnessConnector())
    .register(new ClearConnector())
    .register(new RobinhoodCryptoConnector())
    .register(new BtcturkConnector())
    .register(new ParibuConnector())
    .register(new BitexenConnector())
    .register(new Bit2cConnector())
    .register(new ComdirectConnector())
    .register(new SettradeConnector())
    .register(new TachibanaConnector())
    .register(new SinopacConnector())
    .register(new FubonConnector())
    .register(new YuantaConnector())
    .register(new EsunConnector())
    .register(new TaishinConnector())
    .register(new KgiConnector())
    .register(new UsmartConnector())
    .register(new ValuableCapitalConnector())
    .register(new ArrowConnector())
    .register(new StoxkartConnector())
    .register(new SmcConnector())
    .register(new TradesmartConnector())
    .register(new EfgHermesConnector())
    .register(new BitloConnector())
    .register(new BybitConnector())
    .register(new BithumbConnector())
    .register(new CoincheckConnector())
    .register(new BitbankConnector())
    .register(new GmocoinConnector())
    .register(new KorbitConnector())
    .register(new CoinoneConnector())
    .register(new MegaConnector())
    .register(new MasterlinkConnector())
    .register(new ConcordConnector())
    .register(new HuananConnector())
    .register(new FirstsecConnector())
    .register(new PresidentConnector())
    .register(new CreditasConnector())
    .register(new FutuConnector())
    .register(new DukascopyConnector())
    .register(new YuantaKrConnector())
    .register(new FuturaConnector())
    .register(new NewtonConnector())
    .register(new MeritzConnector())
    .register(new HdfcSecuritiesConnector())
    .register(new LongbridgeConnector())
    .register(new KabuConnector())
    .register(new RakutenWalletConnector())
    .register(new EgxapiConnector());
}