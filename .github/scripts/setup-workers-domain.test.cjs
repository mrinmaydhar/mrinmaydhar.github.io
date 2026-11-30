'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const setup = require('./setup-workers-domain.cjs');

const domain = 'mrinmaydhar.com';
const zoneId = 'a'.repeat(32);
const accountId = 'b'.repeat(32);
const phase = 'http_request_dynamic_redirect';
const approvedIds = ['3f545465b330aae0808a7252af6b79b7', '8f7723903b39861db9b85b79e1bc1403'];

function fixture({ ruleset = null, recordOverride = {}, zoneOverride = {}, bindings = [] } = {}) {
  const state = {
    writes: [], backups: [], requests: [], ruleset,
    records: [
      ...[domain, `www.${domain}`].map((host, index) => ({
        id: approvedIds[index], type: 'CNAME', name: host,
        content: 'mrinmaydhar.github.io', ttl: 1, proxied: true, ...recordOverride,
      })),
      { id: '1'.repeat(32), type: 'MX', name: domain, content: 'mail.example.com', priority: 10, ttl: 3600 },
      { id: '2'.repeat(32), type: 'TXT', name: domain, content: 'v=spf1 -all', ttl: 3600 },
      { id: '3'.repeat(32), type: 'CNAME', name: `mail.${domain}`, content: 'mail.example.com', ttl: 3600 },
    ],
  };
  const fetchImpl = async (url, options) => {
    const parsed = new URL(url);
    const body = options.body && JSON.parse(options.body);
    state.requests.push({ path: `${parsed.pathname}${parsed.search}`, method: options.method });
    if (options.method !== 'GET') {
      state.writes.push({ path: parsed.pathname, method: options.method, body });
      if (options.method === 'DELETE') {
        const id = parsed.pathname.split('/').pop();
        assert.ok(approvedIds.includes(id), 'Only the two approved IDs may be deleted');
        assert.equal(parsed.pathname, `/client/v4/zones/${zoneId}/dns_records/${id}`);
        state.records = state.records.filter(record => record.id !== id);
        return response({ id });
      }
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
      if (host) return response(state.records.filter(record => record.name === host));
      const page = Number(parsed.searchParams.get('page'));
      return response(state.records.slice((page - 1) * 100, page * 100));
    }
    const recordId = parsed.pathname.match(/\/dns_records\/([a-f0-9]{32})$/)?.[1];
    if (recordId) return response(state.records.find(record => record.id === recordId));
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
  return { state, fetchImpl, run: overrides => setup({ ...options, ...overrides }) };
}

function response(result) {
  return { ok: true, status: 200, json: async () => ({ success: true, result: structuredClone(result) }) };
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

async function removalFixture(options) {
  const f = fixture(options);
  await f.run({ mode: 'create-redirect' });
  f.state.writes.length = 0;
  f.state.backups.length = 0;
  return f;
}

test('removal deletes only the two approved IDs and preserves all other records across DNS pages', async () => {
  const f = await removalFixture();
  for (let index = 100; index < 205; index += 1) {
    f.state.records.push({
      id: index.toString(16).padStart(32, '0'), type: 'TXT',
      name: `record-${index}.${domain}`, content: `value-${index}`, ttl: 3600,
    });
  }
  const unrelated = structuredClone(f.state.records.slice(2));
  await f.run({ mode: 'remove-pages-cnames' });
  assert.deepEqual(f.state.writes, approvedIds.map(id => ({
    path: `/client/v4/zones/${zoneId}/dns_records/${id}`, method: 'DELETE', body: undefined,
  })));
  assert.deepEqual(f.state.records, unrelated);
  assert.deepEqual(f.state.backups[0].records.map(record => record.id), approvedIds);
  assert.deepEqual(f.state.backups[0].unrelatedDnsRecordCounts, { MX: 1, TXT: 106, CNAME: 1 });
  assert.equal(f.state.requests.filter(({ path }) => path.endsWith('per_page=100&page=2')).length, 2);
});

test('removal refuses changed record IDs, types, targets, TTLs, or proxy settings before deleting anything', async t => {
  for (const change of [
    { id: 'e'.repeat(32) }, { type: 'MX' }, { content: 'other.example' },
    { ttl: 300 }, { proxied: false },
  ]) {
    await t.test(JSON.stringify(change), async () => {
      const f = await removalFixture();
      Object.assign(f.state.records[1], change);
      await assert.rejects(f.run({ mode: 'remove-pages-cnames' }), /approved CNAME|Expected one proxied CNAME/);
      assert.deepEqual(f.state.writes, []);
    });
  }
});

test('removal rechecks the exact record immediately before DELETE and requires a saved backup', async t => {
  await t.test('changed record at the ID endpoint', async () => {
    const f = await removalFixture();
    await assert.rejects(f.run({
      mode: 'remove-pages-cnames',
      fetchImpl: (url, options) => url.endsWith(`/dns_records/${approvedIds[0]}`)
        ? Promise.resolve(response({ ...f.state.records[0], type: 'MX' }))
        : f.fetchImpl(url, options),
    }), /approved CNAME/);
    assert.deepEqual(f.state.writes, []);
  });
  await t.test('backup failure', async () => {
    const f = await removalFixture();
    await assert.rejects(f.run({
      mode: 'remove-pages-cnames',
      saveBackup: async () => { throw new Error('Backup unavailable'); },
    }), /Backup unavailable/);
    assert.deepEqual(f.state.writes, []);
  });
});

test('removal requires the existing canonical redirect and stops after the first failed DELETE', async t => {
  await t.test('redirect absent', async () => {
    const f = fixture();
    await assert.rejects(f.run({ mode: 'remove-pages-cnames' }), /requires the canonical redirect/);
    assert.deepEqual(f.state.writes, []);
  });
  await t.test('Cloudflare rejects deletion', async () => {
    const f = await removalFixture();
    const deletes = [];
    await assert.rejects(f.run({
      mode: 'remove-pages-cnames',
      fetchImpl: (url, options) => {
        if (options.method !== 'DELETE') return f.fetchImpl(url, options);
        deletes.push(url);
        return Promise.resolve({
          ok: false, status: 403,
          json: async () => ({ success: false, errors: [{ message: 'Forbidden' }] }),
        });
      },
    }), /HTTP 403: Forbidden/);
    assert.equal(deletes.length, 1);
    assert.ok(deletes[0].endsWith(`/dns_records/${approvedIds[0]}`));
  });
});

test('removal reports an unrelated DNS change instead of claiming success', async () => {
  const f = await removalFixture();
  await assert.rejects(f.run({
    mode: 'remove-pages-cnames',
    fetchImpl: async (url, options) => {
      const result = await f.fetchImpl(url, options);
      if (options.method === 'DELETE' && url.endsWith(approvedIds[1])) {
        f.state.records[0].content = 'changed.example.com';
      }
      return result;
    },
  }), /Unrelated DNS records changed/);
});
