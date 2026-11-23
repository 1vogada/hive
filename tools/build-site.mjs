#!/usr/bin/env node
// Builds the site GitHub Pages serves when it deploys through Actions (.github/workflows/pages-build.yml):
// every tracked file as it is, except the scripts and the stylesheet the app loads, which are minified (with
// source maps next to them, so the browser's dev tools still show the real code).
//
//   node tools/build-site.mjs [out dir]     default: _site (a new or empty folder)
//
// Why: the browser downloads and parses app.js (1.6 MB, mostly comments and long names) on every cold start.
// Minified it is about 0.9 MB (320 KB gzipped instead of 515 KB) and a cold start on a slow CPU is about 15%
// faster (measured headless, 4x CPU slowdown, demo mode). Behaviour is the same: esbuild only removes comments
// and whitespace and shortens local names; no syntax is rewritten for older browsers (target esnext).
//
// Needs node and npm (npx fetches the pinned esbuild once). No repo dependencies are added. The source in the
// repo stays as it is: nothing here is committed, and a local server (tools/serve-dev.mjs) keeps serving the
// unminified files. Writes build.txt (the commit it was built from), which tools/deploy.mjs checks on the live site.
import { execFileSync } from 'node:child_process';
import { mkdirSync, copyFileSync, writeFileSync, readFileSync, statSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, process.argv[2] || '_site');
const ESBUILD = 'esbuild@0.24.0';
// what the app itself loads (index.html, the parts loader, the service worker); everything else is copied as is
const MINIFY_JS = (f) => /^(app|theme|qr|config|sw)\.js$/.test(f) || /^parts\/[\w-]+\.js$/.test(f);
const MINIFY_CSS = (f) => f === 'style.css';

// a new, empty folder only: nothing is ever deleted or overwritten here
if (OUT === ROOT || existsSync(OUT) && readdirSync(OUT).length) { console.error(`refusing to build into ${OUT}: pick a new or empty folder`); process.exit(2); }
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' });
const files = git('ls-files', '-z').split('\0').filter(Boolean)
  .filter((f) => !f.startsWith('.') && !f.split('/').some((p) => p.startsWith('.') || p.startsWith('_')));
// (GitHub's branch deploy runs Jekyll, which never served dot or underscore paths; neither does this)

const min = [];
for (const f of files) {
  let st;
  try { st = statSync(join(ROOT, f)); } catch { continue; } // deleted in the working copy
  if (!st.isFile()) continue;
  mkdirSync(dirname(join(OUT, f)), { recursive: true });
  if (MINIFY_JS(f) || MINIFY_CSS(f)) min.push(f);
  else copyFileSync(join(ROOT, f), join(OUT, f));
}

let before = 0, after = 0;
for (const f of min) {
  const args = [join(ROOT, f), `--outfile=${join(OUT, f)}`, '--minify', '--charset=utf8', '--sourcemap=linked', '--log-level=warning'];
  if (f.endsWith('.js')) args.push('--target=esnext'); // (no --format: each file keeps its own shape, no bundling)
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', ESBUILD, ...args], { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] });
  before += statSync(join(ROOT, f)).size;
  after += statSync(join(OUT, f)).size;
}

// the parts loader checks each part's id against app.js (see "lazy parts" in app.js): minifying keeps both strings,
// but make sure, since a mismatch would make every part refuse to load
const appMin = readFileSync(join(OUT, 'app.js'), 'utf8');
for (const f of min.filter((x) => x.startsWith('parts/'))) {
  const m = /hivePart\("([\w-]+)",\s*"([0-9a-f]{10})"/.exec(readFileSync(join(OUT, f), 'utf8'));
  if (!m || !appMin.includes(m[2])) { console.error(`${f}: its id is not in the minified app.js`); process.exit(1); }
}

let sha = process.env.GITHUB_SHA || '';
try { sha ||= git('rev-parse', 'HEAD').trim(); } catch {}
writeFileSync(join(OUT, 'build.txt'), sha + '\n');
console.log(`built ${OUT}: ${files.length} files, ${min.length} minified (${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB), commit ${sha.slice(0, 7) || '?'}`);
