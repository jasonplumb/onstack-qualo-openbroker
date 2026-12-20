import fs from 'node:fs';

const etoroPath = 'src/connectors/etoro/index.ts';
let etoro = fs.readFileSync(etoroPath, 'utf8');
if (!etoro.includes("query: { instrumentIds: instrumentIds.map(String) },")) {
  throw new Error('eToro instrumentIds pattern not found');
}
etoro = etoro.replace(
  "query: { instrumentIds: instrumentIds.map(String) },",
  "query: { instrumentIds: instrumentIds.join(',') },",
);
fs.writeFileSync(etoroPath, etoro);

const t212Path = 'src/connectors/trading212/index.ts';
let t212 = fs.readFileSync(t212Path, 'utf8');
const helper = `async function fetchOptionalPages<T>(\n  http: HttpClient,\n  path: string,\n  query: Record<string, string | number | undefined>,\n  headers: Record<string, string>,\n  maxPages: number,\n  secrets: string[],\n  base: string,\n): Promise<T[]> {\n  try {\n    return await fetchPages<T>(http, path, query, headers, maxPages, secrets, base);\n  } catch (error) {\n    if (\n      error instanceof OpenBrokerError &&\n      (error.code === 'PERMISSION_DENIED' || error.code === 'NOT_FOUND')\n    ) {\n      return [];\n    }\n    throw error;\n  }\n}\n\n`;
if (!t212.includes('async function fetchOptionalPages<T>(')) {
  const marker = 'async function fetchPages<T>(';
  if (!t212.includes(marker)) throw new Error('fetchPages marker not found');
  t212 = t212.replace(marker, helper + marker);
}
for (const [from, to] of [
  ['const orderItems = await fetchPages<T212HistoricalOrder>(', 'const orderItems = await fetchOptionalPages<T212HistoricalOrder>('],
  ['const cashItems = await fetchPages<T212CashMovement>(', 'const cashItems = await fetchOptionalPages<T212CashMovement>('],
  ['const dividendItems = await fetchPages<T212Dividend>(', 'const dividendItems = await fetchOptionalPages<T212Dividend>('],
]) {
  if (!t212.includes(from)) throw new Error('pattern not found: ' + from);
  t212 = t212.replace(from, to);
}
fs.writeFileSync(t212Path, t212);

console.log('eToro instrumentIds joined; Trading 212 optional history patched');
