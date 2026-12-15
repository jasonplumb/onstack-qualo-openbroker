import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AlpacaConnector,
  EtoroConnector,
  Trading212Connector,
  createOpenBroker,
  generateEncryptionKey,
  isOpenBrokerError,
  MemoryStorage,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('host read methods expose accounts, balances, positions, transactions, orders and holdings', async () => {
  const openbroker = createOpenBroker({
    storage: new MemoryStorage(),
    encryptionKey: generateEncryptionKey(),
    clock,
  });
  await openbroker.connect('DEMO', 'user-1');

  const connections = await openbroker.listConnections('user-1');
  assert.deepEqual(connections.map((entry) => entry.brokerId), ['DEMO']);
  assert.equal(connections[0]?.userId, 'user-1');

  const allAccounts = await openbroker.listAccounts('user-1');
  assert.equal(allAccounts.length, 2);
  const demoAccounts = await openbroker.listAccounts('user-1', 'demo');
  assert.deepEqual(demoAccounts.map((account) => account.id), ['demo-invest', 'demo-isa']);

  const account = await openbroker.getAccount('user-1', 'DEMO', 'demo-invest');
  assert.equal(account.currency, 'USD');
  await assert.rejects(
    () => openbroker.getAccount('user-1', 'DEMO', 'missing-account'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'NOT_FOUND',
  );

  const balances = await openbroker.getBalances('user-1', 'DEMO', 'demo-invest');
  assert.equal(balances[0]?.cash, '1200.5');
  const positions = await openbroker.getPositions('user-1', 'DEMO', 'demo-invest');
  assert.equal(positions[0]?.symbol, 'AAPL');
  const transactions = await openbroker.getTransactions('user-1', 'DEMO', 'demo-invest');
  assert.equal(transactions.length, 3);

  const orders = await openbroker.getOrders('user-1', 'DEMO', 'demo-invest');
  assert.equal(orders.length, 1);
  const order = orders[0];
  assert.ok(order);
  assert.equal(order.id, 'demo-order-1');
  assert.equal(order.side, 'buy');
  assert.equal(order.status, 'filled');
  assert.equal(order.averageFillPrice, '205');
  assert.equal(order.legs[0]?.symbol, 'AAPL');
  assert.equal(order.legs[0]?.quantity, '5');

  const openOrders = await openbroker.getOrders('user-1', 'DEMO', 'demo-isa', {
    status: 'open',
  });
  assert.deepEqual(openOrders.map((entry) => entry.id), ['demo-order-2']);
  assert.equal(openOrders[0]?.limitPrice, '95');
  assert.equal(openOrders[0]?.status, 'open');

  const executed = await openbroker.getOrders('user-1', 'DEMO', 'demo-invest', {
    status: 'executed',
  });
  assert.deepEqual(executed.map((entry) => entry.id), ['demo-order-1']);

  const detail = await openbroker.getOrder('user-1', 'DEMO', 'demo-invest', 'demo-order-1');
  assert.equal(detail.id, 'demo-order-1');
  await assert.rejects(
    () => openbroker.getOrder('user-1', 'DEMO', 'demo-invest', 'missing-order'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'NOT_FOUND',
  );

  const holdings = await openbroker.getHoldings('user-1', 'DEMO', 'demo-isa');
  assert.equal(holdings.account.id, 'demo-isa');
  assert.equal(holdings.balances[0]?.cash, '2450');
  assert.equal(holdings.positions[0]?.symbol, 'VWRL');
  assert.deepEqual(holdings.orders.map((entry) => entry.id), ['demo-order-2']);
});

test('Alpaca order reads map status, prices and request filters', async () => {
  const credentials = {
    apiKey: 'test-alpaca-key',
    apiSecret: 'test-alpaca-secret',
    environment: 'paper',
  };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method ?? 'GET', 'GET');
    assert.equal(url.pathname, '/v2/orders');
    assert.ok(['all', 'closed'].includes(url.searchParams.get('status') ?? ''));
    assert.equal(url.searchParams.get('limit'), '500');
    assert.equal(url.searchParams.get('direction'), 'desc');
    assert.equal(url.searchParams.get('nested'), 'false');
    return jsonBody([
      {
        id: 'order-2',
        symbol: 'TSLA',
        asset_class: 'us_equity',
        side: 'sell',
        type: 'limit',
        status: 'canceled',
        qty: '2',
        filled_qty: '0',
        limit_price: '250',
        stop_price: null,
        filled_avg_price: null,
        time_in_force: 'gtc',
        created_at: '2026-12-14T15:00:00.000Z',
        updated_at: '2026-12-14T16:00:00.000Z',
        submitted_at: '2026-12-14T15:00:00.000Z',
        canceled_at: '2026-12-14T16:00:00.000Z',
      },
      {
        id: 'order-1',
        symbol: 'AAPL',
        asset_class: 'us_equity',
        side: 'buy',
        type: 'market',
        status: 'filled',
        qty: '5',
        filled_qty: '5',
        filled_avg_price: '205',
        time_in_force: 'day',
        created_at: '2026-12-10T14:30:00.000Z',
        filled_at: '2026-12-10T14:30:01.000Z',
      },
    ]);
  });
  const connector = new AlpacaConnector();
  const context = { userId: 'user-1', credentials, http, clock };

  const orders = await connector.getOrders(context, 'alpaca-account-1', {
    status: 'all',
    limit: 10,
    maxPages: 1,
  });
  assert.deepEqual(orders.map((order) => order.id), ['order-2', 'order-1']);
  const canceled = orders[0];
  assert.ok(canceled);
  assert.equal(canceled.type, 'limit');
  assert.equal(canceled.status, 'cancelled');
  assert.equal(canceled.side, 'sell');
  assert.equal(canceled.quantity, '2');
  assert.equal(canceled.filledQuantity, '0');
  assert.equal(canceled.limitPrice, '250');
  assert.equal(canceled.averageFillPrice, null);
  assert.equal(canceled.timeInForce, 'gtc');
  assert.equal(canceled.cancelledAt, '2026-12-14T16:00:00.000Z');
  assert.equal(canceled.legs[0]?.symbol, 'TSLA');
  assert.equal(canceled.legs[0]?.status, 'cancelled');
  assert.ok(canceled.fieldNotes?.currency?.includes('USD'));

  const filled = orders[1];
  assert.ok(filled);
  assert.equal(filled.status, 'filled');
  assert.equal(filled.side, 'buy');
  assert.equal(filled.averageFillPrice, '205');
  assert.equal(filled.filledAt, '2026-12-10T14:30:01.000Z');
  assert.equal(filled.fee, null);
  assert.ok(filled.fieldNotes?.fee);

  const executed = await connector.getOrders(context, 'alpaca-account-1', {
    status: 'executed',
    limit: 10,
    maxPages: 1,
  });
  assert.deepEqual(executed.map((order) => order.id), ['order-1']);
  const firstRequest = http.requests[0];
  assert.equal(firstRequest?.query?.after, '2026-11-15T11:59:59.999Z');
  assert.equal(firstRequest?.query?.until, '2026-12-15T12:00:00.001Z');
});

test('Trading 212 demo mode uses the demo host and order reads combine active and history', async () => {
  const credentials = {
    apiKey: 'test-t212-key',
    apiSecret: 'test-t212-secret',
    accountType: 'invest',
    environment: 'demo',
  };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method ?? 'GET', 'GET');
    assert.equal(url.hostname, 'demo.trading212.com');
    if (url.pathname === '/api/v0/equity/account/summary') {
      return jsonBody({
        id: 123456,
        currency: 'GBP',
        totalValue: 1000,
        cash: { availableToTrade: 500, inPies: 0, reservedForOrders: 0 },
        investments: { currentValue: 500 },
      });
    }
    if (url.pathname === '/api/v0/equity/orders') {
      return jsonBody([
        {
          id: 1001,
          ticker: 'AAPL_US_EQ',
          instrument: { ticker: 'AAPL_US_EQ', name: 'Apple Inc.', currency: 'USD' },
          side: 'BUY',
          type: 'LIMIT',
          status: 'NEW',
          quantity: 3,
          filledQuantity: 0,
          limitPrice: 180,
          timeInForce: 'DAY',
          currency: 'USD',
          createdAt: '2026-12-12T09:00:00.000Z',
        },
      ]);
    }
    if (url.pathname === '/api/v0/equity/history/orders') {
      return jsonBody({
        items: [
          {
            order: {
              id: 901,
              ticker: 'VWRL_LSE_ETF',
              instrument: {
                ticker: 'VWRL_LSE_ETF',
                name: 'Vanguard FTSE All-World UCITS ETF',
                currency: 'GBP',
              },
              side: 'SELL',
              type: 'MARKET',
              status: 'FILLED',
              quantity: 2,
              filledQuantity: 2,
              timeInForce: 'DAY',
              currency: 'GBP',
              createdAt: '2026-12-10T14:30:00.000Z',
            },
            fill: {
              id: 9001,
              quantity: 2,
              price: 112.4,
              filledAt: '2026-12-10T14:30:05.000Z',
              walletImpact: { currency: 'GBP', netValue: 224.8, taxes: [] },
            },
          },
        ],
        nextPagePath: null,
      });
    }
    throw new Error(`Unexpected Trading 212 demo URL: ${url.toString()}`);
  });
  const connector = new Trading212Connector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');

  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.isDemo, true);
  assert.equal(accounts[0]?.name, 'Trading 212 Practice Invest');

  const orders = await connector.getOrders(context, '123456', { status: 'all', maxPages: 1 });
  assert.deepEqual(orders.map((order) => order.id), ['1001', '901']);
  const open = orders[0];
  assert.ok(open);
  assert.equal(open.type, 'limit');
  assert.equal(open.status, 'open');
  assert.equal(open.side, 'buy');
  assert.equal(open.limitPrice, '180');
  assert.equal(open.filledQuantity, '0');
  assert.equal(open.averageFillPrice, null);
  assert.equal(open.legs[0]?.symbol, 'AAPL_US_EQ');

  const filled = orders[1];
  assert.ok(filled);
  assert.equal(filled.status, 'filled');
  assert.equal(filled.side, 'sell');
  assert.equal(filled.averageFillPrice, '112.4');
  assert.equal(filled.filledAt, '2026-12-10T14:30:05.000Z');
  assert.equal(filled.legs[0]?.quantity, '2');
  assert.ok(filled.fieldNotes?.fee);

  const historyCallsBefore = http.requests.filter(
    (request) => new URL(request.url).pathname === '/api/v0/equity/history/orders',
  ).length;
  const openOnly = await connector.getOrders(context, '123456', { status: 'open' });
  assert.deepEqual(openOnly.map((order) => order.id), ['1001']);
  const historyCallsAfter = http.requests.filter(
    (request) => new URL(request.url).pathname === '/api/v0/equity/history/orders',
  ).length;
  assert.equal(historyCallsAfter, historyCallsBefore);
});

test('eToro order reads return pending portfolio orders and explain missing order history', async () => {
  const credentials = { apiKey: 'test-etoro-api-key', userKey: 'test-etoro-user-key' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method ?? 'GET', 'GET');
    if (url.pathname === '/api/v1/trading/info/real/portfolio') {
      return jsonBody({
        clientPortfolio: {
          orders: [
            {
              orderID: 555,
              openDateTime: '2026-12-15T09:00:00.000Z',
              instrumentID: 1001,
              isBuy: true,
              rate: 180.5,
              units: 2,
              executionType: 0,
            },
          ],
        },
      });
    }
    if (url.pathname === '/api/v1/market-data/instruments') {
      return jsonBody({
        instrumentDisplayDatas: [
          { instrumentID: 1001, instrumentDisplayName: 'Apple Inc.', symbolFull: 'AAPL' },
        ],
      });
    }
    throw new Error(`Unexpected eToro order URL: ${url.toString()}`);
  });
  const connector = new EtoroConnector();
  const context = { userId: 'user-1', credentials, http, clock };

  const orders = await connector.getOrders(context, '98765', { status: 'all' });
  assert.equal(orders.length, 1);
  const order = orders[0];
  assert.ok(order);
  assert.equal(order.id, 'etoro-order-555');
  assert.equal(order.symbol, 'AAPL');
  assert.equal(order.name, 'Apple Inc.');
  assert.equal(order.side, 'buy');
  assert.equal(order.type, 'other');
  assert.equal(order.status, 'open');
  assert.equal(order.quantity, '2');
  assert.equal(order.triggerPrice, '180.5');
  assert.equal(order.filledQuantity, null);
  assert.equal(order.currency, 'USD');
  assert.equal(order.legs[0]?.status, 'open');
  assert.ok(order.fieldNotes?.type);
  assert.ok(order.fieldNotes?.filledQuantity);

  const requestCountBefore = http.requests.length;
  const closed = await connector.getOrders(context, '98765', { status: 'closed' });
  assert.deepEqual(closed, []);
  assert.equal(http.requests.length, requestCountBefore);
});
