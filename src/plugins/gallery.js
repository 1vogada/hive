import { P } from "../shared/governance.js";
import { DEMO } from "../core/constants.js";
import { b64u, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { fbText, metaVerdict, saveBar, sendGov } from "../ui/save-bar.js";
import { ECDSA, signEvent, uidOf } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { enqueue, sendMeta } from "../server/lifecycle.js";
import { handleRow, iCan } from "../server/governance.js";
import { sendSealed } from "../protected/keys.js";
import { fmtDate, openServerSettings, renderServerSettings, SD } from "../server/settings-dialog.js";
import { cur } from "../render/render.js";
import { confirmBox } from "../ui/dialogs.js";
import { fmtAgo } from "../threads/rules.js";
import { openUserSettings, usIsOpen, usP, usPill, usRefresh } from "../settings/page.js";
import { slashAll, slashCommand, slashParse } from "../composer/slash.js";
import { openHome } from "../dm/home.js";
import {
  PL, plCfg, plDeclared, plIsOpt, plPermsOf, plRecState, plReg, plSave, PLUGIN_BUILTIN_REG, PLUGIN_DATA, PLUGIN_PERMS,
} from "./plugins.js";
import { plHash, plManifest } from "./manifests.js";
import {
  hasOwn, plFetchEntry, plGalleryFields, plRefreshRegistry, plRegistryParse, plRegistryReady, plRegLoad, plSource,
  plSourceCheck, PLUGIN_CHECK_MS, PLUGIN_SOURCE_KEY, plVerCmp,
} from "./source.js";
import {
  plAsset, plAssetCheck, plForgetBuilt, plFromFile, plIconEl, plLoadBuiltin, plName, plRegEntry, plSandbox,
  PLUGIN_MAX_ICON, PLUGIN_MAX_SHOT,
} from "./pictures.js";
import { plMayRun, plPin, plSalt, plStart, plStop } from "./runtime.js";
import { plCurrent, pluginMsgLive, pluginsView, plVisible } from "./rpc.js";
import { plData, PLUGIN_RPC } from "./methods.js";
import { plRunCommand, plSlash } from "./commands.js";
import { plBannersDraw, plCloseSurface, plComposerBtn, plOpenPanel, plOpenPip } from "./surfaces.js";
import { OV, PL_USER_ONLY, plOvBox, plOvMenu, plOvPlace, plOvSetOff, plOvStep } from "./overlay.js";
import { plActDraft, plActErr, plActSent, plActTyping, plComposerMenu, pluginMsgItems } from "./activity.js";
import { plInstall, plRemove, plRestart, plSetOn } from "./install.js";
import {
  plActive, plLastUse, plPermManager, plPrivacyDraw, plQuery, plSetPerm, plTargetOf, plTargets, plUseLog,
} from "./permissions.js";
import { plApplyUpdate, plCheckUpdates, plPending, plSyncAll, plUpdateInfo } from "./updates.js";
import {
  plServerable, pluginsServerLeft, splCfg, splDescOf, splDialog, splEntry, splHere, splKey, splList, splMarkSeen,
  splMine, splPerms, splSavePrefs, splSetAsked, splSetMine, splSync, srvPlugins,
} from "./server-plugins.js";
import { aiMovedNote } from "./ai-provider.js";

// ---- the plugin gallery: Settings → Plugins → Browse plugins, and Server settings → Plugins → Browse plugins (admins)
// Every plugin on the plugin list (registry.json) as a card: icon, name, version, author, description, where it runs,
// what it may do (plain words, risk marked), what's new in its version, its state here; search and filters; one-click
// actions that go through the usual paths (a user plugin: plSetOn → the review; a server plugin: a review of what it
// may do here, then the signed server-plugin event like Save in Server settings). Everything from the list is
// untrusted: text only through textContent (mkEl text), links only https (plGalleryFields), pictures only as checked
// blobs (plIconEl / plAsset). PLUGINS.md, "The plugin gallery".
export const PL_RISK = [{ cls: "r0", ico: "check", text: "harmless" }, { cls: "r1", ico: "eye", text: "sees some" }, { cls: "r2", ico: "warn", text: "careful" }];
const PLG = { q: "", scope: "all", free: false, inst: false, err: {}, focus: "" }; // filters (kept for the session), errors per card
// the server the gallery talks about: the one given, else the open one (owned, not a DM)
function plgServer(s) { const x = s || (S.home ? null : cur()); return x && !x.dm && x.g && x.g.secured && !x.g.deleted ? x : null; }
const plgRec = (id) => { const r = hasOwn(plReg().list, id) ? plReg().list[id] : null; return r && r.src === "builtin" ? r : null; };
export function plGallery({ s = null, list = null } = {}) {
  const old = document.querySelector("dialog.pl-gallery");
  if (old) { if (old.open) old.close(); old.remove(); }
  const srv = plgServer(s);
  const dlg = mkEl("dialog", { class: "pl-dlg pl-gallery", "aria-labelledby": "plgTitle" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (ev) => { ev.preventDefault(); close(); };
  const q = mkEl("input", { type: "search", id: "plgQ", class: "pl-g-q", placeholder: "Search plugins", "aria-label": "Search plugins", maxlength: "80", autocomplete: "off", spellcheck: "false" });
  q.value = PLG.q;
  const scope = mkEl("select", { id: "plgScope", class: "us-select", "aria-label": "Where it runs" },
    ...[["all", "All plugins"], ["user", "For me"], ["server", "For servers"]].map(([v, t]) => mkEl("option", { value: v, text: t })));
  scope.value = PLG.scope;
  const chk = (id, label, on) => { const c = mkEl("input", { type: "checkbox", id }); c.checked = on; return [c, mkEl("label", { class: "pl-g-chk", for: id }, c, mkEl("span", { text: label }))]; };
  const [free, freeL] = chk("plgFree", "No permissions", PLG.free), [inst, instL] = chk("plgInst", "Installed", PLG.inst);
  const count = mkEl("p", { class: "us-desc pl-g-count", role: "status", "aria-live": "polite" });
  const grid = mkEl("div", { class: "pl-g-grid" }), srcLine = mkEl("span", { class: "us-desc pl-g-src" });
  const refresh = mkEl("button", { type: "button", class: "ghost small", text: "Check for updates", "data-fb": "plg-refresh", hidden: !!list });
  refresh.onclick = () => withFeedback(refresh, async () => { const r = await plCheckUpdates({ manual: true }); entries = PL.regx.list; err = entries ? "" : PL.regx.err; draw(); return r; }, { busy: "Checking…", fail: "Couldn't check" });
  let entries = null, err = "";
  const draw = () => {
    if (!dlg.isConnected) return;
    Object.assign(PLG, { q: q.value, scope: scope.value, free: free.checked, inst: inst.checked });
    const x = PL.regx;
    srcLine.textContent = list ? "A test list (demo)" : (x.src ? `From ${x.src}` : "No plugin source") + (x.at ? ` · checked ${fmtAgo(x.at)}` : "") + (!x.ok && x.err ? ` · couldn't reach it (${x.err})` : "");
    grid.textContent = "";
    if (!entries) { count.textContent = ""; grid.append(usP(err ? `Couldn't load the plugin list: ${err}` : "Loading the plugin list…")); return; }
    const words = PLG.q.toLowerCase().split(/\s+/).filter(Boolean);
    const all = Object.values(entries);
    const shown = all.filter((e) => {
      if (PLG.scope !== "all" && !e.scopes.includes(PLG.scope)) return false;
      if (PLG.free && (e.permissions.length || (e.optional || []).length)) return false;
      if (PLG.inst && !plgRec(e.id) && !(srv && splEntry(srv, e.id))) return false;
      const hay = [e.id, e.name, e.description, e.author, ...e.tags, ...e.commands.map((c) => "/" + c.name)].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    }).sort((a, b) => a.name.localeCompare(b.name));
    count.textContent = shown.length === all.length ? `${all.length} plugin${all.length === 1 ? "" : "s"}` : `${shown.length} of ${all.length} plugins`;
    for (const e of shown) grid.append(plgCard(e, srv, draw, close));
    if (!shown.length) grid.append(mkEl("p", { class: "pl-g-empty", text: all.length ? "No plugin matches. Try other words or filters." : "The plugin list is empty." }));
    if (PLG.focus) { const c = grid.querySelector(`[data-plg="${CSS.escape(PLG.focus)}"]`); PLG.focus = ""; const b = c && c.querySelector(".pl-g-acts button:not(:disabled)"); if (b) b.focus(); }
  };
  dlg.redraw = draw;
  q.oninput = draw; scope.onchange = draw; free.onchange = draw; inst.onchange = draw;
  dlg.append(
    mkEl("div", { class: "pl-g-head" }, mkEl("h3", { id: "plgTitle", ico: "puzzle", text: "Browse plugins" }),
      mkEl("button", { type: "button", class: "icon-btn", title: "Close (Esc)", "aria-label": "Close", ico: "x", onclick: close })),
    usP("Plugins hosted with Hive. Each runs walled off in a sandbox and only gets what you allow." + (srv ? ` Server: ${srv.name}.` : "")),
    mkEl("div", { class: "pl-g-srcrow" }, srcLine, refresh),
    mkEl("div", { class: "pl-g-tools", role: "search" }, q, scope, freeL, instL),
    count, grid);
  document.body.append(dlg);
  dlg.showModal();
  q.focus();
  draw();
  if (list) { entries = list; draw(); }
  else {
    // the store shows the stored list at once, and fetches the current one whenever that's over a minute old (the
    // 6-hour automatic check is for updates; the store must show new plugins as soon as they're published)
    const use = (x) => { entries = x.list || entries; err = entries ? "" : x.err || "no list"; draw(); };
    plRegistryReady().catch(() => PL.regx).then((x) => {
      use(x);
      if (x.list && Date.now() - (x.at || 0) > 60e3) plRefreshRegistry().catch(() => PL.regx).then(use);
    });
  }
  return dlg;
}
// one plugin's card
function plgCard(e, srv, redraw, closeGallery) {
  const rec = plgRec(e.id), forUser = e.scopes.includes("user"), forSrv = e.scopes.includes("server");
  const se = srv && forSrv && srv.g.plugins.has(e.id) ? srv.g.plugins.get(e.id) : null; // the server's entry, on or off
  const may = !!srv && forSrv && iCan(srv, P.MANAGE_PLUGINS);
  const mineVer = rec ? rec.ver || (rec.manifest && rec.manifest.version) || "" : "";
  const upd = !!mineVer && plVerCmp(e.version, mineVer) > 0;
  const pills = [];
  if (rec) pills.push(usPill(rec.on ? "Installed" : "Installed · off", rec.on ? "ok" : ""));
  if (upd) pills.push(usPill("Update available", "warn"));
  if (se && se.on) pills.push(mkEl("span", { class: "us-pill ok pl-g-srvpill", title: srv.name, text: splMine(srv.id, e.id).off ? "On in this server · off for you" : "On in this server" }));
  else if (se) pills.push(usPill("Off in this server"));
  const by = [e.author && "By " + e.author, e.updated && !isNaN(Date.parse(e.updated)) && "updated " + fmtDate(Date.parse(e.updated))].filter(Boolean).join(" · ");
  const homepage = e.homepage ? mkEl("a", { href: e.homepage, target: "_blank", rel: "noopener noreferrer nofollow", referrerpolicy: "no-referrer", class: "pl-g-link", text: (() => { try { return new URL(e.homepage).host; } catch { return "Homepage"; } })() }) : null;
  // what it may do: plain words with the risk marked (in words too, not only a colour)
  const perms = mkEl("ul", { class: "pl-g-perms" });
  for (const p of [...e.permissions, ...(e.optional || [])]) { // (permissions: required, then optional, with its reason)
    const d = PLUGIN_PERMS[p], r = PL_RISK[d.risk] || PL_RISK[1], opt = (e.optional || []).includes(p), why = e.reasons && e.reasons[p];
    perms.append(mkEl("li", { "data-plg-perm": p }, mkEl("details", {},
      mkEl("summary", { title: "Show what this means" }, mkEl("span", { class: "pl-g-plabel", text: d.label }), opt && mkEl("span", { class: "us-pill", text: "optional" }), mkEl("span", { class: "pl-risk " + r.cls, ico: r.ico, text: r.text })),
      why && mkEl("p", { class: "us-desc plm-why", text: "Why: " + why }),
      mkEl("p", { class: "us-desc", text: forUser ? d.desc : splDescOf(p) }))));
  }
  if (!e.permissions.length && !(e.optional || []).length) perms.append(mkEl("li", { class: "pl-g-none" }, mkEl("span", { class: "pl-g-plabel", text: "Asks for no permissions" }), mkEl("span", { class: "pl-risk r0", ico: "check", text: "harmless" })));
  // what's new: this version's line, then the earlier ones
  const vers = Object.keys(e.changelog || {}).sort((a, b) => plVerCmp(b, a));
  const latest = (e.changelog && hasOwn(e.changelog, e.version) && e.changelog[e.version]) || (!vers.length && e.changes) || "";
  const earlier = vers.filter((v) => v !== e.version);
  const news = (latest || earlier.length) && mkEl("div", { class: "pl-g-new" },
    latest && mkEl("p", {}, mkEl("b", { text: `What's new in ${e.version}: ` }), mkEl("span", { text: latest })),
    earlier.length > 0 && mkEl("details", {}, mkEl("summary", { text: "Earlier versions" }),
      mkEl("ul", {}, ...earlier.map((v) => mkEl("li", {}, mkEl("b", { text: v + ": " }), mkEl("span", { text: e.changelog[v] }))))));
  // screenshots (checked pictures; a click shows one bigger)
  let shots = null;
  if (e.screenshots && e.screenshots.length) {
    shots = mkEl("div", { class: "pl-g-shots" });
    e.screenshots.forEach((f, i) => {
      const b = mkEl("button", { type: "button", class: "pl-g-shot", "aria-label": `Screenshot ${i + 1} of ${e.name}`, "aria-pressed": "false" });
      b.onclick = () => { const on = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(on)); b.classList.toggle("big", on); };
      plAsset(e, f, { max: PLUGIN_MAX_SHOT }).then((url) => b.append(mkEl("img", { alt: "", src: url, draggable: "false", decoding: "async" })), () => b.remove());
      shots.append(b);
    });
  }
  // actions: for me (a user plugin), and in the server (admins: on / off for everyone; members: the details)
  // (the same words on both rows: each button's accessible name says for what and whom, starting with its own text)
  const act = (text, cls, busy, fn, label = null) => {
    const b = mkEl("button", { type: "button", class: cls, text, "aria-label": label });
    if (!fn) { b.onclick = busy; return b; } // (a plain one: busy is its click)
    b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true; b.setAttribute("aria-busy", "true"); b.textContent = busy;
      delete PLG.err[e.id];
      try { await fn(); } catch (x) { PLG.err[e.id] = fbText(x, "Didn't work"); }
      PLG.focus = e.id;
      redraw();
    };
    return b;
  };
  const acts = mkEl("div", { class: "pl-g-acts" });
  if (forUser) {
    const row = mkEl("div", { class: "pl-g-actrow" }, mkEl("span", { class: "pl-g-for", text: "For you" }));
    // (a record under this id that isn't the hosted one, from a link or a file, is never what this button turns on)
    if (!rec || !rec.on) row.append(act("Turn on for me", "primary", "Turning on…", () => (rec && rec.src !== "builtin" ? toast(`Another plugin uses the id "${e.id}" here: remove it in Settings → Plugins first`, { ms: 7000 }) : plSetOn(e.id, true)), `Turn on for me: ${e.name}`));
    else {
      row.append(act("Open settings", "", () => plgOpenUser(e.id, closeGallery), null, `Open settings of ${e.name} (your plugins)`));
      row.append(act("Turn off", "", "Turning off…", () => plSetOn(e.id, false), `Turn off ${e.name} for me`));
    }
    if (upd) row.append(act(`Update to ${e.version}`, rec && rec.on ? "primary" : "", "Updating…", async () => { const r = await plgUpdate(e.id); if (/^No update|^Not/.test(r)) throw new Error(r); }));
    // installed (on or off): remove it from this device (stops it, deletes its permissions and data; asks first)
    if (rec) row.append(act("Remove", "ghost danger-text", "Removing…", () => plRemove(e.id), `Remove ${e.name} from this device`));
    acts.append(row);
  }
  if (forSrv && srv && (may || (se && se.on))) {
    const row = mkEl("div", { class: "pl-g-actrow" }, mkEl("span", { class: "pl-g-for", title: srv.name, text: "In " + srv.name }));
    if (may && !(se && se.on)) row.append(act("Turn on for this server", forUser ? "" : "primary", "Turning on…", () => splTurnOnFlow(srv, e.id), `Turn on for this server: ${e.name} for everyone in ${srv.name}`));
    else if (may) {
      row.append(act("Open settings", "", () => { closeGallery(); openServerSettings(srv, "plugins"); }, null, `Open settings: Server settings → Plugins of ${srv.name}`));
      row.append(act("Turn off", "", "Turning off…", () => splTurnOffFlow(srv, e.id), `Turn off ${e.name} for everyone in ${srv.name}`));
    } else row.append(act("Details", "", () => splDialog(srv), null, `Details: plugins in ${srv.name}`));
    acts.append(row);
  } else if (forSrv && !forUser) acts.append(usP(srv ? "Someone with Manage plugins can turn it on for this server." : "A server's admins can turn it on for their server (Server settings → Plugins).", "us-desc small"));
  return mkEl("article", { class: "pl-g-card", "data-plg": e.id, "aria-labelledby": "plg-n-" + e.id },
    mkEl("div", { class: "pl-g-top" }, plIconEl(e),
      mkEl("div", { class: "pl-g-title" },
        mkEl("h4", { id: "plg-n-" + e.id }, mkEl("span", { text: e.name }), mkEl("span", { class: "pl-g-ver", text: "v" + e.version })),
        (by || homepage) && mkEl("p", { class: "us-desc pl-g-by" }, by && mkEl("span", { text: by }), by && homepage && " · ", homepage))),
    pills.length > 0 && mkEl("div", { class: "pl-g-pills" }, ...pills),
    e.description && mkEl("p", { class: "pl-g-desc", text: e.description }),
    mkEl("div", { class: "pl-g-meta" },
      forUser && mkEl("span", { class: "us-pill", ico: "user", text: "For you" }), forSrv && mkEl("span", { class: "us-pill", ico: "users", text: "For servers" }),
      ...e.tags.map((t) => mkEl("span", { class: "pl-g-tag", text: "#" + t }))),
    e.commands.length > 0 && mkEl("p", { class: "us-desc pl-g-cmds", text: "Adds " + e.commands.map((c) => "/" + c.name + (c.usage ? " " + c.usage : "")).join(", ") }),
    mkEl("div", { class: "pl-g-sec" }, mkEl("div", { class: "pl-g-h", text: "What it may do" }), perms),
    news, shots,
    PLG.err[e.id] && mkEl("p", { class: "pl-warn", role: "alert", text: PLG.err[e.id] }),
    acts);
}
// "Open settings" for a user plugin: Settings → Plugins, scrolled to its card
export function plgOpenUser(id, closeGallery) {
  closeGallery();
  openUserSettings("plugins");
  setTimeout(() => {
    const c = document.querySelector(`#dlgUser [data-pl="${CSS.escape(id)}"]`);
    if (!c) return;
    c.scrollIntoView({ block: "center" });
    c.classList.remove("flash"); void c.offsetWidth; c.classList.add("flash");
    const b = c.querySelector("input, button");
    if (b) b.focus({ preventScroll: true });
  }, 80);
}
// Update from the gallery: the list's version loaded (and checked) first, then the usual update (a review if it asks for more)
async function plgUpdate(id) {
  const e = plRegEntry(id), b = PL.built.get(id);
  if (e && (!b || !b.man || b.stale || b.version !== e.version)) plForgetBuilt(id);
  await plLoadBuiltin(id);
  return plApplyUpdate(id);
}
// "Turn on for this server": what it may do here (careful ones start unticked, as in Server settings), then the signed
// server-plugin event (sendGov: the same checks and refusals as Save in Server settings → Plugins)
async function splTurnOnFlow(s, id) {
  if (!iCan(s, P.MANAGE_PLUGINS)) throw new Error(`You need Manage plugins in ${s.name}`);
  if (!plServerable(id)) throw new Error("It can't run in servers");
  const b = PL.built.get(id) && PL.built.get(id).man ? PL.built.get(id) : await plLoadBuiltin(id);
  if (!b || !b.man) throw new Error(`It couldn't be loaded${PL.built.get(id) && PL.built.get(id).err ? ": " + PL.built.get(id).err : ""}`);
  const perms = await splReview(s, b);
  if (!perms) return;
  await sendGov(s, { k: "server-plugin", id, on: true, perms });
  splMarkSeen(s);
  if (PLUGIN_BUILTIN_REG[id] && PLUGIN_BUILTIN_REG[id].since) splSetAsked(s, id, Object.keys(PLUGIN_BUILTIN_REG[id].since)); // (decided now)
  toast(`${b.man.name} is on for everyone in ${s.name}`);
  if (SD.s === s && SD.tab === "plugins") setTimeout(() => renderServerSettings(), 50);
}
async function splTurnOffFlow(s, id) {
  const e = splEntry(s, id);
  if (!e) return;
  if (!(await confirmBox({ title: `Turn ${plName(id)} off for everyone in ${s.name}?`, text: "It stops for every member at once. You can turn it on again later.", ok: "Turn off" }))) return;
  await sendGov(s, { k: "server-plugin", id, on: false, perms: e.perms, req: e.req || [] });
  if (SD.s === s && SD.tab === "plugins") setTimeout(() => renderServerSettings(), 50);
}
// the admin's review: a tick per permission, as each reads for a server plugin. Resolves to the permissions or null.
function splReview(s, b) {
  const man = b.man;
  return new Promise((resolve) => {
    const dlg = mkEl("dialog", { class: "pl-dlg spl-review", "aria-label": `Turn on ${man.name} for ${s.name}` });
    const checks = new Map(), list = mkEl("div", { class: "pl-perm-list" });
    for (const p of plDeclared(man).filter((x) => !PL_USER_ONLY.has(x))) { // (permissions: optional ones too; never the user-only ones: the AI key, ui:overlay, activity:read)
      const d = PLUGIN_PERMS[p], c = mkEl("input", { type: "checkbox", id: "splr-" + p.replace(/[^a-z]/g, "-") });
      c.checked = d.risk < 2;
      checks.set(p, c);
      const why = man.reasons && man.reasons[p];
      list.append(mkEl("label", { class: "pl-perm", for: c.id }, c, mkEl("span", { class: "pl-perm-text" },
        mkEl("span", { class: "pl-perm-label", text: d.label }, mkEl("span", { class: "us-pill", text: plIsOpt(man, p) ? "optional" : "required" }), d.risk >= 2 && mkEl("span", { class: "us-pill bad", text: "careful: each member decides too" })),
        why && mkEl("span", { class: "us-desc plm-why", text: "Why: " + why }),
        mkEl("span", { class: "us-desc", text: splDescOf(p) }))));
    }
    if (!checks.size) list.append(usP("It asks for no permissions."));
    const done = (v) => { if (dlg.open) dlg.close(); dlg.remove(); resolve(v); };
    const cancel = mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => done(null) });
    const ok = mkEl("button", { type: "button", class: "primary", text: "Turn on for everyone", onclick: () => done([...checks].filter(([, c]) => c.checked).map(([p]) => p)) });
    dlg.oncancel = (ev) => { ev.preventDefault(); done(null); };
    dlg.append(mkEl("h3", { text: `Turn on "${man.name}" for ${s.name}?` }),
      mkEl("div", { class: "pl-dlg-meta" }, mkEl("b", { text: man.name }), ` ${man.version}`, man.author ? ` · by ${man.author}` : ""),
      man.description && mkEl("p", { class: "us-desc", text: man.description }),
      usP("Everyone in this server gets it, with nothing to install. Each member's Hive runs it walled off in a sandbox, only while they have this server open, and it only sees this server. Members can turn it off for themselves."),
      mkEl("div", { class: "pl-fp" }, mkEl("span", { class: "us-desc", text: "Code fingerprint (SHA-256):" }), mkEl("code", { text: b.hash })),
      b.stale && mkEl("p", { class: "pl-warn", text: `Saved copy: ${b.stale}` }),
      mkEl("h4", { text: "What it may do here" }), list,
      saveBar(ok, { before: cancel, track: false }));
    document.body.append(dlg);
    dlg.showModal();
    ok.focus();
  });
}

// main(): start the user plugins that are on; server plugins start when their server is opened (splSync)
export async function pluginsInit() {
  if (window.self !== window.top) return; // never inside a frame (a plugin frame that navigated here, say)
  PL.ready = true;
  plRegLoad(); // the last plugin list (plugin source), no network
  const recs = Object.values(plReg().list).filter((rec) => plMayRun(rec));
  if (recs.length) {
    try { await plSandbox(); } catch { return; }
    // (pinned ones run what I approved without asking the site; only ones from before pinning load it)
    await Promise.all(recs.filter((rec) => rec.src === "builtin" && typeof rec.code !== "string").map((rec) => plLoadBuiltin(rec.id)));
    for (const rec of recs) plStart(rec.id);
  }
  plComposerBtn();
  pluginsView();
  if (usIsOpen()) usRefresh();
  aiMovedNote(); // (AI provider) once: the AI helper is a plugin now
  // updates: at most every few hours, and only for someone who uses a plugin hosted with Hive (nothing is downloaded
  // for anyone else)
  const uses = Object.values(plReg().list).some((r) => r.src === "builtin") || [...S.servers.values()].some((s) => splList(s).length > 0);
  if (uses && Date.now() - (PL.regx.at || 0) > PLUGIN_CHECK_MS) setTimeout(() => plCheckUpdates().catch((e) => console.warn("plugin update check", e)), 4000);
}
if (DEMO) window.hivePlugins = { PL, PLUGIN_RPC, pluginMsgItems, plComposerMenu, plReg, plSave, plInstall, plStart, plStop, plRestart, plFromFile, plManifest, plOpenPip, plOpenPanel, plSetOn,
  // plugin source (plugins/tests/run.js, "plugin source"); setSource(url): a test source for this tab (null: default)
  PLUGIN_BUILTIN_REG, plSource, plSourceCheck, plRegistryParse, plRefreshRegistry, plFetchEntry, plLoadBuiltin, plForgetBuilt, plUpdateInfo, plApplyUpdate,
  plCheckUpdates, plSyncAll, plPending, plVerCmp, plPin, plHash,
  plGallery, plAsset, plAssetCheck, plIconEl, plGalleryFields, PLG, PLUGIN_MAX_ICON, PLUGIN_MAX_SHOT, // (the gallery)
  setSource(url) { if (url) store.set(PLUGIN_SOURCE_KEY, String(url)); else store.del(PLUGIN_SOURCE_KEY); PL.regx = { src: "", at: 0, ok: true, err: "", list: null }; for (const id of [...PL.built.keys()]) plForgetBuilt(id); return plSource(); },
  // tests (plugins/tests/run.js): install a plugin straight from code, with the permissions given
  async testInstall(manifest, code, granted, extra = {}) {
    const man = plManifest(manifest), hash = await plHash(man, code);
    plStop(man.id); PL.stopped.delete(man.id);
    plReg().dev = true;
    plReg().list[man.id] = { id: man.id, src: "file", file: "test", manifest: man, code, hash, granted, states: extra.states || {}, seen: plDeclared(man), on: true, sendOk: !!extra.sendOk, salt: plSalt(), at: Date.now() };
    plSave(); plStart(man.id);
    return PL.run.get(man.id);
  },
  testRemove(id) { plStop(id); PL.stopped.delete(id); delete plReg().list[id]; plSave(); store.del(PLUGIN_DATA + id); },
  // server plugins (plugins/tests/run.js, "server plugins"): code given here counts as hosted with Hive, for this tab only
  async testServerPlugin(manifest, code) { const man = plManifest(manifest); PL.testSrv.add(man.id); PL.built.set(man.id, { man, code, hash: await plHash(man, code) }); return man; },
  testServerForget(id) { for (const r of [...PL.run.values()]) if (r.sid && r.man.id === id) plStop(r.key); PL.testSrv.delete(id); PL.built.delete(id); for (const k of [...PL.stopped.keys()]) if (k.endsWith(":" + id)) PL.stopped.delete(k); },
  async testIdentity() { const kp = await crypto.subtle.generateKey(ECDSA, true, ["sign", "verify"]); const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)); return { priv: kp.privateKey, pk: b64u(raw), uid: await uidOf(raw) }; },
  async testSendSigned(s, payload) { const row = await sendSealed(s, s.metaRoom, payload, null); await enqueue(s, () => handleRow(s, row, false)); return row; },
  openHome, signEvent, sendMeta, sendGov, metaVerdict, splSync, splMine, splSetMine, splPerms, splList, splKey, splHere, splDialog, srvPlugins, pluginsServerLeft, pluginMsgLive, plPermsOf, plCurrent, plData, P,
  plSlash, plRunCommand, slashAll, slashCommand, slashParse, // (plugin commands)
  plVisible, plBannersDraw, // (ui:banner, ai:generate: plugins/tests/run.js "runAi")
  OV, plOvPlace, plOvBox, plOvStep, plOvSetOff, plOvMenu, plActDraft, plActSent, plActErr, plActTyping, // (ui:overlay, activity:read: "runOverlay")
  plCfg, splCfg, plQuery, plSetPerm, plTargetOf, plTargets, plRecState, plUseLog, plLastUse, plPermManager, plPrivacyDraw, plActive, plCloseSurface, splSavePrefs, // (permissions: "runPerms")
};
