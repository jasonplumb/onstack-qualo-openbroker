import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createOpenBroker,
  generateEncryptionKey,
  MemoryStorage,
  OpenBrokerError,
  isOpenBrokerError,
  toErrorInfo,
  type Credentials,
  type ErrorInfo,
  type HttpClient,
  type SyncErrorInfo,
} from '../index.js';
import { normalizeBrokerId } from '../core/registry.js';

export interface LiveCheckSummary {
  brokerId: string;
  status: 'ok' | 'error';
  accounts: number;
  balances: number;
  positions: number;
  transactions: number;
  error?: ErrorInfo | SyncErrorInfo;
}

interface LiveCheckTarget {
  brokerId: string;
  requiredEnv: string[];
  buildCredentials: (env: Record<string, string | undefined>) => Credentials;
}

function requiredEnvValue(
  env: Record<string, string | undefined>,
  name: string,
  brokerId: string,
): string {
  const value = env[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new OpenBrokerError('INVALID_INPUT', `${brokerId} live check needs ${name}.`, {
      brokerId,
    });
  }
  return value.trim();
}

function optionalEnvValue(
  env: Record<string, string | undefined>,
  name: string,
): string | undefined {
  const value = env[name];
  if (typeof value !== 'string' || value.trim().length === 0) return undefined;
  return value.trim();
}

const LIVE_CHECK_TARGETS: Record<string, LiveCheckTarget> = {
  ALPACA: {
    brokerId: 'ALPACA',
    requiredEnv: ['ALPACA_API_KEY', 'ALPACA_API_SECRET'],
    buildCredentials: (env) => {
      const environmentRaw = (optionalEnvValue(env, 'ALPACA_ENVIRONMENT') ?? 'live').toLowerCase();
      if (environmentRaw !== 'live' && environmentRaw !== 'paper') {
        throw new OpenBrokerError(
          'INVALID_INPUT',
          'ALPACA_ENVIRONMENT must be live or paper.',
          { brokerId: 'ALPACA' },
        );
      }
      return {
        apiKey: requiredEnvValue(env, 'ALPACA_API_KEY', 'ALPACA'),
        apiSecret: requiredEnvValue(env, 'ALPACA_API_SECRET', 'ALPACA'),
        environment: environmentRaw,
      };
    },
  },
  TRADING212: {
    brokerId: 'TRADING212',
    requiredEnv: ['T212_API_KEY', 'T212_API_SECRET'],
    buildCredentials: (env) => {
      const accountTypeRaw = (optionalEnvValue(env, 'T212_ACCOUNT_TYPE') ?? 'invest').toLowerCase();
      if (accountTypeRaw !== 'invest' && accountTypeRaw !== 'isa') {
        throw new OpenBrokerError(
          'INVALID_INPUT',
          'T212_ACCOUNT_TYPE must be invest or isa.',
          { brokerId: 'TRADING212' },
        );
      }
      const environmentRaw = (optionalEnvValue(env, 'T212_ENVIRONMENT') ?? 'live').toLowerCase();
      if (
        environmentRaw !== 'live' &&
        environmentRaw !== 'demo' &&
        environmentRaw !== 'practice'
      ) {
        throw new OpenBrokerError(
          'INVALID_INPUT',
          'T212_ENVIRONMENT must be live, demo or practice.',
          { brokerId: 'TRADING212' },
        );
      }
      return {
        apiKey: requiredEnvValue(env, 'T212_API_KEY', 'TRADING212'),
        apiSecret: requiredEnvValue(env, 'T212_API_SECRET', 'TRADING212'),
        accountType: accountTypeRaw,
        environment: environmentRaw === 'live' ? 'live' : 'demo',
      };
    },
  },
  ETORO: {
    brokerId: 'ETORO',
    requiredEnv: ['ETORO_API_KEY', 'ETORO_USER_KEY'],
    buildCredentials: (env) => ({
      apiKey: requiredEnvValue(env, 'ETORO_API_KEY', 'ETORO'),
      userKey: requiredEnvValue(env, 'ETORO_USER_KEY', 'ETORO'),
    }),
  },
  DEMO: {
    brokerId: 'DEMO',
    requiredEnv: [],
    buildCredentials: () => ({}),
  },
};

const LIVE_CHECK_ALIASES: Record<string, string> = {
  T212: 'TRADING212',
};

function liveCheckBrokerId(value: string): string {
  const id = normalizeBrokerId(value);
  return LIVE_CHECK_ALIASES[id] ?? id;
}

export const LIVE_CHECK_HELP = `Usage: npm run live-check -- --broker <ID> [--file <path>]

Runs connect and one sync for one connector, then prints a short JSON summary.
No credentials are printed or written. The default env file is .env.live-check.

Brokers and env vars:
  ALPACA      ALPACA_API_KEY, ALPACA_API_SECRET, optional ALPACA_ENVIRONMENT=live|paper
  TRADING212  T212_API_KEY, T212_API_SECRET, optional T212_ACCOUNT_TYPE=invest|isa
              optional T212_ENVIRONMENT=live|demo (practice is accepted as demo)
  ETORO       ETORO_API_KEY, ETORO_USER_KEY
  DEMO        no credentials

Options:
  --broker <ID>   Broker to check. Optional when exactly one broker has complete credentials.
  --file <path>   Env file to read. Default .env.live-check. Process env values take priority.
  --help          Show this help.
`;

/** Parse KEY=VALUE lines from a small local env file. Does not execute shell code. */
export function parseEnvFile(text: string): Record<string, string> {
  const output: Record<string, string> = {};
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const separator = withoutExport.indexOf('=');
    if (separator <= 0) continue;
    const key = withoutExport.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = withoutExport.slice(separator + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    output[key] = value;
  }
  return output;
}

/** Pick a broker from --broker, or the single broker with complete env credentials. */
export function resolveLiveCheckBroker(
  requested: string | undefined,
  env: Record<string, string | undefined>,
): string {
  if (requested !== undefined && requested.trim().length > 0) {
    const id = liveCheckBrokerId(requested);
    if (LIVE_CHECK_TARGETS[id] === undefined) {
      throw new OpenBrokerError(
        'INVALID_INPUT',
        `Unknown live-check broker ${id}. Use ALPACA, TRADING212, ETORO or DEMO.`,
        { brokerId: id },
      );
    }
    return id;
  }

  const candidates = Object.values(LIVE_CHECK_TARGETS)
    .filter(
      (target) =>
        target.brokerId !== 'DEMO' &&
        target.requiredEnv.every(
          (name) => typeof env[name] === 'string' && env[name]!.trim().length > 0,
        ),
    )
    .map((target) => target.brokerId);

  if (candidates.length === 1) return candidates[0]!;
  if (candidates.length > 1) {
    throw new OpenBrokerError(
      'INVALID_INPUT',
      `More than one broker has complete credentials (${candidates.join(', ')}). Use --broker <ID>.`,
    );
  }
  throw new OpenBrokerError(
    'INVALID_INPUT',
    'No broker has complete credentials. Set env vars or use --broker DEMO.',
  );
}

export interface RunLiveCheckOptions {
  brokerId: string;
  env: Record<string, string | undefined>;
  httpClient?: HttpClient;
  userId?: string;
}

function errorSummary(brokerId: string, error: unknown): LiveCheckSummary {
  return {
    brokerId,
    status: 'error',
    accounts: 0,
    balances: 0,
    positions: 0,
    transactions: 0,
    error: toErrorInfo(error, brokerId),
  };
}

/** Connect one broker and run one sync. Returns counts and a safe error only. */
export async function runLiveCheck(options: RunLiveCheckOptions): Promise<LiveCheckSummary> {
  const brokerId = liveCheckBrokerId(options.brokerId);
  const target = LIVE_CHECK_TARGETS[brokerId];
  if (target === undefined) {
    return errorSummary(
      brokerId,
      new OpenBrokerError('INVALID_INPUT', `Unknown live-check broker ${brokerId}.`, { brokerId }),
    );
  }

  try {
    const credentials = target.buildCredentials(options.env);
    const openbroker = createOpenBroker({
      storage: new MemoryStorage(),
      encryptionKey: generateEncryptionKey(),
      ...(options.httpClient === undefined ? {} : { httpClient: options.httpClient }),
    });
    const userId = options.userId ?? 'live-check-user';
    await openbroker.connect(brokerId, userId, credentials);
    const result = await openbroker.sync(userId);
    const broker = result.brokers.find((entry) => entry.brokerId === brokerId);
    if (broker === undefined) {
      return errorSummary(
        brokerId,
        new OpenBrokerError('BROKER_ERROR', 'Sync returned no result for this broker.', {
          brokerId,
        }),
      );
    }
    if (broker.status === 'error') {
      return {
        brokerId,
        status: 'error',
        accounts: 0,
        balances: 0,
        positions: 0,
        transactions: 0,
        error: broker.error ?? toErrorInfo(new Error('Broker sync failed.'), brokerId),
      };
    }
    let balances = 0;
    let positions = 0;
    let transactions = 0;
    for (const entry of broker.accounts) {
      balances += entry.balances.length;
      positions += entry.positions.length;
      transactions += entry.transactions.length;
    }
    return {
      brokerId,
      status: 'ok',
      accounts: broker.accounts.length,
      balances,
      positions,
      transactions,
    };
  } catch (error) {
    return errorSummary(brokerId, error);
  }
}

interface CliArgs {
  broker?: string;
  file?: string;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { help: false };
  let positional: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--broker') {
      const value = argv[index + 1];
      if (value === undefined) {
        throw new OpenBrokerError('INVALID_INPUT', '--broker needs a broker id.');
      }
      args.broker = value;
      index += 1;
    } else if (arg.startsWith('--broker=')) {
      args.broker = arg.slice('--broker='.length);
    } else if (arg === '--file') {
      const value = argv[index + 1];
      if (value === undefined) {
        throw new OpenBrokerError('INVALID_INPUT', '--file needs a path.');
      }
      args.file = value;
      index += 1;
    } else if (arg.startsWith('--file=')) {
      args.file = arg.slice('--file='.length);
    } else if (!arg.startsWith('-') && positional === undefined) {
      positional = arg;
    } else {
      throw new OpenBrokerError('INVALID_INPUT', `Unknown argument: ${arg}`);
    }
  }
  if (args.broker === undefined && positional !== undefined) args.broker = positional;
  return args;
}

function loadEnvFile(filePath: string, explicit: boolean): Record<string, string> {
  const resolved = resolve(process.cwd(), filePath);
  if (!existsSync(resolved)) {
    if (explicit) {
      throw new OpenBrokerError('INVALID_INPUT', `Env file not found: ${filePath}`);
    }
    return {};
  }
  let text: string;
  try {
    text = readFileSync(resolved, 'utf8');
  } catch {
    throw new OpenBrokerError('INVALID_INPUT', `Could not read env file: ${filePath}`);
  }
  return parseEnvFile(text);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(LIVE_CHECK_HELP);
    return;
  }
  const fileValues = loadEnvFile(args.file ?? '.env.live-check', args.file !== undefined);
  const env: Record<string, string | undefined> = { ...fileValues };
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  const brokerId = resolveLiveCheckBroker(args.broker, env);
  const summary = await runLiveCheck({ brokerId, env });
  console.log(JSON.stringify(summary, null, 2));
  if (summary.status !== 'ok') process.exitCode = 1;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    const info = isOpenBrokerError(error)
      ? toErrorInfo(error)
      : { code: 'BROKER_ERROR', message: 'Live check failed.', retryable: false };
    console.error(`${info.code}: ${info.message}`);
    process.exitCode = 1;
  });
}
