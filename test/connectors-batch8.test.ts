import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultRegistry, isOpenBrokerError } from '../src/index.js';
import type { Connector, Credentials } from '../src/index.js';
import {
  AltcointraderConnector,
  BitkubConnector,
  CexioConnector,
  FivewestConnector,
  HashkeyConnector,
  PionexConnector,
  SwyftxConnector,
  ToobitConnector,
  WhitebitConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

const BATCH_IDS = ['WHITEBIT', 'BITKUB', 'ALTCOINTRADER', 'SWYFTX', 'FIVEWEST', 'PIONEX', 'TOOBIT', 'HASHKEY', 'CEXIO'];

test('batch 8 connectors are registered read-only', () => {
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

test('WhiteBIT connector signs requests and reads balances and history', async () => {
  const credentials = { apiKey: 'wb-key', apiSecret: 'wb-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method, 'POST');
    assert.equal(request.headers?.['X-TXC-APIKEY'], 'wb-key');
    assert.ok(request.headers?.['X-TXC-PAYLOAD']);
    assert.ok(request.headers?.['X-TXC-SIGNATURE']);
    const body = JSON.parse(String(request.body)) as Record<string, unknown>;
    assert.equal(body.request, url.pathname);
    if (url.pathname === '/api/v4/main-account/balance') {
      return jsonBody({
        BTC: { main_balance: '0.5', pending_deposit_amount: '0.1' },
        USDT: { main_balance: '100', pending_deposit_amount: '0' },
      });
    }
    if (url.pathname === '/api/v4/main-account/history') {
      return jsonBody({
        history: [{ transaction_id: 'tr1', method: 1, ticker: 'BTC', amount: '0.2', fee: '0', createdAt: 1796119200, description: 'deposit' }],
        total: 1,
      });
    }
    throw new Error(`Unexpected WhiteBIT URL: ${url.toString()}`);
  });
  const connector = new WhitebitConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'whitebit-main');
  assert.equal(balances[0]?.currency, 'BTC');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.6');
  const positions = await connector.getPositions(context, 'whitebit-main');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'BTC');
  const transactions = await connector.getTransactions(context, 'whitebit-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.amount, '0.2');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('Bitkub connector signs requests and reads balances, deposits and withdraws', async () => {
  const credentials = { apiKey: 'bk-key', apiSecret: 'bk-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-BTK-APIKEY'], 'bk-key');
    assert.equal(request.headers?.['X-BTK-TIMESTAMP'], '1797336000000');
    assert.ok(request.headers?.['X-BTK-SIGN']);
    if (url.pathname === '/api/v4/wallet/balances') {
      return jsonBody({ code: '0', data: [{ currency: 'BTC', available: '0.4', reserved: '0.1', total: '0.5' }, { currency: 'THB', available: '100', reserved: '0', total: '100' }] });
    }
    if (url.pathname === '/api/v4/crypto/deposits') {
      return jsonBody({ code: '0', data: { items: [{ txn_id: 'd1', symbol: 'BTC', amount: '0.2', fee: '0', created_at: '2026-12-01T10:00:00.000Z', status: 'complete' }] } });
    }
    if (url.pathname === '/api/v4/crypto/withdraws') {
      return jsonBody({ code: '0', data: { items: [{ txn_id: 'w1', symbol: 'BTC', amount: '0.1', fee: '0.001', created_at: '2026-12-02T10:00:00.000Z', status: 'complete' }] } });
    }
    throw new Error(`Unexpected Bitkub URL: ${url.toString()}`);
  });
  const connector = new BitkubConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'bitkub-main');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'bitkub-main');
  assert.equal(positions.length, 1);
  const transactions = await connector.getTransactions(context, 'bitkub-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 2);
  assert.equal(transactions[0]?.type, 'withdrawal');
  assert.equal(transactions[0]?.amount, '-0.1');
  assert.equal(transactions[1]?.type, 'deposit');
});

test('AltCoinTrader connector signs requests and reads balances and trades', async () => {
  const credentials = { apiKey: 'act-key', apiSecret: 'act-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-API-KEY'], 'act-key');
    assert.equal(request.headers?.['X-TIMESTAMP'], '1797336000');
    assert.ok(request.headers?.['X-SIGNATURE']);
    if (url.pathname === '/balances') {
      return jsonBody([{ currency: 'BTC', available: '0.4', reserved: '0.1', total: '0.5' }, { currency: 'ZAR', available: '100', reserved: '0', total: '100' }]);
    }
    if (url.pathname === '/trades') {
      return jsonBody([{ trade_id: 'tr1', order_id: 'o1', market: 'BTCZAR', side: 'buy', price: '1020000', quantity: '0.1', total_value: '102000', fee: '204', timestamp: 1796119200 }]);
    }
    throw new Error(`Unexpected AltCoinTrader URL: ${url.toString()}`);
  });
  const connector = new AltcointraderConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'altcointrader-main');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'altcointrader-main');
  assert.equal(positions.length, 1);
  const transactions = await connector.getTransactions(context, 'altcointrader-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-102000');
  assert.equal(transactions[0]?.price, '1020000');
  assert.equal(transactions[0]?.fee, '204');
});

test('Swyftx connector exchanges the API key for a JWT and reads balances and history', async () => {
  const credentials = { apiKey: 'sx-key' };
  const http = new MockHttpClient((request, url) => {
    if (url.pathname === '/auth/refresh/') {
      assert.equal(request.method, 'POST');
      assert.deepEqual(JSON.parse(String(request.body)), { apiKey: 'sx-key' });
      return jsonBody({ accessToken: 'sx-token' });
    }
    assert.equal(request.headers?.Authorization, 'Bearer sx-token');
    if (url.pathname === '/user/balance/') {
      return jsonBody([{ assetId: 1, availableBalance: '0.25' }]);
    }
    if (url.pathname === '/history/deposit/') {
      return jsonBody([{ id: 11, time: 1796119200000, quantity: '0.25', status: 'completed' }]);
    }
    if (url.pathname === '/history/withdraw/') {
      return jsonBody([{ id: 12, time: 1796205600000, quantity: '0.1', status: 'completed' }]);
    }
    throw new Error(`Unexpected Swyftx URL: ${url.toString()}`);
  });
  const connector = new SwyftxConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'swyftx-main');
  assert.equal(balances[0]?.currency, '1');
  assert.equal(balances[0]?.cash, '0.25');
  const positions = await connector.getPositions(context, 'swyftx-main');
  assert.equal(positions.length, 1);
  const transactions = await connector.getTransactions(context, 'swyftx-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 2);
  assert.equal(transactions[0]?.type, 'withdrawal');
  assert.equal(transactions[0]?.amount, '-0.1');
  assert.equal(transactions[1]?.type, 'deposit');
});

test('FiveWest connector exchanges the key for a bearer token and reads balances and history', async () => {
  const credentials = { apiKey: 'fw-key', apiSecret: 'fw-secret' };
  const http = new MockHttpClient((request, url) => {
    if (url.pathname === '/profile/api/v1/auth/token') {
      assert.deepEqual(JSON.parse(String(request.body)), { key: 'fw-key', secret: 'fw-secret' });
      return jsonBody({ access_token: 'fw-token', token_type: 'Bearer', expires_in: 604800 });
    }
    assert.equal(request.headers?.Authorization, 'Bearer fw-token');
    if (url.pathname === '/wallet/api/v1/balance') {
      return jsonBody([{ symbol: 'BTC', free: '0.4', locked: '0.1', wallet_id: 'w1' }, { symbol: 'ZAR', free: '100', locked: '0', wallet_id: 'w1' }]);
    }
    if (url.pathname === '/wallet/api/v1/deposits') {
      return jsonBody([{ id: 'd1', amount: '0.2', currency: 'BTC', status: 'completed', created_at: '2026-12-01T10:00:00.000Z' }]);
    }
    if (url.pathname === '/wallet/api/v1/withdrawal_request') {
      return jsonBody([{ id: 7, amount: '0.1', fee: '0.001', currency: 'BTC', status: 1, updated_at: '2026-12-02T10:00:00.000Z' }]);
    }
    throw new Error(`Unexpected FiveWest URL: ${url.toString()}`);
  });
  const connector = new FivewestConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'fivewest-main');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'fivewest-main');
  assert.equal(positions.length, 1);
  const transactions = await connector.getTransactions(context, 'fivewest-main', { from: '2026-01-01' });
  assert.equal(transactions.length, 2);
  assert.equal(transactions[0]?.type, 'withdrawal');
  assert.equal(transactions[0]?.amount, '-0.1');
  assert.equal(transactions[0]?.fee, '0.001');
});

test('Pionex connector signs requests and reads balances and fills', async () => {
  const credentials = { apiKey: 'px-key', apiSecret: 'px-secret', symbol: 'BTC_USDT' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['PIONEX-KEY'], 'px-key');
    assert.ok(request.headers?.['PIONEX-SIGNATURE']);
    assert.equal(url.searchParams.get('timestamp'), '1797336000000');
    if (url.pathname === '/api/v1/account/balances') {
      return jsonBody({ result: true, data: { balances: [{ coin: 'BTC', free: '0.4', frozen: '0.1' }, { coin: 'USDT', free: '100', frozen: '0' }] } });
    }
    if (url.pathname === '/api/v1/trade/fills') {
      assert.equal(url.searchParams.get('symbol'), 'BTC_USDT');
      return jsonBody({ result: true, data: { fills: [{ id: 1, orderId: 2, symbol: 'BTC_USDT', side: 'BUY', role: 'TAKER', price: '50000', size: '0.1', fee: '5', feeCoin: 'USDT', timestamp: 1796119200000 }] } });
    }
    throw new Error(`Unexpected Pionex URL: ${url.toString()}`);
  });
  const connector = new PionexConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'pionex-main');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'pionex-main');
  assert.equal(positions.length, 1);
  const transactions = await connector.getTransactions(context, 'pionex-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000');
  assert.equal(transactions[0]?.fee, '5');
  assert.deepEqual(await new PionexConnector().getTransactions({ userId: 'u', credentials: { apiKey: 'px-key', apiSecret: 'px-secret' }, http, clock }, 'pionex-main'), []);
});

test('Toobit connector signs requests and reads balances, positions and balance flow', async () => {
  const credentials = { apiKey: 'tb-key', apiSecret: 'tb-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-BB-APIKEY'], 'tb-key');
    assert.ok(url.searchParams.get('signature'));
    assert.equal(url.searchParams.get('timestamp'), '1797336000000');
    if (url.pathname === '/api/v1/futures/balance') {
      return jsonBody([{ coin: 'USDT', balance: '1000', availableBalance: '900', positionMargin: '100', orderMargin: '0', crossUnRealizedPnl: '10', coupon: '0' }]);
    }
    if (url.pathname === '/api/v1/futures/positions') {
      return jsonBody([{ symbol: 'BTC-SWAP-USDT', side: 'LONG', avgPrice: '24000', position: '10', leverage: '2', lastPrice: '25000', positionValue: '250', unrealizedPnL: '10', realizedPnL: '0', markPrice: '25000' }]);
    }
    if (url.pathname === '/api/v2/account/balance-flow') {
      return jsonBody({ code: 200, msg: 'success', data: [{ id: '1', accountType: 'FUTURES', coin: 'USDT', symbol: '', flowType: 'TRANSFER', flowName: 'USER_ACCOUNT_TRANSFER', change: '100', total: '1000', created: 1796119200000 }] });
    }
    throw new Error(`Unexpected Toobit URL: ${url.toString()}`);
  });
  const connector = new ToobitConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'toobit-main');
  assert.equal(balances[0]?.cash, '1000');
  assert.equal(balances[0]?.buyingPower, '900');
  const positions = await connector.getPositions(context, 'toobit-main');
  assert.equal(positions[0]?.symbol, 'BTC-SWAP-USDT');
  assert.equal(positions[0]?.quantity, '10');
  assert.equal(positions[0]?.unrealizedPnl, '10');
  const transactions = await connector.getTransactions(context, 'toobit-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'transfer');
  assert.equal(transactions[0]?.amount, '100');
});

test('HashKey connector signs requests and reads balances and trades', async () => {
  const credentials = { apiKey: 'hk-key', apiSecret: 'hk-secret' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-APIKEY'], 'hk-key');
    assert.ok(url.searchParams.get('signature'));
    assert.equal(url.searchParams.get('timestamp'), '1797336000000');
    if (url.pathname === '/api/v1/account') {
      return jsonBody({ balances: [{ asset: 'BTC', assetId: 'BTC', assetName: 'BTC', total: '0.6', free: '0.5', locked: '0.1' }, { asset: 'USD', total: '100', free: '100', locked: '0' }], userId: 'U1' });
    }
    if (url.pathname === '/api/v1/account/trades') {
      return jsonBody([{ id: 't1', symbol: 'BTCUSDT', price: '50000', qty: '0.1', commission: '0.0001', commissionAsset: 'BTC', time: '1796119200000', isBuyer: true, fee: { originFee: '0.0001' } }]);
    }
    throw new Error(`Unexpected HashKey URL: ${url.toString()}`);
  });
  const connector = new HashkeyConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'hashkey-main');
  assert.equal(balances[0]?.cash, '0.6');
  assert.equal(balances[0]?.buyingPower, '0.5');
  const positions = await connector.getPositions(context, 'hashkey-main');
  assert.equal(positions.length, 1);
  const transactions = await connector.getTransactions(context, 'hashkey-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-5000');
  assert.equal(transactions[0]?.fee, '0.0001');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
});

test('CEX.IO connector signs requests and reads balances and transaction history', async () => {
  const credentials = { apiKey: 'cx-key', apiSecret: 'cx-secret', userId: 'cx-user' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method, 'POST');
    const form = new URLSearchParams(String(request.body));
    assert.equal(form.get('key'), 'cx-key');
    assert.equal(form.get('nonce'), '1797336000000');
    assert.ok(form.get('signature'));
    if (url.pathname === '/api/balance/') {
      return jsonBody({ ok: 'ok', data: { BTC: { balance: '0.5', available: '0.4' }, USD: { balance: '100', available: '100' } } });
    }
    if (url.pathname === '/api/get_my_transaction_history/') {
      return jsonBody({ ok: 'ok', data: [{ id: 'tx1', type: 'buy', time: 1796119200000, currency: 'BTC', amount: '0.1', price: '50000', fee: '5' }] });
    }
    throw new Error(`Unexpected CEX.IO URL: ${url.toString()}`);
  });
  const connector = new CexioConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'cexio-main');
  assert.equal(balances[0]?.cash, '0.5');
  assert.equal(balances[0]?.buyingPower, '0.4');
  const positions = await connector.getPositions(context, 'cexio-main');
  assert.equal(positions.length, 1);
  const transactions = await connector.getTransactions(context, 'cexio-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-0.1');
  assert.equal(transactions[0]?.fee, '5');
});

test('Batch 8 connectors map auth errors and never echo credentials', async () => {
  const cases: Array<{ connector: Connector; credentials: Credentials; secrets: string[] }> = [
    { connector: new WhitebitConnector(), credentials: { apiKey: 'wb-secret-key', apiSecret: 'wb-secret-value' }, secrets: ['wb-secret-key', 'wb-secret-value'] },
    { connector: new BitkubConnector(), credentials: { apiKey: 'bk-secret-key', apiSecret: 'bk-secret-value' }, secrets: ['bk-secret-key', 'bk-secret-value'] },
    { connector: new AltcointraderConnector(), credentials: { apiKey: 'act-secret-key', apiSecret: 'act-secret-value' }, secrets: ['act-secret-key', 'act-secret-value'] },
    { connector: new SwyftxConnector(), credentials: { apiKey: 'sx-secret-key' }, secrets: ['sx-secret-key'] },
    { connector: new FivewestConnector(), credentials: { apiKey: 'fw-secret-key', apiSecret: 'fw-secret-value' }, secrets: ['fw-secret-key', 'fw-secret-value'] },
    { connector: new PionexConnector(), credentials: { apiKey: 'px-secret-key', apiSecret: 'px-secret-value', symbol: 'BTC_USDT' }, secrets: ['px-secret-key', 'px-secret-value'] },
    { connector: new ToobitConnector(), credentials: { apiKey: 'tb-secret-key', apiSecret: 'tb-secret-value' }, secrets: ['tb-secret-key', 'tb-secret-value'] },
    { connector: new HashkeyConnector(), credentials: { apiKey: 'hk-secret-key', apiSecret: 'hk-secret-value' }, secrets: ['hk-secret-key', 'hk-secret-value'] },
    { connector: new CexioConnector(), credentials: { apiKey: 'cx-secret-key', apiSecret: 'cx-secret-value', userId: 'cx-user-id' }, secrets: ['cx-secret-key', 'cx-secret-value', 'cx-user-id'] },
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
