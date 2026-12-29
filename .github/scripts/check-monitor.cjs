'use strict';

const { readFileSync } = require('node:fs');

// Only scheduled runs count. A manual retry can otherwise hide a missing schedule.
async function checkSchedule({ github, context, core, now = Date.now() }) {
  try {
    const { data } = await github.rest.actions.listWorkflowRuns({
      ...context.repo, workflow_id: 'monitor-site.yml', branch: 'main', event: 'schedule',
      status: 'success', per_page: 1,
    });
    const [run] = data.workflow_runs;
    const age = now - Date.parse(run?.created_at);
    if (run?.event !== 'schedule' || run.head_branch !== 'main' || run.conclusion !== 'success' ||
        !(age >= 0 && age <= 48 * 60 * 60 * 1000)) {
      core.warning('No successful scheduled site monitor within 48 hours. Check the schedule and run Monitor Public Site.');
      return;
    }
    core.info(`Last successful scheduled monitor started at ${run.created_at}.`);
  } catch {
    // A monitoring outage must not block a corrective PR.
    core.warning('Could not check the site monitor schedule. Inspect the scheduled runs.');
  }
}

// Query only the public OCI index. Never pull or execute the candidate image.
async function checkCompiler({ core, fetchImpl = fetch }) {
  const source = readFileSync(__dirname + '/compile-resume.sh', 'utf8');
  const pin = source.match(/^image=ghcr\.io\/xu-cheng\/texlive-alpine@(sha256:[a-f0-9]{64})$/m)?.[1];
  if (!pin) throw new Error('Expected a pinned TeX compiler image.');
  const image = 'xu-cheng/texlive-alpine';
  const options = { redirect: 'error', signal: AbortSignal.timeout(15_000) };
  try {
    const auth = await fetchImpl(`https://ghcr.io/token?service=ghcr.io&scope=repository:${image}:pull`, options);
    const token = auth.ok && (await auth.json()).token;
    if (!token) throw new Error('No anonymous registry access.');
    const result = await fetchImpl(`https://ghcr.io/v2/${image}/manifests/latest`, {
      ...options, method: 'HEAD',
      headers: { Accept: 'application/vnd.oci.image.index.v1+json', Authorization: `Bearer ${token}` },
    });
    const latest = result.headers.get('docker-content-digest');
    if (!result.ok || !/^sha256:[a-f0-9]{64}$/.test(latest)) throw new Error('Missing image digest.');
    if (pin === latest) core.info(`TeX compiler matches the upstream digest ${pin}.`);
    else core.warning(`TeX image changed to ${latest}. Review its source, age and PDF output before updating the pin.`);
  } catch {
    core.warning('Could not check the upstream TeX image. Verify the compiler digest manually.');
  }
}

module.exports = { checkSchedule, checkCompiler };
