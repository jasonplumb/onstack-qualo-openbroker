import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BitpandaConnector } from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('Bitpanda public API connector reads portfolio and operations', async () => {
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/v1/portfolio') {
      return jsonBody({
        data: [
          { currency_id: 'eur-uuid', balance: { value: '100' }, available_balance: { value: '90' }, currency_balance: { value: '100' } },
          { asset_id: 'btc-uuid', currency_id: 'eur-uuid', balance: { value: '0.5' }, invested_amount: { value: '20000' }, average_buy_price: { value: '40000' }, currency_balance: { value: '21000' }, total_return: { value: '1000' } },
        ],
      });
    }
    if (url.pathname === '/v1/operations') {
      return jsonBody({
        data: [
          {
            operation_id: 'op-1',
            operation_type: 'trade',
            transactions: [
              {
                transaction_id: 'tx-1',
                status: 'BOOKED_BALANCE_CHANGED',
                asset_id: 'btc-uuid',
                currency_id: 'eur-uuid',
                transaction_type: 'buy',
                flow: 'INCOMING',
                asset_amount: { value: '0.5' },
                fee_amount: { value: '10' },
                credited_at: '2026-12-10T10:00:00.000Z',
                trade: { rate: { value: '40000' } },
              },
            ],
          },
        ],
      });
    }
    throw new Error(`Unexpected Bitpanda URL: ${url.toString()}`);
  });
  const connector = new BitpandaConnector();
  const creds = { apiKey: 'k' };
  const connected = await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: creds }, http, clock });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'u', credentials: creds, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  const balances = await connector.getBalances(context, accounts[0]!.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '100');
  assert.equal(balances[0]?.buyingPower, '90');
  const positions = await connector.getPositions(context, accounts[0]!.id);
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'btc-uuid');
  assert.equal(positions[0]?.quantity, '0.5');
  const txs = await connector.getTransactions(context, accounts[0]!.id);
  assert.equal(txs.length, 1);
  assert.equal(txs[0]?.type, 'buy');
  assert.equal(txs[0]?.quantity, '0.5');
  assert.equal(txs[0]?.fee, '10');
  assert.equal(txs[0]?.price, '40000');
});
