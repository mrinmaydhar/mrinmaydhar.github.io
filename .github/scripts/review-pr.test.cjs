'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { reviewDependencies, checkSigner } = require('./review-pr.cjs');

const base = '1'.repeat(40);
const head = '2'.repeat(40);
const page = { status: 200, headers: {}, data: [] };
const add = { change_type: 'added', scope: 'development', vulnerabilities: [] };

function review(...pages) {
  const github = { paginate: { async *iterator(route, args) {
    assert.equal(route, 'GET /repos/{owner}/{repo}/dependency-graph/compare/{basehead}');
    assert.equal(args.basehead, base + '...' + head);
    yield* pages;
  } } };
  return reviewDependencies(github, {}, base, head);
}

test('check the full comparison, including development tools and later pages', async () => {
  await review(page);
  await review({ ...page, data: [add, { change_type: 'removed', vulnerabilities: [{}] }] });
  await assert.rejects(review(), /Missing/);
  for (const bad of [
    { status: 206 }, { headers: null }, { data: {} }, { data: [null] }, { data: [{ change_type: 'added' }] },
    { headers: { 'x-github-dependency-graph-snapshot-warnings': 'warning' } },
    { data: [{ ...add, vulnerabilities: [{ severity: 'low' }] }] },
  ]) await assert.rejects(review(page, { ...page, ...bad }), /comparison|advisory/);
});

const owner = { type: 'User', id: 5 };
const bot = { id: 29139614 };
const pr = { user: bot, head: { sha: head } };
const commit = {
  sha: head, author: bot, committer: { id: 19864447 }, commit: { verification: { verified: true } },
};
const diff = name => `:100644 100644 ${base} ${head} M\0${name}\0`;
const fixture = { owner, pr, commit, diff: diff('.github/scripts/review-pr.cjs'), read: () => '' };

test('a verified owner head is required for policy changes, including this policy', () => {
  const signed = { ...commit, committer: owner };
  checkSigner({ ...fixture, commit: signed });
  for (const invalid of [
    commit, { ...signed, sha: base }, { ...signed, commit: { verification: { verified: false } } },
    { ...signed, committer: { id: 7 } },
  ]) assert.throws(() => checkSigner({ ...fixture, commit: invalid }), /Sign|owner/);
});

function update(name, before, after, extra = {}) {
  checkSigner({ ...fixture, diff: diff(name), read: sha => sha === base ? before : after, ...extra });
}

test('only verified Renovate changes to existing pins can use the bot exception', () => {
  const name = '.github/workflows/checks.yml';
  const yaml = '  uses: actions/checkout@' + base + ' # v1.0.0';
  const upgrade = yaml.replace(base, head).replace('v1', 'v2');
  update(name, yaml, upgrade);
  for (const edit of [upgrade + '\n  run: echo changed', upgrade.replace('checkout', 'cache'), '  uses: actions/checkout@main']) {
    assert.throws(() => update(name, yaml, edit), /owner/);
  }
  for (const extra of [
    { pr: { ...pr, user: owner } }, { commit: { ...commit, author: owner } },
    { diff: diff(name).replace('100644 100644', '100644 120000') },
    { diff: diff(name) + diff('.github/renovate.json') },
  ]) assert.throws(() => update(name, yaml, upgrade, extra));
});

test('accept tool versions and hashes, reject changes to the tools or registry', () => {
  for (const [file, before] of [
    ['.github/workflows/checks.yml', "  python-version: '1.2.3'"],
    ['.pre-commit-config.yaml', '  rev: ' + base + ' # frozen: v1.2.3'],
    ['.github/ci-requirements.txt', 'dep==1.2.3 --hash=sha256:' + '0'.repeat(64)],
    ['.node-version', '1.2.3\n'], ['package.json', '    "wrangler": "1.2.3"'],
  ]) {
    update(file, before, before.replace('1.2.3', '17.18.19'));
    assert.throws(() => update(file, before, before + '\nnew setting'), /owner/);
  }
  const lock = fs.readFileSync('package-lock.json', 'utf8');
  update('package-lock.json', lock, lock);
  assert.throws(() => update('package-lock.json', lock, lock.replace('registry.npmjs.org', 'other.invalid')), /owner/);
});
