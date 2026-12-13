const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { Cloud360Api, validateUpload, safeReportUrl, MAX_UPLOAD_BYTES } = require('../out/api');
const root = path.join(__dirname, '..');

function response(status, body, headers = {}) {
  return { status, ok: status >= 200 && status < 300,
    headers: { get: (n) => headers[n.toLowerCase()] ?? null },
    text: async () => typeof body === 'string' ? body : JSON.stringify(body) };
}
function mock(queue) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return queue.shift(); };
  return { calls, api: new Cloud360Api('c360_test_only', fn) };
}

test('me and workspaces use Bearer PAT and documented paths', async () => {
  const { calls, api } = mock([
    response(200, { user: { id: 1, email: 'a@example.com', plan: 'business', workspaceId: 'org 1' } }),
    response(200, { workspaces: [{ id: 'org 1', name: 'Acme' }] })]);
  assert.equal((await api.me()).email, 'a@example.com');
  assert.equal((await api.workspaces())[0].name, 'Acme');
  assert.match(calls[0].url, /\/api\/v1\/me$/);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer c360_test_only');
});

test('upload is multipart file field, then bounded poll, session datasetIds, message', async () => {
  const { calls, api } = mock([
    response(201, { id: '99', status: 'uploading' }),
    response(200, { id: '99', status: 'processing' }),
    response(200, { id: '99', status: 'ready' }),
    response(201, { id: 'session-1' }),
    response(200, { answer: 'Totals are ready.', reportId: 'r1', url: 'https://www.cloud360global.com/nlp-results?report=r1' })]);
  const up = await api.uploadDataset('org 1', 'sales.csv', new TextEncoder().encode('a,b\n1,2\n'));
  assert.ok(calls[0].init.body instanceof FormData);
  assert.ok(calls[0].init.body.get('file'));
  assert.match(calls[0].url, /workspaces\/org%201\/datasets$/);
  assert.equal((await api.pollDataset(up.id, { attempts: 3, sleep: async () => {} })).status, 'ready');
  const sid = await api.createSession('org 1', ['99']);
  assert.deepEqual(JSON.parse(calls[3].init.body), { datasetIds: ['99'] });
  const out = await api.sendMessage(sid, ' Build totals ');
  assert.deepEqual(JSON.parse(calls[4].init.body), { message: 'Build totals' });
  assert.match(out.url, /nlp-results/);
});

test('poll stops at bound and never fakes ready', async () => {
  let n = 0;
  const api = new Cloud360Api('c360_test_only', async () => { n++; return response(200, { id: '1', status: 'processing' }); });
  assert.equal((await api.pollDataset('1', { attempts: 3, sleep: async () => {} })).status, 'processing');
  assert.equal(n, 3);
});

test('upload validation: allowed extensions and 25 MB', () => {
  assert.doesNotThrow(() => validateUpload('a.PARQUET', MAX_UPLOAD_BYTES));
  assert.throws(() => validateUpload('a.ndjson', 10), /allow only/);
  assert.throws(() => validateUpload('a.csv', MAX_UPLOAD_BYTES + 1), /25 MB/);
  assert.throws(() => validateUpload('a.csv', 0), /empty/);
});

test('honest API errors 401 403 scope 429 503 subscription non-JSON', async () => {
  const cases = [
    [response(401, { error: { code: 'expired_token', message: 'Expired.' } }), /token was rejected/],
    [response(403, { error: { code: 'forbidden_scope', message: 'Missing scope chat:write' } }), /missing a required scope/],
    [response(403, { error: { code: 'forbidden', message: 'Wrong workspace.' } }), /refused access/],
    [response(429, { error: { code: 'rate_limited', message: 'Too many requests.' } }, { 'retry-after': '17' }), /Wait 17 seconds/],
    [response(503, { error: { code: 's3_missing', message: 'S3 missing.' } }), /storage is not available/],
    [response(403, { error: { code: 'subscription_expired', message: 'Subscription expired.' } }), /subscription or pilot/],
    [response(200, '<!doctype html><title>site</title>'), /did not return JSON/],
  ];
  for (const [r, re] of cases) {
    const api = new Cloud360Api('c360_test_only', async () => r);
    await assert.rejects(() => api.me(), re);
  }
});

test('unsafe report URLs dropped; empty answer not invented', async () => {
  assert.equal(safeReportUrl('https://evil.example/r'), undefined);
  assert.equal(safeReportUrl('http://www.cloud360global.com/r'), undefined);
  const api = new Cloud360Api('c360_test_only', async () => response(200, { answer: '' }));
  await assert.rejects(() => api.sendMessage('s', 'build'), /no answer/);
});

test('token only SecretStorage; consent; no device flow/password/telemetry/settings token', () => {
  const chat = fs.readFileSync(path.join(root, 'src/chat.ts'), 'utf8');
  const api = fs.readFileSync(path.join(root, 'src/api.ts'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(chat, /context\.secrets\.store/);
  assert.match(chat, /password: true/);
  assert.match(chat, /modal: true.*Upload and build/s);
  assert.doesNotMatch(chat + api, /auth\/device|console\.log|appendLine\(.*token|getConfiguration\([^)]*\)\.update/);
  assert.ok(!Object.keys(pkg.contributes.configuration.properties).some((k) => /token|password/i.test(k)));
  assert.doesNotMatch(api, /\/schema|charts|tables/);
});
