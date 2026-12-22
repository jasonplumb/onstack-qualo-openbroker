import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultRegistry, isOpenBrokerError } from '../src/index.js';
import type { Connector, Credentials } from '../src/index.js';
import {
  BitsoConnector,
  BtcturkConnector,
  CoindcxConnector,
  CoinspotConnector,
  LunoConnector,
  ParibuConnector,
  PocketfulConnector,
  ValrConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('batch 6 connectors are registered read-only', () => {
  const registry = createDefaultRegistry();
  for (const id of ['POCKETFUL', 'LUNO', 'BITSO', 'PARIBU', 'COINDCX', 'BTCTURK', 'VALR', 'COINSPOT']) {
    const connector = registry.get(id);
    assert.ok(connector, `${id} is registered`);
    assert.equal(connector.metadata.id, id);
    assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
    assert.ok(connector.metadata.documentationUrl);
    assert.ok(connector.metadata.icon);
  }
});

test('Pocketful connector reads funds, holdings, positions and trades', async () => {
  const credentials = { accessToken: 'pf-token', clientId: 'DEMO1' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['x-authorization-token'], 'pf-token');
    assert.equal(request.headers?.['x-device-type'], 'WEB');
    assert.equal(url.searchParams.get('client_id'), 'DEMO1');
    if (url.pathname === '/api/v2/funds/view') {
      return jsonBody({ status: 'success', data: { client_id: 'DEMO1', values: [['Available', '39.99'], ['Net Margin', '10.00']] } });
    }
    if (url.pathname === '/api/v1/holdings') {
      return jsonBody({ status: 'success', data: { holdings: [{ exchange: 'NSE', trading_symbol: 'SBIN-EQ', symbol: 'SBIN', quantity: 10, buy_avg: 240.2, ltp: 245.25 }] } });
    }
    if (url.pathname === '/api/v1/positions') {
      return jsonBody({ status: 'success', data: [{ exchange: 'NSE', trading_symbol: 'YESBANK-EQ', symbol: 'YESBANK', net_quantity: 5, average_buy_price: 14.7, ltp: 14.6, product: 'MIS', realized_mtm: 0 }] });
    }
    if (url.pathname === '/api/v1/trades') {
      return jsonBody({ status: 'success', data: { orders: [{ oms_order_id: '1', trading_symbol: 'SBIN-EQ', filled_quantity: 2, trade_price: 245, side: 'buy', order_entry_time: 1796119200 }] } });
    }
    throw new Error(`Unexpected Pocketful URL: ${url.toString()}`);
  });
  const connector = new PocketfulConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  assert.equal((await connector.listAccounts(context))[0]?.id, 'DEMO1');
  const balances = await connector.getBalances(context, 'DEMO1');
  assert.equal(balances[0]?.cash, '39.99');
  assert.equal(balances[0]?.totalValue, '10');
  const positions = await connector.getPositions(context, 'DEMO1');
  assert.equal(positions.length, 2);
  assert.equal(positions[0]?.symbol, 'SBIN-EQ');
  assert.equal(positions[0]?.marketValue, '2452.5');
  assert.equal(positions[1]?.symbol, 'YESBANK-EQ');
  const transactions = await connector.getTransactions(context, 'DEMO1', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-490');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Luno connector reads balances, positions and ledger rows', async () => {
  const credentials = { apiKey: 'luno-key', apiSecret: 'luno-secret' };
  const expectedAuth = `Basic ${Buffer.from('luno-key:luno-secret').toString('base64')}`;
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.Authorization, expectedAuth);
    if (url.pathname === '/api/1/balance') {
      return jsonBody({ balance: [{ account_id: '1', asset: 'XBT', balance: '0.5', reserved: '0.1' }, { account_id: '2', asset: 'MYR', balance: '100', reserved: '0' }] });
    }
    if (url.pathname === '/api/1/transactions') {
      return jsonBody({ transactions: [{ id: 't1', timestamp: 1796119200000, balance: '0.4', balance_delta: '-0.1', currency: 'XBT', title: 'Buy BTC', description: 'Bought BTC' }] });
    }
    throw new Error(`Unexpected Luno URL: ${url.toString()}`);
  });
  const connector = new LunoConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'luno-main');
  assert.equal(balances[0]?.currency, 'XBT');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'luno-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'XBT');
  const transactions = await connector.getTransactions(context, 'luno-main');
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-0.1');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Bitso connector reads balances, positions and user trades', async () => {
  const credentials = { apiKey: 'bitso-key', apiSecret: 'bitso-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.ok(request.headers?.Authorization?.startsWith('Bitso bitso-key:'));
    if (url.pathname === '/api/v3/balance/') {
      return jsonBody({ success: true, payload: { balances: [{ currency: 'btc', total: '1', available: '0.9', locked: '0.1' }, { currency: 'mxn', total: '100', available: '100', locked: '0' }] } });
    }
    if (url.pathname === '/api/v3/user_trades/') {
      return jsonBody({ success: true, payload: [{ tid: 't1', book: 'btc_mxn', side: 'sell', amount: '0.5', price: '1000000', fees_amount: '10', created_at: '2026-12-01T10:00:00.000Z' }] });
    }
    throw new Error(`Unexpected Bitso URL: ${url.toString()}`);
  });
  const connector = new BitsoConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitso-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '1');
  const positions = await connector.getPositions(context, 'bitso-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  const transactions = await connector.getTransactions(context, 'bitso-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '500000');
  assert.equal(transactions[0]?.currency, 'MXN');
  assert.equal(transactions[0]?.symbol, 'BTC/MXN');
});

test('Paribu connector reads assets, positions and trades', async () => {
  const credentials = { apiKey: 'paribu-key', apiSecret: 'paribu-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.Authorization, 'paribu-key');
    assert.ok(request.headers?.['X-Signature']);
    assert.equal(request.headers?.['X-Timestamp'], '1797336000000');
    if (url.pathname === '/user/assets') {
      return jsonBody([{ symbol: 'btc', available: '0.5', locked: '0.1', total: '0.6' }, { symbol: 'try', available: '100', locked: '0', total: '100' }]);
    }
    if (url.pathname === '/trades/history') {
      return jsonBody([{ id: 'p1', pair: 'btc_try', direction: 'buy', amount: '0.1', commission: '1', createdAt: '2026-12-01T10:00:00.000Z' }]);
    }
    throw new Error(`Unexpected Paribu URL: ${url.toString()}`);
  });
  const connector = new ParibuConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'paribu-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.6');
  const positions = await connector.getPositions(context, 'paribu-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  const transactions = await connector.getTransactions(context, 'paribu-main');
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'btc_try');
  assert.equal(transactions[0]?.fee, '1');
});

test('CoinDCX connector reads balances and trade history', async () => {
  const credentials = { apiKey: 'dcx-key', apiSecret: 'dcx-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-AUTH-APIKEY'], 'dcx-key');
    assert.ok(request.headers?.['X-AUTH-SIGNATURE']);
    if (url.pathname === '/exchange/v1/users/balances') {
      return jsonBody([{ currency: 'BTC', balance: '1.167', locked_balance: '0' }, { currency: 'INR', balance: '1000', locked_balance: '0' }]);
    }
    if (url.pathname === '/exchange/v1/orders/trade_history') {
      return jsonBody([{ id: 1, side: 'buy', fee_amount: 2.9, quantity: 4.97, price: 100.5, symbol: 'USDTINR', timestamp: 1796119200000 }]);
    }
    throw new Error(`Unexpected CoinDCX URL: ${url.toString()}`);
  });
  const connector = new CoindcxConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'coindcx-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '1.167');
  const positions = await connector.getPositions(context, 'coindcx-main');
  assert.equal(positions.length, 1);
  const transactions = await connector.getTransactions(context, 'coindcx-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'USDTINR');
  assert.equal(transactions[0]?.amount, '-499.485');
  assert.equal(transactions[0]?.fee, '2.9');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('BtcTurk connector reads balances and trade history', async () => {
  const credentials = { apiKey: 'btc-key', apiSecret: Buffer.from('btc-secret').toString('base64') };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-PCK'], 'btc-key');
    assert.ok(request.headers?.['X-Signature']);
    assert.equal(request.headers?.['X-Stamp'], '1797336000000');
    if (url.pathname === '/api/v1/users/balances') {
      return jsonBody({ success: true, data: [{ asset: 'BTC', free: '0.5', locked: '0' }, { asset: 'TRY', free: '100' }] });
    }
    if (url.pathname === '/api/v1/users/transactions/trade') {
      return jsonBody({ success: true, data: [{ id: '1', timestamp: 1796119200000, amount: '-0.1', fee: '-0.001', price: '100000', numeratorSymbol: 'BTC', denominatorSymbol: 'TRY', orderType: 'buy' }] });
    }
    throw new Error(`Unexpected BtcTurk URL: ${url.toString()}`);
  });
  const connector = new BtcturkConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'btcturk-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  const positions = await connector.getPositions(context, 'btcturk-main');
  assert.equal(positions[0]?.symbol, 'BTC');
  const transactions = await connector.getTransactions(context, 'btcturk-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, 'BTC/TRY');
  assert.equal(transactions[0]?.amount, '-10000');
  assert.equal(transactions[0]?.fee, '0.001');
});

test('VALR connector reads balances and positions', async () => {
  const credentials = { apiKey: 'valr-key', apiSecret: 'valr-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-VALR-API-KEY'], 'valr-key');
    assert.ok(request.headers?.['X-VALR-SIGNATURE']);
    assert.equal(request.headers?.['X-VALR-TIMESTAMP'], '1797336000000');
    if (url.pathname === '/v1/account/balances') {
      return jsonBody({ balances: [{ currency: 'BTC', available: '0.5', reserved: '0.1', total: '0.6' }, { currency: 'ZAR', available: '100', reserved: '0', total: '100' }] });
    }
    throw new Error(`Unexpected VALR URL: ${url.toString()}`);
  });
  const connector = new ValrConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'valr-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.6');
  assert.equal(balances[0]?.buyingPower, '0.5');
  const positions = await connector.getPositions(context, 'valr-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.deepEqual(await connector.getTransactions(context, 'valr-main'), []);
});

test('CoinSpot connector reads balances, positions and transactions', async () => {
  const credentials = { apiKey: 'cs-key', apiSecret: 'cs-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.key, 'cs-key');
    assert.ok(request.headers?.sign);
    if (url.pathname === '/api/v2/ro/my/balances') {
      return jsonBody({ status: 'ok', balances: [{ AUD: { balance: 1000, audbalance: 1000, rate: 1 } }, { BTC: { balance: 0.5, audbalance: 50000, rate: 100000 } }] });
    }
    if (url.pathname === '/api/v2/ro/my/transactions') {
      return jsonBody({ status: 'ok', transactions: [{ id: 'c1', coin: 'BTC', deposit: true, datetime: '2026-12-01T10:00:00.000Z', amount: '0.2', fee: '0' }] });
    }
    throw new Error(`Unexpected CoinSpot URL: ${url.toString()}`);
  });
  const connector = new CoinspotConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'coinspot-main');
  assert.equal(balances.length, 2);
  assert.equal(balances[1]?.currency, 'BTC');
  assert.equal(balances[1]?.totalValue, '50000');
  const positions = await connector.getPositions(context, 'coinspot-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.marketValue, '50000');
  assert.equal(positions[0]?.price, '100000');
  const transactions = await connector.getTransactions(context, 'coinspot-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.amount, '0.2');
  assert.equal(transactions[0]?.currency, 'BTC');
});

test('Batch 6 connectors map auth errors and never echo credentials', async () => {
  const cases: Array<{ connector: Connector; credentials: Credentials; secrets: string[] }> = [
    { connector: new PocketfulConnector(), credentials: { accessToken: 'pf-secret-token', clientId: 'pf-client' }, secrets: ['pf-secret-token', 'pf-client'] },
    { connector: new LunoConnector(), credentials: { apiKey: 'luno-secret-key', apiSecret: 'luno-secret-value' }, secrets: ['luno-secret-key', 'luno-secret-value'] },
    { connector: new BitsoConnector(), credentials: { apiKey: 'bitso-secret-key', apiSecret: 'bitso-secret-value' }, secrets: ['bitso-secret-key', 'bitso-secret-value'] },
    { connector: new ParibuConnector(), credentials: { apiKey: 'paribu-secret-key', apiSecret: 'paribu-secret-value' }, secrets: ['paribu-secret-key', 'paribu-secret-value'] },
    { connector: new CoindcxConnector(), credentials: { apiKey: 'dcx-secret-key', apiSecret: 'dcx-secret-value' }, secrets: ['dcx-secret-key', 'dcx-secret-value'] },
    { connector: new BtcturkConnector(), credentials: { apiKey: 'btc-secret-key', apiSecret: Buffer.from('btc-secret-value').toString('base64') }, secrets: ['btc-secret-key', 'btc-secret-value'] },
    { connector: new ValrConnector(), credentials: { apiKey: 'valr-secret-key', apiSecret: 'valr-secret-value' }, secrets: ['valr-secret-key', 'valr-secret-value'] },
    { connector: new CoinspotConnector(), credentials: { apiKey: 'cs-secret-key', apiSecret: 'cs-secret-value' }, secrets: ['cs-secret-key', 'cs-secret-value'] },
  ];
  for (const entry of cases) {
    const secret = entry.secrets[entry.secrets.length - 1] as string;
    const http = new MockHttpClient(() => jsonBody({ message: `invalid ${secret}`, error: `invalid ${secret}` }, 401));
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
