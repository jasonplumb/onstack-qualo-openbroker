import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStorage, createOpenBroker } from '../src/index.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('demo sync connector list includes all batch2 brokers', async () => {
  const storage = new MemoryStorage();
  const openbroker = createOpenBroker({ storage, encryptionKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', clock });
  const ids = openbroker.listConnectors().map((c) => c.id);
  for (const id of ['BITPANDA','CAPITAL_COM','COINJAR','COINSPOT','DHAN','DNSE','FIVEPAISA','FYERS','ICICI_DIRECT','INDEPENDENT_RESERVE','INNOVESTX','KOTAK','PAYTM_MONEY','SSI','TCBS']) {
    assert.ok(ids.includes(id), `missing ${id}`);
  }
});
