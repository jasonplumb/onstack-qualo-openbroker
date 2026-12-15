import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MemoryStorage,
  OpenBrokerError,
  createOpenBroker,
  decryptCredentials,
  generateEncryptionKey,
  isOpenBrokerError,
  parseEncryptionKey,
  type Connector,
  type ConnectorContext,
  type ConnectorMetadata,
  type ConnectRequest,
  type ConnectResponse,
} from '../src/index.js';

class OAuthDemoConnector implements Connector {
  readonly metadata: ConnectorMetadata = {
    id: 'OAUTH_DEMO',
    name: 'OAuth Demo',
    version: '1.0.0',
    authType: 'oauth',
    capabilities: { read: true, write: false },
  };

  async connect(request: ConnectRequest): Promise<ConnectResponse> {
    if (request.auth.type !== 'oauth') {
      throw new OpenBrokerError('NOT_SUPPORTED', 'OAuth demo needs OAuth.', {
        brokerId: this.metadata.id,
      });
    }
    if (request.auth.stage === 'begin') {
      return {
        status: 'oauth_required',
        authorizationUrl: 'https://broker.example/authorize?state=oauth-state',
        state: 'oauth-state',
        redirectUri: request.auth.redirectUri,
        transaction: 'connector-transaction',
      };
    }
    if (
      request.auth.code !== 'test-authorization-code' ||
      request.auth.transaction !== 'connector-transaction'
    ) {
      throw new OpenBrokerError('OAUTH_FAILED', 'OAuth callback was rejected.', {
        brokerId: this.metadata.id,
      });
    }
    return {
      status: 'connected',
      credentials: {
        accessToken: 'test-access-token',
        refreshToken: 'test-refresh-token',
      },
    };
  }

  async listAccounts(): Promise<never[]> {
    return [];
  }

  async getBalances(): Promise<never[]> {
    return [];
  }

  async getPositions(): Promise<never[]> {
    return [];
  }

  async getTransactions(): Promise<never[]> {
    return [];
  }

  async disconnect(_context: ConnectorContext): Promise<void> {}
}

test('OAuth begin and complete encrypt tokens and store a connection', async () => {
  const storage = new MemoryStorage();
  const encryptionKey = generateEncryptionKey();
  const openbroker = createOpenBroker({
    storage,
    encryptionKey,
    connectors: [new OAuthDemoConnector()],
  });

  const start = await openbroker.beginOAuth(
    'oauth_demo',
    'user-a',
    'https://app.example/oauth/callback',
  );
  assert.equal(start.state, 'oauth-state');
  assert.equal(start.transaction, 'connector-transaction');
  assert.equal(start.redirectUri, 'https://app.example/oauth/callback');
  assert.match(start.authorizationUrl, /^https:\/\/broker\.example\/authorize/);
  assert.equal(await openbroker.getConnection('user-a', 'OAUTH_DEMO'), null);

  const connection = await openbroker.completeOAuth('oauth_demo', 'user-a', {
    code: 'test-authorization-code',
    state: start.state,
    redirectUri: start.redirectUri,
    transaction: start.transaction,
  });
  assert.equal(connection.brokerId, 'OAUTH_DEMO');

  const stored = await storage.getConnection('user-a', 'OAUTH_DEMO');
  assert.ok(stored);
  assert.ok(!JSON.stringify(stored).includes('test-access-token'));
  assert.deepEqual(
    decryptCredentials(
      stored.credentials,
      parseEncryptionKey(encryptionKey),
      'user-a',
      'OAUTH_DEMO',
    ),
    {
      accessToken: 'test-access-token',
      refreshToken: 'test-refresh-token',
    },
  );

  await assert.rejects(
    () => openbroker.completeOAuth('oauth_demo', 'user-a', { code: 'wrong-code' }),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'OAUTH_FAILED',
  );
  await assert.rejects(
    () => openbroker.beginOAuth('TRADING212', 'user-a'),
    (error: unknown) => isOpenBrokerError(error) && error.code === 'NOT_SUPPORTED',
  );
});
