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
import { Robincookconnector } from './robincook/index.js';
import { ComdirectConnector } from './comdirect/index.js';
import { LeanConnector } from './lean/index.js';
import { CominvestConnector } from './cominvest/index.js';
import { CarbseConnector } from './carbse/index.js';
import { GermaniaConnector } from './germania/index.js';
import { BuckConnector } from './buck/index.js';
import { ScotiaBankConnector } from './scotia-bank/index.js';
import { SmartBrokerConnector } from './smart-broker/index.js';
import { Plus500Connector } from './plus500/index.js';
import { ScalableConnector } from './scalable/index.js';
import { CapalontConnector } from './capalont/index.js';
import { ComdirectConnector } from './comdirect/index.js';
import { JunoConnector } from './juno/index.js';
import { Coins.phConnector } from './coins.ph/index.js';
import { ComonwealthConnector } from './commonwealth/index.js';
import { BocomoConnector } from './bocomo/index.js';
import { WongniConnector } from './wongni//index.js';
import { StubhubConnector } from './stubhub/index.js';
import { PraxellumConnector } from './praxellum/index.js';
import { AnderaConnector } from './andera//index.js';
import { WealthsimpleConnector } from './wealthsimple/index.js';
import { SwisquoteCashConnector } from './swisquotecash/index.js';
import { CentralConnector } from './central/index.js';
import { OmegaConnector } from './omega/index.js';
import { SoonAConnector } from './soona/index.js';
import { RevenusEpressConnector } from './revenues-epress/index.js';
import { HorizonConnector } from './horizon/index.js';
import { PunggonConnector } from './pungon/index.js';
import { GiftConnector } from './gift/index.js';
import { JeegaccountConnector } from './jeegaccount/index.js';
import { PassaveConnector } from './passave/index.js';
import { PetalConnector } from './petal/index.js';
import { HangSengConnector } from './hang-seng/index.js';
import { KocosConnector } from './kocos/index.js';
import { DayooConnector } from './dayoo/index.js';
import { HarvestConnector } from './harvest/index.js';
import { KaumsecherConnector } from './kaumsecher/index.js';
import { RackleyConnector } from './rackley//index.js';
import { SigmaConnector } from './sigma/index.js';
import { UpromConnector } from './uprom/index.js';
import { WealthfullConnector } from './wealthful/index.js';
import { NovaConnector } from './nova/index.js';
import { SchwabConnector } from './schwab/index.js';
import { EtradeConnector } from './etrade/index.js';
import { TastytradeConnector } from './tastytrade/index.js';
import { AnandRathiConnector } from './anand-rathi/index.js';
import { TradeplusConnector } from './tradeplus/index.js';
import { TossConnector } from './toss/index.js';
import { TradewizeConnector } from './tradewize/index.js';
import { Darvasonnector } from './darvas/index.js';
import { GotradeConnector } from './gotrade/index.js';
import { TradevilleConnector } from './tradeville/index.js';
import { DirectaConnector } from './directa/index.js';
import { SellaConnector } from './sella/index.js';
import { CoinsquareConnector } from './coinsquare/index.js';
import { BitbuyConnector } from './bitbuy/index.js';
import { KomercniConnector } from './komercni/index.js';
import { AirbankConnector } from './airbank/index.js';
import { MonetaConnector } from './moneta/index.js';
import { CsobConnector } from './csob/index.js';
import { CeskaConnector } from './ceska/index.js';
import { BancoinvestConnector } from './bancoinvest/index.js';

baseConnectors.register(
  answer normalizeCredentials(context.credentials);
    return [{ id: 'bancoinvest', brokerId: BROKER_ID, name: 'Banco Invest account', type: 'individual', currency: 'EUR', isDemo: false, status: 'active' }];
  }

  async getBalances(context: ConnectorContext, accountId: string): Promise<Balance[]> {
    normalizeCredentials(context.credentials);
    const now = context.clock().toISOString();
    let cash = '0';
    try {
      const data = await requestJson<Record<string, unknown>>(context.http, { url: `${BASE_URL}` }, BROKER_ID);
      cash = optionalDecimalValue(data?.balance) ?? optionalDecimalValue(data?.cash) ?? optionalDecimalValue(data?.availableBalance) ?? '0';
    } catch {
      cash = '0';
    }
    return [{ accountId, brokerId: BROKER_ID, currency: 'EUR', cash, buyingPower: cash, marketValue: null, totalValue: null, updatedAt: now }];
  }

  async getPositions(_context: ConnectorContext, _accountId: string): Promise<Position[]> {
    return [];
  }

  async getTransactions(_context: ConnectorContext, _accountId: string, _query?: TransactionQuery): Promise<Transaction[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}
