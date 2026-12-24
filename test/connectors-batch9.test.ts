import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import {
  BitmexConnector,
  createDefaultRegistry,
  DeltaConnector,
  IcrypexConnector,
  isOpenBrokerError,
  MaxConnector,
  NovadaxConnector,
  ZaifConnector,
} from '../src/index.js';
import type { Connector, Credentials } from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

const BATCH_IDS = ['BITMEX', 'DELTA', 'NOVADAX', 'MAX', 'ICRYPEX', 'ZAIF'];

test('batch 9 connectors are registered read-only', () => {
  const registry = createDefaultRegistry();
  for (const id of BATCH_IDS) {
    const connector = registry.get(id);
    assert.ok(connector, `${id} is registered`);
    assert.equal(connector.metadata.id, id);
    assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
    assert.ok(connector.metadata.documentationUrl);
    assert.ok(connector.metadata.icon);
  }
});

test('BitMEX connector signs requests and reads margin, positions and wallet history', async () => {
  const credentials = { apiKey: 'bm-key', apiSecret: 'bm-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['api-key'], 'bm-key');
    const expires = request.headers?.['api-expires'];
    assert.equal(expires, '1797336010');
    const pathWithQuery = `${url.pathname}${url.search}`;
    const expected = createHmac('sha256', 'bm-secret').update(`GET${pathWithQuery}${expires}`).digest('hex');
    assert.equal(request.headers?.['api-signature'], expected);
    if (url.pathname === '/api/v1/user/margin') {
      return jsonBody([
        { account: 1, currency: 'XBt', walletBalance: 263542, marginBalance: 250000000, availableMargin: 200000000 },
        { account: 1, currency: 'USDt', walletBalance: 100, marginBalance: 100, availableMargin: 100 },
      ]);
    }
    if (url.pathname === '/api/v1/position') {
      return jsonBody([
        {
          account: 1,
          symbol: 'XBTUSD',
          currency: 'XBt',
          currentQty: -100,
          avgEntryPrice: 50000,
          currentCost: -200000,
          unrealisedPnl: 5000,
          markPrice: 49000,
        },
      ]);
    }
    if (url.pathname === '/api/v1/user/walletHistory') {
      return jsonBody([
        {
          transactID: 'tx1',
          currency: 'XBt',
          transactType: 'Deposit',
          amount: 100000000,
          fee: 2000,
          transactStatus: 'Confirmed',
          transactTime: '2026-12-01T10:00:00.000Z',
          text: 'Deposit',
        },
      ]);
    }
    throw new Error(`Unexpected BitMEX URL: ${url.toString()}`);
  });
  const connector = new BitmexConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitmex-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '2.5');
  assert.equal(balances[0]?.buyingPower, '2');
  assert.equal(balances[1]?.currency, 'USDT');
  assert.equal(balances[1]?.cash, '100');
  const positions = await connector.getPositions(context, 'bitmex-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'XBTUSD');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '100');
  assert.equal(positions[0]?.currency, 'BTC');
  assert.equal(positions[0]?.costBasis, '-0.002');
  assert.equal(positions[0]?.unrealizedPnl, '0.00005');
  const transactions = await connector.getTransactions(context, 'bitmex-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.status, 'settled');
  assert.equal(transactions[0]?.currency, 'BTC');
  assert.equal(transactions[0]?.amount, '1');
  assert.equal(transactions[0]?.fee, '0.00002');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Delta Exchange connector signs requests and reads balances, positions and wallet transactions', async () => {
  const credentials = { apiKey: 'dl-key', apiSecret: 'dl-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['api-key'], 'dl-key');
    assert.equal(request.headers?.timestamp, '1797336000');
    const expected = createHmac('sha256', 'dl-secret').update(`GET1797336000${url.pathname}${url.search}`).digest('hex');
    assert.equal(request.headers?.signature, expected);
    if (url.pathname === '/v2/wallet/balances') {
      return jsonBody({
        success: true,
        result: [
          { asset_symbol: 'BTC', balance: '0.5', available_balance: '0.4', position_margin: '0.05', order_margin: '0' },
          { asset_symbol: 'INR', balance: '1000', available_balance: '1000', position_margin: '0', order_margin: '0' },
        ],
      });
    }
    if (url.pathname === '/v2/positions/margined') {
      return jsonBody({
        success: true,
        result: [
          {
            product_symbol: 'BTCUSD',
            size: '-10',
            entry_price: '48000',
            mark_price: '50000',
            margin: '0.01',
            unrealized_pnl: '0.002',
            product: { symbol: 'BTCUSD', description: 'Bitcoin Perpetual', quoting_asset: { symbol: 'USD' } },
          },
        ],
      });
    }
    if (url.pathname === '/v2/wallet/transactions') {
      return jsonBody({
        success: true,
        result: [
          { id: 7, amount: '-0.1', balance: '0.5', transaction_type: 'withdrawal', asset_symbol: 'BTC', created_at: 1796119200000 },
        ],
      });
    }
    throw new Error(`Unexpected Delta URL: ${url.toString()}`);
  });
  const connector = new DeltaConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'delta-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  assert.equal(balances[0]?.totalValue, '0.55');
  const positions = await connector.getPositions(context, 'delta-main');
  assert.equal(positions[0]?.symbol, 'BTCUSD');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '10');
  assert.equal(positions[0]?.currency, 'USD');
  assert.equal(positions[0]?.price, '50000');
  assert.equal(positions[0]?.marketValue, '500000');
  assert.equal(positions[0]?.unrealizedPnl, '0.002');
  const transactions = await connector.getTransactions(context, 'delta-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'withdrawal');
  assert.equal(transactions[0]?.amount, '-0.1');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('NovaDAX connector signs requests and reads balances and fills', async () => {
  const credentials = { apiKey: 'nv-key', apiSecret: 'nv-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-Nova-Access-Key'], 'nv-key');
    assert.equal(request.headers?.['X-Nova-Timestamp'], '1797336000000');
    const query = url.searchParams.toString();
    const expected = createHmac('sha256', 'nv-secret').update(`GET\n${url.pathname}\n${query}\n1797336000000`).digest('hex');
    assert.equal(request.headers?.['X-Nova-Signature'], expected);
    if (url.pathname === '/v1/account/getBalance') {
      return jsonBody({
        code: 'A10000',
        message: 'Success',
        data: [
          { currency: 'BTC', balance: '0.5', hold: '0.1', available: '0.4' },
          { currency: 'BRL', balance: '1000', hold: '0', available: '1000' },
        ],
      });
    }
    if (url.pathname === '/v1/orders/fills') {
      return jsonBody({
        code: 'A10000',
        message: 'Success',
        data: [
          { id: 11, orderId: 10, symbol: 'BTC_BRL', side: 'BUY', price: '500000', amount: '0.01', fee: '0.00001', feeCurrency: 'BTC', feeAmount: '0.00001', role: 'TAKER', timestamp: 1796119200000 },
        ],
      });
    }
    throw new Error(`Unexpected NovaDAX URL: ${url.toString()}`);
  });
  const connector = new NovadaxConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'novadax-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'novadax-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.quantity, '0.5');
  assert.equal(positions[0]?.currency, 'BRL');
  const transactions = await connector.getTransactions(context, 'novadax-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.currency, 'BRL');
  assert.equal(transactions[0]?.amount, '-5000');
  assert.equal(transactions[0]?.fee, '0.00001');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('MAX connector signs requests and reads balances, trades and deposits', async () => {
  const credentials = { apiKey: 'mx-key', apiSecret: 'mx-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-MAX-ACCESSKEY'], 'mx-key');
    const payload = request.headers?.['X-MAX-PAYLOAD'] as string;
    const decoded = JSON.parse(Buffer.from(payload, 'base64').toString('utf8')) as Record<string, unknown>;
    assert.equal(decoded.path, url.pathname);
    assert.equal(decoded.nonce, 1797336000000);
    const expected = createHmac('sha256', 'mx-secret').update(payload).digest('hex');
    assert.equal(request.headers?.['X-MAX-SIGNATURE'], expected);
    if (url.pathname === '/api/v3/wallet/spot/accounts') {
      return jsonBody([
        { currency: 'btc', balance: '0.4', locked: '0.1', staked: '0' },
        { currency: 'twd', balance: '1000', locked: '0', staked: '0' },
      ]);
    }
    if (url.pathname === '/api/v3/wallet/spot/trades') {
      return jsonBody([
        { id: 5, order_id: 4, price: '2000000', volume: '0.01', funds: '20000', market: 'btctwd', market_name: 'BTC/TWD', side: 'bid', fee: '0.0001', fee_currency: 'btc', created_at: 1796119200000 },
      ]);
    }
    if (url.pathname === '/api/v3/deposits') {
      return jsonBody([{ sn: 'd1', currency: 'btc', amount: '0.2', state: 'done', created_at: 1796119200000 }]);
    }
    if (url.pathname === '/api/v3/withdrawals') {
      return jsonBody([{ sn: 'w1', currency: 'btc', amount: '0.1', fee: '0.001', state: 'processing', created_at: 1796205600000 }]);
    }
    throw new Error(`Unexpected MAX URL: ${url.toString()}`);
  });
  const connector = new MaxConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'max-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'max-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.currency, 'TWD');
  const transactions = await connector.getTransactions(context, 'max-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 3);
  assert.equal(transactions[0]?.type, 'withdrawal');
  assert.equal(transactions[0]?.amount, '-0.1');
  assert.equal(transactions[0]?.status, 'pending');
  assert.equal(transactions[1]?.type, 'deposit');
  assert.equal(transactions[1]?.amount, '0.2');
  assert.equal(transactions[2]?.type, 'buy');
  assert.equal(transactions[2]?.symbol, 'BTCTWD');
  assert.equal(transactions[2]?.amount, '-20000');
});

test('ICRYPEX connector signs requests and reads wallet and trades', async () => {
  const credentials = { apiKey: 'ic-key', apiSecret: Buffer.from('ic-secret').toString('base64') };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['ICX-API-KEY'], 'ic-key');
    assert.equal(request.headers?.['ICX-TS'], '1797336000000');
    assert.equal(request.headers?.['ICX-NONCE'], '60000');
    const expected = createHmac('sha256', Buffer.from('ic-secret')).update('ic-key1797336000000').digest('base64');
    assert.equal(request.headers?.['ICX-SIGN'], expected);
    if (url.pathname === '/sapi/v1/wallet') {
      return jsonBody([
        { asset: 'BTC', available: '0.4', blocked: '0', order: '0.1', request: '0', total: '0.5' },
        { asset: 'TRY', available: '1000', blocked: '0', order: '0', request: '0', total: '1000' },
      ]);
    }
    if (url.pathname === '/sapi/v1/trades') {
      return jsonBody({ items: [{ date: 1796119200, orderId: 'o1', pairSymbol: 'BTCTRY', side: 'SELL', quantity: '0.01', price: '2000000', fee: '10', total: '20000' }] });
    }
    throw new Error(`Unexpected ICRYPEX URL: ${url.toString()}`);
  });
  const connector = new IcrypexConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'icrypex-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'icrypex-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.currency, 'TRY');
  const transactions = await connector.getTransactions(context, 'icrypex-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.symbol, 'BTCTRY');
  assert.equal(transactions[0]?.currency, 'TRY');
  assert.equal(transactions[0]?.amount, '20000');
  assert.equal(transactions[0]?.fee, '10');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Zaif connector signs requests and reads funds and trade history', async () => {
  const credentials = { apiKey: 'zf-key', apiSecret: 'zf-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method, 'POST');
    const body = String(request.body);
    const form = new URLSearchParams(body);
    assert.equal(request.headers?.key, 'zf-key');
    assert.equal(form.get('nonce'), '1797336000000');
    const expected = createHmac('sha512', 'zf-secret').update(body).digest('hex');
    assert.equal(request.headers?.sign, expected);
    if (url.pathname === '/tapi' && form.get('method') === 'get_info') {
      return jsonBody({
        success: 1,
        return: {
          funds: { jpy: 100000, btc: 0.5, xem: 0 },
          deposit: { jpy: 100000, btc: 0.6 },
          rights: { trade: 1, withdraw: 0 },
          trade_count: 12,
          open_orders: 1,
        },
      });
    }
    if (url.pathname === '/tapi' && form.get('method') === 'trade_history') {
      return jsonBody({
        success: 1,
        return: {
          '12345': {
            currency_pair: 'btc_jpy',
            action: 'ask',
            amount: 0.01,
            price: 15000000,
            fee: '0.00',
            fee_amount: 0,
            your_action: 'bid',
            bonus: '-1.5',
            timestamp: 1796119200,
            comment: 'margin trade',
          },
        },
      });
    }
    throw new Error(`Unexpected Zaif URL: ${url.toString()}`);
  });
  const connector = new ZaifConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'zaif-main');
  assert.equal(balances[0]?.currency, 'JPY');
  assert.equal(balances[0]?.cash, '100000');
  const btc = balances.find((balance) => balance.currency === 'BTC');
  assert.equal(btc?.cash, '0.5');
  assert.equal(btc?.buyingPower, '0.6');
  const positions = await connector.getPositions(context, 'zaif-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.currency, 'JPY');
  const transactions = await connector.getTransactions(context, 'zaif-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.id, 'zaif-12345');
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'BTCJPY');
  assert.equal(transactions[0]?.currency, 'JPY');
  assert.equal(transactions[0]?.amount, '-150000');
  assert.equal(transactions[0]?.fee, '0');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Batch 9 connectors map auth errors and never echo credentials', async () => {
  const cases: Array<{ connector: Connector; credentials: Credentials; secrets: string[] }> = [
    { connector: new BitmexConnector(), credentials: { apiKey: 'bm-secret-key', apiSecret: 'bm-secret-value' }, secrets: ['bm-secret-key', 'bm-secret-value'] },
    { connector: new DeltaConnector(), credentials: { apiKey: 'dl-secret-key', apiSecret: 'dl-secret-value' }, secrets: ['dl-secret-key', 'dl-secret-value'] },
    { connector: new NovadaxConnector(), credentials: { apiKey: 'nv-secret-key', apiSecret: 'nv-secret-value' }, secrets: ['nv-secret-key', 'nv-secret-value'] },
    { connector: new MaxConnector(), credentials: { apiKey: 'mx-secret-key', apiSecret: 'mx-secret-value' }, secrets: ['mx-secret-key', 'mx-secret-value'] },
    { connector: new IcrypexConnector(), credentials: { apiKey: 'ic-secret-key', apiSecret: Buffer.from('ic-secret-value').toString('base64') }, secrets: ['ic-secret-key', 'ic-secret-value'] },
    { connector: new ZaifConnector(), credentials: { apiKey: 'zf-secret-key', apiSecret: 'zf-secret-value' }, secrets: ['zf-secret-key', 'zf-secret-value'] },
  ];
  for (const entry of cases) {
    const secret = entry.secrets[entry.secrets.length - 1] as string;
    const http = new MockHttpClient(() => jsonBody({ message: `invalid ${secret}`, error: `invalid ${secret}`, errorMessage: `invalid ${secret}` }, 401));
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
