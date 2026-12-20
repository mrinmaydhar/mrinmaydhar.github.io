'use strict';

const { copyFile, cp, mkdir, readdir, stat } = require('node:fs/promises');
const path = require('node:path');

const root = process.cwd();
const publicDirectory = path.join(root, 'public');

function resumeFilename(value) {
  if (!/^[A-Za-z0-9_-]+\.pdf$/.test(value) || value === 'main.pdf') {
    throw new Error('RESUME_PDF_FILENAME must be a PDF filename with only letters, numbers, underscores, or hyphens, and must not be main.pdf.');
  }
  return value;
}

async function copyWebAssets() {
  await mkdir(publicDirectory, { recursive: true });
  for (const name of await readdir(path.join(root, 'web'))) {
    // Match the workflow's former `web/*` glob, which does not include dotfiles.
    if (name.startsWith('.')) continue;
    await cp(path.join(root, 'web', name), path.join(publicDirectory, name), { recursive: true });
  }
}

async function findMainPdfs(directory, relativeDirectory = '') {
  const pdfs = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!relativeDirectory && (entry.name === '.git' || entry.name === 'public')) continue;
    const source = path.join(directory, entry.name);
    const relativePath = path.join(relativeDirectory, entry.name);
    if (entry.isDirectory()) {
      pdfs.push(...await findMainPdfs(source, relativePath));
    } else if (entry.isFile() && entry.name === 'main.pdf') {
      pdfs.push({ source, relativeDirectory });
    }
  }
  return pdfs;
}

async function copyResumePdfs() {
  for (const { source, relativeDirectory } of await findMainPdfs(root)) {
    const destinationDirectory = path.join(publicDirectory, relativeDirectory);
    await mkdir(destinationDirectory, { recursive: true });
    await copyFile(source, path.join(destinationDirectory, 'main.pdf'));

    const viewer = path.join(path.dirname(source), 'index.html');
    try {
      if ((await stat(viewer)).isFile()) {
        await copyFile(viewer, path.join(destinationDirectory, 'index.html'));
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  await copyFile(
    path.join(root, 'resume', 'main.pdf'),
    path.join(publicDirectory, 'resume', resumeFilename(process.env.RESUME_PDF_FILENAME)),
  );
}

async function listFiles(directory, relativeDirectory = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relativePath = path.join(relativeDirectory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listFiles(path.join(directory, entry.name), relativePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
  }
  return files;
}

async function main() {
  const resume = await stat(path.join(root, 'resume', 'main.pdf')).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!resume?.isFile() || resume.size === 0) {
    throw new Error('The compiled resume is missing or empty; refusing to publish an incomplete site.');
  }

  resumeFilename(process.env.RESUME_PDF_FILENAME);
  await copyWebAssets();
  await copyResumePdfs();

  console.log('--- Final site structure ---');
  for (const file of (await listFiles(publicDirectory)).sort()) console.log(file);
}

main().catch(error => {
  console.error(`::error::${error.message}`);
  process.exitCode = 1;
});
