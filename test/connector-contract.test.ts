import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AlpacaConnector,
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

test('Alpaca connector fulfills the contract against mocked HTTP', async () => {
  const credentials = {
    apiKey: 'test-alpaca-key',
    apiSecret: 'test-alpaca-secret',
    environment: 'paper',
  };
  const account = {
    id: '1d9eed04-be39-4e01-9b84-a48ac5bbafcf',
    account_number: 'PA123456',
    status: 'ACTIVE',
    currency: 'USD',
    cash: '122086.5',
    buying_power: '245432.61',
    equity: '123346.11',
    portfolio_value: '123346.11',
    long_market_value: '1259.61',
    short_market_value: '-100.25',
    position_market_value: '1159.36',
  };
  const positions = [
    {
      asset_id: 'asset-aapl',
      symbol: 'AAPL',
      exchange: 'NASDAQ',
      asset_class: 'us_equity',
      avg_entry_price: '100.0',
      qty: '5',
      side: 'long',
      market_value: '600.0',
      cost_basis: '500.0',
      unrealized_pl: '100.0',
      current_price: '120.0',
    },
    {
      asset_id: 'asset-tsla',
      symbol: 'TSLA',
      exchange: 'NASDAQ',
      asset_class: 'us_equity',
      avg_entry_price: '250.0',
      qty: '2',
      side: 'short',
      market_value: '-480.0',
      cost_basis: '500.0',
      unrealized_pl: '20.0',
      current_price: '240.0',
    },
    {
      asset_id: 'asset-btc',
      symbol: 'BTCUSD',
      exchange: 'CRYPTO',
      asset_class: 'crypto',
      avg_entry_price: '30000.5',
      qty: '0.01',
      side: 'long',
      market_value: '310',
      cost_basis: '300.005',
      unrealized_pl: '9.995',
      current_price: '31000',
    },
  ];
  const recentActivities = [
    {
      activity_type: 'FILL',
      id: '20261211160000000::fill-sell',
      transaction_time: '2026-12-11T16:00:00.000Z',
      type: 'partial_fill',
      side: 'sell_short',
      symbol: 'TSLA',
      qty: '2',
      price: '240',
      order_id: 'order-2',
      order_status: 'partially_filled',
    },
    {
      activity_type: 'FILL',
      id: '20261210150000000::fill-buy',
      transaction_time: '2026-12-10T15:00:00.000Z',
      type: 'fill',
      side: 'buy',
      symbol: 'AAPL',
      qty: '5',
      price: '110.50',
      order_id: 'order-1',
      order_status: 'filled',
    },
    {
      activity_type: 'FEE',
      activity_sub_type: 'REG',
      id: '20261212000000000::fee-1',
      date: '2026-12-12',
      net_amount: '-2.5',
      currency: 'USD',
      status: 'executed',
      description: 'Regulatory fee',
    },
    {
      activity_type: 'DIV',
      id: '20261201000000000::div-1',
      date: '2026-12-01',
      net_amount: '3.06',
      symbol: 'AAPL',
      qty: '6',
      per_share_amount: '0.51',
      currency: 'USD',
      status: 'executed',
    },
    {
      activity_type: 'CSW',
      id: '20261120000000000::wd-1',
      date: '2026-11-20',
      net_amount: '-500',
      currency: 'USD',
      status: 'executed',
    },
    {
      activity_type: 'CSD',
      id: '20261105000000000::dep-1',
      date: '2026-11-05',
      net_amount: '5000',
      currency: 'USD',
      status: 'executed',
    },
  ];
  const filler = Array.from({ length: 94 }, (_, index) => ({
    activity_type: 'INT',
    id: `20260801000000000::filler-${index}`,
    date: '2026-08-01',
    net_amount: '0.01',
    currency: 'USD',
    status: 'executed',
  }));
  const firstPage = [...recentActivities, ...filler];
  const olderActivity = {
    activity_type: 'INT',
    id: '20260715000000000::int-old',
    date: '2026-07-15',
    net_amount: '1.25',
    status: 'executed',
  };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method ?? 'GET', 'GET');
    const path = url.pathname;
    if (path === '/v2/account') return jsonBody(account);
    if (path === '/v2/positions') return jsonBody(positions);
    if (path === '/v2/account/activities') {
      const pageToken = url.searchParams.get('page_token');
      if (pageToken === null) return jsonBody(firstPage);
      assert.equal(pageToken, '20260801000000000::filler-93');
      return jsonBody([olderActivity]);
    }
    throw new Error(`Unexpected Alpaca test URL: ${url.toString()}`);
  });

  const connector = new AlpacaConnector();
  assert.equal(connector.metadata.id, 'ALPACA');
  assert.equal(connector.metadata.authType, 'credentials');
  assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });

  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  if (connected.status === 'connected') {
    assert.deepEqual(connected.credentials, {
      apiKey: credentials.apiKey,
      apiSecret: credentials.apiSecret,
      environment: 'paper',
    });
    assert.equal(connected.accountCount, 1);
  }

  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0]?.id, account.id);
  assert.equal(accounts[0]?.name, 'Alpaca paper account');
  assert.equal(accounts[0]?.type, 'individual');
  assert.equal(accounts[0]?.currency, 'USD');
  assert.equal(accounts[0]?.isDemo, true);
  assert.equal(accounts[0]?.status, 'active');

  const balances = await connector.getBalances(context, account.id);
  assert.equal(balances.length, 1);
  assert.equal(balances[0]?.accountId, account.id);
  assert.equal(balances[0]?.currency, 'USD');
  assert.equal(balances[0]?.cash, '122086.5');
  assert.equal(balances[0]?.buyingPower, '245432.61');
  assert.equal(balances[0]?.marketValue, '1159.36');
  assert.equal(balances[0]?.totalValue, '123346.11');
  assert.ok(balances[0]?.fieldNotes?.marketValue?.includes('long_market_value'));
  assert.ok(balances[0]?.fieldNotes?.totalValue?.includes('equity'));
  assert.equal(balances[0]?.updatedAt, clock().toISOString());

  const positionList = await connector.getPositions(context, account.id);
  assert.equal(positionList.length, 3);
  const apple = positionList.find((position) => position.symbol === 'AAPL');
  assert.ok(apple);
  assert.equal(apple.id, 'AAPL');
  assert.equal(apple.name, null);
  assert.equal(apple.assetClass, 'equity');
  assert.ok(apple.fieldNotes?.assetClass?.includes('us_equity'));
  assert.equal(apple.currency, 'USD');
  assert.ok(apple.fieldNotes?.currency);
  assert.equal(apple.quantity, '5');
  assert.equal(apple.side, 'long');
  assert.equal(apple.price, '120');
  assert.equal(apple.averagePrice, '100');
  assert.equal(apple.costBasis, '500');
  assert.equal(apple.marketValue, '600');
  assert.equal(apple.unrealizedPnl, '100');
  assert.equal(apple.asOf, clock().toISOString());
  assert.ok(apple.fieldNotes?.name);
  assert.ok(apple.fieldNotes?.costBasis?.includes('Reported'));
  assert.ok(apple.fieldNotes?.asOf);
  const tesla = positionList.find((position) => position.symbol === 'TSLA');
  assert.ok(tesla);
  assert.equal(tesla.side, 'short');
  assert.equal(tesla.quantity, '2');
  assert.equal(tesla.marketValue, '-480');
  assert.equal(tesla.unrealizedPnl, '20');
  const bitcoin = positionList.find((position) => position.symbol === 'BTCUSD');
  assert.ok(bitcoin);
  assert.equal(bitcoin.assetClass, 'crypto');
  assert.equal(bitcoin.quantity, '0.01');
  assert.equal(bitcoin.costBasis, '300.005');
  assert.equal(bitcoin.price, '31000');
  assert.equal(bitcoin.marketValue, '310');
  assert.equal(bitcoin.unrealizedPnl, '9.995');

  const transactions = await connector.getTransactions(context, account.id, {
    from: '2026-11-01',
    to: '2026-12-15',
    limit: 10,
    maxPages: 2,
  });
  assert.deepEqual(
    transactions.map((transaction) => transaction.type),
    ['fee', 'sell', 'buy', 'dividend', 'withdrawal', 'deposit'],
  );
  const fee = transactions.find((transaction) => transaction.type === 'fee');
  assert.ok(fee);
  assert.equal(fee.status, 'settled');
  assert.equal(fee.symbol, null);
  assert.equal(fee.currency, 'USD');
  assert.equal(fee.amount, '-2.5');
  assert.equal(fee.costBasis, null);
  assert.equal(fee.fee, null);
  assert.equal(fee.tradeDate, '2026-12-12T00:00:00.000Z');
  assert.equal(fee.description, 'Regulatory fee');
  assert.ok(fee.fieldNotes?.symbol);
  assert.ok(fee.fieldNotes?.costBasis);
  assert.ok(fee.fieldNotes?.amount?.includes('net_amount'));
  assert.ok(fee.fieldNotes?.tradeDate?.includes('midnight UTC'));
  const sell = transactions.find((transaction) => transaction.type === 'sell');
  assert.ok(sell);
  assert.equal(sell.id, 'alpaca-activity-20261211160000000::fill-sell');
  assert.equal(sell.symbol, 'TSLA');
  assert.equal(sell.quantity, '2');
  assert.equal(sell.price, '240');
  assert.equal(sell.amount, '480');
  assert.equal(sell.costBasis, null);
  assert.equal(sell.fee, null);
  assert.equal(sell.tradeDate, '2026-12-11T16:00:00.000Z');
  assert.equal(sell.description, 'Alpaca partial_fill: sell_short 2 TSLA');
  assert.ok(sell.fieldNotes?.description?.includes('sell_short'));
  assert.ok(sell.fieldNotes?.amount?.includes('Derived'));
  assert.ok(sell.fieldNotes?.costBasis);
  const buy = transactions.find((transaction) => transaction.type === 'buy');
  assert.ok(buy);
  assert.equal(buy.symbol, 'AAPL');
  assert.equal(buy.quantity, '5');
  assert.equal(buy.price, '110.5');
  assert.equal(buy.amount, '-552.5');
  assert.ok(buy.fieldNotes?.costBasis);
  assert.ok(buy.fieldNotes?.fee);
  const dividend = transactions.find((transaction) => transaction.type === 'dividend');
  assert.ok(dividend);
  assert.equal(dividend.symbol, 'AAPL');
  assert.equal(dividend.quantity, '6');
  assert.equal(dividend.price, '0.51');
  assert.equal(dividend.amount, '3.06');
  assert.equal(dividend.costBasis, null);
  assert.ok(dividend.fieldNotes?.costBasis);
  const withdrawal = transactions.find((transaction) => transaction.type === 'withdrawal');
  assert.ok(withdrawal);
  assert.equal(withdrawal.amount, '-500');
  assert.equal(withdrawal.currency, 'USD');
  const deposit = transactions.find((transaction) => transaction.type === 'deposit');
  assert.ok(deposit);
  assert.equal(deposit.amount, '5000');

  const activityRequests = http.requests.filter(
    (request) => new URL(request.url).pathname === '/v2/account/activities',
  );
  assert.equal(activityRequests.length, 2);
  assert.equal(activityRequests[0]?.query?.page_size, 100);
  assert.equal(activityRequests[0]?.query?.direction, 'desc');
  assert.equal(activityRequests[0]?.query?.page_token, undefined);
  assert.equal(activityRequests[1]?.query?.page_token, '20260801000000000::filler-93');

  const bounded = await connector.getTransactions(context, account.id, {
    from: '2026-07-01',
    to: '2026-07-31',
    maxPages: 1,
  });
  assert.deepEqual(bounded, []);
  assert.equal(
    http.requests.filter((request) => new URL(request.url).pathname === '/v2/account/activities')
      .length,
    3,
  );

  const older = await connector.getTransactions(context, account.id, {
    from: '2026-07-01',
    to: '2026-07-31',
    maxPages: 2,
  });
  assert.equal(older.length, 1);
  const interest = older[0];
  assert.ok(interest);
  assert.equal(interest.type, 'interest');
  assert.equal(interest.status, 'settled');
  assert.equal(interest.currency, 'USD');
  assert.equal(interest.amount, '1.25');
  assert.equal(interest.tradeDate, '2026-07-15T00:00:00.000Z');
  assert.ok(interest.fieldNotes?.currency?.includes('USD'));
  assert.ok(interest.fieldNotes?.symbol);
  assert.equal(
    http.requests.filter((request) => new URL(request.url).pathname === '/v2/account/activities')
      .length,
    5,
  );

  for (const request of http.requests) {
    assert.equal(request.method ?? 'GET', 'GET');
    assert.equal(new URL(request.url).origin, 'https://paper-api.alpaca.markets');
    assert.equal(request.headers?.['APCA-API-KEY-ID'], credentials.apiKey);
    assert.equal(request.headers?.['APCA-API-SECRET-KEY'], credentials.apiSecret);
  }

  await connector.disconnect(context);
});

test('Alpaca connector maps errors, validates input and uses the live host by default', async () => {
  const credentials = {
    apiKey: 'test-alpaca-key',
    apiSecret: 'test-alpaca-secret',
    environment: 'paper',
  };
  const connector = new AlpacaConnector();
  const context = {
    userId: 'user-1',
    credentials,
    http: new MockHttpClient(() => jsonBody({ message: 'not used' })),
    clock,
  };

  const untouched = new MockHttpClient(() => jsonBody({}));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { apiKey: 'test-alpaca-key' } },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { ...credentials, environment: 'demo' } },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'oauth', stage: 'begin' },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'NOT_SUPPORTED',
  );
  assert.equal(untouched.requests.length, 0);

  const unauthorized = new MockHttpClient(() =>
    jsonBody(
      { message: `Invalid key ${credentials.apiKey} and secret ${credentials.apiSecret}` },
      401,
    ),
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

  const forbidden = new MockHttpClient(() => jsonBody({ message: 'Forbidden' }, 403));
  await assert.rejects(
    () => connector.listAccounts({ ...context, http: forbidden }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'PERMISSION_DENIED',
  );

  const notFound = new MockHttpClient(() => jsonBody({ message: 'Not found' }, 404));
  await assert.rejects(
    () => connector.getPositions({ ...context, http: notFound }, 'account-1'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'NOT_FOUND',
  );

  const limited = new MockHttpClient(() =>
    jsonBody({ message: 'Too many requests' }, 429, { 'retry-after': '7' }),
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

  const unavailable = new MockHttpClient(() => jsonBody({ message: 'Upstream down' }, 503));
  await assert.rejects(
    () => connector.listAccounts({ ...context, http: unavailable }),
    (error: unknown) => {
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'BROKER_UNAVAILABLE');
      assert.equal(error.retryable, true);
      return true;
    },
  );

  const malformedAccount = new MockHttpClient(() => jsonBody({ currency: 'USD' }));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials },
        http: malformedAccount,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_BROKER_RESPONSE',
  );

  const malformedPosition = new MockHttpClient(() =>
    jsonBody([{ symbol: 'AAPL', qty: '1', side: 'long', current_price: 'not-a-number' }]),
  );
  await assert.rejects(
    () => connector.getPositions({ ...context, http: malformedPosition }, 'account-1'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_BROKER_RESPONSE',
  );

  const live = new MockHttpClient((_request, url) => {
    assert.equal(url.hostname, 'api.alpaca.markets');
    return jsonBody({ id: 'live-account', status: 'ACTIVE', currency: 'USD', cash: '0' });
  });
  const liveConnected = await connector.connect({
    userId: 'user-1',
    auth: {
      type: 'credentials',
      credentials: { apiKey: 'test-alpaca-live-key', apiSecret: 'test-alpaca-live-secret' },
    },
    http: live,
    clock,
  });
  assert.equal(liveConnected.status, 'connected');
  if (liveConnected.status === 'connected') {
    assert.equal(liveConnected.credentials.environment, 'live');
  }
  const liveAccounts = await connector.listAccounts({
    userId: 'user-1',
    credentials: { apiKey: 'test-alpaca-live-key', apiSecret: 'test-alpaca-live-secret' },
    http: live,
    clock,
  });
  assert.equal(liveAccounts[0]?.name, 'Alpaca account');
  assert.equal(liveAccounts[0]?.isDemo, false);
  await connector.disconnect({ ...context, http: live });
});
