import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultRegistry, isOpenBrokerError } from '../src/index.js';
import type { Connector, Credentials } from '../src/index.js';
import {
  BackpackConnector,
  BitfinexConnector,
  BitgetConnector,
  BithumbConnector,
  BitmartConnector,
  BitstampConnector,
  CoincheckConnector,
  CoinoneConnector,
  CryptoComConnector,
  DeribitConnector,
  GateioConnector,
  HtxConnector,
  IndependentReserveConnector,
  KorbitConnector,
  KuCoinConnector,
  LbankConnector,
  MexcConnector,
  PhemexConnector,
  UpbitConnector,
  XtConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('batch 3 connectors are registered read-only', () => {
  const registry = createDefaultRegistry();
  const ids = [
    'BITSTAMP', 'BITFINEX', 'KUCOIN', 'GATEIO', 'CRYPTO_COM', 'BITGET', 'MEXC', 'HTX', 'UPBIT', 'BITHUMB',
    'COINONE', 'KORBIT', 'COINCHECK', 'BACKPACK', 'DERIBIT', 'BITMART', 'LBANK', 'XT', 'PHEMEX', 'INDEPENDENT_RESERVE',
  ];
  for (const id of ids) {
    const connector = registry.get(id);
    assert.ok(connector);
    assert.equal(connector.metadata.id, id);
    assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
    assert.ok(connector.metadata.documentationUrl);
    assert.ok(connector.metadata.icon);
  }
});

test('Bitstamp connector reads balances, holdings and transactions', async () => {
  const credentials = { apiKey: 'bitstamp-key', apiSecret: 'bitstamp-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-Auth'], 'BITSTAMP bitstamp-key');
    assert.ok(request.headers?.['X-Auth-Signature']);
    if (url.pathname === '/api/v2/account_balances/') {
      return jsonBody([{ currency: 'BTC', total: '0.5', available: '0.4' }]);
    }
    if (url.pathname === '/api/v2/user_transactions/') {
      return jsonBody([{ id: 1, type: '0', datetime: 1796119200, currency: 'USD', amount: '1000', usd: '1000', fee: '0' }]);
    }
    throw new Error(`Unexpected Bitstamp URL: ${url.toString()}`);
  });
  const connector = new BitstampConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitstamp-main');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  assert.equal((await connector.getPositions(context, 'bitstamp-main'))[0]?.quantity, '0.5');
  const transactions = await connector.getTransactions(context, 'bitstamp-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.amount, '1000');
});

test('Bitfinex connector reads wallets, positions and trade history', async () => {
  const credentials = { apiKey: 'bitfinex-key', apiSecret: 'bitfinex-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['bfx-apikey'], credentials.apiKey);
    assert.ok(request.headers?.['bfx-signature']);
    if (url.pathname === '/v2/auth/r/wallets') {
      return jsonBody([['exchange', 'BTC', '0.5', '0', '0.4', null, null]]);
    }
    if (url.pathname === '/v2/auth/r/positions') {
      return jsonBody([['tBTCUSD', 'ACTIVE', '-2', '50000', null, '100', null, '10']]);
    }
    if (url.pathname === '/v2/auth/r/trades/hist') {
      return jsonBody([['1', 'tBTCUSD', 1796119200000, 'o1', '-0.1', '50000', 'LIMIT', '50000', null, '-1', 'USD', 'cid']]);
    }
    throw new Error(`Unexpected Bitfinex URL: ${url.toString()}`);
  });
  const connector = new BitfinexConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'bitfinex-main'))[0]?.cash, '0.5');
  const positions = await connector.getPositions(context, 'bitfinex-main');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '2');
  const transactions = await connector.getTransactions(context, 'bitfinex-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '5000');
  assert.equal(transactions[0]?.fee, '-1');
});

test('KuCoin connector reads accounts and fills', async () => {
  const credentials = { apiKey: 'kucoin-key', apiSecret: 'kucoin-secret', passphrase: 'kucoin-pass' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['KC-API-KEY'], credentials.apiKey);
    assert.ok(request.headers?.['KC-API-SIGN']);
    assert.ok(request.headers?.['KC-API-PASSPHRASE']);
    if (url.pathname === '/api/v1/accounts') {
      return jsonBody({ code: '200000', data: [{ currency: 'USDT', type: 'trade', balance: '100', available: '80', holds: '20' }] });
    }
    if (url.pathname === '/api/v1/fills') {
      return jsonBody({
        code: '200000',
        data: [{ symbol: 'BTC-USDT', tradeId: 't1', side: 'sell', price: '50000', size: '0.1', fee: '0.01', feeCurrency: 'USDT', createdAt: 1796119200000 }],
      });
    }
    throw new Error(`Unexpected KuCoin URL: ${url.toString()}`);
  });
  const connector = new KuCoinConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'kucoin-main');
  assert.equal(balances[0]?.cash, '100');
  assert.equal(balances[0]?.buyingPower, '80');
  const transactions = await connector.getTransactions(context, 'kucoin-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '5000');
});

test('Gate.io connector reads spot accounts, holdings and trades', async () => {
  const credentials = { apiKey: 'gate-key', apiSecret: 'gate-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.KEY, credentials.apiKey);
    assert.ok(request.headers?.SIGN);
    if (url.pathname === '/api/v4/spot/accounts') {
      return jsonBody([{ currency: 'BTC', available: '0.4', locked: '0.1' }]);
    }
    if (url.pathname === '/api/v4/spot/my_trades') {
      return jsonBody([{ id: 1, create_time_ms: 1796119200000, currency_pair: 'BTC_USDT', side: 'buy', amount: '0.1', price: '50000', fee: '0.01', fee_currency: 'USDT' }]);
    }
    throw new Error(`Unexpected Gate.io URL: ${url.toString()}`);
  });
  const connector = new GateioConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'gateio-main'))[0]?.cash, '0.5');
  assert.equal((await connector.getPositions(context, 'gateio-main'))[0]?.quantity, '0.5');
  const transactions = await connector.getTransactions(context, 'gateio-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000');
});

test('Crypto.com connector reads accounts, positions and trades', async () => {
  const credentials = { apiKey: 'crypto-key', apiSecret: 'crypto-secret' };
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/exchange/v1/private/get-account-summary') {
      return jsonBody({ code: 0, result: { accounts: [{ currency: 'USDT', balance: '1000', available: '900' }] } });
    }
    if (url.pathname === '/exchange/v1/private/get-positions') {
      return jsonBody({ code: 0, result: { data: [{ instrument_name: 'BTCUSD-PERP', quantity: '-1', avg_price: '50000', mark_price: '49000', market_value: '49000', unrealized_pnl: '1000' }] } });
    }
    if (url.pathname === '/exchange/v1/private/get-trades') {
      return jsonBody({ code: 0, result: { data: [{ id: 't1', instrument_name: 'BTC_USDT', side: 'SELL', traded_price: '49000', traded_quantity: '0.5', traded_time: 1796119200000, fee: '0.01', fee_currency: 'USDT' }] } });
    }
    throw new Error(`Unexpected Crypto.com URL: ${url.toString()}`);
  });
  const connector = new CryptoComConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'cryptocom-main'))[0]?.cash, '1000');
  const positions = await connector.getPositions(context, 'cryptocom-main');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.marketValue, '49000');
  const transactions = await connector.getTransactions(context, 'cryptocom-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '24500');
});

test('Bitget connector reads assets, positions and fills', async () => {
  const credentials = { apiKey: 'bitget-key', apiSecret: 'bitget-secret', passphrase: 'bitget-pass' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['ACCESS-KEY'], credentials.apiKey);
    assert.ok(request.headers?.['ACCESS-SIGN']);
    if (url.pathname === '/api/v2/account/assets') {
      return jsonBody({ code: '00000', data: [{ coin: 'USDT', available: '100', frozen: '20' }] });
    }
    if (url.pathname === '/api/v2/mix/position/all-position') {
      return jsonBody({ code: '00000', data: [{ symbol: 'BTCUSDT', holdSide: 'short', total: '0.5', avgPrice: '50000', markPrice: '49000', unrealizedPL: '500', marginCoin: 'USDT' }] });
    }
    if (url.pathname === '/api/v2/spot/trade/fills') {
      return jsonBody({ code: '00000', data: { list: [{ tradeId: 't1', symbol: 'BTCUSDT', side: 'buy', price: '50000', size: '0.1', fee: '0.05', feeCoin: 'USDT', createTime: 1796119200000 }] } });
    }
    throw new Error(`Unexpected Bitget URL: ${url.toString()}`);
  });
  const connector = new BitgetConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.getBalances(context, 'bitget-main'))[0]?.cash, '120');
  const positions = await connector.getPositions(context, 'bitget-main');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.marketValue, '24500');
  const transactions = await connector.getTransactions(context, 'bitget-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.amount, '-5000');
});

test('MEXC connector reads balances and symbol trades', async () => {
  const credentials = { apiKey: 'mexc-key', apiSecret: 'mexc-secret', symbol: 'BTCUSDT' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-MEXC-APIKEY'], credentials.apiKey);
    assert.ok(url.searchParams.get('signature'));
    if (url.pathname === '/api/v3/account') {
      return jsonBody({ balances: [{ asset: 'USDT', free: '100', locked: '20' }] });
    }
    if (url.pathname === '/api/v3/myTrades') {
      assert.equal(url.searchParams.get('symbol'), 'BTCUSDT');
      return jsonBody([{ id: 1, symbol: 'BTCUSDT', isBuyer: false, qty: '0.1', price: '50000', quoteQty: '5000', commission: '0.01', commissionAsset: 'USDT', time: 1796119200000 }]);
    }
    throw new Error(`Unexpected MEXC URL: ${url.toString()}`);
  });
  const connector = new MexcConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'mexc-main');
  assert.equal(balances[0]?.cash, '120');
  assert.equal(balances[0]?.buyingPower, '100');
  const transactions = await connector.getTransactions(context, 'mexc-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '5000');
});

test('HTX connector reads accounts, balances and match results', async () => {
  const credentials = { apiKey: 'htx-key', apiSecret: 'htx-secret', symbol: 'btcusdt' };
  const http = new MockHttpClient((_request, url) => {
    assert.ok(url.searchParams.get('AccessKeyId'));
    assert.ok(url.searchParams.get('Signature'));
    if (url.pathname === '/v1/account/accounts') {
      return jsonBody({ status: 'ok', data: [{ id: 123, type: 'spot', state: 'working' }] });
    }
    if (url.pathname === '/v1/account/accounts/123/balance') {
      return jsonBody({ status: 'ok', data: { list: [{ currency: 'usdt', type: 'trade', balance: '100' }, { currency: 'usdt', type: 'frozen', balance: '20' }] } });
    }
    if (url.pathname === '/v1/order/matchresults') {
      return jsonBody({ status: 'ok', data: [{ id: 1, symbol: 'btcusdt', type: 'buy-limit', price: '50000', 'filled-amount': '0.1', 'filled-fees': '0.01', 'fee-currency': 'usdt', 'created-at': 1796119200000 }] });
    }
    throw new Error(`Unexpected HTX URL: ${url.toString()}`);
  });
  const connector = new HtxConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, '123');
  const balances = await connector.getBalances(context, '123');
  assert.equal(balances[0]?.cash, '120');
  assert.equal(balances[0]?.buyingPower, '100');
  const transactions = await connector.getTransactions(context, '123', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000');
});

test('Batch 3 connectors map auth errors and never echo credentials', async () => {
  const cases: Array<{ connector: Connector; credentials: Credentials; secrets: string[] }> = [
    { connector: new BitstampConnector(), credentials: { apiKey: 'bs-secret-key', apiSecret: 'bs-secret-value' }, secrets: ['bs-secret-key', 'bs-secret-value'] },
    { connector: new BitfinexConnector(), credentials: { apiKey: 'bfx-secret-key', apiSecret: 'bfx-secret-value' }, secrets: ['bfx-secret-key', 'bfx-secret-value'] },
    { connector: new KuCoinConnector(), credentials: { apiKey: 'kc-secret-key', apiSecret: 'kc-secret-value', passphrase: 'kc-secret-pass' }, secrets: ['kc-secret-key', 'kc-secret-value', 'kc-secret-pass'] },
    { connector: new GateioConnector(), credentials: { apiKey: 'gate-secret-key', apiSecret: 'gate-secret-value' }, secrets: ['gate-secret-key', 'gate-secret-value'] },
    { connector: new CryptoComConnector(), credentials: { apiKey: 'crypto-secret-key', apiSecret: 'crypto-secret-value' }, secrets: ['crypto-secret-key', 'crypto-secret-value'] },
    { connector: new BitgetConnector(), credentials: { apiKey: 'bg-secret-key', apiSecret: 'bg-secret-value', passphrase: 'bg-secret-pass' }, secrets: ['bg-secret-key', 'bg-secret-value', 'bg-secret-pass'] },
    { connector: new MexcConnector(), credentials: { apiKey: 'mxc-secret-key', apiSecret: 'mxc-secret-value' }, secrets: ['mxc-secret-key', 'mxc-secret-value'] },
    { connector: new HtxConnector(), credentials: { apiKey: 'htx-secret-key', apiSecret: 'htx-secret-value' }, secrets: ['htx-secret-key', 'htx-secret-value'] },
    { connector: new UpbitConnector(), credentials: { apiKey: 'up-secret-key', apiSecret: 'up-secret-value' }, secrets: ['up-secret-key', 'up-secret-value'] },
    { connector: new BithumbConnector(), credentials: { apiKey: 'bt-secret-key', apiSecret: 'bt-secret-value' }, secrets: ['bt-secret-key', 'bt-secret-value'] },
    { connector: new CoinoneConnector(), credentials: { apiKey: 'co-secret-key', apiSecret: 'co-secret-value' }, secrets: ['co-secret-key', 'co-secret-value'] },
    { connector: new KorbitConnector(), credentials: { apiKey: 'kb-secret-key', apiSecret: 'kb-secret-value' }, secrets: ['kb-secret-key', 'kb-secret-value'] },
    { connector: new CoincheckConnector(), credentials: { apiKey: 'cc-secret-key', apiSecret: 'cc-secret-value' }, secrets: ['cc-secret-key', 'cc-secret-value'] },
    { connector: new BackpackConnector(), credentials: { apiKey: 'bp-secret-key', apiSecret: Buffer.alloc(32, 5).toString('base64') }, secrets: ['bp-secret-key'] },
    { connector: new DeribitConnector(), credentials: { apiKey: 'db-secret-key', apiSecret: 'db-secret-value' }, secrets: ['db-secret-key', 'db-secret-value'] },
    { connector: new BitmartConnector(), credentials: { apiKey: 'bm-secret-key', apiSecret: 'bm-secret-value', memo: 'bm-secret-memo' }, secrets: ['bm-secret-key', 'bm-secret-value', 'bm-secret-memo'] },
    { connector: new LbankConnector(), credentials: { apiKey: 'lb-secret-key', apiSecret: 'lb-secret-value' }, secrets: ['lb-secret-key', 'lb-secret-value'] },
    { connector: new XtConnector(), credentials: { apiKey: 'xt-secret-key', apiSecret: 'xt-secret-value' }, secrets: ['xt-secret-key', 'xt-secret-value'] },
    { connector: new PhemexConnector(), credentials: { apiKey: 'px-secret-key', apiSecret: 'px-secret-value' }, secrets: ['px-secret-key', 'px-secret-value'] },
    { connector: new IndependentReserveConnector(), credentials: { apiKey: 'ir-secret-key', apiSecret: 'ir-secret-value' }, secrets: ['ir-secret-key', 'ir-secret-value'] },
  ];
  for (const entry of cases) {
    const secret = entry.secrets[entry.secrets.length - 1] as string;
    const http = new MockHttpClient(() => jsonBody({ message: `invalid ${secret}`, error: `invalid ${secret}`, msg: `invalid ${secret}`, mc: `invalid ${secret}`, errmsg: `invalid ${secret}`, error_message: `invalid ${secret}` }, 401));
    await assert.rejects(
      () => entry.connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: entry.credentials }, http, clock }),
      (error: unknown) => {
        assert.ok(isOpenBrokerError(error));
        assert.equal(error.code, 'AUTH_FAILED');
        const serialized = JSON.stringify({ message: error.message, details: error.details });
        for (const value of entry.secrets) assert.ok(!serialized.includes(value), `${entry.connector.metadata.id} error output must not contain a credential: ${serialized}`);
        return true;
      },
    );
  }
});
