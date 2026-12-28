'use strict';

const { appendFileSync, existsSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { hostname, resumeFilename } = require('./site-settings.cjs');
const { readRegular, requireDirectory, packSite, writeSite, webFiles, digest } = require('./site-files.cjs');

function prepareSite(root, env) {
  const filename = resumeFilename(env.RESUME_PDF_FILENAME);
  const origin = 'https://' + hostname(env.SITE_DOMAIN || 'local-build.invalid', 'SITE_DOMAIN');
  const output = path.join(root, 'public');
  requireDirectory(path.join(root, 'web'));
  requireDirectory(path.join(root, 'resume'));

  const files = new Map();
  files.set('LICENSE', readRegular(path.join(root, 'LICENSE')));
  for (const name of [...webFiles, 'resume/index.html']) {
    const source = name.startsWith('resume/') ? name : `web/${name}`;
    const data = readRegular(path.join(root, source));
    files.set(name, name.endsWith('.html')
      ? Buffer.from(data.toString().replaceAll('__SITE_ORIGIN__', origin).replaceAll('__RESUME_PDF_FILENAME__', filename))
      : data);
  }
  const pdf = readRegular(path.join(root, 'resume/main.pdf'));
  files.set('resume/main.pdf', pdf);
  files.set(`resume/${filename}`, pdf);

  const bundle = packSite(files, filename);
  const rebuild = existsSync(output);
  if (env.CI && rebuild) throw new Error('CI requires a clean public directory.');
  writeSite(output, files, filename, rebuild);
  return bundle;
}

module.exports = prepareSite;

if (require.main === module) {
  const bundle = prepareSite(process.cwd(), process.env);
  const hash = digest(bundle);
  console.log(`Static site SHA-256: ${hash}`);
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(path.join(process.env.RUNNER_TEMP, 'static-site.json'), bundle, { flag: 'wx' });
    appendFileSync(process.env.GITHUB_OUTPUT, `digest=${hash}\n`);
  }
}
