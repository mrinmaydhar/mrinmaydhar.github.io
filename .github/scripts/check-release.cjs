'use strict';

const { setTimeout: delay } = require('node:timers/promises');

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
  if (context.eventName !== 'push') throw new Error('Unexpected release event.');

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

// The PR report covers a diff. A release needs full results for the merged tree.
module.exports = async function checkRelease({ github, context, core, sleep = delay, digest = process.env.SITE_DIGEST }) {
  const { repo, sha, ref, runNumber } = context;
  if (ref !== 'refs/heads/main') throw new Error('Only main can release the site.');
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Missing release commit.');

  for (let attempt = 0; attempt < 30; attempt++) {
    const { data } = await github.rest.actions.listWorkflowRuns({
      ...repo, workflow_id: 'codeql.yml', branch: 'main', head_sha: sha,
    });
    const run = data.workflow_runs.find(item =>
      item.path === workflow && item.head_sha === sha && item.head_branch === 'main' &&
      ['push', 'schedule', 'workflow_dispatch'].includes(item.event));
    if (!run || run.status !== 'completed') {
      core.info('Waiting for CodeQL on the release commit.');
      await sleep(10_000);
      continue;
    }
    if (run.conclusion !== 'success') throw new Error('CodeQL did not succeed on main.');
    const started = Date.parse(run.run_started_at);
    if (!(started > Date.now() - maxAge)) {
      throw new Error('Run CodeQL on main to refresh the release evidence.');
    }

    await checkReports({ github, context, core }, { sha, started });
    await requirePreview(github, context, digest);
    core.info(`Release inputs verified for site SHA-256 ${digest}.`);

    // A later documentation-only commit has no release run and cannot supersede this one.
    const releases = await github.rest.actions.listWorkflowRuns({
      ...repo, workflow_id: 'deploy.yml', branch: 'main', per_page: 1,
    });
    if (releases.data.workflow_runs[0]?.run_number !== runNumber) {
      throw new Error('This is no longer the latest site release.');
    }
    return;
  }
  throw new Error('No completed scan for this commit. Run CodeQL on main before retrying.');
};

// A docs-only merge may postdate the last full scan. Only a release must match an exact SHA.
module.exports.checkFreshness = inputs => checkReports(inputs);
