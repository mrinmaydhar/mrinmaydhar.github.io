'use strict';

const { readFileSync } = require('node:fs');
const { hostname } = require('./site-settings.cjs');

async function checkSecurityContact({ core, context, fetchImpl = fetch, now = Date.now(), domain = process.env.SITE_DOMAIN }) {
  const site = hostname(domain, 'SITE_DOMAIN');
  const response = await fetchImpl(`https://${site}/.well-known/security.txt`, {
    redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== 'text/plain') {
    throw new Error('Expected a public text file at /.well-known/security.txt.');
  }
  const { owner, repo } = context.repo;
  const lines = (await response.text()).split(/\r?\n/);
  const expires = lines.filter(line => /^Expires:/i.test(line));
  const until = Date.parse(expires[0]?.slice('Expires:'.length).trim());
  if (!lines.includes(`Contact: https://github.com/${owner}/${repo}/security/advisories/new`) ||
      expires.length !== 1 || !(until > now)) {
    throw new Error('Verify the private reporting link and expiry in Cloudflare security.txt.');
  }
  const days = Math.ceil((until - now) / 86_400_000);
  if (days <= 30) core.warning(`Renew Cloudflare security.txt within ${days} days.`);
  else core.info(`Verified the security contact. It expires in ${days} days.`);
}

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

module.exports = { checkSchedule, checkCompiler, checkSecurityContact };
