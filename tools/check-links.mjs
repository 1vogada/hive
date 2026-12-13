#!/usr/bin/env node
// Every relative link in the repo's Markdown files ([text](docs/bots.md#bots-online-when-a-bot-shows-as-available)):
// does the file exist, and, for a .md file, the heading its #anchor names? Anchors are made the way GitHub makes them.
// Links to the web, and links inside code, are not checked.
//   node tools/check-links.mjs           all .md files of the repo (not node_modules or hidden folders)
//   node tools/check-links.mjs FILE...   only these
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function mdFiles(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "_site") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) mdFiles(p, out);
    else if (e.name.endsWith(".md")) out.push(p);
  }
  return out;
}

// the text outside fenced code blocks, line by line (a fenced line becomes empty, so line numbers stay)
function outsideCode(text) {
  let fence = null;
  return text.split("\n").map((l) => {
    const m = /^\s*(`{3,}|~{3,})/.exec(l);
    if (m && (!fence || m[1][0] === fence[0] && m[1].length >= fence.length)) { fence = fence ? null : m[1]; return ""; }
    return fence ? "" : l;
  });
}

// a heading's anchor, like GitHub: lower case, punctuation and symbols dropped, each space a hyphen
export function slugOf(heading) {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // a link: its text
    .replace(/<[^>]*>/g, "")
    .replace(/`/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

const anchorCache = new Map();
export function anchorsOf(file) {
  if (!anchorCache.has(file)) {
    const seen = new Map(), set = new Set();
    for (const l of outsideCode(readFileSync(file, "utf8"))) {
      const m = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(l);
      if (!m) continue;
      const base = slugOf(m[1]), n = seen.get(base) || 0;
      seen.set(base, n + 1);
      set.add(n ? `${base}-${n}` : base);
    }
    anchorCache.set(file, set);
  }
  return anchorCache.get(file);
}

// [{line, target, why}] for every link of this file that leads nowhere
export function brokenLinks(file, counter = { links: 0 }) {
  const bad = [];
  outsideCode(readFileSync(file, "utf8")).forEach((raw, i) => {
    const l = raw.replace(/(`+)[^`]*?\1/g, ""); // inline code
    for (const m of l.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
      const target = m[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) continue;
      counter.links++;
      const at = target.indexOf("#");
      const path = at < 0 ? target : target.slice(0, at), hash = at < 0 ? "" : target.slice(at + 1);
      let to;
      try { to = !path ? file : path.startsWith("/") ? join(ROOT, decodeURIComponent(path)) : resolve(dirname(file), decodeURIComponent(path)); }
      catch { bad.push({ line: i + 1, target, why: "not a valid path" }); continue; }
      if (!existsSync(to)) bad.push({ line: i + 1, target, why: "no such file" });
      else if (hash && to.endsWith(".md") && !anchorsOf(to).has(decodeURIComponent(hash).toLowerCase())) bad.push({ line: i + 1, target, why: "no such heading" });
    }
  });
  return bad;
}

function main(argv) {
  const files = argv.length ? argv.map((f) => resolve(f)) : mdFiles(ROOT);
  const counter = { links: 0 };
  let n = 0;
  for (const f of files) {
    for (const b of brokenLinks(f, counter)) {
      n++;
      console.log(`${relative(ROOT, f)}:${b.line}: (${b.target}) ${b.why}`);
    }
  }
  console.log(n ? `${n} broken of ${counter.links} links in ${files.length} Markdown files`
    : `${files.length} Markdown files, ${counter.links} relative links and anchors: all lead somewhere`);
  return n ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
