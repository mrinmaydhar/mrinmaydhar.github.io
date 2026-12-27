'use strict';

const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');

// Unknown inputs get every check. Only ordinary Markdown is exempt from a main scan.
function isDocumentation(name) {
  return name === 'README.md' || /^docs\/(?:[\w.-]+\/)*[\w.-]+\.md$/.test(name);
}

const nonSite = new Set([
  '.gitignore', 'AGENTS.md', '.github/CODEOWNERS', '.github/renovate.json',
  '.github/ci-requirements.txt', '.pre-commit-config.yaml',
  '.github/workflows/codeql.yml', '.github/workflows/monitor-site.yml',
]);

function isNonSite(name) {
  return isDocumentation(name) || nonSite.has(name) ||
    /^\.agents\/skills\/[a-z0-9-]+\/(?:SKILL\.md|agents\/openai\.yaml)$/.test(name);
}

function required(raw, event) {
  // Git records an absent path with mode 000000 on the corresponding side.
  const modes = { A: '000000 100644', M: '100644 100644', D: '100644 000000' };
  const fields = raw.split('\0');
  if (fields.pop() !== '' || !fields.length || fields.length % 2) return true;
  const exempt = event === 'push' ? isDocumentation : isNonSite;
  for (let i = 0; i < fields.length; i += 2) {
    // --no-renames reports both paths. Include deleted files and reject links and mode changes.
    const entry = /^:(\d{6} \d{6}) [a-f0-9]+ [a-f0-9]+ ([AMD])$/.exec(fields[i]);
    if (!entry || modes[entry[2]] !== entry[1] || !exempt(fields[i + 1])) return true;
  }
  return false;
}

function inspect(event, base, head) {
  if (!['pull_request', 'push'].includes(event) ||
      ![base, head].every(sha => /^[a-f0-9]{40}$/.test(sha))) return true;
  const range = event === 'push' ? `${base}..${head}` : `${base}...${head}`;
  try {
    const raw = execFileSync('git', ['diff', '--raw', '--no-renames', '--no-ext-diff', '--no-textconv',
      '--ignore-submodules=none', '-z', range, '--'], { encoding: 'utf8', stdio: 'pipe' });
    return required(raw, event);
  } catch {
    console.warn('No complete change list. Require all checks.');
    return true;
  }
}

module.exports = { inspect, required };

if (require.main === module) {
  const run = inspect(process.env.GITHUB_EVENT_NAME, process.env.BASE_SHA, process.env.HEAD_SHA);
  console.info(run ? 'Full checks required.' : 'Only exempt paths changed.');
  appendFileSync(process.env.GITHUB_OUTPUT, `required=${run}\n`);
}
