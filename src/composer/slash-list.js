import { mkEl } from "../kit/el.js";
import { hitText } from "../kit/list.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { faceBy } from "../bots/changes.js";
import { serverPic } from "../render/render.js";
import { prefs } from "../settings/prefs.js";
import {
  SLASH, SLASH_NAME, slashAll, slashFind, slashListed, slashMissing, slashMissingAll, slashParse,
} from "./slash.js";
import { putText, sgNote } from "./suggest.js";
import { plName } from "../plugins/pictures.js";
import { plFace } from "../plugins/parts.js";
import { splitSwap } from "../features/split.js";

// ---------- "/" in the message box: what the list shows (suggest.js) ----------
// The commands that fit what is typed, best first; with "/" alone all of them in groups: this server's own, Hive's, each
// plugin's, each bot's, and at the end those that don't work here, with why and the button that changes it. After a name:
// what can follow it with the part that is being typed marked, what is wrong, and the values it can take.
const SPLIT_OK = ["silent", "important"]; // (the second chat's box sends messages; what opens something needs the main chat)
const cmdsFor = (k) => (k === "split" ? SLASH.filter((x) => SPLIT_OK.includes(x.c)) : slashAll(k).filter((x) => slashListed(x, k)));

export function slashView(c) {
  const { k, text, caret } = c, nl = text.indexOf("\n");
  if (!prefs.chat.slash || c.edit || text[0] !== "/" || (nl >= 0 && caret > nl)) return null; // (chat box settings: the commands work without the list too)
  const m = nl < 0 && text.slice(0, caret).match(/^\/([a-z][a-z0-9]{0,15})?$/i);
  if (m) return cmdView(c, (m[1] || "").toLowerCase());
  const n = SLASH_NAME.exec(text), len = n ? n[0].length : 0;
  if (!n || caret <= len) return null;
  const name = n[1].toLowerCase();
  if (k === "split") { const x = SLASH.find((y) => y.c === name); return !x ? null : SPLIT_OK.includes(name) ? argView(c, slashParse(x, text, caret)) : swapView(c, x); }
  const cmd = slashFind(name, k);
  if (cmd) return slashListed(cmd, k) ? argView(c, slashParse(cmd, text, caret)) : null;
  const miss = slashMissing(name, k);
  return miss && missView(c, miss);
}

// ---- where a command comes from
function cmdFrom(x, s) {
  if (x.r) return { id: "p" + x.r.key, name: x.r.man.name, kind: x.r.sid ? "server plugin" : "plugin", pic: () => plFace(x.r.man.id, !x.r.sid && x.r.rec.src !== "builtin") };
  if (x.bot) return { id: "b" + x.c, name: x.bot, kind: "bot", pic: () => faceBy(s, x.uid, x.bot) };
  if (x.plugin) return { id: "s", name: s.name || "This server", kind: "this server's own", pic: () => serverPic(s) };
  return { id: "", name: "Hive", kind: "", pic: x.i };
}
// what can follow it: [{n, req}]. Of one that isn't here only its words are known ("<dice> [reason]")
const cmdArgs = (x) => (x.args ? x.args.map((a) => ({ n: a.n + (a.rest ? "…" : ""), req: !!a.req })) : [...String(x.a || "").matchAll(/([<[])([^>\]]+)[>\]]/g)].map((m) => ({ n: m[2], req: m[1] === "<" })));
const argEl = (a, cls = "") => mkEl("span", { class: "sg-a" + (a.req ? "" : " opt") + cls }, a.n);
const cmdSpoken = (x) => ["/" + x.c, ...cmdArgs(x).map((a) => a.n.replace("…", "") + (a.req ? "" : " if you like"))].join(", ");

// ---- "/", "/po": which command
const wordStarts = (text, q) => String(text || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q));
// how well a command fits what is typed: its name, then a word people look for it by, then its description
const cmdFit = (x, q, from, words) => (x.c === q ? 0 : x.c.startsWith(q) ? 1 : !words ? -1 : q.length > 2 && x.c.includes(q) ? 2 : wordStarts(x.w, q) || (from.kind && wordStarts(from.name, q)) ? 3 : q.length > 2 && wordStarts(x.d, q) ? 4 : -1);
function cmdView(c, q) {
  const { k, s } = c, here = cmdsFor(k), gone = k === "split" ? [] : slashMissingAll("", k);
  const named = (l) => l.some((x) => x.c.startsWith(q)), words = q.length > 2 || (q.length > 1 && !named(here) && !named(gone)); // (two letters are the start of too many words)
  const rows = [], add = (x, from, at) => rows.push({ x, from, at });
  for (const x of here) {
    if (x.as && (!q || SLASH.find((y) => y.c === x.as).c.startsWith(q))) continue; // (/giphy beside /gif would be the same line twice)
    const from = cmdFrom(x, s), at = q ? cmdFit(x, q, from, words) : 0;
    if (at >= 0) add(x, from, at);
  }
  const order = { s: 0, "": 1 }; // (this server's own first: there are few, and nobody would find them under the others)
  if (q) rows.sort((a, b) => a.at - b.at); else rows.sort((a, b) => (order[a.from.id] ?? 2) - (order[b.from.id] ?? 2));
  const list = rows.map(({ x, from, at }) => ({ id: x.c, x, pic: from.pic, title: ["/", ...(q && at < 3 ? hitText(x.c, q, true) : [x.c])], more: cmdArgs(x).map((a) => argEl(a)), sub: q && at === 4 ? hitText(x.d, q, true) : x.d,
    group: q ? "" : from.name, kind: from.kind, side: q && from.kind ? from.name : "", name: `${cmdSpoken(x)}. ${x.d}${from.kind ? ". " + from.name : ""}` }));
  for (const x of gone) {
    const who = x.who || plName(x.id), at = q ? cmdFit(x, q, { kind: "plugin", name: who }, words) : 0;
    if (at < 0) continue;
    const why = x.line.replace(`/${x.c} comes`, "It comes");
    const row = { id: "-" + x.c, x, off: true, two: true, pic: x.uid ? () => memberAvatar(who, x.uid, "avatar", s) : x.id ? () => plFace(x.id) : x.ico, title: ["/", ...(q && at < 3 ? hitText(x.c, q, true) : [x.c])], more: cmdArgs(x).map((a) => argEl(a)), sub: `${x.d}. ${why}`,
      acts: x.acts, group: q ? "" : "Not available here", name: `${cmdSpoken(x)}. Not available here. ${why}` };
    if (at === 0 && q) list.unshift(row); else list.push(row);
  }
  const swap = k === "split" && SLASH.some((x) => x.c.startsWith(q) && !SPLIT_OK.includes(x.c)), others = swap && sgNote(k, { icon: "split", text: "The other commands work in the main chat.", acts: [{ label: "Swap the two", run: splitSwap }] });
  if (!list.length && !swap) return null;
  return { key: "cmd", q, label: "Commands", many: (n) => `${n} command${n === 1 ? "" : "s"}`, rows: list, head: others ? [others] : null, say: others && !list.length ? "This command works in the main chat" : "",
    pick: (r, b) => putText(b.ta, `/${r.x.c} `, 0, caretPast(c)) };
}
const caretPast = (c) => c.caret + /^\s*/.exec(c.text.slice(c.caret))[0].length; // (one space after the name, not two)

// ---- "/later 10m": what follows the name
const cmdUsage = (cmd, now = -1, bad = null) => mkEl("div", { class: "sg-u" }, mkEl("b", {}, "/" + cmd.c), cmdArgs(cmd).map((a, i) => argEl(a, (i === now ? " now" : "") + (bad && bad.has(i) ? " bad" : ""))));
const cmdAbout = (text, from) => mkEl("div", { class: "sg-d" }, text, from.kind && ` · ${from.name} (${from.kind})`);
function argView(c, p) {
  const { k, s } = c, { cmd, cur } = p, sp = cur && cur.sp, now = cur ? cur.i : -1;
  const head = [cmdUsage(cmd, now, new Set(p.errs.map((e) => e.i))), cmd.d && cmdAbout(cmd.d, cmdFrom(cmd, s))], wrong = p.errs.slice(0, 2).map((e) => e.msg);
  for (const text of wrong) head.push(sgNote(k, { icon: "alert", text, tone: "bad" }));
  const pre = cmd.pre ? cmd.pre(k) : "";
  if (cmd.bare && p.toks.length) head.push(sgNote(k, { icon: "info", text: "With text after it, this goes out as a normal message" }));
  else if (pre) head.push(sgNote(k, { icon: "warn", text: pre, tone: "warn" }));
  return { key: `arg|${cmd.c}|${now}|${cur ? cur.from : 0}`, q: cur ? cur.v : "", label: sp ? sp.n : "Values", many: (n) => `${n} suggestion${n === 1 ? "" : "s"}`,
    head: head.filter(Boolean), say: [sp ? `/${cmd.c}, ${sp.n}${sp.req ? "" : ", if you like"}` : "", ...wrong].filter(Boolean).join(". "),
    rows: sp && sp.o ? argValues(sp.o, cur.v.toLowerCase(), s) : [], enter: false,
    pick: (r, b) => putText(b.ta, r.id + " ", cur.from, cur.to + (/^\s/.test(c.text.slice(cur.to)) ? 1 : 0)) }; // (the caret goes to the next argument)
}
// the values that fit: those that start with it, then those whose explanation has it; of people every part of a name
const VAL_MAX = 40;
function argValues(opts, q, s) {
  const out = [];
  for (const o of opts) {
    const [v, hint = "", uid = ""] = Array.isArray(o) ? o : [o], low = v.toLowerCase(), w = uid ? q.replace(/^@/, "") : q;
    const at = low.startsWith(q) || (uid && low.startsWith("@" + w)) ? 0 : uid ? (wordStarts(low, w) ? 1 : w && low.includes(w) ? 2 : -1) : q.length > 1 && wordStarts(hint, q) ? 1 : -1;
    if (at >= 0) out.push({ at, row: { id: v, title: w && (uid || at === 0) ? hitText(v, w, true) : v, sub: hint, val: true, pic: uid ? () => memberAvatar(v.slice(1), uid, "avatar", s) : null, name: hint ? `${v}, ${hint}` : v } });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, VAL_MAX).map((x) => x.row);
}

// ---- "/roll 2d6" where nothing has that command: why, and the buttons that change it
const missView = (c, miss) => ({ key: "miss|" + miss.c, q: "", label: "Commands", many: () => "", rows: [], say: miss.line,
  head: [cmdUsage(miss), cmdAbout(miss.d, { name: miss.who || plName(miss.id), kind: miss.who ? "bot" : "plugin" }), sgNote(c.k, { icon: miss.ico || "puzzle", text: miss.line, tone: "warn", acts: miss.acts })] });
const swapView = (c, x) => ({ key: "miss|" + x.c, q: "", label: "Commands", many: () => "", rows: [], say: "This command works in the main chat",
  head: [cmdUsage(x), cmdAbout(x.d, { kind: "" }), sgNote(c.k, { icon: "split", text: "It works in the main chat.", tone: "warn", acts: [{ label: "Swap the two", run: splitSwap }] })] });
