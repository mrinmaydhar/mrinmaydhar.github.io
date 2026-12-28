'use strict';

const { execFileSync } = require('node:child_process');

// The PR action supplies early feedback. Check every page again under main's
// policy because the action can return a partial comparison after a timeout.
async function reviewDependencies(github, repo, base, head) {
  const pages = github.paginate.iterator('GET /repos/{owner}/{repo}/dependency-graph/compare/{basehead}', {
    ...repo, basehead: `${base}...${head}`, per_page: 100,
  });
  let count = 0;
  for await (const { status, headers, data } of pages) {
    if (status !== 200 || !headers || !Array.isArray(data) ||
        headers['x-github-dependency-graph-snapshot-warnings']) {
      throw new Error('Incomplete dependency comparison. Check the snapshots and rerun CI Gate.');
    }
    for (const change of data) {
      if (!['added', 'removed'].includes(change?.change_type) || !Array.isArray(change.vulnerabilities)) {
        throw new Error('Unexpected dependency comparison.');
      }
      if (change.change_type === 'added' && change.vulnerabilities.length) {
        throw new Error('A new dependency has an advisory. Check the Dependency Review summary.');
      }
    }
    count++;
  }
  if (!count) throw new Error('Missing dependency comparison.');
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: 'pipe' });

// Do not let an update change the action, hook, or commands that run it.
function pinsOnly(name, before, after) {
  if (name === 'package-lock.json') {
    const { packages, lockfileVersion } = JSON.parse(after);
    return lockfileVersion === 3 && packages?.['node_modules/wrangler'] &&
      Object.entries(packages).every(([key, pkg]) => key === '' ||
        (pkg.resolved?.startsWith('https://registry.npmjs.org/') && /^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity)));
  }
  if (name === '.node-version') return /^\d+\.\d+\.\d+\n?$/.test(after);
  let normalize;
  if (/^\.github\/workflows\/[\w-]+\.yml$/.test(name)) {
    normalize = text => text
      .replace(/^( +uses: [\w./-]+@)[a-f0-9]{40} # v?\d+\.\d+\.\d+$/gm, '$1<pin>')
      .replace(/^( +python-version: )'\d+\.\d+\.\d+'$/gm, '$1<pin>');
  } else if (name === '.github/ci-requirements.txt') {
    normalize = text => text.replace(/\\\n +/g, '')
      .replace(/^([\w.-]+)==\d+(?:\.\d+)+(?: --hash=sha256:[a-f0-9]{64})+$/gm, '$1==<pin>');
  } else if (name === '.pre-commit-config.yaml') {
    normalize = text => text.replace(/^( +rev: )[a-f0-9]{40} # frozen: v?\d+\.\d+\.\d+$/gm, '$1<pin>');
  } else if (name === 'package.json') {
    normalize = text => text.replace(/^( +"wrangler": ")\d+\.\d+\.\d+"$/gm, '$1<pin>');
  } else {
    return false;
  }
  return !after.includes('<pin>') && normalize(before) === normalize(after);
}

function checkSigner({ owner, pr, commit, diff, read = sha => git('cat-file', 'blob', sha) }) {
  if (commit.sha !== pr.head.sha || commit.commit.verification?.verified !== true) {
    throw new Error('Sign the head commit before changing CI or deployment inputs.');
  }
  if (owner.type === 'User' && owner.id && commit.committer?.id === owner.id) return;

  // GitHub signs Renovate app commits through web-flow.
  const renovate = 29139614;
  if (pr.user.id !== renovate || commit.author?.id !== renovate || commit.committer?.id !== 19864447) {
    throw new Error('A verified repository owner commit is required.');
  }
  const fields = diff.split('\0');
  if (fields.pop() !== '' || !fields.length || fields.length % 2) throw new Error('Incomplete Git diff.');
  for (let i = 0; i < fields.length; i += 2) {
    const entry = /^:100644 100644 ([a-f0-9]{40}) ([a-f0-9]{40}) M$/.exec(fields[i]);
    const name = fields[i + 1];
    if (!entry) throw new Error('Renovate may only edit existing regular files.');
    if (!pinsOnly(name, read(entry[1]), read(entry[2]))) {
      throw new Error('Changes outside dependency pins require a signed owner commit.');
    }
  }
}

async function reviewPR({ github, context, pr }) {
  const base = pr.base.sha;
  const head = pr.head.sha;
  if (base !== context.sha || ![base, head].every(value => /^[a-f0-9]{40}$/.test(value))) {
    throw new Error('The PR must be current with the trusted main revision.');
  }
  const diff = git('diff', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff', '--no-textconv',
    '--ignore-submodules=none', '-z', `${base}...${head}`, '--', '.github', '.pre-commit-config.yaml',
    '.node-version', '.npmrc', 'package.json', 'package-lock.json', 'wrangler.json', 'site-worker.mjs', 'web/_headers');
  if (diff) {
    const { data: commit } = await github.rest.repos.getCommit({ ...context.repo, ref: head });
    checkSigner({ owner: context.payload.repository.owner, pr, commit, diff });
  }
  await reviewDependencies(github, context.repo, base, head);
}

module.exports = { reviewPR, reviewDependencies, checkSigner };
