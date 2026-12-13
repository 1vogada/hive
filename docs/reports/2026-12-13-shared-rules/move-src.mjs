// Step 5: carve the rules the app and the MCP server share out of src/ into src/shared/ (run once on a clean tree).
// Every piece is a run of top-level statements (with the comment lines right above the first, unless lead: false);
// every statement in a piece must declare only shared names. Then: node tools/check.mjs --fix.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import * as acorn from "../../../tools/lib/acorn.mjs";
import { declNames } from "../../../tools/check.mjs";

const ROOT = process.argv[2] || new URL("../../..", import.meta.url).pathname; // the repo
const SHARED = new Set(readFileSync(new URL("names.txt", import.meta.url), "utf8").split(/\s+/).filter(Boolean));

const H = (lines) => ({ text: lines.join("\n") });
const NOTE = "// src/shared/ is code the app and the MCP server (mcp/lib/) both run, one copy for both: app.js gets these modules like\n// any other, Node imports them as they are. So nothing here touches the page or the app's state (src/README.md).";
const MODULES = {
  basics: [
    H(["// ---------- shared rules: basics ----------", NOTE, "// The limits every Hive app enforces, the id format, clean()."]),
    ["src/core/constants.js", "enc", "dec"],
    ["src/core/constants.js", "MAX_LEN", "CT_MAX"],
    ["src/core/constants.js", "PLAIN_IV", "PLAIN_IV"],
    ["src/core/constants.js", "MAX_FILE", "BUCKET"],
    ["src/core/crypto.js", "ZIP_OUT_MAX", "ZIP_OUT_MAX", { lead: false, note: "// inflating a compressed row stops at this many bytes, so a small row can't blow up into a huge one (a zip bomb)" }],
    ["src/core/identity.js", "UID_RE", "UID_RE", { note: "// a member's id: 22 base64url characters (uidOf)" }],
    ["src/core/helpers.js", "clean", "clean"],
  ],
  governance: [
    H(["// ---------- shared rules: governance ----------", NOTE,
      "// The permission bits and who has which (permsIn), the kinds of settings events, AI modes. What the events are and",
      "// how a server's settings log is replayed: src/server/governance.js."]),
    ["src/server/governance.js", "P", "P_DEFAULT", { lead: false }],
    ["src/server/governance.js", "META_NEED", "LEGACY_AUTH"],
    ["src/server/governance.js", "WARN_PERMS", "TIMEOUT_MAX", { lead: false, note: "// what kick / ban / unban / timeout / warn / unwarn need (warnings: any one of the three); the longest timeout" }],
    H(["", "// --- permissions"]),
    ["src/server/governance.js", "permsIn", "chanPerms"],
    ["src/server/governance.js", "rolePos", "topPos"],
    H(["", "// --- AI modes (src/server/ai-modes.js)"]),
    ["src/server/ai-modes.js", "isBotIn", "helperOnly"],
    ["src/server/ai-modes.js", "botMarkWhy", "botMarkWhy", { note: "// {k:\"bot-mark\", uid, on}: who may mark a member as an AI" }],
  ],
  "gov-rules": [
    H(["// ---------- shared rules: settings events ----------", NOTE,
      "// The rules authorize (src/server/governance.js) checks settings events against, pure (g, actor, m) functions, and",
      "// how roles are normalized when applyGov (src/server/gov-apply.js) applies them."]),
    ["src/server/gov-apply.js", 20, 101],
    ["src/server/role-picker.js", "cleanRp", "cleanRp"],
    ["src/server/governance.js", "SELF_SAFE", "checkWelcome", { note: "// the welcome screen's self-assignable roles ({k:\"welcome\"}, {k:\"self-roles\"})" }],
    H(["", "// --- channels: settings and overrides"]),
    ["src/server/gov-apply.js", "SLOW_STEPS", "chanMgrPerms"],
    ["src/server/gov-apply.js", "OW_BITS", "OW_BITS"],
    ["src/server/gov-apply.js", "checkOverride", "chanOf"],
    H(["", "// --- nicknames"]),
    ["src/server/gov-apply.js", "checkNick", "nickScopeWhy"],
    H(["", "// --- roles"]),
    ["src/server/gov-apply.js", "normRole", "normRoleList"],
  ],
  keys: [
    H(["// ---------- shared rules: keys ----------", NOTE,
      "// What a protected server's settings log allows for server keys and private channels' keys. The keys themselves",
      "// (WebCrypto, where they're kept) are the app's (src/protected/, src/channels/keys.js) and the MCP server's own."]),
    ["src/protected/keys.js", "MOD_PERMS", "PROT_KINDS"],
    ["src/protected/keys.js", "EK_RE", "B64K"],
    ["src/protected/keys.js", "isStale", "isStale", { note: "// the database refused a write because the server key changed (refetch the keys, try again)" }],
    ["src/protected/keys.js", "layerOf", "layerOf", { note: "// a row's iv says which key sealed it: x: (key events), e<version>: (a server key version), c<version>: (a channel key)" }],
    ["src/protected/keys.js", "protLayerWhy", "protLayerWhy"],
    H(["", "// --- channel keys"]),
    ["src/channels/private.js", "KID_RE", "KID_RE", { lead: false, note: "// a channel key's id (kidOf)" }],
    ["src/channels/keys.js", "ckOf", "ckDue"],
  ],
  messages: [
    H(["// ---------- shared rules: messages ----------", NOTE,
      "// What a row in a channel may carry and do: text limits, edits and deletes, checklists, polls, timers."]),
    ["src/server/row-gate.js", "textLimit", "textLimit"],
    ["src/server/row-gate.js", "govFx", "mayDelete", { note: "// an edit, delete or reaction (f) gets its gate's verdict: v signed, sec the server has an owner, mm Manage messages" }],
    ["src/channels/encrypt.js", "rowPlain", "rowPlain", { note: "// a row of channel c that isn't encrypted: an open channel, or one from before the channel was encrypted" }],
    ["src/features/view-once-files.js", "anyFiles", "anyFiles", { note: "// a message with files (view-once ones included)" }],
    ["src/ui/emoji-packs.js", "ONE_EMOJI", "ONE_EMOJI", { note: "// a reaction: emoji characters only" }],
    ["src/features/disappearing.js", "TTL_STEPS", "TTL_STEPS", { lead: false, note: "// disappearing messages (src/features/disappearing.js): a channel's timers, an event that only sets the timer, a row's expiry" }],
    ["src/features/disappearing.js", "ttlOnly", "ttlOnly"],
    ["src/features/disappearing.js", "expField", "expField"],
    ["src/channels/notify-types.js", "CH_MODES", "CH_MODES", { lead: false, note: "// a channel's notification type (src/channels/notify-types.js)" }],
    ["src/features/edit-history.js", "EH_WARN", "EH_WARN", { note: "// what turning edit history on warns about (Server settings, and the MCP server's proposals)" }],
    H(["", "// --- polls (src/features/polls.js)"]),
    ["src/features/polls.js", "POLL_MAX", "cleanPoll", { lead: false }],
    H([""]),
    ["src/features/checklists.js", 34, 88],
  ],
  bots: [
    H(["// ---------- shared rules: bots ----------", NOTE,
      "// What a bot may do (Server settings → Bots) and bot approvals. The pages and the rest: src/bots/."]),
    ["src/bots/settings.js", 43, 271],
  ],
};
const ORDER = ["basics", "governance", "gov-rules", "keys", "messages", "bots"];

const isComment = (l) => /^\s*\/\//.test(l);
const isSection = (l) => /^\s*\/\/ (-{2,}|>>>|<<<)/.test(l);
const files = new Map(); // file → { lines, stmts, cut: [[a, b]] }
function load(file) {
  if (files.has(file)) return files.get(file);
  const text = readFileSync(join(ROOT, file), "utf8"), lines = text.split("\n");
  const ast = acorn.parse(text, { ecmaVersion: "latest", sourceType: "module", locations: true });
  const stmts = [];
  for (const st of ast.body) {
    if (st.type === "ImportDeclaration") continue;
    const d = st.type === "ExportNamedDeclaration" ? st.declaration : st;
    stmts.push({ names: d && /Declaration$/.test(d.type) ? declNames(d) : [], from: st.loc.start.line, to: st.loc.end.line });
  }
  const f = { file, lines, stmts, cut: [] };
  files.set(file, f);
  return f;
}
const stmtOf = (f, name) => { const s = f.stmts.find((x) => x.names.includes(name)); if (!s) throw new Error(`${f.file}: no ${name}`); return s; };
const moved = new Set();
const out = {};
for (const mod of ORDER) {
  const parts = [];
  for (const p of MODULES[mod]) {
    if (!Array.isArray(p)) { parts.push(p.text); continue; }
    const [file, first, last, o = {}] = p;
    const f = load(file);
    let a, b;
    if (typeof first === "number") { a = first; b = last; }
    else {
      const s1 = stmtOf(f, first), s2 = stmtOf(f, last);
      a = s1.from; b = s2.to;
      if (o.lead !== false) while (a > 1 && isComment(f.lines[a - 2]) && !isSection(f.lines[a - 2])) a--;
    }
    for (const s of f.stmts) if (s.from >= a && s.from <= b) {
      if (!s.names.length || !s.names.every((n) => SHARED.has(n))) throw new Error(`${file}:${s.from} (${s.names.join(",") || "a statement"}) is in a piece but isn't shared`);
      if (s.to > b) throw new Error(`${file}:${s.from} runs past the piece`);
      for (const n of s.names) moved.add(n);
    }
    f.cut.push([a, b]);
    const text = f.lines.slice(a - 1, b).join("\n");
    parts.push((o.note ? o.note + "\n" : "") + text);
  }
  out[mod] = parts.join("\n") + "\n";
}
const missing = [...SHARED].filter((n) => !moved.has(n));
if (missing.length) throw new Error("not moved: " + missing.join(" "));

// write: the new modules, the sources without the pieces, main.js's imports
mkdirSync(join(ROOT, "src/shared"), { recursive: true });
for (const mod of ORDER) writeFileSync(join(ROOT, `src/shared/${mod}.js`), out[mod]);
for (const f of files.values()) {
  const keep = f.lines.map(() => true);
  for (const [a, b] of f.cut) {
    for (let i = a; i <= b; i++) keep[i - 1] = false;
    if (a > 1 && f.lines[a - 2] === "" && f.lines[b] === "") keep[b] = false; // no two blank lines where a piece was
  }
  writeFileSync(join(ROOT, f.file), f.lines.filter((_, i) => keep[i]).join("\n"));
}
const main = readFileSync(join(ROOT, "src/main.js"), "utf8");
const at = 'import "./core/guards.js";\n';
if (!main.includes(at)) throw new Error("main.js: no guards import");
writeFileSync(join(ROOT, "src/main.js"), main.replace(at, at + ORDER.map((m) => `import "./shared/${m}.js";\n`).join("")));
writeFileSync(join(ROOT, "src/package.json"), JSON.stringify({ type: "module" }, null, 2) + "\n");
console.log(`moved ${moved.size} names into ${ORDER.length} modules from ${files.size} files`);
