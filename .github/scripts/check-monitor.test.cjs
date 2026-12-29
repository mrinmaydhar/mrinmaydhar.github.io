'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { checkSchedule, checkCompiler } = require('./check-monitor.cjs');

function log() {
  const warnings = [];
  return { warnings, warning: message => warnings.push(message), info() {} };
}

test('manual or missing runs cannot hide a late schedule, and recovery PRs can proceed', async () => {
  const context = { repo: { owner: 'owner', repo: 'site' } };
  const now = Date.parse('2026-12-29T06:00:00Z');
  const current = { event: 'schedule', head_branch: 'main', conclusion: 'success', created_at: new Date(now).toISOString() };
  for (const [change, warnings] of [
    [{}, 0], [{ created_at: '2026-12-27T06:00:00Z' }, 0],
    [{ created_at: '2026-12-27T05:59:59Z' }, 1], [{ created_at: '2026-12-29T06:00:01Z' }, 1],
    [{ event: 'workflow_dispatch' }, 1], [{ head_branch: 'other' }, 1], [{ conclusion: 'failure' }, 1],
    [{ created_at: 'invalid' }, 1], [null, 1], ['offline', 1],
  ]) {
    const core = log();
    let request;
    const github = { rest: { actions: { async listWorkflowRuns(options) {
      request = options;
      if (change === 'offline') throw new Error();
      return { data: { workflow_runs: change ? [{ ...current, ...change }] : [] } };
    } } } };
    await checkSchedule({ github, context, core, now });
    assert.deepEqual(request, { ...context.repo, workflow_id: 'monitor-site.yml', branch: 'main',
      event: 'schedule', status: 'success', per_page: 1 });
    assert.equal(core.warnings.length, warnings);
  }
});

test('the compiler check reports changed or unavailable images without pulling them', async () => {
  const pin = readFileSync(__dirname + '/compile-resume.sh', 'utf8').match(/sha256:[a-f0-9]{64}/)[0];
  for (const digest of [pin, 'sha256:' + '0'.repeat(64), 'invalid', null]) {
    const core = log();
    const requests = [];
    await checkCompiler({ core, fetchImpl: async (url, options) => {
      requests.push([new URL(url).hostname, options.method || 'GET', options.redirect]);
      if (requests.length === 1) return Response.json({ token: 'anonymous' });
      if (!digest) throw new Error('offline');
      return new Response(null, { headers: { 'docker-content-digest': digest } });
    } });
    assert.deepEqual(requests, [['ghcr.io', 'GET', 'error'], ['ghcr.io', 'HEAD', 'error']]);
    assert.equal(core.warnings.length, digest === pin ? 0 : 1);
    if (digest?.endsWith('0'.repeat(64))) assert.match(core.warnings[0], /image changed/);
  }
});
