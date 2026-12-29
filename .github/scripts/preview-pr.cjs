'use strict';

const { inspect } = require('./changes.cjs');
const { reviewPR } = require('./review-pr.cjs');

async function getPullRequest(github, context, number) {
  const { data } = await github.rest.pulls.get({ ...context.repo, pull_number: number });
  return data;
}

async function isCurrentAndReady(github, context, pr, head) {
  const { repository, workflow_run: run } = context.payload;
  if (context.eventName !== 'workflow_run' || context.ref !== 'refs/heads/main' ||
      run.event !== 'pull_request' || run.path !== '.github/workflows/checks.yml' ||
      !repository.id || run.head_repository?.id !== repository.id || pr.base.sha !== context.sha) return false;
  const checked = run.pull_requests.find(item => item.number === pr.number);
  if (pr.state !== 'open' || pr.draft !== false || pr.base.ref !== 'main' ||
      pr.base.repo.id !== repository.id || pr.head.repo?.id !== repository.id ||
      pr.head.sha !== head || run.head_sha !== head || pr.head.ref !== run.head_branch ||
      !checked?.base.sha || pr.base.sha !== checked.base.sha) return false;

  // Draft transitions and reruns can share the same head SHA.
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...context.repo, workflow_id: run.workflow_id, event: 'pull_request',
    branch: run.head_branch, head_sha: head, per_page: 1,
  });
  const [latest] = data.workflow_runs;
  return latest?.id === run.id && latest.run_attempt === run.run_attempt &&
    latest.status === 'completed' && latest.conclusion === run.conclusion;
}

async function prepare({ github, context, core, checkChanges = inspect, review = reviewPR }) {
  const run = context.payload.workflow_run;
  const repoId = context.payload.repository.id;
  const head = run.head_sha;
  const matches = (run.pull_requests ?? []).filter(pr =>
    pr.base.ref === 'main' && pr.base.repo.id === repoId && pr.head.repo.id === repoId &&
    pr.head.sha === head && pr.head.ref === run.head_branch);
  const number = matches[0]?.number;
  if (matches.length !== 1 || !Number.isSafeInteger(number) || number < 1 || !/^[0-9a-f]{40}$/.test(head)) {
    core.info('The CI run has no unique same-repository PR to main.');
    return;
  }

  const pr = await getPullRequest(github, context, number);
  if (!await isCurrentAndReady(github, context, pr, head)) {
    core.info('The PR or CI attempt is no longer current and ready.');
    return;
  }

  // Use main's policy and the verified commit IDs. Never run code from the PR.
  core.setOutput('number', number);
  core.setOutput('head', head);
  if (run.conclusion !== 'success') return;
  await review({ github, context, pr });
  core.info('Trusted PR policy and dependency comparison passed.');
  core.setOutput('needed', checkChanges('pull_request', pr.base.sha, head));
}

async function identifyArtifact({ github, context, core }) {
  const { maxBundle } = require('./site-files.cjs');
  const { workflow_run: run, repository } = context.payload;
  const { data } = await github.rest.actions.listWorkflowRunArtifacts({
    ...context.repo, run_id: run.id, name: 'static-site.json', per_page: 2,
  });
  const [artifact] = data.artifacts;
  const origin = artifact?.workflow_run;
  if (data.total_count !== 1 || !Number.isSafeInteger(artifact?.id) || artifact.id < 1 ||
      artifact.name !== 'static-site.json' || artifact.expired !== false ||
      !(artifact.size_in_bytes > 0 && artifact.size_in_bytes <= maxBundle) ||
      !/^sha256:[0-9a-f]{64}$/.test(artifact.digest) ||
      !(Date.parse(artifact.created_at) >= Date.parse(run.run_started_at)) ||
      origin?.id !== run.id || origin.head_sha !== run.head_sha ||
      origin.repository_id !== repository.id || origin.head_repository_id !== repository.id) {
    throw new Error('Missing or invalid static-site bundle. Rerun the full CI Gate.');
  }
  core.setOutput('id', artifact.id);
  core.setOutput('digest', artifact.digest.slice('sha256:'.length));
}

async function confirmCurrent({ github, context, env = process.env }) {
  const pr = await getPullRequest(github, context, Number(env.PR_NUMBER));
  if (!await isCurrentAndReady(github, context, pr, env.PR_HEAD)) {
    throw new Error('The PR or CI attempt is no longer current and ready.');
  }
}

async function report({ github, context, env = process.env }) {
  const { PR_HEAD, PR_NUMBER, PREPARE_RESULT, PREVIEW_NEEDED, PREVIEW_RESULT } = env;
  const pr = await getPullRequest(github, context, Number(PR_NUMBER));
  if (!await isCurrentAndReady(github, context, pr, PR_HEAD)) return;

  let state = 'failure';
  let description = 'Preview deployment, live check or cleanup failed.';
  if (context.payload.workflow_run.conclusion !== 'success') {
    description = 'CI Gate must pass before a preview can deploy.';
  } else if (PREPARE_RESULT !== 'success') {
    description = 'Check the trusted PR policy, dependency comparison and artifact.';
  } else if (PREVIEW_NEEDED === 'false' && PREVIEW_RESULT === 'skipped') {
    state = 'success';
    description = 'Verified changes outside the site. No preview needed.';
  } else if (PREVIEW_NEEDED === 'true' && PREVIEW_RESULT === 'success' &&
      /^[0-9a-f]{64}$/.test(env.SITE_DIGEST)) {
    state = 'success';
    description = `Verified site SHA-256: ${env.SITE_DIGEST}`;
  }

  const { owner, repo } = context.repo;
  await github.rest.repos.createCommitStatus({
    owner, repo, sha: PR_HEAD, state, description,
    context: 'Private PR Preview',
    target_url: `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`,
  });
}

async function isClosed({ github, context, env = process.env }) {
  const number = Number(env.PR_NUMBER);
  if (!/^[1-9][0-9]*$/.test(env.PR_NUMBER) || !Number.isSafeInteger(number)) {
    throw new Error('Set a valid pull request number for preview cleanup.');
  }
  const pr = await getPullRequest(github, context, number);
  const repoId = context.payload.repository.id;
  return pr.state === 'closed' && pr.base.ref === 'main' &&
    pr.base.repo.id === repoId && pr.head.repo?.id === repoId;
}

module.exports = { prepare, identifyArtifact, confirmCurrent, report, isClosed };
