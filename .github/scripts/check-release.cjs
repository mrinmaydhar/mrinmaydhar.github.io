'use strict';

const { latestRelease } = require('./changes.cjs');

const workflow = '.github/workflows/codeql.yml';
const languages = ['actions', 'javascript-typescript'];
const maxAge = 8 * 86_400_000; // Weekly scans plus one day for scheduling delays.

// GitHub returns the newest analyses first. Never look past a failed report for a clean one.
async function checkReports({ github, context, core }, release) {
  const ref = 'refs/heads/main';
  const { data } = await github.request('GET /repos/{owner}/{repo}/code-scanning/analyses', {
    ...context.repo, ref, tool_name: 'CodeQL', per_page: 100,
  });
  const since = release ? release.started : Date.now() - maxAge;
  for (const language of languages) {
    const report = data.find(item =>
      item.ref === ref && item.tool.name === 'CodeQL' &&
      item.category === `${workflow}:analyze/language:${language}` &&
      (!release || item.commit_sha === release.sha));
    if (!report || !(Date.parse(report.created_at) >= since) || report.error || report.warning ||
        !(report.rules_count > 0) || report.results_count !== 0) {
      throw new Error(`Missing, stale, incomplete or nonempty CodeQL results for ${language} on ${release?.sha ?? 'main'}.`);
    }
    core.info(`CodeQL ${language} analysis ${report.id} passed for ${report.commit_sha} at ${report.created_at}.`);
  }
}

// The trusted preview workflow records the digest only after checking both private URLs.
async function requirePreview(github, context, digest) {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error('Missing release digest.');
  // An explicitly confirmed manual deployment can apply new repository variables.
  if (context.eventName === 'workflow_dispatch') return;

  const { repo, sha, payload, serverUrl } = context;
  const { data: commit } = await github.rest.repos.getCommit({ ...repo, ref: sha });
  if (commit.parents.length !== 2 || commit.parents[0].sha !== payload.before) {
    throw new Error('Expected a merge commit on the previous main revision.');
  }
  const head = commit.parents[1].sha;
  const { data: statuses } = await github.rest.repos.listCommitStatusesForRef({ ...repo, ref: head });
  const status = statuses.find(item => item.context === 'Private PR Preview');
  const prefix = `${serverUrl}/${repo.owner}/${repo.repo}/actions/runs/`;
  const id = Number(status?.target_url?.slice(prefix.length));
  if (status?.state !== 'success' || status.creator?.login !== 'github-actions[bot]' ||
      status.description !== `Verified site SHA-256: ${digest}` ||
      !Number.isSafeInteger(id) || id < 1 || status.target_url !== prefix + id) {
    throw new Error('The release does not match a verified preview of the merged PR.');
  }
  const { data: preview } = await github.rest.actions.getWorkflowRun({ ...repo, run_id: id });
  if (preview.path !== '.github/workflows/preview.yml' || preview.event !== 'workflow_run' ||
      preview.head_branch !== 'main' || preview.head_sha !== payload.before ||
      preview.status !== 'completed' || preview.conclusion !== 'success') {
    throw new Error('The preview did not succeed on the trusted merge base.');
  }
}

// The two analysis jobs are prerequisites of this call on a push. A manual
// deployment must find a separate completed scan. Neither path waits on a runner.
async function releaseScan(github, context, attempt) {
  const { repo, sha, runId, eventName, payload } = context;
  const manual = eventName === 'workflow_dispatch';
  if (!manual && eventName !== 'push') throw new Error('Unexpected release event.');
  if (manual && payload.inputs?.confirm !== 'DEPLOY_PRODUCTION') {
    throw new Error('Missing manual deployment confirmation.');
  }
  const { data: current } = await github.rest.actions.getWorkflowRun({ ...repo, run_id: runId });
  if (current.id !== runId || current.run_attempt !== attempt || current.status !== 'in_progress' ||
      current.path !== (manual ? '.github/workflows/deploy.yml' : workflow) ||
      current.event !== eventName || current.head_sha !== sha || current.head_branch !== 'main') {
    throw new Error('Unexpected release workflow or attempt.');
  }

  // An older run must never undo a later manual change to deployment settings.
  const { data: deployments } = await github.rest.actions.listWorkflowRuns({
    ...repo, workflow_id: 'deploy.yml', event: 'workflow_dispatch', branch: 'main', per_page: 1,
  });
  const [latest] = deployments.workflow_runs;
  const superseded = manual
    ? latest?.id !== runId
    : latest && !(Date.parse(latest.created_at) < Date.parse(current.created_at));
  if (superseded) {
    throw new Error('A newer manual deployment supersedes this release.');
  }
  if (!manual) return current;

  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo, workflow_id: 'codeql.yml', branch: 'main', head_sha: sha,
  });
  const scan = data.workflow_runs.find(item =>
    item.path === workflow && item.head_sha === sha && item.head_branch === 'main' &&
    ['push', 'schedule', 'workflow_dispatch'].includes(item.event));
  if (scan?.status !== 'completed' || scan.conclusion !== 'success') {
    throw new Error('Run CodeQL on main and wait for success before deploying.');
  }
  return scan;
}

module.exports = async function checkRelease({
  github, context, core, digest = process.env.SITE_DIGEST,
  artifact = process.env.SITE_ARTIFACT, attempt = Number(process.env.GITHUB_RUN_ATTEMPT),
  findRelease = latestRelease,
}) {
  const { repo, sha, ref } = context;
  if (ref !== 'refs/heads/main') throw new Error('Only main can release the site.');
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Missing release commit.');
  if (!/^[1-9][0-9]*$/.test(artifact)) throw new Error('Missing build artifact ID.');
  const scan = await releaseScan(github, context, attempt);
  const started = Date.parse(scan.run_started_at);
  if (!(started > Date.now() - maxAge)) throw new Error('Run CodeQL on main to refresh the release evidence.');
  await checkReports({ github, context, core }, { sha, started });
  await requirePreview(github, context, digest);

  // A later docs merge does not supersede an automatic site release. If main
  // advanced beyond the checkout, Git fails closed on the unknown revision.
  const { data: branch } = await github.rest.repos.getBranch({ ...repo, branch: 'main' });
  const latest = context.eventName === 'push' ? findRelease(branch.commit.sha) : branch.commit.sha;
  if (latest !== sha) throw new Error('This is no longer the latest site release.');
  core.info(`Release inputs verified for site SHA-256 ${digest}.`);
};

// A docs-only merge may postdate the last full scan. Only a release must match an exact SHA.
module.exports.checkFreshness = inputs => checkReports(inputs);
