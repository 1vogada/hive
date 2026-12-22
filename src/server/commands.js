import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { iCan } from "./governance.js";
import { renderServerSettings, srvCard } from "./settings-dialog.js";
import { cur } from "../render/render.js";
import { confirmBox } from "../ui/dialogs.js";
import { T } from "../threads/rules.js";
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
const SCMD_NAME = /^[a-z][a-z0-9]{0,15}$/;
const scmdList = (s) => (s && !s.dm && s.g && s.g.cmds ? [...s.g.cmds.values()].sort((a, b) => a.c.localeCompare(b.c)) : []);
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
// slashAll's hook: this server's commands in message box k
export function scmdSlash(k) {
  return scmdList(k === "thread" ? T.s : cur()).map((x) => ({ c: x.c, a: "[text]", d: x.d || clean(x.t, 60), plugin: "this server",
    args: [{ n: "text", rest: true, req: false }], tf: (arg) => (arg ? arg + "\n" : "") + x.t, empty: true }));
}

// Server settings → Commands
export function srvCommands(s, el) {
  const list = scmdList(s), may = iCan(s, P.MANAGE_SERVER);
  const rows = list.map((x) => mkEl("div", { class: "srv-row scmd-row" },
    mkEl("div", { class: "scmd-txt" }, mkEl("b", { text: "/" + x.c }), x.d ? mkEl("span", { class: "muted", text: " " + x.d }) : null, mkEl("div", { class: "muted small scmd-ans", text: x.t })),
    may && mkEl("button", { type: "button", text: "Edit", onclick: () => scmdDialog(s, x) }),
    may && mkEl("button", { type: "button", class: "danger", text: "Delete", "aria-label": "Delete /" + x.c, onclick: async (e) => {
      const btn = e.currentTarget;
      if (!(await confirmBox({ title: `Delete /${x.c}?`, text: "Messages already sent with it stay.", ok: "Delete" }))) return;
      if (await withFeedback(btn, async () => { await sendGov(s, { k: "server-setting", key: "cmd", value: { c: x.c, t: "" } }); return "Deleted"; }, { busy: "Deleting…", fail: "Not deleted" })) renderServerSettings();
    } })));
  el.append(srvCard(null,
    mkEl("p", { class: "muted", text: "Your own /commands with a fixed answer, such as /wifi or /rules. Anyone in the server can type one: the answer is sent as their message." }),
    may ? mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "New command…", disabled: list.length >= SCMD_MAX, onclick: () => scmdDialog(s) }))
      : mkEl("p", { class: "muted small", text: "Making and changing them needs Manage server." })),
  srvCard(`Commands (${list.length} of ${SCMD_MAX})`, rows.length ? rows : mkEl("p", { class: "muted", text: "None yet." })));
}
// make one, or change old
function scmdDialog(s, old = null) {
  const dlg = mkEl("dialog", { class: "mf-dlg scmd-dlg", "aria-label": old ? "Edit command" : "New command" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  const name = mkEl("input", { maxLength: 17, placeholder: "wifi", autocomplete: "off", spellcheck: "false", value: old ? old.c : "" });
  const desc = mkEl("input", { maxLength: SCMD_DESC, placeholder: "Shown in the list when you type /", autocomplete: "off", value: old ? old.d : "" });
  const text = mkEl("textarea", { maxLength: SCMD_TEXT, rows: 5, placeholder: "The message it sends. Formatting, links and emoji work." });
  text.value = old ? old.t : "";
  const err = mkEl("p", { class: "acc-err", hidden: true }), ok = mkEl("button", { type: "submit", class: "primary", text: old ? "Save" : "Create command" });
  const bad = (msg) => { err.textContent = msg; err.hidden = false; };
  dlg.append(mkEl("form", { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const c = name.value.trim().toLowerCase().replace(/^\//, ""), t = text.value.trim(), was = old && old.c !== c ? old.c : null;
    if (!SCMD_NAME.test(c)) return bad("Names are 1 to 16 letters and digits, starting with a letter.");
    if (plCmdReserved().has(c)) return bad(`/${c} is one of Hive's own commands. Pick another name.`);
    if ((!old || was) && scmdList(s).some((x) => x.c === c)) return bad(`There's already a /${c}.`);
    if (!t) return bad("Write the answer it sends.");
    err.hidden = true;
    if (!(await withFeedback(ok, async () => {
      if (was) await sendGov(s, { k: "server-setting", key: "cmd", value: { c: was, t: "" } });
      await sendGov(s, { k: "server-setting", key: "cmd", value: { c, t, d: clean(desc.value, SCMD_DESC) } });
      return old ? "Saved" : `Added /${c}`;
    }, { busy: "Saving…", fail: "Not saved" }))) return;
    close();
    renderServerSettings();
  } },
    mkEl("h3", { text: old ? "Edit command" : "New command" }),
    mkEl("label", { class: "acc-field" }, mkEl("span", { text: "Name (typed after /)" }), name),
    mkEl("label", { class: "acc-field" }, mkEl("span", { text: "Description (optional)" }), desc),
    mkEl("label", { class: "acc-field" }, mkEl("span", { text: "Answer" }), text), err,
    saveBar(ok, { before: mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: close }), track: false })));
  document.body.append(dlg);
  dlg.showModal();
  (old ? text : name).focus();
}
