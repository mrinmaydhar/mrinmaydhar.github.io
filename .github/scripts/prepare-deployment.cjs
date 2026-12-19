'use strict';

const { readFileSync, writeFileSync, appendFileSync } = require('node:fs');
const { hostname, workerSettings } = require('./site-settings.cjs');

function main() {
  const target = process.argv[2];
  if (target !== 'production' && target !== 'preview') {
    throw new Error('Select production or preview for the Wrangler deployment configuration.');
  }

  const config = JSON.parse(readFileSync('wrangler.json', 'utf8'));
  const { name, workersDevHost, previewDomain } = workerSettings();
  config.name = name;
  if (target === 'production') {
    const site = hostname(process.env.SITE_DOMAIN, 'SITE_DOMAIN');
    const www = hostname(`www.${site}`, 'SITE_DOMAIN with www');
    if (previewDomain === site || previewDomain === www || previewDomain.endsWith('.workers.dev')) {
      throw new Error('CLOUDFLARE_PREVIEW_DOMAIN must be a separate custom hostname.');
    }
    config.workers_dev = true;
    config.preview_urls = !previewDomain;
    config.routes = [site, www].map(pattern => ({ pattern, custom_domain: true }));
    if (previewDomain) {
      config.routes.push({ pattern: previewDomain, custom_domain: true, previews_enabled: true, enabled: false });
    }
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `workers_dev_url=https://${workersDevHost}\n`);
    }
  }

  writeFileSync('wrangler.deploy.json', `${JSON.stringify(config, null, 2)}\n`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
