// Cloudflare reads the nonce from the response CSP before injecting its bot check.
const beacon = 'https://static.cloudflareinsights.com/beacon.min.js';

export default {
  async fetch(request, env) {
    const asset = await env.ASSETS.fetch(request);
    const { pathname } = new URL(request.url);
    if (asset.status !== 200 || (pathname !== '/' && pathname !== '/resume/') ||
        !asset.headers.get('content-type')?.startsWith('text/html')) return asset;

    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
    const headers = new Headers(asset.headers);
    const policy = headers.get('content-security-policy');
    if (!policy?.includes("script-src 'none'")) {
      return new Response('Missing static security policy.', { status: 500 });
    }
    headers.set('content-security-policy', policy.replace("script-src 'none'",
      `script-src 'nonce-${nonce}' 'self' ${beacon} ${beacon}/; script-src-attr 'none'; connect-src 'self'`));
    headers.set('cache-control', 'private, no-store');
    headers.delete('etag');
    headers.delete('last-modified');
    return new Response(asset.body, { status: asset.status, headers });
  },
};
