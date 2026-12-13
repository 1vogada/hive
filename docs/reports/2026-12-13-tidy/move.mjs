// Step 6: code under the wrong module moves to its area, dead code goes, repeated helpers merge. Run once on a clean
// tree at b8888ef (main after PR 34), then node tools/check.mjs --fix:
//   node docs/reports/2026-12-13-tidy/move.mjs [repo root]
// Every cut checks its first and last line, every replacement its count.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.argv[2] || "/home/claude/hive";
const files = new Map(); // path -> { lines (0-based copy of the file), cuts: [[a, b]], ins: [{at, text}] }
function F(p) {
  if (!files.has(p)) {
    const full = join(ROOT, p);
    const lines = existsSync(full) ? readFileSync(full, "utf8").split("\n") : null;
    files.set(p, { lines, cuts: [], ins: [], fresh: !lines });
  }
  return files.get(p);
}
const L = (p, n) => F(p).lines[n - 1];
// lines a..b of p (1-based, inclusive) leave p; first/last: what those lines start with
function cut(p, a, b, first, last) {
  const f = F(p);
  if (!L(p, a).startsWith(first)) throw new Error(`${p}:${a} is "${L(p, a)}", not "${first}…"`);
  if (!L(p, b).startsWith(last)) throw new Error(`${p}:${b} is "${L(p, b)}", not "${last}…"`);
  f.cuts.push([a, b]);
  return f.lines.slice(a - 1, b);
}
// text goes into p before line n (1-based, of the original file), or at its end ("end")
function put(p, at, lines) { F(p).ins.push({ at, lines }); }
// a replacement in p that must happen exactly n times
const reps = [];
function rep(p, from, to, n) { reps.push({ p, from, to, n }); }
// the first line of a piece, reworded
function reword(piece, from, to) {
  if (!piece[0].startsWith(from)) throw new Error(`piece starts "${piece[0]}", not "${from}"`);
  return [to + piece[0].slice(from.length), ...piece.slice(1)];
}

// 1. the emoji picker: from ui/emoji-hover.js (named after the :name: on hover) to ui/emoji-picker.js (its data)
const picker = cut("src/ui/emoji-hover.js", 71, 272, "// Opens the picker as the current menu", "}");
put("src/ui/emoji-picker.js", "end", picker);
// 2. a channel's menu: from ui/emoji-hover.js to ui/context-menus.js, before its submenu
const chMenu = cut("src/ui/emoji-hover.js", 274, 302, "export function channelMenu(", "}");
put("src/ui/context-menus.js", 48, ["// a channel's menu: right-click in the channel list, or its row's ⚙ (Channel options)", ...chMenu, ""]);
// 3. the messaging extras' hooks into the message list and menus: from chat/message-links.js and
//    features/voice-transcripts.js to chat/extras-wiring.js; a forward's cleaner to chat/forwarding.js
const hookRow = reword(cut("src/chat/message-links.js", 117, 130, "// ---- handleRow / handleThreadRow hook", "}"),
  "// ---- handleRow / handleThreadRow hook: extra fields of a msg (poll, forwarded-from)",
  "// ---- handleRow / handleThreadRow hook: extra fields of a msg (poll, checklist, forwarded-from, dice, role picker)");
const idRe = cut("src/chat/message-links.js", 131, 131, "export const ID_RE = ", "export const ID_RE = ");
const cleanFw = cut("src/chat/message-links.js", 132, 142, "function cleanFw(f) {", "}");
const hookAppend = reword(cut("src/chat/message-links.js", 144, 152, "// ---- appendMessage hook", "}"),
  "// ---- appendMessage hook: forwarded header, poll card,", "// ---- appendMessage hook: forwarded header, poll or checklist card,");
const hookMenu = reword(cut("src/features/voice-transcripts.js", 284, 296, "// ---- messageMenu hook", "}"),
  "// ---- messageMenu hook", "// ---- messageMenu hook: copy message link, forward, save, remind me");
put("src/chat/extras-wiring.js", 20, [...hookRow, ...hookAppend, ...hookMenu]);
put("src/chat/message-links.js", 33, ["// a channel's or thread's id (forwards, saved messages)", ...idRe]);
put("src/chat/forwarding.js", 26, ["// a forwarded message's fw as msgExtras keeps it: only these fields, each checked", ...cleanFw]);
// 4. server nicknames: from server/warnings.js to people/nicknames.js (with NICK_MAX and nickOf); memberByName
//    to people/profiles.js, next to the names it matches (dispName, srvName)
const nickMax = cut("src/people/nicknames.js", 19, 19, "export const NICK_MAX = 32;", "export const NICK_MAX = 32;");
const nickUi = cut("src/server/warnings.js", 239, 265, "// the replay's own rule (nickWhy)", "}");
const byName = cut("src/server/warnings.js", 266, 274, "// @name in a message opens that member's card", "}");
put("src/people/nicknames.js", 131, ["",
  "// ---------- server nicknames ----------",
  "// A member's nickname in one server, the same for everyone there: {k:\"nick\", uid, nick} in the signed settings log",
  "// (who may: nickWhy, src/shared/gov-rules.js), kept in g.nicks cut to NICK_MAX (applyGov); null or \"\" resets it. Set",
  "// in Edit profile (my own) and from the member menus (nickItems).",
  ...nickMax]);
put("src/people/nicknames.js", "end", nickUi);
put("src/people/profiles.js", "end", byName);
// 5. markdown off (the text as typed): from settings/chatbox-layout.js to render/markdown.js, the other text formatters
const plain = cut("src/settings/chatbox-layout.js", 168, 183, "// markdown off: the text as typed", "}");
put("src/render/markdown.js", "end", plain);
// 6. the message box's height (grows with its text, resizable by its top edge): from chat/extras.js to composer/box.js
const box = cut("src/chat/extras.js", 37, 103, "// (resizable message box, 4 Dec 2026)", "}");
put("src/composer/box.js", "end", ["// ---------- message box height ----------", ...box]);
// 7. the author's name in a message (role color, "unverified"): from people/edit-profile.js to render/message.js
const author = reword(cut("src/people/edit-profile.js", 160, 165, "// appendMessage's hook: role color on the name", "}"),
  "// appendMessage's hook: role color on the name, and", "// the author's name (appendMessage): role color, and");
put("src/render/message.js", 72, author);
// 8. the ⚙ quick menu's status, notifications, appearance, switcher and shortcuts items: from settings/sync.js to
//    settings/sound-theme.js, next to that menu (settingsMenu)
const comfort = cut("src/settings/sync.js", 175, 184, "// extra items for the ⚙ settings menu", "}");
put("src/settings/sound-theme.js", 160, comfort);
rep("src/settings/sync.js", "// wires everything in this section; called once from main()",
  "// called once from main(): the status menu and activity, shortcuts, Escape in dialogs, the look, dragging in the\n// server rail, and saving these settings", 1);
// 9. Server settings for protected servers (Overview's Protection card, the Invites tab): from channels/options.js
//    to protected/server-settings.js
const prot = reword(cut("src/channels/options.js", 196, 237, "// Overview: protected or not, and the way there", "}"),
  "// Overview: protected", "// Overview's Protection card: protected");
const invites = cut("src/channels/options.js", 239, 323, "export function srvInvites(s, el) {", "}");
put("src/protected/server-settings.js", "end", [
  "// ---------- protected servers in Server settings: the Protection card and the Invites tab ----------",
  ...prot, "",
  "// the Invites tab: a legacy server's one link; a protected server's new invites, join requests and invites so far",
  ...invites]);

// 10. one database call for the setup files after setup-servers.sql: disRpc (features/disappearing.js) and blockRpc
//     (dm/direct.js) were the same function; now dbRpc, next to the database client (core/transport.js)
cut("src/features/disappearing.js", 113, 121, "// setup-disappearing.sql's functions (demo: demoServerRpc)", "}");
cut("src/dm/direct.js", 85, 93, "// setup-block.sql's function (demo: demoServerRpc)", "}");
put("src/core/transport.js", 26, [
  "// the database functions of the other setup files (setup-disappearing.sql, setup-viewonce.sql, setup-clear.sql,",
  "// setup-block.sql; demo: demoServerRpc), their errors as they come. Not serverRpc: it takes a missing function for a",
  "// missing setup-servers.sql",
  "export async function dbRpc(fn, args) {",
  "  if (DEMO) return demoServerRpc(fn, args);",
  "  let data, error;",
  "  try { ({ data, error } = await getSb().rpc(fn, args)); } catch (e) { error = { message: String((e && e.message) || e) }; }",
  "  if (error) throw Object.assign(new Error(error.message || \"Something went wrong.\"), { code: error.code, hint: error.hint || \"\" });",
  "  return data;",
  "}"]);
rep("src/features/disappearing.js", "disRpc(", "dbRpc(", 1);
rep("src/features/view-once.js", "disRpc(", "dbRpc(", 2);
rep("src/channels/clear.js", "disRpc(", "dbRpc(", 1);
rep("src/protected/keys.js", "disRpc(", "dbRpc(", 1);
rep("src/dm/direct.js", "blockRpc(", "dbRpc(", 1);
// 11. a plugin's click: plClicked (plugins/surfaces.js) was plGesture (plugins/permissions.js)
cut("src/plugins/surfaces.js", 188, 189, "// did the person just click one of r's things", "export const plClicked = ");
rep("src/plugins/methods.js", "plClicked(", "plGesture(", 4);
rep("src/plugins/commands.js", "(and plClicked / plGesture: it may open its panel for it)", "(plGesture: it may open its panel for it)", 1);
// 12. the phone layout: usNarrow (settings/page.js) was phoneLayout (render/panes.js)
cut("src/settings/page.js", 52, 52, "const usNarrow = () => matchMedia(\"(max-width: 680px)\").matches;", "const usNarrow");
rep("src/settings/page.js", "usNarrow()", "phoneLayout()", 3);
// 13. nothing uses these
cut("src/dm/friends.js", 118, 118, "const isFriend = ", "const isFriend = ");
cut("src/features/dice.js", 19, 19, "const DICE_OPTS = ", "const DICE_OPTS = ");
// the three modules that imported a name they now declare themselves
rep("src/settings/sound-theme.js", 'import { comfortMenuItems } from "./sync.js";\n', "", 1);
rep("src/render/message.js", 'import { decorateAuthor } from "../people/edit-profile.js";\n', "", 1);
rep("src/ui/context-menus.js", 'import { channelMenu } from "./emoji-hover.js";\n', "", 1);
// main.js: the two new modules, where their code ran before
rep("src/main.js", 'import "./chat/extras.js";\n', 'import "./composer/box.js";\nimport "./chat/extras.js";\n', 1);
rep("src/main.js", 'import "./protected/deletes.js";\n', 'import "./protected/deletes.js";\nimport "./protected/server-settings.js";\n', 1);

// write
for (const [p, f] of files) {
  const n = f.lines ? f.lines.length : 0, keep = new Array(n).fill(true);
  for (const [a, b] of f.cuts) {
    for (let i = a; i <= b; i++) keep[i - 1] = false;
    if (a > 1 && f.lines[a - 2] === "" && f.lines[b] === "") keep[b] = false; // no two blank lines where a piece was
  }
  const out = [];
  for (let i = 1; i <= n; i++) {
    for (const x of f.ins) if (x.at === i) out.push(...x.lines);
    if (keep[i - 1]) out.push(f.lines[i - 1]);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  for (const x of f.ins) if (x.at === "end") out.push(...x.lines);
  while (out.length && out[out.length - 1] === "") out.pop();
  writeFileSync(join(ROOT, p), out.join("\n") + "\n");
}
for (const r of reps) {
  const full = join(ROOT, r.p), t = readFileSync(full, "utf8"), n = t.split(r.from).length - 1;
  if (n !== r.n) throw new Error(`${r.p}: "${r.from}" ${n} times, not ${r.n}`);
  writeFileSync(full, t.split(r.from).join(r.to));
}
console.log(`${files.size} files written, ${reps.length} replacements`);
