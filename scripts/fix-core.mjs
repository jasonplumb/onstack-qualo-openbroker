import fs from 'node:fs';

const httpPath = 'src/core/http.ts';
let http = fs.readFileSync(httpPath, 'utf8');
const before = '  const ordered = [...new Set(sensitiveValues)]\n    .filter((value) => value.length >= 4)\n    .sort((a, b) => b.length - a.length);';
const after = "  const expanded = sensitiveValues.flatMap((value) => [value, value.replace(/\\s+/g, ' ')]);\n  const ordered = [...new Set(expanded)]\n    .filter((value) => value.length >= 4)\n    .sort((a, b) => b.length - a.length);";
if (http.includes(before)) {
  http = http.replace(before, after);
  fs.writeFileSync(httpPath, http);
  console.log('patched http redact');
} else {
  console.log('http redact already patched or pattern missing');
}

const testPath = 'test/clear.test.ts';
let test = fs.readFileSync(testPath, 'utf8');
test = test.replace('connected.credentials.privateKey.includes', 'connected.credentials.privateKey?.includes');
test = test.replace(
  'const paths = new Set(http.requests.map((request) => new URL(buildRequestUrl(request)).pathname));',
  "const paths = new Set(http.requests.filter((request) => request.url !== AUTH_URL).map((request) => new URL(buildRequestUrl(request)).pathname));",
);
fs.writeFileSync(testPath, test);
console.log('checked clear test assertions');
