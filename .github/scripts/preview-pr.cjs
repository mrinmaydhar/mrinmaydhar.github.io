'use strict';

const { workerSettings } = require('./site-settings.cjs');

async function getPullRequest(github, context, number) {
  const { data } = await github.rest.pulls.get({ ...context.repo, pull_number: number });
  return data;
}

function isCurrent(pr, repoId, head) {
  return pr.state === 'open' && pr.base.ref === 'main' && pr.base.repo.id === repoId &&
    pr.head.repo?.id === repoId && pr.head.sha === head;
}

function isSiteChange(filename) {
  return Boolean(filename) && filename !== 'README.md' && !filename.startsWith('docs/');
}

async function prepare({ github, context, core }) {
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
  if (!isCurrent(pr, repoId, head)) {
    core.info('The PR closed or changed since the CI run started.');
    return;
  }

  const files = await github.paginate(github.rest.pulls.listFiles, {
    ...context.repo, pull_number: number, per_page: 100,
  });
  // If the file list is incomplete, require a preview.
  const needed = files.length !== pr.changed_files ||
    files.some(file => isSiteChange(file.filename) || isSiteChange(file.previous_filename));
  core.setOutput('number', number);
  core.setOutput('head', head);
  core.setOutput('needed', needed);
}

async function confirmCurrent({ github, context }) {
  const pr = await getPullRequest(github, context, Number(process.env.PR_NUMBER));
  if (!isCurrent(pr, context.payload.repository.id, process.env.PR_HEAD)) {
    throw new Error('The PR closed or changed since the CI run started.');
  }
}

async function report({ github, context }) {
  const { PR_HEAD, PR_NUMBER, PREVIEW_NEEDED, PREVIEW_RESULT } = process.env;
  const pr = await getPullRequest(github, context, Number(PR_NUMBER));
  if (!isCurrent(pr, context.payload.repository.id, PR_HEAD)) return;

  let state = 'failure';
  let description = 'Preview deployment or live check failed.';
  if (context.payload.workflow_run.conclusion !== 'success') {
    description = 'CI Gate must pass before a preview can deploy.';
  } else if (PREVIEW_NEEDED === 'false') {
    state = 'success';
    description = 'Documentation changes do not need a preview.';
  } else if (PREVIEW_RESULT === 'success') {
    state = 'success';
    description = 'Private preview deployed and verified.';
  }

  const { owner, repo } = context.repo;
  await github.rest.repos.createCommitStatus({
    owner, repo, sha: PR_HEAD, state, description,
    context: 'Private PR Preview',
    target_url: `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`,
  });
}

async function previewRequest(url, method, token, fetchImpl) {
  const response = await fetchImpl(url, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (method === 'DELETE' && response.status === 204) return {};
  const data = await response.json();
  if (method === 'DELETE' && response.status === 404 &&
      data.errors?.some(error => error.code === 10025)) {
    return null;
  }
  if (!response.ok || !data.success) {
    const codes = data.errors?.map(error => error.code).filter(Number.isInteger).join(', ');
    throw new Error(`Cloudflare preview ${method} returned HTTP ${response.status}${codes ? ` (API ${codes})` : ''}.`);
  }
  return data;
}

function previewCollection(env) {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: accountId } = env;
  if (!token || !/^[a-f0-9]{32}$/i.test(accountId)) {
    throw new Error('Set the Cloudflare API token and account ID in the dev environment.');
  }
  const { name: worker } = workerSettings(env);
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/workers/${worker}/previews`;
}

async function isClosedPullRequest(github, context, number) {
  const repoId = context.payload.repository.id;
  const pr = await getPullRequest(github, context, number).catch(error => {
    if (error.status === 404) return null;
    throw error;
  });
  return pr?.state === 'closed' && pr.base.ref === 'main' &&
    pr.base.repo.id === repoId && pr.head.repo?.id === repoId;
}

async function findClosedPreviews({ github, context, env = process.env, fetchImpl = globalThis.fetch }) {
  const collection = previewCollection(env);
  const candidates = [];
  const perPage = 100;
  for (let page = 1; ; page += 1) {
    const url = new URL(collection);
    url.search = new URLSearchParams({ page, per_page: perPage, order_by: 'name', order: 'asc' });
    const { result, result_info: pagination } = await previewRequest(url, 'GET', env.CLOUDFLARE_API_TOKEN, fetchImpl);
    if (!Array.isArray(result)) throw new Error('Cloudflare did not return a list of Previews.');
    for (const { name, id } of result) {
      const match = /^pr-([1-9][0-9]*)$/.exec(name);
      const number = match && Number(match[1]);
      if (!Number.isSafeInteger(number) || !await isClosedPullRequest(github, context, number)) continue;
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error(`Cloudflare returned an invalid ID for ${name}.`);
      candidates.push({ number, id });
    }
    // GitHub can queue at most 256 matrix jobs. A later run finds remaining previews.
    if (candidates.length >= 256) return candidates.slice(0, 256);
    const lastPage = pagination?.total_pages ?? (result.length < perPage ? page : page + 1);
    if (page >= lastPage) return candidates;
  }
}

async function cleanup({ github, context, core, env = process.env, fetchImpl = globalThis.fetch }) {
  const { PR_NUMBER, CLOUDFLARE_PREVIEW_ID: id } = env;
  const number = Number(PR_NUMBER);
  if (!/^[1-9][0-9]*$/.test(PR_NUMBER) || !Number.isSafeInteger(number) ||
      !/^[a-f0-9]{32}$/.test(id)) {
    throw new Error('The cleanup job requires a pull request number and Preview ID.');
  }
  if (!await isClosedPullRequest(github, context, number)) {
    core.info(`PR #${number} is no longer eligible for preview cleanup.`);
    return;
  }

  const url = new URL(`${previewCollection(env)}/${id}`);
  const result = await previewRequest(url, 'DELETE', env.CLOUDFLARE_API_TOKEN, fetchImpl);
  core.info(result ? `Deleted preview pr-${number}.` : `Preview pr-${number} is already absent.`);
}

module.exports = { prepare, confirmCurrent, report, findClosedPreviews, cleanup };
