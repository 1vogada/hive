import { isBotIn, P, permsIn } from "../shared/governance.js";
import { BOT_ABL, BOT_CMD, BOT_RATE, botCfgNorm, botCmdWhy, botObj, botWhy, botWordOf } from "../shared/bots.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { authAt, iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { openServerSettings } from "../server/settings-dialog.js";
import { aiBots, chanAi } from "../server/ai-modes.js";
import { dispName, srvName } from "../people/profiles.js";
import { cur } from "../render/render.js";
import { scheduleRender } from "../render/log.js";
import { curThread, T } from "../threads/rules.js";
import { scheduleThreadRender } from "../threads/panel.js";

// ---------- bot settings: what each bot may do, and which of its commands members can use ----------
// Server settings → Bots (srvBots; docs/bots.md). The rules (botCfgWhy, botWhy, botCmdWhy, …) are in src/shared/bots.js,
// which the MCP server runs too; here: the page's lists, enforcing on receipt, the bots in a channel. One signed settings
// event per bot, replayed like every setting:
//   {k:"bot-config", uid, on, abilities: {name: true|false}, commands: {name: {on, channels: [channel ids] | null}},
//    channels: [channel ids] | null, rate: 1–60, word?: "claude"}
//   uid: a bot (isBotIn: it says it's one, or it was marked). Each event replaces that bot's whole settings.
//   on: false = paused. channels: where it's active (null: every channel whose AI mode lets bots in). rate: at most
//   this many of its messages a minute in one channel. word: what members type for its commands (/claude …; without
//   it: from its name, botWordOf). Abilities and commands: BOT_ABL / BOT_CMD (defaults); names this Hive doesn't know
//   are ignored, missing ones get their default.
//   Who may: Manage server (the owner and Administrators have it), for a bot below their own top role (the owner: any
//   bot), never a bot (not even for itself). Owned servers only, never DMs. LOCKED + AUTH kind: judged as of each row
//   (authAt), so what a bot posted before a pause stays. A forged or unauthorized event is ignored by every app and
//   listed in the audit log's ignored list.
//   No event for a bot: "not set up": only its roles and the AI modes limit it (as before this setting existed).
// How it's enforced:
//   - Every app of this version, on receipt (gateEvent → botWhy, the state as of the row): a bot's reactions, poll
//     votes, edits, deletes, issue statuses, archives and thread events its settings don't allow are ignored. Its
//     messages that aren't allowed (paused, not active in that channel, Post off, in a thread without Threads, files
//     without Send files, over its rate) are folded ("1 message from Claude hidden · Show": botFold), never notify and
//     never count as unread. Without "Ping @everyone" its @everyone / @here / role mentions ping nobody.
//     The rate is counted per channel over the messages this device has loaded (best effort: two devices with different
//     history loaded can disagree at the edge of a page).
//   - mcp/hive-mcp.mjs and tools/claude-bot.mjs read the same settings and refuse what isn't allowed, with the reason,
//     including what no app can see: reading history, opening attachments, disappearing messages, and which commands
//     it answers.
//   - It's a policy, not encryption: a bot in an AI + users channel has that channel's key whatever its settings say.
//     A modified bot can ignore them; every app still drops what it posts against them, but nobody can stop it reading.
//     Who can read a channel at all is the AI mode's job (user only = no key for any bot).

// --- what the settings page lists. at: how it's enforced ("app": every Hive app ignores or folds it; "bot": only the
// bot's own tools refuse it, apps can't see it happen)
export const BOT_ABL_INFO = [
  { k: "read", group: "Reading", ico: "eye", label: "Read the channel", short: "read", at: "bot", desc: "Read earlier messages for context, search them and sum them up.",
    more: "Off: it only sees the one message it answers. It still gets new messages in its channels (that's how it notices them)." },
  { k: "files", group: "Reading", ico: "attach", label: "Open attachments", short: "open files", at: "bot", desc: "Download and read files and pictures people send.", risk: "The files go to the bot's AI provider." },
  { k: "post", group: "Writing", ico: "send", label: "Post messages", short: "post", at: "app", desc: "Answer and post in its channels. Off: whatever it posts is folded away." },
  { k: "react", group: "Writing", ico: "smile", label: "React", short: "react", at: "app", desc: "Add emoji reactions and vote in polls." },
  { k: "edit", group: "Writing", ico: "edit", label: "Edit and delete its own messages", short: "edit its messages", at: "app", desc: "Fix or take back what it posted." },
  { k: "threads", group: "Writing", ico: "thread", label: "Post in threads", short: "threads", at: "app", desc: "Start threads and post in them.", more: "Hive's MCP server and the Claude bot can't post in threads yet; this is for other bot programs." },
  { k: "attach", group: "Writing", ico: "upload", label: "Send files", short: "send files", at: "app", desc: "Attach files and pictures to its messages.", more: "Hive's MCP server and the Claude bot can't send files yet; this is for other bot programs." },
  { k: "disappear", group: "Writing", ico: "timer", label: "Send disappearing messages", short: "disappearing messages", at: "bot", desc: "Give its own messages a timer. A channel's own timer applies to everyone anyway." },
  { k: "everyone", group: "Writing", ico: "megaphone", label: "Ping @everyone, @here and roles", short: "ping everyone", at: "app", desc: "Its @everyone, @here and role mentions notify people (it also needs Mention @everyone).", risk: "One message can notify the whole server." },
  { k: "issues", group: "Issues (moderation)", ico: "issue", label: "Change issue statuses", short: "issue statuses", at: "app", desc: "Set issues to open, in progress, done or won't fix, with its own rights in issue mode.", risk: "With Manage messages it can close anyone's issue." },
  { k: "archive", group: "Issues (moderation)", ico: "archive", label: "Archive issues", short: "archive issues", at: "app", desc: "Move done issues out of the issue list (they stay in the channel).", risk: "Archived issues leave the main view for everyone." },
  // management (bot approvals): what it may ask for; each request waits for a person unless "Apply without approval" is on
  { k: "channels", group: "Management (risky)", ico: "hash", label: "Manage channels", short: "ask to manage channels", at: "app", desc: "Ask to create, rename, move and delete channels and categories, set topics and slowmode, and a role's permissions in a channel.", risk: "A request it gets approved can delete channels or hide them from people.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Manage channels, unless \"Apply without approval\" below is on." },
  { k: "roles", group: "Management (risky)", ico: "tag", label: "Manage roles", short: "ask to manage roles", at: "app", desc: "Ask to create, edit and delete roles (name, colour, permissions) and to give members roles or take them away.", risk: "Roles decide who may do what: an approved request can hand out permissions.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Manage roles, unless \"Apply without approval\" below is on." },
  { k: "moderate", group: "Management (risky)", ico: "hammer", label: "Moderate members", short: "ask to moderate", at: "app", desc: "Ask to time out, kick, ban and unban members.", risk: "An approved request removes people from the server.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Timeout members, Kick members or Ban members, unless \"Apply without approval\" below is on." },
  { k: "server", group: "Management (risky)", ico: "gear", label: "Manage server settings", short: "ask to change server settings", at: "app", desc: "Ask to rename the server, change its description, view-once mode, message receipts, edit history and the welcome screen.", risk: "Server settings change what everyone sees: an approved request can turn on view-once mode or edit history.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Manage server, unless \"Apply without approval\" below is on. Edit history always waits for a person, with its privacy warning." },
  { k: "invites", group: "Management (risky)", ico: "link", label: "Create invites", short: "ask for invites", at: "app", desc: "Ask for invite links (how long they work, how many people) and to revoke them. Once one is approved, the bot gets the link.", risk: "Whoever gets an invite link can join the server.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Create invite, unless \"Apply without approval\" below is on." },
];
// the Claude bot's commands (tools/claude-bot.mjs). use(w, n): how to call it; ex: an example; needs: the ability it uses
export const BOT_CMD_INFO = [
  { k: "mention", ico: "at", use: (w, n) => `@${n} <question>`, desc: "Answers when someone @mentions it.", ex: (w, n) => `@${n} what's a good name for a channel about recipes?`, needs: "post" },
  { k: "reply", ico: "reply", use: () => "↩ Reply to its message", desc: "Answers replies to its own messages, so a conversation can go on.", ex: () => "(a reply to the bot) and in Dutch?", needs: "post" },
  { k: "every", ico: "chat", use: () => "", desc: "Answers every message in the channels its own config file names. Off: never.", more: "The setting is called everyMessage there, and works in open channels and channels that were open.", ex: () => "", needs: "post" },
  { k: "ask", ico: "bot", slash: true, use: (w) => `/${w} ask <question>`, desc: "The same as an @mention.", ex: (w) => `/${w} ask how do I make a poll?`, needs: "post" },
  { k: "summarize", ico: "list", slash: true, use: (w) => `/${w} summarize [n]`, desc: "Sums up the last n messages here (30 if left out, at most 100).", ex: (w) => `/${w} summarize 50`, needs: "read" },
  { k: "tldr", ico: "file-text", slash: true, use: (w) => `/${w} tldr`, desc: "Sent as a reply: a short TL;DR of that one message.", ex: (w) => `(reply to a long message) /${w} tldr`, needs: "read" },
  { k: "translate", ico: "globe", slash: true, use: (w) => `/${w} translate <language> [text]`, desc: "Translates the text, or the message you reply to.", ex: (w) => `/${w} translate Dutch good morning everyone`, needs: "post" },
  { k: "issues", ico: "issue", slash: true, use: (w) => `/${w} issues [status]`, desc: "Lists the issues of an issue-mode channel (open ones, or open / doing / done / wontfix). No AI involved.", ex: (w) => `/${w} issues doing`, needs: "read" },
  { k: "help", ico: "info", slash: true, use: (w) => `/${w} help`, desc: "Lists the commands that work in this channel.", ex: (w) => `/${w} help`, needs: "post" },
];
// the abilities to ask for changes: each request waits for a person, unless the bot may go ahead by itself (direct)
export const BOT_ASKS = "Management (risky)"; // (this name also stands in what the MCP server answers: mcp/lib/manage.mjs)
export const botAsks = (c) => BOT_ABL_INFO.some((x) => x.group === BOT_ASKS && c.abl[x.k]);
export const BOT_AT = { app: "Every Hive app checks this: what it does against it is ignored or folded away.", bot: "Only the bot's own tools check this (Hive's MCP server and the Claude bot): no app can see a bot read or open something." };
export const botCfgOf = (s, uid) => (s && s.g && s.g.botCfg ? s.g.botCfg.get(uid) || null : null);
export const botWordFor = (s, uid) => { const c = botCfgOf(s, uid); return (c && c.word) || botWordOf((s.g.roster.get(uid) || {}).name); };
export function botDefaults() { return { on: true, abl: { ...BOT_ABL }, cmd: Object.fromEntries(Object.keys(BOT_CMD).map((k) => [k, { on: BOT_CMD[k], ch: null }])), ch: null, rate: BOT_RATE, word: null, direct: false }; }
export const botClone = (c) => ({ on: c.on, abl: { ...c.abl }, cmd: Object.fromEntries(Object.entries(c.cmd).map(([k, v]) => [k, { on: v.on, ch: v.ch ? [...v.ch] : null }])), ch: c.ch ? [...c.ch] : null, rate: c.rate, word: c.word || null, direct: !!c.direct });
export function botEvent(uid, d) {
  return { k: "bot-config", uid, on: d.on, abilities: { ...d.abl }, commands: Object.fromEntries(Object.entries(d.cmd).map(([k, v]) => [k, { on: v.on, channels: v.ch }])), channels: d.ch, rate: d.rate, ...(d.word ? { word: d.word } : {}), ...(d.direct ? { direct: true } : {}) }; // direct: Apply without approval (bot approvals)
}
export const botSame = (a, b) => JSON.stringify(botEvent("", a)) === JSON.stringify(botEvent("", b));
// c with what was changed between was and d put into it: someone else may have changed other things of this bot meanwhile. On or
// off is never part of that: Active works at once, on its own
export function botPut(c, was, d) {
  const out = botClone(c), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // (channels: null is everywhere. Of a list it is what was added and what was taken out)
  const chans = (c, was, d) => (same(was, d) ? c : !c || !was || !d ? d : [...c.filter((id) => d.includes(id) || !was.includes(id)), ...d.filter((id) => !was.includes(id) && !c.includes(id))]);
  for (const k of Object.keys(d.abl)) if (d.abl[k] !== was.abl[k]) out.abl[k] = d.abl[k];
  for (const [k, x] of Object.entries(d.cmd)) out.cmd[k] = { on: x.on !== was.cmd[k].on ? x.on : out.cmd[k].on, ch: chans(out.cmd[k].ch, was.cmd[k].ch, x.ch) };
  for (const k of ["rate", "word", "direct"]) if (d[k] !== was[k]) out[k] = d[k];
  return { ...out, ch: chans(out.ch, was.ch, d.ch) };
}
// "Claude can: read, post, react · Commands: @mention, replies, /claude ask, /claude summarize"
export function botSummary(d, word, name, s = null) {
  if (!d.on) return `${name} is paused: it does nothing here.`;
  const can = BOT_ABL_INFO.filter((x) => d.abl[x.k]).map((x) => x.short);
  const cmds = BOT_CMD_INFO.filter((x) => d.cmd[x.k] && d.cmd[x.k].on).map((x) => (x.k === "mention" ? "@mention" : x.k === "reply" ? "replies" : x.k === "every" ? "every message" : `/${word} ${x.k}`));
  const where = d.ch ? ` · in ${d.ch.length === 1 && s && s.channels.get(d.ch[0]) ? "#" + s.channels.get(d.ch[0]).name : d.ch.length + " channels"}` : "";
  const direct = d.direct && botAsks(d) ? " · applies management changes WITHOUT approval" : "";
  return `${name} can: ${can.join(", ") || "nothing"} · Commands: ${cmds.join(", ") || "none"}${where} · at most ${d.rate} a minute per channel${direct}`;
}
// the audit log's line
export function botCfgDesc(s, m) {
  const name = nameOf(s, m.uid);
  if (!botObj(m.abilities) || !botObj(m.commands)) return `changed the bot settings of ${name}`;
  const d = botCfgNorm(m), old = botCfgOf(s, m.uid);
  if (!d.on) return `paused the bot ${name}`;
  return `${old && !old.on ? "resumed" : "set"} the bot ${name}: ${botSummary(d, d.word || botWordOf(name), name, s).replace(name + " can: ", "can ")}`;
}
export const botOffText = (why) => "Hidden by this server's bot settings: " + (why === "paused" ? "the bot is paused" : why) + ".";

// --- on receipt: handleRowInner / handleThreadRow, after govMsg. gate.bot (gateEvent): the settings as of the row
// don't allow it; else the rate: more of its messages in the minute before this one, in this channel or thread, than
// its settings allow
export function botMsgMark(s, box, row, msg, gate) {
  if (gate.bot) { msg.botOff = gate.bot; return; }
  if (!msg.v || !gate.sec) return;
  const a = authAt(s, Number(row.id)), c = a.botCfg && isBotIn(a, msg.s) ? a.botCfg.get(msg.s) : null;
  if (!c) return;
  const t = Date.parse(msg.at), from = t - 60e3;
  let n = 0;
  for (let i = box.rows.length - 1; i >= 0; i--) {
    const x = box.rows[i], xt = Date.parse(x.at);
    if (xt > t) continue;
    if (xt <= from) break;
    if (x.s === msg.s && x.id !== msg.id && !x.botOff && !x.local) n++;
  }
  if (n >= c.rate) msg.botOff = `over its limit of ${c.rate} message${c.rate === 1 ? "" : "s"} a minute here`;
}
// appendMessage's hook: a run of one bot's folded messages is one line; "Show" opens that run
export function botFold(s, m, log) {
  const who = dispName(s, m.s, m.n), k = log._botf;
  const line = (n) => `${n} message${n === 1 ? "" : "s"} from ${who} hidden`;
  if (k && k.uid === m.s && log.lastElementChild === k.el) { k.list.push(m); k.txt.textContent = line(k.list.length); return true; }
  const list = [m], txt = mkEl("span", { text: line(1) });
  const el = mkEl("div", { class: "msg blocked-msg bot-fold", "data-fold": m.id, title: botOffText(m.botOff) }, mkEl("span", { class: "blk-ico", ico: "bot" }), txt,
    mkEl("span", { class: "bot-fold-why", text: "· " + (m.botOff === "paused" ? "paused by the server's bot settings" : "not allowed by the server's bot settings") }),
    mkEl("button", { type: "button", class: "linkish", text: "Show", onclick: () => { for (const x of list) x.botShow = true; if (m.th) scheduleThreadRender(); else scheduleRender(); } }));
  log.append(el);
  log._botf = { uid: m.s, el, txt, list };
  log._last = null;
  return true;
}

// --- the message box: each bot's commands, with Tab completion (slashAll). Only in a channel's own box (the Claude bot
// can't post in threads), where the bot is active, may post and can see the channel, and only the commands that are on
// there. The text goes out as typed ("/claude summarize 20"): the bot reads it like any message.
// The Claude bot's own admin commands (tools/claude-bot.mjs: the server owner and Administrators; "@Claude status" works the
// same). Offered in the hints only to them. Not switches on the Bots page; its pause is the bot's own per-channel mute, the
// Bots page's Active switch is the server-wide one and wins.
const BOT_ADMIN_CMDS = [["status", "Admins: how the bot is doing here"], ["pause", "Admins: the bot's own mute in this channel (Server settings → Bots pauses it everywhere)"],
  ["resume", "Admins: undo the bot's own pause here"], ["forget", "Admins: it ignores everything said here before this"], ["pardon", "@name · Admins: clear someone's strikes and block"]];
const botAdminOpts = (s) => (s.g.owner === s.me || iCan(s, P.ADMIN) ? BOT_ADMIN_CMDS : []);
export function botSlash(k) {
  if (k !== "main") return [];
  const s = cur(), chId = s && s.current;
  if (!s || s.dm || !s.g || !s.g.secured || !chId || S.home || chanAi(s, chId) === "none") return [];
  const out = [];
  for (const r of aiBots(s)) {
    const word = botWordFor(s, r.uid);
    if (out.some((x) => x.c === word) || botWhy(s.g, r.uid, "msg", chId) || !(permsIn(s.g, r.uid, chId) & P.VIEW_CHANNEL)) continue;
    const subs = BOT_CMD_INFO.filter((x) => x.slash && !botCmdWhy(s.g, r.uid, x.k, chId));
    if (!subs.length) continue;
    const name = srvName(s, r.uid, r.name);
    out.push({ c: word, a: "<command> …", d: `Ask ${name}: ${subs.map((x) => x.k).join(", ")}`, bot: name, uid: r.uid, empty: true,
      tf: (x) => "/" + word + (x ? " " + x : ""),
      args: [{ n: "command", o: subs.map((x) => [x.k, x.use(word, name).replace(/^\/\S+\s+\S+\s*/, "") + (x.use(word, name).match(/^\/\S+\s+\S+\s+\S/) ? " · " : "") + x.desc]).concat(botAdminOpts(s)),
        chk: (v) => { const w = v.toLowerCase(); return Object.prototype.hasOwnProperty.call(BOT_CMD, w) && !subs.some((x) => x.k === w) ? `/${word} ${w} is turned off here (the server's bot settings)` : ""; } },
      { n: "text", rest: true }] });
  }
  return out;
}
// the command words of the bots in box k's server (slashMissingAll)
export const botWords = (k) => { const s = k === "thread" ? T.s : cur(); return s && !s.dm && s.g && s.g.secured ? [...new Set(aiBots(s).map((r) => botWordFor(s, r.uid)))] : []; };
// "/claude" where none of the bot's commands work: why (slashMissing); the text stays in the box
export function botCmdMissing(name, k) {
  const s = k === "thread" ? T.s : cur();
  if (!s || s.dm || !s.g || !s.g.secured) return null;
  const r = aiBots(s).find((b) => botWordFor(s, b.uid) === String(name).toLowerCase());
  if (!r) return null;
  const who = srvName(s, r.uid, r.name), chId = k === "thread" ? (curThread() || {}).chId : s.current;
  const out = (line) => ({ id: null, who, uid: r.uid, ico: "bot", c: name.toLowerCase(), a: "<command> …", d: `Commands of ${who}`, line,
    acts: iCan(s, P.MANAGE_SERVER) ? [{ label: "Bot settings", run: () => openServerSettings(s, "bots", r.uid) }] : [] });
  if (k === "thread") return out(`${who} can't answer in threads: use /${name.toLowerCase()} in the channel itself`);
  if (!chId || chanAi(s, chId) === "none") return out(`This channel is user only: no bot reads it`);
  const w = botWhy(s.g, r.uid, "msg", chId);
  if (w === "paused") return out(`${who} is paused in this server (the server's bot settings)`);
  if (w) return out(`${who} ${w === "not active in this channel" ? "isn't active in this channel" : w} (the server's bot settings)`);
  if (!(permsIn(s.g, r.uid, chId) & P.VIEW_CHANNEL)) return out(`${who} can't see this channel`);
  return out(`Every command of ${who} is turned off here (the server's bot settings)`);
}
