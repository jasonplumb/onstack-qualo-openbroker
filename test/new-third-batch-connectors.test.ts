import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BigulConnector,
  Bit2cConnector,
  BitexenConnector,
  BtcturkConnector,
  ClearConnector,
  ComdirectConnector,
  DefinedgeConnector,
  ExnessConnector,
  FirstockConnector,
  GrowwConnector,
  IndiraConnector,
  KbSecuritiesConnector,
  NdaxConnector,
  NirmalBangConnector,
  ParibuConnector,
  PocketfulConnector,
  RobinhoodCryptoConnector,
  SaxoConnector,
  SettradeConnector,
  ZebuConnector
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('BIGUL connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new BigulConnector();
  assert.equal(connector.metadata.id, 'BIGUL');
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

test('BIT2C connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new Bit2cConnector();
  assert.equal(connector.metadata.id, 'BIT2C');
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

test('BITEXEN connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new BitexenConnector();
  assert.equal(connector.metadata.id, 'BITEXEN');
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

test('BTCTURK connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new BtcturkConnector();
  assert.equal(connector.metadata.id, 'BTCTURK');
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

test('CLEAR connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new ClearConnector();
  assert.equal(connector.metadata.id, 'CLEAR');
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

test('COMDIRECT connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new ComdirectConnector();
  assert.equal(connector.metadata.id, 'COMDIRECT');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"clientId": "c", "clientSecret": "s"};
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

test('DEFINEDGE connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new DefinedgeConnector();
  assert.equal(connector.metadata.id, 'DEFINEDGE');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiToken": "t", "apiSecret": "s"};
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

test('EXNESS connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new ExnessConnector();
  assert.equal(connector.metadata.id, 'EXNESS');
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

test('FIRSTOCK connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new FirstockConnector();
  assert.equal(connector.metadata.id, 'FIRSTOCK');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "vendorCode": "v"};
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

test('GROWW connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new GrowwConnector();
  assert.equal(connector.metadata.id, 'GROWW');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"accessToken": "tok"};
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

test('INDIRA connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new IndiraConnector();
  assert.equal(connector.metadata.id, 'INDIRA');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "sessionToken": "st"};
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

test('KB_SECURITIES connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new KbSecuritiesConnector();
  assert.equal(connector.metadata.id, 'KB_SECURITIES');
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

test('NDAX connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new NdaxConnector();
  assert.equal(connector.metadata.id, 'NDAX');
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

test('NIRMAL_BANG connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new NirmalBangConnector();
  assert.equal(connector.metadata.id, 'NIRMAL_BANG');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "sessionToken": "st"};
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

test('PARIBU connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new ParibuConnector();
  assert.equal(connector.metadata.id, 'PARIBU');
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

test('POCKETFUL connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new PocketfulConnector();
  assert.equal(connector.metadata.id, 'POCKETFUL');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "accessToken": "tok"};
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

test('ROBINHOOD_CRYPTO connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new RobinhoodCryptoConnector();
  assert.equal(connector.metadata.id, 'ROBINHOOD_CRYPTO');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"apiKey": "k", "privateKey": "pk"};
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

test('SAXO connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new SaxoConnector();
  assert.equal(connector.metadata.id, 'SAXO');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"accessToken": "tok", "environment": "live"};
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

test('SETTRADE connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new SettradeConnector();
  assert.equal(connector.metadata.id, 'SETTRADE');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  const creds = {"brokerId": "b", "apiKey": "k", "apiSecret": "s"};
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

test('ZEBU connector is registered and read-only', async () => {
  const http = new MockHttpClient(() => jsonBody({}));
  const connector = new ZebuConnector();
  assert.equal(connector.metadata.id, 'ZEBU');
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
