import { store, toast } from "../core/helpers.js";
import { fmDrop, fmGroup, fmMore, fmNote, fmPill, fmSwitch, fmText } from "../kit/form.js";
import { confirmBox } from "../ui/dialogs.js";
import { usRefresh } from "../settings/page.js";
import {
  PL, PL_PERM_UI, PL_STATES, plDeclared, plOptOf, plRecState, plReg, plReservedId, plSave, plStateOk, PLUGIN_DATA,
  PLUGIN_PERMS,
} from "./plugins.js";
import { plFail } from "./manifests.js";
import { plSource } from "./source.js";
import { plForgetBuilt, plFromUrl, plLoadAsked, plLoadWhy } from "./pictures.js";
import { plMayRun, plSalt, plStart, plStop } from "./runtime.js";
import { plByRisk, plFace, plFrom, plNamed, plPermRow, plSays, plStep } from "./parts.js";
import { plPermManager, plUseForget } from "./permissions.js";

// ---- adding, permissions, removing
// the review before a plugin's code runs: what it is, what it can't work without (no to one of them is Cancel), what is
// mine to decide (each optional permission a state), where its code comes from with its fingerprint. In the open window w
// (Browse plugins) it is the next step there, else a window of its own (parts.js plStep).
// Resolves to {granted, states, sendOk} or null.
export function plReview(info, { title, ok, old = null, w = null } = {}) {
  const { man } = info, outside = info.src !== "builtin", opt = plByRisk(plOptOf(man)), changed = !!(old && old.hash && old.hash !== info.hash);
  const isNew = (p) => !!old && !(old.seen || []).includes(p), states = new Map();
  const badges = (p) => [isNew(p) && fmPill("new", "warn")];
  // (what it reads or does as you starts at Ask every time, like a phone's runtime permissions; menu entries and other
  // harmless ones Allowed, unless it comes from outside Hive)
  const start = (p) => { const d = PLUGIN_PERMS[p], st = old && !isNew(p) ? plRecState(old, man, p) : d.risk >= 2 || (PL_PERM_UI[p] && PL_PERM_UI[p].sens) || (outside && d.risk >= 1) ? "ask" : "allow"; return st === "off" ? "ask" : st; };
  const mine = opt.map((p) => {
    const sel = fmDrop({ id: "plp-" + p.replace(/[^a-z]/g, "-"), options: Object.entries(PL_STATES).filter(([k]) => plStateOk(p, k)), value: start(p) });
    states.set(p, sel);
    return plNamed(plPermRow({ p, man, open: true, badges: badges(p), ctl: sel, cls: "wide" }), PLUGIN_PERMS[p].label);
  });
  const askSend = plDeclared(man).includes("messages:send") && fmSwitch({ icon: "hand", title: "Ask me before each message it sends", id: "plp-asksend", desc: "Recommended. Without it, it can post up to 10 messages a minute under your name.", on: !(old && old.sendOk), set: () => {} });
  const src = plSource().url || "";
  return plStep(w, { title, sub: outside ? `${info.src === "url" ? "From a link" : "From a file"}, not checked by Hive` : man.description, pic: plFace(man.id, outside), ok, cls: "pl-review", body: [
    outside && man.description && fmText(plSays(man.description), "muted"),
    outside && fmNote({ tone: "warn", title: "Its code doesn't come from Hive, and nobody checked it", text: "It runs walled off from your keys, your account and the rest of Hive, and can only use what you allow here. Still, it could try to pass on anything you let it read. Only add plugins from people you trust." }),
    changed && outside && fmNote({ icon: "refresh", title: "This is other code than you have now", text: "Its fingerprint is new. Hive keeps running the code you approved until you say yes here." }),
    man.permissions.length > 0 && fmGroup({ title: "It can't work without", desc: "To say no to one of these, cancel. You can turn the plugin off or remove it at any time." }, plByRisk(man.permissions).map((p) => plPermRow({ p, man, open: true, badges: badges(p) }))),
    (mine.length > 0 || askSend) && fmGroup({ title: "Yours to decide", desc: "Now, and later on the plugin's page." }, mine, askSend),
    !plDeclared(man).length && fmNote({ tone: "ok", title: "It asks for no permissions", text: "It can't see or do anything of yours." }),
    man.unknown.length > 0 && fmText(`This Hive doesn't know these, so it won't get them: ${man.unknown.join(", ")}.`),
    fmMore({ label: "Where its code comes from", desc: outside ? "From outside Hive." : "Hosted with Hive, and checked against the plugin list.", icon: "info", open: outside },
      plFrom({ man, hash: info.hash, src: info.src, url: outside ? info.url : src && src + man.id + "/", file: info.file, was: old && old.hash }),
      outside && fmText("Hive keeps this exact code on this device. It never updates by itself: new code shows its new fingerprint and needs your yes again."))].filter(Boolean),
    run: () => {
      const st = Object.fromEntries([...states].map(([p, s]) => [p, s.value]));
      return { granted: [...man.permissions, ...opt.filter((p) => st[p] === "allow")], states: st, sendOk: askSend ? !askSend.querySelector("input").checked : false };
    } });
}
// throws when this plugin may not have its id: one from outside never takes the place of one hosted with Hive, or the other way
export function plIdFree(info) {
  const old = plReg().list[info.man.id];
  if ((plReservedId(info.man.id) && info.src !== "builtin") || (old && old.src !== info.src && (old.src === "builtin" || info.src === "builtin"))) throw new Error(`"${info.man.id}" is the id of a plugin built into Hive`);
}
// add it, or update it to this code: the review first. w: the window it is a step of (Browse plugins)
export async function plInstall(info, { w = null } = {}) {
  plIdFree(info);
  const reg = plReg(), old = reg.list[info.man.id];
  const ans = await plReview(info, { title: old ? `Update ${info.man.name} to ${info.man.version}?` : `Add ${info.man.name}?`, ok: old ? "Update" : "Add it", old, w });
  if (!ans) return false;
  plStop(info.man.id);
  PL.stopped.delete(info.man.id);
  const rec = { id: info.man.id, src: info.src, manifest: info.man, hash: info.hash, granted: ans.granted, states: ans.states || {}, seen: plDeclared(info.man),
    on: true, sendOk: ans.sendOk, salt: (old && old.salt) || plSalt(), at: Date.now() };
  if (old && old.denials) rec.denials = old.denials; // (permissions) Denys so far stay
  rec.code = info.code; // pinned: what I approved is what runs (plugins hosted with Hive too: updates go through plApplyUpdate)
  if (info.src === "builtin") { rec.ver = info.man.version; rec.files = { ...(info.files || {}) }; }
  if (info.url) rec.url = info.url;
  if (info.file) rec.file = info.file;
  reg.list[rec.id] = rec;
  plSave();
  plStart(rec.id);
  return true;
}
// (permissions, Android-style) Permissions in a plugin's menu: the permission manager, on that plugin
export function plPermsFlow(id) { plPermManager({ key: id }); }
export function plRestart(id) {
  const rec = plReg().list[id], b = PL.built.get(id), was = PL.run.has(id);
  plStop(id);
  PL.stopped.delete(id);
  if (rec && rec.src === "builtin" && typeof rec.code !== "string" && b && !b.man) plForgetBuilt(id); // (its code couldn't be loaded before: that is tried again too)
  if (was || plMayRun(rec)) plStart(id);
  usRefresh();
}
export async function plSetOn(id, on, { w = null } = {}) {
  const reg = plReg();
  let rec = reg.list[id];
  if (!rec && on) { // a built-in one, the first time: review first
    const b = await plLoadAsked(id);
    if (!b || !b.man) { if (w) throw plFail(plLoadWhy(id)); return toast(plLoadWhy(id)); }
    await plInstall({ man: b.man, code: b.code, hash: b.hash, files: b.files, src: "builtin" }, { w });
    return usRefresh();
  }
  if (!rec) return;
  rec.on = !!on;
  plSave();
  if (on) { PL.stopped.delete(id); plStart(id); } else plStop(id);
  usRefresh();
}
export async function plRemove(id) {
  const rec = plReg().list[id];
  if (!rec) return;
  const name = (rec.manifest && rec.manifest.name) || id;
  if (!(await confirmBox({ title: `Remove ${name}?`, text: rec.src === "builtin" ? "It stops. What you allowed it and what it saved on this device are deleted. You can add it again from Browse plugins." : "It stops. Its code, what you allowed it and what it saved are deleted from this device.", ok: "Remove", icon: "trash" }))) return;
  plStop(id);
  PL.stopped.delete(id);
  delete plReg().list[id];
  plSave();
  store.del(PLUGIN_DATA + id);
  plUseForget((k) => k === id); // (permissions) its recent use goes too
  usRefresh();
}
export async function plCheckUpdate(id) {
  const rec = plReg().list[id];
  if (!rec || rec.src !== "url") return;
  const info = await plFromUrl(rec.url);
  if (info.man.id !== id) throw new Error("The link now has a different plugin (" + info.man.id + ")");
  if (info.hash === rec.hash) return "No update: the code is the same";
  if (!(await plInstall(info))) return "Not updated";
  return "Updated";
}
