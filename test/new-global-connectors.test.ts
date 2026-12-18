import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AngelOneConnector, IgConnector, KiwoomConnector, OandaConnector, PpiConnector, TigerConnector } from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('Tiger connector reads accounts, balances, positions, orders and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/api/v1/accounts/status') {
      return jsonBody({ data: { accountStatuses: [{ accountId: 'T1', currency: 'USD', cash: '100' }] } });
    }
    if (url.pathname === '/api/v1/accounts/T1/assets') {
      return jsonBody({ data: { cash: '100', netLiquidation: '100' } });
    }
    if (url.pathname === '/api/v1/orders') {
      return jsonBody({ data: { orders: [] } });
    }
    if (url.pathname === '/api/v1/orders/transactions') {
      return jsonBody({ data: { transactions: [] } });
    }
    throw new Error(`Unexpected Tiger URL: ${url.toString()}`);
  });
  const connector = new TigerConnector();
  const context = { userId: 'u', credentials: { accessToken: 'tok' }, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0]?.id, 'T1');
  const balances = await connector.getBalances(context, 'T1');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '100');
  assert.deepEqual(await connector.getPositions(context, 'T1'), []);
  assert.deepEqual(await connector.getOrders(context, 'T1'), []);
  assert.deepEqual(await connector.getTransactions(context, 'T1'), []);
});

test('PPI connector reads accounts, balances and positions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/api/1.0/Account/LoginApi') {
      return jsonBody({ accessToken: 'at' });
    }
    if (url.pathname === '/api/1.0/Account/Accounts') {
      return jsonBody([{ accountNumber: '1', name: 'Main', currency: 'ARS', type: 'C' }]);
    }
    if (url.pathname === '/api/1.0/Account/BalancesAndPositions') {
      return jsonBody({ groupedAvailability: [{ currency: 'ARS', availability: [{ currency: 'ARS', amount: '900', available: '900' }] }] });
    }
    if (url.pathname === '/api/1.0/Account/AvailableBalance') {
      return jsonBody({ currency: 'ARS', amount: '900' });
    }
    if (url.pathname === '/api/1.0/Account/Movements') {
      return jsonBody([]);
    }
    throw new Error(`Unexpected PPI URL: ${url.toString()}`);
  });
  const connector = new PpiConnector();
  const context = { userId: 'u', credentials: { apiKey: 'k', apiSecret: 's', authorizedClient: 'c', clientKey: 'ck' }, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, '1');
  assert.ok(balances.length >= 1);
  assert.deepEqual(await connector.getPositions(context, '1'), []);
  assert.deepEqual(await connector.getTransactions(context, '1'), []);
});

test('OANDA connector reads accounts, balances, positions, orders and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/v3/accounts') {
      return jsonBody({ accounts: [{ id: '101-001-1234567-001' }] });
    }
    if (url.pathname === '/v3/accounts/101-001-1234567-001') {
      return jsonBody({ account: { id: '101-001-1234567-001', currency: 'USD', balance: '1000', NAV: '1000', marginAvailable: '900', unrealizedPL: '0' } });
    }
    if (url.pathname === '/v3/accounts/101-001-1234567-001/positions') {
      return jsonBody({ positions: [] });
    }
    if (url.pathname === '/v3/accounts/101-001-1234567-001/orders') {
      return jsonBody({ orders: [] });
    }
    if (url.pathname === '/v3/accounts/101-001-1234567-001/transactions') {
      return jsonBody({ transactions: [] });
    }
    throw new Error(`Unexpected OANDA URL: ${url.toString()}`);
  });
  const connector = new OandaConnector();
  const context = { userId: 'u', credentials: { accessToken: 'tok', environment: 'practice' }, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, '101-001-1234567-001');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '1000');
  assert.deepEqual(await connector.getPositions(context, '101-001-1234567-001'), []);
  assert.deepEqual(await connector.getOrders(context, '101-001-1234567-001'), []);
  assert.deepEqual(await connector.getTransactions(context, '101-001-1234567-001'), []);
});

test('IG connector reads accounts, balances, positions, orders and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname.endsWith('/session')) {
      return { status: 200, headers: { CST: 'cst-token', 'X-SECURITY-TOKEN': 'sec-token' }, data: {} };
    }
    if (url.pathname.endsWith('/accounts')) {
      return jsonBody({ accounts: [{ accountId: 'IG1', accountName: 'Spread bet', accountType: 'SPREADBET', currency: 'GBP', balance: { available: '1000', balance: '1500', currency: 'GBP' } }] });
    }
    if (url.pathname.endsWith('/positions')) {
      return jsonBody({ positions: [] });
    }
    if (url.pathname.endsWith('/working-orders')) {
      return jsonBody({ workingOrders: [] });
    }
    if (url.pathname.includes('/history/transactions')) {
      return jsonBody({ transactions: [] });
    }
    throw new Error(`Unexpected IG URL: ${url.toString()}`);
  });
  const connector = new IgConnector();
  const context = { userId: 'u', credentials: { apiKey: 'k', username: 'u', password: 'p', environment: 'demo' }, http, clock };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: { apiKey: 'k', username: 'u', password: 'p', environment: 'demo' } }, http, clock });
  assert.equal(connected.status, 'connected');
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0]?.id, 'IG1');
  const balances = await connector.getBalances(context, 'IG1');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '1000');
  assert.deepEqual(await connector.getPositions(context, 'IG1'), []);
  assert.deepEqual(await connector.getOrders(context, 'IG1'), []);
  assert.deepEqual(await connector.getTransactions(context, 'IG1'), []);
});

test('Angel One connector reads accounts, balances, positions, orders and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/rest/auth/angelbroking/user/v1/loginByPassword') {
      return jsonBody({ status: true, message: 'SUCCESS', data: { jwtToken: 'jwt', refreshToken: 'rt', feedToken: 'ft' } });
    }
    if (url.pathname === '/rest/secure/angelbroking/user/v1/getProfile') {
      return jsonBody({ status: true, message: 'SUCCESS', data: { clientcode: 'A1', name: 'Jay' } });
    }
    if (url.pathname === '/rest/secure/angelbroking/user/v1/getRMS') {
      return jsonBody({ status: true, message: 'SUCCESS', data: { availablecash: '5000', net: '5500' } });
    }
    if (url.pathname === '/rest/secure/angelbroking/portfolio/v1/getPosition') {
      return jsonBody({ status: true, message: 'SUCCESS', data: [] });
    }
    if (url.pathname === '/rest/secure/angelbroking/order/v1/getOrderBook') {
      return jsonBody({ status: true, message: 'SUCCESS', data: [] });
    }
    if (url.pathname === '/rest/secure/angelbroking/order/v1/getTradeBook') {
      return jsonBody({ status: true, message: 'SUCCESS', data: [] });
    }
    throw new Error(`Unexpected Angel One URL: ${url.toString()}`);
  });
  const connector = new AngelOneConnector();
  const creds = { apiKey: 'k', clientCode: 'A1', password: 'p', totp: '123456' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0]?.id, 'A1');
  const balances = await connector.getBalances(context, 'A1');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '5000');
  assert.deepEqual(await connector.getPositions(context, 'A1'), []);
  assert.deepEqual(await connector.getOrders(context, 'A1'), []);
  assert.deepEqual(await connector.getTransactions(context, 'A1'), []);
});

test('Kiwoom connector reads accounts, balances, positions, orders and transactions', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/oauth2/token') {
      return jsonBody({ access_token: 'tok' });
    }
    if (url.pathname === '/api/dostk/acnt') {
      return jsonBody({ acnt_evlt_remn_indv_tot: [], tot_evlt_amt: '1000', cntr: [], oso: [] });
    }
    throw new Error(`Unexpected Kiwoom URL: ${url.toString()}`);
  });
  const connector = new KiwoomConnector();
  const creds = { appKey: 'k', appSecret: 's', environment: 'mock' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, 'kiwoom-account');
  assert.equal(balances.length, 1);
  assert.deepEqual(await connector.getPositions(context, 'kiwoom-account'), []);
  assert.deepEqual(await connector.getOrders(context, 'kiwoom-account'), []);
  assert.deepEqual(await connector.getTransactions(context, 'kiwoom-account'), []);
});
