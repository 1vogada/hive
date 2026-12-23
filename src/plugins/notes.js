import { plText } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { boxFor } from "../chat/incoming.js";
import { cur } from "../render/render.js";
import { T } from "../threads/rules.js";
import { PL, plCanRead, plErr, plLine } from "./plugins.js";
import { plEmit } from "./runtime.js";
import { plCurrent, plVisible } from "./rpc.js";

// ---- ui:note: a plugin's small note under a message (a translation), drawn by Hive, on this device only
// PL.notes: "<server id>|<message id>" → Map(instance key → {r, title, text, close, t0}). Memory only: gone on reload,
// never posted, never stored. A plugin may put one under a message it got through its own message entry, or under one
// of the open channel's messages it may read anyway. A note goes when its plugin stops or the message is edited.
const PL_NOTES_MAX = 300;
function plNoteTarget(r, id) {
  let h = null;
  for (const v of r.handed.values()) if (String(v.m.id) === id) h = v;
  if (h && r.sid && h.s.id !== r.sid) h = null;
  if (!h && plCanRead(r)) {
    const x = plCurrent(r), m = x && boxFor(x.s, x.c.id).byId.get(id);
    if (m) h = { s: x.s, m };
  }
  if (!h || h.m.deleted || h.m.local || !plVisible(h.s, h.m, r)) throw plErr("not_found", "That isn't a message this plugin was given.");
  return h;
}
export function plNoteShow(r, a) {
  const { s, m } = plNoteTarget(r, a.id);
  const text = plText(a.text || "", 4000).trim(), title = plLine(a.title || "", 80);
  if (!text && !title) throw plErr("empty");
  const k = s.id + "|" + m.id, per = PL.notes.get(k) || new Map();
  per.set(r.key, { r, title, text, close: plLine(a.close || "", 24) || "Hide", t0: String(m.t || "") });
  PL.notes.delete(k); PL.notes.set(k, per); // the newest last; the oldest go first
  while (PL.notes.size > PL_NOTES_MAX) PL.notes.delete(PL.notes.keys().next().value);
  plNoteDraw(s, m);
  return true;
}
export function plNoteHide(r, id) {
  let hit = false;
  for (const [k, per] of PL.notes) {
    if (!k.endsWith("|" + id) || !per.has(r.key)) continue;
    const n = per.get(r.key);
    per.delete(r.key); hit = true;
    if (!per.size) PL.notes.delete(k);
    const h = [...r.handed.values()].find((v) => String(v.m.id) === id), x = plCurrent(r);
    const s = h ? h.s : x && x.s, m = h ? h.m : x && boxFor(x.s, x.c.id).byId.get(id);
    if (s && m && n) plNoteDraw(s, m);
  }
  return hit;
}
// plStop's hook: its notes go (the ones on screen too)
export function plNotesGone(r) {
  r.handed.clear();
  let any = false;
  for (const [k, per] of PL.notes) if (per.delete(r.key)) { any = true; if (!per.size) PL.notes.delete(k); }
  if (any) for (const el of document.querySelectorAll(".pl-note")) if (el.dataset.key === r.key) { const box = el.parentElement; el.remove(); if (box && !box.childElementCount) box.remove(); }
}
// appendMessage's hook: the notes under m, or null
export function plNotesEl(s, m) {
  const k = s.id + "|" + m.id, per = PL.notes.get(k);
  if (!per) return null;
  const box = mkEl("div", { class: "pl-notes" });
  for (const [key, n] of [...per]) {
    if (PL.run.get(key) !== n.r || n.t0 !== String(m.t || "")) { per.delete(key); continue; } // stopped, or the message was edited
    const close = mkEl("button", { type: "button", class: "linkish pl-note-close", text: n.close, onclick: (e) => {
      e.stopPropagation();
      per.delete(key);
      if (!per.size) PL.notes.delete(k);
      plNoteDraw(s, m);
      plEmit("note", (x) => (x === n.r ? { id: String(m.id), action: "close" } : undefined), { bgOnly: true });
    } });
    const el = mkEl("div", { class: "pl-note", title: `Only you see this, on this device. From the plugin ${n.r.man.name}; not posted, not saved.` },
      n.text && mkEl("div", { class: "pl-note-text", dir: "auto", text: n.text }),
      mkEl("div", { class: "pl-note-foot" }, mkEl("span", { class: "pl-note-who", ico: "puzzle", text: [n.title, n.r.man.name + (n.r.sid ? " (server)" : "")].filter(Boolean).join(" · ") }),
        mkEl("span", { "aria-hidden": "true", text: "·" }), close));
    el.dataset.key = key;
    box.append(el);
  }
  if (!per.size) PL.notes.delete(k);
  return box.childElementCount ? box : null;
}
// one message's notes again, where it is on screen (the channel and the thread panel)
function plNoteDraw(s, m) {
  for (const [log, here] of [[$("log"), cur() === s], [$("threadLog"), T.s === s], [$("splitLog"), true]]) {
    const row = here && log && log.querySelector(`.msg[data-id="${CSS.escape(String(m.id))}"]`);
    const body = row && row.querySelector(":scope > .body");
    if (!body) continue;
    const old = body.querySelector(":scope > .pl-notes"), el = plNotesEl(s, m);
    if (old) { if (el) old.replaceWith(el); else old.remove(); continue; }
    if (!el) continue;
    const before = body.querySelector(":scope > .reacts, :scope > .thread-bar, :scope > .dstat, :scope > .seen-heads");
    if (before) before.before(el); else body.append(el);
    emojify(el);
  }
}
