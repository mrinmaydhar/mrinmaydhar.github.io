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
