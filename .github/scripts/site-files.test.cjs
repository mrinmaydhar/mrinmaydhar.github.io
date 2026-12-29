'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const prepareSite = require('./prepare-site.cjs');
const { unpackSite, siteFiles, webFiles, digest } = require('./site-files.cjs');
const unpackArtifact = require('./unpack-site.cjs');

const filename = 'My_Resume.pdf';
const env = { SITE_DOMAIN: 'example.com', RESUME_PDF_FILENAME: filename };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ['web', 'resume', 'docs']) fs.mkdirSync(path.join(root, dir));
  for (const name of ['LICENSE', ...webFiles.map(name => 'web/' + name), 'resume/index.html']) {
    fs.copyFileSync(path.resolve(__dirname, '../..', name), path.join(root, name));
  }
  fs.writeFileSync(path.join(root, 'resume/main.pdf'), '%PDF-1.7\nexample');
  return root;
}

test('only declared files ship and the manifest changes with content or settings', t => {
  const root = fixture(t);
  const output = path.join(root, 'public');
  fs.writeFileSync(path.join(root, 'docs/main.pdf'), 'unrelated');
  fs.writeFileSync(path.join(root, 'web/secret.txt'), 'unrelated');
  const hash = digest(prepareSite(root, env));
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, digest(prepareSite(root, env)));
  const paths = fs.readdirSync(output, { recursive: true }).filter(name => name !== 'resume');
  assert.deepEqual(paths.sort(), siteFiles(filename));
  assert.match(fs.readFileSync(path.join(output, 'index.html'), 'utf8'), /https:\/\/example.com/);
  assert.match(fs.readFileSync(path.join(output, 'resume/index.html'), 'utf8'), /src="My_Resume.pdf"/);
  assert.notEqual(hash, digest(prepareSite(root, { ...env, SITE_DOMAIN: 'other.example' })));
  fs.appendFileSync(path.join(root, 'web/site.css'), '\n');
  assert.notEqual(hash, digest(prepareSite(root, env)));
  assert.throws(() => prepareSite(root, { ...env, CI: 'true' }), /clean public/);
  fs.writeFileSync(path.join(output, 'old'), 'keep');
  assert.throws(() => prepareSite(root, env), /Unexpected or missing/);
  assert.equal(fs.readFileSync(path.join(output, 'old'), 'utf8'), 'keep');
});

test('the web manifest names the site and uses both local PNG sizes', t => {
  const root = fixture(t);
  const file = path.join(root, 'web/site.webmanifest');
  const original = JSON.parse(fs.readFileSync(file));
  for (const change of [
    m => { m.name = ' '; }, m => { delete m.short_name; }, m => { m.icons = []; },
    m => { m.theme_color = ['#ffffff']; },
    m => { m.icons[1] = m.icons[0]; }, m => { m.icons[0].type = 'image/svg+xml'; },
    m => { m.icons[0].src = '//example.org/icon.png'; }, m => { m.start_url = '/other'; },
  ]) {
    const manifest = structuredClone(original);
    change(manifest);
    fs.writeFileSync(file, JSON.stringify(manifest));
    assert.throws(() => prepareSite(root, env), /web manifest/);
  }
  fs.writeFileSync(file, JSON.stringify(original));
  fs.copyFileSync(path.join(root, 'web/android-chrome-192x192.png'), path.join(root, 'web/android-chrome-512x512.png'));
  assert.throws(() => prepareSite(root, env), /Invalid manifest icon/);
});

test('the published license always comes from the repository root', t => {
  const root = fixture(t);
  const license = path.join(root, 'LICENSE');
  const output = path.join(root, 'public', 'LICENSE');
  fs.writeFileSync(path.join(root, 'web', 'LICENSE'), 'stale copy');
  const first = prepareSite(root, env);
  assert.deepEqual(fs.readFileSync(output), fs.readFileSync(license));

  fs.appendFileSync(license, '\nUpdated notice\n');
  const rebuilt = prepareSite(root, env);
  assert.notEqual(digest(rebuilt), digest(first));
  assert.deepEqual(unpackSite(rebuilt, filename).get('LICENSE'), fs.readFileSync(license));
  assert.deepEqual(fs.readFileSync(output), fs.readFileSync(license));

  fs.unlinkSync(license);
  assert.throws(() => prepareSite(root, env), { code: 'ENOENT' });
  fs.symlinkSync('web/LICENSE', license);
  assert.throws(() => prepareSite(root, env), /regular file/);
});

test('build inputs and outputs must be regular files with no aliases to other paths', t => {
  const root = fixture(t);
  for (const name of ['main.pdf', 'Main.pdf', '../a.pdf', 'a'.repeat(121) + '.pdf']) {
    assert.throws(() => prepareSite(root, { ...env, RESUME_PDF_FILENAME: name }), /RESUME_PDF_FILENAME/);
  }
  const pdf = path.join(root, 'resume/main.pdf');
  fs.renameSync(pdf, pdf + '.old');
  fs.symlinkSync(pdf + '.old', pdf);
  assert.throws(() => prepareSite(root, env), /regular file/);
  fs.unlinkSync(pdf);
  fs.renameSync(pdf + '.old', pdf);
  const output = path.join(root, 'public');
  fs.symlinkSync(path.join(root, 'web'), output);
  assert.throws(() => prepareSite(root, env), /real site directory/);
  fs.unlinkSync(output);
  prepareSite(root, env);
  const alias = path.join(output, 'resume', filename);
  fs.unlinkSync(alias);
  fs.linkSync(pdf, alias);
  assert.throws(() => prepareSite(root, env), /regular file/);
});

test('a malformed bundle cannot create files outside the declared site', t => {
  const root = fixture(t);
  const bundle = prepareSite(root, env);
  const files = unpackSite(bundle, filename);
  assert.deepEqual([...files.keys()], siteFiles(filename));
  const data = value => Buffer.from(value).toString('base64');
  for (const [name, replacement, error] of [
    ['site.webmanifest', ['site.webmanifest', data('{}')], /Invalid web manifest/],
    ['site.css', ['../outside', data('data')], /Unexpected site file/],
    ['site.css', ['_redirects', data('data')], /Unexpected site file/],
    ['site.css', ['site.css', 'AAAA?'], /Noncanonical/],
    ['site.css', ['site.css', ''], /oversized/],
    ['index.html', ['index.html', data('__SITE_ORIGIN__')], /Unrendered/],
    ['_headers', ['_headers', data('/*\\n  Set-Cookie: bad')], /header policy/],
    [`resume/${filename}`, [`resume/${filename}`, data('not a PDF')], /Invalid resume/],
    [`resume/${filename}`, [`resume/${filename}`, data('%PDF-other')], /resume files differ/],
  ]) {
    const entries = JSON.parse(bundle);
    entries[entries.findIndex(([key]) => key === name)] = replacement;
    assert.throws(() => unpackSite(Buffer.from(JSON.stringify(entries)), filename), error);
  }
  const entries = JSON.parse(bundle);
  entries[0] = entries[1];
  assert.throws(() => unpackSite(Buffer.from(JSON.stringify(entries)), filename), /Unexpected/);
  assert.throws(() => unpackSite(Buffer.from('[]'), filename), /file count/);
  assert.throws(() => unpackSite(Buffer.alloc(18 * 1024 ** 2), filename), /Oversized/);
});

test('verify the expected hash before writing any output', t => {
  const root = fixture(t);
  const bundle = prepareSite(root, env);
  const dir = path.join(root, 'site-artifact');
  const output = path.join(root, 'unpacked');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'static-site.json'), bundle);
  assert.throws(() => unpackArtifact(root, output, filename, '0'.repeat(64)), /digest mismatch/);
  assert.equal(fs.existsSync(output), false);
  assert.equal(unpackArtifact(root, output, filename, digest(bundle)), digest(bundle));
  for (const file of siteFiles(filename)) {
    assert.deepEqual(fs.readFileSync(path.join(output, file)), fs.readFileSync(path.join(root, 'public', file)));
  }
});
