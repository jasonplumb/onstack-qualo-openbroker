import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EgxapiConnector,
  KorbitConnector,
  CoinoneConnector,
  MegaConnector,
  MasterlinkConnector,
  ConcordConnector,
  HuananConnector,
  FirstsecConnector,
  PresidentConnector,
  CreditasConnector,
  FutuConnector,
  DukascopyConnector,
  YuantaKrConnector,
  FuturaConnector,
  NewtonConnector,
  MeritzConnector,
  HdfcSecuritiesConnector,
  LongbridgeConnector,
  KabuConnector,
  RakutenWalletConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('EGXAPI connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new EgxapiConnector();
  assert.equal(connector.metadata.id, 'EGXAPI');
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

test('KORBIT connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new KorbitConnector();
  assert.equal(connector.metadata.id, 'KORBIT');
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

test('COINONE connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new CoinoneConnector();
  assert.equal(connector.metadata.id, 'COINONE');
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

test('MEGA connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new MegaConnector();
  assert.equal(connector.metadata.id, 'MEGA');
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

test('MASTERLINK connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new MasterlinkConnector();
  assert.equal(connector.metadata.id, 'MASTERLINK');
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

test('CONCORD connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new ConcordConnector();
  assert.equal(connector.metadata.id, 'CONCORD');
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

test('HUANAN connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new HuananConnector();
  assert.equal(connector.metadata.id, 'HUANAN');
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

test('FIRSTSEC connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new FirstsecConnector();
  assert.equal(connector.metadata.id, 'FIRSTSEC');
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

test('PRESIDENT connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new PresidentConnector();
  assert.equal(connector.metadata.id, 'PRESIDENT');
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

test('CREDITAS connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new CreditasConnector();
  assert.equal(connector.metadata.id, 'CREDITAS');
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

test('FUTU connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new FutuConnector();
  assert.equal(connector.metadata.id, 'FUTU');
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

test('DUKASCOPY connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new DukascopyConnector();
  assert.equal(connector.metadata.id, 'DUKASCOPY');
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

test('YUANTA_KR connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new YuantaKrConnector();
  assert.equal(connector.metadata.id, 'YUANTA_KR');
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

test('FUTURA connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new FuturaConnector();
  assert.equal(connector.metadata.id, 'FUTURA');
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

test('NEWTON connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new NewtonConnector();
  assert.equal(connector.metadata.id, 'NEWTON');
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

test('MERITZ connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new MeritzConnector();
  assert.equal(connector.metadata.id, 'MERITZ');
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

test('HDFC_SECURITIES connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new HdfcSecuritiesConnector();
  assert.equal(connector.metadata.id, 'HDFC_SECURITIES');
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

test('LONGRIDGE connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new LongbridgeConnector();
  assert.equal(connector.metadata.id, 'LONGRIDGE');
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

test('KABU connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new KabuConnector();
  assert.equal(connector.metadata.id, 'KABU');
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

test('RAKUTEN_WALLET connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new RakutenWalletConnector();
  assert.equal(connector.metadata.id, 'RAKUTEN_WALLET');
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
