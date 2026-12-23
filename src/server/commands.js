import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { copy } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { fmField, fmLabel, fmPreview } from "../kit/form.js";
import { nameOrder } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan } from "./governance.js";
import { nameOf } from "./rekey.js";
import { quietError } from "./role-picker.js";
import { fmtDate } from "./settings-dialog.js";
import { snippet } from "../chat/files.js";
import { cur } from "../render/render.js";
import { fillInline } from "../render/markdown.js";
import { fillText } from "../render/highlight.js";
import { loadShortcodes, shortcodesWanted } from "../ui/shortcodes.js";
import { T } from "../threads/rules.js";
import { prefs } from "../settings/prefs.js";
import { cbOut } from "../settings/chatbox.js";
import { ownDelete, ownFull, ownHere, ownPage, ownShow, ownState, ownTools } from "./own-list.js";
import { sampleMsg } from "./sample.js";
import { cemoIn, cemoMsg } from "./emoji.js";
import { plCmdReserved } from "../plugins/commands.js";

// ---------- custom commands ----------
// A server's own /commands with a fixed answer, such as /wifi or /rules: Server settings → Commands. Typing one sends
// its answer as your own message (with what you wrote after it on top, "/wifi @bob"), so a command can do nothing its
// user couldn't type: @everyone in an answer still needs that permission, and the channel's rules and limits apply.
// They live in the signed settings log (Manage server; protected or not):
//   {k:"server-setting", key:"cmd", value:{c: name, t: answer, d: description}}   makes or changes one; t "" deletes it
// Hive's own commands win over them, they win over a plugin's or a bot's of the same name. Never in DMs. Older apps ignore
// them and send "/wifi" as it was typed.
const SCMD_MAX = 50, SCMD_TEXT = 2000, SCMD_DESC = 60;
const SCMD_NAME = /^[a-z][a-z0-9]{0,15}$/, SCMD_WHY = "Letters and digits, up to 16, with a letter first";
const scmdList = (s) => (s && !s.dm && s.g && s.g.cmds ? [...s.g.cmds.values()].sort((a, b) => nameOrder(a.c, b.c)) : []);
// the event's part that counts, null when it's off
function scmdNorm(v) {
  if (!v || typeof v !== "object" || typeof v.c !== "string" || !SCMD_NAME.test(v.c) || typeof v.t !== "string" || v.t.length > SCMD_TEXT) return null;
  return { c: v.c, t: v.t.trim(), d: clean(v.d, SCMD_DESC) };
}
// applyServerSetting's part (g.cmds is made on first use: replays start fresh)
export function scmdApply(s, v) {
  const x = scmdNorm(v), map = s.g.cmds || (s.g.cmds = new Map());
  if (!x || s.dm) return;
  if (!x.t) map.delete(x.c);
  else if (map.has(x.c) || map.size < SCMD_MAX) map.set(x.c, x);
}
// describeMeta's line: before says whether there was one already
export function scmdText(s, v) {
  const x = scmdNorm(v);
  return !x ? "changed the custom commands" : !x.t ? `deleted the command /${x.c}` : `${s.g.cmds && s.g.cmds.has(x.c) ? "changed" : "added"} the command /${x.c}`;
}
// a command's answer on one line, without the signs of its formatting
const scmdLines = new WeakMap();
function scmdLine(x) {
  if (!scmdLines.has(x)) {
    const el = mkEl("div");
    fillInline(el, snippet({ t: x.t.replace(/```\w*/g, " ").replace(/^\s*(#{1,3}|-#|>)\s+/gm, "").replace(/([^\s.,;:!?])\s*\n\s*/g, "$1 · ") }, 200));
    scmdLines.set(x, el.textContent);
  }
  return scmdLines.get(x);
}
// slashAll's hook: this server's commands in message box k
export function scmdSlash(k) {
  return scmdList(k === "thread" ? T.s : cur()).map((x) => ({ c: x.c, a: "[text]", d: x.d || clean(scmdLine(x), 60), plugin: "this server",
    args: [{ n: "text", rest: true, req: false }], tf: (arg) => (arg ? arg + "\n" : "") + x.t, empty: true }));
}

// ---- Server settings → Commands: the list (own-list.js), and a window for one
const scmdSend = (s, value) => sendGov(s, { k: "server-setting", key: "cmd", value });
// who made each: from the audit log, so only for who may read it
function scmdMade(s) {
  const by = new Map();
  if (iCan(s, P.VIEW_AUDIT_LOG)) for (const a of s.g.audit) if (a.k === "server-setting" && a.actor && a.desc.startsWith("added the command /")) by.set(a.desc.slice(19), a);
  return by;
}
const SCMD_PAGE = {
  id: "commands", many: "commands", icon: "terminal", max: SCMD_MAX, add: "New command", foot: "To make or change them you need Manage server.",
  none: "Make one for what people keep asking: the Wi-Fi, the rules, a link.", none2: "Nobody has made one for this server yet.",
  facts: { label: "How commands work", points: [
    { icon: "keyboard", title: "Type / in a channel or thread", text: "This server's own come first in the list, under its name. They don't work in direct messages." },
    { icon: "chat", title: "The answer goes out as your own message", text: "A command can do nothing you couldn't type: @everyone in it still takes that permission, and slow mode and read-only channels count." },
    { icon: "plus", title: "Words after it go on top", text: "/wifi @bob sends @bob on a line of its own, then the answer." },
    { icon: "terminal", title: "Hive's own commands stay", text: "Yours can't have the name of one of those. It wins over a plugin's or a bot's of the same name." }] },
  list: (s) => scmdList(s).map((x) => ({ ...x, id: x.c, line: scmdLine(x) })), may: (s) => iCan(s, P.MANAGE_SERVER), title: (x) => "/" + x.c, words: (s, x) => `/${x.c} ${x.d} ${x.t}`, run: (s) => scmdDialog(s),
  row: (s, x) => {
    const may = SCMD_PAGE.may(s), who = scmdMade(s).get(x.c), read = { label: "Copy the answer", icon: "copy", run: () => copy(x.t, "Copied") };
    return { cls: "scmd-one", badges: [x.d && mkEl("span", { class: "scmd-d" }, x.d)], sub: x.line, when: who && mkEl("span", { class: "scmd-by", title: `Made by ${nameOf(s, who.actor)}, ${fmtDate(who.at)}` }, nameOf(s, who.actor)),
      run: () => (may ? scmdDialog(s, x) : scmdLook(s, x)), tip: may ? "Change it" : "Read all of it",
      menu: () => (may ? [{ label: "Edit…", icon: "edit", run: () => scmdDialog(s, x) }, read, "-", { label: "Delete…", icon: "trash", danger: true, run: () => ownDelete(s, SCMD_PAGE, x) }] : [read]) };
  },
  remove: (s, x) => scmdSend(s, { c: x.c, t: "" }), gone: () => "Messages already sent with it stay.",
};
export const srvCommands = (s, el) => ownPage(s, el, SCMD_PAGE);
export const commandTools = (s) => ownTools(s, SCMD_PAGE);
// the message a command sends
const scmdMsg = (s, answer) => fmPreview(sampleMsg(s, s.me, (text, body) => {
  if (!answer) { text.append(mkEl("span", { class: "scmd-no", text: "The answer" })); return; }
  fillText(text, answer, { gt: prefs.chat.gt, md: prefs.chat.md });
  cemoMsg(s, body, { t: answer });
}));
// for someone who may not change it: all of the answer
const scmdLook = (s, x) => dialogBox({ id: "dlgCommand", title: "/" + x.c, sub: x.d, icon: "terminal", size: "md", tools: [{ icon: "copy", label: "Copy the answer", run: () => copy(x.t, "Copied") }],
  body: fmLabel({ label: "What it sends as your message" }, mkEl("div", { class: "own-look" }, scmdMsg(s, x.t))) });
// make one, or change old. The server's own emoji stand in the box by their names, like people type them
function scmdDialog(s, old = null) {
  const words = (t) => (prefs.chat.emojiType ? cemoIn(t, s) : t), out = () => cbOut(text.value, s).trim(); // (:codes: and :) as the message box sends them, with the emoji of this server)
  const look = mkEl("div", { class: "own-look" }), says = mkEl("span", {});
  const draw = () => {
    if (text.value.includes(":") && shortcodesWanted()) loadShortcodes().then(draw).catch(() => {});
    says.textContent = SCMD_NAME.test(name.value) ? `What /${name.value} sends` : "What it sends";
    look.replaceChildren(scmdMsg(s, out()));
  };
  const name = fmField({ label: "Name", value: old ? old.c : "", before: "/", max: 16, over: true, placeholder: "wifi", spellcheck: false, hint: "Up to 16 letters and digits", input: (v) => {
    const to = v.toLowerCase().replace(/^\/+/, ""), at = name.input.selectionStart - (v.length - to.length);
    if (to !== v) { name.value = to; name.input.setSelectionRange(at, at); }
    if (to && !SCMD_NAME.test(to)) name.err(SCMD_WHY);
    draw();
  } });
  name.input.autocapitalize = "none";
  const desc = fmField({ label: "What it is for", optional: true, value: old ? old.d : "", max: SCMD_DESC, placeholder: "How to get online", hint: "Shown in the list of commands" });
  const text = fmField({ label: "Answer", value: old ? words(old.t) : "", rows: 4, max: SCMD_TEXT, emoji: s, cls: "scmd-in", placeholder: "The message it sends", input: (v) => {
    const to = words(v), at = to !== v && words(v.slice(0, text.input.selectionStart)).length; // (one from the picker, or pasted)
    if (to !== v) { text.value = to; text.input.setSelectionRange(at, at); }
    draw();
  } });
  const wrong = (f, why) => { f.err(why); f.input.focus(); return false; };
  let kept = "", moved = false; // moved: the old name is gone already, and the new one didn't get through yet
  draw();
  const w = dialogBox({ id: "dlgCommand", title: old ? `Edit /${old.c}` : "New command", icon: "terminal", size: "md", guard: true, focus: (old ? text : name).input,
    body: [mkEl("div", { class: "fm-cols scmd-cols" }, name, desc), text, fmLabel({ label: says }, look)],
    acts: [{ label: "Cancel", close: true }, { label: old ? "Save" : "Create command", primary: true, fb: old ? { busy: "Saving…", fail: "Not saved" } : { busy: "Creating…", fail: "Not created" }, run: async () => {
      const c = name.value.trim(), was = old && old.c !== c ? old.c : null, all = scmdList(s), now = old && all.find((x) => x.c === old.c);
      if (!SCMD_NAME.test(c)) return wrong(name, SCMD_WHY);
      if (plCmdReserved().has(c)) return wrong(name, `/${c} is one of Hive's own commands`);
      if ((!old || was) && all.some((x) => x.c === c)) return wrong(name, `There's already a /${c}`);
      if (old ? !now && !moved : all.length >= SCMD_MAX) throw Object.assign(quietError(old ? `/${old.c} was deleted meanwhile` : ownFull(s, SCMD_PAGE)), { plain: true });
      // (what I didn't touch stays as someone else changed it meanwhile)
      const t = now && text.value === words(old.t) ? now.t : out(), d = now && desc.value === old.d ? now.d : clean(desc.value, SCMD_DESC);
      if (!t) return wrong(text, "Write the answer it sends");
      if (t.length > SCMD_TEXT) return wrong(text, `${t.length - SCMD_TEXT} letters too long, with its emoji`);
      if (was && now) { await scmdSend(s, { c: was, t: "" }); moved = true; }
      await scmdSend(s, { c, t, d });
      kept = c;
      if (!old && ownHere(s, SCMD_PAGE)) ownState(s, SCMD_PAGE).fresh.add(c);
      return old ? "Saved" : "Created";
    } }] });
  w.done.then(() => { if (kept) ownShow(s, SCMD_PAGE, kept); });
}
