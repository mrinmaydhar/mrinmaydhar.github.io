'use strict';

const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { hostname, resumeFilename: checkFilename } = require('./site-settings.cjs');
const { checkManifest } = require('./site-files.cjs');

const ASSETS = [
  { url: '/favicon.ico', file: 'favicon.ico', type: 'image/' },
  { url: '/site.css', file: 'site.css', type: 'text/css' },
  { url: '/site.webmanifest', file: 'site.webmanifest', type: 'application/manifest+json' },
  { url: '/resume/main.pdf', file: 'resume/main.pdf', type: 'application/pdf' },
];
const PAGES = [
  { url: '/', file: 'index.html', type: 'text/html' },
  { url: '/resume', finalPath: '/resume/', file: 'resume/index.html', type: 'text/html' },
  { url: '/resume/', file: 'resume/index.html', type: 'text/html' },
];

function siteUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('The site URL must be an HTTPS origin without credentials, a path, or a query.');
  }
  return url;
}

function verifyPage(check, headers, body, filename, nonces) {
  const csp = (headers.get('content-security-policy') || '').split(';').map(rule => rule.trim());
  const required = ["default-src 'none'", "script-src-attr 'none'", "connect-src 'self'", "base-uri 'none'",
    "form-action 'none'", "frame-ancestors 'self'", "frame-src 'self'", "style-src 'self'", "manifest-src 'self'"];
  if (required.some(rule => !csp.includes(rule)) || headers.get('referrer-policy') !== 'no-referrer') {
    throw new Error('Missing page security policy.');
  }
  const scripts = csp.find(rule => rule.startsWith('script-src '));
  const nonce = scripts?.match(/'nonce-([A-Za-z0-9+/]{22}==)'/)?.[1];
  const beacon = 'https://static.cloudflareinsights.com/beacon.min.js';
  if (!nonce || scripts !== `script-src 'nonce-${nonce}' 'self' ${beacon} ${beacon}/` ||
      !headers.get('cache-control')?.includes('no-store') || nonces.has(nonce)) {
    throw new Error('Expected a fresh script nonce and a non-cacheable page.');
  }
  nonces.add(nonce);
  const marker = check.url === '/' ? 'href="/resume"' : `<iframe src="${filename}"`;
  if (!body.includes(marker) || !body.includes('href="/site.css"')) {
    throw new Error('Expected the styled home page or resume viewer.');
  }
  if (check.url === '/' && !body.includes('rel="manifest" href="site.webmanifest"')) {
    throw new Error('Missing home page manifest link.');
  }
}

module.exports = async function verifySite({
  url,
  canonicalUrl = url,
  directory,
  assetsOnly = false,
  resumeFilename = process.env.RESUME_PDF_FILENAME,
  fetchImpl = globalThis.fetch,
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  attempts = 6,
  log = console.info,
} = {}) {
  const base = siteUrl(url);
  const canonical = siteUrl(canonicalUrl);
  checkFilename(resumeFilename);
  const assets = [...ASSETS, {
    url: `/resume/${resumeFilename}`,
    file: `resume/${resumeFilename}`,
    type: 'application/pdf',
  }];
  if (directory && assetsOnly) throw new Error('Build comparisons require the complete site.');
  const checks = assetsOnly ? assets : [...PAGES, ...assets];
  const nonces = new Set();
  if (directory) checks.push({ url: '/__workers_missing_page_check__', status: 404 });
  let pdf;

  for (const check of checks) {
    const expected = directory && check.file
      ? await readFile(path.join(directory, check.file))
      : undefined;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const requestUrl = new URL(check.url, base);
        requestUrl.searchParams.set('site-check', `${Date.now()}-${attempt}`);
        const response = await fetchImpl(requestUrl, { signal: AbortSignal.timeout(15_000) });
        const finalUrl = new URL(response.url);
        if (finalUrl.origin !== canonical.origin ||
            finalUrl.pathname !== (check.finalPath || check.url) ||
            finalUrl.search !== requestUrl.search) {
          throw new Error(`Unexpected final URL: ${response.url}`);
        }
        const type = (response.headers.get('content-type') || '').split(';')[0].trim();
        if (response.headers.get('cf-mitigated') === 'challenge') {
          await response.body?.cancel();
          // The Worker and both private previews must always serve the real manifest.
          // A later challenge must never mask a failed response from the site.
          if (assetsOnly && check.url === '/site.webmanifest' && attempt === 1 &&
              response.status === 403 && type === 'text/html') {
            log(`::warning::Cloudflare challenged ${base.origin}${check.url}. Verify the public manifest in a browser.`);
            break;
          }
          throw new Error('Cloudflare challenged the check before it reached the site.');
        }
        if (response.status !== (check.status || 200)) {
          throw new Error(`HTTP ${response.status}, expected ${check.status || 200}.`);
        }
        if (check.type) {
          const validType = check.type === 'image/' ? type.startsWith('image/') : type === check.type;
          if (!validType) throw new Error(`Unexpected content type: ${type || '<missing>'}`);
          if (response.headers.get('x-site-platform') !== 'cloudflare-workers') {
            throw new Error('The response does not identify the Workers static site.');
          }
          if (response.headers.get('x-content-type-options') !== 'nosniff') {
            throw new Error('Missing MIME sniffing protection.');
          }
          const body = Buffer.from(await response.arrayBuffer());
          if (!body.length) throw new Error('The response body is empty.');
          if (expected && !body.equals(expected)) throw new Error('The response differs from the build artifact.');
          if (check.type === 'application/manifest+json') checkManifest(body);
          if (check.type === 'text/html') verifyPage(check, response.headers, body, resumeFilename, nonces);
          if (check.type === 'application/pdf') {
            if (body.subarray(0, 5).toString() !== '%PDF-') throw new Error('The resume response is not a PDF.');
            if (pdf && !pdf.equals(body)) throw new Error('The live resume aliases differ.');
            pdf = body;
          }
        } else {
          await response.body?.cancel();
        }
        log(`PASS ${base.origin}${check.url}`);
        break;
      } catch (error) {
        const message = `${base.origin}${check.url}, attempt ${attempt}/${attempts}: ${error.message}`;
        log(message);
        if (attempt === attempts) throw new Error(message, { cause: error });
        await sleep(5_000);
      }
    }
  }
};

async function main() {
  if (process.argv[2] === 'public-assets') {
    // Bot Fight Mode challenges HTML from hosted runners. Always test pages on the Worker.
    const domain = hostname(process.env.SITE_DOMAIN, 'SITE_DOMAIN');
    for (const host of [domain, `www.${domain}`]) {
      await module.exports({ url: `https://${host}`, canonicalUrl: `https://${domain}`, assetsOnly: true });
    }
    return;
  }
  await module.exports({
    url: process.env.SITE_URL,
    canonicalUrl: process.env.CANONICAL_URL || process.env.SITE_URL,
    directory: process.env.SITE_DIRECTORY,
  });
}

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
