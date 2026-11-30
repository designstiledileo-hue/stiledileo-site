'use strict';

const fs = require('node:fs');
const path = require('node:path');

const manifestName = 'public-site-files.txt';
const outputName = '_site';
const assetDirectories = ['admin', 'images', 'styles', 'uploads', 'videos'];
const publicMetadata = new Set([
  'robots.txt', 'sitemap.xml', '_headers', '_redirects', 'favicon.ico',
  'admin/index.html', 'admin/config.yml',
  'images/leo-advisor/asset-manifest.json',
  'images/leo-advisor/motion/apple-manifest.json',
  'images/leo-advisor/motion/manifest.json',
]);
const requiredFiles = ['index.html', 'robots.txt', 'sitemap.xml', 'scripts/analytics.js', 'scripts/home-estimate.js'];
const textExtensions = new Set(['.css', '.html', '.js', '.json', '.svg', '.txt', '.xml', '.yml']);
const media = /\.(?:avif|gif|heic|heif|ico|jpeg|jpg|mov|mp4|png|svg|webm|webp)$/i;
const privateName = /(?:^|\/)(?:\.env(?:$|\.)[^/]*|(?:[^/]+\.)?(?:credentials|secrets?)(?:\.[^/]+)?|id_(?:rsa|ed25519))(?:$|\/)|\.(?:bak|backup|csv|db|dump|key|p12|pem|psql|sql|sqlite3?|tsv|xls[xm]?|zip)(?:$|\.)/i;
const privateContent = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:npg_[\w-]{12,}|gh[pousr]_[a-z0-9]{30,}|github_pat_[\w-]{30,}|sk-(?:proj-)?[\w-]{24,}|AKIA[A-Z0-9]{16})\b/i,
  /\bpostgres(?:ql)?:\/\/[^:/\s]+:[^/@\s]+@/i,
  /^\s*-- PostgreSQL database dump\b/,
];
const privateColumns = new Set([
  'lead_id', 'prospect_id', 'customer_id', 'customer_name', 'client_id', 'client_name', 'contact_name',
  'quote_amount', 'quoted_value', 'won_value', 'won_project_value', 'invoice_number', 'invoice_amount',
  'bank_account', 'payment_amount', 'gross_profit', 'net_profit', 'qualification_reason', 'lost_reason',
]);

function isSafePublicPath(file) {
  const parts = file.split('/');
  if (privateName.test(file) || parts.some((part) => !part || part.startsWith('.') || !/^[\w .-]+$/.test(part))) {
    return false;
  }
  if (publicMetadata.has(file)) return true;
  if (parts.length === 1) return /\.html$/.test(file);
  if (parts[0] === 'images' || parts[0] === 'videos' || parts[0] === 'uploads') return media.test(file);
  if (parts[0] === 'styles') return parts.length === 2 && /\.css$/.test(file);
  return /^scripts\/(?!test-|qa-)[a-z][a-z0-9-]*\.js$/.test(file);
}

function readManifest(root) {
  const files = fs.readFileSync(path.join(root, manifestName), 'utf8').split(/\r?\n/)
    .map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  const unique = new Set(files);
  if (unique.size !== files.length || !requiredFiles.every((file) => unique.has(file))) {
    throw new Error('The public file list is incomplete or contains duplicates.');
  }
  if (!files.every(isSafePublicPath)) throw new Error('The public file list contains a prohibited path.');
  return unique;
}

function walk(root, validateFile, prefix = '') {
  for (const entry of fs.readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    const file = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(root, validateFile, file);
    else if (entry.isFile()) validateFile(file);
    else throw new Error('A public asset directory contains a link or unsupported file type.');
  }
}

function checkSources(root, manifest) {
  const assertListed = (file) => {
    if (!manifest.has(file)) throw new Error('An unreviewed file is present in the public source paths.');
  };
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (privateName.test(entry.name)) throw new Error('A prohibited file is present at the site root.');
    if (entry.name.endsWith('.html') || publicMetadata.has(entry.name)) assertListed(entry.name);
  }
  for (const directory of assetDirectories) {
    const stat = fs.lstatSync(path.join(root, directory), { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isDirectory()) throw new Error('A public source directory is not a regular directory.');
    walk(root, (file) => {
      if (path.posix.basename(file) !== '.DS_Store') assertListed(file);
    }, directory);
  }
}

function checkContent(file, filepath) {
  const descriptor = fs.openSync(filepath, 'r');
  try {
    const header = Buffer.alloc(16);
    fs.readSync(descriptor, header, 0, header.length, 0);
    if (header.toString('ascii').startsWith('SQLite format 3\0') || header.toString('ascii').startsWith('PGDMP')
        || (header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04)) {
      throw new Error('A public asset contains a database or archive signature.');
    }
  } finally {
    fs.closeSync(descriptor);
  }
  if (textExtensions.has(path.extname(file)) || file === '_headers' || file === '_redirects') {
    const contents = fs.readFileSync(filepath, 'utf8');
    const headerLines = contents.replace(/^\uFEFF/, '').split(/\r?\n/, 3);
    const privateTable = headerLines.some((line) => line.split(/[,;\t]/)
      .filter((column) => privateColumns.has(column.trim().replace(/^"|"$/g, '').toLowerCase())).length >= 2);
    if (privateTable || privateContent.some((pattern) => pattern.test(contents))) {
      throw new Error('A public asset contains a credential or private export signature.');
    }
  }
}

function verifyPublicOutput(output, manifest) {
  const seen = new Set();
  walk(output, (file) => {
    if (!manifest.has(file)) throw new Error('The publish directory contains an unexpected file.');
    seen.add(file);
  });
  if (seen.size !== manifest.size) throw new Error('The publish directory is missing an approved file.');
}

function buildPublicSite(root) {
  root = fs.realpathSync(root);
  const manifest = readManifest(root);
  checkSources(root, manifest);
  const output = path.join(root, outputName);
  const previous = fs.lstatSync(output, { throwIfNoEntry: false });
  if (previous) {
    if (!previous.isDirectory()) throw new Error('The generated publish path is not a regular directory.');
    walk(output, (file) => {
      if (!isSafePublicPath(file)) throw new Error('The existing publish directory contains a prohibited file.');
    });
  }
  const temporary = fs.mkdtempSync(path.join(root, '.public-build-'));
  try {
    for (const file of manifest) {
      const source = path.join(root, file);
      const parent = path.dirname(source);
      if (fs.realpathSync(parent) !== parent || !fs.lstatSync(source).isFile()) {
        throw new Error('An approved public asset is a link or unsupported file type.');
      }
      checkContent(file, source);
      const target = path.join(temporary, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    }
    verifyPublicOutput(temporary, manifest);
    if (previous) fs.rmSync(output, { recursive: true });
    fs.renameSync(temporary, output);
    return manifest.size;
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    const count = buildPublicSite(fs.realpathSync(path.resolve(__dirname, '..')));
    console.log(`Verified ${count} approved public files.`);
  } catch (error) {
    console.error(error.code ? 'Public site packaging failed to read or write an approved path.' : error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildPublicSite, readManifest, verifyPublicOutput };
