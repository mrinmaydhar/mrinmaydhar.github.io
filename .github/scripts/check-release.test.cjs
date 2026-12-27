'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const checkRelease = require('./check-release.cjs');

function fixture() {
  const context = { repo: { owner: 'owner', repo: 'site' }, sha: 'a'.repeat(40), ref: 'refs/heads/main', runNumber: 2 };
  context.eventName = 'push';
  context.payload = { before: 'b'.repeat(40) };
  context.serverUrl = 'https://github.com';
  const digest = 'c'.repeat(64);
  const parents = [{ sha: context.payload.before }, { sha: 'd'.repeat(40) }];
  const status = {
    context: 'Private PR Preview', state: 'success', creator: { login: 'github-actions[bot]' },
    description: `Verified site SHA-256: ${digest}`,
    target_url: 'https://github.com/owner/site/actions/runs/123',
  };
  const preview = {
    path: '.github/workflows/preview.yml', event: 'workflow_run', head_branch: 'main',
    head_sha: context.payload.before, status: 'completed', conclusion: 'success',
  };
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
    rest: {
      actions: {
        async listWorkflowRuns({ workflow_id }) {
          return { data: { workflow_runs: [workflow_id === 'codeql.yml' ? scan : release] } };
        },
        async getWorkflowRun({ run_id }) {
          assert.equal(run_id, 123);
          return { data: preview };
        },
      },
      repos: {
        async getCommit({ ref }) {
          assert.equal(ref, context.sha);
          return { data: { parents } };
        },
        async listCommitStatusesForRef({ ref }) {
          assert.equal(ref, parents[1].sha);
          return { data: [status] };
        },
      },
    },
    async request() { return { data: reports }; },
  };
  const verify = (sleep = async () => {}) => checkRelease({ context, github, core: { info() {} }, sleep, digest });
  return { context, scan, reports, release, parents, status, preview, verify };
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
    ['direct push', f => { f.parents.pop(); }, /merge commit/],
    ['wrong base', f => { f.parents[0].sha = 'other'; }, /merge commit/],
    ['different site', f => { f.status.description = 'other'; }, /verified preview/],
    ['different author', f => { f.status.creator.login = 'other'; }, /verified preview/],
    ['failed status', f => { f.status.state = 'failure'; }, /verified preview/],
    ['different status URL', f => { f.status.target_url = 'https://example.org/123'; }, /verified preview/],
    ['wrong preview workflow', f => { f.preview.path = 'other'; }, /trusted merge base/],
    ['failed preview', f => { f.preview.conclusion = 'failure'; }, /trusted merge base/],
    ['different main revision', f => { f.preview.head_sha = 'e'.repeat(40); }, /trusted merge base/],
    ['unrelated event', f => { f.context.eventName = 'schedule'; }, /release event/],
  ]) {
    await t.test(name, async () => {
      const f = fixture();
      change(f);
      await assert.rejects(f.verify(), error);
    });
  }
});

test('manual releases can use changed settings but still need both fresh scans', async () => {
  const f = fixture();
  f.context.eventName = 'workflow_dispatch';
  f.parents.length = 0;
  await f.verify();
  f.reports.pop();
  await assert.rejects(f.verify(), /javascript-typescript/);
});
