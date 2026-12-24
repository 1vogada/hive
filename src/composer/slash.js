import { toast } from "../core/helpers.js";
import { openGifs } from "../features/gif-picker.js";
import { rpGroupWhy, rpPre, slashRolePicker } from "../server/role-picker.js";
import { scmdSlash } from "../server/commands.js";
import {
  slashUnwarn, slashWarn, slashWarnings, warnMayHere, warnMemberWhy, warnOpts, warnSrv,
} from "../server/warnings.js";
import { botCmdMissing, botSlash, botWords } from "../bots/settings.js";
import { cur } from "../render/render.js";
import { parseDur } from "../features/disappearing.js";
import { LATER_OPTS, laterWhy } from "../features/send-later.js";
import { BOX } from "./boxes.js";
import { MFX_OPTS } from "../features/message-effects.js";
import { openPollDialog } from "../features/polls.js";
import { openChecklistDialog } from "../features/checklists.js";
import { clearChannelFlow, mayClear } from "../channels/clear.js";
import { PLUGIN_BUILTIN, PLUGIN_BUILTIN_REG } from "../plugins/plugins.js";
import { plCmdMissing, plSlash } from "../plugins/commands.js";
import {
  ISS_WORDS, issueSlashOk, issueTarget, openIssueArchive, slashArchive, slashIssue,
} from "../features/issues.js";
import { openTasks } from "../features/tasks.js";
import { openCalendar, openEventDialog } from "../features/events.js";
import { mathsDialog, tableDialog } from "../features/table-maths.js";
import { timeCmd } from "../features/times.js";
import { wbStart } from "../features/whiteboard.js";

// ---- slash commands: "/" at the start of a message. What there is, what can follow each name and what is wrong with it; the
// command runs on send. The list that comes up while one is typed is slash-list.js.
// An entry:
//   c: name · a: what can follow it, in short · d: description · i: its icon · w: words someone may look for it by
//   as: the same as that other command (the list shows one of them)
//   run(k, arg) (gives back false when it couldn't: what was typed is in the box again) | tf(arg) (turns the text into the message) | keep (the
//   send path handles it: silent, important, disappear)
//   only(k): a command only here (elsewhere the text goes out as typed) · show(k): listed only here (still works)
//   pre(k): why it won't work right now, or "" (shown under the usage line, doesn't block: the command says it again)
//   bare: with text after it, it's a normal message · empty: tf runs without text too
//   args: [{n: name, o: values (strings or [value, hint, user id]), strict: must be one of o (or a word chk accepts),
//           rest: the rest of the text, req: required, chk(v, partial, k): why v is wrong ("" if fine; partial: still
//           being typed, so only what can't become valid)}]. args: [] takes nothing. On send, a wrong or missing
//           argument keeps the text in the box and says why (run/tf commands; `keep` ones check on their own).
// only / show / pre are evaluated live each time, so a feature that changes where a command works (issue mode, the AI
// helper's per-channel switch) only sets those on its entry. Plugins add theirs (plSlash, "plugin commands"):
// built-in names always win.
const DIS_OPTS = [["5m", "5 minutes"], ["1h", "1 hour"], ["8h", "8 hours"], ["1d", "1 day"], ["7d", "7 days"]];
const ISS_OPTS = [["open", "Open"], ["doing", "In progress"], ["done", "Done"], ["wontfix", "Won't fix"], ["none", "Not an issue"]];
const disWhy = (v, partial) => (parseDur(v) || (partial && /^\d{0,4}(\.\d{0,2})?[a-z]{0,7}$/i.test(v)) ? "" : `"${v}" isn't a time: 5m, 1h, 8h, 1d or 7d (at most 7 days)`);
const issWhy = (v, partial) => {
  const w = v.toLowerCase().replace(/\s+/g, "-");
  if (Object.prototype.hasOwnProperty.call(ISS_WORDS, w) || (partial && Object.keys(ISS_WORDS).some((x) => x.startsWith(w)))) return "";
  return `Unknown status "${v}": open, doing, done, wontfix or none`;
};
const issPre = (k) => { const s = cur(); return !s || issueTarget(s, s.current) ? "" : "Reply to the issue first (↩ Reply), then send the command"; };
const REST = (n, req = true) => [{ n, rest: true, req }];
export const SLASH = [
  { c: "poll", i: "poll", w: "vote survey question ask", a: "[question]", d: "Create a poll", args: REST("question", false), run: (k, arg) => openPollDialog(k, arg) },
  { c: "event", i: "calendar", w: "plan meeting date party invite", a: "[title]", d: "Plan something with a time: people say if they're coming", args: REST("title", false), run: (k, arg) => openEventDialog(k, arg) },
  { c: "calendar", i: "calendar", w: "events birthdays dates agenda", a: "", d: "Show the calendar: events, your tasks, birthdays", run: () => openCalendar() },
  { c: "tasks", i: "checks", w: "todo assigned work", a: "", d: "Show the tasks people gave you", run: () => openTasks() },
  { c: "checklist", i: "checklist", w: "todo list shopping tick", a: "[title]", d: "Create a checklist everyone here can tick", args: REST("title", false), run: (k, arg) => openChecklistDialog(k, arg) },
  { c: "table", i: "table", w: "grid columns rows", a: "[columns x rows]", d: "Add a table", args: REST("size", false), run: (k, arg) => tableDialog(k, arg) }, // (tables and maths)
  { c: "maths", i: "sigma", w: "math formula equation latex", a: "[formula]", d: "Add a formula", args: REST("formula", false), run: (k, arg) => mathsDialog(k, arg) },
  { c: "whiteboard", i: "easel", w: "draw drawing sketch board paint", a: "", d: "Start a whiteboard to draw on together", run: (k) => wbStart(k) },
  { c: "gif", i: "image", w: "giphy klipy animation picture", a: "<search>", d: "Search for a GIF", args: REST("search", false), run: (k, arg) => openGifs({ k, q: arg }) },
  { c: "giphy", i: "image", as: "gif", a: "<search>", d: "Search for a GIF", args: REST("search", false), run: (k, arg) => openGifs({ k, q: arg }) },
  { c: "me", i: "text", w: "action italics doing", a: "<action>", d: "Say what you're doing, in italics", args: REST("action"), tf: (x) => perLine(x, (l) => "*" + l.replace(/\*/g, "") + "*") },
  { c: "spoiler", i: "eye-off", w: "hide hidden secret", a: "<text>", d: "Hide the message behind a spoiler", args: REST("text"), tf: (x) => perLine(x, (l) => "||" + l.replace(/\|/g, "") + "||") },
  { c: "shrug", i: "smile", w: "face kaomoji", a: "[text]", d: "Adds ¯\\_(ツ)_/¯", args: REST("text", false), tf: (x) => (x ? x + " " : "") + "¯\\_(ツ)_/¯", empty: true },
  { c: "tableflip", i: "smile", w: "face kaomoji angry", a: "[text]", d: "Adds (╯°□°)╯︵ ┻━┻", args: REST("text", false), tf: (x) => (x ? x + " " : "") + "(╯°□°)╯︵ ┻━┻", empty: true },
  { c: "unflip", i: "smile", w: "face kaomoji calm", a: "[text]", d: "Adds ┬─┬ノ( º _ ºノ)", args: REST("text", false), tf: (x) => (x ? x + " " : "") + "┬─┬ノ( º _ ºノ)", empty: true },
  { c: "silent", i: "bell-off", w: "quiet mute without notification", a: "<message>", d: "Send without notifying anyone", args: REST("message"), keep: true },
  { c: "important", i: "megaphone", w: "urgent alert ping notify", a: "<message>", d: "Notify everyone, even if they muted this", args: REST("message"), keep: true },
  { c: "disappear", i: "timer", w: "vanish expire temporary delete", a: "<5m|1h|8h|1d|7d> <message>", d: "Send a message that disappears after that time", keep: true,
    args: [{ n: "time", o: DIS_OPTS, req: true, chk: disWhy }, { n: "message", rest: true, req: true }] },
  { c: "later", i: "alarm", w: "remind reminder schedule scheduled delay", a: "<when> <message>", d: "Send it later: posted now, shown to everyone at that time", keep: true, // (send later)
    args: [{ n: "when", o: LATER_OPTS, req: true, chk: laterWhy }, { n: "message", rest: true, req: true }] },
  { c: "effect", i: "party", w: "confetti fireworks snow animation", a: "<effect> <message>", d: "Send a message with an effect over the chat", keep: true, // (message effects)
    args: [{ n: "effect", o: MFX_OPTS, strict: true, req: true }, { n: "message", rest: true, req: true }] },
  { c: "time", i: "clock", w: "timezone date when hour", a: "<when> [text]", d: "A time everyone sees in their own time zone", tf: (x) => timeCmd(x), // (times)
    args: [{ n: "when", o: LATER_OPTS, req: true, chk: laterWhy }, { n: "text", rest: true, req: false }] },
  { c: "rolepicker", i: "tag", w: "reaction roles choose", a: "[group]", d: "Post a message members click to pick their roles", run: (k, arg) => slashRolePicker(k, arg), pre: () => rpPre(), show: () => !rpPre(), // (role picker)
    args: [{ n: "group", rest: true, req: false, chk: (v, partial) => rpGroupWhy(v, partial) }] },
  // warnings (moderators: Kick, Ban or Timeout members); "!warn …" works the same (warnBang)
  { c: "warn", i: "warn", w: "moderate strike", a: "<@member> [reason]", d: "Warn a member: they're told, and it's kept on their record", run: (k, arg) => slashWarn(k, arg), show: (k) => warnMayHere(k),
    args: [{ n: "@member", req: true, chk: (v, partial, k) => warnMemberWhy(v, partial, k), get o() { return warnOpts(); } }, { n: "reason", rest: true, req: false }] },
  { c: "warnings", i: "list", w: "strikes record", a: "[@member]", d: "List a member's warnings (yours with nothing after it)", run: (k, arg) => slashWarnings(k, arg), show: (k) => !!warnSrv(k) && !warnSrv(k).dm,
    args: [{ n: "@member", rest: true, req: false, chk: (v, partial, k) => warnMemberWhy(v, partial, k), get o() { return warnMayHere() ? warnOpts() : []; } }] },
  { c: "unwarn", i: "undo", w: "strike forgive", a: "<@member> <number|all>", d: "Remove one of a member's warnings (the number /warnings shows), or all", run: (k, arg) => slashUnwarn(k, arg), show: (k) => warnMayHere(k),
    args: [{ n: "@member", req: true, chk: (v, partial, k) => warnMemberWhy(v, partial, k), get o() { return warnOpts(); } }, { n: "which", rest: true, req: true }] },
  { c: "clear", i: "broom", w: "purge wipe delete clean", a: "", d: "Clear every message in this channel, for everyone", args: [], run: (k) => slashClear(k), show: (k) => k === "main" && mayClear(cur(), cur() && cur().current) }, // (clearing a channel)

  // issue mode: only in a channel with issue mode on (`only`: elsewhere they aren't commands, the text goes out as typed)
  { c: "done", i: "iss-done", w: "finish resolve close", a: "", d: "Mark the issue you're replying to as Done", args: [], run: (k) => slashIssue(k, "done"), only: (k, d) => issueSlashOk(k, d), bare: true, pre: issPre },
  { c: "issue", i: "issue", w: "status ticket bug", a: "<open|doing|done|wontfix|none>", d: "Set the status of the issue you're replying to", run: (k, arg) => slashIssue(k, arg), only: (k, d) => issueSlashOk(k, d), pre: issPre,
    args: [{ n: "status", o: ISS_OPTS, strict: true, req: true, chk: issWhy }] },
  { c: "archive", i: "archive", w: "issues clean", a: "done", d: "Archive every Done and Won't fix issue in this channel", run: (k, arg) => slashArchive(k, arg), only: (k, d) => issueSlashOk(k, d),
    args: [{ n: "what", o: [["done", "every Done and Won't fix issue"]], strict: true, req: true }] },
  { c: "archived", i: "archive", w: "issues", a: "", d: "Show this channel's archived issues", args: [], run: () => openIssueArchive(), only: (k, d) => issueSlashOk(k, d), bare: true },
];
function slashClear(k) {
  const s = cur();
  if (k !== "main") return toast("/clear clears a whole channel: use it in the channel's own message box.");
  if (s && s.current) clearChannelFlow(s, s.current);
}
function perLine(x, f) { return x.split("\n").map((l) => (l.trim() ? f(l.trim()) : l)).join("\n"); }
// every command that works in box k right now: Hive's, then the plugins' (a plugin can't take a built-in name)
export function slashAll(k) {
  const own = SLASH.filter((x) => !x.only || x.only(k));
  own.push(...scmdSlash(k).filter((x) => !SLASH.some((y) => y.c === x.c))); // the server's own (custom commands)
  if (k === "split") return own.filter(slashBeside);
  const pl = typeof plSlash === "function" ? plSlash(k).filter((x) => !own.concat(SLASH).some((y) => y.c === x.c)) : [];
  const bots = typeof botSlash === "function" ? botSlash(k).filter((x) => !own.concat(SLASH).some((y) => y.c === x.c) && !pl.some((y) => y.c === x.c)) : []; // a bot's commands (bot settings)
  return own.concat(pl, bots);
}
// the chat beside has those that make a message of what follows them. What opens or changes something needs the main chat (split.js)
const slashBeside = (x) => !!(x.keep || x.tf);
export const slashNotBeside = () => SLASH.filter((x) => !slashBeside(x) && (!x.only || x.only("main", BOX.split.d)));
// text, typed in box k, is one of those: null, or the command
export const slashElse = (text, k) => { const m = k === "split" && SLASH_NAME.exec(text.trim()); return (m && slashNotBeside().find((x) => x.c === m[1].toLowerCase())) || null; };
export const slashFind = (name, k) => slashAll(k).find((x) => x.c === name.toLowerCase()) || null;
// a command a plugin hosted with Hive would add, while that plugin isn't running with it here: why, and how to get it
export const slashMissing = (name, k) => (k === "split" || slashFind(name, k) ? null : (typeof plCmdMissing === "function" && plCmdMissing(name, k)) || (typeof botCmdMissing === "function" && botCmdMissing(name, k)) || null);
// the known plugin commands that start like q but aren't available here (the list shows them, marked); bots' too
export const slashMissingAll = (q, k) => (k === "split" ? [] : [...new Set(PLUGIN_BUILTIN.flatMap((id) => Object.keys(PLUGIN_BUILTIN_REG[id].cmds || {})).concat(typeof botWords === "function" ? botWords(k) : []))]
  .filter((c) => c.startsWith(q)).map((c) => slashMissing(c, k)).filter(Boolean));
// some command (listed here, or a known plugin's) starts like q
export const slashStarts = (q, k) => slashAll(k).some((x) => x.c.startsWith(q) && slashListed(x, k)) || slashMissingAll(q, k).length > 0;
export const slashListed = (x, k) => !x.show || x.show(k);
export const SLASH_NAME = /^\/([a-z][a-z0-9]{0,15})(?=\s|$)/i;
// the usage line's parts: [{text, i (argument index) | -1}]
function slashUsage(cmd) {
  if (!cmd.args) return cmd.a;
  return cmd.args.map((a) => (a.req ? "<" : "[") + a.n + (a.rest ? "…" : "") + (a.req ? ">" : "]")).join(" ");
}
// the arguments after "/name" in text: tokens with where they are, which one the caret is in (caret < 0: none, the
// whole text is done), what's wrong with them
export function slashParse(cmd, text, caret = -1) {
  const head = SLASH_NAME.exec(text)[0].length, spec = cmd.args || [], toks = [];
  let pos = head;
  for (let i = 0; i < 64; i++) {
    const from = pos + /^\s*/.exec(text.slice(pos))[0].length;
    if (from >= text.length) break;
    const sp = spec[i] || null;
    const v = sp && sp.rest ? text.slice(from).replace(/\s+$/, "") : /^\S*/.exec(text.slice(from))[0];
    toks.push({ i, v, from, to: from + v.length, sp });
    pos = from + v.length;
    if (sp && sp.rest) break;
  }
  let cur = caret < 0 ? null : toks.find((t) => caret >= t.from && caret <= t.to) || null;
  if (!cur && caret > head) { const i = toks.filter((t) => t.to < caret).length; cur = { i, v: "", from: caret, to: caret, sp: spec[i] || null, fresh: true }; }
  const errs = [];
  for (const t of toks) {
    if (!t.sp) { if (!cmd.bare) errs.push({ i: t.i, msg: spec.length ? `Too many arguments: /${cmd.c} ${slashUsage(cmd)}` : `/${cmd.c} takes nothing after it` }); break; }
    const partial = t === cur && caret === t.to;
    const why = slashWhy(t.sp, t.v, partial);
    if (why) errs.push({ i: t.i, msg: why });
  }
  return { cmd, head, toks, cur, errs };
}
function slashWhy(sp, v, partial) {
  if (!v) return "";
  if (sp.chk) return sp.chk(v, partial) || "";
  if (!sp.strict) return "";
  const vals = (sp.o || []).map((o) => (Array.isArray(o) ? o[0] : o).toLowerCase()), w = v.toLowerCase();
  if (vals.includes(w) || (partial && vals.some((x) => x.startsWith(w)))) return "";
  return `Unknown ${sp.n} "${v}": ${vals.join(", ")}`;
}
// a finished command's first problem (wrong or missing argument), "" when it can go
function slashProblem(cmd, text) {
  if (!cmd.args) return "";
  const p = slashParse(cmd, text);
  if (p.errs.length) return p.errs[0].msg;
  const miss = cmd.args.find((a, i) => a.req && !p.toks[i]);
  return miss ? `Missing ${miss.n}: /${cmd.c} ${slashUsage(cmd)}` : "";
}
// what a typed command does: {run} | {text, usage} | {err} (wrong arguments: nothing happens, the text stays) | null
// (not a command: send as typed)
export function slashCommand(text, k = "main") {
  const t = String(text || "").trim(), m = t.match(/^\/([a-z][a-z0-9]{0,15})(?:\s+([\s\S]*))?$/i);
  const cmd = m && slashFind(m[1], k);
  if (!cmd && m) { const miss = slashMissing(m[1], k); if (miss) return { err: miss.line, miss }; } // a plugin's command, plugin not running here (plCmdMissing)
  if (!cmd || cmd.keep) return null;
  const arg = (m[2] || "").trim();
  if (cmd.bare && arg) return null; // "/done with the fix" is a message, not the command (issue mode)
  const err = slashProblem(cmd, t);
  if (err) return { err };
  if (cmd.run) return { run: (k) => cmd.run(k, arg) };
  return { text: arg || cmd.empty ? cmd.tf(arg) : "", usage: `Usage: /${cmd.c} ${cmd.a}` };
}
