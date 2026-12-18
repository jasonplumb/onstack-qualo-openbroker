import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BitflyerConnector,
  KisConnector,
  OkxConnector,
  SahiConnector,
  ShakepayConnector,
  UpbitConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('Shakepay connector reads accounts, balances, positions and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/v1/wallets') {
      return jsonBody([{ currency: 'CAD', balance: 100, cadValue: 100 }, { currency: 'BTC', balance: 0.01, cadValue: 800 }]);
    }
    if (url.pathname === '/v1/transactions') {
      if (url.searchParams.get('currency') !== 'BTC') return jsonBody([]);
      return jsonBody([{ id: 't1', timestamp: '2026-12-10T00:00:00.000Z', description: 'Bought BTC', amount: 0.01, currency: 'BTC', type: 'credit', status: 'completed' }]);
    }
    throw new Error(`Unexpected Shakepay URL: ${url.toString()}`);
  });
  const connector = new ShakepayConnector();
  const creds = { apiToken: 'tok' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, 'shakepay');
  assert.ok(balances.length >= 1);
  const positions = await connector.getPositions(context, 'shakepay');
  assert.ok(positions.length >= 1);
  const txs = await connector.getTransactions(context, 'shakepay');
  assert.equal(txs.length, 1);
});

test('bitFlyer connector reads accounts, balances, positions and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/v1/me/getbalance') {
      return jsonBody([{ currency_code: 'BTC', amount: 1, available: 1 }]);
    }
    if (url.pathname.startsWith('/v1/me/getexecutions')) {
      return jsonBody([]);
    }
    throw new Error(`Unexpected bitFlyer URL: ${url.toString()}`);
  });
  const connector = new BitflyerConnector();
  const creds = { apiKey: 'k', apiSecret: 's' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, 'bitflyer');
  assert.equal(balances.length, 1);
  const positions = await connector.getPositions(context, 'bitflyer');
  assert.equal(positions.length, 1);
  const txs = await connector.getTransactions(context, 'bitflyer');
  assert.deepEqual(txs, []);
});

test('OKX connector reads accounts, balances, positions and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/api/v5/account/balance') {
      return jsonBody({ code: '0', msg: 'ok', data: [{ totalEq: '100', details: [{ ccy: 'BTC', cashBal: '1', availBal: '1', eq: '1' }] }] });
    }
    if (url.pathname === '/api/v5/account/positions') {
      return jsonBody({ code: '0', msg: 'ok', data: [] });
    }
    if (url.pathname === '/api/v5/trade/fills') {
      return jsonBody({ code: '0', msg: 'ok', data: [] });
    }
    throw new Error(`Unexpected OKX URL: ${url.toString()}`);
  });
  const connector = new OkxConnector();
  const creds = { apiKey: 'k', apiSecret: 's', passphrase: 'p', environment: 'live' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, 'okx');
  assert.equal(balances.length, 1);
  const positions = await connector.getPositions(context, 'okx');
  assert.deepEqual(positions, []);
  const txs = await connector.getTransactions(context, 'okx');
  assert.deepEqual(txs, []);
});

test('Upbit connector reads accounts, balances, positions and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/v1/accounts') {
      return jsonBody([{ currency: 'BTC', balance: '1', locked: '0', avg_buy_price: '50000000' }]);
    }
    if (url.pathname === '/v1/orders') {
      return jsonBody([]);
    }
    throw new Error(`Unexpected Upbit URL: ${url.toString()}`);
  });
  const connector = new UpbitConnector();
  const creds = { accessKey: 'ak', secretKey: 'sk' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, 'upbit');
  assert.equal(balances.length, 1);
  const positions = await connector.getPositions(context, 'upbit');
  assert.equal(positions.length, 1);
  const txs = await connector.getTransactions(context, 'upbit');
  assert.deepEqual(txs, []);
});

test('Sahi connector reads accounts, balances, positions and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/api/v1/apikeys/token') {
      return jsonBody({ accessToken: 'tok' });
    }
    if (url.pathname === '/v1/funds') {
      return jsonBody({ availableBalance: 1000, totalBalance: 1200, currency: 'INR' });
    }
    if (url.pathname === '/v1/positions') {
      return jsonBody([]);
    }
    if (url.pathname === '/v1/orders') {
      return jsonBody([]);
    }
    throw new Error(`Unexpected Sahi URL: ${url.toString()}`);
  });
  const connector = new SahiConnector();
  const creds = { apiKey: 'pk_x', apiSecret: 'sahi_sk_y' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, 'sahi');
  assert.equal(balances.length, 1);
  const positions = await connector.getPositions(context, 'sahi');
  assert.deepEqual(positions, []);
  const txs = await connector.getTransactions(context, 'sahi');
  assert.deepEqual(txs, []);
});

test('KIS connector reads accounts, balances and positions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/oauth2/tokenP') {
      return jsonBody({ access_token: 'tok' });
    }
    if (url.pathname === '/uapi/domestic-stock/v1/trading/inquire-balance') {
      return jsonBody({ rt_cd: '0', msg1: 'ok', output1: [], output2: { dnca_tot_amt: '5000', tot_evlu_amt: '5500' } });
    }
    throw new Error(`Unexpected KIS URL: ${url.toString()}`);
  });
  const connector = new KisConnector();
  const creds = { appKey: 'k', appSecret: 's', environment: 'mock', accountId: '12345678', accountProductCode: '01' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, '12345678');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '5000');
  const positions = await connector.getPositions(context, '12345678');
  assert.deepEqual(positions, []);
  const txs = await connector.getTransactions(context, '12345678');
  assert.deepEqual(txs, []);
});
