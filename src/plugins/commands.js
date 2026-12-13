import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { rand, toast } from "../core/helpers.js";
import { iCan } from "../server/governance.js";
import { mkEl } from "../server/settings-dialog.js";
import { cur } from "../render/render.js";
import { setCompose } from "../chat/actions.js";
import { curThread, T } from "../threads/rules.js";
import { setThreadCompose } from "../threads/composer.js";
import { CMP, composeOf, updatePreview } from "../chat/extras.js";
import { SLASH, updateSlash } from "../composer/slash.js";
import { dmTitle } from "../dm/names.js";
import { PL, plGranted, plLine, plReg, plText, PLUGIN_BUILTIN, PLUGIN_BUILTIN_REG } from "./plugins.js";
import { plName } from "./pictures.js";
import { plEmit, plGrant, plStart } from "./runtime.js";
import { plComposerOpen } from "./surfaces.js";
import { plSetOn } from "./install.js";
import { splAllow, splDialog, splEntry, splKey, splMine, splSetMine, splSync } from "./server-plugins.js";
import { plGallery } from "./gallery.js";
import { diceWhy } from "../features/dice.js";

// ---- plugin commands (ui:command): /name in the message box, with the same argument hints and checks as Hive's own
// (slashAll / slashParse). A plugin registers at most 5 from its background frame: {name, description, args: [{name,
// type: "text" | "choice" | "dice" | "number", options, required, rest, min, max}]}. Built-in names (and a few kept
// for later) are refused, and so is a name another plugin already has. A server plugin's commands only exist while its
// server is open (plGranted is live), and a server plugin's command wins over a user plugin's of the same name.
// Sending one: the text is not sent; the plugin's background frame gets {name, args, token} and may answer once,
// within 15 s, with commands.reply: {dice: "2d6+3"} (Hive rolls and posts the dice message as the person, where the
// command was typed, as a reply if they were replying) or {notice} (a toast only they see). No "Send?" question for
// the dice: the person just sent the command, the plugin can't choose the numbers or add text, and a question would
// show the result first and let them cancel and roll again. Plain text messages still go through messages.send.
export const PL_CMD_MAX = 5, PL_CMD_MS = 15000;
export const plCmdReserved = () => new Set([...SLASH.map((x) => x.c), "help", "nick", "invite", "kick", "ban", "mute", "join", "leave", "msg", "dm", "whisper", "say", "everyone", "here", "settings"]);
// a plugin's argument list, checked; null if anything is off
export function plCmdArgs(v) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 4) return null;
  const out = [];
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (!x || typeof x !== "object" || Array.isArray(x)) return null;
    if (Object.keys(x).some((k) => !["name", "type", "options", "required", "rest", "min", "max"].includes(k))) return null;
    if (typeof x.name !== "string" || !/^[a-z][a-z0-9 _-]{0,15}$/i.test(x.name)) return null;
    const type = x.type == null ? "text" : x.type;
    if (!["text", "choice", "dice", "number"].includes(type)) return null;
    if (x.options != null && (!Array.isArray(x.options) || x.options.length > 24 || !x.options.every((o) => typeof o === "string" && /^\S{1,24}$/.test(o)))) return null;
    const o = (x.options || []).map((s) => plLine(s, 24)).filter(Boolean);
    if (type === "choice" && !o.length) return null;
    if (x.rest != null && typeof x.rest !== "boolean") return null;
    if (x.rest && (type !== "text" || i !== v.length - 1)) return null;
    if (x.required != null && typeof x.required !== "boolean") return null;
    const min = x.min == null ? -1e9 : x.min, max = x.max == null ? 1e9 : x.max;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min > max || Math.abs(min) > 1e9 || Math.abs(max) > 1e9) return null;
    const sp = { n: x.name, o, req: x.required === true, rest: x.rest === true, strict: type === "choice" };
    if (type === "dice") sp.chk = (val, partial) => diceWhy(val, partial);
    if (type === "number") sp.chk = (val, partial) => (partial && /^-?$/.test(val) ? "" : !/^-?\d{1,10}$/.test(val) ? `"${val}" isn't a whole number` : Number(val) < min ? `At least ${min}` : Number(val) > max ? `At most ${max}` : "");
    out.push(sp);
  }
  return out;
}
// slashAll's hook: the plugins' commands for message box k right now
export function plSlash(k) {
  if (!PL.run.size) return [];
  const where = k === "thread" ? T.s : cur(), out = new Map();
  for (const r of PL.run.values()) {
    if (!r.commands.size || !plGranted(r, "ui:command")) continue;
    if (r.sid && (!where || where.id !== r.sid)) continue; // (the thread panel can show another server's thread)
    for (const cmd of r.commands.values()) {
      const had = out.get(cmd.name);
      if (had && !(r.sid && !had.r.sid)) continue;
      out.set(cmd.name, { c: cmd.name, a: "", d: cmd.desc || "A plugin command", plugin: r.man.name + (r.sid ? " (server plugin)" : " (plugin)"), args: cmd.args, r, run: (k, arg) => plRunCommand(r, cmd.name, k, arg) });
    }
  }
  return [...out.values()];
}
// A command a plugin hosted with Hive offers (PLUGIN_BUILTIN_REG cmds), in a box where no running plugin has it right
// now: {id, c, a, d, line: why and how to get it (one line), acts: [{label, run}]}, else null. slashCommand turns it
// into an error (the text stays, nothing is posted), updateSlash shows it in the list and under the usage line, and
// updatePreview shows no preview for it. Order: the server's plugin (turned off for me, not allowed to add commands,
// stopped, starting), then my own (not allowed, stopped, starting, off or never turned on).
export function plCmdMissing(name, k) {
  name = String(name || "").toLowerCase();
  const id = PLUGIN_BUILTIN.find((x) => PLUGIN_BUILTIN_REG[x].cmds && Object.prototype.hasOwnProperty.call(PLUGIN_BUILTIN_REG[x].cmds, name));
  if (!id) return null;
  const reg = PLUGIN_BUILTIN_REG[id], spec = reg.cmds[name], pn = plName(id);
  const out = (line, acts = []) => ({ id, c: name, a: spec.a, d: spec.d, line, acts });
  const from = `/${name} comes from the ${pn} plugin`;
  const where = k === "thread" ? T.s : cur();
  const inSrv = !!where && !where.dm && !!where.g && where.g.secured && !where.g.deleted && reg.scopes.includes("server");
  const admin = inSrv && iCan(where, P.MANAGE_PLUGINS);
  const e = inSrv ? splEntry(where, id) : null;
  if (e) {
    const key = splKey(where.id, id), r = PL.run.get(key);
    if (splMine(where.id, id).off) return out(`${from}: you turned it off for this server`, [{ label: "Turn on", run: () => splSetMine(where.id, id, { off: false }) }]);
    if (!e.perms.includes("ui:command")) return admin
      ? out(`${from}: it's on here, but not allowed to add slash commands yet`, [{ label: "Allow", run: () => splAllow(where, id, ["ui:command"]) }])
      : out(`${from}: it's on here, but an admin needs to allow "Add slash commands" for it (Server settings → Plugins)`, [{ label: "Details", run: () => splDialog(where) }]);
    if (PL.stopped.has(key)) return out(`${pn} was stopped: ${PL.stopped.get(key)}`, [{ label: "Start again", run: () => { PL.stopped.delete(key); splSync(); } }]);
    if (!r || !r.commands.size) return out(`${pn} is still starting: try again in a moment`);
  }
  const rec = reg.scopes.includes("user") ? plReg().list[id] : null;
  if (rec && rec.on) {
    const b = PL.built.get(id), man = b && b.man;
    if (man && man.permissions.includes("ui:command") && !rec.granted.includes("ui:command"))
      return out(`${from}: you haven't allowed it to add slash commands yet`, [{ label: "Allow", run: () => plGrant(id, ["ui:command"]) }]);
    if (PL.stopped.has(id)) return out(`${pn} was stopped: ${PL.stopped.get(id)}`, [{ label: "Start again", run: () => { PL.stopped.delete(id); plStart(id); } }]);
    if (!e) return out(`${pn} is still starting: try again in a moment`);
  }
  if (e) return null; // (both: the server's is starting, said above)
  // (turned on from here: the point is the command, so an older permission set gets it too; a first install shows the review)
  const turnOn = { label: "Turn on", run: async () => {
    const had = !!plReg().list[id];
    await plSetOn(id, true);
    const r2 = plReg().list[id];
    if (had && r2 && r2.on && !r2.granted.includes("ui:command")) plGrant(id, ["ui:command"]);
  } };
  if (admin) return out(`${from}: turn it on for yourself or for everyone here (Browse plugins)`,
    [turnOn, { label: "For everyone", run: () => plGallery({ s: where }) }]);
  if (inSrv) return out(`${from}: turn it on for yourself (Browse plugins), or ask an admin to turn it on for this server`, [turnOn]);
  return out(`${from}: turn it on in Browse plugins`, [turnOn]);
}
// the plugins' commands changed (registered, removed, a plugin started or stopped): the open list and preview follow
export function plSlashChanged() {
  clearTimeout(PL.slashT);
  PL.slashT = setTimeout(() => {
    for (const k of ["main", "thread"]) {
      const ta = $(CMP[k].ta);
      if (!ta || !/^\s*\//.test(ta.value)) continue;
      if (document.activeElement === ta) updateSlash(k);
      updatePreview(k);
    }
  }, 30);
}
// the person sent /name args: the plugin gets them and a token for its one answer
export function plRunCommand(r, name, k, arg) {
  if (PL.run.get(r.key) !== r || !plGranted(r, "ui:command") || !r.commands.has(name)) return toast(`/${name} isn't available here any more`);
  const thread = k === "thread", s = thread ? T.s : cur(), t = thread ? curThread() : null;
  const chId = thread ? t && t.chId : s && s.current;
  if (!s || !chId || (r.sid && s.id !== r.sid)) return;
  const st = composeOf(k), re = st && st.mode === "reply" ? st.id : null;
  if (re) { if (thread) setThreadCompose(null); else setCompose(null); }
  plComposerOpen(r, k); // sending its command counts like a click on its entry: composer.insert into this box for 30 s
  r.clickUntil = Date.now() + 30000; // (and plClicked / plGesture: it may open its panel for it)
  const now = Date.now();
  for (const [x, v] of r.cmdTokens) if (v.used || now - v.at > PL_CMD_MS) r.cmdTokens.delete(x);
  if (r.cmdTokens.size >= 5) return toast(`🧩 ${r.man.name} is still busy with your last commands`);
  const token = rand(12);
  r.cmdTokens.set(token, { name, at: now, s, chId, t, re, used: false });
  plEmit("command", (x) => (x === r ? { name, args: plText(arg, 2000), token } : undefined), { bgOnly: true });
  setTimeout(() => { const v = r.cmdTokens.get(token); if (v && !v.used && PL.run.get(r.key) === r) toast(`🧩 ${r.man.name} didn't answer /${name}`); }, 4000);
}

// ---- asking before a plugin sends: in the window the request came from (the PiP window, a panel,
// or a dialog on the page). The text is shown as text; Send can't be clicked for a moment, so a
// plugin can't time a click of yours onto it.
export function plAskSend(r, fr, s, c, text, re) {
  const where = s.dm ? dmTitle(s) : `#${c.name} in ${s.name}`;
  const surf = fr.surface === "pip" ? r.pip : fr.surface === "panel" ? r.panel : null;
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; tidy(); resolve(v); };
    const box = (doc) => {
      const send = mkElIn(doc, "button", { type: "button", class: "primary", text: "Send", disabled: true });
      const cancel = mkElIn(doc, "button", { type: "button", class: "ghost", text: "Cancel" });
      setTimeout(() => { send.disabled = false; }, 700);
      send.onclick = () => finish(true);
      cancel.onclick = () => finish(false);
      const parts = [
        mkElIn(doc, "div", { class: "pl-ask-head", ico: "puzzle", text: `${r.man.name} wants to send this as you to ${where}` + (re ? " (as a reply)" : "") }),
        mkElIn(doc, "div", { class: "pl-ask-text", text }),
        mkElIn(doc, "div", { class: "pl-ask-btns" }, cancel, send),
      ];
      return { parts, send, cancel };
    };
    let tidy = () => {};
    if (surf && surf.ask) {
      const { parts, cancel } = box(surf.ask.ownerDocument);
      surf.ask.textContent = "";
      surf.ask.append(...parts);
      surf.ask.hidden = false;
      surf.onClose = () => finish(false);
      cancel.focus();
      tidy = () => { surf.ask.hidden = true; surf.ask.textContent = ""; surf.onClose = null; };
    } else {
      const dlg = mkEl("dialog", { class: "pl-ask-dlg", "aria-label": "A plugin wants to send a message" });
      const { parts, cancel } = box(document);
      dlg.append(...parts);
      dlg.oncancel = (e) => { e.preventDefault(); finish(false); };
      document.body.append(dlg);
      dlg.showModal();
      cancel.focus();
      tidy = () => { if (dlg.open) dlg.close(); dlg.remove(); };
    }
    r.askClose = () => finish(false); // the plugin stops: the question goes
  });
}
// mkEl for another document (the PiP window)
export function mkElIn(doc, tag, props = {}, ...kids) {
  if (doc === document) return mkEl(tag, props, ...kids);
  const n = mkEl(tag, props, ...kids);
  return doc.adoptNode(n);
}
