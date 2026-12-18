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
        (request.url.includes('login.questrade.com') && method === 'POST') ||
        (request.url.includes('api.sahi.com') && method === 'POST') ||
        (request.url.includes('koreainvestment.com') && method === 'POST'),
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
    'IG',
    'ANGEL_ONE',
    'KIWOOM',
    'BITFLYER',
    'KIS',
    'OKX',
    'SAHI',
    'SHAKEPAY',
    'UPBIT',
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
    if (path === '/v2/accounts/a