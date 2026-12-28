'use strict';

const { createHash } = require('node:crypto');
const { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { resumeFilename } = require('./site-settings.cjs');

const webFiles = [
  '_headers', 'android-chrome-192x192.png', 'android-chrome-512x512.png',
  'apple-touch-icon.png', 'favicon-16x16.png', 'favicon-32x32.png', 'favicon.ico',
  'index.html', 'memoji.png', 'site.css', 'site.webmanifest',
];

const maxFile = 5 * 1024 ** 2;
const maxBundle = 17 * 1024 ** 2;

function siteFiles(filename) {
  return [
    'LICENSE', ...webFiles, 'resume/index.html', 'resume/main.pdf', `resume/${resumeFilename(filename)}`,
  ].sort();
}

function requireDirectory(directory) {
  if (!lstatSync(directory).isDirectory()) throw new Error('Expected a real site directory.');
}

function readRegular(file, limit = maxFile) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > limit) {
    throw new Error(`Missing, empty, oversized or non-regular file: ${file}`);
  }
  return readFileSync(file);
}

// Rebuild locally only when all existing output paths are known regular files.
function checkOutput(directory, names) {
  requireDirectory(directory);
  requireDirectory(path.join(directory, 'resume'));
  const actual = readdirSync(directory).filter(name => name !== 'resume');
  actual.push(...readdirSync(path.join(directory, 'resume')).map(name => `resume/${name}`));
  if (actual.length !== names.length || actual.sort().some((name, i) => name !== names[i])) {
    throw new Error('Unexpected or missing site files. Move old output aside before rebuilding.');
  }
  for (const name of names) readRegular(path.join(directory, name));
}

function validate(files, filename) {
  let total = 0;
  for (const [name, bytes] of files) {
    total += bytes.length;
    if (!bytes.length || bytes.length > maxFile || total > 12 * 1024 ** 2) {
      throw new Error('Empty or oversized site content.');
    }
    if (name.endsWith('.html') && /__SITE_ORIGIN__|__RESUME_PDF_FILENAME__/.test(bytes.toString())) {
      throw new Error('Unrendered site template.');
    }
    if (name.endsWith('.pdf') && bytes.subarray(0, 5).toString() !== '%PDF-') {
      throw new Error('Invalid resume PDF.');
    }
  }
  if (!files.get('resume/main.pdf').equals(files.get(`resume/${filename}`))) {
    throw new Error('The two resume files differ.');
  }

  // Keep PRs from introducing redirects, cookies or additional routing rules.
  const [scope, ...headers] = files.get('_headers').toString().trim().split(/\r?\n/);
  const allowed = new Set(['Content-Security-Policy', 'X-Content-Type-Options',
    'X-Site-Platform', 'Referrer-Policy', 'Permissions-Policy']);
  if (scope !== '/*' || headers.some(line => {
    const match = /^  ([A-Za-z-]+): [ -~]+$/.exec(line);
    return !match || !allowed.delete(match[1]);
  }) || allowed.size) throw new Error('Unexpected site header policy.');
}

// A sorted JSON array of [path, base64] pairs has no timestamps, links or file modes.
function packSite(files, filename) {
  validate(files, filename);
  return Buffer.from(JSON.stringify(siteFiles(filename).map(name => [name, files.get(name).toString('base64')])));
}

function unpackSite(data, filename) {
  if (data.length > maxBundle) throw new Error('Oversized site bundle.');
  const names = siteFiles(filename);
  const entries = JSON.parse(data.toString());
  if (!Array.isArray(entries) || entries.length !== names.length) throw new Error('Wrong file count.');
  const files = new Map();
  for (const [index, name] of names.entries()) {
    const entry = entries[index];
    if (!Array.isArray(entry) || entry.length !== 2 || entry[0] !== name || typeof entry[1] !== 'string') {
      throw new Error('Unexpected site file.');
    }
    files.set(name, Buffer.from(entry[1], 'base64'));
  }
  if (!data.equals(packSite(files, filename))) throw new Error('Noncanonical site bundle.');
  return files;
}

function writeSite(directory, files, filename, rebuild = false) {
  const names = siteFiles(filename);
  if (rebuild) {
    checkOutput(directory, names);
  } else {
    mkdirSync(directory);
    mkdirSync(path.join(directory, 'resume'));
  }
  // Paths always come from the trusted list, never from the artifact.
  for (const name of names) writeFileSync(path.join(directory, name), files.get(name));
}

function digest(data) {
  return createHash('sha256').update(data).digest('hex');
}

module.exports = { webFiles, maxBundle, siteFiles, readRegular, requireDirectory, packSite, unpackSite, writeSite, digest };
