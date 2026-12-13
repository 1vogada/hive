#!/usr/bin/env node
// Moves README.md's feature sections and HANDOFF.md into docs/, one page per feature (see ../2026-12-13-docs.md).
//   node docs/reports/2026-12-13-docs/move.mjs            write README.md, the pages in docs/ and rewrites.txt
//   node docs/reports/2026-12-13-docs/move.mjs --check    the same in memory: are the files on disk what it writes?
//   --from <commit>                                        read README.md and HANDOFF.md as they were there (BASE)
// It cuts both files into pieces at their "## " headings (a piece keeps its "### " sections) and puts each piece on
// its page with only these changes, every one listed in rewrites.txt:
//   - a page's first piece has its headings one level up: its "## " heading becomes the page's "# " title
//   - a link to a file of the repo points there from docs/ (`](mcp/README.md)` → `](../mcp/README.md)`)
//   - `See "Protected servers" below` and the like become links to that page; a few more rewrites are in FIXES
// Then it checks that every piece went to exactly one page, that each page holds its pieces as rewritten, and that a
// page holds nothing else apart from the text added here (ADDED: the README's Docs section, docs/README.md, a note
// on the old handoff). No dependencies.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join, dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const BASE = "2c0ab7a"; // main before the move
const args = process.argv.slice(2);
const from = args.includes("--from") ? args[args.indexOf("--from") + 1] : BASE;
const CHECK = args.includes("--check");
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 });
const FILES = new Set(git("ls-tree", "-r", "--name-only", from).split("\n").filter(Boolean));
const DIRS = new Set([...FILES].flatMap((f) => f.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))));

// ---------- where each piece goes ----------
// README.md's pieces by their "## " heading (null: the part before the first one); each line: heading, page.
const README_TO = [
  [null, "README.md"],
  ["How it works", "README.md"],
  ["Features", "README.md"],
  ["Plugins", "docs/plugins.md"],
  ["AI modes: who can read a channel", "docs/ai-modes.md"],
  ["Claude channels (not encrypted)", "docs/claude-channels.md"],
  ["Claude bot", "docs/claude-bot.md"],
  ["Jira and Confluence bot", "docs/jira-bot.md"],
  ["Demo people for a test server", "docs/demo-people.md"],
  ["Bots: what each bot may do, and its commands", "docs/bots.md"],
  ["Bot approvals: bots change the server only with a person's OK", "docs/bot-approvals.md"],
  ["Protected servers", "docs/protected-servers.md"],
  ["Disappearing messages", "docs/disappearing-messages.md"],
  ["Role picker (self-assignable roles)", "docs/role-picker.md"],
  ["Warnings (/warn, !warn)", "docs/warnings.md"],
  ["Nicknames", "docs/nicknames.md"],
  ["Notes to self (only you can read them)", "docs/notes-to-self.md"],
  ["Trusted accounts and Hive managers", "docs/trusted-accounts.md"],
  ["Send later (scheduled messages)", "docs/send-later.md"],
  ["View-once mode (disappear after seen)", "docs/view-once.md"],
  ["View-once attachments", "docs/view-once.md"],
  ["Where settings are", "docs/settings.md"],
  ["Chat box settings", "docs/chat-box-settings.md"],
  ["Grouped menus", "docs/menus.md"],
  ["Clearing a channel", "docs/clearing-a-channel.md"],
  ["Issue mode", "docs/issue-mode.md"],
  ["Friends and direct messages", "docs/friends-and-dms.md"],
  ["Security model", "docs/security-model.md"],
  ["Setup", "docs/setup.md"],
  ["Accounts: your identity, servers, favorites and settings on every device", "docs/accounts.md"],
  ["Reset: starting the whole Hive over", "docs/reset.md"],
  ["File previews", "docs/file-previews.md"],
  ["AI helper (a plugin, your own API key)", "docs/ai-helper.md"],
  ["Notifications", "docs/notifications.md"],
  ["Files", "README.md"],
];
// HANDOFF.md's: the living parts go to their pages, the rest stays together as the dated handoff it was
const SNAPSHOT = "docs/handoff-2026-11-20.md";
const HANDOFF_TO = [
  [null, SNAPSHOT],
  ["1. Where things are", SNAPSHOT],
  ["2. Database", "docs/setup.md"],
  ["3. What's in the app (changelog since 4 Nov)", SNAPSHOT],
  ["4. Branches", SNAPSHOT],
  ["5. Next / still open (in order)", SNAPSHOT],
  ["6. Security notes", "docs/security-model.md"],
  ["7. Things Ivo asked for that are easy to forget", "docs/ivo-asked.md"],
];
// a page's text in order: ["piece", source, heading] or ["added", key]
const ORDER = {
  "README.md": [["piece", "README", null], ["piece", "README", "How it works"], ["piece", "README", "Features"], ["added", "docs-section"], ["piece", "README", "Files"]],
  [SNAPSHOT]: [["piece", "HANDOFF", null], ["added", "snapshot-note"], ...["1. Where things are", "3. What's in the app (changelog since 4 Nov)", "4. Branches", "5. Next / still open (in order)"].map((h) => ["piece", "HANDOFF", h])],
  "docs/README.md": [["added", "index"]],
};

// a section's name as the old README referred to it (`See "Bots"`) → its page
const NAMES = {
  "Protected servers": "protected-servers.md", "Friends and direct messages": "friends-and-dms.md", "File previews": "file-previews.md",
  "AI helper": "ai-helper.md", "AI modes": "ai-modes.md", "Bots": "bots.md", "Bot approvals": "bot-approvals.md",
  "Disappearing messages": "disappearing-messages.md", "View-once mode": "view-once.md", "Chat box settings": "chat-box-settings.md",
  "Where settings are": "settings.md", "Role picker": "role-picker.md", "Clearing a channel": "clearing-a-channel.md",
  "Plugins": "plugins.md", "Reset": "reset.md", "Trusted accounts": "trusted-accounts.md", "Claude bot": "claude-bot.md",
  "Jira and Confluence bot": "jira-bot.md", "Demo people for a test server": "demo-people.md",
};
// the other rewrites, by source and heading: [what it was, what it is now]
const FIXES = {
  "README|Files": [["- `HANDOFF.md`: where development stands (for the next session)",
    "- `docs/`: one page per feature (index: [docs/README.md](docs/README.md)), the 20 Nov 2026 handoff and the reports of past work (`docs/reports/`)"]],
  "HANDOFF|2. Database": [["## 2. Database", "## Database: every setup file and its state"],
    ["What breaks without each one: README → Setup.", "What breaks without each one: [Setup](#setup) above."]],
  "HANDOFF|6. Security notes": [["## 6. Security notes", "## Security notes"],
    ['See README "Security model".', "See [Security model](#security-model) above."],
    ["- Open items: section 5, points 5 and 6.", "- Open items: [the 20 Nov handoff](handoff-2026-11-20.md), section 5, points 5 and 6."]],
  "HANDOFF|7. Things Ivo asked for that are easy to forget": [["# 7. Things Ivo asked for", "# Things Ivo asked for"]],
  // the section after AI modes was Claude channels: "below" and its subsection are now on another page
  "README|AI modes: who can read a channel": [
    ["can read and post (see below).", "can read and post (see [Claude channels](claude-channels.md))."],
    ['an existing one can be encrypted ("Encrypting an open channel").',
      "an existing one can be encrypted ([Encrypting an open channel](claude-channels.md#encrypting-an-open-channel))."]],
  "README|Security model": [['encrypt existing ones ("Encrypting an open channel").',
    "encrypt existing ones ([Encrypting an open channel](claude-channels.md#encrypting-an-open-channel))."]],
};

// ---------- the text added here ----------
const GROUPS = [
  ["Servers, channels and people", [
    ["protected-servers.md", "Protected servers", "a server key that changes when someone is kicked or banned, invites with limits, a database that refuses posts without the key"],
    ["friends-and-dms.md", "Friends and direct messages", "Home, friends, DMs and group DMs, blocking"],
    ["role-picker.md", "Role picker", "members give themselves roles"],
    ["nicknames.md", "Nicknames", "a name for one server, and who may set it"],
    ["warnings.md", "Warnings", "/warn, !warn and the warnings list"],
    ["trusted-accounts.md", "Trusted accounts and Hive managers", "lifting upload and notes limits for people you trust"],
    ["issue-mode.md", "Issue mode", "a channel that tracks its messages as issues"],
    ["clearing-a-channel.md", "Clearing a channel", "every message of a channel removed at once"],
  ]],
  ["Messages", [
    ["disappearing-messages.md", "Disappearing messages", "a channel timer, or one message at a time"],
    ["view-once.md", "View-once mode and attachments", "messages that go once everyone has seen them; pictures and files that open once"],
    ["send-later.md", "Send later", "scheduled messages"],
    ["file-previews.md", "File previews", "text, CSV, audio, video and PDF files shown under their message"],
    ["notes-to-self.md", "Notes to self", "a chat with yourself that only you can read"],
    ["notifications.md", "Notifications", "what the bell gives you, and its limits"],
  ]],
  ["AI and bots", [
    ["ai-modes.md", "AI modes", "who can read a channel: users only, AI and users, or open"],
    ["ai-helper.md", "AI helper", "the plugin that writes drafts and catch-ups with your own API key"],
    ["claude-bot.md", "Claude bot", "Claude answering in Hive: how to run it, what goes to Anthropic"],
    ["jira-bot.md", "Jira and Confluence bot", "Atlassian changes posted into channels"],
    ["bots.md", "Bots", "what each bot may do, its commands, when it shows online"],
    ["bot-approvals.md", "Bot approvals", "bots change a server only with a person's OK"],
    ["demo-people.md", "Demo people for a test server", "made-up colleagues for a test server"],
    ["claude-channels.md", "Claude channels", "the old unencrypted channels, and encrypting one"],
  ]],
  ["Plugins, settings and menus", [
    ["plugins.md", "Plugins", "finding and turning on plugins, their permissions, server plugins (the API: [PLUGINS.md](../PLUGINS.md))"],
    ["settings.md", "Where settings are", "the Settings groups and their pages"],
    ["chat-box-settings.md", "Chat box settings", "greentext, preview before sending and the other message box options"],
    ["menus.md", "Grouped menus", "long right-click menus folded into groups"],
  ]],
  ["Accounts, security and running a Hive", [
    ["accounts.md", "Accounts", "your identity, servers and settings on every device, and what the database can see"],
    ["security-model.md", "Security model", "what protects what, and the security notes"],
    ["setup.md", "Setup", "your own Hive: Supabase, the setup files in order, and the state of each"],
    ["reset.md", "Reset", "starting a whole Hive over"],
    ["ivo-asked.md", "Things Ivo asked for that are easy to forget", "how a feature is shipped and checked"],
  ]],
  ["History", [
    ["handoff-2026-11-20.md", "Handoff of 20 Nov 2026", "where things stood: machines, the build log from 4 to 20 Nov, branches, what was open"],
    ["reports/README.md", "Reports", "one per piece of work, newest first"],
    ["DOMAIN-MOVE.md", "Moving Hive to hive.kiripad.dev", "why Hive moved to its own domain, and how"],
  ]],
];
const ADDED = {
  "docs-section": [
    "## Docs",
    "",
    "One page per feature in [docs/](docs/README.md). To run your own Hive: [Setup](docs/setup.md). To work on the code: [CLAUDE.md](CLAUDE.md) and [src/README.md](src/README.md).",
    "",
    ...GROUPS.filter(([g]) => g !== "History").map(([g, pages]) => `- **${g}:** ` + pages.map(([f, name]) => `[${name}](docs/${f})`).join(", ")),
    "",
  ].join("\n"),
  "snapshot-note": [
    "> **A snapshot.** This was HANDOFF.md until 13 Dec 2026: where things stood on 20 Nov 2026, with each branch as it",
    "> was when its entry was written. Its living parts moved to their pages and are kept up to date there: section 2",
    "> (Database) in [setup.md](setup.md), section 6 (Security notes) in [security-model.md](security-model.md), section 7",
    "> (Things Ivo asked for) in [ivo-asked.md](ivo-asked.md). Where it points to a README section (README \"Bots\"), that",
    "> section is now a page in this folder: see the [index](README.md).",
    "",
  ].join("\n"),
  "index": [
    "# Hive docs",
    "",
    "One page per feature. What Hive is, how it works and what it can do: the [README](../README.md).",
    "",
    ...GROUPS.flatMap(([g, pages]) => [`## ${g}`, "", ...pages.map(([f, name, what]) => `- [${name}](${f}): ${what}`), ""]),
    "## Elsewhere in the repo",
    "",
    "- [PLUGINS.md](../PLUGINS.md): the plugin API, permissions and sandbox",
    "- [mcp/README.md](../mcp/README.md): the MCP server for Claude",
    "- [src/README.md](../src/README.md): the app's code: the map, the build and its rules",
    "- [CLAUDE.md](../CLAUDE.md): notes for working on the code",
    "- [tools/HIVE-BOT-SESSION.md](../tools/HIVE-BOT-SESSION.md): the Claude bot's rules in an interactive session",
    "",
    "A new feature gets its own page here and a line above. `node tools/check-links.mjs` (part of `node tools/test.mjs`)",
    "checks that every link between the pages, and every `#heading` one names, still leads somewhere.",
    "",
    "Until 13 Dec 2026 these pages were sections of README.md and parts of HANDOFF.md ([how they moved](reports/2026-12-13-docs.md)).",
    "",
  ].join("\n"),
};

// ---------- cutting and rewriting ----------
// a markdown file's pieces: the part before its first "## " heading, then each "## " section with all under it.
// Joined again with "\n" in order they are the file, byte for byte.
function cut(text) {
  const out = [{ head: null, lines: [] }];
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^(```|~~~)/.test(line)) fence = !fence;
    if (!fence && line.startsWith("## ")) out.push({ head: line.slice(3), lines: [] });
    out[out.length - 1].lines.push(line);
  }
  return out.map((p) => ({ head: p.head, text: p.lines.join("\n") }));
}

// a piece as it goes on its page, and every change made to it
function rewrite(src, piece, page, first) {
  const log = [];
  let t = piece.text;
  const sub = (re, fn, kind) => {
    t = t.replace(re, (...m) => {
      const out = fn(...m);
      if (out !== m[0]) log.push(`${kind}: ${m[0]}  →  ${out}`);
      return out;
    });
  };
  const inDocs = page.startsWith("docs/");
  const to = (f) => (inDocs ? f : "docs/" + f); // a docs page, linked from this page
  if (first && piece.head !== null) { // headings one level up (not the lines of code blocks)
    let fence = false;
    t = t.split("\n").map((l) => {
      if (/^(```|~~~)/.test(l)) fence = !fence;
      if (fence || !/^#{2,6} /.test(l)) return l;
      log.push(`heading: ${l}  →  ${l.slice(1)}`);
      return l.slice(1);
    }).join("\n");
  }
  for (const [was, now] of FIXES[`${src}|${piece.head}`] || []) {
    if (!t.includes(was)) throw new Error(`${src} "${piece.head}": "${was}" isn't there`);
    t = t.replace(was, now);
    log.push(`fix: ${was}  →  ${now}`);
  }
  if (inDocs) { // links to files of the repo, from docs/
    sub(/\]\(([^)\s#]+)((?:#[^)\s]*)?)\)/g, (m, target, hash) => {
      if (/^[a-z][a-z+.-]*:/i.test(target) || !(FILES.has(target) || DIRS.has(target.replace(/\/$/, "")))) return m;
      return `](${posix.relative("docs", target)}${target.endsWith("/") ? "/" : ""}${hash})`;
    }, "link");
  }
  if (src === "README") { // `See "Bots" below` → a link to its page
    sub(/\b([Ss]ee )"([^"]+)"( below)?/g, (m, see, name) => (NAMES[name] ? `${see}[${name}](${to(NAMES[name])})` : m), "see");
    sub(/ and "([^"]+)" below/g, (m, name) => (NAMES[name] ? ` and [${name}](${to(NAMES[name])})` : m), "see");
    sub(/\]\(#([a-z0-9-]+)\)/g, (m, slug) => {
      const hit = README_TO.find(([h, p]) => h && p !== "README.md" && slugOf(h) === slug);
      return hit ? `](${to(hit[1].slice("docs/".length))})` : m;
    }, "anchor");
  }
  return { text: t, log };
}

// GitHub's anchor for a heading
function slugOf(h) {
  return h.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
}

// ---------- the pages ----------
const SOURCES = { README: cut(git("show", `${from}:README.md`)), HANDOFF: cut(git("show", `${from}:HANDOFF.md`)) };
const MAPS = { README: README_TO, HANDOFF: HANDOFF_TO };
const problems = [];
for (const [src, map] of Object.entries(MAPS)) { // every piece has exactly one page
  const heads = SOURCES[src].map((p) => p.head);
  for (const h of heads) if (map.filter(([m]) => m === h).length !== 1) problems.push(`${src}: "${h}" has ${map.filter(([m]) => m === h).length} pages`);
  for (const [h] of map) if (!heads.includes(h)) problems.push(`${src}: no piece "${h}"`);
}
const pageOrder = {};
for (const [src, map] of Object.entries(MAPS)) for (const [h, page] of map) {
  if (ORDER[page]) continue;
  (pageOrder[page] ||= []).push(["piece", src, h]);
}
Object.assign(pageOrder, ORDER);

const out = {}, logs = [];
for (const [page, parts] of Object.entries(pageOrder)) {
  const texts = [], placed = [];
  let first = true;
  for (const [kind, a, b] of parts) {
    if (kind === "added") { texts.push(ADDED[a]); placed.push(ADDED[a]); continue; }
    const piece = SOURCES[a].find((p) => p.head === b);
    const r = rewrite(a, piece, page, first && page !== "README.md");
    first = false;
    texts.push(r.text);
    placed.push(r.text);
    if (r.log.length) logs.push(`${page} ← ${a} "${b ?? "(top)"}"`, ...r.log.map((l) => "  " + l), "");
  }
  const text = texts.map((s) => s.replace(/\n+$/, "")).join("\n\n") + "\n";
  // the page holds its parts, in order, and nothing else
  let rest = text, at = 0;
  for (const p of placed) {
    const i = rest.indexOf(p.replace(/\n+$/, ""), at);
    if (i < 0) { problems.push(`${page}: a part isn't on it`); continue; }
    rest = rest.slice(0, i) + rest.slice(i + p.replace(/\n+$/, "").length);
    at = i;
  }
  if (rest.trim()) problems.push(`${page}: holds more than its parts: ${JSON.stringify(rest.trim().slice(0, 80))}`);
  out[page] = text;
}
out["docs/reports/2026-12-13-docs/rewrites.txt"] = "Every change made to a moved piece (move.mjs; headings, links, see-references, fixes)\n\n" + logs.join("\n");

if (problems.length) { console.log(problems.join("\n")); process.exit(1); }
const pages = Object.keys(out).filter((f) => f.endsWith(".md"));
if (CHECK) {
  let bad = 0;
  for (const [f, text] of Object.entries(out)) {
    const have = existsSync(join(ROOT, f)) ? readFileSync(join(ROOT, f), "utf8") : null;
    if (have !== text) { bad++; console.log(`${f}: ${have === null ? "missing" : "not what move.mjs writes"}`); }
  }
  if (existsSync(join(ROOT, "HANDOFF.md"))) { bad++; console.log("HANDOFF.md: still there"); }
  console.log(bad ? `${bad} files differ` : `all ${Object.keys(out).length} files are what move.mjs writes (from ${from})`);
  process.exit(bad ? 1 : 0);
}
for (const [f, text] of Object.entries(out)) { mkdirSync(dirname(join(ROOT, f)), { recursive: true }); writeFileSync(join(ROOT, f), text); }
rmSync(join(ROOT, "HANDOFF.md"), { force: true });
console.log(`wrote ${pages.length} pages (${pages.filter((f) => f.startsWith("docs/")).length} in docs/) and rewrites.txt; HANDOFF.md removed`);
