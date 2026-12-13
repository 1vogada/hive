#!/usr/bin/env node
// Push main and follow the GitHub Pages deploy (the "Deploy Hive" workflow, .github/workflows/pages.yml) until
// the new code is really live.
//
//   node tools/deploy.mjs             push main, then wait for the Pages build and the CDN
//   node tools/deploy.mjs --no-push   skip the push; track the build for the current HEAD
//   node tools/deploy.mjs --help
//
// Needs git and an authenticated gh CLI. No npm dependencies. It never commits anything:
// with uncommitted or untracked files it refuses to push and lists them.
// Exit code 0 only when the site serves the pushed app.js (which the workflow builds from src/, see tools/build.mjs).

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './build.mjs';
import { stripJs } from './strip.mjs';

const REPO = '1vogada/hive';
const BRANCH = 'main';
const SITE = 'https://hive.kiripad.dev/';
const WORKFLOW = 'pages.yml';
const CHECK_FILE = 'app.js';
const TIMEOUT_MS = 5 * 60 * 1000;     // build + going live, counted from the end of the push
const POLL_MS = 4000;
const PUSH_RETRY_PAUSE_MS = 5000;
const FALLBACK_BUILD_MS = 60000;
const EXTRA_MS = 15000;               // push + queue + CDN on top of the build duration
const QUIET_LOG_MS = 10000;           // non-TTY: at most one line per this interval
const BAR_WIDTH = 28;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TTY = Boolean(process.stdout.isTTY);

const HELP = `Usage: node tools/deploy.mjs [--no-push] [--help]

Pushes ${BRANCH} to origin (one retry on failure), waits for the Pages workflow run of
exactly that commit, then polls ${SITE}${CHECK_FILE} until it matches ${CHECK_FILE} as built
from the committed src/. Shows a progress bar the whole time.

  --no-push   do not push; track the build for the current HEAD (already pushed)
  --help      show this help

Refuses to push when there are uncommitted or untracked files. Never commits.
Times out ${TIMEOUT_MS / 60000} minutes after the push. Exit code 0 only on success.`;

// ---------- helpers ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// gh is not always on PATH (e.g. installed in ~/bin but only added to Git Bash's PATH).
// Use GH_PATH if set, else gh from PATH, else ~/bin/gh(.exe) when it exists.
function ghPath() {
  if (process.env.GH_PATH) return process.env.GH_PATH;
  const local = path.join(os.homedir(), 'bin', process.platform === 'win32' ? 'gh.exe' : 'gh');
  const onPath = (process.env.PATH || '').split(path.delimiter).some((d) =>
    d && (existsSync(path.join(d, 'gh.exe')) || existsSync(path.join(d, 'gh'))));
  return !onPath && existsSync(local) ? local : 'gh';
}
const GH = ghPath();

function run(cmd, args) {
  if (cmd === 'gh') cmd = GH;
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd: ROOT, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          err.stdout = stdout;
          err.stderr = stderr;
          reject(err);
        } else resolve({ stdout, stderr });
      });
  });
}

const git = async (...args) => (await run('git', args)).stdout;
const ghApi = async (endpoint) => JSON.parse((await run('gh', ['api', endpoint])).stdout);
const normalize = (s) => s.replace(/\r\n/g, '\n');

// app.js as the workflow builds and serves it: tools/build.mjs on HEAD's src/ (read with git, 16 files at a time),
// then tools/strip.mjs
async function builtAtHead() {
  const names = (await git('ls-tree', '-r', '--name-only', 'HEAD', '--', 'src')).split('\n').filter(Boolean);
  const files = new Map();
  for (let i = 0; i < names.length; i += 16) {
    await Promise.all(names.slice(i, i + 16).map(async (f) => files.set(f, await git('show', `HEAD:${f}`))));
  }
  return stripJs(buildApp(ROOT, (f) => {
    if (!files.has(f)) throw new Error(`${f} is not in HEAD`);
    return files.get(f);
  }));
}
const firstLine = (s) => String(s || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';
const errText = (e) => firstLine(e?.stderr) || e?.message || String(e);

// ---------- progress display ----------


class Progress {
  constructor(estimateMs) {
    this.start = Date.now();
    this.estimateMs = estimateMs;
    this.stage = '';
    this.detail = '';
    this.lastLog = 0;
    this.timer = null;
    this.lineOpen = false;
  }

  setEstimate(ms) { this.estimateMs = ms; }

  set(stage, detail = '') {
    const changed = stage !== this.stage;
    this.stage = stage;
    this.detail = detail;
    if (TTY) this.draw();
    else if (changed) this.log();
  }

  line(done = false) {
    const elapsed = Date.now() - this.start;
    const frac = done ? 1 : Math.min(0.95, elapsed / this.estimateMs);
    const filled = Math.round(frac * BAR_WIDTH);
    const bar = '#'.repeat(filled) + '-'.repeat(BAR_WIDTH - filled);
    const pct = String(Math.round(frac * 100)).padStart(3);
    const secs = `${Math.round(elapsed / 1000)}s`;
    const est = done ? '' : ` / ~${Math.round(this.estimateMs / 1000)}s`;
    const detail = this.detail ? `  ${this.detail}` : '';
    return `[${bar}] ${pct}%  ${this.stage.padEnd(17)} ${secs}${est}${detail}`;
  }

  draw(done = false) {
    let text = this.line(done);
    const cols = process.stdout.columns || 100;
    if (text.length > cols - 1) text = text.slice(0, cols - 1);
    process.stdout.write('\r' + text + '\x1b[K');
    this.lineOpen = true;
  }

  log() {
    this.lastLog = Date.now();
    process.stdout.write(this.line() + '\n');
  }

  startTicker() {
    this.timer = setInterval(() => {
      if (TTY) this.draw();
      else if (Date.now() - this.lastLog >= QUIET_LOG_MS) this.log();
    }, TTY ? 250 : 1000);
  }

  // Leave the progress line behind and print the final message.
  finish(message, ok) {
    clearInterval(this.timer);
    if (TTY) {
      if (ok) { this.draw(true); process.stdout.write('\n'); }
      else if (this.lineOpen) process.stdout.write('\n');
    } else if (ok) {
      process.stdout.write(this.line(true) + '\n');
    }
    (ok ? process.stdout : process.stderr).write(message + '\n');
  }
}

// ---------- steps ----------

async function estimateMs() {
  try {
    const { workflow_runs: runs } = await ghApi(`repos/${REPO}/actions/workflows/${WORKFLOW}/runs?status=success&per_page=5`);
    const d = runs.map((r) => Date.parse(r.updated_at) - Date.parse(r.run_started_at)).filter((ms) => ms > 0);
    if (d.length) return Math.round(d.reduce((a, b) => a + b, 0) / d.length) + EXTRA_MS;
  } catch { /* fall back */ }
  return FALLBACK_BUILD_MS + EXTRA_MS;
}

async function push(progress) {
  progress.set('pushing');
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await run('git', ['push', 'origin', BRANCH]);
      return null;
    } catch (e) {
      if (attempt === 2) return errText(e);
      progress.set('pushing', `push failed (${errText(e)}), retrying...`);
      if (!TTY) progress.log();
      await sleep(PUSH_RETRY_PAUSE_MS);
      progress.set('pushing', 'retry');
    }
  }
}

// Returns the deploy of `sha` as {status: queued|building|built|errored, error}, or null if GitHub has not
// started it yet. (Pages is built by a workflow now, so this reads the workflow run, not the old Pages builds.)
async function findBuild(sha) {
  const { workflow_runs: runs } = await ghApi(`repos/${REPO}/actions/workflows/${WORKFLOW}/runs?head_sha=${sha}&per_page=5`);
  const run = runs && runs[0];
  if (!run) return null;
  if (run.status !== 'completed') return { status: run.status === 'in_progress' ? 'building' : 'queued' };
  if (run.conclusion === 'success') return { status: 'built' };
  return { status: 'errored', error: { message: `workflow run ${run.conclusion}: ${run.html_url}` } };
}

async function fetchLive() {
  const url = `${SITE}${CHECK_FILE}?deploycheck=${Date.now()}`;
  const res = await fetch(url, {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) { console.log(HELP); return 0; }
  const unknown = args.filter((a) => a !== '--no-push');
  if (unknown.length) { console.error(`Unknown option: ${unknown.join(' ')}\n\n${HELP}`); return 2; }
  const noPush = args.includes('--no-push');

  // Preconditions
  let branch, sha, expected;
  try {
    branch = (await git('rev-parse', '--abbrev-ref', 'HEAD')).trim();
    sha = (await git('rev-parse', 'HEAD')).trim();
  } catch (e) {
    console.error(`FAILED: not a git checkout (${errText(e)})`);
    return 1;
  }
  if (branch !== BRANCH) {
    console.error(`FAILED: current branch is "${branch}", expected "${BRANCH}". Nothing pushed.`);
    return 1;
  }
  if (!noPush) {
    const dirty = (await git('status', '--porcelain', '--untracked-files=all'))
      .split('\n').filter((l) => l.trim());
    if (dirty.length) {
      console.error('Refusing to deploy: there are uncommitted changes. Commit or stash them first.');
      for (const l of dirty) console.error('  ' + l);
      console.error('Nothing was pushed.');
      return 1;
    }
  }
  try {
    // The workflow builds app.js from the committed src/, so build it from HEAD too, not from the working copy.
    expected = normalize(await builtAtHead());
  } catch (e) {
    console.error(`FAILED: could not build ${CHECK_FILE} from HEAD's src/ (${errText(e)})`);
    return 1;
  }

  const short = sha.slice(0, 7);
  const progress = new Progress(FALLBACK_BUILD_MS + EXTRA_MS);
  if (!TTY) console.log(`deploy ${short} -> ${SITE}${noPush ? ' (no push)' : ''}`);
  progress.startTicker();
  estimateMs().then((ms) => progress.setEstimate(ms));

  const fail = (msg) => { progress.finish(`FAILED: ${msg}`, false); return 1; };

  process.on('SIGINT', () => { process.exitCode = fail('interrupted'); process.exit(); });

  if (!noPush) {
    const err = await push(progress);
    if (err) return fail(`push failed twice: ${err}`);
  }

  const deadline = Date.now() + TIMEOUT_MS;
  let lastError = '';

  // Wait for the Pages build of exactly this commit.
  progress.set('waiting for build');
  for (;;) {
    if (Date.now() > deadline) {
      return fail(`timeout after ${TIMEOUT_MS / 60000} min waiting for the Pages build of ${short}`
        + (lastError ? ` (last error: ${lastError})` : ''));
    }
    let build = null;
    try { build = await findBuild(sha); lastError = ''; } catch (e) {
      if (e && e.code === 'ENOENT') return fail('the gh CLI was not found. Put it on PATH or set GH_PATH to gh.exe');
      lastError = errText(e);
    }
    if (build) {
      if (build.status === 'built') break;
      if (build.status === 'errored') {
        return fail(`Pages build for ${short} errored: ${build.error?.message || 'no message'}`);
      }
      progress.set(build.status === 'building' ? 'building' : 'waiting for build',
        build.status === 'queued' ? 'queued' : '');
    } else {
      progress.set('waiting for build', lastError ? `gh: ${lastError}` : '');
    }
    await sleep(POLL_MS);
  }

  // Build done; wait until the CDN serves the new app.js.
  progress.set('going live');
  for (;;) {
    try {
      if (normalize(await fetchLive()) === expected) break;
      lastError = `${CHECK_FILE} still old`;
      progress.set('going live', 'CDN still serving the old file');
    } catch (e) {
      lastError = e.message;
      progress.set('going live', `fetch: ${e.message}`);
    }
    if (Date.now() > deadline) {
      return fail(`timeout after ${TIMEOUT_MS / 60000} min: build ok but ${SITE}${CHECK_FILE}`
        + ` does not match ${short} yet (${lastError})`);
    }
    await sleep(POLL_MS);
  }

  progress.stage = 'live';
  progress.detail = '';
  const total = Math.round((Date.now() - progress.start) / 1000);
  progress.finish(`LIVE: ${SITE}  commit ${short}  in ${total}s`, true);
  return 0;
}

main().then((code) => { process.exitCode = code; }, (e) => {
  console.error(`FAILED: ${e?.stack || e}`);
  process.exitCode = 1;
});
