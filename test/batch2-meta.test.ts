import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultRegistry } from '../src/connectors/index.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('batch2 connectors are registered with read-only metadata', () => {
  const registry = createDefaultRegistry();
  const expected = [
    'BITPANDA', 'CAPITAL_COM', 'COINJAR', 'COINSPOT', 'DHAN', 'DNSE',
    'FIVEPAISA', 'FYERS', 'ICICI_DIRECT', 'INDEPENDENT_RESERVE', 'INNOVESTX',
    'KOTAK', 'PAYTM_MONEY', 'SSI', 'TCBS',
  ];
  for (const id of expected) {
    const connector = registry.require(id);
    assert.equal(connector.metadata.id, id);
    assert.equal(connector.metadata.authType, 'credentials');
    assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
  }
});
