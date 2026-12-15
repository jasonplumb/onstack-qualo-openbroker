import { createOpenBroker, generateEncryptionKey, MemoryStorage } from '../src/index.js';

async function main(): Promise<void> {
  // MemoryStorage and a fresh random key are for this local demo only.
  // In a real app, supply your own StorageAdapter and a stable key from a secret manager.
  const openbroker = createOpenBroker({
    storage: new MemoryStorage(),
    encryptionKey: generateEncryptionKey(),
  });

  const userId = 'demo-user';

  // No broker keys are needed for the DEMO connector.
  await openbroker.connect('DEMO', userId, {});
  const connectedBrokerIds = ['DEMO'];

  // Optional: set ALPACA_API_KEY and ALPACA_API_SECRET to include a real Alpaca account.
  // Set ALPACA_ENVIRONMENT=paper for paper keys. Live is the default.
  const alpacaApiKey = process.env.ALPACA_API_KEY;
  const alpacaApiSecret = process.env.ALPACA_API_SECRET;
  if (alpacaApiKey && alpacaApiSecret) {
    await openbroker.connect('ALPACA', userId, {
      apiKey: alpacaApiKey,
      apiSecret: alpacaApiSecret,
      environment: process.env.ALPACA_ENVIRONMENT === 'paper' ? 'paper' : 'live',
    });
    connectedBrokerIds.push('ALPACA');
  }

  // One call syncs every connected broker for the user and returns normalized data.
  const result = await openbroker.sync(userId);
  const brokers = result.brokers.filter((broker) => connectedBrokerIds.includes(broker.brokerId));

  const demo = brokers.find((broker) => broker.brokerId === 'DEMO');
  if (demo === undefined || demo.status !== 'ok') {
    throw new Error('Demo sync did not return data.');
  }

  console.log(
    JSON.stringify(
      {
        userId: result.userId,
        syncedAt: result.syncedAt,
        brokers: brokers.map((broker) => ({
          brokerId: broker.brokerId,
          status: broker.status,
          ...(broker.error === undefined ? {} : { error: broker.error }),
          accounts: broker.accounts.map((entry) => ({
            account: entry.account,
            balances: entry.balances,
            positions: entry.positions,
            transactions: entry.transactions,
          })),
        })),
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Example failed.');
  process.exitCode = 1;
});
