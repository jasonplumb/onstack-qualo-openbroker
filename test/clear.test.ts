import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';
import { ClearConnector, createDefaultRegistry, isOpenBrokerError } from '../src/index.js';
import type { Credentials } from '../src/index.js';
import { CLEAR_SUBSCRIPTION_KEY } from '../src/connectors/clear/signing.js';
import { MockHttpClient, buildRequestUrl, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-20T12:00:00.000Z');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SUBSCRIPTION_KEY = CLEAR_SUBSCRIPTION_KEY;
const USER_AGENT = 'Smart-Trader-API Devs-Clear';
const AUTH_URL = 'https://api-parceiros.xpi.com.br/variableincome-openapi-auth/v1/auth';

function verifyEmptyBodySignature(signature: unknown): boolean {
  if (typeof signature !== 'string' || signature.length === 0) return false;
  return verify('RSA-SHA256', Buffer.from(''), publicKey, Buffer.from(signature, 'base64'));
}

test('Clear connector authenticates, signs each REST GET and maps custody, collateral and order history', async () => {
  const apiKey = 'clear-key-happy';
  const apiSecret = 'clear-secret-happy';
  const credentials: Credentials = { apiKey, apiSecret, privateKey: privateKeyPem };
  const custody = [
    { Module: 'DayTrade', Symbol: 'XPBR31', AvailableQuantity: 100, AverageCost: 145.67, CollateralBlockedQuantity: 50 },
    { Module: 'SwingTrade', Symbol: 'VALE3', AvailableQuantity: 10, AverageCost: 60.5, CollateralBlockedQuantity: 0 },
    { Module: 'SwingTrade', Symbol: 'ZERO3', AvailableQuantity: 0, AverageCost: 1, CollateralBlockedQuantity: 0 },
  ];
  const executions = [
    {
      id: 'OPENAPI-ORD1', status: 'Filled', message: null, module: 'DayTrade', type: 'Limit',
      ticker: 'VALE3', side: 'Buy', quantity: 100, price: 60.5, timeInForce: 'Day',
      stop: { stopType: 'StopLimit', stopPrice: 58, stopTriggerPrice: 59 },
      executedQuantity: 100, received: '2026-12-19T14:30:00Z',
    },
    {
      id: 'OPENAPI-ORD2', status: 'Filled', message: null, module: 'SwingTrade', type: 'Market',
      ticker: 'XPBR31', side: 'Sell', quantity: 50, price: 146, timeInForce: 'Day',
      stop: null, executedQuantity: 50, received: '2026-12-18T10:00:00Z',
    },
    {
      id: 'OPENAPI-ORD3', status: 'New', message: 'working', module: 'SwingTrade', type: 'Limit',
      ticker: 'VALE3', side: 'Buy', quantity: 50, price: 10, timeInForce: 'Day',
      stop: null, executedQuantity: 0, received: '2026-12-20T09:00:00Z',
    },
  ];

  const http = new MockHttpClient((request, url) => {
    if (url.toString() === AUTH_URL) {
      assert.equal(request.method, 'POST');
      assert.equal(request.headers?.['Content-Type'], 'application/json');
      assert.equal(request.headers?.['Ocp-Apim-Subscription-Key'], SUBSCRIPTION_KEY);
      assert.equal(request.headers?.['User-Agent'], USER_AGENT);
      assert.deepEqual(request.body, { API_KEY: apiKey, API_SECRET: apiSecret });
      assert.equal(request.headers?.Authorization, undefined);
      return jsonBody({ access_token: 'tok-clear-happy', token_type: 'Bearer', expires_in: 3599 });
    }
    assert.equal(request.method, 'GET');
    assert.equal(request.headers?.Authorization, 'Bearer tok-clear-happy');
    assert.equal(request.headers?.['Ocp-Apim-Subscription-Key'], SUBSCRIPTION_KEY);
    assert.equal(request.headers?.['User-Agent'], USER_AGENT);
    assert.equal(verifyEmptyBodySignature(request.headers?.BODY_SIGNATURE), true);
    if (url.pathname === '/api/v1/custody') return jsonBody(custody);
    if (url.pathname === '/api/v1/collateral') {
      return jsonBody([{ Module: 'SwingTrade', AvailableCollateral: 8000, UsedCollateral: 2000 }]);
    }
    if (url.pathname === '/api/v1/orders/history') {
      return jsonBody({ currentPage: 0, pageCount: 1, pageSize: 100, executions });
    }
    throw new Error(`Unexpected Clear URL: ${url.toString()}`);
  });

  const connector = new ClearConnector();
  assert.equal(connector.metadata.id, 'CLEAR');
  assert.equal(connector.metadata.name, 'Clear (XP)');
  assert.equal(connector.metadata.authType, 'credentials');
  assert.equal(connector.metadata.documentationUrl, 'https://devs.clear.com.br/');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });

  const connected = await connector.connect({
    userId: 'user-1', auth: { type: 'credentials', credentials }, http, clock,
  });
  assert.equal(connected.status, 'connected');
  if (connected.status === 'connected') {
    assert.equal(connected.accountCount, 1);
    assert.equal(connected.credentials.apiKey, apiKey);
    assert.equal(connected.credentials.apiSecret, apiSecret);
    assert.ok(connected.credentials.privateKey?.includes('BEGIN PRIVATE KEY'));
  }

  const context = { userid: 'user-1', userId: 'user-1', credentials, http, clock } as never;
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  assert.deepEqual(accounts[0], {
    id: 'CLEAR-CUSTODY', brokerId: 'CLEAR', name: 'Clear (XP) custody',
    type: 'individual', currency: 'BRL', isDemo: false, status: 'active',
  });

  const balances = await connector.getBalances(context, 'CLEAR-CUSTODY');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '0');
  assert.equal(balances[0]?.buyingPower, '8000');
  assert.equal(balances[0]?.marketValue, null);
  assert.equal(balances[0]?.currency, 'BRL');
  assert.ok(balances[0]?.fieldNotes?.cash);
  assert.ok(balances[0]?.fieldNotes?.usedCollateral?.includes('2000'));

  const positions = await connector.getPositions(context, 'CLEAR-CUSTODY');
  assert.equal(positions.length, 2);
  const xp = positions.find((position) => position.symbol === 'XPBR31');
  assert.ok(xp);
  assert.equal(xp.id, 'DayTrade:XPBR31');
  assert.equal(xp.quantity, '100');
  assert.equal(xp.side, 'long');
  assert.equal(xp.currency, 'BRL');
  assert.equal(xp.averagePrice, '145.67');
  assert.equal(xp.costBasis, '14567');
  assert.equal(xp.price, null);
  assert.equal(xp.marketValue, null);
  assert.equal(xp.asOf, '2026-12-20T12:00:00.000Z');
  assert.ok(xp.fieldNotes?.price);
  assert.ok(xp.fieldNotes?.assetClass);
  assert.ok(xp.fieldNotes?.collateralBlockedQuantity?.includes('50'));

  const transactions = await connector.getTransactions(context, 'CLEAR-CUSTODY', { limit: 10, maxPages: 2 });
  assert.deepEqual(transactions.map((transaction) => transaction.id), ['OPENAPI-ORD3', 'OPENAPI-ORD1', 'OPENAPI-ORD2']);
  const buy = transactions.find((transaction) => transaction.id === 'OPENAPI-ORD1');
  const sell = transactions.find((transaction) => transaction.id === 'OPENAPI-ORD2');
  const pending = transactions.find((transaction) => transaction.id === 'OPENAPI-ORD3');
  assert.ok(buy && sell && pending);
  assert.equal(buy.type, 'buy');
  assert.equal(buy.status, 'settled');
  assert.equal(buy.symbol, 'VALE3');
  assert.equal(buy.quantity, '100');
  assert.equal(buy.price, '60.5');
  assert.equal(buy.amount, '-6050');
  assert.equal(buy.currency, 'BRL');
  assert.equal(buy.tradeDate, '2026-12-19T14:30:00.000Z');
  assert.equal(buy.fee, null);
  assert.ok(buy.fieldNotes?.orderType?.includes('Limit'));
  assert.ok(buy.fieldNotes?.stop?.includes('StopLimit'));
  assert.ok(buy.fieldNotes?.fee);
  assert.equal(sell.type, 'sell');
  assert.equal(sell.amount, '7300');
  assert.equal(pending.status, 'pending');
  assert.equal(pending.quantity, '50');
  assert.equal(pending.amount, '-500');
  assert.ok(pending.fieldNotes?.quantity?.includes('executedQuantity'));

  const historyRequests = http.requests.filter(
    (request) => new URL(buildRequestUrl(request)).pathname === '/api/v1/orders/history',
  );
  assert.equal(historyRequests.length, 1);
  assert.equal(historyRequests[0]?.query?.from, '2026-11-20');
  assert.equal(historyRequests[0]?.query?.to, '2026-12-20');
  assert.equal(historyRequests[0]?.query?.pageIndex, 0);
  assert.equal(historyRequests[0]?.query?.pageSize, 100);
  assert.equal(http.requests.filter((request) => request.url === AUTH_URL).length, 1);
  const paths = new Set(http.requests.filter((request) => request.url !== AUTH_URL).map((request) => new URL(buildRequestUrl(request)).pathname));
  assert.deepEqual([...paths].sort(), ['/api/v1/collateral', '/api/v1/custody', '/api/v1/orders/history']);
});

test('Clear connector maps auth errors safely and never echoes credentials', async () => {
  const apiKey = 'clear-bad-key-401';
  const apiSecret = 'clear-bad-secret-401';
  const credentials: Credentials = { apiKey, apiSecret, privateKey: privateKeyPem };
  const http = new MockHttpClient(() =>
    jsonBody({ error: `Credenciais invalidas ${apiKey} ${apiSecret} ${privateKeyPem}` }, 401),
  );
  const connector = new ClearConnector();
  await assert.rejects(
    () => connector.listAccounts({ userid: 'user-1', credentials, http, clock } as never),
    (error: unknown) => {
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      assert.equal(error.details?.httpStatus, 401);
      const serialized = JSON.stringify({ message: error.message, details: error.details });
      assert.ok(!serialized.includes(apiKey));
      assert.ok(!serialized.includes(apiSecret));
      assert.ok(!serialized.includes('BEGIN PRIVATE KEY'));
      assert.ok(String(error.details?.brokerMessage).includes('[redacted]'));
      return true;
    },
  );
});

test('Clear connector validates credentials and transaction dates', async () => {
  const connector = new ClearConnector();
  const http = new MockHttpClient(() => jsonBody({ access_token: 'unused', expires_in: 3599 }));
  const base = { apiKey: 'clear-key-validate', apiSecret: 'clear-secret-validate', privateKey: privateKeyPem };

  for (const credentials of [
    { ...base, apiKey: '   ' },
    { ...base, apiSecret: '' },
    { ...base, privateKey: '' },
    { ...base, privateKey: 'not-a-pem' },
  ] as Credentials[]) {
    await assert.rejects(
      () => connector.connect({ userId: 'user-1', auth: { type: 'credentials', credentials }, http, clock }),
      (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
    );
  }

  await assert.rejects(
    () => connector.connect({ userId: 'user-1', auth: { type: 'oauth', stage: 'begin' }, http, clock }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'NOT_SUPPORTED',
  );

  const context = { userid: 'user-1', credentials: base, http, clock } as never;
  await assert.rejects(
    () => connector.getTransactions(context, 'CLEAR-CUSTODY', { from: '2026-12-10', to: '2026-12-01' }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () => connector.getTransactions(context, 'CLEAR-CUSTODY', { from: '10/12/2026' }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
});

test('Clear is registered as a read-only broker in the default registry', () => {
  const registry = createDefaultRegistry();
  const clear = registry.require('clear');
  assert.equal(clear.metadata.id, 'CLEAR');
  assert.deepEqual(clear.metadata.capabilities, { read: true, write: false });
  assert.equal(registry.get('CLEAR')?.metadata.name, 'Clear (XP)');
});
