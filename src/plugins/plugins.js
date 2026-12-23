import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mergeSettings } from "../settings/merge.js";
import { hasOwn } from "./source.js";
import { splCfg, splHere } from "./server-plugins.js";

// ---------- plugins ----------
// Custom features in sandboxed iframes (PLUGINS.md has the API, the permissions and the threat model).
//
// Every running plugin is one or more iframes of plugins/sandbox.txt with sandbox="allow-scripts"
// and NOT allow-same-origin: an opaque origin, so no access to this page's DOM, storage, keys or
// account. The frame's own Content Security Policy takes the network away. Hive and the frame talk
// only over a MessagePort handed over once, in the frame's first "init" message; no other frame can
// post on it. Every message from a plugin is checked here: plain JSON data only, at most 64 KB, a
// known method, the arguments' exact shape, the permission it needs, and a rate limit. Text from a
// plugin is only ever shown with textContent.
//
// Surfaces: "background" (a hidden frame while the plugin is on), "pip" (a Document Picture-in-
// Picture window, or a floating panel where the browser has none) and "panel" (a floating panel).
// Each surface is its own frame running the same code; hive.surface tells them apart.
//
// Two scopes (PLUGINS.md, "User plugins and server plugins"):
//   user plugins: the person's own choice, on this device, in every server and DM as far as their permissions go.
//     Stored (this device only): "hive-plugins" {v, dev, list: {id: rec}} and "hive-plugin-data-<id>" (a plugin's
//     storage). rec: {id, src: builtin|url|file, url?, file?, manifest, code? (pinned, not built-in), hash,
//     granted: [perm], seen: [perm], on, sendOk, salt, at}.
//   server plugins: turned on for a whole server by someone with Manage plugins ({k:"server-plugin"} in the signed
//     settings log, see "server plugins" below). Each member's Hive runs its own instance per server, only while
//     that server is open, fed only that server's data. Stored (this device only): "hive-plugin-srv" {sid: {id:
//     {off, ok: [careful perms I allowed], salt}, "~seen": what the notice last showed}} and
//     "hive-plugin-sdata-<sid>:<id>" (its storage in that server). Wiped when I leave the server.
// Running instances are keyed: a user plugin by its id, a server plugin by "s:<sid>:<id>" (ids can't hold ":"),
// so the two never share frames, ports, storage, salts, menu entries or "stopped" state. Everything is in RESET_WIPE.
export const PLUGIN_API = 1;                 // what this Hive speaks; a manifest's "api" must be one of PLUGIN_APIS
export const PLUGIN_APIS = [1];
const PLUGIN_KEY = "hive-plugins";
export const PLUGIN_DATA = "hive-plugin-data-";
// Plugins hosted with Hive ("built in"): they live in their own repo (1vogada/hive-plugins), served by GitHub Pages on
// Hive's own origin (/hive-plugins/ next to Hive, bundled by .github/workflows/pages.yml; the "plugin source", see "plugin source" below). Its
// registry.json lists them with the SHA-256 of every file; Hive only runs files that match. PLUGIN_BUILTIN_REG is that
// list as Hive uses it ({id: {scopes, name, cmds, since, version}}), rebuilt from the registry (plRegUse); the two
// below are only what Hive knows before it ever reached the plugin site. scopes: where each may run ("user":
// Settings → Plugins; "server": an admin turns it on for a server). name: for the audit log before the manifest is
// loaded. cmds: the /commands it adds ({name: {a: usage, d: description}}), so Hive can say where /roll comes from and
// how to get it while the plugin isn't running here (plCmdMissing). since: permissions a later version added ({perm:
// version}); an update asks for those once (user plugins: the person, plAskNew; server plugins: the admins, splAskNew).
export const PLUGIN_BUILTIN_REG = {
  "pip-companion": { scopes: ["user"], name: "Mini chat window" }, // (was "PiP companion" until 16 Nov 2026; the id stays so installs keep working)
  pip: { scopes: ["user"], name: "Pip" }, // Ivan's pixel companion (ui:overlay)
  dice: { scopes: ["user", "server"], name: "Dice and word count", cmds: { roll: { a: "[dice]", d: "Roll dice for everyone to see" } }, since: { "ui:command": "1.1.0" } },
  games: { scopes: ["user", "server"], name: "Games", cmds: { chess: { a: "[white|black|random]", d: "Start a game of chess" }, fourinarow: { a: "", d: "Start a game of four in a row" }, quiz: { a: "", d: "Make a quiz for this channel" } } },
};
export const PLUGIN_BUILTIN = Object.keys(PLUGIN_BUILTIN_REG); // (kept in step with PLUGIN_BUILTIN_REG by plRegUse)
// ids of plugins hosted with Hive that a plugin from a link or a file may never take, also before the plugin list has
// loaded (otherwise a squatter installed early would later be started by the gallery's "Turn on for me" as if it were ours)
const PLUGIN_RESERVED = ["ai-helper", "voice-transcripts", "pip-companion", "pip", "dice"];
export const plReservedId = (id) => PLUGIN_BUILTIN.includes(id) || PLUGIN_RESERVED.includes(id);
export const PLUGIN_SRV = "hive-plugin-srv", PLUGIN_SDATA = "hive-plugin-sdata-";
export const PLUGIN_SANDBOX = "plugins/sandbox.txt"; // fetched once as text, then each frame's srcdoc. Never an .html file: opened
// as a page on this site it would run with Hive's origin (its runtime also refuses to start anywhere but a sandboxed srcdoc)
// The runtime inline in sandbox.txt, by its hashes (LF and CRLF), and the plugins' code as blob: URLs.
// A srcdoc frame keeps this page's policy too, so index.html's script-src lists the same (the frames
// get the intersection: these, nothing else). plugins/tests/check-sandbox.mjs keeps the hashes right.
export const PLUGIN_SCRIPTS = "'sha256-O/cyr6xlenbQo0BMep8GrNMohbSwNb4VjreoZXEA798=' 'sha256-W5U4zWjUoYJzaeoaOM089zxfyYrQAZ+x75wpd5aRjrE=' blob:";
// sandbox.txt's own policy, set again on the iframe (csp=, Chrome's embedded enforcement)
export const PLUGIN_CSP = "default-src 'none'; script-src " + PLUGIN_SCRIPTS + "; style-src 'unsafe-inline'; img-src data: blob:; media-src 'none'; font-src 'none'; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; manifest-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
export const PLUGIN_ALLOW = "camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'; usb 'none'; fullscreen 'none'";
export const PLUGIN_MAX_CODE = 512 * 1024, PLUGIN_MAX_MANIFEST = 16 * 1024, PLUGIN_MAX_DATA = 256 * 1024, PLUGIN_MAX_MSG = 64 * 1024;
export const AI_MAX_IN = 48000; // ai.generate: characters of system + prompt / messages in one request (see "AI for plugins")
// risk: 0 harmless, 1 sees some of your things, 2 can read a lot or act as you (off by default for plugins not from Hive)
export const PLUGIN_PERMS = {
  "messages:read:current": { risk: 1, label: "Read the channel you have open", desc: "Messages, names and times in the channel or DM you are looking at, while it is open. Not other channels, not files, not view-once messages." },
  "messages:read:all": { risk: 2, label: "Read new messages everywhere", desc: "Every new message in every server and DM you're in, as it arrives (not older history)." },
  "messages:send": { risk: 2, label: "Send messages as you", desc: "Post text in the channel you have open, under your name. Hive shows you each message first and asks, unless you turn that off." },
  "presence:read": { risk: 1, label: "See who's online", desc: "The names of the people online in the server you have open." },
  "ui:message": { risk: 1, label: "Add entries to the message menu", desc: "When you pick one of its entries on a message, the plugin gets that one message." },
  "ui:note": { risk: 0, label: "Show notes under messages", desc: "Small text under a message, only on this device and only for you, marked with the plugin's name (for example a translation). Never posted or saved on the server; gone when you reload." },
  "ui:command": { risk: 1, label: "Add slash commands", desc: "Its own /commands in the message box. When you send one, the plugin gets what you typed after it and may answer once: a dice roll that Hive makes and posts as you, or a notice only you see." },
  "game:play": { risk: 1, label: "Start games and play in them", desc: "Posts a game card as you when you start a game, and your moves in the game you have open, only right after you click or type something of the plugin's. It sees that one game: who plays and their moves, no messages." },
  "ui:composer": { risk: 1, label: "Add entries to the message box", desc: "When you pick one of its entries, the plugin sees what you've typed and may put text in the box. You still press Send." },
  "ui:panel": { risk: 0, label: "Show a panel", desc: "A small floating window inside Hive, marked with the plugin's name." },
  "ui:pip": { risk: 0, label: "Show a floating window", desc: "A picture-in-picture window that stays on top of other apps (or a panel inside Hive where the browser can't), marked with the plugin's name." },
  "notifications": { risk: 0, label: "Show notices", desc: "Short notices with the plugin's name on them, also as system notifications when Hive may show those." },
  "storage": { risk: 0, label: "Keep its own data on this device", desc: "Up to 256 KB for this plugin only, deleted when you remove it." },
  "ui:banner": { risk: 0, label: "Show a bar above the messages", desc: "A small bar with its name above the messages of the channel you have open (it goes when you switch), and entries in the channel menu." },
  "ui:overlay": { risk: 0, label: "Draw on top of the chat", desc: "Its own small pictures over the messages of the channel you have open, never over the message box, menus, dialogs or Settings. It only gets clicks on itself, never what's under it. You can hide it (its menu, or Settings → Plugins)." },
  "activity:read": { risk: 1, label: "Know when things happen", desc: "That you sent a message, that one arrived here or for you, that someone is typing, that you are typing or away, that a message couldn't be sent. Never the text, names or channels. It may give Hive a few words to watch for in your message box, and hears only that one came up." },
  // (voice transcripts) Hive does the listening, with the browser's on-device speech recognition only; the plugin never gets the audio or the text
  "voice:transcribe": { risk: 1, label: "Transcribe voice messages on this device", desc: "Adds a Transcript button to voice messages. When you press it, your browser's own speech recognition writes the voice message down on this device: the audio never leaves it, nothing is saved, and the plugin never hears the audio or sees the text. Only in browsers that can do this on the device (Chrome 139 or newer on a computer)." },
  "voice:attach": { risk: 1, label: "Send transcripts with your voice messages", desc: "While you record, your browser writes down what you say, on this device. You see the text before you send and can correct or remove it; it goes with the voice message, encrypted like the message. The plugin never sees it." },
  "ai:generate": { risk: 2, label: "Use your AI key", desc: "Sends text it chooses to your AI provider with your own key (Settings → AI keys) and gets the answer: what you type for it, and the messages it may read here if you allowed that. Only where the channel allows the AI helper, never in user-only channels. It never sees the key." },
};
Object.setPrototypeOf(PLUGIN_PERMS, null); // lookups with names from rows ("constructor", "__proto__") find nothing
// (permissions, Android-style; PLUGINS.md "Permissions") per permission: its icon, what the runtime question says ("Allow
// AI helper to <ask>?", {here} = the open channel), whether it can be "only while its window is open" (inUse: things a
// plugin reads or does as you), and whether a use counts for the privacy dot and the recent-use log (sens)
export const PL_PERM_UI = {
  "messages:read:current": { ico: "chat", ask: "read the messages in {here}", inUse: true, sens: true },
  "messages:read:all": { ico: "inbox", ask: "read new messages everywhere you are", inUse: true, sens: true },
  "messages:send": { ico: "send", ask: "send messages as you in {here}", inUse: true, sens: true },
  "presence:read": { ico: "users", ask: "see who's online in {server}", inUse: true, sens: true },
  "ui:message": { ico: "more", ask: "add entries to your message menu" },
  "ui:note": { ico: "globe", ask: "show notes under messages" }, // (ui:note)
  "ui:command": { ico: "keyboard", ask: "add slash commands to your message box" },
  "game:play": { ico: "puzzle", ask: "start games and play moves as you in {here}" }, // (games)
  "ui:composer": { ico: "edit", ask: "add entries to your message box" },
  "ui:panel": { ico: "list", ask: "show a panel" },
  "ui:pip": { ico: "pip", ask: "open a floating window", sens: true },
  "notifications": { ico: "bell", ask: "show you notices" },
  "storage": { ico: "archive", ask: "keep its own data on this device" },
  "ui:banner": { ico: "megaphone", ask: "show a bar above the messages" },
  "ai:generate": { ico: "sparkle", ask: "use your AI key in {here}", inUse: true, sens: true },
  "voice:transcribe": { ico: "mic", ask: "transcribe voice messages on this device", sens: true }, // (voice transcripts)
  "voice:attach": { ico: "mic", ask: "write down your voice messages on this device and send the text with them", sens: true },
  // (ui:overlay) drawing alone isn't a use the dot is for; it has no window, so no "only while its window is open"
  "ui:overlay": { ico: "image", ask: "draw on top of the chat" },
  // (activity:read) logged and shown by the dot when Hive's thinking watch tells it about your message box
  "activity:read": { ico: "eye", ask: "know when things happen in Hive (never what anyone writes)", sens: true },
};
Object.setPrototypeOf(PL_PERM_UI, null); // lookups with names from rows ("constructor", "__proto__") find nothing
// the four states of an optional permission (and of a careful one in a server plugin): allow, open (only while its panel
// or floating window is open), ask (not until it asks and you say yes; "Allow this time" lasts until it stops), deny
export const PL_STATES = { allow: "Allowed", open: "Only while its window is open", ask: "Ask every time", deny: "Denied" };
// what no plugin can ever get, whatever anyone allows: not permissions, so never a switch (PLUGINS.md "Never available")
export const PL_NEVER = [
  ["Your keys and secrets", "The identity's private keys, server keys and secrets, invite links, write and manage tokens."],
  ["Your account", "The account's session token, vault key, password and recovery code."],
  ["Raw data", "Database rows, server and room ids, other plugins' data, Hive's page, storage and cookies."],
  ["The network", "No plugin frame can download or upload anything (its AI requests go through Hive, with your key kept in Hive)."],
  ["Other servers (server plugins)", "A server plugin only ever sees its own server: never your other servers, DMs, Home or your account."],
  ["Your AI key (server plugins)", "Only plugins you add yourself may use your AI key."],
];
export const PL = {
  reg: null,              // the stored registry
  run: new Map(),         // id → running plugin {rec, man, code, frames: Set, actions: Map, bucket, ...}
  built: new Map(),       // id → {man, code, hash, err} of the built-in ones, fetched at start
  stopped: new Map(),     // id → why it was stopped this session (flooding, navigated away...)
  ctx: "", pres: "",      // the last channel key and presence list told to plugins
  viewT: 0, presT: 0,
  pipOwner: null,         // the plugin whose window is the page's one Document PiP window
  sandbox: "",            // plugins/sandbox.txt, every frame's srcdoc
  sandboxP: null, sandboxErr: "",
  loading: new Map(),     // id → promise of plLoadBuiltin
  srv: null,              // "hive-plugin-srv": my choices about server plugins
  testSrv: new Set(),     // demo tests only: ids that count as server plugins
  ready: false, splT: 0,
  regx: { src: "", at: 0, ok: true, err: "", list: null }, // the plugin list ("plugin source"): where from, when checked, what failed
  regP: null, checkP: null, slashT: 0,
  seq: 0,
  notes: new Map(),       // (ui:note) "<server id>|<message id>" → the plugins' notes under that message (memory only)
};
// Every tab of this browser has the whole list in its memory. Only what was changed in this tab since it last read or saved it goes
// into what is kept now, or a plugin that was removed, turned off or denied something in another tab would be as it was before
const plHad = new Map(); // key: the list as this tab had it then
export const plRead = (key, v) => { plHad.set(key, JSON.stringify(v)); return v; };
export function plWrite(key, v) {
  const had = plHad.get(key), kept = store.get(key), mine = JSON.stringify(v);
  const text = had && kept && kept !== had ? JSON.stringify(plMerged(JSON.parse(had), JSON.parse(mine), store.json(key, {}))) : mine;
  store.set(key, text);
  if (store.get(key) === text) plHad.set(key, mine); // (not while the storage is full: it goes in with the next one)
}
function plMerged(had, mine, now) {
  const out = mergeSettings(had, mine, now);
  // a plugin removed there may still run here, and be denied something or updated: it stays removed (added anew here, it has another time)
  for (const [id, r] of Object.entries(out.list || {})) if (hasOwn(had.list, id) && !hasOwn(now.list, id) && (had.list[id] || {}).at === (r || {}).at) delete out.list[id];
  return out;
}
export const plReg = () => {
  if (PL.reg) return PL.reg;
  const r = store.json(PLUGIN_KEY, null);
  PL.reg = plRead(PLUGIN_KEY, r && typeof r === "object" && r.list && typeof r.list === "object" ? { v: Number(r.v) || 1, dev: r.dev === true, auto: r.auto !== false, list: r.list } : { v: 2, dev: false, auto: true, list: {} });
  // v2 (the plugin store): Settings → Plugins lists only what I installed; plugins hosted with Hive are found in Browse
  // plugins. A record of one of them that was never turned on (no code pinned, nothing allowed, off) goes; anything I
  // turned on at some point stays, on or off, with what I allowed.
  if (PL.reg.v < 2) {
    for (const [id, rec] of Object.entries(PL.reg.list)) {
      if (rec && rec.src === "builtin" && rec.on !== true && typeof rec.code !== "string" && !(Array.isArray(rec.granted) && rec.granted.length)) delete PL.reg.list[id];
    }
    PL.reg.v = 2;
    plSave();
  }
  return PL.reg;
};
export function plSave() { plWrite(PLUGIN_KEY, plReg()); }
// a refusal for a plugin: code (PLUGINS.md's list) and, optionally, a plain sentence it may show (msg, the Error's message)
export const plErr = (code, msg = "") => Object.assign(new Error(code), { plCode: code, plMsg: msg ? plLine(msg, 300) : "" });
// what a running instance may do right now: a user plugin what the person ticked; a server plugin what the server
// allows AND I allowed, and nothing at all while its server isn't the one open (checked live, so a revoke or a
// switch counts at once, before the instance is stopped)
// (permissions, Android-style) What it holds now comes from plCfg(r), one {p, req, st} per permission it declares:
// st "allow" counts; "open" only while one of its windows (panel, floating window) is open; "ask" only after a yes to
// its runtime question ("Only this time": r.once, until it stops); "deny" / "off" (a required one turned off before
// required existed) never.
export const plPermsOf = (r) => !r ? [] : plCfg(r).filter((x) => x.st === "allow" || (x.st === "open" && plOpenNow(r)) || (x.st === "ask" && r.once && r.once.has(x.p))).map((x) => x.p);
export const plGranted = (r, perm) => plPermsOf(r).includes(perm);
const plOpenNow = (r) => !!(r && (r.pip || r.panel));
// required (manifest "permissions") and optional ("optionalPermissions", API 1 since 16 Nov 2026) permissions
export const plOptOf = (man) => (man && Array.isArray(man.optional) ? man.optional : []);
export const plDeclared = (man) => (man ? [...(man.permissions || []), ...plOptOf(man)] : []);
export const plIsOpt = (man, p) => plOptOf(man).includes(p);
export const plStateOk = (p, st) => typeof st === "string" && hasOwn(PL_STATES, st) && (st !== "open" || !!(PL_PERM_UI[p] && PL_PERM_UI[p].inUse));
// a user plugin's setting for p. Required: allowed (on while the plugin is on), or "off" for a record from before
// required existed in which it was unticked (kept as it was: migration). Optional: rec.states, else from rec.granted
// (an install from before: what was granted is Allowed), else "ask".
export function plRecState(rec, man, p) {
  const g = Array.isArray(rec.granted) && rec.granted.includes(p);
  if (!plIsOpt(man, p)) return g ? "allow" : "off";
  const st = rec.states && typeof rec.states === "object" && hasOwn(rec.states, p) ? rec.states[p] : null;
  return plStateOk(p, st) ? st : g ? "allow" : "ask";
}
// r's permissions as the person set them (a server plugin: nothing while its server isn't the open one)
export function plCfg(r) {
  if (r.sid) return splHere(r) ? splCfg(S.servers.get(r.sid), r.man.id, r.man) : [];
  return plDeclared(r.man).filter((p) => hasOwn(PLUGIN_PERMS, p)).map((p) => ({ p, req: !plIsOpt(r.man, p), st: plRecState(r.rec, r.man, p) }));
}
export const plCanRead = (r) => plGranted(r, "messages:read:current") || plGranted(r, "messages:read:all");
// control characters (but tab and newline) and bidi overrides out of text that goes into Hive's own UI or messages
// Invisible characters out too: zero-width spaces, soft hyphens, fillers, word joiners and tags could carry a hidden
// message inside text I'm asked to send ("ok, see you at 9" holding a stolen key). What real writing needs stays, but
// only where it means something: ZWNJ/ZWJ between letters (Persian, Indic) or ZWJ between emoji, one variation selector
// after a character (emoji and text style, Mongolian, CJK variants), single direction marks, tags only in a flag.
export const plText = (v, max) => String(v ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
  .replace(/[\u00ad\u034f\u115f\u1160\u17b4\u17b5\u200b\u2060-\u2064\u206a-\u206f\u3164\ufeff\uffa0\u{e0001}]/gu, "")
  .replace(/[\u200c\u200d]{2,}/g, (x) => x[0])
  .replace(/(?<![\p{L}\p{M}\p{Extended_Pictographic}\u{1f3fb}-\u{1f3ff}\ufe0f])[\u200c\u200d]|\u200c(?![\p{L}\p{M}])|\u200d(?![\p{L}\p{M}\p{Extended_Pictographic}])/gu, "")
  .replace(/([\u180b-\u180f\ufe00-\ufe0f\u{e0100}-\u{e01ef}])[\u180b-\u180f\ufe00-\ufe0f\u{e0100}-\u{e01ef}]+/gu, "$1")
  .replace(/(^|\s)[\u180b-\u180f\ufe00-\ufe0f\u{e0100}-\u{e01ef}]+/gu, "$1")
  .replace(/[\u200e\u200f\u061c]{2,}/g, (x) => x[0])
  .replace(/(?<!\u{1f3f4}[\u{e0020}-\u{e007e}]*)[\u{e0000}-\u{e007f}]/gu, "").slice(0, max);
export const plLine = (v, max) => plText(v, max).replace(/\s+/g, " ").trim();
