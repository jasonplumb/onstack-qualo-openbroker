import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDefaultRegistry, isOpenBrokerError } from '../src/index.js';
import type { Connector, Credentials } from '../src/index.js';
import {
  CapitalComConnector,
  FioConnector,
  FreedomConnector,
  IndexaConnector,
  NdaxConnector,
  PublicConnector,
  TastytradeConnector,
} from '../src/index.js';
import { MockHttpClient, jsonBody } from './helpers.js';

const clock = (): Date => new Date('2026-12-15T12:00:00.000Z');

test('batch 4 connectors are registered read-only', () => {
  const registry = createDefaultRegistry();
  const ids = ['PUBLIC', 'TASTYTRADE', 'CAPITAL_COM', 'NDAX', 'FREEDOM', 'FIO', 'INDEXA'];
  for (const id of ids) {
    const connector = registry.get(id);
    assert.ok(connector);
    assert.equal(connector.metadata.id, id);
    assert.deepEqual(connector.metadata.capabilities, { read: true, write: false });
    assert.ok(connector.metadata.documentationUrl);
    assert.ok(connector.metadata.icon);
  }
});

test('Public connector reads accounts, balances, positions and history', async () => {
  const credentials = { apiKey: 'public-secret-token' };
  const http = new MockHttpClient((request, url) => {
    if (url.pathname === '/userapiauthservice/personal/access-tokens') {
      assert.equal(request.method, 'POST');
      return jsonBody({ accessToken: 'public-access-token' });
    }
    assert.equal(request.headers?.Authorization, 'Bearer public-access-token');
    if (url.pathname === '/userapigateway/trading/account') {
      return jsonBody({ accounts: [{ accountId: 'acc1', displayName: 'Individual', accountType: 'INDIVIDUAL' }] });
    }
    if (url.pathname === '/userapigateway/trading/acc1/portfolio/v2') {
      return jsonBody({
        accountId: 'acc1',
        cash: '100',
        buyingPower: '50',
        totalAccountValue: '400',
        positions: [
          {
            instrument: { symbol: 'AAPL', name: 'Apple Inc.', type: 'EQUITY' },
            quantity: '2',
            currentValue: '300',
            costBasis: { totalCost: '250', unitCost: '125', gainValue: '50' },
          },
        ],
      });
    }
    if (url.pathname === '/userapigateway/trading/acc1/history') {
      return jsonBody({
        transactions: [
          {
            id: 't1',
            timestamp: '2026-12-01T10:00:00Z',
            type: 'TRADE',
            side: 'BUY',
            symbol: 'AAPL',
            quantity: '2',
            netAmount: '-300',
            fees: '1',
            description: 'Buy AAPL',
          },
        ],
      });
    }
    throw new Error(`Unexpected Public URL: ${url.toString()}`);
  });
  const connector = new PublicConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'acc1');
  const balances = await connector.getBalances(context, 'acc1');
  assert.equal(balances[0]?.cash, '100');
  assert.equal(balances[0]?.buyingPower, '50');
  assert.equal(balances[0]?.marketValue, '300');
  assert.equal(balances[0]?.totalValue, '400');
  const positions = await connector.getPositions(context, 'acc1');
  assert.equal(positions[0]?.quantity, '2');
  assert.equal(positions[0]?.averagePrice, '125');
  assert.equal(positions[0]?.unrealizedPnl, '50');
  const transactions = await connector.getTransactions(context, 'acc1', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-300');
  assert.equal(transactions[0]?.fee, '1');
});

test('tastytrade connector reads accounts, balances, positions and transactions', async () => {
  const credentials = { clientId: 'tt-client', clientSecret: 'tt-secret', refreshToken: 'tt-refresh' };
  const http = new MockHttpClient((request, url) => {
    if (url.pathname === '/oauth/token') {
      assert.equal(request.method, 'POST');
      return jsonBody({ access_token: 'tt-access-token' });
    }
    assert.equal(request.headers?.Authorization, 'Bearer tt-access-token');
    assert.ok(request.headers?.['User-Agent']);
    if (url.pathname === '/customers/me/accounts') {
      return jsonBody({ data: { items: [{ account: { 'account-number': '5XX12345' } }] } });
    }
    if (url.pathname === '/accounts/5XX12345/balances') {
      return jsonBody({ data: { 'cash-balance': 1000, 'buying-power': 2000, 'net-liquidating-value': 5000, currency: 'USD' } });
    }
    if (url.pathname === '/accounts/5XX12345/positions') {
      return jsonBody({ data: { items: [{ symbol: 'AAPL', 'instrument-type': 'Equity', quantity: -10, 'mark-price': 150, 'average-open-price': 140, multiplier: 1 }] } });
    }
    if (url.pathname === '/accounts/5XX12345/transactions') {
      return jsonBody({
        data: {
          items: [
            {
              id: 1,
              'transaction-date': '2026-12-01T10:00:00.000+00:00',
              action: 'Buy to Open',
              'transaction-type': 'Trade',
              symbol: 'AAPL',
              quantity: 5,
              price: 150,
              'net-value': -750,
              'total-fees': 1,
              description: 'Buy AAPL',
            },
          ],
        },
      });
    }
    throw new Error(`Unexpected tastytrade URL: ${url.toString()}`);
  });
  const connector = new TastytradeConnector();
  assert.equal(connector.metadata.authType, 'oauth');
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, '5XX12345');
  const balances = await connector.getBalances(context, '5XX12345');
  assert.equal(balances[0]?.cash, '1000');
  assert.equal(balances[0]?.totalValue, '5000');
  const positions = await connector.getPositions(context, '5XX12345');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '10');
  assert.equal(positions[0]?.marketValue, '1500');
  const transactions = await connector.getTransactions(context, '5XX12345', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'buy');
  assert.equal(transactions[0]?.amount, '-750');
});

test('Capital.com connector reads accounts, positions and transactions', async () => {
  const credentials = { apiKey: 'cap-key', identifier: 'user@example.com', password: 'cap-pass' };
  const http = new MockHttpClient((request, url) => {
    if (request.method === 'POST' && url.pathname === '/api/v1/session') {
      assert.equal(request.headers?.['X-CAP-API-KEY'], 'cap-key');
      return jsonBody({ clientId: 'c1', accountId: 'acc1' }, 200, { cst: 'cst-token', 'x-security-token': 'sec-token' });
    }
    assert.equal(request.headers?.CST, 'cst-token');
    assert.equal(request.headers?.['X-SECURITY-TOKEN'], 'sec-token');
    if (url.pathname === '/api/v1/accounts') {
      return jsonBody({ accounts: [{ accountId: 'acc1', accountName: 'USD', currency: 'USD', balance: { balance: 92.89, available: 64.66 } }] });
    }
    if (url.pathname === '/api/v1/positions') {
      return jsonBody({ positions: [{ position: { size: 10, direction: 'BUY', level: 2.764, upl: -0.05, currency: 'USD' }, market: { epic: 'NATURALGAS', instrumentName: 'Natural Gas', instrumentType: 'COMMODITIES' } }] });
    }
    if (url.pathname === '/api/v1/history/transactions') {
      return jsonBody({
        transactions: [
          { dateUtc: '2026-12-02T10:00:00.000', transactionType: 'DEPOSIT', reference: '124', size: '100', currency: 'USD', status: 'PROCESSED' },
          { dateUtc: '2026-12-01T10:00:00.000', transactionType: 'TRADE', instrumentName: 'US500', note: 'Trade closed', reference: '123', size: '1.05', currency: 'USD', status: 'PROCESSED' },
        ],
      });
    }
    throw new Error(`Unexpected Capital.com URL: ${url.toString()}`);
  });
  const connector = new CapitalComConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'acc1');
  assert.equal(balances[0]?.cash, '92.89');
  assert.equal(balances[0]?.buyingPower, '64.66');
  const positions = await connector.getPositions(context, 'acc1');
  assert.equal(positions[0]?.symbol, 'NATURALGAS');
  assert.equal(positions[0]?.marketValue, '27.64');
  assert.equal(positions[0]?.unrealizedPnl, '-0.05');
  const transactions = await connector.getTransactions(context, 'acc1', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.amount, '100');
  assert.equal(transactions[1]?.type, 'other');
  assert.equal(transactions[1]?.quantity, '1.05');
});

test('NDAX connector reads accounts, balances and movements', async () => {
  const credentials = { apiKey: 'ndax-key', apiSecret: Buffer.from('ndax-secret').toString('base64'), passphrase: 'ndax-pass' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-NDAX-API-KEY'], 'ndax-key');
    assert.equal(request.headers?.['X-NDAX-PASSPHRASE'], 'ndax-pass');
    assert.ok(request.headers?.['X-NDAX-SIGNED']);
    if (url.pathname === '/accounts') {
      return jsonBody({ message: [{ account_id: 'a1', asset: 'CAD', balance: '100', account_label: 'Cash' }] });
    }
    if (url.pathname === '/accounts/a1/movements') {
      return jsonBody({ message: [{ movement_id: 'm1', movement_type: 'deposit', change: '100', movement_timestamp: 1796119200000 }] });
    }
    throw new Error(`Unexpected NDAX URL: ${url.toString()}`);
  });
  const connector = new NdaxConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'a1');
  assert.equal(accounts[0]?.currency, 'CAD');
  const balances = await connector.getBalances(context, 'a1');
  assert.equal(balances[0]?.cash, '100');
  const positions = await connector.getPositions(context, 'a1');
  assert.equal(positions[0]?.quantity, '100');
  const transactions = await connector.getTransactions(context, 'a1', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'deposit');
  assert.equal(transactions[0]?.amount, '100');
});

test('Freedom24 connector reads balances and positions', async () => {
  const credentials = { apiKey: 'freedom-public', apiSecret: 'freedom-private' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-NtApi-PublicKey'], 'freedom-public');
    assert.ok(request.headers?.['X-NtApi-Sig']);
    if (url.pathname === '/api/getPositionJson') {
      return jsonBody({
        result: {
          ps: {
            acc: [{ curr: 'USD', s: 12500.35 }],
            pos: [{ i: 'AAPL.US', name: 'Apple Inc.', q: -100, mkt_price: 180.5, price_a: 175, open_bal: 17500, market_value: 18050, curr: 'USD' }],
          },
        },
      });
    }
    throw new Error(`Unexpected Freedom24 URL: ${url.toString()}`);
  });
  const connector = new FreedomConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const balances = await connector.getBalances(context, 'freedom-main');
  assert.equal(balances[0]?.cash, '12500.35');
  const positions = await connector.getPositions(context, 'freedom-main');
  assert.equal(positions[0]?.side, 'short');
  assert.equal(positions[0]?.quantity, '100');
  assert.equal(positions[0]?.marketValue, '18050');
  assert.deepEqual(await connector.getTransactions(context, 'freedom-main'), []);
});

test('Fio connector reads balance and statement transactions', async () => {
  const credentials = { apiKey: 'fio-token' };
  const http = new MockHttpClient((request, url) => {
    if (/^\/v1\/rest\/(last|periods)\/fio-token\/.*transactions\.json$/.test(url.pathname)) {
      assert.equal(request.headers?.accept, 'application/json');
      return jsonBody({
        accountStatement: {
          info: { accountId: '1', bankId: '2010', currency: 'CZK', iban: 'CZ123', closingBalance: '1000' },
          transactionList: {
            transaction: [
              {
                column0: { value: '2026-12-01+0100', name: 'Datum' },
                column1: { value: '-100', name: 'Objem' },
                column8: { value: 'Karta', name: 'Typ' },
                column14: { value: 'CZK', name: 'Mena' },
                column16: { value: 'Card payment', name: 'Zprava' },
                column22: { value: '9', name: 'ID' },
              },
            ],
          },
        },
      });
    }
    throw new Error(`Unexpected Fio URL: ${url.toString()}`);
  });
  const connector = new FioConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.name, 'CZ123');
  const balances = await connector.getBalances(context, 'fio-main');
  assert.equal(balances[0]?.cash, '1000');
  assert.deepEqual(await connector.getPositions(context, 'fio-main'), []);
  const transactions = await connector.getTransactions(context, 'fio-main', { from: '2026-01-01' });
  assert.equal(transactions[0]?.type, 'withdrawal');
  assert.equal(transactions[0]?.amount, '-100');
  assert.equal(transactions[0]?.tradeDate, '2026-11-30T23:00:00.000Z');
});

test('Indexa connector reads accounts, balances and positions', async () => {
  const credentials = { apiKey: 'indexa-token' };
  const http = new MockHttpClient((request, url) => {
    assert.equal(request.headers?.['X-AUTH-TOKEN'], 'indexa-token');
    if (url.pathname === '/users/me') {
      return jsonBody({ accounts: [{ account_number: 'NK1', status: 'active', type: 'mutual' }] });
    }
    if (url.pathname === '/accounts/NK1/portfolio') {
      return jsonBody({
        portfolio: { account_number: 'NK1', cash_amount: 100, instruments_amount: 900, total_amount: 1000 },
        instrument_accounts: [
          { amount: 900, positions: [{ amount: 900, instrument: { isin_code: 'IE00', name: 'Global Fund' }, price: 10, titles: 90 }] },
        ],
      });
    }
    throw new Error(`Unexpected Indexa URL: ${url.toString()}`);
  });
  const connector = new IndexaConnector();
  await connector.connect({ userId: 'u', auth: { type: 'credentials', credentials }, http, clock });
  const context = { userId: 'u', credentials, http, clock };
  const accounts = await connector.listAccounts(context);
  assert.equal(accounts[0]?.id, 'NK1');
  const balances = await connector.getBalances(context, 'NK1');
  assert.equal(balances[0]?.cash, '100');
  assert.equal(balances[0]?.totalValue, '1000');
  const positions = await connector.getPositions(context, 'NK1');
  assert.equal(positions[0]?.symbol, 'IE00');
  assert.equal(positions[0]?.quantity, '90');
  assert.equal(positions[0]?.marketValue, '900');
  assert.deepEqual(await connector.getTransactions(context, 'NK1'), []);
});

test('Batch 4 connectors map auth errors and never echo credentials', async () => {
  const cases: Array<{ connector: Connector; credentials: Credentials; secrets: string[] }> = [
    { connector: new PublicConnector(), credentials: { apiKey: 'pub-secret-key' }, secrets: ['pub-secret-key'] },
    { connector: new TastytradeConnector(), credentials: { clientId: 'tt-secret-key', clientSecret: 'tt-secret-value', refreshToken: 'tt-secret-refresh' }, secrets: ['tt-secret-key', 'tt-secret-value', 'tt-secret-refresh'] },
    { connector: new CapitalComConnector(), credentials: { apiKey: 'cap-secret-key', identifier: 'cap-user', password: 'cap-secret-pass' }, secrets: ['cap-secret-key', 'cap-secret-pass'] },
    { connector: new NdaxConnector(), credentials: { apiKey: 'ndax-secret-key', apiSecret: Buffer.from('ndax-secret-value').toString('base64'), passphrase: 'ndax-secret-pass' }, secrets: ['ndax-secret-key', 'ndax-secret-pass'] },
    { connector: new FreedomConnector(), credentials: { apiKey: 'freedom-secret-key', apiSecret: 'freedom-secret-value' }, secrets: ['freedom-secret-key', 'freedom-secret-value'] },
    { connector: new FioConnector(), credentials: { apiKey: 'fio-secret-token' }, secrets: ['fio-secret-token'] },
    { connector: new IndexaConnector(), credentials: { apiKey: 'indexa-secret-token' }, secrets: ['indexa-secret-token'] },
  ];
  for (const entry of cases) {
    const secret = entry.secrets[entry.secrets.length - 1] as string;
    const http = new MockHttpClient(() => jsonBody({ message: `invalid ${secret}`, error: `invalid ${secret}`, title: `invalid ${secret}` }, 401));
    await assert.rejects(
      () => entry.connector.connect({ userId: 'u', auth: { type: 'credentials', credentials: entry.credentials }, http, clock }),
      (error: unknown) => {
        assert.ok(isOpenBrokerError(error));
        assert.equal(error.code, 'AUTH_FAILED');
        const serialized = JSON.stringify({ message: error.message, details: error.details });
        for (const value of entry.secrets) assert.ok(!serialized.includes(value), `${entry.connector.metadata.id} error output must not contain a credential: ${serialized}`);
        return true;
      },
    );
  }
});
