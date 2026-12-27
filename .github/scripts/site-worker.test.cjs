'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const worker = require('../../site-worker.mjs').default;
const wrangler = require('../../wrangler.json');

const root = 'https://site.example';
const csp = readFileSync(path.join(__dirname, '../../web/_headers'), 'utf8')
  .match(/Content-Security-Policy: (.+)/)[1];

function request(url, type = 'text/html', status = 200, policy = csp) {
  const asset = new Response('static bytes', {
    status,
    headers: { 'content-type': type, 'content-security-policy': policy, etag: '"old"' },
  });
  return worker.fetch(new Request(root + url), { ASSETS: { fetch: async () => asset } });
}

test('only HTML entry points use a new nonce, with unchanged page content', async () => {
  assert.deepEqual(wrangler.assets.run_worker_first, ['/', '/resume/']);
  assert.equal(wrangler.assets.binding, 'ASSETS');
  const seen = new Set();
  for (const url of ['/', '/?check=1', '/resume/', '/resume/']) {
    const page = await request(url);
    assert.equal(await page.text(), 'static bytes');
    assert.equal(page.headers.get('cache-control'), 'private, no-store');
    assert.equal(page.headers.get('etag'), null);
    const policy = page.headers.get('content-security-policy');
    const nonce = policy.match(/script-src 'nonce-([^']+)'/)[1];
    assert.equal(Buffer.from(nonce, 'base64').length, 16);
    assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
    assert.match(policy, /script-src-attr 'none'/);
    assert.equal(seen.has(nonce), false);
    seen.add(nonce);
  }
});

test('assets, missing pages and redirects keep the static policy and caching', async () => {
  for (const args of [['/resume/main.pdf', 'application/pdf'], ['/site.css', 'text/css'],
    ['/missing', 'text/html', 404], ['/resume', 'text/html', 307], ['/', 'text/plain']]) {
    const asset = await request(...args);
    assert.equal(asset.headers.get('content-security-policy'), csp);
    assert.equal(asset.headers.get('etag'), '"old"');
    assert.equal(asset.status, args[2] || 200);
  }
  assert.equal((await request('/', 'text/html', 200, '')).status, 500);
});
