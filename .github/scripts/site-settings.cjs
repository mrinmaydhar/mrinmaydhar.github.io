'use strict';

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function dnsLabel(value, name) {
  if (!value || !label.test(value)) {
    throw new Error(`Set ${name} to a single DNS label with lowercase letters, digits, or hyphens.`);
  }
  return value;
}

function hostname(value, name) {
  const parts = value?.split('.') ?? [];
  if (parts.length < 2 || value.length > 253 || !parts.every(part => label.test(part))) {
    throw new Error(`Set ${name} to a lowercase hostname without a scheme, port, or path.`);
  }
  return value;
}

function workerSettings(env = process.env) {
  const name = dnsLabel(env.CLOUDFLARE_WORKER_NAME, 'CLOUDFLARE_WORKER_NAME');
  const subdomain = dnsLabel(env.CLOUDFLARE_WORKERS_DEV_SUBDOMAIN, 'CLOUDFLARE_WORKERS_DEV_SUBDOMAIN');
  const previewDomain = env.CLOUDFLARE_PREVIEW_DOMAIN
    ? hostname(env.CLOUDFLARE_PREVIEW_DOMAIN, 'CLOUDFLARE_PREVIEW_DOMAIN')
    : '';
  return { name, workersDevHost: `${name}.${subdomain}.workers.dev`, previewDomain };
}

function resumeFilename(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,120}\.pdf$/.test(value) ||
      value.toLowerCase() === 'main.pdf') {
    throw new Error('Set RESUME_PDF_FILENAME to a safe PDF filename other than main.pdf.');
  }
  return value;
}

module.exports = { hostname, workerSettings, resumeFilename };
