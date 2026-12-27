'use strict';

const { appendFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { digest, maxBundle, readRegular, unpackSite, writeSite } = require('./site-files.cjs');

function unpackArtifact(temp, destination, filename, expected) {
  const directory = path.join(temp, 'site-artifact');
  const files = readdirSync(directory);
  if (files.length !== 1) throw new Error('Expected one site artifact.');
  const bundle = readRegular(path.join(directory, files[0]), maxBundle);
  const hash = digest(bundle);
  if (hash !== expected) throw new Error('Site artifact digest mismatch.');
  writeSite(destination, unpackSite(bundle, filename), filename);
  return hash;
}

module.exports = unpackArtifact;

if (require.main === module) {
  const { RUNNER_TEMP, RESUME_PDF_FILENAME, GITHUB_OUTPUT, EXPECTED_DIGEST } = process.env;
  const hash = unpackArtifact(RUNNER_TEMP, 'public', RESUME_PDF_FILENAME, EXPECTED_DIGEST);
  console.log(`Static site SHA-256: ${hash}`);
  appendFileSync(GITHUB_OUTPUT, `digest=${hash}\n`);
}
