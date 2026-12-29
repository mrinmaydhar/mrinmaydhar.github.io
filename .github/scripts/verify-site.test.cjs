'use strict';

const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const verifySite = require('./verify-site.cjs');

const url = 'https://example.com';
const css = '<link rel="stylesheet" href="/site.css">';
const files = {
  '/': css + '<link rel="manifest" href="site.webmanifest"><a href="/resume">Resume</a>',
  '/resume/': css + '<iframe src="Mrinmay_Dhar_Resume.pdf"></iframe>',
  '/site.css': '.home {}',
  '/resume/main.pdf': '%PDF-1.7\nresume',
  '/resume/Mrinmay_Dhar_Resume.pdf': '%PDF-1.7\nresume',
  '/favicon.ico': 'favicon',
  '/site.webmanifest': require('node:fs').readFileSync(path.join(__dirname, '../../web/site.webmanifest')),
};

function response(requestUrl, overrides = {}) {
  const finalUrl = new URL(requestUrl);
  if (finalUrl.pathname === '/resume') finalUrl.pathname += '/';
  const body = files[finalUrl.pathname];
  return {
    status: body ? 200 : 404,
    url: finalUrl.href,
    headers: new Headers({
      'content-type': finalUrl.pathname.endsWith('.pdf') ? 'application/pdf' :
        finalUrl.pathname.endsWith('.webmanifest') ? 'application/manifest+json' :
        finalUrl.pathname.endsWith('.css') ? 'text/css' :
        finalUrl.pathname.endsWith('.ico') ? 'image/x-icon' : 'text/html',
      'x-site-platform': 'cloudflare-workers',
      'x-content-type-options': 'nosniff',
      'content-security-policy': [
        "default-src 'none'", "manifest-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'",
        "frame-src 'self'", "style-src 'self'", "script-src-attr 'none'", "connect-src 'self'",
        `script-src 'nonce-${randomBytes(16).toString('base64')}' 'self' https://static.cloudflareinsights.com/beacon.min.js https://static.cloudflareinsights.com/beacon.min.js/`,
      ].join('; '),
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
    }),
    arrayBuffer: async () => Buffer.from(body || 'Not found'),
    ...overrides,
  };
}

const options = overrides => ({
  url,
  resumeFilename: 'Mrinmay_Dhar_Resume.pdf',
  attempts: 1,
  log() {},
  fetchImpl: async request => response(request),
  ...overrides,
});

test('the configured PDF filename is checked and invalid filenames fail before network access', async () => {
  const requests = [];
  await verifySite(options({
    resumeFilename: 'Custom_Resume.pdf',
    fetchImpl: async request => {
      requests.push(request.pathname);
      if (request.pathname.startsWith('/resume') && !request.pathname.endsWith('.pdf')) {
        return response(request, { arrayBuffer: async () => Buffer.from(css + '<iframe src="Custom_Resume.pdf">') });
      }
      return response(request, request.pathname === '/resume/Custom_Resume.pdf'
        ? { status: 200, arrayBuffer: async () => Buffer.from('%PDF-1.7\nresume') }
        : {});
    },
  }));
  assert.ok(requests.includes('/resume/Custom_Resume.pdf'));
  for (const resumeFilename of ['', '../resume.pdf', 'main.pdf', 'resume.PDF', 'resume name.pdf']) {
    await assert.rejects(verifySite(options({
      resumeFilename,
      fetchImpl: async () => assert.fail('Unexpected network request'),
    })), /RESUME_PDF_FILENAME/);
  }
});

test('public checks include the home page, viewer, CSS, PDFs and query-preserving redirects', async () => {
  const requests = [];
  await verifySite(options({
    url: 'https://www.example.com',
    canonicalUrl: url,
    fetchImpl: async request => {
      requests.push(request);
      const redirected = new URL(request);
      redirected.hostname = 'example.com';
      return response(redirected);
    },
  }));
  assert.deepEqual(requests.map(request => request.pathname), ['/', '/resume', '/resume/',
    '/favicon.ico', '/site.css', '/site.webmanifest', '/resume/main.pdf', '/resume/Mrinmay_Dhar_Resume.pdf']);
  assert.ok(requests.every(request => request.searchParams.has('site-check')));
});

test('custom-domain checks require real assets even when HTML is checked separately', async () => {
  const seen = [];
  await verifySite(options({
    assetsOnly: true,
    fetchImpl: async request => {
      seen.push(request.pathname);
      return response(request);
    },
  }));
  assert.deepEqual(seen, ['/favicon.ico', '/site.css', '/site.webmanifest', '/resume/main.pdf', '/resume/Mrinmay_Dhar_Resume.pdf']);
  await assert.rejects(verifySite(options({ assetsOnly: true, directory: 'public' })), /complete site/);
  await assert.rejects(verifySite(options({
    assetsOnly: true,
    fetchImpl: async request => response(request, { headers: new Headers({ 'cf-mitigated': 'challenge' }) }),
  })), /challenged/);
});

test('only a confirmed public manifest challenge can warn without passing the probe', async () => {
  const manifest = '/site.webmanifest';
  const challenge = {
    status: 403,
    headers: new Headers({ 'cf-mitigated': 'challenge', 'content-type': 'text/html; charset=UTF-8' }),
  };
  const logs = [];
  const probe = (overrides, path = manifest) => options({
    assetsOnly: true,
    log: message => logs.push(message),
    fetchImpl: async request => response(request, request.pathname === path ? overrides : {}),
  });
  await verifySite(probe(challenge));
  assert.equal(logs.filter(line => line.startsWith('::warning::')).length, 1);
  assert.equal(logs.filter(line => line.startsWith('PASS')).length, 4);
  assert.ok(!logs.some(line => line.startsWith('PASS') && line.includes(manifest)));
  await assert.rejects(verifySite({ ...probe(challenge), assetsOnly: false }), /challenged/);
  await assert.rejects(verifySite(probe(challenge, '/site.css')), /challenged/);
  await assert.rejects(verifySite(probe({ status: 403 })), /HTTP 403/);
  await assert.rejects(verifySite(probe({ ...challenge, status: 503 })), /challenged/);
  await assert.rejects(verifySite(probe({ ...challenge, url: 'https://other.example/' })), /Unexpected final URL/);
  await assert.rejects(verifySite(probe({ arrayBuffer: async () => Buffer.from('{}') })), /Invalid web manifest/);

  let calls = 0;
  await assert.rejects(verifySite(options({
    assetsOnly: true, attempts: 2, sleep: async () => {},
    fetchImpl: async request => response(request, request.pathname === manifest
      ? (++calls === 1 ? { status: 500 } : challenge) : {}),
  })), /challenged/);
});

test('artifact checks verify HTML bytes, both resume URL forms, PDF, favicon, and a real 404', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'site-verification-'));
  t.after(() => rm(directory, { recursive: true }));
  await mkdir(path.join(directory, 'resume'));
  for (const [pathname, body] of Object.entries(files)) {
    const file = pathname === '/' ? 'index.html' :
      pathname === '/resume/' ? 'resume/index.html' : pathname.slice(1);
    await writeFile(path.join(directory, file), body);
  }
  const requests = [];
  await verifySite(options({
    directory,
    fetchImpl: async request => {
      requests.push(request.pathname);
      return response(request);
    },
  }));
  assert.deepEqual(requests, ['/', '/resume', '/resume/', '/favicon.ico', '/site.css', '/site.webmanifest',
    '/resume/main.pdf', '/resume/Mrinmay_Dhar_Resume.pdf', '/__workers_missing_page_check__']);

  await assert.rejects(verifySite(options({
    directory,
    fetchImpl: async request => response(request, { arrayBuffer: async () => Buffer.from('Wrong site') }),
  })), /differs from the build artifact/);

  await assert.rejects(verifySite(options({
    directory,
    fetchImpl: async request => response(request, {
      url: request.href,
    }),
  })), /Unexpected final URL.*\/resume\?/);

  await assert.rejects(verifySite(options({
    directory,
    fetchImpl: async request => response(request,
      request.pathname === '/__workers_missing_page_check__' ? { status: 200 } : {}),
  })), /HTTP 200, expected 404/);
});

test('HTTP errors, bot challenges, wrong hosting, wrong content, and wrong redirects fail explicitly', async t => {
  const cases = [
    ['HTTP error', { status: 526 }, /HTTP 526/],
    ['challenge', { headers: new Headers({ 'cf-mitigated': 'challenge' }) }, /challenged/],
    ['wrong host', { url: 'https://other.example/favicon.ico' }, /Unexpected final URL/],
    ['wrong platform', { headers: new Headers({ 'content-type': 'text/html' }) }, /Workers static site/],
    ['wrong type', { headers: new Headers({ 'content-type': 'text/plain' }) }, /content type/],
    ['empty body', { arrayBuffer: async () => Buffer.alloc(0) }, /body is empty/],
  ];
  for (const [name, overrides, expected] of cases) {
    await t.test(name, async () => {
      await assert.rejects(verifySite(options({
        fetchImpl: async request => response(request, overrides),
      })), expected);
    });
  }
  await assert.rejects(verifySite(options({
    fetchImpl: async request => response(request,
      request.pathname.endsWith('.pdf') ? { arrayBuffer: async () => Buffer.from('Not a PDF') } : {}),
  })), /not a PDF/);

  await assert.rejects(verifySite(options({
    fetchImpl: async request => response(request, { url: request.origin + request.pathname }),
  })), /Unexpected final URL/);
});

test('a transient network failure is logged and retried with a delay', async () => {
  let calls = 0;
  const logs = [];
  const delays = [];
  await verifySite(options({
    attempts: 2,
    log: message => logs.push(message),
    sleep: async milliseconds => delays.push(milliseconds),
    fetchImpl: async (request, init) => {
      assert.ok(init.signal instanceof AbortSignal);
      if (++calls === 1) throw new Error('Network unavailable');
      return response(request);
    },
  }));
  assert.equal(calls, 9);
  assert.deepEqual(delays, [5_000]);
  assert.match(logs[0], /attempt 1\/2: Network unavailable/);
});

test('insecure URLs and URLs with credentials or paths fail before network access', async () => {
  for (const invalid of ['http://example.com', 'https://user:pass@example.com', 'https://example.com/path', 'https://example.com:8443']) {
    await assert.rejects(verifySite(options({
      url: invalid,
      fetchImpl: async () => assert.fail('Unexpected network request'),
    })), /must be an HTTPS origin/);
  }
});

test('healthy assets cannot hide a broken page, missing policy or stale download', async t => {
  for (const [name, change, error] of [
    ['unrelated HTML', r => { r.arrayBuffer = async () => Buffer.from('<html>Wrong site</html>'); }, /styled home/],
    ['lost CSP', r => r.headers.delete('content-security-policy'), /page security/],
    ['cacheable nonce', r => r.headers.set('cache-control', 'public'), /fresh script nonce/],
    ['repeated nonce', r => {
      const key = 'content-security-policy';
      r.headers.set(key, r.headers.get(key).replace(/'nonce-[^']+'/, "'nonce-AAAAAAAAAAAAAAAAAAAAAA=='"));
    }, /fresh script nonce/],
    ['lost nosniff', r => r.headers.delete('x-content-type-options'), /sniffing/],
    ['missing manifest link', r => {
      r.arrayBuffer = async () => Buffer.from(css + '<a href="/resume">Resume</a>');
    }, /manifest link/],
    ['invalid live manifest', r => {
      if (r.url.includes('site.webmanifest')) r.arrayBuffer = async () => Buffer.from('{}');
    }, /Invalid web manifest/],
    ['stale alias', r => {
      if (r.url.includes('Mrinmay_Dhar_Resume.pdf')) r.arrayBuffer = async () => Buffer.from('%PDF-stale');
    }, /aliases differ/],
  ]) {
    await t.test(name, async () => {
      await assert.rejects(verifySite(options({
        fetchImpl: async request => {
          const result = response(request);
          change(result);
          return result;
        },
      })), error);
    });
  }
});
