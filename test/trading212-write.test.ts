import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MemoryStorage,
  Trading212Connector,
  createOpenBroker,
  generateEncryptionKey,
  isOpenBrokerError,
  type ConnectorContext,
  type Credentials,
  type HttpClient,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-24T12:00:00.000Z');

const apiKey = 'KEY-t212-live-8f3a';
const apiSecret = 'SECRET-t212-live-91bc';
const credentials: Credentials = {
  apiKey,
  apiSecret,
  accountType: 'isa',
  environment: 'live',
};

const secrets = [apiKey, apiSecret];
const basicAuth = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`, 'utf8').toString('base64')}`;

function assertNoSecretLeak(error: unknown, values: string[]): void {
  assert.ok(isOpenBrokerError(error));
  const serialized = JSON.stringify({
    message: error.message,
    details: error.details,
    string: String(error),
  });
  for (const secret of values) {
    assert.ok(!serialized.includes(secret), 'error output must not contain a credential');
  }
}

function contextWith(http: HttpClient, overrides: Record<string, string> = {}): ConnectorContext {
  return {
    userId: 'user-1',
    credentials: { ...credentials, ...overrides },
    http,
    clock,
  };
}

function orderResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 900001,
    ticker: 'AAPL_US_EQ',
    currency: 'USD',
    instrument: { ticker: 'AAPL_US_EQ', name: 'Apple Inc.', currency: 'USD' },
    type: 'MARKET',
    side: 'BUY',
    status: 'NEW',
    quantity: 1,
    filledQuantity: 0,
    limitPrice: null,
    stopPrice: null,
    timeInForce: 'DAY',
    createdAt: '2026-12-24T11:59:00.000Z',
    ...overrides,
  };
}

test('Trading 212 connector declares write support', () => {
  const connector = new Trading212Connector();
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: true });
});

test('Trading 212 placeOrder sends a positive quantity for a buy and maps the order', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient((_request, url) => {
    assert.equal(url.pathname, '/api/v0/equity/orders/market');
    return jsonBody(orderResponse({ quantity: 1.5 }));
  });

  const order = await connector.placeOrder(contextWith(http), '123456', {
    ticker: 'AAPL_US_EQ',
    side: 'buy',
    quantity: '1.5',
    type: 'market',
  });

  assert.equal(http.requests.length, 1);
  const request = http.requests[0];
  assert.ok(request);
  assert.equal(request.method, 'POST');
  assert.equal(request.url, 'https://live.trading212.com/api/v0/equity/orders/market');
  assert.equal(request.headers?.authorization, basicAuth);
  assert.equal(request.headers?.['content-type'], 'application/json');
  assert.deepEqual(request.body, { ticker: 'AAPL_US_EQ', quantity: 1.5 });

  assert.equal(order.id, '900001');
  assert.equal(order.brokerId, 'TRADING212');
  assert.equal(order.accountId, '123456');
  assert.equal(order.symbol, 'AAPL_US_EQ');
  assert.equal(order.side, 'buy');
  assert.equal(order.type, 'market');
  assert.equal(order.status, 'open');
  assert.equal(order.quantity, '1.5');
  assert.equal(order.currency, 'USD');
  assert.equal(order.limitPrice, null);
});

test('Trading 212 placeOrder sends a negative quantity for a sell and uses the demo base URL', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient((_request, url) => {
    assert.equal(url.origin, 'https://demo.trading212.com');
    assert.equal(url.pathname, '/api/v0/equity/orders/market');
    return jsonBody(orderResponse({ id: 900002, side: 'SELL', quantity: 2 }));
  });

  const order = await connector.placeOrder(
    contextWith(http, { environment: 'demo' }),
    '123456',
    {
      ticker: 'AAPL_US_EQ',
      side: 'sell',
      quantity: '2',
      type: 'market',
    },
  );

  const request = http.requests[0];
  assert.ok(request);
  assert.equal(request.url, 'https://demo.trading212.com/api/v0/equity/orders/market');
  assert.deepEqual(request.body, { ticker: 'AAPL_US_EQ', quantity: -2 });
  assert.equal(order.side, 'sell');
  assert.equal(order.quantity, '2');
});

test('Trading 212 placeOrder passes extendedHours only when true', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient(() => jsonBody(orderResponse()));

  await connector.placeOrder(contextWith(http), '123456', {
    ticker: 'AAPL_US_EQ',
    side: 'buy',
    quantity: '1',
    type: 'market',
    extendedHours: true,
  });
  await connector.placeOrder(contextWith(http), '123456', {
    ticker: 'AAPL_US_EQ',
    side: 'buy',
    quantity: '1',
    type: 'market',
    extendedHours: false,
  });

  assert.deepEqual(http.requests[0]?.body, {
    ticker: 'AAPL_US_EQ',
    quantity: 1,
    extendedHours: true,
  });
  assert.deepEqual(http.requests[1]?.body, { ticker: 'AAPL_US_EQ', quantity: 1 });
});

test('Trading 212 placeOrder sends the limit order body and defaults timeValidity to DAY', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient((_request, url) => {
    assert.equal(url.pathname, '/api/v0/equity/orders/limit');
    return jsonBody(
      orderResponse({
        id: 900003,
        ticker: 'MSFT_US_EQ',
        instrument: { ticker: 'MSFT_US_EQ', name: 'Microsoft', currency: 'USD' },
        type: 'LIMIT',
        side: 'BUY',
        status: 'NEW',
        quantity: 3,
        limitPrice: 410.5,
        timeInForce: 'GOOD_TILL_CANCEL',
      }),
    );
  });

  const order = await connector.placeOrder(contextWith(http), '123456', {
    ticker: 'MSFT_US_EQ',
    side: 'buy',
    quantity: '3',
    type: 'limit',
    limitPrice: '410.5',
    timeInForce: 'gtc',
  });

  const first = http.requests[0];
  assert.ok(first);
  assert.equal(first.method, 'POST');
  assert.equal(first.url, 'https://live.trading212.com/api/v0/equity/orders/limit');
  assert.equal(first.headers?.authorization, basicAuth);
  assert.deepEqual(first.body, {
    ticker: 'MSFT_US_EQ',
    quantity: 3,
    limitPrice: 410.5,
    timeValidity: 'GOOD_TILL_CANCEL',
  });
  assert.equal(order.type, 'limit');
  assert.equal(order.limitPrice, '410.5');
  assert.equal(order.timeInForce, 'gtc');
  assert.equal(order.quantity, '3');
  assert.equal(order.status, 'open');

  await connector.placeOrder(contextWith(http), '123456', {
    ticker: 'MSFT_US_EQ',
    side: 'sell',
    quantity: '1',
    type: 'limit',
    limitPrice: '420',
  });
  assert.deepEqual(http.requests[1]?.body, {
    ticker: 'MSFT_US_EQ',
    quantity: -1,
    limitPrice: 420,
    timeValidity: 'DAY',
  });
});

test('Trading 212 placeOrder validates input before any HTTP request', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient(() => {
    throw new Error('placeOrder must not call HTTP for invalid input');
  });
  const context = contextWith(http);

  const invalid: Array<Record<string, unknown>> = [
    { ticker: '', side: 'buy', quantity: '1', type: 'market' },
    { ticker: 'AAPL_US_EQ', side: 'hold', quantity: '1', type: 'market' },
    { ticker: 'AAPL_US_EQ', side: 'buy', quantity: '0', type: 'market' },
    { ticker: 'AAPL_US_EQ', side: 'buy', quantity: '-1', type: 'market' },
    { ticker: 'AAPL_US_EQ', side: 'buy', quantity: '1.2.3', type: 'market' },
    { ticker: 'AAPL_US_EQ', side: 'buy', quantity: '1', type: 'limit' },
    { ticker: 'AAPL_US_EQ', side: 'buy', quantity: '1', type: 'limit', limitPrice: '0' },
    { ticker: 'AAPL_US_EQ', side: 'buy', quantity: '1', type: 'stop' },
    {
      ticker: 'AAPL_US_EQ',
      side: 'buy',
      quantity: '1',
      type: 'limit',
      limitPrice: '100',
      timeInForce: 'ioc',
    },
  ];

  for (const request of invalid) {
    await assert.rejects(
      () =>
        connector.placeOrder(
          context,
          '123456',
          request as unknown as Parameters<Trading212Connector['placeOrder']>[2],
        ),
      (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
    );
  }
  assert.equal(http.requests.length, 0);
});

test('Trading 212 getOrders lists pending orders from GET /equity/orders', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.pathname, '/api/v0/equity/orders');
    assert.equal(request.method, undefined);
    return jsonBody([
      orderResponse({
        id: 7001,
        ticker: 'MSFT_US_EQ',
        instrument: { ticker: 'MSFT_US_EQ', name: 'Microsoft', currency: 'USD' },
        type: 'LIMIT',
        side: 'BUY',
        status: 'NEW',
        quantity: 2,
        limitPrice: 350.5,
        timeInForce: 'DAY',
        createdAt: '2026-12-24T09:00:00.000Z',
      }),
    ]);
  });

  const orders = await connector.getOrders(contextWith(http), '123456', { status: 'open' });

  assert.equal(http.requests.length, 1);
  assert.equal(http.requests[0]?.headers?.authorization, basicAuth);
  assert.equal(orders.length, 1);
  const order = orders[0];
  assert.ok(order);
  assert.equal(order.id, '7001');
  assert.equal(order.symbol, 'MSFT_US_EQ');
  assert.equal(order.side, 'buy');
  assert.equal(order.type, 'limit');
  assert.equal(order.status, 'open');
  assert.equal(order.quantity, '2');
  assert.equal(order.limitPrice, '350.5');
  assert.equal(order.timeInForce, 'day');
});

test('Trading 212 getOrder reads one pending order by id and maps 404 to NOT_FOUND', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient((_request, url) => {
    if (url.pathname === '/api/v0/equity/orders/7001') {
      return jsonBody(
        orderResponse({
          id: 7001,
          type: 'LIMIT',
          side: 'SELL',
          status: 'NEW',
          quantity: 4,
          limitPrice: 350.5,
          timeInForce: 'DAY',
        }),
      );
    }
    return jsonBody({ message: 'Order not found' }, 404);
  });

  const order = await connector.getOrder(contextWith(http), '123456', '7001');
  const request = http.requests[0];
  assert.ok(request);
  assert.equal(request.method, undefined);
  assert.equal(request.url, 'https://live.trading212.com/api/v0/equity/orders/7001');
  assert.equal(request.headers?.authorization, basicAuth);
  assert.equal(order.id, '7001');
  assert.equal(order.side, 'sell');
  assert.equal(order.type, 'limit');
  assert.equal(order.status, 'open');
  assert.equal(order.quantity, '4');
  assert.equal(order.limitPrice, '350.5');

  await assert.rejects(
    () => connector.getOrder(contextWith(http), '123456', '7002'),
    (error: unknown) => {
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'NOT_FOUND');
      assert.equal(error.details?.httpStatus, 404);
      return true;
    },
  );
});

test('Trading 212 getOrder and cancelOrder reject a non-numeric order id', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient(() => {
    throw new Error('order id validation must not call HTTP');
  });
  const context = contextWith(http);

  for (const id of ['', 'abc', '12/34', '-1', '1e3']) {
    await assert.rejects(
      () => connector.getOrder(context, '123456', id),
      (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
    );
    await assert.rejects(
      () => connector.cancelOrder(context, '123456', id),
      (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
    );
  }
  assert.equal(http.requests.length, 0);
});

test('Trading 212 cancelOrder calls DELETE /equity/orders/{id}', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient((_request, url) => {
    assert.equal(url.pathname, '/api/v0/equity/orders/7001');
    return jsonBody(null, 200);
  });

  await connector.cancelOrder(contextWith(http), '123456', '7001');

  assert.equal(http.requests.length, 1);
  const request = http.requests[0];
  assert.ok(request);
  assert.equal(request.method, 'DELETE');
  assert.equal(request.url, 'https://live.trading212.com/api/v0/equity/orders/7001');
  assert.equal(request.headers?.authorization, basicAuth);
  assert.equal(request.body, undefined);
});

test('Trading 212 write calls map a 403 to PERMISSION_DENIED when the orders-execute scope is missing', async () => {
  const connector = new Trading212Connector();
  const forbiddenPlace = new MockHttpClient(() =>
    jsonBody({ message: 'Scope orders:execute missing for API key' }, 403),
  );
  await assert.rejects(
    () =>
      connector.placeOrder(contextWith(forbiddenPlace), '123456', {
        ticker: 'AAPL_US_EQ',
        side: 'buy',
        quantity: '1',
        type: 'market',
      }),
    (error: unknown) => {
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'PERMISSION_DENIED');
      assert.equal(error.brokerId, 'TRADING212');
      assert.equal(error.retryable, false);
      assert.equal(error.details?.httpStatus, 403);
      return true;
    },
  );

  const forbiddenCancel = new MockHttpClient(() =>
    jsonBody({ message: 'Scope orders:execute missing for API key' }, 403),
  );
  await assert.rejects(
    () => connector.cancelOrder(contextWith(forbiddenCancel), '123456', '7001'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'PERMISSION_DENIED',
  );

  const forbiddenRead = new MockHttpClient(() =>
    jsonBody({ message: 'Scope orders:read missing for API key' }, 403),
  );
  await assert.rejects(
    () => connector.getOrder(contextWith(forbiddenRead), '123456', '7001'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'PERMISSION_DENIED',
  );
});

test('Trading 212 write errors never contain credentials', async () => {
  const connector = new Trading212Connector();
  const request = {
    ticker: 'AAPL_US_EQ',
    side: 'buy' as const,
    quantity: '1',
    type: 'market' as const,
  };

  const unauthorized = new MockHttpClient(() =>
    jsonBody(
      { message: `Bad API key ${apiKey} and secret ${apiSecret}`, authorization: basicAuth },
      401,
    ),
  );
  await assert.rejects(
    () => connector.placeOrder(contextWith(unauthorized), '123456', request),
    (error: unknown) => {
      assertNoSecretLeak(error, [...secrets, basicAuth]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      assert.equal(error.details?.httpStatus, 401);
      assert.ok(String(error.details?.brokerMessage).includes('[redacted]'));
      return true;
    },
  );

  const limited = new MockHttpClient(() =>
    jsonBody({ message: `Rate limited for ${apiKey}` }, 429, { 'retry-after': '12' }),
  );
  await assert.rejects(
    () => connector.placeOrder(contextWith(limited), '123456', request),
    (error: unknown) => {
      assertNoSecretLeak(error, secrets);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'RATE_LIMITED');
      assert.equal(error.retryable, true);
      assert.equal(error.details?.retryAfterSeconds, 12);
      return true;
    },
  );

  const unavailable = new MockHttpClient(() =>
    jsonBody({ message: `Down for ${apiSecret}` }, 503),
  );
  await assert.rejects(
    () => connector.cancelOrder(contextWith(unavailable), '123456', '7001'),
    (error: unknown) => {
      assertNoSecretLeak(error, secrets);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'BROKER_UNAVAILABLE');
      assert.equal(error.retryable, true);
      return true;
    },
  );
});

test('Trading 212 placed order response fills missing fields from the request and the clock', async () => {
  const connector = new Trading212Connector();
  const http = new MockHttpClient(() =>
    jsonBody({ id: 900009, ticker: 'AAPL_US_EQ', side: 'BUY', quantity: 1, status: 'NEW' }),
  );

  const order = await connector.placeOrder(contextWith(http), '123456', {
    ticker: 'AAPL_US_EQ',
    side: 'buy',
    quantity: '1',
    type: 'market',
  });

  assert.equal(order.id, '900009');
  assert.equal(order.type, 'market');
  assert.equal(order.status, 'open');
  assert.equal(order.currency, null);
  assert.equal(order.createdAt, clock().toISOString());
  assert.ok(order.fieldNotes?.currency);
  assert.ok(order.fieldNotes?.createdAt);
});

test('OpenBroker exposes placeOrder, getOrder by id and cancelOrder through a stored connection', async () => {
  const summary = {
    id: 123456,
    currency: 'GBP',
    totalValue: 1000,
    cash: { availableToTrade: 1000, inPies: 0, reservedForOrders: 0 },
    investments: { currentValue: 0, totalCost: 0, unrealizedProfitLoss: 0, realizedProfitLoss: 0 },
  };
  const http = new MockHttpClient((request, url) => {
    const path = url.pathname;
    if (path === '/api/v0/equity/account/summary') return jsonBody(summary);
    if (path === '/api/v0/equity/orders/market' && request.method === 'POST') {
      return jsonBody(orderResponse());
    }
    if (path === '/api/v0/equity/orders/7001' && request.method === undefined) {
      return jsonBody(orderResponse({ id: 7001, type: 'LIMIT', limitPrice: 350.5 }));
    }
    if (path === '/api/v0/equity/orders/7001' && request.method === 'DELETE') {
      return jsonBody(null, 200);
    }
    return jsonBody({ message: 'Unexpected request' }, 500);
  });
  const openbroker = createOpenBroker({
    storage: new MemoryStorage(),
    encryptionKey: generateEncryptionKey(),
    httpClient: http,
    clock,
  });

  await openbroker.connect('TRADING212', 'user-1', credentials);

  const placed = await openbroker.placeOrder('user-1', 'TRADING212', '123456', {
    ticker: 'AAPL_US_EQ',
    side: 'buy',
    quantity: '1.5',
    type: 'market',
  });
  assert.equal(placed.id, '900001');
  assert.equal(placed.side, 'buy');

  const one = await openbroker.getOrder('user-1', 'TRADING212', '123456', '7001');
  assert.equal(one.id, '7001');
  assert.equal(one.type, 'limit');
  assert.equal(one.limitPrice, '350.5');

  await openbroker.cancelOrder('user-1', 'TRADING212', '123456', '7001');
  const deletes = http.requests.filter((request) => request.method === 'DELETE');
  assert.equal(deletes.length, 1);
  assert.equal(deletes[0]?.url, 'https://live.trading212.com/api/v0/equity/orders/7001');

  await openbroker.connect('DEMO', 'user-1');
  await assert.rejects(
    () =>
      openbroker.placeOrder('user-1', 'DEMO', 'demo-1', {
        ticker: 'AAPL_US_EQ',
        side: 'buy',
        quantity: '1',
        type: 'market',
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'NOT_SUPPORTED',
  );
});
