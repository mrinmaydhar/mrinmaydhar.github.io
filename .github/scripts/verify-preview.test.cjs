'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { authenticate, verifyAccess } = require('./verify-preview.cjs');

const preview = new URL('https://pr-1-dev.example.workers.dev/');
const team = 'example.cloudflareaccess.com';
const location = `https://${team}/cdn-cgi/access/login/${preview.hostname}?state=opaque`;

test('both anonymous paths must redirect to this team and preview', async () => {
  const paths = [];
  await verifyAccess(preview, team, async (url, options) => {
    assert.equal(options.redirect, 'manual');
    assert.deepEqual(options.headers, { Accept: 'text/html' });
    paths.push(url.pathname);
    return Response.redirect(location, 302);
  });
  assert.deepEqual(paths, ['/', '/resume/main.pdf']);
});

test('generic denials, challenges and unrelated logins cannot satisfy Access checks', async () => {
  for (const response of [
    new Response('public'), new Response(null, { status: 403 }),
    new Response(null, { status: 302, headers: { location, 'cf-mitigated': 'challenge' } }),
    Response.redirect(location.replace(team, 'other.example.com'), 302),
    Response.redirect(location.replace(preview.hostname, 'other.example.com'), 302),
    Response.redirect(location.replace('https:', 'http:'), 302),
  ]) {
    await assert.rejects(verifyAccess(preview, team, async () => response), /expected Access login/);
  }
});

test('Access credentials never follow a cross-origin redirect', async () => {
  const calls = [];
  const request = authenticate(preview.origin, 'id', 'secret', async (url, options) => {
    calls.push(url.origin);
    assert.equal(options.redirect, 'manual');
    return Response.redirect('https://other.example.com/', 302);
  });
  await assert.rejects(request(preview), /different origin/);
  assert.deepEqual(calls, [preview.origin]);
});

test('each request to the same preview uses the complete Access pair', async () => {
  const paths = [];
  const request = authenticate(preview.origin, 'client-id', 'client-secret', async (url, options) => {
    assert.deepEqual(options.headers, {
      'CF-Access-Client-Id': 'client-id',
      'CF-Access-Client-Secret': 'client-secret',
    });
    assert.equal(options.redirect, 'manual');
    paths.push(url.pathname);
    return url.pathname === '/resume'
      ? Response.redirect(new URL('/resume/', url), 301)
      : new Response('viewer');
  });
  const response = await request(new URL('/resume', preview));
  assert.equal(await response.text(), 'viewer');
  assert.deepEqual(paths, ['/resume', '/resume/']);
});

test('a public PDF fails even when the home page requires Access', async () => {
  await assert.rejects(verifyAccess(preview, team, async url =>
    url.pathname === '/' ? Response.redirect(location, 302) : new Response('public PDF')
  ), /expected Access login/);
});
