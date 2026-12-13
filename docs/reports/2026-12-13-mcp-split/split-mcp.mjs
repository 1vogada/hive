#!/usr/bin/env node
// How mcp/hive-mcp.mjs (4,895 lines, one file) became mcp/hive-mcp.mjs + mcp/lib/ (docs/reports/2026-12-13-mcp-split.md).
// Kept for the record; it ran once:
//   node docs/reports/2026-12-13-mcp-split/split-mcp.mjs <the old mcp/hive-mcp.mjs> && node tools/check-mcp.mjs --fix
// Every module is whole lines of the old file, in their old order, plus the few new lines and edits below (EDITS).
// tools/check-mcp.mjs --fix then writes every import line, re-export and `export`.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
// the old file, e.g. from git: git show 97bd7db:mcp/hive-mcp.mjs > /tmp/hive-mcp.old.mjs
if (!process.argv[2]) { console.error("usage: node split-mcp.mjs <the old mcp/hive-mcp.mjs> (it overwrites mcp/hive-mcp.mjs and mcp/lib/)"); process.exit(2); }
const old = readFileSync(process.argv[2], "utf8").replace(/\r\n/g, "\n").split("\n");
const L = (a, b = a) => old.slice(a - 1, b).join("\n"); // lines a..b of the old file (1-based, inclusive)
const tools = (name, a, b) => ({ name, a, b }); // a tools array: the old TOOLS' elements a..b

// the old file's exports that are in mcp/lib/ now; mcp/hive-mcp.mjs re-exports them (and keeps its own: configuredServer,
// channelInfo, channelPost, channelMessages, isProtected, nowDb, sealPresence, presenceFor, watchServer, callHiveTool, startStdio)
const PUBLIC = `b64u, unb64u, secretFrom, deriveServer, sha256hex, inviteKeys, lobbyKeys, inviteFrom, layerOf, unwrapFrom, seal, unseal,
  plainUnzip, decryptFile, senderId, CLOCK, rand, uidOf, canon, signEvent, noteClock, noteDateHeader, verifyRow, verifyEvent, loadIdentity,
  oneEmoji, cleanFiles, vofKinds, vofText, brakeState, brakeReset, fetchResetInfo, applyReset, resetText, P, channelAi, aiRules, botRules,
  approvalRules, rpSafe, rpGroups, rpWhy, rsWhy, rsApply, nickWhy, govReplay, tsNorm, cleanDice, cleanPoll, pollTally, rpView, cleanChecklist,
  clText, clNowText, clEvent, clState, buildChannel, EH_WARN, LAYOUT_V, layoutOf`;

// file → its parts, in order: line ranges [a, b] of the old file, or new text
const MAP = {
  "mcp/hive-mcp.mjs": [[1, 30],
    // what the tests and tools/ used from the old file (tools/check-mcp.mjs --fix sorts them by the module that has them)
    `export { ${PUBLIC} } from "./lib/core.mjs";`,
    [31, 33], "",
    "// ---------- tools ----------\n// every tool (mcp/lib/tools/), in the order tools/list gives them\nconst TOOLS = [...CHAT_TOOLS, ...ISSUE_TOOLS, ...MANAGE_TOOLS, ...MESSAGE_TOOLS];",
    [4696, 4895]],
  "mcp/lib/core.mjs": ["// ---------- basics: text, limits, logging and errors ----------", [35, 37], [38, 60], [61, 78], [421, 434]],
  "mcp/lib/crypto.mjs": [[79, 175]],
  "mcp/lib/identity.mjs": [[177, 205], [207, 221],
    "const ID = null; // anonVoteKey's default, the app's own identity: never used here (who is always given)",
    [222, 353], [363, 419]],
  "mcp/lib/files.mjs": [[436, 483]],
  "mcp/lib/config.mjs": [[485, 485], "const here = dirname(fileURLToPath(import.meta.url)); // mcp/lib", [354, 362], [486, 536]],
  "mcp/lib/db.mjs": [[538, 600], "", [2734, 2759]],
  "mcp/lib/servers.mjs": [[602, 701], "",
    "// ---------- finding a server and a channel by what a tool call names ----------", [2130, 2185]],
  // catName (a category's name) from the management section: applyMeta uses it, and replay.mjs mustn't import manage.mjs
  "mcp/lib/gov.mjs": [[703, 862], "", [1125, 1139], [3167, 3167], [1140, 1363], [1456, 1497]],
  "mcp/lib/bot-rules.mjs": [[863, 1123]],
  "mcp/lib/replay.mjs": [
    "// ---------- governance: rekeys, protected servers, authorizing and applying settings events, the replay ----------",
    [1364, 1455], "", [1499, 1721]],
  "mcp/lib/keys.mjs": ["// ---------- keys: server key versions, private channels' keys, opening rows; the settings log replayed ----------",
    [1723, 1885]],
  "mcp/lib/meta.mjs": [[1887, 1964]],
  "mcp/lib/live.mjs": [[1966, 2129]],
  "mcp/lib/messages.mjs": [[2187, 2236], [2366, 2470], [2514, 2731]],
  "mcp/lib/features.mjs": ["// ---------- message features: dice, polls, role picker cards, checklists, issues ----------",
    [2237, 2365], [2471, 2513]],
  "mcp/lib/posting.mjs": [[2733, 2733],
    "let expiresColumn = null; // does the database have setup-disappearing.sql's expires_at? (null: not known yet)",
    [2760, 2922]],
  "mcp/lib/joining.mjs": [[2924, 3041], "", [3114, 3138]],
  "mcp/lib/tool-args.mjs": ["// ---------- what the tools take and say: message ids and times, text, server and channel flags ----------",
    [3042, 3101]],
  "mcp/lib/manage.mjs": [[3140, 3166], [3168, 3418]],
  "mcp/lib/layouts.mjs": [[3420, 3668]],
  "mcp/lib/tools/schema.mjs": ["// ---------- tools: the argument shapes and hints they share ----------", [3671, 3678]],
  "mcp/lib/tools/chat.mjs": ["// ---------- tools: servers, channels and messages (read, send, react, edit, delete, search, wait, files) ----------",
    tools("CHAT_TOOLS", 3681, 4086)],
  "mcp/lib/tools/issues.mjs": [[3103, 3112], "", tools("ISSUE_TOOLS", 4087, 4171)],
  "mcp/lib/tools/manage.mjs": ["// ---------- tools: server management (they propose; a person approves in the app) ----------",
    tools("MANAGE_TOOLS", 4172, 4582)],
  "mcp/lib/tools/messages.mjs": ["// ---------- tools: pins, polls, checklists ----------", tools("MESSAGE_TOOLS", 4583, 4694)],
};

// the only changes to code: [file, old text, new text] (each old text must be there exactly once)
const EDITS = [
  // the app's config.js is two folders up now
  ["mcp/lib/config.mjs", `readFileSync(join(here, "..", "config.js"), "utf8")`, `readFileSync(join(here, "..", "..", "config.js"), "utf8")`],
  // per config file: tools/demo-users.mjs runs several people (config files) in one process, and mcp/lib/ is loaded once
  ["mcp/lib/servers.mjs", "// servers. Never on a timer.\nlet resetAsked = false;\nasync function resetCheck(ctx, signal) {\n  if (resetAsked) return ctx;\n  resetAsked = true;",
    "// servers. Never on a timer. Per config file (tools/demo-users.mjs: one per person, in one process).\nconst resetAsked = new Set(); // config paths\nasync function resetCheck(ctx, signal) {\n  if (resetAsked.has(ctx.path)) return ctx;\n  resetAsked.add(ctx.path);"],
  ["mcp/lib/servers.mjs", "    for (const p of servers.values()) p.then(", "    const mine = servers.get(ctx.path) || new Map();\n    for (const p of mine.values()) p.then("],
  ["mcp/lib/servers.mjs", "    servers.clear(); // the states of the dropped servers", "    mine.clear(); // the states of the dropped servers"],
  ["mcp/lib/servers.mjs", "const servers = new Map(); // url|secret -> Promise<state>\nfunction serverState(ctx, secret) {\n  const k = ctx.sb.url + \"|\" + secret;\n  if (!servers.has(k)) {",
    "const servers = new Map(); // config path -> Map(url|secret -> Promise<state>) (tools/demo-users.mjs: a config file per person)\nfunction serverState(ctx, secret) {\n  if (!servers.has(ctx.path)) servers.set(ctx.path, new Map());\n  const mine = servers.get(ctx.path), k = ctx.sb.url + \"|\" + secret;\n  if (!mine.has(k)) {"],
  ["mcp/lib/servers.mjs", "    p.catch(() => servers.delete(k));\n    servers.set(k, p);\n  }\n  return servers.get(k);",
    "    p.catch(() => mine.delete(k));\n    mine.set(k, p);\n  }\n  return mine.get(k);"],
  ["mcp/lib/live.mjs", "if (f.everLive) resetAsked = false; // reconnected:", "if (f.everLive) resetAsked.delete(ctx.path); // reconnected:"],
  // comments: where things are now
  ["mcp/hive-mcp.mjs", "(governance below)", "(governance: mcp/lib/gov.mjs, replay.mjs)"],
  ["mcp/hive-mcp.mjs", "// process, ./realtime.mjs), never by asking the database every few seconds. An idle process makes no REST requests.\n",
    "// process, ./realtime.mjs), never by asking the database every few seconds. An idle process makes no REST requests.\n"
    + "// The code: this file is the MCP protocol (stdio) and what tools/ and the tests import; the rest is in mcp/lib/, one\n"
    + "// module per area (mcp/README.md \"The code\"; node tools/check-mcp.mjs --fix writes their imports and exports).\n"],
  ["mcp/hive-mcp.mjs", "// Runs one of the tools above in-process,", "// Runs one of the tools (mcp/lib/tools/) in-process,"],
  ["mcp/lib/features.mjs", "(authorize / checkChan above)", "(authorize / checkChan: replay.mjs, gov.mjs)"],
  ["mcp/lib/layouts.mjs", "// Same machinery as above (manage:", "// Same machinery as manage.mjs (manage:"],
  ["mcp/lib/tools/issues.mjs", "the state is issueState above,", "the state is issueState (features.mjs),"],
  // the marker lines are compared with app.js's too: src/bots/settings.js says the same
  ["mcp/lib/bot-rules.mjs", "// >>> bot settings rules (mcp/hive-mcp.mjs has", "// >>> bot settings rules (mcp/lib/bot-rules.mjs has"],
  ["mcp/lib/bot-rules.mjs", "// >>> bot approvals rules (mcp/hive-mcp.mjs has", "// >>> bot approvals rules (mcp/lib/bot-rules.mjs has"],
];

const out = new Map();
const text = (p) => (typeof p === "string" ? p : Array.isArray(p) ? L(p[0], p[1]) : `export const ${p.name} = [\n${L(p.a, p.b)}\n];`);
for (const [file, parts] of Object.entries(MAP)) out.set(file, parts.map(text).join("\n").replace(/\n*$/, "\n"));
for (const [file, from, to] of EDITS) {
  const t = out.get(file), n = t.split(from).length - 1;
  if (n !== 1) throw new Error(`${file}: "${from.slice(0, 60)}" is there ${n} times`);
  out.set(file, t.replace(from, () => to));
}
// every line of the old file is somewhere (or is one of the few dropped: blank lines between moved parts)
const used = new Set();
for (const parts of Object.values(MAP)) for (const p of parts) if (typeof p !== "string") for (let i = p.a || p[0]; i <= (p.b || p[1]); i++) {
  if (used.has(i)) throw new Error("line " + i + " is in two modules");
  used.add(i);
}
const left = [];
for (let i = 1; i <= old.length; i++) if (!used.has(i) && old[i - 1].trim() !== "") left.push(i + ": " + old[i - 1].slice(0, 80));
for (const [file, text] of out) { mkdirSync(dirname(join(ROOT, file)), { recursive: true }); writeFileSync(join(ROOT, file), text); }
console.log(`${out.size} files written; lines of the old file not used (they are replaced above): ${left.length ? "\n  " + left.join("\n  ") : "none"}`);
