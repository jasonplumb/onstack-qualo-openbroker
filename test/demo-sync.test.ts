import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MemoryStorage,
  OpenBrokerError,
  createOpenBroker,
  decryptCredentials,
  generateEncryptionKey,
  isOpenBrokerError,
  parseEncryptionKey,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

test('demo connector connects, syncs and disconnects end to end with encrypted storage', async () => {
  const storage = new MemoryStorage();
  const encryptionKey = generateEncryptionKey();
  const fixedNow = new Date('2026-12-15T12:00:00.000Z');
  const openbroker = createOpenBroker({
    storage,
    encryptionKey,
    clock: () => fixedNow,
  });

  assert.deepEqual(
    openbroker.listConnectors().map((connector) => connector.id),
[
      'ALICEBLUE',
      'ALPACA',
      'ANGEL_ONE',
      'ARROW',
      'BIGUL',
      'BINANCE',
      'BIT2C',
      'BITBANK',
      'BITEXEN',
      'BITFLYER',
      'BITHUMB',
      'BITLO',
      'BITPANDA',
      'BTC_MARKETS',
      'BTCTURK',
      'BYBIT',
      'CAPITAL_COM',
      'CLEAR',
      'COINBASE',
      'COINCHECK',
      'COINJAR',
      'COINONE',
      'COINSPOT',
      'COMDIRECT',
      'CONCORD',
      'CREDITAS',
      'DB_SECURITIES',
      'DEFINEDGE',
      'DEMO',
      'DHAN',
      'DNSE',
      'DUKASCOPY',
      'EFG_HERMES',
      'EGXAPI',
      'ESPRESSO',
      'ESUN',
      'ETORO',
      'EXNESS',
      'FIO',
      'FIRSTOCK',
      'FIRSTSEC',
      'FIVEPAISA',
      'FLATTRADE',
      'FREEDOM',
      'FUBON',
      'FUTU',
      'FUTURA',
      'FYERS',
      'GMOCOIN',
      'GROWW',
      'HDFC_SECURITIES',
      'HUANAN',
      'ICICI_DIRECT',
      'IG',
      'IIFL',
      'INDEPENDENT_RESERVE',
      'INDEXA',
      'INDIRA',
      'INDMONEY',
      'INNOVESTX',
      'INTERACTIVE_BROKERS',
      'IOL',
      'JMFINANCIAL',
      'KABU',
      'KB_SECURITIES',
      'KGI',
      'KIS',
      'KIWOOM',
      'KORBIT',
      'KOTAK',
      'KRAKEN',
      'KUZEY',
      'LONGRIDGE',
      'LS_SECURITIES',
      'LUNO',
      'MASTERLINK',
      'MEGA',
      'MERITZ',
      'MOOMOO',
      'MOTILAL_OSWAL',
      'MSTOCK',
      'NDAX',
      'NEWTON',
      'NH_INVESTMENT',
      'NIRMAL_BANG',
      'NUBRA',
      'NUVAMA',
      'OANDA',
      'OKX',
      'PARIBU',
      'PAYTM_MONEY',
      'PLCAPITAL',
      'POCKETFUL',
      'POEMS',
      'PPI',
      'PRESIDENT',
      'PUBLIC',
      'QUESTRADE',
      'RAKUTEN_WALLET',
      'REVOLUTX',
      'ROBINHOOD_CRYPTO',
      'RUPEEZY',
      'SAHI',
      'SAMCO',
      'SAXO',
      'SETTRADE',
      'SHAKEPAY',
      'SHAREKHAN',
      'SHOONYA',
      'SINOPAC',
      'SMC',
      'SSI',
      'STOXKART',
      'TACHIBANA',
      'TAISHIN',
      'TCBS',
      'TIGER',
      'TRADEJINI',
      'TRADESMART',
      'TRADESTATION',
      'TRADIER',
      'TRADING212',
      'UPBIT',
      'UPSTOX',
      'USMART',
      'VALR',
      'VALUABLE_CAPITAL',
      'VENTURA',
      'WEBULL',
      'YUANTA',
      'YUANTA_KR',
      'ZEBU',
      'ZERODHA',
    ]
  );

  const connection = await openbroker.connect('demo', 'user-a');
  assert.equal(connection.brokerId, 'DEMO');
  assert.equal(connection.userId, 'user-a');
  assert.equal(connection.connectedAt, fixedNow.toISOString());

  const stored = await storage.getConnection('user-a', 'DEMO');
  assert.ok(stored);
  assert.deepEqual(Object.keys(stored.credentials).sort(), [
    'alg',
    'ciphertext',
    'iv',
    'tag',
    'version',
  ]);
  assert.deepEqual(
    decryptCredentials(
      stored.credentials,
      parseEncryptionKey(encryptionKey),
      'user-a',
      'DEMO',
    ),
    { mode: 'demo' },
  );
  assert.equal(stored.userId, 'user-a');

  const result = await openbroker.sync('user-a');
  assert.equal(result.userId, 'user-a');
  assert.equal(result.syncedAt, fixedNow.toISOString());
  assert.equal(result.brokers.length, 1);
  const demo = result.brokers[0];
  assert.ok(demo);
  assert.equal(demo.brokerId, 'DEMO');
  assert.equal(demo.status, 'ok');
  assert.equal(demo.accounts.length, 2);

  const invest = demo.accounts.find((entry) => entry.account.id === 'demo-invest');
  assert.ok(invest);
  assert.equal(invest.account.type, 'individual');
  assert.equal(invest.account.currency, 'USD');
  assert.equal(invest.balances[0]?.cash, '1200.5');
  assert.equal(invest.positions.length, 1);
  assert.equal(invest.positions[0]?.symbol, 'AAPL');
  assert.equal(invest.positions[0]?.costBasis, '1025');
  assert.equal(invest.positions[0]?.marketValue, '1157.5');
  assert.equal(invest.positions[0]?.unrealizedPnl, '132.5');
  assert.deepEqual(
    invest.transactions.map((transaction) => transaction.type),
    ['dividend', 'buy', 'deposit'],
  );

  const isa = demo.accounts.find((entry) => entry.account.id === 'demo-isa');
  assert.ok(isa);
  assert.equal(isa.account.type, 'isa');
  assert.equal(isa.account.currency, 'GBP');
  assert.equal(isa.positions[0]?.symbol, 'VWRL');
  assert.equal(isa.positions[0]?.assetClass, 'etf');
  assert.equal(isa.transactions[0]?.type, 'fee');

  assert.deepEqual(await storage.getSyncSnapshot('user-a'), result);

  const otherUser = await openbroker.sync('user-b');
  assert.deepEqual(otherUser.brokers, []);
  assert.equal(await openbroker.getConnection('user-b', 'DEMO'), null);

  await openbroker.disconnect('DEMO', 'user-a');
  assert.equal(await openbroker.getConnection('user-a', 'DEMO'), null);
  await assert.rejects(
    () => openbroker.disconnect('DEMO', 'user-a'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'NOT_CONNECTED',
  );
  await assert.rejects(
    () => openbroker.connect('UNKNOWN', 'user-a', {}),
    (error: unknown) => error instanceof OpenBrokerError && error.code === 'UNKNOWN_BROKER',
  );
});

test('Alpaca connection syncs end to end through OpenBroker with mocked HTTP', async () => {
  const storage = new MemoryStorage();
  const encryptionKey = generateEncryptionKey();
  const fixedNow = new Date('2026-12-15T12:00:00.000Z');
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method ?? 'GET', 'GET');
    if (url.pathname === '/v2/account') {
      return jsonBody({
        id: 'alpaca-account-1',
        status: 'ACTIVE',
        currency: 'USD',
        cash: '1000',
        buying_power: '1000',
        equity: '1500',
        long_market_value: '500',
        short_market_value: '0',
      });
    }
    if (url.pathname === '/v2/positions') {
      return jsonBody([
        {
          symbol: 'AAPL',
          asset_class: 'us_equity',
          qty: '2',
          side: 'long',
          avg_entry_price: '200',
          current_price: '250',
          cost_basis: '400',
          market_value: '500',
          unrealized_pl: '100',
        },
      ]);
    }
    if (url.pathname === '/v2/account/activities') {
      return jsonBody([
        {
          activity_type: 'CSD',
          id: 'dep-1',
          date: '2026-12-01',
          net_amount: '1000',
          currency: 'USD',
          status: 'executed',
        },
      ]);
    }
    throw new Error(`Unexpected Alpaca URL: ${url.toString()}`);
  });
  const openbroker = createOpenBroker({
    storage,
    encryptionKey,
    httpClient: http,
    clock: () => fixedNow,
  });

  const connection = await openbroker.connect('alpaca', 'user-a', {
    apiKey: 'test-alpaca-key',
    apiSecret: 'test-alpaca-secret',
    environment: 'paper',
  });
  assert.equal(connection.brokerId, 'ALPACA');

  const stored = await storage.getConnection('user-a', 'ALPACA');
  assert.ok(stored);
  assert.deepEqual(Object.keys(stored.credentials).sort(), [
    'alg',
    'ciphertext',
    'iv',
    'tag',
    'version',
  ]);
  const storedText = JSON.stringify(stored);
  assert.ok(!storedText.includes('test-alpaca-key'));
  assert.ok(!storedText.includes('test-alpaca-secret'));

  const result = await openbroker.sync('user-a');
  assert.equal(result.brokers.length, 1);
  const alpaca = result.brokers[0];
  assert.ok(alpaca);
  assert.equal(alpaca.brokerId, 'ALPACA');
  assert.equal(alpaca.status, 'ok');
  assert.equal(alpaca.accounts.length, 1);
  const entry = alpaca.accounts[0];
  assert.ok(entry);
  assert.equal(entry.account.id, 'alpaca-account-1');
  assert.equal(entry.account.isDemo, true);
  assert.equal(entry.balances[0]?.cash, '1000');
  assert.equal(entry.balances[0]?.marketValue, '500');
  assert.equal(entry.balances[0]?.totalValue, '1500');
  assert.equal(entry.positions[0]?.symbol, 'AAPL');
  assert.equal(entry.positions[0]?.costBasis, '400');
  assert.equal(entry.transactions[0]?.type, 'deposit');
  assert.equal(entry.transactions[0]?.amount, '1000');

  await openbroker.disconnect('ALPACA', 'user-a');
  assert.equal(await openbroker.getConnection('user-a', 'ALPACA'), null);
});
