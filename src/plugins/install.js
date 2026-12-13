import { store, toast } from "../core/helpers.js";
import { saveBar } from "../ui/save-bar.js";
import { mkEl } from "../server/settings-dialog.js";
import { confirmBox } from "../ui/dialogs.js";
import { usP, usRefresh, usSelect } from "../settings/page.js";
import {
  PL, PL_PERM_UI, PL_STATES, plDeclared, plOptOf, plRecState, plReg, plReservedId, plSave, plStateOk, PLUGIN_DATA,
  PLUGIN_PERMS,
} from "./plugins.js";
import { plSource } from "./source.js";
import { plFromUrl, plLoadBuiltin } from "./pictures.js";
import { plMayRun, plSalt, plStart, plStop } from "./runtime.js";
import { plPermManager, plUseForget } from "./permissions.js";

// ---- installing, permissions, removing
// the review dialog: what it is, where it's from, its fingerprint, and a tick per permission.
// Resolves to {granted, sendOk} or null.
export function plReview(info, { title, ok, old = null } = {}) {
  const { man } = info;
  return new Promise((resolve) => {
    const dlg = mkEl("dialog", { class: "pl-dlg", "aria-label": title });
    const outside = info.src !== "builtin";
    const from = info.src === "builtin" ? "Hosted with Hive: " + (plSource().url || "") + man.id + "/ (checked against the plugin list's fingerprints)" : info.src === "url" ? "From " + info.url : "From the file " + (info.file || "");
    // (permissions, Android-style) required ones: shown, locked on (no means Cancel); optional ones: a state each
    // (careful ones start at "Ask every time", the rest Allowed, or asked for plugins from outside Hive)
    const states = new Map();
    const permList = mkEl("div", { class: "pl-perm-list" });
    const why = (p) => man.reasons && man.reasons[p] ? mkEl("span", { class: "us-desc plm-why", text: "Why: " + man.reasons[p] }) : null;
    for (const p of man.permissions) {
      const d = PLUGIN_PERMS[p];
      const isNew = old && !(old.seen || []).includes(p);
      permList.append(mkEl("div", { class: "pl-perm pl-perm-req", "data-plp": p }, mkEl("span", { class: "plm-ico", ico: (PL_PERM_UI[p] || {}).ico || "puzzle", "aria-hidden": "true" }),
        mkEl("span", { class: "pl-perm-text" },
          mkEl("span", { class: "pl-perm-label", text: d.label }, mkEl("span", { class: "us-pill", text: "required" }), d.risk >= 2 && mkEl("span", { class: "us-pill bad", text: "careful" }), isNew && mkEl("span", { class: "us-pill warn", text: "new" })),
          why(p), mkEl("span", { class: "us-desc", text: d.desc }))));
    }
    for (const p of plOptOf(man)) {
      const d = PLUGIN_PERMS[p];
      const isNew = old && !(old.seen || []).includes(p);
      const id = "plp-" + p.replace(/[^a-z]/g, "-");
      // (what it reads or does as you starts at Ask every time, like a phone's runtime permissions; menu entries and other
      // harmless ones Allowed, unless it comes from outside Hive)
      const st0 = old && !isNew ? plRecState(old, man, p) : d.risk >= 2 || (PL_PERM_UI[p] && PL_PERM_UI[p].sens) || (outside && d.risk >= 1) ? "ask" : "allow";
      const sel = usSelect(id, Object.entries(PL_STATES).filter(([k]) => plStateOk(p, k)), st0 === "off" ? "ask" : st0, () => {});
      states.set(p, sel);
      permList.append(mkEl("div", { class: "pl-perm pl-perm-opt", "data-plp": p }, mkEl("span", { class: "plm-ico", ico: (PL_PERM_UI[p] || {}).ico || "puzzle", "aria-hidden": "true" }),
        mkEl("span", { class: "pl-perm-text" },
          mkEl("label", { class: "pl-perm-label", for: id, text: d.label }, mkEl("span", { class: "us-pill", text: "optional" }), d.risk >= 2 && mkEl("span", { class: "us-pill bad", text: "careful" }), isNew && mkEl("span", { class: "us-pill warn", text: "new" })),
          why(p), mkEl("span", { class: "us-desc", text: d.desc })), sel));
    }
    if (!plDeclared(man).length) permList.append(usP("It asks for no permissions."));
    else if (man.permissions.length) permList.prepend(usP(plOptOf(man).length ? "Required: it can't work without these (to say no, Cancel). Optional: yours to set, now and later in Permissions." : "It needs all of these to work: to say no, Cancel. You can turn it off or remove it at any time.", "us-desc small"));
    let askSend = null;
    if (plDeclared(man).includes("messages:send")) {
      askSend = mkEl("input", { type: "checkbox", id: "plp-asksend" });
      askSend.checked = !(old && old.sendOk);
      permList.append(mkEl("label", { class: "pl-perm pl-sub", for: "plp-asksend" }, askSend,
        mkEl("span", { class: "pl-perm-text" }, mkEl("span", { class: "pl-perm-label", text: "Ask me before each message it sends" }), mkEl("span", { class: "us-desc", text: "Recommended. Off: it can post up to 10 messages a minute without asking." }))));
    }
    const cancel = mkEl("button", { type: "button", class: "ghost", text: "Cancel" });
    const okB = mkEl("button", { type: "button", class: "primary", text: ok });
    const done = (v) => { if (dlg.open) dlg.close(); dlg.remove(); resolve(v); };
    cancel.onclick = () => done(null);
    dlg.oncancel = (e) => { e.preventDefault(); done(null); };
    okB.onclick = () => {
      const st = Object.fromEntries([...states].map(([p, s]) => [p, s.value]));
      done({ granted: [...man.permissions, ...plOptOf(man).filter((p) => st[p] === "allow")], states: st, sendOk: askSend ? !askSend.checked : false });
    };
    const changed = old && old.hash && old.hash !== info.hash;
    dlg.append(...[
      mkEl("h3", { text: title }),
      mkEl("div", { class: "pl-dlg-meta" }, mkEl("b", { text: man.name }), ` ${man.version}`, man.author ? ` · by ${man.author}` : ""),
      man.description && mkEl("p", { class: "us-desc", text: man.description }),
      mkEl("p", { class: "us-desc pl-from", text: from }),
      outside && mkEl("p", { class: "pl-warn", itext: "⚠ This plugin's code does not come from Hive. It runs walled off from your keys, account and the rest of Hive, and can only use what you allow below. Still, anything you let it read it could try to pass on, so only install plugins from people you trust." }),
      mkEl("div", { class: "pl-fp" }, mkEl("span", { class: "us-desc", text: changed ? "New code fingerprint (SHA-256):" : "Code fingerprint (SHA-256):" }), mkEl("code", { text: info.hash })),
      changed && mkEl("p", { class: "us-desc", text: "Was: " + old.hash }),
      outside && mkEl("p", { class: "us-desc", text: "Hive keeps this exact code on this device. It never updates by itself: a new version shows a new fingerprint and needs your OK again." }),
      man.unknown.length > 0 && mkEl("p", { class: "us-desc", text: "Not supported by this Hive (ignored): " + man.unknown.join(", ") }),
      mkEl("h4", { text: "What it may do" }),
      permList,
      saveBar(okB, { before: cancel, track: false })].filter((x) => x != null && x !== false && x !== ""));
    document.body.append(dlg);
    dlg.showModal();
    okB.focus();
  });
}
export async function plInstall(info) {
  const reg = plReg(), old = reg.list[info.man.id];
  if ((plReservedId(info.man.id) && info.src !== "builtin") || (old && old.src !== info.src && (old.src === "builtin" || info.src === "builtin"))) throw new Error(`"${info.man.id}" is the id of a plugin built into Hive`);
  const ans = await plReview(info, { title: old ? `Update "${info.man.name}"?` : `Install "${info.man.name}"?`, ok: old ? "Update" : "Install", old });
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
// (permissions, Android-style) a plugin card's Permissions: the permission manager, on that plugin
export function plPermsFlow(id) { plPermManager({ key: id }); }
export function plRestart(id) { const was = PL.run.has(id); plStop(id); PL.stopped.delete(id); if (was || plMayRun(plReg().list[id])) plStart(id); usRefresh(); }
export async function plSetOn(id, on) {
  const reg = plReg();
  let rec = reg.list[id];
  if (!rec && on) { // a built-in one, the first time: review first
    const b = PL.built.get(id) || await plLoadBuiltin(id);
    if (!b || !b.man) return toast("That plugin couldn't be loaded");
    await plInstall({ man: b.man, code: b.code, hash: b.hash, files: b.files, src: "builtin" });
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
  if (!(await confirmBox({ title: `Remove "${name}"?`, text: rec.src === "builtin" ? "It stops, its permissions and its data on this device are deleted. You can turn it on again later." : "It stops, and its code, permissions and data are deleted from this device.", ok: "Remove" }))) return;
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
