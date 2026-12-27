'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { prepare, confirmCurrent, report, isClosed } = require('./preview-pr.cjs');

function previewFixture() {
  const repo = { id: 1 };
  const head = { repo, sha: 'a'.repeat(40), ref: 'feature' };
  const base = { repo, ref: 'main', sha: 'c'.repeat(40) };
  const run = {
    id: 5, workflow_id: 10, run_attempt: 2, status: 'completed', conclusion: 'success',
    head_sha: head.sha, head_branch: head.ref, pull_requests: [{ number: 42, head, base }],
  };
  const context = {
    repo: { owner: 'example', repo: 'site' }, runId: 17, serverUrl: 'https://github.com',
    payload: { repository: repo, workflow_run: run },
  };
  const pr = { number: 42, state: 'open', draft: false, base: { ...base }, head: { ...head }, changed_files: 1 };
  const latest = { ...run };
  const outputs = {};
  const statuses = [];
  const files = [{ filename: 'web/index.html' }];
  const github = {
    rest: {
      pulls: { async get() { return { data: pr }; }, listFiles() {} },
      actions: {
        async listWorkflowRuns(params) {
          assert.deepEqual(params, {
            ...context.repo, workflow_id: 10, event: 'pull_request',
            branch: head.ref, head_sha: head.sha, per_page: 1,
          });
          return { data: { workflow_runs: [latest] } };
        },
      },
      repos: { async createCommitStatus(value) { statuses.push(value); } },
    },
    async paginate() { return files; },
  };
  const core = { info() {}, setOutput(name, value) { outputs[name] = value; } };
  const env = { PR_NUMBER: '42', PR_HEAD: head.sha, PREVIEW_NEEDED: 'true', PREVIEW_RESULT: 'success' };
  return { github, core, context, env, run, pr, latest, outputs, statuses, files };
}

test('only the latest ready attempt can schedule, deploy or report a preview', async t => {
  for (const [description, change] of [
    ['draft', f => { f.pr.draft = true; }],
    ['new head', f => { f.pr.head.sha = 'b'.repeat(40); }],
    ['new base', f => { f.pr.base.sha = 'd'.repeat(40); }],
    ['another run on the same head', f => { f.latest.id++; }],
    ['new attempt', f => { f.latest.run_attempt++; }],
    ['in progress', f => { f.latest.status = 'in_progress'; }],
  ]) {
    await t.test(description, async () => {
      const f = previewFixture();
      change(f);
      await prepare(f);
      assert.deepEqual(f.outputs, {});
      await assert.rejects(confirmCurrent(f), /no longer current/);
      await report(f);
      assert.deepEqual(f.statuses, []);
    });
  }
});

test('a current successful preview reports the checked head', async () => {
  const f = previewFixture();
  await prepare(f);
  assert.deepEqual(f.outputs, { number: 42, head: f.env.PR_HEAD, needed: true });
  await confirmCurrent(f);
  await report(f);
  assert.equal(f.statuses[0].sha, f.env.PR_HEAD);
  assert.equal(f.statuses[0].state, 'success');
});

test('a real CI failure is visible even if no preview was needed', async () => {
  const f = previewFixture();
  f.run.conclusion = f.latest.conclusion = 'failure';
  f.env.PREVIEW_NEEDED = 'false';
  await report(f);
  assert.equal(f.statuses[0].state, 'failure');
});

test('renaming site files or receiving an incomplete file list still requires a preview', async () => {
  for (const file of [{ filename: 'docs/old.md', previous_filename: 'web/index.html' }, null]) {
    const f = previewFixture();
    if (file) f.files[0] = file;
    else f.files.length = 0;
    await prepare(f);
    assert.equal(f.outputs.needed, true);
  }
});

test('only closed PRs from this repository to main can delete previews', async t => {
  const context = {
    repo: { owner: 'example', repo: 'site' },
    payload: { repository: { id: 1 } },
  };
  for (const [description, state, baseRef, headRepo, expected] of [
    ['closed', 'closed', 'main', { id: 1 }, true],
    ['reopened', 'open', 'main', { id: 1 }, false],
    ['different base branch', 'closed', 'other', { id: 1 }, false],
    ['fork', 'closed', 'main', { id: 2 }, false],
    ['deleted head repository', 'closed', 'main', null, false],
  ]) {
    await t.test(description, async () => {
      const github = {
        rest: {
          pulls: {
            async get(args) {
              assert.deepEqual(args, { owner: 'example', repo: 'site', pull_number: 42 });
              return { data: { state, base: { ref: baseRef, repo: { id: 1 } }, head: { repo: headRepo } } };
            },
          },
        },
      };
      assert.equal(await isClosed({ github, context, env: { PR_NUMBER: '42' } }), expected);
    });
  }
});

test('cleanup rejects a malformed PR number before reading a pull request', async () => {
  await assert.rejects(isClosed({ env: { PR_NUMBER: '42.1' } }), /valid pull request number/);
});
