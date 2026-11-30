'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { buildPublicSite, readManifest, verifyPublicOutput } = require('./build-public-site.cjs');

const sampleFiles = {
  'index.html': '<!doctype html><form name="estimate" method="POST" data-netlify="true"></form>\n',
  'robots.txt': 'User-agent: *\n',
  'sitemap.xml': '<urlset></urlset>\n',
  'scripts/analytics.js': 'window.analyticsAvailable = true;\n',
  'scripts/home-estimate.js': 'window.estimateAvailable = true;\n',
  'styles/site.css': 'body { color: black; }\n',
};

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stile-public-build-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(file, contents) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  const manifest = Object.keys(sampleFiles).join('\n') + '\n';
  for (const [file, contents] of Object.entries(sampleFiles)) write(file, contents);
  write('public-site-files.txt', manifest);
  return { root, write, manifest, output: path.join(root, '_site') };
}

test('copies only the reviewed public files, byte for byte, including the Netlify form definition', (t) => {
  const { root, write, output } = fixture(t);
  write('SEO/internal-review.md', '# Internal review\n');
  write('SEO/leads.csv', 'lead_id,quote_amount\nsynthetic,99\n');
  write('marketing/internal-project-plan.md', '# Private notes\n');
  write('config/reputation.json', '{}');
  write('netlify/functions/example.mts', 'export default async () => new Response();');
  write('scripts/test-private-fixture.cjs', 'private fixture');
  assert.equal(buildPublicSite(root), Object.keys(sampleFiles).length);
  assert.equal(buildPublicSite(root), Object.keys(sampleFiles).length);
  assert.deepEqual(fs.readdirSync(output).sort(), ['index.html', 'robots.txt', 'scripts', 'sitemap.xml', 'styles']);
  for (const [file, contents] of Object.entries(sampleFiles)) {
    assert.equal(fs.readFileSync(path.join(output, file), 'utf8'), contents);
  }
});

for (const prohibited of [
  'images/lead-register.csv', 'styles/revenue.tsv', 'uploads/backup.sqlite3', 'videos/.env.production',
  'images/id_ed25519', 'admin/prospect-notes.md', 'SEO/private-report.html', '../credentials.txt',
]) {
  test(`rejects a prohibited entry in the public file list (${prohibited})`, (t) => {
    const { root, write, manifest } = fixture(t);
    write('public-site-files.txt', manifest + prohibited + '\n');
    assert.throws(() => buildPublicSite(root), /prohibited path/);
  });
}

test('fails for an environment file and an unexpected artifact in a public source directory', (t) => {
  const { root, write } = fixture(t);
  write('.env.production', 'FIXTURE=synthetic');
  assert.throws(() => buildPublicSite(root), /site root/);
  fs.unlinkSync(path.join(root, '.env.production'));
  write('images/unreviewed.png', 'synthetic fixture');
  assert.throws(() => buildPublicSite(root), /unreviewed file/);
});

test('blocks renamed operational exports and credential signatures without logging values', (t) => {
  const { root, write } = fixture(t);
  write('robots.txt', 'week,new_inquiries,quoted_value,won_value\nsynthetic,1,2,3\n');
  assert.throws(() => buildPublicSite(root), /private export signature/);
  write('robots.txt', '-----BEGIN ' + 'PRIVATE KEY-----\nsynthetic fixture');
  assert.throws(() => buildPublicSite(root), /credential or private export signature/);
});

test('blocks a database disguised as a reviewed image', (t) => {
  const { root, write, manifest } = fixture(t);
  write('public-site-files.txt', manifest + 'images/reviewed.png\n');
  write('images/reviewed.png', 'SQLite format 3\0synthetic');
  assert.throws(() => buildPublicSite(root), /database or archive signature/);
});

test('rejects symlinks in the source and unexpected files in the generated result', (t) => {
  const { root, write, output } = fixture(t);
  buildPublicSite(root);
  write('_site/revenue.csv', 'synthetic private artifact');
  assert.throws(() => verifyPublicOutput(output, readManifest(root)), /unexpected file/);
  assert.throws(() => buildPublicSite(root), /existing publish directory/);
  fs.unlinkSync(path.join(output, 'revenue.csv'));
  fs.unlinkSync(path.join(root, 'index.html'));
  fs.symlinkSync('robots.txt', path.join(root, 'index.html'));
  assert.throws(() => buildPublicSite(root), /link or unsupported/);
});
