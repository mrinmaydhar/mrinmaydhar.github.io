'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

test('production releases preserve existing domain bindings', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'worker-'));
  t.after(() => rmSync(cwd, { recursive: true }));
  const config = JSON.parse(readFileSync(join(__dirname, '../../wrangler.json'), 'utf8'));
  const prepare = input => {
    writeFileSync(join(cwd, 'wrangler.json'), JSON.stringify(input));
    return spawnSync(process.execPath, [join(__dirname, 'prepare-deployment.cjs'), 'production'], {
      cwd,
      env: {
        SITE_DOMAIN: 'example.com',
        CLOUDFLARE_WORKER_NAME: 'portfolio',
        CLOUDFLARE_WORKERS_DEV_SUBDOMAIN: 'account',
      },
      encoding: 'utf8',
    });
  };
  const result = prepare(config);
  assert.equal(result.status, 0, result.stderr);
  const release = JSON.parse(readFileSync(join(cwd, 'wrangler.deploy.json'), 'utf8'));
  assert.equal(release.name, 'portfolio');
  assert.equal(release.workers_dev, true);
  assert.equal(release.preview_urls, true);
  for (const key of ['route', 'routes']) {
    assert.equal(key in release, false);
    assert.equal(prepare({ ...config, [key]: 'example.com/*' }).status, 1);
  }
});
