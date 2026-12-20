'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { cleanup, findClosedPreviews } = require('./preview-pr.cjs');

const env = {
  CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
  CLOUDFLARE_API_TOKEN: 'test-token',
  CLOUDFLARE_WORKER_NAME: 'site-worker',
  CLOUDFLARE_WORKERS_DEV_SUBDOMAIN: 'site',
};
const context = {
  repo: { owner: 'example', repo: 'site' },
  payload: { repository: { id: 1 } },
};
const collection = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/workers/site-worker/previews`;

function pullRequest(state, headRepoId = 1, baseRef = 'main') {
  return { state, base: { ref: baseRef, repo: { id: 1 } }, head: { repo: { id: headRepoId } } };
}

function mockGitHub(pullRequests, lookedUp = []) {
  return {
    rest: {
      pulls: {
        async get({ owner, repo, pull_number: number }) {
          assert.equal(owner, context.repo.owner);
          assert.equal(repo, context.repo.repo);
          lookedUp.push(number);
          if (!pullRequests[number]) throw Object.assign(new Error('Not found'), { status: 404 });
          return { data: pullRequests[number] };
        },
      },
    },
  };
}

test('finds closed main PR previews across pages and skips unrelated previews', async () => {
  const pages = [
    [{ name: 'feature/main', id: 'a'.repeat(32) }, { name: 'pr-12', id: 'b'.repeat(32) },
      { name: 'pr-15', id: 'c'.repeat(32) }, { name: 'pr-20', id: 'd'.repeat(32) }],
    [{ name: 'pr-30', id: 'e'.repeat(32) }, { name: 'pr-40', id: 'f'.repeat(32) },
      { name: 'pr-51', id: 'a'.repeat(32) }],
  ];
  const lookedUp = [];
  const github = mockGitHub({
    12: pullRequest('open'),
    15: pullRequest('closed', 2),
    20: pullRequest('closed', 1, 'another-branch'),
    40: pullRequest('closed'),
    51: pullRequest('closed'),
  }, lookedUp);

  const previews = await findClosedPreviews({
    github, context, env,
    async fetchImpl(url, options) {
      assert.equal(url.origin + url.pathname, collection);
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer test-token');
      const page = Number(url.searchParams.get('page'));
      return Response.json({ success: true, result: pages[page - 1], result_info: { total_pages: pages.length } });
    },
  });

  assert.deepEqual(lookedUp, [12, 15, 20, 30, 40, 51]);
  assert.deepEqual(previews, [{ number: 40, id: 'f'.repeat(32) }, { number: 51, id: 'a'.repeat(32) }]);
});

test('deletes the selected Preview ID and accepts an already deleted preview', async () => {
  const id = 'c'.repeat(32);
  const messages = [];
  const github = mockGitHub({ 51: pullRequest('closed') });
  const responses = [
    Response.json({ success: true, result: null }),
    Response.json({ success: false, errors: [{ code: 10025 }] }, { status: 404 }),
  ];
  for (const response of responses) {
    await cleanup({
      github, context, env: { ...env, PR_NUMBER: '51', CLOUDFLARE_PREVIEW_ID: id },
      core: { info: message => messages.push(message) },
      async fetchImpl(url, options) {
        assert.equal(url.href, `${collection}/${id}`);
        assert.equal(options.method, 'DELETE');
        return response;
      },
    });
  }
  assert.deepEqual(messages, ['Deleted preview pr-51.', 'Preview pr-51 is already absent.']);
});

test('skips deletion if the pull request reopened after the preview was selected', async () => {
  await cleanup({
    github: mockGitHub({ 51: pullRequest('open') }), context,
    env: { ...env, PR_NUMBER: '51', CLOUDFLARE_PREVIEW_ID: 'c'.repeat(32) },
    core: { info: () => {} },
    async fetchImpl() {
      assert.fail('Cleanup reached Cloudflare for a reopened pull request.');
    },
  });
});
