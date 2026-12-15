import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DemoConnector,
  absDecimal,
  addDecimals,
  multiplyDecimals,
  subtractDecimals,
  toDecimal,
  type ConnectorContext,
  type HttpClient,
} from '../src/index.js';

const unusedHttp: HttpClient = {
  async request() {
    throw new Error('Schema test must not make HTTP calls.');
  },
};

const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const POSITIVE_DECIMAL = /^\d+(?:\.\d+)?$/;
const CURRENCY = /^[A-Z]{3}$/;

function assertNullFieldsNoted(entity: object, fields: string[]): void {
  const record = entity as Record<string, unknown>;
  const fieldNotes = record.fieldNotes as Record<string, string> | undefined;
  for (const field of fields) {
    if (record[field] === null) {
      assert.ok(
        typeof fieldNotes?.[field] === 'string' && fieldNotes[field]!.length > 0,
        `${field} is null and must have a clear fieldNotes entry`,
      );
    }
  }
}

test('decimal helpers keep money strings exact', () => {
  assert.equal(addDecimals('0.1', '0.2'), '0.3');
  assert.equal(subtractDecimals('1157.5', '1025'), '132.5');
  assert.equal(multiplyDecimals('101.25', '12'), '1215');
  assert.equal(multiplyDecimals('112.4', '12'), '1348.8');
  assert.equal(absDecimal('-12.50'), '12.5');
  assert.equal(toDecimal(0.0000001), '0.0000001');
  assert.equal(toDecimal('001.2500'), '1.25');
  assert.equal(toDecimal('-0'), '0');
});

test('normalized schema invariants hold for account, balance, position and transaction data', async () => {
  const connector = new DemoConnector();
  const context: ConnectorContext = {
    userId: 'schema-user',
    credentials: {},
    http: unusedHttp,
    clock: () => new Date('2026-12-15T12:00:00.000Z'),
  };
  const accounts = await connector.listAccounts(context);
  assert.ok(accounts.length >= 2);
  const accountIds = new Set(accounts.map((account) => account.id));
  assert.equal(accountIds.size, accounts.length);
  for (const account of accounts) {
    assert.equal(account.brokerId, 'DEMO');
    assert.match(account.currency, CURRENCY);
    assert.ok(account.name.length > 0);
  }

  const positions = [];
  const transactions = [];
  for (const account of accounts) {
    const balances = await connector.getBalances(context, account.id);
    assert.ok(balances.length > 0);
    for (const balance of balances) {
      assert.equal(balance.accountId, account.id);
      assert.equal(balance.brokerId, account.brokerId);
      assert.match(balance.currency, CURRENCY);
      assert.match(balance.cash, DECIMAL);
      if (balance.buyingPower !== null) assert.match(balance.buyingPower, DECIMAL);
      if (balance.marketValue !== null) {
        assert.match(balance.marketValue, DECIMAL);
        assert.equal(balance.totalValue, addDecimals(balance.cash, balance.marketValue));
      }
      assert.ok(Number.isFinite(Date.parse(balance.updatedAt)));
      assertNullFieldsNoted(balance, ['buyingPower', 'marketValue', 'totalValue']);
    }

    const accountPositions = await connector.getPositions(context, account.id);
    assert.ok(accountPositions.length > 0);
    for (const position of accountPositions) {
      assert.equal(position.accountId, account.id);
      assert.equal(position.brokerId, 'DEMO');
      assert.ok(position.symbol.length > 0);
      assert.match(position.currency, CURRENCY);
      assert.match(position.quantity, POSITIVE_DECIMAL);
      assert.notEqual(position.quantity, '0');
      assert.ok(position.side === 'long' || position.side === 'short');
      if (position.price !== null) assert.match(position.price, DECIMAL);
      if (position.averagePrice !== null) assert.match(position.averagePrice, DECIMAL);
      if (position.costBasis !== null) {
        assert.match(position.costBasis, DECIMAL);
        assert.equal(position.costBasis, multiplyDecimals(position.averagePrice!, position.quantity));
      }
      if (position.marketValue !== null) {
        assert.match(position.marketValue, DECIMAL);
        assert.equal(position.marketValue, multiplyDecimals(position.price!, position.quantity));
      }
      if (position.unrealizedPnl !== null) {
        assert.match(position.unrealizedPnl, DECIMAL);
        assert.equal(position.unrealizedPnl, subtractDecimals(position.marketValue!, position.costBasis!));
      }
      assert.ok(Number.isFinite(Date.parse(position.asOf)));
      assertNullFieldsNoted(position, [
        'name',
        'price',
        'averagePrice',
        'costBasis',
        'marketValue',
        'unrealizedPnl',
      ]);
      positions.push(position);
    }

    const accountTransactions = await connector.getTransactions(context, account.id);
    assert.ok(accountTransactions.length > 0);
    for (const transaction of accountTransactions) {
      assert.equal(transaction.accountId, account.id);
      assert.equal(transaction.brokerId, 'DEMO');
      assert.ok(
        [
          'buy',
          'sell',
          'dividend',
          'deposit',
          'withdrawal',
          'fee',
          'interest',
          'transfer',
          'split',
          'other',
        ].includes(transaction.type),
      );
      assert.ok(['settled', 'pending', 'cancelled', 'unknown'].includes(transaction.status));
      assert.match(transaction.currency, CURRENCY);
      if (transaction.quantity !== null) assert.match(transaction.quantity, POSITIVE_DECIMAL);
      if (transaction.price !== null) assert.match(transaction.price, DECIMAL);
      if (transaction.costBasis !== null) assert.match(transaction.costBasis, DECIMAL);
      if (transaction.amount !== null) assert.match(transaction.amount, DECIMAL);
      if (transaction.fee !== null) assert.match(transaction.fee, DECIMAL);
      assert.ok(Number.isFinite(Date.parse(transaction.tradeDate)));
      if (transaction.settlementDate !== null) {
        assert.ok(Number.isFinite(Date.parse(transaction.settlementDate)));
      }
      assertNullFieldsNoted(transaction, [
        'symbol',
        'name',
        'quantity',
        'price',
        'costBasis',
        'amount',
        'fee',
        'settlementDate',
        'description',
      ]);
      transactions.push(transaction);
    }
  }

  assert.ok(positions.length >= 2);
  assert.ok(transactions.length >= 4);
  const deposit = transactions.find((transaction) => transaction.type === 'deposit');
  assert.ok(deposit);
  assert.equal(deposit.costBasis, null);
  assert.ok(deposit.fieldNotes?.costBasis);
  const buy = transactions.find((transaction) => transaction.type === 'buy');
  assert.ok(buy);
  assert.equal(buy.costBasis, multiplyDecimals(buy.price!, buy.quantity!));
  assert.ok(buy.fieldNotes === undefined || typeof buy.fieldNotes === 'object');
});
