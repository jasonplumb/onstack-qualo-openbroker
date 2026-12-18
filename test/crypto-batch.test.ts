import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BtcMarketsConnector, LunoConnector, ValrConnector } from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('Luno connector reads accounts, balances, positions and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/api/1/balance') {
      return jsonBody({ balance: [{ asset: 'XBT', balance: '1', reserved: '0' }] });
    }
    if (url.pathname.startsWith('/api/1/transactions')) {
      return jsonBody({ transactions: [] });
    }
    throw new Error(`Unexpected Luno URL: ${url.toString()}`);
  });
  const connector = new LunoConnector();
  const creds = { apiKey: 'k', apiSecret: 's' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, 'luno');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '1');
  const positions = await connector.getPositions(context, 'luno');
  assert.equal(positions.length, 1);
  const txs = await connector.getTransactions(context, 'luno');
  assert.deepEqual(txs, []);
});

test('VALR connector reads accounts, balances, positions and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/v1/account/balances') {
      return jsonBody([{ currency: 'BTC', available: '1', total: '1' }]);
    }
    if (url.pathname.startsWith('/v1/account/tradehistory')) {
      return jsonBody([]);
    }
    throw new Error(`Unexpected VALR URL: ${url.toString()}`);
  });
  const connector = new ValrConnector();
  const creds = { apiKey: 'k', apiSecret: 's' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, 'valr');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '1');
  const positions = await connector.getPositions(context, 'valr');
  assert.equal(positions.length, 1);
  const txs = await connector.getTransactions(context, 'valr');
  assert.deepEqual(txs, []);
});

test('BTC Markets connector reads accounts, balances, positions and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/v3/accounts') {
      return jsonBody([{ id: 'A1', baseCurrency: 'AUD' }]);
    }
    if (url.pathname === '/v3/accounts/A1/balances') {
      return jsonBody([{ assetName: 'BTC', balance: '1', available: '1' }]);
    }
    if (url.pathname === '/v3/accounts/A1/trades') {
      return jsonBody([]);
    }
    throw new Error(`Unexpected BTC Markets URL: ${url.toString()}`);
  });
  const connector = new BtcMarketsConnector();
  const creds = { apiKey: 'k', apiSecret: 's' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0]?.id, 'A1');
  const balances = await connector.getBalances(context, 'A1');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '1');
  const positions = await connector.getPositions(context, 'A1');
  assert.equal(positions.length, 1);
  const txs = await connector.getTransactions(context, 'A1');
  assert.deepEqual(txs, []);
});
