'use strict';

const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const verifySite = require('./verify-site.cjs');

const url = 'https://example.com';
const files = {
  '/': '<html>Home</html>',
  '/resume/': '<iframe src="Mrinmay_Dhar_Resume.pdf"></iframe>',
  '/resume/main.pdf': '%PDF-1.7\nresume',
  '/resume/Mrinmay_Dhar_Resume.pdf': '%PDF-1.7\nresume',
  '/favicon.ico': 'favicon',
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
        finalUrl.pathname.endsWith('.ico') ? 'image/x-icon' : 'text/html',
      'x-site-platform': 'cloudflare-workers',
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

test('public checks verify assets and a query-preserving canonical redirect without requesting HTML', async () => {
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
  assert.deepEqual(requests.map(request => request.pathname), ['/favicon.ico', '/resume/main.pdf', '/resume/Mrinmay_Dhar_Resume.pdf']);
  assert.ok(requests.every(request => request.searchParams.has('site-check')));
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
  assert.deepEqual(requests, ['/', '/resume', '/resume/', '/favicon.ico', '/resume/main.pdf', '/resume/Mrinmay_Dhar_Resume.pdf', '/__workers_missing_page_check__']);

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
    ['wrong platform', { headers: new Headers({ 'content-type': 'image/x-icon' }) }, /Workers static site/],
    ['wrong type', { headers: new Headers({ 'content-type': 'text/html' }) }, /content type/],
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
  assert.equal(calls, 4);
  assert.deepEqual(delays, [5_000]);
  assert.match(logs[0], /attempt 1\/2: Network unavailable/);
});

test('insecure URLs and URLs with credentials or paths fail before network access', async () => {
  for (const invalid of ['http://example.com', 'https://user:pass@example.com', 'https://example.com/path']) {
    await assert.rejects(verifySite(options({
      url: invalid,
      fetchImpl: async () => assert.fail('Unexpected network request'),
    })), /must be an HTTPS origin/);
  }
});
