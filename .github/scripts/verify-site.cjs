'use strict';

const { readFile } = require('node:fs/promises');
const path = require('node:path');

const ASSETS = [
  { url: '/favicon.ico', file: 'favicon.ico', type: 'image/' },
  { url: '/resume/main.pdf', file: 'resume/main.pdf', type: 'application/pdf' },
];
const PAGES = [
  { url: '/', file: 'index.html', type: 'text/html' },
  { url: '/resume', finalPath: '/resume/', file: 'resume/index.html', type: 'text/html' },
  { url: '/resume/', file: 'resume/index.html', type: 'text/html' },
];

function siteUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('The site URL must be an HTTPS origin without credentials, a path, or a query.');
  }
  return url;
}

module.exports = async function verifySite({
  url,
  canonicalUrl = url,
  directory,
  resumeFilename = process.env.RESUME_PDF_FILENAME,
  fetchImpl = globalThis.fetch,
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  attempts = 6,
  log = console.info,
} = {}) {
  const base = siteUrl(url);
  const canonical = siteUrl(canonicalUrl);
  if (!resumeFilename || !/^[A-Za-z0-9_-]+\.pdf$/.test(resumeFilename) || resumeFilename === 'main.pdf') {
    throw new Error('RESUME_PDF_FILENAME must be a PDF filename with only letters, numbers, underscores, or hyphens, and must not be main.pdf.');
  }
  const assets = [...ASSETS, {
    url: `/resume/${resumeFilename}`,
    file: `resume/${resumeFilename}`,
    type: 'application/pdf',
  }];
  const checks = directory
    ? [...PAGES, ...assets, { url: '/__workers_missing_page_check__', status: 404 }]
    : assets;

  for (const check of checks) {
    const expected = directory && check.file
      ? await readFile(path.join(directory, check.file))
      : undefined;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const requestUrl = new URL(check.url, base);
        requestUrl.searchParams.set('site-check', `${Date.now()}-${attempt}`);
        const response = await fetchImpl(requestUrl, { signal: AbortSignal.timeout(15_000) });
        if (response.headers.get('cf-mitigated') === 'challenge') {
          throw new Error('Cloudflare challenged the check before it reached the site.');
        }
        if (response.status !== (check.status || 200)) {
          throw new Error(`HTTP ${response.status}, expected ${check.status || 200}.`);
        }
        const finalUrl = new URL(response.url);
        if (finalUrl.origin !== canonical.origin ||
            finalUrl.pathname !== (check.finalPath || check.url) ||
            finalUrl.search !== requestUrl.search) {
          throw new Error(`Unexpected final URL: ${response.url}`);
        }
        if (check.type) {
          const type = (response.headers.get('content-type') || '').split(';')[0].trim();
          const validType = check.type === 'image/' ? type.startsWith('image/') : type === check.type;
          if (!validType) throw new Error(`Unexpected content type: ${type || '<missing>'}`);
          if (response.headers.get('x-site-platform') !== 'cloudflare-workers') {
            throw new Error('The response does not identify the Workers static site.');
          }
          const body = Buffer.from(await response.arrayBuffer());
          if (!body.length) throw new Error('The response body is empty.');
          if (expected && !body.equals(expected)) throw new Error('The response differs from the build artifact.');
          if (check.type === 'application/pdf' && body.subarray(0, 5).toString() !== '%PDF-') {
            throw new Error('The resume response is not a PDF.');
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

if (require.main === module) {
  module.exports({
    url: process.env.SITE_URL,
    canonicalUrl: process.env.CANONICAL_URL || process.env.SITE_URL,
    directory: process.env.SITE_DIRECTORY,
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
