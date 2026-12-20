'use strict';

const { lstat, readdir, rename } = require('node:fs/promises');
const path = require('node:path');

async function validateTree(directory) {
  const metadata = await lstat(directory);
  if (metadata.isSymbolicLink()) {
    throw new Error('The artifact must contain only regular files and directories.');
  }
  if (metadata.isFile()) return;
  if (!metadata.isDirectory()) {
    throw new Error('The artifact must contain only regular files and directories.');
  }

  for (const entry of await readdir(directory)) {
    await validateTree(path.join(directory, entry));
  }
}

async function main() {
  if (!process.env.RUNNER_TEMP) throw new Error('RUNNER_TEMP is not set.');
  const source = path.join(process.env.RUNNER_TEMP, 'preview-assets');
  const destination = path.join(process.cwd(), 'public');
  const sourceInfo = await lstat(source).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!sourceInfo?.isDirectory() || sourceInfo.isSymbolicLink()) {
    throw new Error('The preview artifact directory is missing or invalid.');
  }

  await validateTree(source);
  await rename(source, destination);
}

main().catch(error => {
  console.error(`::error::${error.message}`);
  process.exitCode = 1;
});
