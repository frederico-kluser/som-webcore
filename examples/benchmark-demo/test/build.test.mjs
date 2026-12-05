// The built benchmark site is complete as a plain static site: build.mjs is run into a temporary
// folder and every file the page asks for — its stylesheets and modules, the shared sheet one folder
// up, the import map's targets, every relative import of every module, the runtime catalog and the
// Laya block manifest, and the corpus the page falls back to without the website's /api — has to be
// there. The only links left unresolved are the website's own pages, listed here on purpose.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Links of the deployed page that only frederico-kluser.com serves: the model playground next to the
// page and the website's API (the page falls back to ./corpus.json and turns submission off).
const WEBSITE_ONLY = ['../som-webcore-playground/', '/api/benchmark/corpus', '/api/benchmark/health'];

let out = '';
let page = '';
before(() => {
  out = mkdtempSync(join(tmpdir(), 'som-benchmark-site-'));
  execFileSync(process.execPath, [join(HERE, 'build.mjs'), '--out', out], { stdio: 'pipe' });
  page = join(out, 'som-webcore-benchmark');
});
after(() => { if (out) rmSync(out, { recursive: true, force: true }); });

/** Exists with this exact name (Windows and macOS file systems ignore case; the CI's Linux does not). */
function existsExactly(path) {
  if (!existsSync(path)) return false;
  return readdirSync(dirname(path)).includes(basename(path));
}
const inside = (path) => !relative(out, path).startsWith('..') && !relative(out, path).startsWith(sep);
// JSDoc type imports (`@import … from '../types/config.js'`) live in comments and never load.
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[\s;{}(),])\/\/.*$/gm, '$1');
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath ?? entry.path, entry.name));

test('the site mirrors the website folders: the page and the shared sheet next to it', () => {
  assert.ok(existsSync(join(out, '.nojekyll')), 'GitHub Pages must serve the files as they are');
  for (const name of ['index.html', 'benchmark.js', 'run-flow.js', 'telemetry.js', 'monitor.js', 'tutorial.js', 'model-cache.js', 'style.css', 'corpus.json']) {
    assert.ok(existsExactly(join(page, name)), `${name} must be in som-webcore-benchmark/`);
    assert.deepEqual(readFileSync(join(page, name)), readFileSync(join(HERE, name)), `${name} must be copied as it is`);
  }
  assert.deepEqual(
    readFileSync(join(out, 'som-webcore-shared', 'apple.css')),
    readFileSync(join(HERE, 'som-webcore-shared', 'apple.css')),
    'the shared sheet must sit in som-webcore-shared/, where ../som-webcore-shared/apple.css resolves',
  );
  for (const name of ['LICENSE', 'NOTICE', 'vendor/tokenizers/LICENSE', 'vendor/engine/LICENSE-MIT-johnhenry']) {
    assert.ok(existsSync(join(page, name)), `${name} must travel with the code it covers`);
  }
});

test('every local link and script of the page resolves inside the site', () => {
  const html = readFileSync(join(page, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((match) => match[1]);
  const local = refs.filter((ref) => !/^(?:#|https?:|data:|mailto:)/.test(ref));
  const websiteOnly = [...new Set(local.filter((ref) => WEBSITE_ONLY.includes(ref)))].sort();
  assert.deepEqual(websiteOnly, [...WEBSITE_ONLY].sort(), 'the website-only links changed: update WEBSITE_ONLY and the README');
  for (const ref of local.filter((candidate) => !WEBSITE_ONLY.includes(candidate))) {
    const target = resolve(page, ref.split(/[?#]/)[0]);
    assert.ok(inside(target), `${ref} leaves the site`);
    assert.ok(existsExactly(target), `${ref} (index.html) does not exist in the built site`);
  }
  assert.ok(local.includes('../som-webcore-shared/apple.css'), 'the page links the shared sheet');
  assert.ok(local.includes('./style.css') && local.includes('./benchmark.js'));
});

test('the import map and every module import resolve, so nothing waits on a bundler', () => {
  const html = readFileSync(join(page, 'index.html'), 'utf8');
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  assert.deepEqual(Object.keys(map).sort(), ['@huggingface/tokenizers', '@som-web/core', '@som-web/engine']);
  for (const [name, target] of Object.entries(map)) assert.ok(existsExactly(resolve(page, target)), `${name} → ${target} is missing`);

  const modules = files(page).filter((path) => /\.m?js$/.test(path));
  assert.ok(modules.length > 20, 'the library, the engine and the tokenizer are vendored');
  const relativeImport = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|new URL\(\s*)(['"])(\.\.?\/[^'"]+)\1/g;
  const bareImport = /(?:^|[;\s])(?:import|export)\s[^'"]*?\bfrom\s*(['"])([^.'"/][^'"]*)\1|\bimport\s*\(\s*(['"])([^.'"/][^'"]*)\3\s*\)/gm;
  let checked = 0;
  for (const path of modules) {
    if (path.endsWith('.min.mjs')) continue; // the tokenizer bundle has no imports of its own
    const code = stripComments(readFileSync(path, 'utf8'));
    for (const match of code.matchAll(relativeImport)) {
      const target = resolve(dirname(path), match[2]);
      assert.ok(inside(target), `${relative(out, path)} imports ${match[2]} outside the site`);
      assert.ok(existsExactly(target), `${relative(out, path)} imports ${match[2]}, which is not in the built site`);
      checked += 1;
    }
    for (const match of code.matchAll(bareImport)) {
      const name = match[2] ?? match[4];
      if (name.includes('${')) continue;
      assert.ok(name in map, `${relative(out, path)} imports ${name}, which the import map does not name`);
    }
  }
  assert.ok(checked > 50, `only ${checked} relative imports were checked`);
});

test('the catalog serves only the multilingual Laya, with its block manifest checked', () => {
  const catalog = JSON.parse(readFileSync(join(page, 'models', 'catalog.json'), 'utf8'));
  assert.deepEqual(catalog.models.map((model) => model.id), ['laya-multilingual'], 'the benchmark compares one model: Google\'s Laya');
  const [laya] = catalog.models;
  const manifest = join(page, 'models', ...laya.files.weights.manifest.url.split('/'));
  assert.ok(inside(manifest) && existsSync(manifest), 'the block manifest is served by the site');
  assert.equal(createHash('sha256').update(readFileSync(manifest)).digest('hex'), laya.files.weights.manifest.sha256);
  for (const key of ['config', 'agentConfig', 'tokenizer', 'tokenizerConfig', 'weights']) {
    assert.match(laya.files[key].url, /^https:\/\/huggingface\.co\//, `${key} comes from its published source`);
  }
});

test('without the website API the page still has its corpus and answer key', () => {
  const corpus = JSON.parse(readFileSync(join(page, 'corpus.json'), 'utf8'));
  const items = corpus.items ?? corpus.questions ?? corpus;
  assert.ok(Array.isArray(items) && items.length > 0, 'corpus.json must list the questions');
  assert.ok(statSync(join(page, 'corpus.json')).size > 1000);
});
