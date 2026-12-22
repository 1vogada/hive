import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { closeGifs, openGifs } from "../features/gifs.js";
import { rpGroupWhy, rpPre, slashRolePicker } from "../server/role-picker.js";
import { scmdSlash } from "../server/commands.js";
import {
  slashUnwarn, slashWarn, slashWarnings, warnMayHere, warnMemberWhy, warnOpts, warnSrv,
} from "../server/warnings.js";
import { botCmdMissing, botSlash, botWords } from "../bots/settings.js";
import { cur } from "../render/render.js";
import { prefs } from "../settings/prefs.js";
import { parseDur } from "../features/disappearing.js";
import { LATER_OPTS, laterWhy } from "../features/send-later.js";
import { CMP, editingIn, mfEl } from "../chat/extras.js";
import { MFX_OPTS } from "../features/message-effects.js";
import { openPollDialog } from "../features/polls.js";
import { openChecklistDialog } from "../features/checklists.js";
import { clearChannelFlow, mayClear } from "../channels/clear.js";
import { PLUGIN_BUILTIN, PLUGIN_BUILTIN_REG } from "../plugins/plugins.js";
import { plName } from "../plugins/pictures.js";
import { plCmdMissing, plSlash } from "../plugins/commands.js";
import {
  ISS_WORDS, issueSlashOk, issueTarget, openIssueArchive, slashArchive, slashIssue,
} from "../features/issues.js";
import { openTasks } from "../features/tasks.js";
import { openCalendar, openEventDialog } from "../features/events.js";
import { mathsDialog, tableDialog } from "../features/table-maths.js";
import { timeCmd } from "../features/times.js";
import { wbStart } from "../features/whiteboard.js";

// ---- 7. slash commands: "/" at the start opens a list; Tab/Enter picks, the command runs on send.
// After the name, its arguments, Minecraft style: the usage line with the argument being typed highlighted, the values
// it can take (Tab completes the highlighted one and moves to the next argument, Shift+Tab / ↑↓ cycle, Esc closes) and,
// in red before sending, what's wrong ("Unknown status"). With no values to offer, Tab moves focus as usual.
// An entry:
//   c: name · a: what the list shows after it · d: description
//   run(k, arg) | tf(arg) (turns the text into the message) | keep (the send path handles it: silent, important, disappear)
//   only(k): a command only here (elsewhere the text goes out as typed) · show(k): listed only here (still works)
//   pre(k): why it won't work right now, or "" (shown under the usage line, doesn't block: the command says it again)
//   bare: with text after it, it's a normal message · empty: tf runs without text too
//   args: [{n: name, o: values (strings or [value, hint]), strict: must be one of o (or a word chk accepts),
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
  { c: "poll", a: "[question]", d: "Create a poll", args: REST("question", false), run: (k, arg) => openPollDialog(k, arg) },
  { c: "event", a: "[title]", d: "Plan something with a time: people say if they're coming", args: REST("title", false), run: (k, arg) => openEventDialog(k, arg) },
  { c: "calendar", a: "", d: "Show the calendar: events, your tasks, birthdays", run: () => openCalendar() },
  { c: "tasks", a: "", d: "Show the tasks people gave you", run: () => openTasks() },
  { c: "checklist", a: "[title]", d: "Create a checklist everyone here can tick", args: REST("title", false), run: (k, arg) => openChecklistDialog(k, arg) },
  { c: "table", a: "[columns x rows]", d: "Add a table", args: REST("size", false), run: (k, arg) => tableDialog(k, arg) }, // (tables and maths)
  { c: "maths", a: "[formula]", d: "Add a formula", args: REST("formula", false), run: (k, arg) => mathsDialog(k, arg) },
  { c: "whiteboard", a: "", d: "Start a whiteboard to draw on together", run: (k) => wbStart(k) },
  { c: "gif", a: "<search>", d: "Search for a GIF", args: REST("search", false), run: (k, arg) => openGifSearch(k, arg) },
  { c: "giphy", a: "<search>", d: "Search for a GIF", args: REST("search", false), run: (k, arg) => openGifSearch(k, arg) },
  { c: "me", a: "<action>", d: "Say what you're doing, in italics", args: REST("action"), tf: (x) => perLine(x, (l) => "*" + l.replace(/\*/g, "") + "*") },
  { c: "spoiler", a: "<text>", d: "Hide the message behind a spoiler", args: REST("text"), tf: (x) => perLine(x, (l) => "||" + l.replace(/\|/g, "") + "||") },
  { c: "shrug", a: "[text]", d: "Adds ¯\\_(ツ)_/¯", args: REST("text", false), tf: (x) => (x ? x + " " : "") + "¯\\_(ツ)_/¯", empty: true },
  { c: "tableflip", a: "[text]", d: "Adds (╯°□°)╯︵ ┻━┻", args: REST("text", false), tf: (x) => (x ? x + " " : "") + "(╯°□°)╯︵ ┻━┻", empty: true },
  { c: "unflip", a: "[text]", d: "Adds ┬─┬ノ( º _ ºノ)", args: REST("text", false), tf: (x) => (x ? x + " " : "") + "┬─┬ノ( º _ ºノ)", empty: true },
  { c: "silent", a: "<message>", d: "Send without notifying anyone", args: REST("message"), keep: true },
  { c: "important", a: "<message>", d: "Notify everyone, even if they muted this", args: REST("message"), keep: true },
  { c: "disappear", a: "<5m|1h|8h|1d|7d> <message>", d: "Send a message that disappears after that time", keep: true,
    args: [{ n: "time", o: DIS_OPTS, req: true, chk: disWhy }, { n: "message", rest: true, req: true }] },
  { c: "later", a: "<when> <message>", d: "Send it later: posted now, shown to everyone at that time", keep: true, // (send later)
    args: [{ n: "when", o: LATER_OPTS, req: true, chk: laterWhy }, { n: "message", rest: true, req: true }] },
  { c: "effect", a: "<effect> <message>", d: "Send a message with an effect over the chat", keep: true, // (message effects)
    args: [{ n: "effect", o: MFX_OPTS, strict: true, req: true }, { n: "message", rest: true, req: true }] },
  { c: "time", a: "<when> [text]", d: "A time everyone sees in their own time zone", tf: (x) => timeCmd(x), // (times)
    args: [{ n: "when", o: LATER_OPTS, req: true, chk: laterWhy }, { n: "text", rest: true, req: false }] },
  { c: "rolepicker", a: "[group]", d: "Post a message members click to pick their roles", run: (k, arg) => slashRolePicker(k, arg), pre: () => rpPre(), show: () => !rpPre(), // (role picker)
    args: [{ n: "group", rest: true, req: false, chk: (v, partial) => rpGroupWhy(v, partial) }] },
  // warnings (moderators: Kick, Ban or Timeout members); "!warn …" works the same (warnBang)
  { c: "warn", a: "<@member> [reason]", d: "Warn a member: they're told, and it's kept on their record", run: (k, arg) => slashWarn(k, arg), show: (k) => warnMayHere(k),
    args: [{ n: "@member", req: true, chk: (v, partial, k) => warnMemberWhy(v, partial, k), get o() { return warnOpts(); } }, { n: "reason", rest: true, req: false }] },
  { c: "warnings", a: "[@member]", d: "List a member's warnings (yours with nothing after it)", run: (k, arg) => slashWarnings(k, arg), show: (k) => !!warnSrv(k) && !warnSrv(k).dm,
    args: [{ n: "@member", rest: true, req: false, chk: (v, partial, k) => warnMemberWhy(v, partial, k), get o() { return warnMayHere() ? warnOpts() : []; } }] },
  { c: "unwarn", a: "<@member> <number|all>", d: "Remove one of a member's warnings (the number /warnings shows), or all", run: (k, arg) => slashUnwarn(k, arg), show: (k) => warnMayHere(k),
    args: [{ n: "@member", req: true, chk: (v, partial, k) => warnMemberWhy(v, partial, k), get o() { return warnOpts(); } }, { n: "which", rest: true, req: true }] },
  { c: "clear", a: "", d: "Clear every message in this channel, for everyone", args: [], run: (k) => slashClear(k), show: (k) => k === "main" && mayClear(cur(), cur() && cur().current) }, // (clearing a channel)

  // issue mode: only in a channel with issue mode on (`only`: elsewhere they aren't commands, the text goes out as typed)
  { c: "done", a: "", d: "Mark the issue you're replying to as Done", args: [], run: (k) => slashIssue(k, "done"), only: (k) => issueSlashOk(k), bare: true, pre: issPre },
  { c: "issue", a: "<open|doing|done|wontfix|none>", d: "Set the status of the issue you're replying to", run: (k, arg) => slashIssue(k, arg), only: (k) => issueSlashOk(k), pre: issPre,
    args: [{ n: "status", o: ISS_OPTS, strict: true, req: true, chk: issWhy }] },
  { c: "archive", a: "done", d: "Archive every Done and Won't fix issue in this channel", run: (k, arg) => slashArchive(k, arg), only: (k) => issueSlashOk(k),
    args: [{ n: "what", o: [["done", "every Done and Won't fix issue"]], strict: true, req: true }] },
  { c: "archived", a: "", d: "Show this channel's archived issues", args: [], run: () => openIssueArchive(), only: (k) => issueSlashOk(k), bare: true },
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
  const pl = typeof plSlash === "function" ? plSlash(k).filter((x) => !own.concat(SLASH).some((y) => y.c === x.c)) : [];
  const bots = typeof botSlash === "function" ? botSlash(k).filter((x) => !own.concat(SLASH).some((y) => y.c === x.c) && !pl.some((y) => y.c === x.c)) : []; // a bot's commands (bot settings)
  return own.concat(pl, bots);
}
const slashFind = (name, k) => slashAll(k).find((x) => x.c === name.toLowerCase()) || null;
// a command a plugin hosted with Hive would add, while that plugin isn't running with it here: why, and how to get it
const slashMissing = (name, k) => (slashFind(name, k) ? null : (typeof plCmdMissing === "function" && plCmdMissing(name, k)) || (typeof botCmdMissing === "function" && botCmdMissing(name, k)) || null);
// the known plugin commands that start like q but aren't available here (the list shows them, marked); bots' too
const slashMissingAll = (q, k) => [...new Set(PLUGIN_BUILTIN.flatMap((id) => Object.keys(PLUGIN_BUILTIN_REG[id].cmds || {})).concat(typeof botWords === "function" ? botWords(k) : []))]
  .filter((c) => c.startsWith(q)).map((c) => slashMissing(c, k)).filter(Boolean);
// some command (listed here, or a known plugin's) starts like q
export const slashStarts = (q, k) => slashAll(k).some((x) => x.c.startsWith(q) && slashListed(x, k)) || slashMissingAll(q, k).length > 0;
const slashListed = (x, k) => !x.show || x.show(k);
const SLASH_NAME = /^\/([a-z][a-z0-9]{0,15})(?=\s|$)/i;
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
// the open list: mode "cmd" (commands) or "arg" (values for the argument at the caret); list: its entries
export const slash = { k: null, mode: "cmd", list: [], sel: 0, sig: "", dismissed: "", tok: null };
export function hideSlash(k) {
  const p = $(CMP[k].pop), ta = $(CMP[k].ta);
  if (p) p.hidden = true;
  if (ta) { ta.setAttribute("aria-expanded", "false"); ta.removeAttribute("aria-activedescendant"); }
  if (slash.k === k) slash.list = [];
}
export function updateSlash(k) {
  const c = CMP[k], ta = $(c.ta), pop = $(c.pop);
  if (!prefs.chat.slash) return hideSlash(k); // hints off: the commands still work (chat box settings)
  const caret = ta.selectionStart, nl = ta.value.indexOf("\n");
  const ok = caret === ta.selectionEnd && !editingIn(k) && (nl < 0 || caret <= nl);
  const before = ta.value.slice(0, caret);
  const m = ok && nl < 0 ? before.match(/^\/([a-z][a-z0-9]{0,15})?$/i) : null;
  let p = null, miss = null;
  if (ok && !m) {
    const n = SLASH_NAME.exec(ta.value), cmd = n && ta.value.length > n[0].length && slashFind(n[1], k);
    if (cmd && slashListed(cmd, k) && caret > n[0].length) p = slashParse(cmd, ta.value, caret);
    else if (n && !cmd && caret > n[0].length) miss = slashMissing(n[1], k); // "/roll 2d6" without Dice here: why
  }
  if (!m && !p && !miss) slash.dismissed = "";
  if ((!m && !p && !miss) || slash.dismissed === k + ":" + ta.value) return hideSlash(k);
  if (m) slashCmds(k, pop, (m[1] || "").toLowerCase());
  else if (p) slashArgs(k, pop, p);
  else slashMiss(k, pop, miss);
  const sel = pop.querySelector('[role="option"][aria-selected="true"]');
  ta.setAttribute("aria-controls", pop.id);
  ta.setAttribute("aria-autocomplete", "list");
  ta.setAttribute("aria-expanded", String(!pop.hidden && !!slash.list.length));
  if (sel) { ta.setAttribute("aria-activedescendant", sel.id); sel.scrollIntoView({ block: "nearest" }); } else ta.removeAttribute("aria-activedescendant");
}
function slashSel(k, mode, sig, list) {
  if (slash.k !== k || slash.mode !== mode || slash.sig !== sig) slash.sel = 0;
  slash.k = k; slash.mode = mode; slash.sig = sig; slash.list = list;
  slash.sel = Math.min(slash.sel, Math.max(0, list.length - 1));
}
function slashOption(pop, i, kids, onpick) {
  const b = mfEl("button", { type: "button", className: i === slash.sel ? "sel" : "", id: pop.id + "-o" + i, tabIndex: -1 }, ...kids);
  b.setAttribute("role", "option");
  b.setAttribute("aria-selected", String(i === slash.sel));
  b.onmousedown = (e) => { e.preventDefault(); slash.sel = i; onpick(); };
  return b;
}
// "/is": the commands that start like that
function slashCmds(k, pop, q) {
  // what works here, then the known plugin commands that don't (yet): marked, with why under the list when picked
  const list = slashAll(k).filter((x) => x.c.startsWith(q) && slashListed(x, k))
    .concat(slashMissingAll(q, k).map((x) => ({ c: x.c, a: x.a, d: x.d, miss: x })));
  if (!list.length) return hideSlash(k);
  slashSel(k, "cmd", list.map((x) => x.c).join(), list);
  const box = mfEl("div", { className: "slash-list" });
  box.setAttribute("role", "listbox");
  box.setAttribute("aria-label", "Commands");
  list.forEach((x, i) => {
    const o = slashOption(pop, i, [mfEl("span", { className: "slash-cmd", textContent: "/" + x.c }),
      mfEl("span", { className: "slash-arg", textContent: x.args ? slashUsage(x) : x.a }),
      mfEl("span", { className: "slash-desc", textContent: x.d + (x.plugin ? " · " + x.plugin : x.bot ? " · " + x.bot : x.miss ? " · " + (x.miss.who || plName(x.miss.id)) + " (not available here)" : "") })], () => acceptSlash(k));
    if (x.miss) o.classList.add("slash-off");
    box.append(o);
  });
  const sel = list[slash.sel];
  pop.replaceChildren(mfEl("div", { className: "slash-title", textContent: "Commands" }), box, ...(sel && sel.miss ? [slashMissNote(k, sel.miss)] : []));
  pop.classList.remove("slash-args");
  pop.hidden = false;
}
// a known plugin command that isn't available here: why, in one line, and the buttons that fix it
function slashMissNote(k, miss) {
  const note = mfEl("div", { className: "slash-note slash-miss" }, icon(miss.ico || "puzzle"), mfEl("span", { className: "slash-why", textContent: miss.line }));
  for (const a of miss.acts) {
    const b = mfEl("button", { type: "button", className: "slash-fix", textContent: a.label });
    b.onmousedown = (e) => e.preventDefault(); // (the text box keeps the focus)
    b.onclick = () => { hideSlash(k); Promise.resolve(a.run()).catch(() => {}); };
    note.append(b);
  }
  return note;
}
// "/roll 2d6" while Dice isn't running here with its commands: the usage line, and why with the fix
function slashMiss(k, pop, miss) {
  const usage = mfEl("div", { className: "slash-usage", id: pop.id + "-usage" }, mfEl("span", { className: "slash-cmd", textContent: "/" + miss.c }), " ", mfEl("span", { className: "slash-u", textContent: miss.a }));
  slashSel(k, "arg", "miss|" + miss.c, []);
  slash.tok = null;
  pop.replaceChildren(usage, mfEl("div", { className: "slash-d", textContent: miss.d + " · " + (miss.who || plName(miss.id)) }), slashMissNote(k, miss));
  pop.classList.add("slash-args");
  pop.hidden = false;
}
// "/issue d": the usage line (the argument at the caret highlighted, wrong ones red), what's wrong, and the values
function slashArgs(k, pop, p) {
  const { cmd, cur } = p, spec = cmd.args || [], ci = cur ? cur.i : -1, bad = new Set(p.errs.map((e) => e.i));
  const usage = mfEl("div", { className: "slash-usage", id: pop.id + "-usage" }, mfEl("span", { className: "slash-cmd", textContent: "/" + cmd.c }));
  spec.forEach((a, i) => usage.append(" ", mfEl("span", { className: "slash-u" + (i === ci ? " cur" : "") + (bad.has(i) ? " bad" : ""),
    textContent: (a.req ? "<" : "[") + a.n + (a.rest ? "…" : "") + (a.req ? ">" : "]") })));
  if (!spec.length) usage.append(" ", mfEl("span", { className: "slash-u muted", textContent: cmd.bare ? "(nothing after it)" : "" }));
  const parts = [usage];
  if (cmd.d) parts.push(mfEl("div", { className: "slash-d", textContent: cmd.d + (cmd.plugin ? " · " + cmd.plugin : cmd.bot ? " · " + cmd.bot : "") }));
  for (const e of p.errs.slice(0, 2)) parts.push(mfEl("div", { className: "slash-err" }, icon("x"), mfEl("span", { textContent: e.msg })));
  if (cmd.bare && p.toks.length) parts.push(mfEl("div", { className: "slash-note", textContent: "With text after it, this goes out as a normal message" }));
  else { const why = cmd.pre ? cmd.pre(k) : ""; if (why) parts.push(mfEl("div", { className: "slash-note" }, icon("warn"), mfEl("span", { textContent: why }))); }
  // the values for the argument at the caret, those that start like what's typed
  const sp = cur && cur.sp, q = cur ? cur.v.toLowerCase() : "";
  const opts = sp && sp.o && !sp.rest ? sp.o.map((o) => (Array.isArray(o) ? { v: o[0], h: o[1] } : { v: o, h: "" })).filter((o) => o.v.toLowerCase().startsWith(q)) : [];
  slashSel(k, "arg", cmd.c + "|" + ci + "|" + opts.map((o) => o.v).join(), opts);
  slash.tok = cur;
  if (opts.length) {
    const box = mfEl("div", { className: "slash-list" });
    box.setAttribute("role", "listbox");
    box.setAttribute("aria-label", sp.n);
    opts.forEach((o, i) => box.append(slashOption(pop, i, [mfEl("span", { className: "slash-cmd", textContent: o.v }), mfEl("span", { className: "slash-desc", textContent: o.h })], () => acceptSlash(k))));
    parts.push(box);
  }
  pop.replaceChildren(...parts);
  pop.classList.add("slash-args");
  pop.hidden = false;
}
// Tab / Enter / a click: the command (list) or the value (arguments); the caret goes to the next argument
export function acceptSlash(k) {
  const ta = $(CMP[k].ta), x = slash.list[slash.sel];
  if (!x) return;
  if (slash.mode === "cmd") {
    const rest = ta.value.slice(ta.selectionStart).replace(/^\s+/, "");
    ta.value = "/" + x.c + " " + rest;
    const pos = x.c.length + 2;
    ta.setSelectionRange(pos, pos);
  } else {
    const t = slash.tok;
    if (!t) return;
    const after = ta.value.slice(t.to);
    const add = /^\s/.test(after) ? "" : " ";
    ta.value = ta.value.slice(0, t.from) + x.v + add + after;
    const pos = t.from + x.v.length + 1;
    ta.setSelectionRange(pos, pos);
  }
  hideSlash(k);
  ta.dispatchEvent(new Event("input"));
}
function openGifSearch(k, q) {
  S.gifThread = k === "thread";
  closeGifs();
  openGifs();
  const inp = $("gifPanel") && $("gifPanel").querySelector("input");
  if (inp && q) { inp.value = q; inp.dispatchEvent(new Event("input")); }
}
