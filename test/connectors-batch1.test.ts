import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AngelOneConnector,
  IgConnector,
  KiwoomConnector,
  OandaConnector,
  PpiConnector,
  TigerConnector,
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

test('OANDA connector reads accounts, balances, positions and transactions', async () => {
  const credentials = { apiToken: 'test-oanda-token', environment: 'practice', accountId: '101-001-1' };
  const http = new MockHttpClient((_request, url) => {
    const path = url.pathname;
    if (path === '/v3/accounts/101-001-1/summary') {
      return jsonBody({
        account: { id: '101-001-1', alias: 'Main', currency: 'USD', balance: '10000', NAV: '10500', marginAvailable: '8000' },
      });
    }
    if (path === '/v3/accounts/101-001-1/openPositions') {
      return jsonBody({
        positions: [
          {
            instrument: 'EUR_USD',
            long: { units: '1000', averagePrice: '1.1', unrealizedPL: '20' },
            short: { units: '0', averagePrice: '0', unrealizedPL: '0' },
            unrealizedPL: '20',
          },
        ],
      });
    }
    if (path === '/v3/accounts/101-001-1/transactions') {
      return jsonBody({
        pages: [],
        transactions: [
          { id: '1', type: 'ORDER_FILL', time: '2026-12-01T10:00:00Z', instrument: 'EUR_USD', units: '1000', price: '1.1', accountBalance: '10000' },
          { id: '2', type: 'DEPOSIT', time: '2026-11-01T10:00:00Z', amount: '10000', accountBalance: '10000' },
        ],
      });
    }
    throw new Error(`Unexpected OANDA test URL: ${url.toString()}`);
  });

  const connector = new OandaConnector();
  assert.equal(connector.metadata.id, 'OANDA');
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
  assert.equal(accounts[0]?.id, '101-001-1');
  assert.equal(accounts[0]?.isDemo, true);

  const balances = await connector.getBalances(context, '101-001-1');
  assert.equal(balances[0]?.cash, '10000');
  assert.equal(balances[0]?.buyingPower, '8000');
  assert.equal(balances[0]?.totalValue, '10500');
  assert.ok(balances[0]?.fieldNotes?.marketValue);

  const positions = await connector.getPositions(context, '101-001-1');
  assert.equal(positions.length, 1);
  assert.equal(positions[0]?.symbol, 'EUR_USD');
  assert.equal(positions[0]?.quantity, '1000');
  assert.equal(positions[0]?.side, 'long');
  assert.equal(positions[0]?.costBasis, '1100');
  assert.equal(positions[0]?.unrealizedPnl, '20');
  assert.equal(positions[0]?.marketValue, '1120');

  const transactions = await connector.getTransactions(context, '101-001-1', { from: '2026-01-01' });
  assert.equal(transactions.length, 2);
  const trade = transactions.find((tx) => tx.id === 'oanda-1');
  const deposit = transactions.find((tx) => tx.id === 'oanda-2');
  assert.equal(trade?.type, 'buy');
  assert.equal(trade?.amount, '-1100');
  assert.equal(deposit?.type, 'deposit');
  assert.equal(deposit?.amount, '10000');
  for (const request of http.requests) {
    assert.equal(request.headers?.authorization, 'Bearer test-oanda-token');
  }
});

test('OANDA connector maps auth errors and never echoes the token', async () => {
  const connector = new OandaConnector();
  const credentials = { apiToken: 'oanda-secret-token', environment: 'live', accountId: '1' };
  const http = new MockHttpClient(() => jsonBody({ errorMessage: 'bad oanda-secret-token' }, 401));
  await assert.rejects(
    () => connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.apiToken]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('IG connector reads accounts, balances, positions and transactions', async () => {
  const credentials = { apiKey: 'ig-test-key', identifier: 'user', password: 'ig-test-password', environment: 'demo' };
  const http = new MockHttpClient((request, url) => {
    const path = url.pathname;
    if (path === '/gateway/deal/session') {
      assert.equal(request.method, 'POST');
      assert.equal(request.headers?.version, '2');
      return jsonBody({ accountId: 'ACC1' }, 200, { cst: 'cst-token', 'x-security-token': 'sec-token' });
    }
    if (path === '/gateway/deal/accounts') {
      return jsonBody({
        accounts: [
          { accountId: 'ACC1', accountName: 'IG Demo', currency: 'GBP', balance: { balance: 5000, available: 4000, profitLoss: -25 } },
        ],
      });
    }
    if (path === '/gateway/deal/positions') {
      return jsonBody({
        positions: [
          {
            market: { instrumentName: 'Apple', epic: 'AAPL', currency: 'USD' },
            position: { size: -2, direction: 'SELL', level: '200', currency: 'USD', upl: '10' },
          },
        ],
      });
    }
    if (path === '/gateway/deal/history/transactions') {
      return jsonBody({
        transactions: [
          {
            reference: 'ref1',
            dateUtc: '2026-12-01T10:00:00Z',
            transactionType: 'TRADE',
            instrumentName: 'Apple',
            size: -2,
            closeLevel: '210',
            currency: 'USD',
            amount: '20',
            status: 'SETTLED',
            description: 'Trade',
          },
        ],
        metadata: { pageData: { totalPages: 1, pageNumber: 1, pageSize: 100 } },
      });
    }
    throw new Error(`Unexpected IG test URL: ${url.toString()}`);
  });

  const connector = new IgConnector();
  assert.equal(connector.metadata.id, 'IG');
  const connected = await connector.connect({ userId: 'user-1', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');
  const stored = connected.status === 'connected' ? connected.credentials : {};

  const context = { userId: 'user-1', credentials: stored, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'ACC1');
  assert.equal(accounts[0]?.isDemo, true);

  const balances = await connector.getBalances(context, 'ACC1');
  assert.equal(balances[0]?.cash, '5000');
  assert.equal(balances[0]?.buyingPower, '4000');
  assert.equal(balances[0]?.marketValue, '25');

  const positions = await connector.getPositions(context, 'ACC1');
  assert.equal(positions[0]?.symbol, 'AAPL');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '2');
  assert.equal(positions[0]?.marketValue, '400');

  const transactions = await connector.getTransactions(context, 'ACC1', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'sell');
  assert.equal(transactions[0]?.amount, '20');
  assert.equal(transactions[0]?.price, '210');

  const sessionRequest = http.requests.find((request) => new URL(request.url).pathname === '/gateway/deal/session');
  assert.equal(sessionRequest?.headers?.['x-ig-api-key'], credentials.apiKey);
  const authed = http.requests.filter((request) => new URL(request.url).pathname !== '/gateway/deal/session');
  for (const request of authed) {
    assert.equal(request.headers?.cst, 'cst-token');
    assert.equal(request.headers?.['x-security-token'], 'sec-token');
  }
});

test('IG connector maps auth errors and never echoes credentials', async () => {
  const connector = new IgConnector();
  const credentials = { apiKey: 'ig-secret-key', identifier: 'user', password: 'ig-secret-password', environment: 'live' };
  const http = new MockHttpClient(() => jsonBody({ errorCode: 'error.security.invalid-details', message: 'bad ig-secret-password' }, 401));
  await assert.rejects(
    () => connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.apiKey, credentials.password]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('PPI connector reads accounts, balances, positions and movements', async () => {
  const credentials = {
    apiKey: 'ppi-test-key',
    apiSecret: 'ppi-test-secret',
    authorizedClient: 'client-1',
    clientKey: 'client-key',
    environment: 'sandbox',
  };
  const http = new MockHttpClient((request, url) => {
    const path = url.pathname;
    if (path === '/api/1.0/Account/LoginApi') {
      assert.equal(request.method, 'POST');
      assert.equal(request.headers?.ApiKey, credentials.apiKey);
      assert.equal(request.headers?.AuthorizedClient, credentials.authorizedClient);
      return jsonBody([{ accessToken: 'token-1', refreshToken: 'refresh-1', tokenType: 'Bearer', expires: 3600 }]);
    }
    if (path === '/api/1.0/Account/Accounts') {
      return jsonBody([{ accountNumber: 'ACC1', name: 'PPI Account' }]);
    }
    if (path === '/api/1.0/Account/BalancesAndPositions') {
      assert.equal(url.searchParams.get('accountNumber'), 'ACC1');
      return jsonBody({
        groupedAvailability: [
          {
            currency: 'ARS',
            availability: [
              { name: 'Pesos', simbol: 'ARS', amount: 150000, settlement: 'T+1' },
              { name: 'Pesos', simbol: 'ARS', amount: 50000, settlement: 'T+0' },
            ],
          },
        ],
        groupedInstruments: [
          { name: 'ACCIONES', instruments: [{ ticker: 'YPFD', price: 30000, amount: 10, currency: 'ARS' }] },
        ],
      });
    }
    if (path === '/api/1.0/Account/Movements') {
      return jsonBody([
        {
          agreementDate: '2026-12-01T10:00:00Z',
          settlementDate: '2026-12-02T10:00:00Z',
          currency: 'ARS',
          amount: -300000,
          price: 30000,
          description: 'Compra de acciones',
          ticker: 'YPFD',
          quantity: 10,
        },
      ]);
    }
    throw new Error(`Unexpected PPI test URL: ${url.toString()}`);
  });

  const connector = new PpiConnector();
  assert.equal(connector.metadata.id, 'PPI');
  const connected = await connector.connect({ userId: 'user-1', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');
  const stored = connected.status === 'connected' ? connected.credentials : {};

  const context = { userId: 'user-1', credentials: stored, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'ACC1');
  assert.equal(accounts[0]?.isDemo, true);

  const balances = await connector.getBalances(context, 'ACC1');
  assert.equal(balances[0]?.currency, 'ARS');
  assert.equal(balances[0]?.cash, '200000');

  const positions = await connector.getPositions(context, 'ACC1');
  assert.equal(positions[0]?.symbol, 'YPFD');
  assert.equal(positions[0]?.quantity, '10');
  assert.equal(positions[0]?.marketValue, '300000');

  const transactions = await connector.getTransactions(context, 'ACC1', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-300000');
  assert.equal(transactions[0]?.settlementDate, '2026-12-02T10:00:00.000Z');

  const authed = http.requests.filter((request) => new URL(request.url).pathname !== '/api/1.0/Account/LoginApi');
  for (const request of authed) {
    assert.equal(request.headers?.Authorization, 'Bearer token-1');
  }
});

test('PPI connector maps auth errors and never echoes credentials', async () => {
  const connector = new PpiConnector();
  const credentials = {
    apiKey: 'ppi-secret-key',
    apiSecret: 'ppi-secret-value',
    authorizedClient: 'client-1',
    clientKey: 'client-secret-key',
    environment: 'live',
  };
  const http = new MockHttpClient(() => jsonBody({ message: 'bad ppi-secret-value' }, 401));
  await assert.rejects(
    () => connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.apiKey, credentials.apiSecret]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('Tiger connector reads accounts, balances, positions and transactions', async () => {
  const credentials = { clientId: 'tiger-client', clientSecret: 'tiger-secret', uid: '12345' };
  const http = new MockHttpClient((request, url) => {
    const path = url.pathname;
    if (path === '/oauth2/v1/token') {
      assert.equal(request.method, 'POST');
      assert.equal(
        request.headers?.authorization,
        `Basic ${Buffer.from('tiger-client:tiger-secret').toString('base64')}`,
      );
      return jsonBody({ access_token: 'tiger-token', expires_in: 3600 });
    }
    if (path === '/api/v1/accounts/status') {
      assert.equal(request.headers?.['x-tigr-uid'], '12345');
      return jsonBody({ code: 0, data: { accounts: [{ accountId: 'T1' }] } });
    }
    if (path === '/api/v1/accounts/T1/assets') {
      return jsonBody({
        code: 0,
        data: {
          segments: [
            { currency: 'USD', cashBalance: 5000, cashAvailableForTrade: 4500, grossPositionValue: 2000, netLiquidation: 7000 },
          ],
        },
      });
    }
    if (path === '/api/v1/accounts/T1/positions') {
      return jsonBody({
        code: 0,
        data: {
          currency: 'USD',
          positions: [
            {
              contract: { symbol: 'AAPL', name: 'Apple', currency: 'USD', secType: 'STK' },
              latestPrice: '150',
              marketValue: '1500',
              unrealizedPL: '100',
              positionQty: '10',
              averageCost: '140',
            },
          ],
        },
      });
    }
    if (path === '/api/v1/orders/transactions') {
      return jsonBody({
        code: 0,
        data: {
          items: [
            {
              id: 'o1',
              symbol: 'AAPL',
              action: 'BUY',
              filledQuantity: '10',
              averagePrice: '140',
              filledTime: '2026-12-01T10:00:00Z',
              status: 'FILLED',
              commission: '1',
            },
          ],
        },
      });
    }
    throw new Error(`Unexpected Tiger test URL: ${url.toString()}`);
  });

  const connector = new TigerConnector();
  assert.equal(connector.metadata.id, 'TIGER');
  const connected = await connector.connect({ userId: 'user-1', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');

  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'T1');

  const balances = await connector.getBalances(context, 'T1');
  assert.equal(balances[0]?.cash, '5000');
  assert.equal(balances[0]?.buyingPower, '4500');
  assert.equal(balances[0]?.marketValue, '2000');
  assert.equal(balances[0]?.totalValue, '7000');

  const positions = await connector.getPositions(context, 'T1');
  assert.equal(positions[0]?.symbol, 'AAPL');
  assert.equal(positions[0]?.assetClass, 'equity');
  assert.equal(positions[0]?.quantity, '10');
  assert.equal(positions[0]?.averagePrice, '140');
  assert.equal(positions[0]?.costBasis, '1400');
  assert.equal(positions[0]?.marketValue, '1500');

  const transactions = await connector.getTransactions(context, 'T1', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.quantity, '10');
  assert.equal(transactions[0]?.amount, '-1400');
  assert.equal(transactions[0]?.fee, '1');
});

test('Tiger connector maps auth errors and never echoes credentials', async () => {
  const connector = new TigerConnector();
  const credentials = { clientId: 'tiger-secret-client', clientSecret: 'tiger-secret-value', uid: '1' };
  const http = new MockHttpClient(() => jsonBody({ error: 'invalid_client tiger-secret-value' }, 401));
  await assert.rejects(
    () => connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.clientId, credentials.clientSecret]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('Angel One connector reads accounts, balances, positions and trades', async () => {
  const credentials = { apiKey: 'angel-test-key', clientCode: 'C1', accessToken: 'angel-jwt-token' };
  const http = new MockHttpClient((request, url) => {
    const path = url.pathname;
    assert.equal(request.headers?.['x-privatekey'], credentials.apiKey);
    assert.equal(request.headers?.authorization, 'Bearer angel-jwt-token');
    if (path === '/rest/secure/angelbroking/user/v1/getProfile') {
      return jsonBody({ status: true, data: { clientcode: 'C1', name: 'Jay' } });
    }
    if (path === '/rest/secure/angelbroking/user/v1/getRMS') {
      return jsonBody({ status: true, data: { availablecash: '1000', availablelimitmargin: '900' } });
    }
    if (path === '/rest/secure/angelbroking/portfolio/v1/getHolding') {
      return jsonBody({
        status: true,
        data: [
          {
            symbol: 'RELIANCE',
            quantity: 5,
            averageprice: 2000,
            ltp: 2500,
            profitandloss: 2500,
            exchange: 'NSE',
            symbolname: 'Reliance',
          },
        ],
      });
    }
    if (path === '/rest/secure/angelbroking/order/v1/getPosition') {
      return jsonBody({
        status: true,
        data: [
          {
            symbol: 'TCS',
            netqty: '-2',
            avgprice: '3500',
            ltp: '3400',
            unrealised: '200',
            producttype: 'INTRADAY',
            exchange: 'NSE',
            symbolname: 'TCS',
          },
        ],
      });
    }
    if (path === '/rest/secure/angelbroking/order/v1/getTradeBook') {
      return jsonBody({
        status: true,
        data: [
          {
            tradeid: 'TR1',
            orderid: 'O1',
            symbol: 'RELIANCE',
            exchange: 'NSE',
            tradetime: '2026-12-01 10:00:00',
            orderaction: 'BUY',
            quantity: 5,
            price: 2000,
          },
        ],
      });
    }
    throw new Error(`Unexpected Angel One test URL: ${url.toString()}`);
  });

  const connector = new AngelOneConnector();
  assert.equal(connector.metadata.id, 'ANGEL_ONE');
  const connected = await connector.connect({ userId: 'user-1', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');

  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'C1');
  assert.equal(accounts[0]?.name, 'Jay');

  const balances = await connector.getBalances(context, 'C1');
  assert.equal(balances[0]?.cash, '1000');
  assert.equal(balances[0]?.buyingPower, '900');

  const positions = await connector.getPositions(context, 'C1');
  assert.equal(positions.length, 2);
  const holding = positions.find((position) => position.symbol === 'RELIANCE');
  const intraday = positions.find((position) => position.symbol === 'TCS');
  assert.equal(holding?.quantity, '5');
  assert.equal(holding?.marketValue, '12500');
  assert.equal(intraday?.side, 'short');
  assert.equal(intraday?.quantity, '2');
  assert.equal(intraday?.unrealizedPnl, '200');

  const transactions = await connector.getTransactions(context, 'C1', { from: '2026-01-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T10:00:00.000Z');
  assert.equal(transactions[0]?.amount, '-10000');
});

test('Angel One connector maps auth errors and never echoes credentials', async () => {
  const connector = new AngelOneConnector();
  const credentials = { apiKey: 'angel-secret-key', clientCode: 'C1', password: 'angel-secret-pw', totp: '123456' };
  const http = new MockHttpClient(() => jsonBody({ status: false, message: 'Invalid credentials angel-secret-pw' }, 200));
  await assert.rejects(
    () => connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.apiKey, credentials.password, credentials.totp]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('Kiwoom connector reads accounts, balances, positions and transactions', async () => {
  const credentials = { appKey: 'kiwoom-app-key', appSecret: 'kiwoom-secret', environment: 'live' };
  const http = new MockHttpClient((request, url) => {
    const path = url.pathname;
    if (path === '/oauth2/token') {
      return jsonBody({ token: 'kiwoom-token', token_type: 'bearer', expires_dt: '20261216000000' });
    }
    if (path === '/api/dostk/acnt') {
      assert.equal(request.headers?.authorization, 'Bearer kiwoom-token');
      const apiId = request.headers?.['api-id'];
      if (apiId === 'ka00001') return jsonBody({ return_code: 0, acnt_no_lst: [{ acnt_no: '12345678' }] });
      if (apiId === 'kt00018') {
        return jsonBody({
          return_code: 0,
          tot_evlt_amt: '3000000',
          prsm_dpst_aset_amt: '5000000',
          acnt_evlt_remn_indv_tot: [
            {
              stk_cd: 'A005930',
              stk_nm: 'Samsung Electronics',
              evltv_prft: '500000',
              pur_pric: '70000',
              cur_prc: '75000',
              rmnd_qty: '10',
              evltv_amt: '750000',
            },
          ],
        });
      }
      if (apiId === 'kt00001') return jsonBody({ return_code: 0, dnca_tot_amt: '2000000' });
      if (apiId === 'kt00015') {
        return jsonBody({
          return_code: 0,
          trst_ovrl_trde_prps_array: [
            {
              trde_dt: '20261201',
              trde_no: '000000001',
              rmrk_nm: 'buy',
              trde_kind_nm: 'buy',
              exct_amt: '-700000',
              stk_cd: 'A005930',
              stk_nm: 'Samsung Electronics',
              crnc_cd: 'KRW',
              qty: '10',
            },
          ],
        });
      }
    }
    throw new Error(`Unexpected Kiwoom test URL: ${url.toString()}`);
  });

  const connector = new KiwoomConnector();
  assert.equal(connector.metadata.id, 'KIWOOM');
  const connected = await connector.connect({ userId: 'user-1', auth: { type: 'credentials', credentials }, http, clock });
  assert.equal(connected.status, 'connected');

  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, '12345678');
  assert.equal(accounts[0]?.currency, 'KRW');

  const balances = await connector.getBalances(context, '12345678');
  assert.equal(balances[0]?.cash, '2000000');
  assert.equal(balances[0]?.marketValue, '3000000');
  assert.equal(balances[0]?.totalValue, '5000000');

  const positions = await connector.getPositions(context, '12345678');
  assert.equal(positions[0]?.symbol, '005930');
  assert.equal(positions[0]?.name, 'Samsung Electronics');
  assert.equal(positions[0]?.quantity, '10');
  assert.equal(positions[0]?.costBasis, '700000');
  assert.equal(positions[0]?.marketValue, '750000');
  assert.equal(positions[0]?.unrealizedPnl, '500000');

  const transactions = await connector.getTransactions(context, '12345678', { from: '2026-11-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.symbol, '005930');
  assert.equal(transactions[0]?.amount, '-700000');
  assert.equal(transactions[0]?.tradeDate, '2026-12-01T00:00:00.000Z');
});

test('Kiwoom connector maps auth errors and never echoes credentials', async () => {
  const connector = new KiwoomConnector();
  const credentials = { appKey: 'kiwoom-secret-key', appSecret: 'kiwoom-secret-value', environment: 'live' };
  const http = new MockHttpClient(() => jsonBody({ message: 'invalid kiwoom-secret-value' }, 401));
  await assert.rejects(
    () => connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.appKey, credentials.appSecret]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});
