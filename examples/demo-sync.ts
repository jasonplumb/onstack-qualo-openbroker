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

  // One call syncs every connected broker for the user and returns normalized data.
  const result = await openbroker.sync(userId);

  const demo = result.brokers.find((broker) => broker.brokerId === 'DEMO');
  if (demo === undefined || demo.status !== 'ok') {
    throw new Error('Demo sync did not return data.');
  }

  console.log(
    JSON.stringify(
      {
        userId: result.userId,
        syncedAt: result.syncedAt,
        brokers: [
          {
            brokerId: demo.brokerId,
            status: demo.status,
            accounts: demo.accounts.map((entry) => ({
              account: entry.account,
              balances: entry.balances,
              positions: entry.positions,
              transactions: entry.transactions,
            })),
          },
        ],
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
