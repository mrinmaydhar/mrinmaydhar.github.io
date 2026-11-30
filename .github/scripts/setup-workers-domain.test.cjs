'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const setup = require('./setup-workers-domain.cjs');

const domain = 'mrinmaydhar.com';
const zoneId = 'a'.repeat(32);
const accountId = 'b'.repeat(32);
const phase = 'http_request_dynamic_redirect';

function fixture({ ruleset = null, recordOverride = {}, zoneOverride = {}, bindings = [] } = {}) {
  const state = { writes: [], backups: [], ruleset };
  const fetchImpl = async (url, options) => {
    const parsed = new URL(url);
    const body = options.body && JSON.parse(options.body);
    if (options.method !== 'GET') {
      state.writes.push({ path: parsed.pathname, method: options.method, body });
      assert.equal(options.method, 'POST');
      if (parsed.pathname.endsWith('/rules')) state.ruleset.rules.push(body);
      else state.ruleset = { id: 'c'.repeat(32), ...body };
      return response(state.ruleset);
    }
    if (parsed.pathname === `/client/v4/zones/${zoneId}`) {
      return response({ name: domain, account: { id: accountId }, ...zoneOverride });
    }
    if (parsed.pathname.endsWith('/dns_records')) {
      const host = parsed.searchParams.get('name.exact');
      return response([{
        id: 'd'.repeat(32), type: 'CNAME', name: host,
        content: 'mrinmaydhar.github.io', ttl: 1, proxied: true, ...recordOverride,
      }]);
    }
    if (parsed.pathname.endsWith('/workers/domains')) return response(bindings);
    if (parsed.pathname.endsWith('/entrypoint')) {
      return state.ruleset ? response(state.ruleset) : {
        ok: false, status: 404,
        json: async () => ({ success: false, errors: [{ message: 'could not find entrypoint ruleset' }] }),
      };
    }
    assert.fail(`Unexpected endpoint: ${url}`);
  };
  const options = {
    mode: 'inspect', token: 'test-token', zoneId, accountId, domain, owner: 'mrinmaydhar',
    fetchImpl, log() {}, saveBackup: async backup => state.backups.push(backup),
  };
  return { state, run: overrides => setup({ ...options, ...overrides }) };
}

function response(result) {
  return { ok: true, status: 200, json: async () => ({ success: true, result }) };
}

test('inspection records only the two site CNAMEs and never writes to Cloudflare', async () => {
  const f = fixture();
  await f.run();
  assert.deepEqual(f.state.writes, []);
  assert.deepEqual(f.state.backups[0].records.map(record => record.name), [domain, `www.${domain}`]);
  assert.ok(f.state.backups[0].records.every(record => record.ttl === 1 && record.proxied === true));
});

test('redirect creation uses a separate phase and preserves the URL path and query', async () => {
  const f = fixture();
  await f.run({ mode: 'create-redirect' });
  assert.equal(f.state.backups.length, 1);
  assert.equal(f.state.writes.length, 1);
  const [{ path, body }] = f.state.writes;
  assert.equal(path, `/client/v4/zones/${zoneId}/rulesets`);
  assert.equal(body.phase, phase);
  assert.deepEqual(body.rules[0].action_parameters.from_value, {
    target_url: { expression: `concat("https://${domain}", http.request.uri.path)` },
    status_code: 301, preserve_query_string: true,
  });
  await f.run({ mode: 'create-redirect' });
  assert.equal(f.state.writes.length, 1);
});

test('adding a redirect leaves existing disabled rules unchanged', async () => {
  const disabled = { id: 'old-rule', enabled: false, action: 'redirect', expression: 'true' };
  const f = fixture({ ruleset: { id: 'c'.repeat(32), phase, kind: 'zone', rules: [disabled] } });
  await f.run({ mode: 'create-redirect' });
  assert.equal(f.state.ruleset.rules[0], disabled);
  assert.equal(f.state.writes.length, 1);
  assert.match(f.state.writes[0].path, /\/rulesets\/[a-f0-9]{32}\/rules$/);
});

test('conflicting redirects are backed up and stop before any mutation', async () => {
  const f = fixture({
    ruleset: { id: 'c'.repeat(32), phase, kind: 'zone', rules: [{ enabled: true, action: 'redirect', expression: 'true' }] },
  });
  await assert.rejects(f.run({ mode: 'create-redirect' }), /need review/);
  assert.equal(f.state.backups.length, 1);
  assert.deepEqual(f.state.writes, []);
});

test('account, DNS, proxy, and existing Worker conflicts stop without writes', async t => {
  for (const [name, overrides, expected] of [
    ['account', { zoneOverride: { account: { id: 'wrong-account' } } }, /expected domain and account/],
    ['DNS target', { recordOverride: { content: 'other.example' } }, /Expected one proxied CNAME/],
    ['proxy', { recordOverride: { proxied: false } }, /Expected one proxied CNAME/],
    ['Worker', { bindings: [{ hostname: domain, service: 'other-worker' }] }, /another Worker/],
  ]) {
    await t.test(name, async () => {
      const f = fixture(overrides);
      await assert.rejects(f.run({ mode: 'create-redirect' }), expected);
      assert.deepEqual(f.state.writes, []);
    });
  }
});

test('a failed backup prevents redirect creation', async () => {
  const f = fixture();
  await assert.rejects(f.run({
    mode: 'create-redirect',
    saveBackup: async () => { throw new Error('Backup unavailable'); },
  }), /Backup unavailable/);
  assert.deepEqual(f.state.writes, []);
});

test('authorization failures and unknown modes are not accepted as a missing ruleset', async () => {
  const f = fixture();
  await assert.rejects(f.run({ mode: 'delete' }), /Unsupported setup mode/);
  await assert.rejects(f.run({
    fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ success: false, errors: [{ message: 'Forbidden' }] }) }),
  }), /HTTP 403: Forbidden/);
});
