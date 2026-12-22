import fs from 'node:fs';
import sharp from 'sharp';

const dom = {
  ALPACA: 'alpaca.markets', ANGEL_ONE: 'angelone.in', BACKPACK: 'backpack.exchange', BINANCE: 'binance.com',
  BITBANK: 'bitbank.cc', BITFINEX: 'bitfinex.com', BITFLYER: 'bitflyer.com', BITGET: 'bitget.com',
  BITHUMB: 'bithumb.com', BITMART: 'bitmart.com', BITSTAMP: 'bitstamp.net', BTC_MARKETS: 'btcmarkets.net',
  BYBIT: 'bybit.com', CAPITAL_COM: 'capital.com', CLEAR: 'clear.com.br', COINBASE: 'coinbase.com',
  COINCHECK: 'coincheck.com', COINONE: 'coinone.co.kr', CRYPTO_COM: 'crypto.com', DERIBIT: 'deribit.com',
  DHAN: 'dhan.co', ETORO: 'etoro.com', FIO: 'fio.cz', FREEDOM: 'freedom24.com', FYERS: 'fyers.in',
  GATEIO: 'gate.io', GEMINI: 'gemini.com', GMOCOIN: 'coin.z.com', HTX: 'htx.com', IG: 'ig.com',
  INDEPENDENT_RESERVE: 'independentreserve.com', INDEXA: 'indexacapital.com',
  INTERACTIVE_BROKERS: 'interactivebrokers.com', KIWOOM: 'kiwoom.com', KORBIT: 'korbit.co.kr',
  KRAKEN: 'kraken.com', KUCOIN: 'kucoin.com', LBANK: 'lbank.com', MEXC: 'mexc.com', MOOMOO: 'moomoo.com',
  NDAX: 'ndax.io', OANDA: 'oanda.com', OKX: 'okx.com', PHEMEX: 'phemex.com', PPI: 'ppi.com.ar',
  PUBLIC: 'public.com', QUESTRADE: 'questrade.com', TASTYTRADE: 'tastytrade.com', TIGER: 'itigerup.com',
  TRADEJINI: 'tradejini.com', TRADESTATION: 'tradestation.com', TRADIER: 'tradier.com',
  TRADING212: 'trading212.com', UPBIT: 'upbit.com', UPSTOX: 'upstox.com', WEBULL: 'webull.com',
  XT: 'xt.com', ZERODHA: 'zerodha.com',
};

fs.mkdirSync('assets/icons', { recursive: true });
let ok = 0;
for (const [id, domain] of Object.entries(dom)) {
  try {
    const res = await fetch(`https://www.google.com/s2/favicons?domain=${domain}&sz=128`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const src = Buffer.from(await res.arrayBuffer());
    const png = await sharp(src)
      .resize(60, 60, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .extend({ top: 2, bottom: 2, left: 2, right: 2, background: { r: 255, g: 255, b: 255, alpha: 1 } })
      .flatten({ background: '#ffffff' })
      .png({ palette: true, colors: 64, compressionLevel: 9, quality: 90 })
      .toBuffer();
    fs.writeFileSync(`assets/icons/${id}.png`, png);
    ok++;
  } catch (e) {
    console.log(`skip ${id} (${domain}): ${e.message}`);
  }
}
console.log(`updated ${ok}/${Object.keys(dom).length} icons`);
