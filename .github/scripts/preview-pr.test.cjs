'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { prepare, identifyArtifact, confirmCurrent, report, isClosed } = require('./preview-pr.cjs');

function previewFixture() {
  const repo = { id: 1 };
  const head = { repo, sha: 'a'.repeat(40), ref: 'feature' };
  const base = { repo, ref: 'main', sha: 'c'.repeat(40) };
  const run = {
    id: 5, workflow_id: 10, run_attempt: 2, status: 'completed', conclusion: 'success',
    event: 'pull_request', head_repository: repo, path: '.github/workflows/checks.yml',
    run_started_at: '2026-01-01T10:00:00Z',
    head_sha: head.sha, head_branch: head.ref, pull_requests: [{ number: 42, head, base }],
  };
  const context = {
    repo: { owner: 'example', repo: 'site' }, runId: 17, serverUrl: 'https://github.com',
    eventName: 'workflow_run', ref: 'refs/heads/main', sha: base.sha,
    payload: { repository: repo, workflow_run: run },
  };
  const pr = { number: 42, state: 'open', draft: false, base: { ...base }, head: { ...head }, changed_files: 1 };
  const latest = { ...run };
  const outputs = {};
  const statuses = [];
  const github = {
    rest: {
      pulls: { async get() { return { data: pr }; } },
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
  };
  const core = { info() {}, setOutput(name, value) { outputs[name] = value; } };
  const env = {
    PR_NUMBER: '42', PR_HEAD: head.sha, PREPARE_RESULT: 'success', PREVIEW_NEEDED: 'true', PREVIEW_RESULT: 'success',
    SITE_DIGEST: 'd'.repeat(64),
  };
  return { github, core, context, env, run, pr, latest, outputs, statuses, checkChanges: () => true, review: async () => {} };
}

test('only the latest ready attempt can schedule, deploy or report a preview', async t => {
  for (const [description, change] of [
    ['wrong trigger', f => { f.context.eventName = 'pull_request'; }],
    ['wrong checkout', f => { f.context.ref = 'refs/heads/other'; }],
    ['another workflow', f => { f.run.path = '.github/workflows/other.yml'; }],
    ['non-PR run', f => { f.run.event = 'push'; }],
    ['fork run', f => { f.run.head_repository = { id: 7 }; }],
    ['stale main checkout', f => { f.context.sha = 'b'.repeat(40); }],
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
  assert.equal(f.statuses[0].description, 'Verified site SHA-256: ' + f.env.SITE_DIGEST);
});

test('missing digest blocks an otherwise green preview', async () => {
  const f = previewFixture();
  delete f.env.SITE_DIGEST;
  await report(f);
  assert.equal(f.statuses[0].state, 'failure');
});

test('a failed cleanup blocks success even with a verified digest', async () => {
  const f = previewFixture();
  f.env.PREVIEW_RESULT = 'failure';
  await report(f);
  assert.equal(f.statuses[0].state, 'failure');
});

test('a failed policy check blocks both deployment and a documentation exemption', async () => {
  const f = previewFixture();
  f.review = async () => { throw new Error('Missing comparison'); };
  f.checkChanges = () => assert.fail('No preview decision before trusted review');
  await assert.rejects(prepare(f), /Missing comparison/);
  assert.deepEqual(f.outputs, { number: 42, head: f.env.PR_HEAD });
  f.env.PREPARE_RESULT = 'failure';
  for (const needed of ['true', 'false']) {
    f.env.PREVIEW_NEEDED = needed;
    f.env.PREVIEW_RESULT = needed === 'true' ? 'success' : 'skipped';
    await report(f);
    assert.equal(f.statuses.at(-1).state, 'failure');
  }
});

test('only a unique current artifact from the checked PR can reach dev', async () => {
  const f = previewFixture();
  const origin = { id: f.run.id, head_sha: f.run.head_sha, repository_id: 1, head_repository_id: 1 };
  const artifact = {
    id: 66, name: 'static-site.json', size_in_bytes: 1024, expired: false,
    digest: 'sha256:' + 'a'.repeat(64), created_at: '2026-01-01T10:00:14Z', workflow_run: origin,
  };
  let data = { total_count: 1, artifacts: [artifact] };
  f.github.rest.actions.listWorkflowRunArtifacts = async params => {
    assert.equal(params.run_id, f.run.id);
    assert.equal(params.name, artifact.name);
    return { data };
  };
  await identifyArtifact(f);
  assert.deepEqual(f.outputs, { id: 66, digest: 'a'.repeat(64) });
  for (const invalid of [
    { id: 0 }, { digest: '' }, { expired: true }, { name: 'other' }, { size_in_bytes: 18 * 1024 ** 2 },
    { created_at: '2026-01-01T09:59:59Z' }, { workflow_run: { ...origin, id: 88 } },
    { workflow_run: { ...origin, head_sha: 'b'.repeat(40) } }, { workflow_run: { ...origin, head_repository_id: 2 } },
  ]) {
    data.artifacts = [{ ...artifact, ...invalid }];
    await assert.rejects(identifyArtifact(f), /invalid static-site/);
  }
  for (const artifacts of [[], [artifact, artifact]]) {
    data = { total_count: artifacts.length, artifacts };
    await assert.rejects(identifyArtifact(f), /invalid static-site/);
  }
});

test('a real CI failure is visible even if no preview was needed', async () => {
  const f = previewFixture();
  f.run.conclusion = f.latest.conclusion = 'failure';
  f.env.PREVIEW_NEEDED = 'false';
  await report(f);
  assert.equal(f.statuses[0].state, 'failure');
});

test('a preview exemption uses the verified base and head and still reports success', async () => {
  const f = previewFixture();
  f.checkChanges = (...args) => {
    assert.deepEqual(args, ['pull_request', f.pr.base.sha, f.pr.head.sha]);
    return false;
  };
  await prepare(f);
  assert.equal(f.outputs.needed, false);
  f.env.PREVIEW_NEEDED = 'false';
  f.env.PREVIEW_RESULT = 'skipped';
  await report(f);
  assert.equal(f.statuses[0].state, 'success');
  assert.match(f.statuses[0].description, /No preview needed/);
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
