'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { prepare, isClosed } = require('./preview-pr.cjs');

test('only a ready PR at the checked commit can schedule a preview', async t => {
  const repo = { id: 1 };
  const head = { repo, sha: 'a'.repeat(40), ref: 'feature' };
  const base = { repo, ref: 'main' };
  const context = {
    repo: { owner: 'example', repo: 'site' },
    payload: {
      repository: repo,
      workflow_run: {
        head_sha: head.sha, head_branch: head.ref,
        pull_requests: [{ number: 42, head, base }],
      },
    },
  };

  for (const [description, draft, sha, expected] of [
    ['draft', true, head.sha, {}],
    ['ready', false, head.sha, { number: 42, head: head.sha, needed: true }],
    ['updated after CI', false, 'b'.repeat(40), {}],
  ]) {
    await t.test(description, async () => {
      const outputs = {};
      const github = {
        rest: {
          pulls: {
            async get() {
              return { data: { state: 'open', draft, base, head: { ...head, sha }, changed_files: 1 } };
            },
            listFiles: () => {},
          },
        },
        async paginate() {
          assert.equal(description, 'ready');
          return [{ filename: 'web/index.html' }];
        },
      };
      await prepare({
        github, context,
        core: { info: () => {}, setOutput: (name, value) => { outputs[name] = value; } },
      });
      assert.deepEqual(outputs, expected);
    });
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
