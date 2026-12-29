'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { inspect, required, latestRelease, releasePaths } = require('./changes.cjs');

function diff(...names) {
  return names.map(name => `:100644 100644 0123456 1234567 M\0${name}\0`).join('');
}

test('only a complete regular Markdown diff can skip a main scan', () => {
  assert.equal(required(diff('README.md', 'docs/deployment.md', 'docs/a/b.md'), 'push'), false);
  assert.equal(required(':100644 000000 0123456 0000000 D\0docs/removed.md\0', 'push'), false);
  assert.equal(required(':000000 100644 0000000 1234567 A\0docs/new.md\0', 'push'), false);
  for (const raw of [
    '', 'malformed', diff('README.md') + 'partial', diff('docs/page.mdx'),
    diff('README.md').replace(' M', ' D'), diff('AGENTS.md'), diff('.gitignore'),
    diff('docs/hidden.cjs'), diff('docs/a.md', 'web/site.css'), diff('package-lock.json'), diff('LICENSE'),
    diff('docs/weird\nname.md'), diff('other/README.md'), diff('.github/workflows/codeql.yml'),
    diff('docs/guide.md').replace('100644 100644', '100644 100755'),
    diff('docs/link.md').replace('100644 100644', '120000 120000'),
    ':100644 000000 0123456 0000000 D\0script.js\0:000000 100644 0000000 1234567 A\0docs/note.md\0',
    diff(...Array(3005).fill('docs/guide.md'), 'site-worker.mjs'),
  ]) assert.equal(required(raw, 'push'), true);
});

test('only unrelated files skip both the PR build and the trusted preview', () => {
  for (const [name, needed] of [
    ['README.md', false], ['docs/guide.md', false], ['AGENTS.md', false], ['.gitignore', false],
    ['.agents/skills/portfolio-ci/SKILL.md', false], ['.github/renovate.json', false],
    ['.agents/skills/portfolio-ci/agents/openai.yaml', false],
    ['.github/workflows/codeql.yml', false], ['.github/workflows/monitor-site.yml', false],
    ['.github/workflows/checks.yml', true], ['.github/workflows/preview.yml', true],
    ['.github/workflows/deploy.yml', true], ['.github/scripts/changes.cjs', true],
    ['LICENSE', true], ['web/index.html', true], ['resume/main.tex', true], ['docs/site.js', true],
    ['.agents/skills/portfolio-ci/script.js', true], ['package-lock.json', true],
    ['wrangler.json', true], ['site-worker.mjs', true], ['unknown', true],
  ]) {
    assert.equal(required(diff(name), 'pull_request'), needed, name);
  }
});

test('manual checks and unverified revisions get the full build', () => {
  assert.equal(inspect('workflow_dispatch'), true);
  assert.equal(inspect('push', '', 'a'.repeat(40)), true);
  assert.equal(inspect('pull_request', 'a'.repeat(40), 'refs/heads/main'), true);
});

test('release inputs always require a preview and both main analyses', () => {
  for (const name of [...releasePaths, 'web/index.html', 'resume/main.tex']) {
    assert.equal(required(diff(name), 'pull_request'), true, name);
    assert.equal(required(diff(name), 'push'), true, name);
  }
  assert.throws(() => latestRelease('main'), /Missing main revision/);
});
