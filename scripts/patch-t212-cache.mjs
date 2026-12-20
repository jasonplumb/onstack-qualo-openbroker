import fs from 'node:fs';

const file = 'src/connectors/trading212/index.ts';
let s = fs.readFileSync(file, 'utf8');
if (s.includes('fetchSummaryCached')) {
  console.log('already patched');
  process.exit(0);
}
const marker = 'async function fetchOptionalPages<T>(';
if (!s.includes(marker)) throw new Error('marker not found');
const helper = `const summaryCache = new WeakMap<object, Promise<T212AccountSummary>>();\n\nfunction fetchSummaryCached(\n  context: ConnectorContext,\n  credentials: T212Credentials,\n): Promise<T212AccountSummary> {\n  let pending = summaryCache.get(context);\n  if (pending === undefined) {\n    pending = fetchSummary(context.http, credentials);\n    summaryCache.set(context, pending);\n  }\n  return pending;\n}\n\n`;
s = s.replace(marker, helper + marker);
const from = 'const summary = await fetchSummary(context.http, credentials);';
const to = 'const summary = await fetchSummaryCached(context, credentials);';
const parts = s.split(from);
if (parts.length !== 3) throw new Error('expected 2 call sites, found ' + (parts.length - 1));
s = parts.join(to);
fs.writeFileSync(file, s);
console.log('patched summary cache in listAccounts and getBalances');
