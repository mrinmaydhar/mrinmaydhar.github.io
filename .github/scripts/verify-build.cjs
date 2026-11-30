'use strict';

const { createTestHarness } = require('wrangler');
const verifySite = require('./verify-site.cjs');

async function main() {
  const server = createTestHarness({ workers: [{ configPath: 'wrangler.jsonc' }] });
  try {
    const { url: localUrl } = await server.listen();
    await verifySite({
      url: 'https://local-build.invalid',
      directory: 'public',
      attempts: 1,
      fetchImpl: async (request, options) => {
        const response = await fetch(new URL(request.pathname + request.search, localUrl), options);
        const finalUrl = new URL(response.url);
        // Adapt only the local origin; preserve actual redirect paths and query strings.
        if (finalUrl.origin === localUrl.origin) {
          finalUrl.protocol = 'https:';
          finalUrl.host = 'local-build.invalid';
          finalUrl.port = '';
        }
        return {
          status: response.status,
          url: finalUrl.href,
          headers: response.headers,
          body: response.body,
          arrayBuffer: () => response.arrayBuffer(),
        };
      },
    });
  } finally {
    await server.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
