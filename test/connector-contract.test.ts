import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EtoroConnector,
  Trading212Connector,
  isOpenBrokerError,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

function assertNoSecretLeak(error: unknown, secrets: string[]): void {
  assert.ok(isOpenBrokerError(error));
  const serialized = JSON.stringify({ message: error.message, details: error.details });
  for (const secret of secrets) {
    assert.ok(!serialized.includes(secret), 'error output must not contain a credential');
  }
}

test('Trading 212 connector fulfills the contract against mocked HTTP', async () => {
  const credentials = {
    apiKey: 'test-t212-key',
    apiSecret: 'test-t212-secret',
    accountType: 'isa',
  };
  const base = 'https://live.trading212.com/api/v0';
  const summary = {
    id: 123456,
    currency: 'GBP',
    totalValue: 3798.8,
    cash: { availableToTrade: 2450, inPies: 0, reservedForOrders: 0 },
    investments: {
      currentValue: 1348.8,
      totalCost: 1215,
      unrealizedProfitLoss: 133.8,
      realizedProfitLoss: 0,
    },
  };
  const http = new MockHttpClient((_request, url) => {
    const path = url.pathname;
    if (path === '/api/v0/equity/account/summary') return jsonBody(summary);
    if (path === '/api/v0/equity/positions') {
      return jsonBody([
        {
          averagePricePaid: 101.25,
          currentPrice: 112.4,
          createdAt: '2026-02-11T11:00:00.000Z',
          quantity: 12,
          instrument: {
            ticker: 'VWRL_LSE_ETF',
            name: 'Vanguard FTSE All-World UCITS ETF',
            currency: 'GBP',
            isin: 'IE00B3RBWM25',
          },
          walletImpact: {
            currency: 'GBP',
            currentValue: 1348.8,
            totalCost: 1215,
            unrealizedProfitLoss: 133.8,
          },
        },
      ]);
    }
    if (path === '/api/v0/equity/history/orders') {
      return jsonBody({
        items: [
          {
            order: {
              id: 1001,
              ticker: 'VWRL_LSE_ETF',
              side: 'BUY',
              currency: 'GBP',
              instrument: {
                ticker: 'VWRL_LSE_ETF',
                name: 'Vanguard FTSE All-World UCITS ETF',
                currency: 'GBP',
              },
            },
            fill: {
              id: 9001,
              quantity: 12,
              price: 101.25,
              filledAt: '2026-02-11T11:00:00.000Z',
              walletImpact: { currency: 'GBP', netValue: 1215, taxes: [] },
            },
          },
        ],
        nextPagePath: null,
      });
    }
    if (path === '/api/v0/equity/history/transactions') {
      return jsonBody({
        items: [
          {
            amount: 3000,
            currency: 'GBP',
            dateTime: '2026-01-06T09:00:00.000Z',
            reference: 'dep-1',
            type: 'DEPOSIT',
          },
          {
            amount: 2.5,
            currency: 'GBP',
            dateTime: '2026-11-30T08:00:00.000Z',
            reference: 'fee-1',
            type: 'FEE',
          },
        ],
        nextPagePath: null,
      });
    }
    if (path === '/api/v0/equity/history/dividends') {
      return jsonBody({
        items: [
          {
            amount: 3,
            currency: 'GBP',
            grossAmountPerShare: 0.25,
            instrument: {
              ticker: 'VWRL_LSE_ETF',
              name: 'Vanguard FTSE All-World UCITS ETF',
              currency: 'GBP',
            },
            paidOn: '2026-11-14T09:00:00.000Z',
            quantity: 12,
            reference: 'div-1',
            ticker: 'VWRL_LSE_ETF',
            tickerCurrency: 'GBP',
            type: 'ORDINARY',
          },
        ],
        nextPagePath: null,
      });
    }
    throw new Error(`Unexpected Trading 212 test URL: ${url.toString()}`);
  });

  const connector = new Trading212Connector();
  assert.equal(connector.metadata.id, 'TRADING212');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });

  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  if (connected.status === 'connected') {
    assert.equal(connected.credentials.accountType, 'isa');
  }

  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0]?.id, '123456');
  assert.equal(accounts[0]?.name, 'Trading 212 Stocks & Shares ISA');
  assert.equal(accounts[0]?.type, 'isa');
  assert.equal(accounts[0]?.currency, 'GBP');
  assert.equal(accounts[0]?.isDemo, false);

  const balances = await connector.getBalances(context, '123456');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.cash, '2450');
  assert.equal(balances[0]?.buyingPower, '2450');
  assert.equal(balances[0]?.marketValue, '1348.8');
  assert.equal(balances[0]?.totalValue, '3798.8');
  assert.equal(balances[0]?.currency, 'GBP');
  assert.ok(balances[0]?.fieldNotes?.cash);
  assert.equal(balances[0]?.updatedAt, clock().toISOString());

  const positions = await connector.getPositions(context, '123456');
  assert.equal(positions.length, 1);
  const position = positions[0];
  assert.ok(position);
  assert.equal(position.symbol, 'VWRL_LSE_ETF');
  assert.equal(position.name, 'Vanguard FTSE All-World UCITS ETF');
  assert.equal(position.assetClass, 'other');
  assert.equal(position.currency, 'GBP');
  assert.equal(position.quantity, '12');
  assert.equal(position.side, 'long');
  assert.equal(position.price, '112.4');
  assert.equal(position.averagePrice, '101.25');
  assert.equal(position.costBasis, '1215');
  assert.equal(position.marketValue, '1348.8');
  assert.equal(position.unrealizedPnl, '133.8');
  assert.ok(position.fieldNotes?.assetClass);
  assert.ok(position.fieldNotes?.costBasis);

  const transactions = await connector.getTransactions(context, '123456', {
    limit: 10,
    maxPages: 2,
  });
  assert.deepEqual(
    transactions.map((transaction) => transaction.type),
    ['fee', 'dividend', 'buy', 'deposit'],
  );
  const fee = transactions.find((transaction) => transaction.type === 'fee');
  const dividend = transactions.find((transaction) => transaction.type === 'dividend');
  const buy = transactions.find((transaction) => transaction.type === 'buy');
  const deposit = transactions.find((transaction) => transaction.type === 'deposit');
  assert.equal(fee?.amount, '-2.5');
  assert.equal(fee?.fee, null);
  assert.ok(fee?.fieldNotes?.fee);
  assert.equal(dividend?.amount, '3');
  assert.equal(dividend?.symbol, 'VWRL_LSE_ETF');
  assert.equal(dividend?.price, '0.25');
  assert.equal(dividend?.costBasis, null);
  assert.ok(dividend?.fieldNotes?.costBasis);
  assert.equal(buy?.amount, '-1215');
  assert.equal(buy?.quantity, '12');
  assert.equal(buy?.price, '101.25');
  assert.equal(buy?.costBasis, null);
  assert.ok(buy?.fieldNotes?.costBasis);
  assert.equal(deposit?.amount, '3000');
  assert.equal(deposit?.costBasis, null);
  assert.ok(deposit?.fieldNotes?.costBasis);

  const expectedAuth = `Basic ${Buffer.from(`${credentials.apiKey}:${credentials.apiSecret}`).toString('base64')}`;
  for (const request of http.requests) {
    assert.equal(request.headers?.authorization, expectedAuth);
  }
  const paths = new Set(http.requests.map((request) => new URL(request.url).pathname));
  for (const path of [
    '/api/v0/equity/account/summary',
    '/api/v0/equity/positions',
    '/api/v0/equity/history/orders',
    '/api/v0/equity/history/transactions',
    '/api/v0/equity/history/dividends',
  ]) {
    assert.ok(paths.has(path), `expected a GET ${path} request`);
  }
  const historyCalls = http.requests.filter(
    (request) => new URL(request.url).pathname.startsWith('/api/v0/equity/history/'),
  );
  assert.equal(historyCalls.length, 3);
  for (const call of historyCalls) {
    assert.equal(call.method, undefined);
    assert.equal(call.query?.limit, 50);
  }
});

test('Trading 212 connector maps HTTP errors and never echoes credentials', async () => {
  const credentials = { apiKey: 'test-t212-key', apiSecret: 'test-t212-secret', accountType: 'invest' };
  const connector = new Trading212Connector();

  const unauthorized = new MockHttpClient(() =>
    jsonBody({ message: `Bad credentials ${credentials.apiKey} / ${credentials.apiSecret}` }, 401),
  );
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials },
        http: unauthorized,
        clock,
      }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.apiKey, credentials.apiSecret]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      assert.equal(error.details?.httpStatus, 401);
      assert.ok(String(error.details?.brokerMessage).includes('[redacted]'));
      return true;
    },
  );

  const forbidden = new MockHttpClient(() => jsonBody({ message: 'Scope portfolio missing' }, 403));
  const context = { userId: 'user-1', credentials, http: forbidden, clock };
  await assert.rejects(
    () => connector.listAccounts(context),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'PERMISSION_DENIED',
  );

  const limited = new MockHttpClient(() =>
    jsonBody({ message: 'Limited' }, 429, { 'retry-after': '7' }),
  );
  await assert.rejects(
    () => connector.listAccounts({ ...context, http: limited }),
    (error: unknown) => {
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'RATE_LIMITED');
      assert.equal(error.retryable, true);
      assert.equal(error.details?.retryAfterSeconds, 7);
      return true;
    },
  );
});

test('eToro connector fulfills the contract against mocked HTTP', async () => {
  const credentials = { apiKey: 'test-etoro-api-key', userKey: 'test-etoro-user-key' };
  const http = new MockHttpClient((_request, url) => {
    const path = url.pathname;
    if (path === '/api/v1/trading/info/real/pnl') {
      return jsonBody({
        clientPortfolio: {
          credit: 1000,
          unrealizedPnL: 20,
          positions: [
            {
              positionID: 501,
              instrumentID: 1001,
              isBuy: true,
              units: 2,
              openRate: 100,
              openConversionRate: 1,
              openDateTime: '2026-10-01T10:00:00.000Z',
              unrealizedPnL: {
                pnL: 20,
                closeRate: 110,
                closeConversionRate: 1,
                timestamp: '2026-12-15T10:00:00.000Z',
              },
            },
          ],
        },
      });
    }
    if (path === '/api/v1/balances') {
      return jsonBody({
        gcid: 42,
        balances: [
          { accountId: '98765', accountType: 'Trading', currency: 'USD', balance: 1100 },
        ],
      });
    }
    if (path === '/api/v1/market-data/instruments') {
      return jsonBody({
        instrumentDisplayDatas: [
          {
            instrumentID: 1001,
            instrumentDisplayName: 'Apple Inc.',
            symbolFull: 'AAPL',
          },
        ],
      });
    }
    if (path === '/api/v1/trading/info/trade/history') {
      return jsonBody([
        {
          positionId: 777,
          instrumentId: 1001,
          openRate: 100,
          closeRate: 120,
          openTimestamp: '2026-10-01T10:00:00.000Z',
          closeTimestamp: '2026-11-20T15:00:00.000Z',
          units: 2,
          netProfit: 40,
          fees: 1,
          orderId: 888,
        },
      ]);
    }
    throw new Error(`Unexpected eToro test URL: ${url.toString()}`);
  });

  const connector = new EtoroConnector();
  assert.equal(connector.metadata.id, 'ETORO');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });

  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');

  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0]?.id, '98765');
  assert.equal(accounts[0]?.name, 'eToro Trading account');
  assert.equal(accounts[0]?.type, 'individual');
  assert.equal(accounts[0]?.currency, 'USD');
  assert.equal(accounts[0]?.isDemo, false);

  const balances = await connector.getBalances(context, '98765');
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.currency, 'USD');
  assert.equal(balances[0]?.cash, '1000');
  assert.equal(balances[0]?.buyingPower, '1000');
  assert.equal(balances[0]?.marketValue, null);
  assert.equal(balances[0]?.totalValue, null);
  assert.ok(balances[0]?.fieldNotes?.marketValue);
  assert.ok(balances[0]?.fieldNotes?.totalValue);

  const positions = await connector.getPositions(context, '98765');
  assert.equal(positions.length, 1);
  const position = positions[0];
  assert.ok(position);
  assert.equal(position.id, '501');
  assert.equal(position.symbol, 'AAPL');
  assert.equal(position.name, 'Apple Inc.');
  assert.equal(position.assetClass, 'other');
  assert.equal(position.currency, 'USD');
  assert.equal(position.quantity, '2');
  assert.equal(position.side, 'long');
  assert.equal(position.price, '110');
  assert.equal(position.averagePrice, '100');
  assert.equal(position.costBasis, '200');
  assert.equal(position.marketValue, '220');
  assert.equal(position.unrealizedPnl, '20');
  assert.equal(position.asOf, '2026-12-15T10:00:00.000Z');
  assert.ok(position.fieldNotes?.assetClass);
  assert.ok(position.fieldNotes?.costBasis);

  const transactions = await connector.getTransactions(context, '98765', {
    from: '2026-01-01',
    limit: 10,
    maxPages: 2,
  });
  assert.equal(transactions.length, 1);
  const transaction = transactions[0];
  assert.ok(transaction);
  assert.equal(transaction.type, 'other');
  assert.equal(transaction.status, 'settled');
  assert.equal(transaction.symbol, 'AAPL');
  assert.equal(transaction.name, 'Apple Inc.');
  assert.equal(transaction.currency, 'USD');
  assert.equal(transaction.quantity, '2');
  assert.equal(transaction.price, '120');
  assert.equal(transaction.costBasis, '200');
  assert.equal(transaction.amount, '40');
  assert.equal(transaction.fee, '1');
  assert.equal(transaction.tradeDate, '2026-11-20T15:00:00.000Z');
  assert.equal(transaction.settlementDate, null);
  assert.ok(transaction.fieldNotes?.amount?.includes('netProfit'));
  assert.ok(transaction.fieldNotes?.price?.includes('not converted'));
  assert.ok(transaction.fieldNotes?.costBasis);

  const requestIds = new Set<string>();
  for (const request of http.requests) {
    assert.equal(request.headers?.['x-api-key'], credentials.apiKey);
    assert.equal(request.headers?.['x-user-key'], credentials.userKey);
    const requestId = request.headers?.['x-request-id'];
    assert.match(requestId ?? '', /^[0-9a-f-]{36}$/i);
    requestIds.add(requestId ?? '');
  }
  assert.equal(requestIds.size, http.requests.length);

  const balancesRequest = http.requests.find(
    (request) => new URL(request.url).pathname === '/api/v1/balances',
  );
  assert.equal(balancesRequest?.query?.accountTypes, 'Trading');
  const instrumentRequest = http.requests.find(
    (request) => new URL(request.url).pathname === '/api/v1/market-data/instruments',
  );
  assert.deepEqual(instrumentRequest?.query?.instrumentIds, ['1001']);
  const historyRequest = http.requests.find(
    (request) => new URL(request.url).pathname === '/api/v1/trading/info/trade/history',
  );
  assert.equal(historyRequest?.query?.minDate, '2026-01-01');
  assert.equal(historyRequest?.query?.page, 1);
  assert.equal(historyRequest?.query?.pageSize, 50);
});

test('eToro connector maps auth and permission errors and never echoes credentials', async () => {
  const credentials = { apiKey: 'test-etoro-api-key', userKey: 'test-etoro-user-key' };
  const connector = new EtoroConnector();

  const unauthorized = new MockHttpClient(() =>
    jsonBody({ errorMessage: `Invalid ${credentials.apiKey} ${credentials.userKey}` }, 401),
  );
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials },
        http: unauthorized,
        clock,
      }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.apiKey, credentials.userKey]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      assert.equal(error.details?.httpStatus, 401);
      assert.ok(String(error.details?.brokerMessage).includes('[redacted]'));
      return true;
    },
  );

  const forbidden = new MockHttpClient(() => jsonBody({ message: 'Forbidden' }, 403));
  const context = { userId: 'user-1', credentials, http: forbidden, clock };
  await assert.rejects(
    () => connector.listAccounts(context),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'PERMISSION_DENIED',
  );
});
