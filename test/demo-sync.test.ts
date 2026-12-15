import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MemoryStorage,
  OpenBrokerError,
  createOpenBroker,
  decryptCredentials,
  generateEncryptionKey,
  isOpenBrokerError,
  parseEncryptionKey,
} from '../src/index.js';

test('demo connector connects, syncs and disconnects end to end with encrypted storage', async () => {
  const storage = new MemoryStorage();
  const encryptionKey = generateEncryptionKey();
  const fixedNow = new Date('2026-12-15T12:00:00.000Z');
  const openbroker = createOpenBroker({
    storage,
    encryptionKey,
    clock: () => fixedNow,
  });

  assert.deepEqual(
    openbroker.listConnectors().map((connector) => connector.id),
    ['DEMO', 'ETORO', 'TRADING212'],
  );

  const connection = await openbroker.connect('demo', 'user-a');
  assert.equal(connection.brokerId, 'DEMO');
  assert.equal(connection.userId, 'user-a');
  assert.equal(connection.connectedAt, fixedNow.toISOString());

  const stored = await storage.getConnection('user-a', 'DEMO');
  assert.ok(stored);
  assert.deepEqual(Object.keys(stored.credentials).sort(), [
    'alg',
    'ciphertext',
    'iv',
    'tag',
    'version',
  ]);
  assert.deepEqual(
    decryptCredentials(
      stored.credentials,
      parseEncryptionKey(encryptionKey),
      'user-a',
      'DEMO',
    ),
    { mode: 'demo' },
  );
  assert.equal(stored.userId, 'user-a');

  const result = await openbroker.sync('user-a');
  assert.equal(result.userId, 'user-a');
  assert.equal(result.syncedAt, fixedNow.toISOString());
  assert.equal(result.brokers.length, 1);
  const demo = result.brokers[0];
  assert.ok(demo);
  assert.equal(demo.brokerId, 'DEMO');
  assert.equal(demo.status, 'ok');
  assert.equal(demo.accounts.length, 2);

  const invest = demo.accounts.find((entry) => entry.account.id === 'demo-invest');
  assert.ok(invest);
  assert.equal(invest.account.type, 'individual');
  assert.equal(invest.account.currency, 'USD');
  assert.equal(invest.balances[0]?.cash, '1200.5');
  assert.equal(invest.positions.length, 1);
  assert.equal(invest.positions[0]?.symbol, 'AAPL');
  assert.equal(invest.positions[0]?.costBasis, '1025');
  assert.equal(invest.positions[0]?.marketValue, '1157.5');
  assert.equal(invest.positions[0]?.unrealizedPnl, '132.5');
  assert.deepEqual(
    invest.transactions.map((transaction) => transaction.type),
    ['dividend', 'buy', 'deposit'],
  );

  const isa = demo.accounts.find((entry) => entry.account.id === 'demo-isa');
  assert.ok(isa);
  assert.equal(isa.account.type, 'isa');
  assert.equal(isa.account.currency, 'GBP');
  assert.equal(isa.positions[0]?.symbol, 'VWRL');
  assert.equal(isa.positions[0]?.assetClass, 'etf');
  assert.equal(isa.transactions[0]?.type, 'fee');

  assert.deepEqual(await storage.getSyncSnapshot('user-a'), result);

  const otherUser = await openbroker.sync('user-b');
  assert.deepEqual(otherUser.brokers, []);
  assert.equal(await openbroker.getConnection('user-b', 'DEMO'), null);

  await openbroker.disconnect('DEMO', 'user-a');
  assert.equal(await openbroker.getConnection('user-a', 'DEMO'), null);
  await assert.rejects(
    () => openbroker.disconnect('DEMO', 'user-a'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'NOT_CONNECTED',
  );
  await assert.rejects(
    () => openbroker.connect('UNKNOWN', 'user-a', {}),
    (error: unknown) => error instanceof OpenBrokerError && error.code === 'UNKNOWN_BROKER',
  );
});
