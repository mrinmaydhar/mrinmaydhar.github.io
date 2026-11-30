'use strict';

const { writeFile, appendFile } = require('node:fs/promises');
const { isDeepStrictEqual } = require('node:util');
const { normalizeDnsName } = require('./tls-common.cjs');

const PHASE = 'http_request_dynamic_redirect';
const WORKER = 'mrinmaydhar-site';
const APPROVED_CNAME_IDS = {
  'mrinmaydhar.com': '3f545465b330aae0808a7252af6b79b7',
  'www.mrinmaydhar.com': '8f7723903b39861db9b85b79e1bc1403',
};

function requireApprovedCname(record, host) {
  if (!Object.hasOwn(APPROVED_CNAME_IDS, host) ||
      record?.id !== APPROVED_CNAME_IDS[host] || record.type !== 'CNAME' ||
      normalizeDnsName(record.name) !== host ||
      normalizeDnsName(record.content) !== 'mrinmaydhar.github.io' ||
      record.ttl !== 1 || record.proxied !== true) {
    throw new Error(`The approved CNAME for ${host} no longer matches the saved record. Stop before deleting it.`);
  }
}

function canonicalRule(domain) {
  return {
    ref: 'workers_canonical_www',
    description: 'Redirect www to the canonical website',
    expression: `(http.host eq "www.${domain}")`,
    action: 'redirect',
    action_parameters: {
      from_value: {
        target_url: { expression: `concat("https://${domain}", http.request.uri.path)` },
        status_code: 301,
        preserve_query_string: true,
      },
    },
    enabled: true,
  };
}

function isCanonical(rule, domain) {
  const expected = canonicalRule(domain);
  const compact = value => String(value || '').replace(/\s/g, '');
  const value = rule.action_parameters?.from_value;
  return rule.enabled !== false && rule.action === 'redirect' &&
    compact(rule.expression).replace(/[()]/g, '') === compact(expected.expression).replace(/[()]/g, '') &&
    compact(value?.target_url?.expression) === compact(expected.action_parameters.from_value.target_url.expression) &&
    value?.status_code === 301 && value.preserve_query_string === true;
}

module.exports = async function setupWorkersDomain({
  mode,
  token,
  zoneId,
  accountId,
  domain,
  owner,
  saveBackup,
  fetchImpl = globalThis.fetch,
  log = console.info,
} = {}) {
  if (!['inspect', 'create-redirect', 'remove-pages-cnames'].includes(mode)) {
    throw new Error('Unsupported setup mode.');
  }
  if (domain !== 'mrinmaydhar.com' || owner !== 'mrinmaydhar' ||
      !/^[0-9a-f]{32}$/i.test(zoneId || '') || !/^[0-9a-f]{32}$/i.test(accountId || '') || !token) {
    throw new Error('The site, account ID, zone ID, or token is missing or does not match this repository.');
  }
  const request = async (endpoint, method = 'GET', body, allowMissingRuleset = false) => {
    const response = await fetchImpl(`https://api.cloudflare.com/client/v4${endpoint}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const payload = await response.json();
    if (allowMissingRuleset && response.status === 404 &&
        payload.errors?.some(error => /could not find.*ruleset|ruleset.*not found/i.test(error.message))) {
      return null;
    }
    if (!response.ok || payload.success !== true) {
      throw new Error(`Cloudflare ${method} ${endpoint}: HTTP ${response.status}: ${
        (payload.errors || []).map(error => error.message).join('; ') || 'request failed'}`);
    }
    return payload.result;
  };

  const zone = await request(`/zones/${zoneId}`);
  if (normalizeDnsName(zone.name) !== domain || zone.account?.id !== accountId) {
    throw new Error('The Cloudflare zone does not belong to the expected domain and account.');
  }

  const hosts = [domain, `www.${domain}`];
  const records = [];
  for (const host of hosts) {
    const query = new URLSearchParams({ 'name.exact': host, per_page: '100' });
    const result = await request(`/zones/${zoneId}/dns_records?${query}`);
    if (!Array.isArray(result)) throw new Error(`Cloudflare did not return DNS records for ${host}.`);
    const addresses = result.filter(record => ['A', 'AAAA', 'CNAME'].includes(record.type));
    if (addresses.length !== 1 || addresses[0].type !== 'CNAME' ||
        normalizeDnsName(addresses[0].name) !== host ||
        normalizeDnsName(addresses[0].content) !== `${owner}.github.io` ||
        addresses[0].proxied !== true) {
      throw new Error(`Expected one proxied CNAME from ${host} to ${owner}.github.io; no changes made.`);
    }
    const { id, type, name, content, ttl, proxied } = addresses[0];
    if (mode === 'remove-pages-cnames') requireApprovedCname(addresses[0], host);
    records.push({ id, type, name, content, ttl, proxied });
    log(`Recorded ${host}: ${type} ${content}, ttl=${ttl}, proxied=${proxied}`);
  }

  const bindings = await request(`/accounts/${accountId}/workers/domains`);
  if (!Array.isArray(bindings)) throw new Error('Cloudflare did not return the Worker custom domains.');
  const relevantBindings = bindings.filter(binding => hosts.includes(normalizeDnsName(binding.hostname)));
  if (relevantBindings.some(binding => binding.service !== WORKER)) {
    throw new Error('A site hostname belongs to another Worker; no changes made.');
  }

  const entrypoint = `/zones/${zoneId}/rulesets/phases/${PHASE}/entrypoint`;
  const ruleset = await request(entrypoint, 'GET', undefined, true);
  if (ruleset && (ruleset.phase !== PHASE || ruleset.kind !== 'zone' || !Array.isArray(ruleset.rules))) {
    throw new Error('The redirect ruleset has an unexpected shape; no changes made.');
  }
  const active = (ruleset?.rules || []).filter(rule => rule.enabled !== false);
  const ready = active.length > 0 && isCanonical(active[0], domain);

  const listDnsRecords = async () => {
    const all = [];
    for (let page = 1; page <= 100; page += 1) {
      const result = await request(`/zones/${zoneId}/dns_records?per_page=100&page=${page}`);
      if (!Array.isArray(result) ||
          result.some(record => !/^[0-9a-f]{32}$/i.test(record?.id || ''))) {
        throw new Error('Cloudflare did not return a valid full DNS listing.');
      }
      all.push(...result);
      if (result.length < 100) return all;
    }
    throw new Error('The DNS listing exceeded 100 pages. Stop and review.');
  };
  const unrelatedRecords = all => all
    .filter(record => !Object.values(APPROVED_CNAME_IDS).includes(record.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  let unrelatedBefore;
  if (mode === 'remove-pages-cnames') {
    if (!ready || relevantBindings.length) {
      throw new Error('DNS removal requires the canonical redirect and no existing site Worker bindings.');
    }
    const all = await listDnsRecords();
    for (const host of hosts) {
      requireApprovedCname(all.find(record => record.id === APPROVED_CNAME_IDS[host]), host);
    }
    unrelatedBefore = unrelatedRecords(all);
  }

  await saveBackup({
    capturedAt: new Date().toISOString(),
    domain,
    zoneId,
    records,
    workerBindings: relevantBindings.map(({ id, hostname, service }) => ({ id, hostname, service })),
    redirects: {
      rulesetId: ruleset?.id || null,
      activeRuleCount: active.length,
      canonicalRuleId: ready ? active[0].id : null,
    },
    ...(unrelatedBefore ? {
      unrelatedDnsRecordCounts: unrelatedBefore.reduce((counts, record) => {
        counts[record.type] = (counts[record.type] || 0) + 1;
        return counts;
      }, {}),
    } : {}),
  });
  if (active.length && !ready) {
    throw new Error('Existing enabled redirect rules need review. The DNS backup was saved. No changes made.');
  }
  log(ready ? 'The first active redirect rule already has the required canonical redirect.' :
    'No enabled redirect rule conflicts with setup.');
  if (mode === 'inspect') {
    log('Inspection passed. No Cloudflare settings were changed.');
    return;
  }

  if (mode === 'remove-pages-cnames') {
    for (const host of hosts) {
      const id = APPROVED_CNAME_IDS[host];
      const endpoint = `/zones/${zoneId}/dns_records/${id}`;
      requireApprovedCname(await request(endpoint), host);
      const deleted = await request(endpoint, 'DELETE');
      if (deleted?.id !== id) {
        throw new Error(`Cloudflare did not confirm deletion of ${host}. Stop and review.`);
      }
      log(`Deleted only approved CNAME ${host}, id=${id}.`);
    }
    const after = await listDnsRecords();
    if (after.some(record => Object.values(APPROVED_CNAME_IDS).includes(record.id))) {
      throw new Error('An approved CNAME is still present. Stop before deployment.');
    }
    if (!isDeepStrictEqual(unrelatedBefore, unrelatedRecords(after))) {
      throw new Error('Unrelated DNS records changed during the operation. Stop and review.');
    }
    log(`Confirmed all ${unrelatedBefore.length} unrelated DNS records unchanged, including MX and TXT records.`);
    return;
  }

  if (!ready) {
    if (ruleset) {
      await request(`/zones/${zoneId}/rulesets/${ruleset.id}/rules`, 'POST', canonicalRule(domain));
    } else {
      await request(`/zones/${zoneId}/rulesets`, 'POST', {
        name: 'Website redirects',
        kind: 'zone',
        phase: PHASE,
        rules: [canonicalRule(domain)],
      });
    }
  }
  const confirmed = await request(entrypoint);
  const firstActive = confirmed.rules?.find(rule => rule.enabled !== false);
  if (!firstActive || !isCanonical(firstActive, domain)) {
    throw new Error('Cloudflare did not confirm the canonical redirect. Stop before changing DNS.');
  }
  log('Confirmed the 301 www redirect with path and query preservation. DNS is unchanged.');
};

if (require.main === module) {
  module.exports({
    mode: process.env.SETUP_MODE,
    token: process.env.CLOUDFLARE_API_TOKEN,
    zoneId: process.env.CLOUDFLARE_ZONE_ID,
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    domain: process.env.SITE_DOMAIN,
    owner: process.env.GITHUB_REPOSITORY_OWNER,
    saveBackup: async backup => {
      await writeFile(process.env.BACKUP_PATH, `${JSON.stringify(backup, null, 2)}\n`, { flag: 'wx' });
      await appendFile(process.env.GITHUB_OUTPUT, 'backup=true\n');
    },
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
