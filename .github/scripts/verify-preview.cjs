'use strict';

const { appendFileSync, readFileSync } = require('node:fs');
const { hostname, workerSettings } = require('./site-settings.cjs');
const verifySite = require('./verify-site.cjs');

function previewUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Wrangler did not return a valid Workers Preview URL.');
  }
  return url;
}

async function verifyAccess(url, accessDomain, fetchImpl = fetch) {
  for (const path of ['/', '/resume/main.pdf']) {
    const response = await fetchImpl(new URL(path, url), {
      headers: { Accept: 'text/html' },
      redirect: 'manual', signal: AbortSignal.timeout(15_000),
    });
    await response.body?.cancel();
    const location = response.headers.get('location');
    const login = location && new URL(location, url);
    if (response.status !== 302 || response.headers.has('cf-mitigated') ||
        login?.origin !== `https://${accessDomain}` || login.username || login.password ||
        login.pathname !== `/cdn-cgi/access/login/${url.hostname}`) {
      throw new Error(`Anonymous access to ${url.origin}${path} did not redirect to the expected Access login (HTTP ${response.status}).`);
    }
  }
}

function authenticate(origin, clientId, clientSecret, fetchImpl = fetch) {
  return async (request, options) => {
    const headers = {
      'CF-Access-Client-Id': clientId,
      'CF-Access-Client-Secret': clientSecret,
    };
    let url = request;
    for (let redirects = 0; redirects < 5; redirects += 1) {
      if (url.origin !== origin) {
        throw new Error('Preview redirected to a different origin.');
      }
      const response = await fetchImpl(url, { ...options, headers, redirect: 'manual' });
      const location = response.headers.get('location');
      if (!location || response.status < 300 || response.status >= 400) return response;
      await response.body?.cancel();
      url = new URL(location, url);
    }
    throw new Error('Too many redirects from the preview.');
  };
}

async function main() {
  const { CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET, PR_NUMBER, RUNNER_TEMP,
    GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  if (!CF_ACCESS_CLIENT_ID || !CF_ACCESS_CLIENT_SECRET) {
    throw new Error('Set CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET in the dev environment.');
  }
  if (!/^[1-9][0-9]*$/.test(PR_NUMBER)) throw new Error('Missing or invalid PR number.');
  const { workersDevHost, previewDomain } = workerSettings();
  const accessDomain = hostname(process.env.CLOUDFLARE_ACCESS_DOMAIN, 'CLOUDFLARE_ACCESS_DOMAIN');
  const result = JSON.parse(readFileSync(`${RUNNER_TEMP}/wrangler-preview.json`, 'utf8'));
  const preview = previewUrl(result.preview?.urls?.[0]);
  const deployment = previewUrl(result.deployment?.urls?.[0]);
  const stableHost = previewDomain ? `pr-${PR_NUMBER}.${previewDomain}` : `pr-${PR_NUMBER}-${workersDevHost}`;
  const deploymentSuffix = `-${previewDomain ? stableHost : workersDevHost}`;
  const deploymentPrefix = deployment.hostname.slice(0, -deploymentSuffix.length);
  if (preview.hostname !== stableHost || preview.origin === deployment.origin ||
      !deployment.hostname.endsWith(deploymentSuffix) || !/^[a-z0-9-]+$/.test(deploymentPrefix)) {
    throw new Error('The preview and deployment URLs do not match the configured hosts.');
  }

  for (const url of [deployment, preview]) {
    await verifyAccess(url, accessDomain);
    await verifySite({
      url: url.href,
      directory: 'public',
      fetchImpl: authenticate(url.origin, CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET),
    });
  }
  appendFileSync(GITHUB_OUTPUT, `url=${preview.href}\n`);
  appendFileSync(GITHUB_STEP_SUMMARY, `[Open the private PR preview](${preview.href})\n`);
}

module.exports = { verifyAccess, authenticate };

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
