import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';

const BROKERS = [
  { file: 'ALPACA', home: 'https://alpaca.markets/', direct: ['https://alpaca.markets/apple-touch-icon.png', 'https://alpaca.markets/favicon.ico'] },
  { file: 'INTERACTIVE_BROKERS', home: 'https://www.interactivebrokers.com/', direct: ['https://www.interactivebrokers.com/apple-touch-icon.png', 'https://www.interactivebrokers.com/favicon.ico'] },
  { file: 'MOOMOO', home: 'https://www.moomoo.com/', direct: ['https://www.moomoo.com/apple-touch-icon.png', 'https://www.moomoo.com/favicon.ico'] },
  { file: 'QUESTRADE', home: 'https://www.questrade.com/', direct: ['https://www.questrade.com/apple-touch-icon.png', 'https://www.questrade.com/favicon.ico'] },
  { file: 'TRADESTATION', home: 'https://www.tradestation.com/', direct: ['https://www.tradestation.com/apple-touch-icon.png', 'https://www.tradestation.com/favicon.ico'] },
  { file: 'TRADIER', home: 'https://tradier.com/', direct: ['https://tradier.com/apple-touch-icon.png', 'https://tradier.com/favicon.ico'] },
  { file: 'WEBULL', home: 'https://www.webull.com/', direct: ['https://www.webull.com/apple-touch-icon.png', 'https://www.webull.com/favicon.ico'] },
  { file: 'ETORO', home: 'https://www.etoro.com/', direct: ['https://www.etoro.com/apple-touch-icon.png', 'https://www.etoro.com/favicon.ico'] },
  { file: 'TRADING212', home: 'https://www.trading212.com/', direct: ['https://www.trading212.com/apple-touch-icon.png', 'https://www.trading212.com/favicon.ico'] },
  { file: 'BINANCE', home: 'https://www.binance.com/', direct: ['https://www.binance.com/apple-touch-icon.png', 'https://www.binance.com/favicon.ico'] },
  { file: 'COINBASE', home: 'https://www.coinbase.com/', direct: ['https://www.coinbase.com/apple-touch-icon.png', 'https://www.coinbase.com/favicon.ico'] },
  { file: 'KRAKEN', home: 'https://www.kraken.com/', direct: ['https://www.kraken.com/apple-touch-icon.png', 'https://www.kraken.com/favicon.ico'] },
  { file: 'UPSTOX', home: 'https://upstox.com/', direct: ['https://upstox.com/apple-touch-icon.png', 'https://upstox.com/favicon.ico'] },
  { file: 'ZERODHA', home: 'https://zerodha.com/', direct: ['https://zerodha.com/apple-touch-icon.png', 'https://zerodha.com/favicon.ico'] },
  { file: 'CLEAR', home: 'https://www.clear.com.br/', direct: [
    'https://web.xpi.com.br/clear/wp-content/themes/xpi-acquisition-clear/assets/images/favicon/128.png',
    'https://web.xpi.com.br/clear-new/wp-content/themes/xpi-clear/assets/images/favicon/128.png',
    'https://www.clear.com.br/apple-touch-icon.png',
    'https://www.clear.com.br/favicon.ico',
  ] },
  { file: 'DEMO', monogram: '#1f6feb' },
];

const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; OpenBrokerIconFetcher/1.0)' };
const outDir = path.join(process.cwd(), 'assets/icons');
fs.mkdirSync(outDir, { recursive: true });
const keep = new Set(BROKERS.map((broker) => `${broker.file}.png`));
for (const name of fs.readdirSync(outDir)) {
  if (!keep.has(name)) fs.rmSync(path.join(outDir, name), { force: true });
}

function absolutize(href, home) {
  try { return new URL(href, home).toString(); } catch { return null; }
}

async function discoverIcons(home) {
  try {
    const response = await fetch(home, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (!response.ok) return [];
    const html = await response.text();
    const icons = [];
    const pattern = /<link\b[^>]*>/gi;
    for (const tag of html.match(pattern) ?? []) {
      const rel = /rel=["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? '';
      if (!rel.includes('icon')) continue;
      const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
      if (!href || href.startsWith('data:')) continue;
      const url = absolutize(href, home);
      if (url) icons.push(url);
    }
    return icons;
  } catch { return []; }
}

async function download(url) {
  try {
    const response = await fetch(url, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    if (!response.ok) return null;
    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 50) return null;
    if (type.includes('text/html') || buffer.subarray(0, 15).toString('utf8').toLowerCase().includes('<!doctype')) return null;
    return buffer;
  } catch { return null; }
}

async function toPng(buffer) {
  const tempDir = fs.mkdtempSync('/tmp/icon-');
  const raw = path.join(tempDir, 'raw');
  fs.writeFileSync(raw, buffer);
  try {
    await sharp(raw, { density: 384 }).resize(64, 64, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(path.join(tempDir, 'out.png'));
    return fs.readFileSync(path.join(tempDir, 'out.png'));
  } catch {
    try {
      execFileSync('convert', [raw, '-background', 'none', '-resize', '64x64', '-gravity', 'center', '-extent', '64x64', path.join(tempDir, 'out.png')], { stdio: 'ignore' });
      return fs.readFileSync(path.join(tempDir, 'out.png'));
    } catch { return null; }
  }
}

const report = [];
let missing = 0;
for (const broker of BROKERS) {
  const target = path.join(outDir, `${broker.file}.png`);
  if (broker.monogram) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="12" fill="${broker.monogram}"/><text x="32" y="42" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" font-weight="700" text-anchor="middle" fill="#ffffff">D</text></svg>`;
    await sharp(Buffer.from(svg)).png().toFile(target);
    report.push(`${broker.file}\tmonogram (no official logo) OK`);
    continue;
  }
  const discovered = await discoverIcons(broker.home);
  const candidates = [...new Set([...discovered, ...broker.direct])];
  let done = false;
  const attempts = [];
  for (const url of candidates) {
    const buffer = await download(url);
    if (!buffer) { attempts.push(`${url} (download)`); continue; }
    const png = await toPng(buffer);
    if (!png) { attempts.push(`${url} (decode)`); continue; }
    fs.writeFileSync(target, png);
    report.push(`${broker.file}\tOK\t${url}`);
    done = true;
    break;
  }
  if (!done) {
    missing += 1;
    report.push(`${broker.file}\tMISSING\t${attempts.join('; ')}`);
  }
}
fs.writeFileSync(path.join(process.cwd(), 'icons-report.txt'), report.join('\n') + `\nMISSING_COUNT:${missing}\n`);
console.log(report.join('\n'));
console.log('MISSING_COUNT:', missing);
