import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  TachibanaConnector,
  SinopacConnector,
  FubonConnector,
  YuantaConnector,
  EsunConnector,
  TaishinConnector,
  KgiConnector,
  UsmartConnector,
  ValuableCapitalConnector,
  ArrowConnector,
  StoxkartConnector,
  SmcConnector,
  TradesmartConnector,
  EfgHermesConnector,
  BitloConnector,
  BybitConnector,
  BithumbConnector,
  CoincheckConnector,
  BitbankConnector,
  GmocoinConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('TACHIBANA connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new TachibanaConnector();
  assert.equal(connector.metadata.id, 'TACHIBANA');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"userId": "u", "password": "p"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('SINOPAC connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new SinopacConnector();
  assert.equal(connector.metadata.id, 'SINOPAC');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('FUBON connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new FubonConnector();
  assert.equal(connector.metadata.id, 'FUBON');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('YUANTA connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new YuantaConnector();
  assert.equal(connector.metadata.id, 'YUANTA');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('ESUN connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new EsunConnector();
  assert.equal(connector.metadata.id, 'ESUN');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('TAISHIN connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new TaishinConnector();
  assert.equal(connector.metadata.id, 'TAISHIN');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('KGI connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new KgiConnector();
  assert.equal(connector.metadata.id, 'KGI');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('USMART connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new UsmartConnector();
  assert.equal(connector.metadata.id, 'USMART');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('VALUABLE_CAPITAL connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new ValuableCapitalConnector();
  assert.equal(connector.metadata.id, 'VALUABLE_CAPITAL');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('ARROW connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new ArrowConnector();
  assert.equal(connector.metadata.id, 'ARROW');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"appId": "a", "appSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('STOXKART connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new StoxkartConnector();
  assert.equal(connector.metadata.id, 'STOXKART');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('SMC connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new SmcConnector();
  assert.equal(connector.metadata.id, 'SMC');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('TRADESMART connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new TradesmartConnector();
  assert.equal(connector.metadata.id, 'TRADESMART');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"appKey": "k", "appSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('EFG_HERMES connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new EfgHermesConnector();
  assert.equal(connector.metadata.id, 'EFG_HERMES');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"tradingId": "t", "apiKey": "k"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('BITLO connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new BitloConnector();
  assert.equal(connector.metadata.id, 'BITLO');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('BYBIT connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new BybitConnector();
  assert.equal(connector.metadata.id, 'BYBIT');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('BITHUMB connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new BithumbConnector();
  assert.equal(connector.metadata.id, 'BITHUMB');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('COINCHECK connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new CoincheckConnector();
  assert.equal(connector.metadata.id, 'COINCHECK');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('BITBANK connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new BitbankConnector();
  assert.equal(connector.metadata.id, 'BITBANK');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});

test('GMOCOIN connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new GmocoinConnector();
  assert.equal(connector.metadata.id, 'GMOCOIN');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "apiSecret": "s"};
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.deepEqual(await connector.getPositions(context, accounts[0]!.id), []);
  assert.deepEqual(await connector.getTransactions(context, accounts[0]!.id), []);
});
