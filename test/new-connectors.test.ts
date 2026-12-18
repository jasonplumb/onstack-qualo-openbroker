import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { test } from 'node:test';
import {
  BinanceConnector,
  CoinbaseConnector,
  InteractiveBrokersConnector,
  KrakenConnector,
  MoomooConnector,
  QuestradeConnector,
  TradeStationConnector,
  TradierConnector,
  UpstoxConnector,
  WebullConnector,
  ZerodhaConnector,
  isOpenBrokerError,
} from '../src/index.js';
import { createDefaultRegistry } from '../src/connectors/index.js';
import { resolveLiveCheckBroker, runLiveCheck } from '../src/cli/live-check.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

function assertNoSecretLeak(error: unknown, secrets: string[]): void {
  assert.ok(isOpenBrokerError(error));
  const serialized = JSON.stringify({ message: error.message, details: error.details });
  for (const secret of secrets) {
    assert.ok(!serialized.includes(secret), 'error output must not contain a credential');
  }
}

function assertReadOnly(http: MockHttpClient): void {
  for (const request of http.requests) {
    const method = request.method ?? 'GET';
    assert.ok(
      method === 'GET' ||
        (request.url.includes('kraken.com') && method === 'POST') ||
        (request.url.includes('login.questrade.com') && method === 'POST'),
      `unexpected ${method} ${request.url}`,
    );
  }
}

test('new connectors are registered with read-only metadata', () => {
  const observed = new Set<string>();
  const registry = createDefaultRegistry();
  const expected = [
    'INTERACTIVE_BROKERS',
    'QUESTRADE',
    'COINBASE',
    'MOOMOO',
    'BINANCE',
    'KRAKEN',
    'TRADESTATION',
    'TRADIER',
    'UPSTOX',
    'WEBULL',
    'ZERODHA',
    'TIGER',
    'PPI',
    'OANDA',
  ];
  for (const id of expected) {
    const connector = registry.require(id);
    assert.equal(connector.metadata.id, id);
    assert.equal(connector.metadata.authType, 'credentials');
    assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
    observed.add(id);
  }
  assert.equal(observed.size, expected.length);
});

test('Interactive Brokers Flex connector reads XML reports and orders', async () => {
  const credentials = { token: 'test-ibkr-token', queryId: '123456' };
  const sendXml =
    '<FlexStatementResponse><Status>Success</Status><ReferenceCode>REF123</ReferenceCode></FlexStatementResponse>';
  const statementXml = `<?xml version="1.0"?>
<FlexQueryResponse>
  <FlexStatements count="1">
    <FlexStatement accountId="U1234567" accountAlias="Main" currency="USD">
      <AccountInformation accountId="U1234567" accountAlias="Main" currency="USD"/>
      <CashReportCurrency accountId="U1234567" currency="USD" endingCash="1000" endingSettledCash="950"/>
      <OpenPosition accountId="U1234567" conid="265598" symbol="AAPL" description="Apple Inc." assetCategory="STK" currency="USD" position="2" markPrice="210" costBasisPrice="200" costBasisMoney="400" positionValue="420" unrealizedPnl="20"/>
      <Trade accountId="U1234567" tradeID="T1" symbol="AAPL" description="Apple Inc." assetCategory="STK" currency="USD" quantity="2" tradePrice="200" buySell="BUY" commission="1" dateTime="20261210;143000"/>
      <CashTransaction accountId="U1234567" transactionID="C1" type="Dividends" symbol="AAPL" currency="USD" amount="5" dateTime="20261201;120000" settleDate="20261202;120000"/>
      <Order accountId="U1234567" orderId="O1" symbol="AAPL" description="Apple Inc." assetCategory="STK" currency="USD" buySell="BUY" orderType="LMT" orderStatus="Filled" timeInForce="DAY" quantity="2" filledQuantity="2" limitPrice="200" avgFillPrice="200" commission="1" orderTime="20261210;142900" lastExecutionTime="20261210;143000"/>
    </FlexStatement>
  </FlexStatements>
</FlexQueryResponse>`;
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.method ?? 'GET', 'GET');
    assert.equal(request.headers?.['User-Agent'], 'openbroker/0.1');
    if (url.pathname.endsWith('/SendRequest')) {
      assert.equal(url.searchParams.get('t'), credentials.token);
      assert.equal(url.searchParams.get('q'), credentials.queryId);
      assert.equal(url.searchParams.get('v'), '3');
      return { status: 200, headers: {}, data: sendXml };
    }
    if (url.pathname.endsWith('/GetStatement')) {
      assert.equal(url.searchParams.get('q'), 'REF123');
      return { status: 200, headers: {}, data: statementXml };
    }
    throw new Error(`Unexpected IBKR URL: ${url.toString()}`);
  });
  const connector = new InteractiveBrokersConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  if (connected.status === 'connected') assert.equal(connected.accountCount, 1);

  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'U1234567');
  assert.equal(accounts[0]?.currency, 'USD');
  const balances = await connector.getBalances(context, 'U1234567');
  assert.equal(balances[0]?.cash, '1000');
  assert.equal(balances[0]?.marketValue, '420');
  assert.equal(balances[0]?.totalValue, '1420');
  assert.ok(balances[0]?.fieldNotes?.buyingPower);
  const positions = await connector.getPositions(context, 'U1234567');
  assert.equal(positions[0]?.symbol, 'AAPL');
  assert.equal(positions[0]?.quantity, '2');
  assert.equal(positions[0]?.costBasis, '400');
  const transactions = await connector.getTransactions(context, 'U1234567', {
    from: '2026-11-01',
  });
  assert.deepEqual(
    transactions.map((transaction) => transaction.type),
    ['buy', 'dividend'],
  );
  assert.equal(transactions[0]?.amount, '-400');
  assert.equal(transactions[1]?.fee, null);
  const orders = await connector.getOrders(context, 'U1234567', { status: 'all' });
  assert.equal(orders[0]?.id, 'O1');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.limitPrice, '200');
  assertReadOnly(http);
});

test('Interactive Brokers Flex maps auth errors and does not echo tokens', async () => {
  const credentials = { token: 'secret-ibkr-token', queryId: '999' };
  const http = new MockHttpClient(() =>
    jsonBody('bad request', 401),
  );
  const connector = new InteractiveBrokersConnector();
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials },
        http,
        clock,
      }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.token]);
      assert.equal(isOpenBrokerError(error) && error.code, 'AUTH_FAILED');
      return true;
    },
  );
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { token: 'x' } },
        http: new MockHttpClient(() => jsonBody({})),
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
});

test('Questrade connector refreshes tokens and reads accounts, balances, positions, activities and orders', async () => {
  const credentials = { refreshToken: 'test-questrade-refresh' };
  const http = new MockHttpClient((request, url) => {
    if (url.hostname === 'login.questrade.com') {
      assert.equal(request.method, 'POST');
      assert.equal(url.searchParams.get('grant_type'), 'refresh_token');
      assert.equal(url.searchParams.get('refresh_token'), credentials.refreshToken);
      return jsonBody({
        access_token: 'questrade-access-token',
        refresh_token: 'questrade-refresh-2',
        api_server: 'https://api01.iq.questrade.com/',
        expires_in: 300,
        token_type: 'Bearer',
      });
    }
    assert.equal(url.origin, 'https://api01.iq.questrade.com');
    assert.equal(request.headers?.authorization, 'Bearer questrade-access-token');
    const path = url.pathname;
    if (path === '/v1/accounts') {
      return jsonBody({
        accounts: [
          { number: '12345678', type: 'TFSA', clientAccountType: 'Individual', status: 'Active', currency: 'CAD' },
        ],
      });
    }
    if (path === '/v1/accounts/12345678/balances') {
      return jsonBody({
        perCurrencyBalances: [
          { currency: 'CAD', cash: 1000, buyingPower: 1500, marketValue: 500, totalEquity: 1500 },
        ],
      });
    }
    if (path === '/v1/accounts/12345678/positions') {
      return jsonBody({
        positions: [
          {
            symbol: 'XEQT.TO',
            symbolId: 999,
            openQuantity: 10,
            currentPrice: 30,
            averageEntryPrice: 25,
            currentMarketValue: 300,
            totalCost: 250,
            openPnl: 50,
          },
        ],
      });
    }
    if (path === '/v1/accounts/12345678/activities') {
      return jsonBody({
        activities: [
          {
            action: 'Deposit',
            transactionDate: '2026-12-01T00:00:00.000Z',
            netAmount: 500,
            currency: 'CAD',
            description: 'Deposit',
          },
          {
            action: 'Buy',
            symbol: 'XEQT.TO',
            symbolId: 999,
            tradeDate: '2026-12-02T15:00:00.000Z',
            settlementDate: '2026-12-03T15:00:00.000Z',
            quantity: 10,
            price: 25,
            netAmount: 250,
            commission: 5,
            currency: 'CAD',
          },
        ],
      });
    }
    if (path === '/v1/accounts/12345678/orders') {
      assert.equal(url.searchParams.get('stateFilter'), 'All');
      return jsonBody({
        orders: [
          {
            id: 777,
            symbol: 'XEQT.TO',
            side: 'Buy',
            orderType: 'Limit',
            state: 'Executed',
            timeInForce: 'Day',
            totalQuantity: 10,
            filledQuantity: 10,
            limitPrice: 25,
            avgExecPrice: 25,
            commissionCharged: 5,
            creationTime: '2026-12-02T14:59:00.000Z',
            updateTime: '2026-12-02T15:00:00.000Z',
          },
        ],
      });
    }
    throw new Error(`Unexpected Questrade URL: ${url.toString()}`);
  });
  const connector = new QuestradeConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  if (connected.status === 'connected') {
    assert.equal(connected.credentials.accessToken, 'questrade-access-token');
    assert.equal(connected.credentials.refreshToken, 'questrade-refresh-2');
  }
  const storedContext = {
    userId: 'user-1',
    credentials: {
      accessToken: 'questrade-access-token',
      refreshToken: 'questrade-refresh-2',
      apiServer: 'https://api01.iq.questrade.com/',
    },
    http,
    clock,
  };
  const accounts = await connector.listAccounts(storedContext);
  assert.equal(accounts[0]?.id, '12345678');
  assert.equal(accounts[0]?.type, 'isa');
  assert.equal(accounts[0]?.currency, 'CAD');
  const balances = await connector.getBalances(storedContext, '12345678');
  assert.equal(balances[0]?.cash, '1000');
  assert.equal(balances[0]?.buyingPower, '1500');
  assert.equal(balances[0]?.totalValue, '1500');
  const positions = await connector.getPositions(storedContext, '12345678');
  assert.equal(positions[0]?.quantity, '10');
  assert.equal(positions[0]?.costBasis, '250');
  assert.equal(positions[0]?.unrealizedPnl, '50');
  const transactions = await connector.getTransactions(storedContext, '12345678', {
    from: '2026-11-01',
    to: '2026-12-15',
    maxPages: 1,
  });
  assert.deepEqual(transactions.map((tx) => tx.type), ['buy', 'deposit']);
  assert.equal(transactions[0]?.amount, '-250');
  assert.equal(transactions[0]?.fee, '5');
  const orders = await connector.getOrders(storedContext, '12345678', {
    from: '2026-11-01',
    to: '2026-12-15',
  });
  assert.equal(orders[0]?.id, '777');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.timeInForce, 'day');
  assertReadOnly(http);
});

test('Questrade maps token errors without echoing refresh token', async () => {
  const credentials = { refreshToken: 'secret-questrade-refresh' };
  const http = new MockHttpClient(() =>
    jsonBody({ error: `invalid refresh token ${credentials.refreshToken}` }, 400),
  );
  const connector = new QuestradeConnector();
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials },
        http,
        clock,
      }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.refreshToken]);
      return isOpenBrokerError(error);
    },
  );
});

test('Coinbase connector signs ES256 JWTs and reads accounts, balances, positions, transactions and orders', async () => {
  const { privateKey } = await import('node:crypto').then(({ generateKeyPairSync }) =>
    generateKeyPairSync('ec', { namedCurve: 'prime256v1' }),
  );
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const credentials = { apiKeyName: 'organizations/org/credentials/key-1', privateKey: pem };
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.origin, 'https://api.coinbase.com');
    const auth = request.headers?.authorization ?? '';
    assert.ok(auth.startsWith('Bearer '));
    const token = auth.slice('Bearer '.length);
    const [headerPart, payloadPart, signaturePart] = token.split('.');
    assert.ok(headerPart && payloadPart && signaturePart);
    const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
    assert.equal(header.alg, 'ES256');
    assert.equal(header.kid, credentials.apiKeyName);
    assert.equal(payload.sub, credentials.apiKeyName);
    assert.equal(payload.iss, 'cdp');
    assert.equal(payload.uri, `GET api.coinbase.com${url.pathname}`);
    const path = url.pathname;
    if (path === '/api/v3/brokerage/accounts') {
      if (url.searchParams.get('limit') === '1') {
        return jsonBody({
          accounts: [{ uuid: 'acct-btc', name: 'BTC', currency: 'BTC', type: 'ACCOUNT_TYPE_CRYPTO', active: true, ready: true }],
        });
      }
      return jsonBody({
        accounts: [
          {
            uuid: 'acct-btc',
            name: 'BTC',
            currency: 'BTC',
            type: 'ACCOUNT_TYPE_CRYPTO',
            active: true,
            ready: true,
            available_balance: { value: '0.5', currency: 'BTC' },
            hold: { value: '0.1', currency: 'BTC' },
          },
        ],
        has_next: false,
      });
    }
    if (path === '/api/v3/brokerage/accounts/acct-btc') {
      return jsonBody({
        account: {
          uuid: 'acct-btc',
          name: 'BTC',
          currency: 'BTC',
          type: 'ACCOUNT_TYPE_CRYPTO',
          active: true,
          ready: true,
          available_balance: { value: '0.5', currency: 'BTC' },
          hold: { value: '0.1', currency: 'BTC' },
        },
      });
    }
    if (path === '/v2/accounts/acct-btc/transactions') {
      return jsonBody({
        data: [
          {
            id: 'tx-1',
            type: 'buy',
            status: 'completed',
            amount: { amount: '0.5', currency: 'BTC' },
            native_amount: { amount: '20000', currency: 'USD' },
            created_at: '2026-12-10T10:00:00Z',
            updated_at: '2026-12-10T10:05:00Z',
            description: 'Bought Bitcoin',
          },
        ],
        pagination: { next_uri: null },
      });
    }
    if (path === '/api/v3/brokerage/orders/historical/batch') {
      return jsonBody({
        orders: [
          {
            order_id: 'order-1',
            product_id: 'BTC-USD',
            side: 'BUY',
            status: 'FILLED',
            time_in_force: 'GTC',
            created_time: '2026-12-10T09:59:00Z',
            last_fill_time: '2026-12-10T10:00:00Z',
            filled_size: '0.5',
            average_filled_price: '40000',
            total_fees: '10',
            order_configuration: {
              limit_limit_gtc: { base_size: '0.5', limit_price: '40000', post_only: false },
            },
          },
        ],
        has_next: false,
      });
    }
    throw new Error(`Unexpected Coinbase URL: ${url.toString()}`);
  });
  const connector = new CoinbaseConnector();
  assert.equal(connector.metadata.id, 'COINBASE');
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'acct-btc');
  assert.equal(accounts[0]?.type, 'crypto');
  const balances = await connector.getBalances(context, 'acct-btc');
  assert.equal(balances[0]?.cash, '0.6');
  assert.equal(balances[0]?.buyingPower, '0.5');
  assert.equal(balances[0]?.currency, 'BTC');
  const positions = await connector.getPositions(context, 'acct-btc');
  assert.equal(positions[0]?.symbol, 'BTC');
  assert.equal(positions[0]?.quantity, '0.6');
  const transactions = await connector.getTransactions(context, 'acct-btc', { from: '2026-12-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-20000');
  assert.equal(transactions[0]?.price, null);
  assert.ok(transactions[0]?.fieldNotes?.price);
  const orders = await connector.getOrders(context, 'acct-btc', {
    from: '2026-12-01',
    to: '2026-12-15',
  });
  assert.equal(orders[0]?.id, 'order-1');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.timeInForce, 'gtc');
  assert.equal(orders[0]?.limitPrice, '40000');
  assertReadOnly(http);
});

test('Coinbase validates credentials and maps API errors without echoing secrets', async () => {
  const connector = new CoinbaseConnector();
  const untouched = new MockHttpClient(() => jsonBody({}));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { apiKeyName: 'only-name' } },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  assert.equal(untouched.requests.length, 0);
  const http = new MockHttpClient(() => jsonBody({ message: 'bad key' }, 401));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { apiKeyName: 'name', privateKey: 'not-a-key' } },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  // A syntactically valid key reaches the mocked broker and maps 401.
  const { privateKey } = await import('node:crypto').then(({ generateKeyPairSync }) =>
    generateKeyPairSync('ec', { namedCurve: 'prime256v1' }),
  );
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: {
          type: 'credentials',
          credentials: {
            apiKeyName: 'name',
            privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
          },
        },
        http,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'AUTH_FAILED',
  );
});

test('moomoo connector uses Bearer token and reads accounts, balances, positions, fills, cash logs and orders', async () => {
  const credentials = { accessToken: 'test-moomoo-token' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.origin, 'https://webapi.moomoo.com');
    assert.equal(request.headers?.authorization, 'Bearer test-moomoo-token');
    const path = url.pathname;
    if (path === '/api/v1.0/accounts/authorized_trd_accs') {
      return jsonBody({
        s: 'ok',
        d: {
          accounts: [
            { account_id: 123456, account_id_str: '123456', acc_type: 'MARGIN', display_name: 'moomoo Margin', currency: 'USD' },
          ],
        },
      });
    }
    if (path === '/api/v1.0/accounts/123456/funds') {
      assert.equal(url.searchParams.get('currency'), 'USD');
      return jsonBody({
        s: 'ok',
        d: { currency: 'USD', cash: '1000', power: '2000', market_val: '500', total_assets: '1500' },
      });
    }
    if (path === '/api/v1.0/accounts/123456/positions') {
      return jsonBody({
        s: 'ok',
        d: [
          {
            symbol: 'AAPL',
            code: 'AAPL',
            stock_name: 'Apple Inc.',
            security_type: 'STOCK',
            qty: '2',
            cost_price: '200',
            nominal_price: '210',
            market_val: '420',
            pl_val: '20',
            currency: 'USD',
            position_id: 'POS-1',
          },
        ],
      });
    }
    if (path === '/api/v1.0/accounts/123456/fills_history') {
      assert.equal(url.searchParams.get('trd_market'), 'US');
      return jsonBody({
        s: 'ok',
        d: {
          order_fills: [
            {
              deal_id: 'F1',
              code: 'AAPL',
              stock_name: 'Apple Inc.',
              trd_side: 'BUY',
              qty: '2',
              price: '200',
              create_time: 1_796_896_800_000_000,
            },
          ],
          page_flag: null,
          completed: true,
        },
      });
    }
    if (path === '/api/v1.0/accounts/123456/cash_logs') {
      return jsonBody({
        s: 'ok',
        d: {
          cash_logs: [
            {
              transaction_name: 'Deposit',
              created_time: '12/01/2026 09:00:00',
              cash_change: '500',
              symbol: null,
            },
          ],
          page_flag: null,
          completed: true,
        },
      });
    }
    if (path === '/api/v1.0/accounts/123456/orders') {
      return jsonBody({
        s: 'ok',
        d: [
          {
            order_id: 'O1',
            code: 'AAPL',
            stock_name: 'Apple Inc.',
            security_type: 'STOCK',
            side: 'BUY',
            order_type: 'LIMIT',
            order_status: 'FILLED_ALL',
            qty: '2',
            dealt_qty: '2',
            price: '200',
            dealt_avg_price: '200',
            currency: 'USD',
            time_in_force: 'DAY',
            create_time: 1_796_911_200_000_000,
            updated_time: 1_796_911_260_000_000,
          },
        ],
      });
    }
    if (path === '/api/v1.0/accounts/123456/orders_history') {
      return jsonBody({ s: 'ok', d: { orders: [], page_flag: null, completed: true } });
    }
    throw new Error(`Unexpected moomoo URL: ${url.toString()}`);
  });
  const connector = new MoomooConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, '123456');
  assert.equal(accounts[0]?.type, 'margin');
  const balances = await connector.getBalances(context, '123456');
  assert.equal(balances[0]?.cash, '1000');
  assert.equal(balances[0]?.buyingPower, '2000');
  assert.equal(balances[0]?.totalValue, '1500');
  const positions = await connector.getPositions(context, '123456');
  assert.equal(positions[0]?.costBasis, '400');
  assert.equal(positions[0]?.marketValue, '420');
  const transactions = await connector.getTransactions(context, '123456', { maxPages: 1 });
  assert.deepEqual(transactions.map((tx) => tx.type), ['buy', 'deposit']);
  assert.equal(transactions.find((tx) => tx.type === 'buy')?.amount, '-400');
  const orders = await connector.getOrders(context, '123456');
  assert.equal(orders[0]?.id, 'O1');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.limitPrice, '200');
  assertReadOnly(http);
});

test('moomoo maps envelope errors and redacts access tokens', async () => {
  const credentials = { accessToken: 'secret-moomoo-token' };
  const http = new MockHttpClient(() =>
    jsonBody({ s: 'error', errcode: '-12006', errmsg: 'invalid token secret-moomoo-token' }),
  );
  const connector = new MoomooConnector();
  await assert.rejects(
    () => connector.listAccounts({ userId: 'user-1', credentials, http, clock }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.accessToken]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('Binance connector signs GET requests and reads balances, positions, trades and orders', async () => {
  const credentials = {
    apiKey: 'test-binance-key',
    apiSecret: 'test-binance-secret',
    symbols: 'BTCUSDT',
  };
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.origin, 'https://api.binance.com');
    assert.equal(request.method ?? 'GET', 'GET');
    assert.equal(request.headers?.['X-MBX-APIKEY'], credentials.apiKey);
    const signature = url.searchParams.get('signature');
    assert.ok(signature !== null);
    const entries = [...url.searchParams.entries()].filter(([key]) => key !== 'signature');
    const query = entries.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
    const expected = createHmac('sha256', credentials.apiSecret).update(query).digest('hex');
    assert.equal(signature, expected);
    const path = url.pathname;
    if (path === '/api/v3/account') {
      return jsonBody({
        uid: 12345,
        accountType: 'SPOT',
        balances: [
          { asset: 'BTC', free: '0.5', locked: '0.1' },
          { asset: 'USDT', free: '1000', locked: '0' },
        ],
      });
    }
    if (path === '/api/v3/myTrades') {
      assert.equal(url.searchParams.get('symbol'), 'BTCUSDT');
      return jsonBody([
        {
          symbol: 'BTCUSDT',
          id: 101,
          orderId: 201,
          price: '40000',
          qty: '0.5',
          quoteQty: '20000',
          commission: '10',
          commissionAsset: 'USDT',
          time: 1_796_896_800_000,
          isBuyer: true,
        },
      ]);
    }
    if (path === '/api/v3/openOrders') {
      return jsonBody([]);
    }
    if (path === '/api/v3/allOrders') {
      assert.equal(url.searchParams.get('symbol'), 'BTCUSDT');
      return jsonBody([
        {
          symbol: 'BTCUSDT',
          orderId: 201,
          price: '40000',
          origQty: '0.5',
          executedQty: '0.5',
          status: 'FILLED',
          timeInForce: 'GTC',
          type: 'LIMIT',
          side: 'BUY',
          time: 1_796_911_200_000,
          updateTime: 1_796_911_260_000,
        },
      ]);
    }
    throw new Error(`Unexpected Binance URL: ${url.toString()}`);
  });
  const connector = new BinanceConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, '12345');
  assert.equal(accounts[0]?.type, 'crypto');
  const balances = await connector.getBalances(context, '12345');
  assert.equal(balances.length, 2);
  assert.equal(balances.find((balance) => balance.currency === 'BTC')?.cash, '0.6');
  const positions = await connector.getPositions(context, '12345');
  assert.equal(positions.find((position) => position.symbol === 'BTC')?.quantity, '0.6');
  const transactions = await connector.getTransactions(context, '12345', { from: '2026-12-01' });
  assert.equal(transactions.length, 1);
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-20000');
  assert.equal(transactions[0]?.fee, '10');
  const orders = await connector.getOrders(context, '12345', { from: '2026-12-01', to: '2026-12-15' });
  assert.equal(orders[0]?.id, '201');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.limitPrice, '40000');
});

test('Binance validates credentials and maps HTTP errors without echoing keys', async () => {
  const connector = new BinanceConnector();
  const untouched = new MockHttpClient(() => jsonBody({}));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { apiKey: 'only-key' } },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  assert.equal(untouched.requests.length, 0);
  const http = new MockHttpClient(() =>
    jsonBody({ msg: 'Invalid API-key test-binance-key test-binance-secret' }, 401),
  );
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: {
          type: 'credentials',
          credentials: { apiKey: 'test-binance-key', apiSecret: 'test-binance-secret' },
        },
        http,
        clock,
      }),
    (error: unknown) => {
      assertNoSecretLeak(error, ['test-binance-key', 'test-binance-secret']);
      assert.equal(isOpenBrokerError(error) && error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('Kraken connector signs private POST reads and normalizes balances, positions, ledger, trades and orders', async () => {
  const credentials = { apiKey: 'test-kraken-key', apiSecret: Buffer.from('test-kraken-secret').toString('base64') };
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.origin, 'https://api.kraken.com');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers?.['API-Key'], credentials.apiKey);
    assert.equal(request.headers?.['content-type'], 'application/x-www-form-urlencoded');
    assert.equal(typeof request.body, 'string');
    const body = request.body as string;
    const nonce = new URLSearchParams(body).get('nonce');
    assert.ok(nonce !== null);
    const hash = createHash('sha256')
      .update(nonce + body)
      .digest();
    const signature = createHmac('sha512', Buffer.from(credentials.apiSecret, 'base64'))
      .update(Buffer.concat([Buffer.from(url.pathname, 'utf8'), hash]))
      .digest('base64');
    assert.equal(request.headers?.['API-Sign'], signature);
    const path = url.pathname;
    if (path === '/0/private/Balance') {
      return jsonBody({ error: [], result: { ZUSD: '1000', XXBT: '0.5' } });
    }
    if (path === '/0/private/OpenPositions') {
      return jsonBody({
        error: [],
        result: {
          POS1: { pair: 'XBTUSD', type: 'buy', vol: '0.2', vol_closed: '0', cost: '6000', value: '6200', unrealized: '200' },
        },
      });
    }
    if (path === '/0/private/TradesHistory') {
      return jsonBody({
        error: [],
        result: {
          trades: {
            TR1: { pair: 'XBTUSD', time: 1_796_896_800, type: 'buy', price: '40000', cost: '20000', fee: '10', vol: '0.5' },
          },
        },
      });
    }
    if (path === '/0/private/Ledgers') {
      return jsonBody({
        error: [],
        result: {
          ledger: {
            L1: { type: 'deposit', asset: 'ZUSD', amount: '1000', fee: '0', time: 1_796_800_000 },
          },
        },
      });
    }
    if (path === '/0/private/OpenOrders') {
      return jsonBody({ error: [], result: { open: {} } });
    }
    if (path === '/0/private/ClosedOrders') {
      return jsonBody({
        error: [],
        result: {
          closed: {
            O1: {
              status: 'closed',
              reason: null,
              opentm: 1_796_911_200,
              closetm: 1_796_911_260,
              vol: '0.5',
              vol_exec: '0.5',
              limitprice: '40000',
              stopprice: '0',
              fee: '10',
              descr: { pair: 'XBTUSD', type: 'buy', ordertype: 'limit', price: '40000', price2: '0' },
            },
          },
        },
      });
    }
    throw new Error(`Unexpected Kraken URL: ${url.toString()}`);
  });
  const connector = new KrakenConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'kraken-spot');
  const balances = await connector.getBalances(context, 'kraken-spot');
  assert.equal(balances.find((balance) => balance.currency === 'USD')?.cash, '1000');
  assert.equal(balances.find((balance) => balance.currency === 'BTC')?.cash, '0.5');
  const positions = await connector.getPositions(context, 'kraken-spot');
  assert.equal(positions[0]?.symbol, 'XBTUSD');
  assert.equal(positions[0]?.quantity, '0.2');
  assert.equal(positions[0]?.costBasis, '6000');
  const transactions = await connector.getTransactions(context, 'kraken-spot', {
    from: '2026-12-01',
    maxPages: 1,
  });
  assert.deepEqual(transactions.map((tx) => tx.type), ['buy', 'deposit']);
  assert.equal(transactions.find((tx) => tx.type === 'buy')?.amount, '-20000');
  const orders = await connector.getOrders(context, 'kraken-spot', {
    from: '2026-12-01',
    to: '2026-12-15',
  });
  assert.equal(orders[0]?.id, 'O1');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.limitPrice, '40000');
});

test('Kraken maps envelope errors and missing credentials', async () => {
  const credentials = { apiKey: 'k', apiSecret: Buffer.from('s').toString('base64') };
  const connector = new KrakenConnector();
  const untouched = new MockHttpClient(() => jsonBody({}));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { apiKey: 'only' } },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  const http = new MockHttpClient(() =>
    jsonBody({ error: ['EAPI:Invalid key'], result: {} }),
  );
  await assert.rejects(
    () => connector.getBalances({ userId: 'user-1', credentials, http, clock }, 'kraken-spot'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'AUTH_FAILED',
  );
});

test('TradeStation connector reads live and sim hosts, balances, positions and orders', async () => {
  const credentials = { accessToken: 'test-ts-token', environment: 'sim' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.origin, 'https://sim-api.tradestation.com');
    assert.equal(url.pathname.startsWith('/v3/brokerage/'), true);
    assert.equal(request.headers?.authorization, 'Bearer test-ts-token');
    const path = url.pathname;
    if (path === '/v3/brokerage/accounts') {
      return jsonBody({
        Accounts: [
          { AccountID: 'TS123', AccountType: 'Margin', Currency: 'USD', Status: 'Active' },
        ],
      });
    }
    if (path === '/v3/brokerage/accounts/TS123/balances') {
      return jsonBody({
        Balances: [
          {
            AccountID: 'TS123',
            AccountType: 'Margin',
            Currency: 'USD',
            CashBalance: '5000',
            BuyingPower: '10000',
            MarketValue: '1000',
            Equity: '6000',
          },
        ],
      });
    }
    if (path === '/v3/brokerage/accounts/TS123/positions') {
      return jsonBody({
        Positions: [
          {
            PositionID: 'P1',
            Symbol: 'AAPL',
            AssetType: 'STOCK',
            Quantity: '5',
            AveragePrice: '200',
            Last: '210',
            MarketValue: '1050',
            UnrealizedProfitLoss: '50',
            Currency: 'USD',
          },
        ],
      });
    }
    if (path === '/v3/brokerage/accounts/TS123/orders') {
      return jsonBody({ Orders: [] });
    }
    if (path === '/v3/brokerage/accounts/TS123/historicalorders') {
      return jsonBody({
        Orders: [
          {
            OrderID: 'TS-ORDER-1',
            Symbol: 'AAPL',
            TradeAction: 'BUY',
            OrderType: 'Limit',
            Quantity: '5',
            FilledQuantity: '5',
            LimitPrice: '200',
            FillPrice: '200',
            CommissionFee: '1',
            OrderStatus: 'Filled',
            TimeInForce: 'DAY',
            Currency: 'USD',
            AssetType: 'STOCK',
            OpenedDateTime: '2026-12-10T14:00:00Z',
            ClosedDateTime: '2026-12-10T14:01:00Z',
          },
        ],
      });
    }
    throw new Error(`Unexpected TradeStation URL: ${url.toString()}`);
  });
  const connector = new TradeStationConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'TS123');
  assert.equal(accounts[0]?.isDemo, true);
  assert.equal(accounts[0]?.type, 'margin');
  const balances = await connector.getBalances(context, 'TS123');
  assert.equal(balances[0]?.cash, '5000');
  assert.equal(balances[0]?.totalValue, '6000');
  const positions = await connector.getPositions(context, 'TS123');
  assert.equal(positions[0]?.quantity, '5');
  assert.equal(positions[0]?.costBasis, '1000');
  assert.equal(positions[0]?.unrealizedPnl, '50');
  const transactions = await connector.getTransactions(context, 'TS123');
  assert.deepEqual(transactions, []);
  const orders = await connector.getOrders(context, 'TS123', {
    from: '2026-12-01',
    to: '2026-12-15',
  });
  assert.equal(orders[0]?.id, 'TS-ORDER-1');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.fee, '1');
  assertReadOnly(http);

  const liveHttp = new MockHttpClient((_request, url) => {
    assert.equal(url.origin, 'https://api.tradestation.com');
    return jsonBody({ Accounts: [{ AccountID: 'TSLIVE', AccountType: 'Cash', Currency: 'USD', Status: 'Active' }] });
  });
  const liveAccounts = await connector.listAccounts({
    userId: 'user-1',
    credentials: { accessToken: 'live-token' },
    http: liveHttp,
    clock,
  });
  assert.equal(liveAccounts[0]?.isDemo, false);
  assert.equal(
    (
      await connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { accessToken: 'live-token' } },
        http: liveHttp,
        clock,
      })
    ).status,
    'connected',
  );
});

test('TradeStation validates environment and maps auth errors', async () => {
  const connector = new TradeStationConnector();
  const untouched = new MockHttpClient(() => jsonBody({}));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { accessToken: 'x', environment: 'paper' } },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  assert.equal(untouched.requests.length, 0);
  const http = new MockHttpClient(() => jsonBody({ message: 'Invalid token test-ts-token' }, 401));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { accessToken: 'test-ts-token' } },
        http,
        clock,
      }),
    (error: unknown) => {
      assertNoSecretLeak(error, ['test-ts-token']);
      assert.equal(isOpenBrokerError(error) && error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('Tradier connector reads profile, balances, positions, history and orders with Bearer auth', async () => {
  const credentials = { accessToken: 'test-tradier-token', environment: 'sandbox' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.origin, 'https://sandbox.tradier.com');
    assert.equal(request.headers?.authorization, 'Bearer test-tradier-token');
    assert.equal(request.headers?.accept, 'application/json');
    const path = url.pathname;
    if (path === '/v1/user/profile') {
      return jsonBody({ profile: { account: [{ account_number: 'TA123', type: 'margin' }] } });
    }
    if (path === '/v1/accounts/TA123/balances') {
      return jsonBody({
        balances: {
          total_cash: '5000',
          stock_buying_power: '10000',
          market_value: '1000',
          total_equity: '6000',
        },
      });
    }
    if (path === '/v1/accounts/TA123/positions') {
      return jsonBody({
        positions: {
          position: [
            { id: 1, symbol: 'AAPL', quantity: 5, cost_basis: 1000 },
          ],
        },
      });
    }
    if (path === '/v1/accounts/TA123/history') {
      return jsonBody({
        history: {
          event: [
            {
              date: '2026-12-10T14:30:00Z',
              type: 'trade',
              symbol: 'AAPL',
              quantity: -5,
              price: 200,
              amount: -1000,
              commission: 1,
              description: 'Sell 5 AAPL',
            },
          ],
        },
      });
    }
    if (path === '/v1/accounts/TA123/orders') {
      return jsonBody({
        orders: {
          order: [
            {
              id: 9001,
              symbol: 'AAPL',
              side: 'buy',
              type: 'limit',
              status: 'filled',
              quantity: 5,
              exec_quantity: 5,
              price: 200,
              avg_fill_price: 200,
              duration: 'day',
              created: '2026-12-10T14:00:00Z',
              last_update: '2026-12-10T14:01:00Z',
              transaction_date: '2026-12-10T14:01:00Z',
              expiration: '2026-12-10T20:00:00Z',
            },
          ],
        },
      });
    }
    throw new Error(`Unexpected Tradier URL: ${url.toString()}`);
  });
  const connector = new TradierConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'TA123');
  assert.equal(accounts[0]?.isDemo, true);
  const balances = await connector.getBalances(context, 'TA123');
  assert.equal(balances[0]?.cash, '5000');
  assert.equal(balances[0]?.buyingPower, '10000');
  assert.equal(balances[0]?.totalValue, '6000');
  const positions = await connector.getPositions(context, 'TA123');
  assert.equal(positions[0]?.symbol, 'AAPL');
  assert.equal(positions[0]?.quantity, '5');
  assert.equal(positions[0]?.costBasis, '1000');
  assert.equal(positions[0]?.averagePrice, null);
  const transactions = await connector.getTransactions(context, 'TA123', {
    from: '2026-12-01',
    to: '2026-12-15',
  });
  assert.equal(transactions[0]?.type, 'other');
  assert.equal(transactions[0]?.symbol, 'AAPL');
  assert.equal(transactions[0]?.fee, '1');
  const orders = await connector.getOrders(context, 'TA123', {
    from: '2026-12-01',
    to: '2026-12-15',
  });
  assert.equal(orders[0]?.id, '9001');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.timeInForce, 'day');
  assert.equal(orders[0]?.expiresAt, '2026-12-10T20:00:00.000Z');
  assertReadOnly(http);

  const liveHttp = new MockHttpClient((_request, url) => {
    assert.equal(url.origin, 'https://api.tradier.com');
    return jsonBody({ profile: { account: { account_number: 'LIVE1', type: 'cash' } } });
  });
  const live = await connector.listAccounts({
    userId: 'user-1',
    credentials: { accessToken: 'test-tradier-token' },
    http: liveHttp,
    clock,
  });
  assert.equal(live[0]?.isDemo, false);
  assert.equal(live[0]?.type, 'cash');
});

test('Tradier validates environment and maps errors without echoing tokens', async () => {
  const connector = new TradierConnector();
  const untouched = new MockHttpClient(() => jsonBody({}));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { accessToken: 'x', environment: 'demo' } },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  assert.equal(untouched.requests.length, 0);
  const http = new MockHttpClient(() => jsonBody({ message: 'bad token test-tradier-token' }, 401));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { accessToken: 'test-tradier-token' } },
        http,
        clock,
      }),
    (error: unknown) => {
      assertNoSecretLeak(error, ['test-tradier-token']);
      return isOpenBrokerError(error) && error.code === 'AUTH_FAILED';
    },
  );
});

test('Upstox connector reads profile, funds, positions, trades and orders', async () => {
  const credentials = { accessToken: 'test-upstox-token' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.origin, 'https://api.upstox.com');
    assert.equal(request.headers?.authorization, 'Bearer test-upstox-token');
    const path = url.pathname;
    if (path === '/v2/user/profile') {
      return jsonBody({ status: 'success', data: { user_id: 'UP123', user_name: 'Jay' } });
    }
    if (path === '/v2/user/get-funds-and-margin') {
      return jsonBody({
        status: 'success',
        data: {
          equity: {
            available_cash: '5000',
            available_margin: '8000',
            net: '5500',
            equity_market_value: '500',
          },
        },
      });
    }
    if (path === '/v2/portfolio/short-term-positions') {
      return jsonBody({
        status: 'success',
        data: [
          {
            trading_symbol: 'RELIANCE',
            exchange: 'NSE',
            quantity: '5',
            average_price: '2000',
            last_price: '2100',
            market_value: '10500',
            pnl: '500',
          },
        ],
      });
    }
    if (path === '/v2/portfolio/long-term-holdings') return jsonBody({ status: 'success', data: [] });
    if (path === '/v2/order/trades/get-trades-for-day') {
      return jsonBody({
        status: 'success',
        data: [
          {
            trade_id: 'T1',
            trading_symbol: 'RELIANCE',
            transaction_type: 'BUY',
            quantity: '5',
            price: '2000',
            trade_timestamp: '2026-12-15T09:30:00Z',
          },
        ],
      });
    }
    if (path === '/v2/order/retrieve-all') {
      return jsonBody({
        status: 'success',
        data: [
          {
            order_id: 'O1',
            trading_symbol: 'RELIANCE',
            transaction_type: 'BUY',
            order_type: 'LIMIT',
            order_status: 'complete',
            validity: 'DAY',
            quantity: '5',
            filled_quantity: '5',
            price: '2000',
            trigger_price: '0',
            average_price: '2000',
            order_timestamp: '2026-12-15T09:29:00Z',
            update_time: '2026-12-15T09:30:00Z',
          },
        ],
      });
    }
    throw new Error(`Unexpected Upstox URL: ${url.toString()}`);
  });
  const connector = new UpstoxConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'UP123');
  assert.equal(accounts[0]?.currency, 'INR');
  const balances = await connector.getBalances(context, 'UP123');
  assert.equal(balances[0]?.cash, '5000');
  assert.equal(balances[0]?.buyingPower, '8000');
  assert.equal(balances[0]?.totalValue, '5500');
  const positions = await connector.getPositions(context, 'UP123');
  assert.equal(positions[0]?.symbol, 'RELIANCE');
  assert.equal(positions[0]?.costBasis, '10000');
  assert.equal(positions[0]?.unrealizedPnl, '500');
  const transactions = await connector.getTransactions(context, 'UP123', {
    from: '2026-12-15',
    to: '2026-12-15',
  });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-10000');
  const orders = await connector.getOrders(context, 'UP123', {
    from: '2026-12-15',
    to: '2026-12-15',
  });
  assert.equal(orders[0]?.id, 'O1');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.timeInForce, 'day');
  assertReadOnly(http);
});

test('Upstox maps envelope errors without echoing tokens', async () => {
  const credentials = { accessToken: 'secret-upstox-token' };
  const http = new MockHttpClient(() =>
    jsonBody({
      status: 'error',
      errors: [{ code: 'UDAPI100050', message: 'Invalid token secret-upstox-token' }],
    }),
  );
  const connector = new UpstoxConnector();
  await assert.rejects(
    () => connector.listAccounts({ userId: 'user-1', credentials, http, clock }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.accessToken]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('Webull connector signs HMAC requests and reads accounts, balances, positions and orders', async () => {
  const credentials = {
    appKey: 'test-webull-app-key',
    appSecret: 'test-webull-app-secret',
    accessToken: 'test-webull-access-token',
  };
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.origin, 'https://api.webull.com');
    assert.equal(request.headers?.['x-app-key'], credentials.appKey);
    assert.equal(request.headers?.['x-access-token'], credentials.accessToken);
    assert.equal(request.headers?.['x-signature-algorithm'], 'HMAC-SHA256');
    assert.equal(request.headers?.['x-signature-version'], '1.0');
    assert.equal(request.headers?.['x-version'], 'v3');
    assert.ok(request.headers?.['x-signature']);
    assert.ok(request.headers?.['x-signature-nonce']);
    const path = url.pathname;
    if (path === '/trading/accounts/list') {
      return jsonBody({
        data: [{ account_id: 'WB1', account_type: 'MARGIN', currency: 'USD' }],
      });
    }
    if (path === '/trading/assets/balances/get') {
      assert.equal(url.searchParams.get('account_id'), 'WB1');
      return jsonBody({
        data: {
          currency: 'USD',
          cash_balance: '5000',
          buying_power: '10000',
          market_value: '1500',
          total_equity: '6500',
        },
      });
    }
    if (path === '/trading/assets/positions/list') {
      return jsonBody({
        data: {
          positions: [
            {
              position_id: 'WBP1',
              symbol: 'AAPL',
              quantity: '3',
              cost_price: '200',
              last_price: '210',
              market_value: '630',
              unrealized_pnl: '30',
              currency: 'USD',
            },
          ],
        },
      });
    }
    if (path === '/trading/orders/open-orders/list') {
      return jsonBody({ data: { orders: [] } });
    }
    if (path === '/trading/orders/historical-orders/list') {
      assert.equal(url.searchParams.get('account_id'), 'WB1');
      return jsonBody({
        data: {
          orders: [
            {
              order_id: 'WBO1',
              symbol: 'AAPL',
              side: 'BUY',
              order_type: 'LIMIT',
              status: 'FILLED',
              quantity: '3',
              filled_quantity: '3',
              limit_price: '200',
              avg_fill_price: '200',
              time_in_force: 'DAY',
              currency: 'USD',
              created_time: '2026-12-10T14:00:00Z',
              updated_time: '2026-12-10T14:01:00Z',
            },
          ],
          has_more: false,
        },
      });
    }
    throw new Error(`Unexpected Webull URL: ${url.toString()}`);
  });
  const connector = new WebullConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'WB1');
  assert.equal(accounts[0]?.type, 'margin');
  const balances = await connector.getBalances(context, 'WB1');
  assert.equal(balances[0]?.cash, '5000');
  assert.equal(balances[0]?.totalValue, '6500');
  const positions = await connector.getPositions(context, 'WB1');
  assert.equal(positions[0]?.costBasis, '600');
  assert.equal(positions[0]?.marketValue, '630');
  const transactions = await connector.getTransactions(context, 'WB1');
  assert.deepEqual(transactions, []);
  const orders = await connector.getOrders(context, 'WB1', {
    from: '2026-12-01',
    to: '2026-12-15',
  });
  assert.equal(orders[0]?.id, 'WBO1');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.limitPrice, '200');
  assertReadOnly(http);
});

test('Webull validates credentials and maps errors without echoing secrets', async () => {
  const connector = new WebullConnector();
  const untouched = new MockHttpClient(() => jsonBody({}));
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials: { appKey: 'a', appSecret: 'b' } },
        http: untouched,
        clock,
      }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'INVALID_INPUT',
  );
  assert.equal(untouched.requests.length, 0);
  const credentials = {
    appKey: 'secret-webull-key',
    appSecret: 'secret-webull-secret',
    accessToken: 'secret-webull-token',
  };
  const http = new MockHttpClient(() =>
    jsonBody({ message: 'bad signature secret-webull-key secret-webull-secret secret-webull-token' }, 401),
  );
  await assert.rejects(
    () =>
      connector.connect({
        userId: 'user-1',
        auth: { type: 'credentials', credentials },
        http,
        clock,
      }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.appKey, credentials.appSecret, credentials.accessToken]);
      assert.equal(isOpenBrokerError(error) && error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('Zerodha connector uses Kite token auth and reads profile, margins, positions, holdings, trades and orders', async () => {
  const credentials = { apiKey: 'test-kite-key', accessToken: 'test-kite-access-token' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(url.origin, 'https://api.kite.trade');
    assert.equal(request.headers?.['X-Kite-Version'], '3');
    assert.equal(request.headers?.authorization, 'token test-kite-key:test-kite-access-token');
    const path = url.pathname;
    if (path === '/user/profile') {
      return jsonBody({ status: 'success', data: { user_id: 'KITE1', user_name: 'Jay' } });
    }
    if (path === '/user/margins') {
      return jsonBody({
        status: 'success',
        data: {
          equity: {
            enabled: true,
            net: '5500',
            available: { cash: '5000', live_balance: '5000', opening_balance: '4500' },
          },
        },
      });
    }
    if (path === '/portfolio/positions') {
      return jsonBody({
        status: 'success',
        data: {
          net: [
            {
              tradingsymbol: 'INFY',
              exchange: 'NSE',
              product: 'CNC',
              quantity: 4,
              average_price: 1500,
              last_price: 1550,
              value: 6200,
              unrealised: 200,
              multiplier: 1,
            },
          ],
          day: [],
        },
      });
    }
    if (path === '/portfolio/holdings') return jsonBody({ status: 'success', data: [] });
    if (path === '/trades') {
      return jsonBody({
        status: 'success',
        data: [
          {
            trade_id: 'TR1',
            order_id: 'OR1',
            exchange: 'NSE',
            tradingsymbol: 'INFY',
            transaction_type: 'BUY',
            quantity: 4,
            price: 1500,
            trade_timestamp: '2026-12-15T09:30:00Z',
          },
        ],
      });
    }
    if (path === '/orders') {
      return jsonBody({
        status: 'success',
        data: [
          {
            order_id: 'OR1',
            exchange: 'NSE',
            tradingsymbol: 'INFY',
            transaction_type: 'BUY',
            order_type: 'LIMIT',
            quantity: 4,
            filled_quantity: 4,
            price: 1500,
            trigger_price: 0,
            average_price: 1500,
            status: 'COMPLETE',
            validity: 'DAY',
            product: 'CNC',
            order_timestamp: '2026-12-15T09:29:00Z',
            exchange_update_timestamp: '2026-12-15T09:30:00Z',
          },
        ],
      });
    }
    throw new Error(`Unexpected Zerodha URL: ${url.toString()}`);
  });
  const connector = new ZerodhaConnector();
  const connected = await connector.connect({
    userId: 'user-1',
    auth: { type: 'credentials', credentials },
    http,
    clock,
  });
  assert.equal(connected.status, 'connected');
  const context = { userId: 'user-1', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'KITE1');
  assert.equal(accounts[0]?.currency, 'INR');
  const balances = await connector.getBalances(context, 'KITE1');
  assert.equal(balances[0]?.cash, '5000');
  assert.equal(balances[0]?.totalValue, '5500');
  const positions = await connector.getPositions(context, 'KITE1');
  assert.equal(positions[0]?.symbol, 'INFY');
  assert.equal(positions[0]?.costBasis, '6000');
  assert.equal(positions[0]?.unrealizedPnl, '200');
  const transactions = await connector.getTransactions(context, 'KITE1', {
    from: '2026-12-15',
    to: '2026-12-15',
  });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-6000');
  const orders = await connector.getOrders(context, 'KITE1', {
    from: '2026-12-15',
    to: '2026-12-15',
  });
  assert.equal(orders[0]?.id, 'OR1');
  assert.equal(orders[0]?.status, 'filled');
  assert.equal(orders[0]?.timeInForce, 'day');
  assertReadOnly(http);
});

test('Zerodha maps envelope errors without echoing credentials', async () => {
  const credentials = { apiKey: 'secret-kite-key', accessToken: 'secret-kite-token' };
  const http = new MockHttpClient(() =>
    jsonBody({
      status: 'error',
      error_type: 'TokenException',
      message: 'Invalid token secret-kite-key secret-kite-token',
    }),
  );
  const connector = new ZerodhaConnector();
  await assert.rejects(
    () => connector.listAccounts({ userId: 'user-1', credentials, http, clock }),
    (error: unknown) => {
      assertNoSecretLeak(error, [credentials.apiKey, credentials.accessToken]);
      assert.ok(isOpenBrokerError(error));
      assert.equal(error.code, 'AUTH_FAILED');
      return true;
    },
  );
});

test('live-check resolves new broker aliases and runs a new connector with env credentials', async () => {
  assert.equal(resolveLiveCheckBroker('ibkr', {}), 'INTERACTIVE_BROKERS');
  assert.equal(resolveLiveCheckBroker('kite', {}), 'ZERODHA');
  assert.equal(
    resolveLiveCheckBroker(undefined, {
      BINANCE_API_KEY: 'key',
      BINANCE_API_SECRET: 'secret',
    }),
    'BINANCE',
  );
  const binanceHttp = new MockHttpClient((_request, url) => {
    if (url.pathname === '/api/v3/account') {
      return jsonBody({ uid: 1, balances: [{ asset: 'USDT', free: '100', locked: '0' }] });
    }
    if (url.pathname === '/api/v3/openOrders') return jsonBody([]);
    if (url.pathname === '/api/v3/myTrades') return jsonBody([]);
    if (url.pathname === '/api/v3/allOrders') return jsonBody([]);
    throw new Error(`Unexpected live-check Binance URL: ${url.toString()}`);
  });
  const summary = await runLiveCheck({
    brokerId: 'BINANCE',
    env: { BINANCE_API_KEY: 'test-key', BINANCE_API_SECRET: 'test-secret' },
    httpClient: binanceHttp,
  });
  assert.deepEqual(summary, {
    brokerId: 'BINANCE',
    status: 'ok',
    accounts: 1,
    balances: 1,
    positions: 1,
    transactions: 0,
  });
  assert.ok(!JSON.stringify(summary).includes('test-secret'));
});

test('live-check reports missing env vars for new connectors without printing secrets', async () => {
  const summary = await runLiveCheck({
    brokerId: 'COINBASE',
    env: { COINBASE_API_KEY_NAME: 'SECRET_KEY_NAME_DO_NOT_PRINT' },
  });
  assert.equal(summary.status, 'error');
  assert.equal(summary.error?.code, 'INVALID_INPUT');
  assert.ok(summary.error?.message.includes('COINBASE_PRIVATE_KEY'));
  assert.ok(!JSON.stringify(summary).includes('SECRET_KEY_NAME_DO_NOT_PRINT'));
  const unknown = await runLiveCheck({ brokerId: 'NOT_A_BROKER', env: {} });
  assert.equal(unknown.status, 'error');
  assert.equal(unknown.error?.code, 'INVALID_INPUT');
});
