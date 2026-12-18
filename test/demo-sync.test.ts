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
import { MockHttpClient, jsonBody } from './helpers.js';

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
    [
      'ALPACA',
      'ANGEL_ONE',
      'BINANCE',
      'BITFLYER',
      'BTC_MARKETS',
      'COINBASE',
      'DEMO',
      'ETORO',
      'IG',
      'INTERACTIVE_BROKERS',
      'KIS',
      'KIWOOM',
      'KRAKEN',
      'LUNO',
      'MOOMOO',
      'OANDA',
      'OKX',
      'PPI',
      'QUESTRADE',
      'SAHI',
      'SHAKEPAY',
      'TIGER',
      'TRADESTATION',
      'TRADIER',
      'TRADING212',
      'UPBIT',
      'UPSTOX',
      'VALR',
      'WEBULL',
      'ZERODHA',
    ],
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

  const result = await openbroker.sync('user-a');
  assert.equal(result.brokers.length, 1);
  assert.equal(result.brokers[0]?.brokerId, 'DEMO');
  assert.equal(result.brokers[0]?.status, 'ok');
  assert.equal(result.brokers[0]?.accounts.length, 1);
  assert.equal(result.brokers[0]?.accounts[0]?.balances.length, 1);
  assert.equal(result.brokers[0]?.accounts[0]?.positions.length, 2);
  assert.equal(result.brokers[0]?.accounts[0]?.transactions.length, 2);

  await openbroker.disconnect('user-a', 'DEMO');
  assert.equal(await storage.getConnection('user-a', 'DEMO'), undefined);
});
