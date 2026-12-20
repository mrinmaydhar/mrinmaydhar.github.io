'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { isClosed } = require('./preview-pr.cjs');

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
