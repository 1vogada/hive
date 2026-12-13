import { withFeedback } from "../ui/feedback.js";
import { mkEl } from "../server/settings-dialog.js";
import { usBtn, usH, usHr, usIsOpen, usP, usRefresh, usRow, usSwitch } from "../settings/page.js";
import { PL, plDeclared, plIsOpt, plRecState, plReg, plSave, PLUGIN_BUILTIN_REG, PLUGIN_PERMS } from "./plugins.js";
import { plFp } from "./manifests.js";
import { hasOwn } from "./source.js";
import { plIconEl, plLoadBuiltin, plName, plRegEntry } from "./pictures.js";
import { plStart } from "./runtime.js";
import { plOvSetOff } from "./overlay.js";
import { plCheckUpdate, plPermsFlow, plRemove, plSetOn } from "./install.js";
import { plPermManager } from "./permissions.js";
import {
  plApplyUpdate, plCheckUpdates, plDevFlow, plFileFlow, plSourceBox, plUpdateInfo, plUrlFlow,
} from "./updates.js";
import { usServerPlugins } from "./server-plugins.js";
import { plGallery } from "./gallery.js";

// ---- Settings → Plugins
// Since 10 Nov 2026 (the plugin store) it lists only what I installed: the plugins hosted with Hive are found and turned
// on in Browse plugins (plGallery), the way in at the top and in the empty state.
export function usPlugins(el) {
  const reg = plReg();
  el.append(mkEl("div", { class: "us-card pl-store" },
    mkEl("div", { class: "pl-store-text" }, mkEl("b", { text: "Find plugins in Browse plugins" }),
      mkEl("p", { class: "us-desc", text: "Every plugin hosted with Hive, with what it may do. Turn one on there and it shows up here." })),
    mkEl("button", { type: "button", class: "primary", ico: "search", text: "Browse plugins", "data-plg-open": "user", onclick: () => plGallery() }))); // (the gallery)
  el.append(usP("Plugins add features to Hive. Each one runs walled off in a sandbox: it never sees your keys, your account, your servers' secrets or the rest of the page, and has no internet access. It only gets what it's allowed."));
  el.append(mkEl("div", { class: "us-btns" }, mkEl("button", { type: "button", ico: "shield", text: "Permission manager", "data-plm-open": "1", onclick: () => plPermManager() }))); // (permissions)
  el.append(mkEl("h2", { class: "us-h pl-scope-h", ico: "puzzle", text: "Your plugins" }));
  el.append(usP("Your own choice, on this device: they work wherever you are (every server and DM), as far as you allow. They and their data stay on this device."));
  const hosted = Object.values(reg.list).filter((r) => r.src === "builtin");
  const own = Object.values(reg.list).filter((r) => r.src !== "builtin");
  const missing = hosted.map((r) => r.id).filter((id) => hasOwn(PLUGIN_BUILTIN_REG, id) && !PL.built.has(id)); // (for "Update available")
  if (missing.length) Promise.all(missing.map(plLoadBuiltin)).then(() => { if (usIsOpen()) usRefresh(); });
  if (!hosted.length && !own.length) el.append(mkEl("div", { class: "us-card pl-empty" },
    mkEl("p", { text: "No plugins yet." }),
    mkEl("button", { type: "button", class: "primary", ico: "search", text: "Browse plugins", onclick: () => plGallery() })));
  for (const rec of hosted.sort((a, b) => plName(a.id).localeCompare(plName(b.id)))) el.append(plCard(rec.id, rec));
  if (hosted.length) {
    el.append(usH("Updates"));
    el.append(plSourceBox("user"));
    el.append(usRow({ title: "Install updates automatically", id: "plAuto", desc: "When a plugin you use gets a new version that asks for nothing new. One that asks for more always waits for you.",
      ctl: usSwitch("plAuto", reg.auto !== false, (v) => { reg.auto = !!v; plSave(); if (v) plCheckUpdates().then(() => {}, () => {}); }) }));
  }
  if (own.length || reg.dev) {
    el.append(usH("From a link or a file"));
    if (!own.length) el.append(usP("None yet."));
    for (const rec of own) el.append(plCard(rec.id, rec));
  }
  el.append(usHr(), usH("Developer mode"));
  el.append(usRow({ title: "Allow plugins from outside Hive", id: "plDev", desc: "Install plugins from a link or a file. Off by default: their code isn't checked by anyone.",
    ctl: usSwitch("plDev", reg.dev, (v) => plDevFlow(v)) }));
  if (reg.dev) el.append(mkEl("div", { class: "us-btns" }, usBtn("Install from a link…", plUrlFlow), usBtn("Install from a file…", plFileFlow)));
  usServerPlugins(el);
  el.append(usP("How plugins work, what they can and can't do, and how to write one: PLUGINS.md in Hive's code."));
}
function plCard(id, rec) {
  const b = PL.built.get(id);
  const man = rec ? (rec.src === "builtin" && typeof rec.code !== "string" ? (b && b.man) || rec.manifest : rec.manifest) : b && b.man; // (mine: the version I approved)
  const up = rec ? plUpdateInfo(id) : null;
  if (!man && !b && (!rec || rec.src === "builtin")) return mkEl("div", { class: "us-card pl-card" }, mkEl("div", { class: "us-desc", text: `${plName(id)}: loading…` }));
  if (!man) return mkEl("div", { class: "us-card pl-card" }, mkEl("div", { class: "us-desc", text: `${id}: couldn't be loaded${b && b.err ? " (" + b.err + ")" : ""}` }));
  const running = PL.run.has(id), stopped = PL.stopped.get(id);
  const on = !!(rec && rec.on);
  const sw = usSwitch("pl-on-" + id, on, (v) => plSetOn(id, v));
  sw.setAttribute("aria-label", `${man.name} on`);
  const pills = [mkEl("span", { class: "us-pill", text: "v" + man.version }),
    mkEl("span", { class: "us-pill" + (rec && rec.src !== "builtin" ? " warn" : ""), text: !rec || rec.src === "builtin" ? "Hosted with Hive" : rec.src === "url" ? "From a link" : "From a file" })];
  if (up && !up.down) pills.push(mkEl("span", { class: "us-pill warn", text: "Update: " + up.to }));
  if ((!rec || rec.src === "builtin") && b && b.stale) pills.push(mkEl("span", { class: "us-pill", title: b.stale, text: "Saved copy" }));
  if (stopped) pills.push(mkEl("span", { class: "us-pill bad", text: "Stopped: " + stopped }));
  else if (on && running) pills.push(mkEl("span", { class: "us-pill ok", text: "Running" }));
  else if (on && rec.src !== "builtin" && !plReg().dev) pills.push(mkEl("span", { class: "us-pill", text: "Off while developer mode is off" }));
  // (permissions) what it holds as I set it: Allowed (and only while its window is open), the ones it asks for first
  const cfg = rec ? plDeclared(man).filter((p) => hasOwn(PLUGIN_PERMS, p)).map((p) => [p, plRecState(rec, man, p)]) : [];
  const granted = cfg.filter(([, st]) => st === "allow" || st === "open").map(([p]) => p);
  const asks = cfg.filter(([, st]) => st === "ask").map(([p]) => PLUGIN_PERMS[p].label), denied = cfg.filter(([, st]) => st === "deny" || st === "off").map(([p]) => PLUGIN_PERMS[p].label);
  const waiting = rec ? man.permissions.filter((p) => !(rec.seen || []).includes(p)) : [];
  const perms = mkEl("ul", { class: "pl-granted" }, ...granted.map((p) => mkEl("li", { text: PLUGIN_PERMS[p].label + (plRecState(rec, man, p) === "open" ? " (only while its window is open)" : "") + (plIsOpt(man, p) ? " · optional" : "") + (p === "messages:send" ? (rec.sendOk ? " (without asking)" : " (asks each time)") : "") })));
  const btns = mkEl("div", { class: "us-btns" });
  let upBox = null;
  if (up) { // a newer (or, explicitly, an older) version on the plugin site: what changes, what it asks for, one button
    const ub = mkEl("button", { type: "button", class: up.down ? "" : "primary", text: up.down ? "Install older version…" : "Update", "data-fb": "pl-up-" + id });
    ub.onclick = () => withFeedback(ub, () => plApplyUpdate(id, { down: up.down }), { busy: "Updating…", fail: "Not updated" });
    upBox = mkEl("div", { class: "pl-update" },
      mkEl("p", { class: "us-desc", text: up.down ? `The plugin site now has an older version, ${up.to} (you have ${up.from}). Yours stays unless you choose otherwise.` : `Update available: ${up.from} → ${up.to}` }),
      up.changes && mkEl("p", { class: "us-desc pl-changes", text: up.changes }),
      up.newPerms.length > 0 && mkEl("p", { class: "pl-warn", text: "It asks for more: " + up.newPerms.map((p) => PLUGIN_PERMS[p].label).join(", ") + ". Updating shows them to you first." }),
      up.gone.length > 0 && mkEl("p", { class: "us-desc", text: "No longer asks for: " + up.gone.map((p) => PLUGIN_PERMS[p].label).join(", ") }),
      mkEl("div", { class: "us-btns" }, ub));
  }
  if (rec) { const pb = usBtn("Permissions", () => plPermsFlow(id)); pb.setAttribute("aria-label", `Permissions of ${man.name}`); btns.append(pb); }
  if (rec && rec.src === "url") { const u = usBtn("Check for update", null); u.onclick = () => withFeedback(u, () => plCheckUpdate(id), { busy: "Checking…", fail: "Couldn't check" }); btns.append(u); }
  if (rec) btns.append(usBtn("Remove", () => plRemove(id)));
  if (stopped && rec && rec.on) btns.append(usBtn("Start again", () => { PL.stopped.delete(id); plStart(id); usRefresh(); }));
  return mkEl("div", { class: "us-card pl-card", "data-pl": id },
    mkEl("div", { class: "pl-card-head" }, mkEl("div", { class: "pl-card-title" }, plIconEl(!rec || rec.src === "builtin" ? plRegEntry(id) : null, "sm"), mkEl("b", { text: man.name }), ...pills), sw),
    man.description && mkEl("p", { class: "us-desc", text: man.description }),
    rec && granted.includes("ui:overlay") && usRow({ title: "Show on the chat", id: "pl-ov-" + id, cls: "pl-ov-row", // (ui:overlay)
      desc: "Over the messages of the channel you have open. Not on Home or while the tab is in the background.", ctl: usSwitch("pl-ov-" + id, !rec.ovOff, (v) => plOvSetOff(id, !v)) }),
    mkEl("p", { class: "us-desc", text: [man.author && "By " + man.author, rec && rec.url && "From " + rec.url, rec && rec.file && "From the file " + rec.file].filter(Boolean).join(" · ") }),
    rec && (granted.length ? mkEl("div", {}, mkEl("div", { class: "us-desc", text: "Allowed:" }), perms) : mkEl("p", { class: "us-desc", text: "Allowed: nothing" })),
    asks.length > 0 && mkEl("p", { class: "us-desc", text: "Asks you first: " + asks.join(", ") }),
    denied.length > 0 && mkEl("p", { class: "us-desc", text: "Denied: " + denied.join(", ") }),
    waiting.length > 0 && mkEl("p", { class: "pl-warn", text: "It asks for more than before: " + waiting.map((p) => PLUGIN_PERMS[p].label).join(", ") + ". Open Permissions to decide." }),
    upBox,
    rec && rec.hash && mkEl("p", { class: "us-desc pl-fp-line", title: rec.hash, text: "Fingerprint " + plFp(rec.hash) + "…" }),
    btns);
}
