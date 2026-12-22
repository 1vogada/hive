import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { boxFor, mentionsMe } from "../chat/incoming.js";
import { whereOf } from "../chat/message-links.js";
import { PL, plErr, plGranted } from "./plugins.js";
import { plEmit } from "./runtime.js";
import { plMsg, plVisible } from "./rpc.js";
import { plComposerPick } from "./surfaces.js";
import { plUse } from "./permissions.js";
import { aiHelperWhyAt } from "./ai-provider.js";

// ---- activity:read: what happens, never what it says (PLUGINS.md, "Overlay plugins"). Events "activity": {kind}
//   sent (I sent a message from the main message box), message {here, forMe} (someone else's, live: here = in the open
//   channel; elsewhere only when it's for me: a DM, a mention, a reply to me), typing {n} (how many others type in the
//   open channel), compose {state: "typing" | "cleared"} (me, in the main message box; at most every 5 s), error (a
//   message of mine couldn't be sent), idle / back (no input on the page for 90 s, and the first after that), focus /
//   blur (the window), channel (the open channel changed), thinking {beat} (below). No text, names, ids or channels.
// The thinking watch (Pip's "thinking along", after thinking.js in dsh-plugin-pip, © Ivan Iliev, MIT): the plugin hands
// Hive up to 40 words once (activity.watch); Hive watches the main message box for them and sends only the beats:
// start (a word appeared), stir (still pausing: 14 s, 38 s, 80 s), aha (typing again after a 2 s pause), nevermind (3+
// characters deleted within 7 s of the aha), stop, expire (3 min alone), reward (sent while thinking, or the sent text
// had a word). The draft itself never leaves Hive.
const ACT = { on: false, typing: -1, comp: false, compAt: 0, last: Date.now(), idle: false };
const TH = { pause: 2000, stir: [14000, 38000, 80000], grace: 7000, scratch: 3, cool: 20000, expire: 180000 };
const plActOn = (r) => !r.sid && plGranted(r, "activity:read");
const plActAny = () => { for (const r of PL.run.values()) if (plActOn(r)) return true; return false; };
function plActEmit(d, only = null) {
  plEmit("activity", (r) => ((!only || r === only) && plActOn(r) ? d : undefined));
  // the privacy dot and the recent-use log: a thinking beat is the one signal about my message box (the rest is timing)
  if (d.kind === "thinking" && only && plActOn(only)) plUse(only, "activity:read");
}
function plActInit() {
  if (ACT.on) return;
  ACT.on = true;
  const input = () => { ACT.last = Date.now(); if (ACT.idle) { ACT.idle = false; plActEmit({ kind: "back" }); } };
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) addEventListener(ev, input, { capture: true, passive: true });
  let mv = 0;
  addEventListener("pointermove", () => { const t = Date.now(); if (t - mv > 1000) { mv = t; input(); } }, { capture: true, passive: true });
  addEventListener("focus", () => plActEmit({ kind: "focus" }));
  addEventListener("blur", () => plActEmit({ kind: "blur" }));
  setInterval(() => {
    if (!plActAny()) return;
    if (!ACT.idle && Date.now() - ACT.last > 90000) { ACT.idle = true; plActEmit({ kind: "idle" }); }
    const now = Date.now();
    for (const r of PL.run.values()) if (r.watch && plActOn(r)) for (const beat of thAdvance(r.watch, now)) plActEmit({ kind: "thinking", beat }, r);
  }, 1000);
}
// the thinking watch, one per plugin: {re, st}
const thNew = (draft = "", cool = 0) => ({ phase: "idle", draft, at: 0, stir: 0, aha: 0, del: 0, cool });
const thActive = (st) => st.phase === "pondering" || st.phase === "aha";
function thObserve(w, text, now) {
  const st = w.st, has = (t) => w.re.test(t);
  if (text === st.draft) return [];
  if (!text) { const was = thActive(st); w.st = thNew(""); return was ? ["stop"] : []; }
  if (st.phase === "idle") {
    if (now >= st.cool && has(text) && !has(st.draft)) { w.st = { ...thNew(text), phase: "pondering", at: now }; return ["start"]; }
    st.draft = text;
    return [];
  }
  if (st.phase === "pondering") {
    if (!has(text)) { w.st = thNew(text); return ["stop"]; }
    if (text.length < st.draft.length) { Object.assign(st, { draft: text, at: now, stir: 0 }); return []; }
    if (now - st.at >= TH.pause) { Object.assign(st, { phase: "aha", draft: text, at: now, aha: now, del: 0 }); return ["aha"]; }
    Object.assign(st, { draft: text, at: now, stir: 0 });
    return [];
  }
  if (text.length < st.draft.length) {
    st.del += st.draft.length - text.length;
    if (st.del >= TH.scratch && now - st.aha <= TH.grace) { w.st = thNew(text, now + TH.cool); return ["nevermind", "stop"]; }
  }
  st.draft = text;
  return [];
}
function thAdvance(w, now) {
  const st = w.st;
  if (st.phase === "pondering") {
    if (now - st.at >= TH.expire) { w.st = thNew(st.draft); return ["expire"]; }
    let n = st.stir;
    while (n < TH.stir.length && now - st.at >= TH.stir[n]) n++;
    if (n > st.stir) { st.stir = n; return ["stir"]; }
  } else if (st.phase === "aha" && now - st.aha >= TH.grace) { w.st = thNew(st.draft, now + TH.cool); return ["stop"]; }
  return [];
}
// hooks: the main message box's input event, a send from it, a failed send, renderTyping, a live message
export function plActDraft(text) {
  if (!PL.run.size || !plActAny()) return;
  const now = Date.now(), t = String(text || "");
  if (t && (!ACT.comp || now - ACT.compAt > 5000)) { ACT.compAt = now; plActEmit({ kind: "compose", state: "typing" }); }
  else if (!t && ACT.comp) plActEmit({ kind: "compose", state: "cleared" });
  ACT.comp = !!t;
  for (const r of PL.run.values()) if (r.watch && plActOn(r)) for (const beat of thObserve(r.watch, t, now)) plActEmit({ kind: "thinking", beat }, r);
}
export function plActSent(text) {
  if (!PL.run.size || !plActAny()) return;
  ACT.comp = false;
  plActEmit({ kind: "sent" });
  for (const r of PL.run.values()) {
    if (!r.watch || !plActOn(r)) continue;
    const was = thActive(r.watch.st), beats = was || r.watch.re.test(String(text || "")) ? ["reward"] : [];
    if (was) beats.push("stop");
    r.watch.st = thNew("");
    for (const beat of beats) plActEmit({ kind: "thinking", beat }, r);
  }
}
export function plActErr() { if (PL.run.size && plActAny()) plActEmit({ kind: "error" }); }
export function plActTyping(n) { if (n === ACT.typing) return; ACT.typing = n; if (PL.run.size && plActAny()) plActEmit({ kind: "typing", n }); }
export function plActMsg(s, chId, m, open) {
  if (!plActAny() || m.s === s.me) return; // my own: "sent"
  const re = m.re && boxFor(s, chId).byId.get(m.re);
  const forMe = (!!s.dm && s.dm.kind === "dm") || mentionsMe(m.t, true, s) || (!!re && re.s === s.me);
  if (open || forMe) plActEmit({ kind: "message", here: !!open, forMe: !!forMe });
}
export function plActChan() {
  if (!plActAny()) return;
  const ta = $("text"), t = ta ? ta.value : "";
  ACT.comp = !!t;
  for (const r of PL.run.values()) if (r.watch) { const was = thActive(r.watch.st); r.watch.st = thNew(t); if (was) plActEmit({ kind: "thinking", beat: "stop" }, r); }
  plActEmit({ kind: "channel" });
}
export function plActWatch(r, words) {
  if (r.watch) throw plErr("too_many"); // once per start: a plugin can't probe the draft by changing its words
  // (and no letter+ next to the same letter, at most 4 "+" a word: "a+a+a+…" took the main thread for seconds a keypress)
  if (!Array.isArray(words) || words.length > 40 || words.some((w) => typeof w !== "string" || !/^(?:[a-z]\+?){2,24}$/i.test(w)
    || /([a-z])\+\1|([a-z])\2\+/.test(w.toLowerCase()) || (w.match(/\+/g) || []).length > 4)) throw plErr("bad_args");
  plActInit();
  // whole words, any case; a letter followed by + is "one or more" ("h+m+": hm, hmm, hmmm); nothing else is a pattern
  const ta = $("text");
  r.watch = { re: words.length ? new RegExp("(?:^|[^\\p{L}\\p{N}_])(?:" + words.join("|") + ")(?![\\p{L}\\p{N}_])", "iu") : /(?!)/, st: thNew(ta ? ta.value : "") };
  return true;
}
export function plComposerMenu(at) {
  const items = [];
  for (const r of PL.run.values()) {
    if (!plGranted(r, "ui:composer")) continue;
    const acts = [...r.actions.values()].filter((a) => a.where === "composer" && !a.pin);
    if (!acts.length) continue;
    items.push({ title: r.man.name + (r.sid ? " · server plugin" : "") });
    for (const a of acts) items.push({ label: a.label, icon: a.icon || "puzzle", run: () => plComposerPick(r, a) });
  }
  if (items.length) openMenu(at, items, { kind: "plugin", label: "Plugins", side: "top" });
}
// a message's menu: the plugins' entries. The label says whose it is (a plugin could name its entry "Delete message")
menuAdd("message", "plugin", { id: "plugins", name: "Plugin entries", short: "Plugins", icon: "puzzle", at: 10, make: ({ s, m }) => pluginMsgItems(s, m).map(({ name, from, tip, disabled, ...it }) => ({ ...it, label: name, hint: from, icon: it.icon || "puzzle", off: disabled ? tip : "" })) });
export function pluginMsgItems(s, m) {
  if (!PL.run.size || !plVisible(s, m) || m.local) return [];
  const out = [];
  for (const r of PL.run.values()) {
    if (r.sid && r.sid !== s.id) continue; // a server plugin: only on its own server's messages
    if (!plGranted(r, "ui:message")) continue;
    for (const a of r.actions.values()) {
      if (a.where !== "message") continue;
      const from = r.man.name + (r.sid ? " (server)" : ""), label = `${a.label} · ${from}`;
      if (a.ai) { // (ui:note) an entry that sends the message to the AI: only where this plugin may do that with it
        if (!plGranted(r, "ai:generate")) continue;
        const why = plMsgAiWhy(r, s, m);
        if (why) { out.push({ label, name: a.label, from, icon: a.icon, disabled: true, tip: why, run: () => toast(why, { ms: 7000 }) }); continue; }
      }
      out.push({ label, name: a.label, from, icon: a.icon, run: () => plMsgPick(r, a, s, m) });
    }
  }
  return out;
}
// why plugin r may not send message m to the AI from its message entry (null: it may). The channel's AI helper switch
// (threads follow their channel), never user only, and the message API's AI rule (no disappearing or unsent ones).
function plMsgAiWhy(r, s, m) {
  if (!plVisible(s, m, r)) return "Disappearing messages and messages that aren't sent yet never go to an AI.";
  if (!String(m.t || "").trim()) return "This message has no text.";
  return aiHelperWhyAt(s, whereOf(s, m).ch);
}
// a click on one of its message entries: the plugin gets that one message (and may put a note under it, ui:note)
function plMsgPick(r, a, s, m) {
  if (PL.run.get(r.key) !== r || !plGranted(r, "ui:message") || r.actions.get(a.id) !== a) return;
  if (!plVisible(s, m, r)) return toast("This plugin can't be given that message (disappearing, or from someone you blocked).", { ms: 6000 }); // (an AI plugin's ordinary entry too)
  if (a.ai) { const why = !plGranted(r, "ai:generate") ? "It may not use your AI key." : plMsgAiWhy(r, s, m); if (why) return toast(why, { ms: 7000 }); }
  const k = s.id + "|" + m.id;
  r.handed.delete(k); r.handed.set(k, { s, m });
  while (r.handed.size > 200) r.handed.delete(r.handed.keys().next().value);
  r.clickUntil = Date.now() + 10000; // its own entry: a click on its thing (plGesture)
  plEmit("action", (x) => (x === r && plGranted(r, "ui:message") ? { id: a.id, where: "message", message: plMsg(r, s, m) } : undefined), { bgOnly: true });
}
