'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const checkRelease = require('./check-release.cjs');

function fixture() {
  const context = { repo: { owner: 'owner', repo: 'site' }, sha: 'a'.repeat(40), ref: 'refs/heads/main', runNumber: 2 };
  const path = '.github/workflows/codeql.yml';
  const scan = {
    path, head_sha: context.sha, head_branch: 'main', event: 'push',
    status: 'completed', conclusion: 'success', run_started_at: new Date(Date.now() - 60_000).toISOString(),
  };
  const reports = ['actions', 'javascript-typescript'].map(language => ({
    ref: context.ref, commit_sha: context.sha, tool: { name: 'CodeQL' }, rules_count: 5,
    results_count: 0, category: `${path}:analyze/language:${language}`, created_at: new Date().toISOString(),
  }));
  const release = { run_number: context.runNumber };
  const github = {
    rest: { actions: { async listWorkflowRuns({ workflow_id }) {
      return { data: { workflow_runs: [workflow_id === 'codeql.yml' ? scan : release] } };
    } } },
    async request() { return { data: reports }; },
  };
  const verify = (sleep = async () => {}) => checkRelease({ context, github, core: { info() {} }, sleep });
  return { context, scan, reports, release, verify };
}

test('release waits for both full analyses of the selected commit', async () => {
  const { scan, verify } = fixture();
  scan.status = 'in_progress';
  let waits = 0;
  await verify(async () => { waits++; scan.status = 'completed'; });
  assert.equal(waits, 1);
});

test('release refuses stale, partial or failed evidence', async t => {
  for (const [name, change, error] of [
    ['failed job', f => { f.scan.conclusion = 'failure'; }, /did not succeed/],
    ['PR scan', f => { f.scan.event = 'pull_request'; }, /No completed/],
    ['expired scan', f => { f.scan.run_started_at = '2020-01-01'; }, /refresh/],
    ['wrong commit', f => { f.reports[1].commit_sha = 'other'; }, /javascript-typescript/],
    ['older attempt', f => { f.reports[0].created_at = '2020-01-01'; }, /actions/],
    ['missing category', f => { f.reports.pop(); }, /javascript-typescript/],
    ['empty analysis', f => { f.reports[0].rules_count = 0; }, /actions/],
    ['analysis error', f => { f.reports[1].error = 'failed'; }, /javascript-typescript/],
    ['finding', f => { f.reports[0].results_count = 1; }, /actions/],
    ['newer release', f => { f.release.run_number++; }, /latest site release/],
  ]) {
    await t.test(name, async () => {
      const f = fixture();
      change(f);
      await assert.rejects(f.verify(), error);
    });
  }
});
