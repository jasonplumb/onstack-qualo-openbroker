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
  INTERACTIVE_BROKERS: {
    brokerId: 'INTERACTIVE_BROKERS',
    requiredEnv: ['IBKR_FLEX_TOKEN', 'IBKR_FLEX_QUERY_ID'],
    buildCredentials: (env) => ({
      token: requiredEnvValue(env, 'IBKR_FLEX_TOKEN', 'INTERACTIVE_BROKERS'),
      queryId: requiredEnvValue(env, 'IBKR_FLEX_QUERY_ID', 'INTERACTIVE_BROKERS'),
    }),
  },
  QUESTRADE: {
    brokerId: 'QUESTRADE',
    requiredEnv: ['QUESTRADE_REFRESH_TOKEN'],
    buildCredentials: (env) => {
      const refreshToken = optionalEnvValue(env, 'QUESTRADE_REFRESH_TOKEN');
      if (refreshToken !== undefined) {
        const result: Credentials = { refreshToken };
        const apiServer = optionalEnvValue(env, 'QUESTRADE_API_SERVER');
        if (apiServer !== undefined) result.apiServer = apiServer;
        return result;
      }
      return {
        accessToken: requiredEnvValue(env, 'QUESTRADE_ACCESS_TOKEN', 'QUESTRADE'),
        apiServer: requiredEnvValue(env, 'QUESTRADE_API_SERVER', 'QUESTRADE'),
      };
    },
  },
  COINBASE: {
    brokerId: 'COINBASE',
    requiredEnv: ['COINBASE_API_KEY_NAME', 'COINBASE_PRIVATE_KEY'],
    buildCredentials: (env) => ({
      apiKeyName: requiredEnvValue(env, 'COINBASE_API_KEY_NAME', 'COINBASE'),
      privateKey: requiredEnvValue(env, 'COINBASE_PRIVATE_KEY', 'COINBASE'),
    }),
  },
  MOOMOO: {
    brokerId: 'MOOMOO',
    requiredEnv: ['MOOMOO_ACCESS_TOKEN'],
    buildCredentials: (env) => {
      const currency = optionalEnvValue(env, 'MOOMOO_CURRENCY');
      const market = optionalEnvValue(env, 'MOOMOO_MARKET');
      return {
        accessToken: requiredEnvValue(env, 'MOOMOO_ACCESS_TOKEN', 'MOOMOO'),
        ...(currency === undefined ? {} : { currency }),
        ...(market === undefined ? {} : { market }),
      };
    },
  },
  BINANCE: {
    brokerId: 'BINANCE',
    requiredEnv: ['BINANCE_API_KEY', 'BINANCE_API_SECRET'],
    buildCredentials: (env) => {
      const symbols = optionalEnvValue(env, 'BINANCE_SYMBOLS');
      const quoteCurrency = optionalEnvValue(env, 'BINANCE_QUOTE_CURRENCY');
      return {
        apiKey: requiredEnvValue(env, 'BINANCE_API_KEY', 'BINANCE'),
        apiSecret: requiredEnvValue(env, 'BINANCE_API_SECRET', 'BINANCE'),
        ...(symbols === undefined ? {} : { symbols }),
        ...(quoteCurrency === undefined ? {} : { quoteCurrency }),
      };
    },
  },
  KRAKEN: {
    brokerId: 'KRAKEN',
    requiredEnv: ['KRAKEN_API_KEY', 'KRAKEN_API_SECRET'],
    buildCredentials: (env) => ({
      apiKey: requiredEnvValue(env, 'KRAKEN_API_KEY', 'KRAKEN'),
      apiSecret: requiredEnvValue(env, 'KRAKEN_API_SECRET', 'KRAKEN'),
    }),
  },
  TRADESTATION: {
    brokerId: 'TRADESTATION',
    requiredEnv: ['TRADESTATION_ACCESS_TOKEN'],
    buildCredentials: (env) => {
      const environmentRaw = (optionalEnvValue(env, 'TRADESTATION_ENVIRONMENT') ?? 'live').toLowerCase();
      if (environmentRaw !== 'live' && environmentRaw !== 'sim') {
        throw new OpenBrokerError('INVALID_INPUT', 'TRADESTATION_ENVIRONMENT must be live or sim.', {
          brokerId: 'TRADESTATION',
        });
      }
      return {
        accessToken: requiredEnvValue(env, 'TRADESTATION_ACCESS_TOKEN', 'TRADESTATION'),
        environment: environmentRaw,
      };
    },
  },
  TRADIER: {
    brokerId: 'TRADIER',
    requiredEnv: ['TRADIER_ACCESS_TOKEN'],
    buildCredentials: (env) => {
      const environmentRaw = (optionalEnvValue(env, 'TRADIER_ENVIRONMENT') ?? 'live').toLowerCase();
      if (environmentRaw !== 'live' && environmentRaw !== 'sandbox') {
        throw new OpenBrokerError('INVALID_INPUT', 'TRADIER_ENVIRONMENT must be live or sandbox.', {
          brokerId: 'TRADIER',
        });
      }
      return {
        accessToken: requiredEnvValue(env, 'TRADIER_ACCESS_TOKEN', 'TRADIER'),
        environment: environmentRaw,
      };
    },
  },
  UPSTOX: {
    brokerId: 'UPSTOX',
    requiredEnv: ['UPSTOX_ACCESS_TOKEN'],
    buildCredentials: (env) => ({
      accessToken: requiredEnvValue(env, 'UPSTOX_ACCESS_TOKEN', 'UPSTOX'),
    }),
  },
  WEBULL: {
    brokerId: 'WEBULL',
    requiredEnv: ['WEBULL_APP_KEY', 'WEBULL_APP_SECRET', 'WEBULL_ACCESS_TOKEN'],
    buildCredentials: (env) => {
      const environmentRaw = (optionalEnvValue(env, 'WEBULL_ENVIRONMENT') ?? 'live').toLowerCase();
      if (environmentRaw !== 'live' && environmentRaw !== 'sandbox') {
        throw new OpenBrokerError('INVALID_INPUT', 'WEBULL_ENVIRONMENT must be live or sandbox.', {
          brokerId: 'WEBULL',
        });
      }
      return {
        appKey: requiredEnvValue(env, 'WEBULL_APP_KEY', 'WEBULL'),
        appSecret: requiredEnvValue(env, 'WEBULL_APP_SECRET', 'WEBULL'),
        accessToken: requiredEnvValue(env, 'WEBULL_ACCESS_TOKEN', 'WEBULL'),
        environment: environmentRaw,
      };
    },
  },
  ZERODHA: {
    brokerId: 'ZERODHA',
    requiredEnv: ['ZERODHA_API_KEY', 'ZERODHA_ACCESS_TOKEN'],
    buildCredentials: (env) => ({
      apiKey: requiredEnvValue(env, 'ZERODHA_API_KEY', 'ZERODHA'),
      accessToken: requiredEnvValue(env, 'ZERODHA_ACCESS_TOKEN', 'ZERODHA'),
    }),
  },
  OANDA: {
    brokerId: 'OANDA',
    requiredEnv: ['OANDA_ACCESS_TOKEN'],
    buildCredentials: (env) => {
      const environmentRaw = (optionalEnvValue(env, 'OANDA_ENVIRONMENT') ?? 'live').toLowerCase();
      if (environmentRaw !== 'live' && environmentRaw !== 'practice' && environmentRaw !== 'demo') {
        throw new OpenBrokerError('INVALID_INPUT', 'OANDA_ENVIRONMENT must be live or practice.', {
          brokerId: 'OANDA',
        });
      }
      return {
        accessToken: requiredEnvValue(env, 'OANDA_ACCESS_TOKEN', 'OANDA'),
        environment: environmentRaw === 'practice' || environmentRaw === 'demo' ? 'practice' : 'live',
      };
    },
  },
  PPI: {
    brokerId: 'PPI',
    requiredEnv: ['PPI_API_KEY', 'PPI_API_SECRET', 'PPI_AUTHORIZED_CLIENT', 'PPI_CLIENT_KEY'],
    buildCredentials: (env) => ({
      apiKey: requiredEnvValue(env, 'PPI_API_KEY', 'PPI'),
      apiSecret: requiredEnvValue(env, 'PPI_API_SECRET', 'PPI'),
      authorizedClient: requiredEnvValue(env, 'PPI_AUTHORIZED_CLIENT', 'PPI'),
      clientKey: requiredEnvValue(env, 'PPI_CLIENT_KEY', 'PPI'),
    }),
  },
  TIGER: {
    brokerId: 'TIGER',
    requiredEnv: ['TIGER_ACCESS_TOKEN'],
    buildCredentials: (env) => ({
      accessToken: requiredEnvValue(env, 'TIGER_ACCESS_TOKEN', 'TIGER'),
      uid: optionalEnvValue(env, 'TIGER_UID') ?? '',
      accountId: optionalEnvValue(env, 'TIGER_ACCOUNT_ID') ?? '',
    }),
  },
  IG: {
    brokerId: 'IG',
    requiredEnv: ['IG_API_KEY', 'IG_USERNAME', 'IG_PASSWORD'],
    buildCredentials: (env) => {
      const environmentRaw = (optionalEnvValue(env, 'IG_ENVIRONMENT') ?? 'live').toLowerCase();
      if (environmentRaw !== 'live' && environmentRaw !== 'demo') {
        throw new OpenBrokerError('INVALID_INPUT', 'IG_ENVIRONMENT must be live or demo.', { brokerId: 'IG' });
      }
      return {
        apiKey: requiredEnvValue(env, 'IG_API_KEY', 'IG'),
        username: requiredEnvValue(env, 'IG_USERNAME', 'IG'),
        password: requiredEnvValue(env, 'IG_PASSWORD', 'IG'),
        environment: environmentRaw,
      };
    },
  },
  ANGEL_ONE: {
    brokerId: 'ANGEL_ONE',
    requiredEnv: ['ANGEL_ONE_API_KEY', 'ANGEL_ONE_CLIENT_CODE', 'ANGEL_ONE_PASSWORD', 'ANGEL_ONE_TOTP'],
    buildCredentials: (env) => ({
      apiKey: requiredEnvValue(env, 'ANGEL_ONE_API_KEY', 'ANGEL_ONE'),
      clientCode: requiredEnvValue(env, 'ANGEL_ONE_CLIENT_CODE', 'ANGEL_ONE'),
      password: requiredEnvValue(env, 'ANGEL_ONE_PASSWORD', 'ANGEL_ONE'),
      totp: requiredEnvValue(env, 'ANGEL_ONE_TOTP', 'ANGEL_ONE'),
    }),
  },
  KIWOOM: {
    brokerId: 'KIWOOM',
    requiredEnv: ['KIWOOM_APP_KEY', 'KIWOOM_APP_SECRET'],
    buildCredentials: (env) => {
      const environmentRaw = (optionalEnvValue(env, 'KIWOOM_ENVIRONMENT') ?? 'live').toLowerCase();
      if (environmentRaw !== 'live' && environmentRaw !== 'mock') {
        throw new OpenBrokerError('INVALID_INPUT', 'KIWOOM_ENVIRONMENT must be live or mock.', { brokerId: 'KIWOOM' });
      }
      return {
        appKey: requiredEnvValue(env, 'KIWOOM_APP_KEY', 'KIWOOM'),
        appSecret: requiredEnvValue(env, 'KIWOOM_APP_SECRET', 'KIWOOM'),
        environment: environmentRaw,
        ...(optionalEnvValue(env, 'KIWOOM_ACCOUNT_ID') === undefined
          ? {}
          : { accountId: optionalEnvValue(env, 'KIWOOM_ACCOUNT_ID') }),
      };
    },
  },
  DEMO: {
    brokerId: 'DEMO',
    requiredEnv: [],
    buildCredentials: () => ({}),
  },
};

const LIVE_CHECK_ALIASES: Record<string, string> = {
  T212: 'TRADING212',
  IBKR: 'INTERACTIVE_BROKERS',
  KITE: 'ZERODHA',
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
  INTERACTIVE_BROKERS (alias IBKR)
              IBKR_FLEX_TOKEN, IBKR_FLEX_QUERY_ID
  QUESTRADE   QUESTRADE_REFRESH_TOKEN (or QUESTRADE_ACCESS_TOKEN + QUESTRADE_API_SERVER)
              optional QUESTRADE_API_SERVER
  COINBASE    COINBASE_API_KEY_NAME, COINBASE_PRIVATE_KEY
  MOOMOO      MOOMOO_ACCESS_TOKEN, optional MOOMOO_CURRENCY, MOOMOO_MARKET
  BINANCE     BINANCE_API_KEY, BINANCE_API_SECRET
              optional BINANCE_SYMBOLS, BINANCE_QUOTE_CURRENCY
  KRAKEN      KRAKEN_API_KEY, KRAKEN_API_SECRET
  TRADESTATION TRADESTATION_ACCESS_TOKEN, optional TRADESTATION_ENVIRONMENT=live|sim
  TRADIER     TRADIER_ACCESS_TOKEN, optional TRADIER_ENVIRONMENT=live|sandbox
  UPSTOX      UPSTOX_ACCESS_TOKEN
  WEBULL      WEBULL_APP_KEY, WEBULL_APP_SECRET, WEBULL_ACCESS_TOKEN
              optional WEBULL_ENVIRONMENT=live|sandbox
  ZERODHA     ZERODHA_API_KEY, ZERODHA_ACCESS_TOKEN (alias KITE)
  OANDA       OANDA_ACCESS_TOKEN, optional OANDA_ENVIRONMENT=live|practice
  PPI         PPI_API_KEY, PPI_API_SECRET, PPI_AUTHORIZED_CLIENT, PPI_CLIENT_KEY
  TIGER       TIGER_ACCESS_TOKEN, optional TIGER_UID, TIGER_ACCOUNT_ID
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
        `Unknown live-check broker ${id}. Use ALPACA, TRADING212, ETORO, INTERACTIVE_BROKERS, QUESTRADE, COINBASE, MOOMOO, BINANCE, KRAKEN, TRADESTATION, TRADIER, UPSTOX, WEBULL, ZERODHA, OANDA, PPI, TIGER, IG, ANGEL_ONE, KIWOOM or DEMO.`,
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
