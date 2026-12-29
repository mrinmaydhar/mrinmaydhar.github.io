'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const checkRelease = require('./check-release.cjs');

function fixture() {
  const context = { repo: { owner: 'owner', repo: 'site' }, sha: 'a'.repeat(40), ref: 'refs/heads/main', runId: 42 };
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
  const current = {
    ...scan, id: context.runId, run_attempt: 1, created_at: scan.run_started_at,
    status: 'in_progress', conclusion: null,
  };
  const tip = { sha: context.sha };
  const manualRuns = [];
  function manual() {
    current.path = '.github/workflows/deploy.yml';
    current.event = context.eventName = 'workflow_dispatch';
    context.payload.inputs = { confirm: 'DEPLOY_PRODUCTION' };
    manualRuns.push(current);
  }
  const github = {
    rest: {
      actions: {
        async listWorkflowRuns({ workflow_id, event }) {
          if (workflow_id === 'codeql.yml') {
            assert.equal(context.eventName, 'workflow_dispatch');
            return { data: { workflow_runs: [scan] } };
          }
          assert.equal(workflow_id, 'deploy.yml');
          assert.equal(event, 'workflow_dispatch');
          return { data: { workflow_runs: manualRuns } };
        },
        async getWorkflowRun({ run_id }) {
          if (run_id === context.runId) return { data: current };
          assert.equal(run_id, 123);
          return { data: preview };
        },
      },
      repos: {
        async getBranch({ branch }) {
          assert.equal(branch, 'main');
          return { data: { commit: tip } };
        },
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
    async request(route, options) {
      assert.equal(route, 'GET /repos/{owner}/{repo}/code-scanning/analyses');
      assert.equal(options.ref, 'refs/heads/main');
      assert.equal(options.tool_name, 'CodeQL');
      return { data: reports };
    },
  };
  const inputs = { context, github, artifact: '89', core: { info() {} } };
  const verify = (findRelease = head => head) => checkRelease({ ...inputs, findRelease, digest, attempt: 1 });
  const monitor = () => checkRelease.checkFreshness(inputs);
  return { inputs, context, scan, reports, current, tip, manualRuns, manual, parents, status, preview, verify, monitor };
}

test('a push uses the current run and keeps a release eligible across a docs merge', async () => {
  const f = fixture();
  await f.verify();
  f.tip.sha = 'e'.repeat(40);
  await f.verify(head => {
    assert.equal(head, f.tip.sha);
    return f.context.sha;
  });
  await assert.rejects(f.verify(() => { throw new Error('Unknown revision'); }), /Unknown revision/);
});

test('release refuses stale, partial or failed evidence', async t => {
  for (const [name, change, error] of [
    ['cancelled', f => { f.current.status = 'completed'; f.current.conclusion = 'cancelled'; }, /attempt/],
    ['previous attempt', f => { f.current.run_attempt++; }, /attempt/],
    ['wrong workflow', f => { f.current.path = 'other'; }, /workflow/],
    ['different branch', f => { f.current.head_branch = 'dev'; }, /workflow/],
    ['wrong run', f => { f.current.id++; }, /workflow/],
    ['different release', f => { f.current.head_sha = 'other'; }, /workflow/],
    ['multiple artifacts', f => { f.inputs.artifact = '89,90'; }, /artifact ID/],
    ['missing commit', f => { delete f.context.sha; }, /release commit/],
    ['PR scan', f => { f.current.event = 'pull_request'; }, /workflow/],
    ['expired scan', f => { f.current.run_started_at = '2020-01-01'; }, /refresh/],
    ['wrong commit', f => { f.reports[1].commit_sha = 'other'; }, /javascript-typescript/],
    ['older attempt', f => { f.reports[0].created_at = '2020-01-01'; }, /actions/],
    ['missing category', f => { f.reports.pop(); }, /javascript-typescript/],
    ['empty analysis', f => { f.reports[0].rules_count = 0; }, /actions/],
    ['analysis error', f => { f.reports[1].error = 'failed'; }, /javascript-typescript/],
    ['finding', f => { f.reports[0].results_count = 1; }, /actions/],
    ['newer release', f => { f.tip.sha = 'e'.repeat(40); }, /latest site release/],
    ['newer manual run', f => { f.manualRuns.push({ created_at: new Date().toISOString() }); }, /newer manual/],
    ['manual run on an old commit', f => { f.manual(); f.tip.sha = 'other'; }, /latest site release/],
    ['manual confirmation', f => { f.manual(); delete f.context.payload.inputs; }, /confirmation/],
    ['old manual run', f => { f.manual(); f.manualRuns.unshift({ id: 43 }); }, /newer manual/],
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
  f.manual();
  f.parents.length = 0;
  await f.verify();
  f.reports.pop();
  await assert.rejects(f.verify(), /javascript-typescript/);
});

test('a manual release fails immediately when the latest scan is unavailable or unsuccessful', async () => {
  for (const change of [
    { event: 'pull_request' }, { status: 'in_progress' }, { conclusion: 'cancelled' },
    { conclusion: 'failure' }, { head_sha: 'other' }, { path: 'other' },
  ]) {
    const f = fixture();
    f.manual();
    Object.assign(f.scan, change);
    await assert.rejects(f.verify(), /Run CodeQL/);
  }
});

test('the monitor allows later docs commits but a release needs its own reports', async () => {
  const f = fixture();
  for (const report of f.reports) report.commit_sha = f.context.payload.before;
  await f.monitor();
  await assert.rejects(f.verify(), /actions/);
});

test('the monitor checks the latest full result for each language', async () => {
  for (const change of [
    { created_at: new Date(Date.now() - 9 * 86_400_000).toISOString() },
    { created_at: 'invalid' }, { error: 'failed' }, { warning: 'incomplete' },
    { results_count: 1 }, { rules_count: 0 },
  ]) {
    const f = fixture();
    f.reports.unshift({ ...f.reports[1], ...change });
    await assert.rejects(f.monitor(), /javascript-typescript/);
  }
  const f = fixture();
  f.reports[0].ref = 'refs/pull/1/merge';
  await assert.rejects(f.monitor(), /actions/);
});
