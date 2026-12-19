'use strict';

const { readFileSync, writeFileSync } = require('node:fs');
const { hostname } = require('./site-settings.cjs');

const siteHost = hostname(process.env.SITE_DOMAIN || 'local-build.invalid', 'SITE_DOMAIN');
const resumeFilename = process.env.RESUME_PDF_FILENAME;

function render(source, destination) {
  const html = readFileSync(source, 'utf8')
    .replaceAll('__SITE_ORIGIN__', `https://${siteHost}`)
    .replaceAll('__RESUME_PDF_FILENAME__', resumeFilename);
  writeFileSync(destination, html);
}

render('web/index.html', 'public/index.html');
render('resume/index.html', 'public/resume/index.html');
