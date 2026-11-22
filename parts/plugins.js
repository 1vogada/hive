// Hive, lazy part "plugins": plugin settings, the gallery and the permission manager.
// Code moved from app.js as it was; app.js loads this file the first time it is needed (hiveLoad, app.js
// "lazy parts"). The names in H come from app.js (partScope there); what the part returns, app.js calls through its
// stubs. Check after a change: node tools/parts.test.mjs (it also updates the id below with --fix).
hivePart("plugins", "d224d6a856", (H) => {
"use strict";
const {
  ask, confirmBox, cur, DEMO, fbReset, fbText, fmtAgo, fmtDate, hasOwn, iCan, mkEl, nameOf, openServerSettings,
  openUserSettings, P, PL, PL_NEVER, PL_PERM_UI, PL_RISK, PL_STATES, PL_USER_ONLY, plApplyUpdate, plAsset,
  plCheckUpdates, plDeclared, plDenials, plForgetBuilt, plFp, plFromFile, plFromUrl, PLG, plIconEl, plIsOpt,
  plLastUse, plLoadBuiltin, plName, plOptOf, plOvSetOff, plPending, plPermText, plRecState, plRefreshRegistry,
  plReg, plRegEntry, plRegistryReady, plSalt, plSave, plServerable, plSetPerm, plSource, plStart, plStateOk,
  plStop, plSyncAll, plTargetCfg, plTargets, PLUGIN_BUILTIN, PLUGIN_BUILTIN_REG, PLUGIN_DATA, PLUGIN_MAX_SHOT,
  PLUGIN_PERMS, plUpdateAll, plUpdateInfo, plUseForget, plUseLog, plVerCmp, renderServerSettings, S, saveBar, SD,
  sendGov, splAllow, splCfg, splDescOf, splEntry, splKey, splList, splMarkSeen, splMine, splNewPerms, splSetAsked,
  splSetMine, splSync, srvCard, store, toast, usBtn, usH, usHr, usId, usIsOpen, usP, usPill, usRefresh, usRow,
  usSelect, usSwitch, withFeedback,
} = H;

// ---- installing, permissions, removing
// the review dialog: what it is, where it's from, its fingerprint, and a tick per permission.
// Resolves to {granted, sendOk} or null.
function plReview(info, { title, ok, old = null } = {}) {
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
async function plInstall(info) {
  const reg = plReg(), old = reg.list[info.man.id];
  if ((PLUGIN_BUILTIN.includes(info.man.id) && info.src !== "builtin") || (old && old.src !== info.src && (old.src === "builtin" || info.src === "builtin"))) throw new Error(`"${info.man.id}" is the id of a plugin built into Hive`);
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
function plPermsFlow(id) { plPermManager({ key: id }); }

async function plSetOn(id, on) {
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
async function plRemove(id) {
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
async function plCheckUpdate(id) {
  const rec = plReg().list[id];
  if (!rec || rec.src !== "url") return;
  const info = await plFromUrl(rec.url);
  if (info.man.id !== id) throw new Error("The link now has a different plugin (" + info.man.id + ")");
  if (info.hash === rec.hash) return "No update: the code is the same";
  if (!(await plInstall(info))) return "Not updated";
  return "Updated";
}

// --- the permission manager: Settings → Plugins → Permission manager, a plugin card's Permissions, the dot's menu
// By plugin (each permission: icon, plain name, risk, its reason, required / optional, my setting, last use), By
// permission (Android's: "Read the channel you have open" → which plugins have what), Recent use, Never available.
const PLM = { tab: "plugin", focus: "" };

function plPermManager({ key = "", tab = "" } = {}) {
  const old = document.querySelector("dialog.plm-dlg");
  if (old) { if (old.open) old.close(); old.remove(); }
  PLM.focus = key || "";
  PLM.tab = tab || (key ? "plugin" : PLM.tab);
  const dlg = mkEl("dialog", { class: "pl-dlg plm-dlg", "aria-label": "Plugin permissions" });
  const tabs = mkEl("div", { class: "plm-tabs", role: "tablist", "aria-label": "Show permissions" });
  const body = mkEl("div", { class: "plm-body", role: "tabpanel" });
  const TABS = [["plugin", "By plugin"], ["perm", "By permission"], ["use", "Recent use"], ["never", "Never available"]];
  let first = true;
  const draw = () => {
    if (!dlg.isConnected) return;
    const fx = document.activeElement && dlg.contains(document.activeElement) ? document.activeElement.getAttribute("data-plm-ctl") : null;
    tabs.textContent = "";
    for (const [k, label] of TABS) {
      const b = mkEl("button", { type: "button", role: "tab", class: "plm-tab" + (PLM.tab === k ? " on" : ""), "aria-selected": String(PLM.tab === k), "data-plm-tab": k, text: label });
      b.onclick = () => { PLM.tab = k; PLM.focus = ""; draw(); };
      tabs.append(b);
    }
    body.textContent = "";
    const ts = plTargets();
    if (PLM.tab === "plugin") plmByPlugin(body, ts, draw);
    else if (PLM.tab === "perm") plmByPerm(body, ts, draw);
    else if (PLM.tab === "use") plmRecent(body, ts, draw);
    else plmNever(body);
    if (fx) { const n = body.querySelector(`[data-plm-ctl="${CSS.escape(fx)}"]`); if (n) n.focus({ preventScroll: true }); }
    if (first && PLM.focus) { const c = body.querySelector(`[data-plm="${CSS.escape(PLM.focus)}"]`); if (c) setTimeout(() => c.scrollIntoView({ block: "start" }), 30); }
    first = false;
  };
  dlg.redraw = draw;
  const done = mkEl("button", { type: "button", class: "primary", text: "Done" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  done.onclick = close;
  dlg.oncancel = (ev) => { ev.preventDefault(); close(); };
  dlg.append(mkEl("h3", { ico: "shield", text: "Plugin permissions" }),
    usP("What each plugin may do, like the permissions of apps on a phone. Required ones are what a plugin can't work without: to take one away, turn the plugin off. Optional ones are yours to set: Allowed, Only while its window is open, Ask every time (the plugin asks you when it needs it) or Denied."),
    tabs, body, mkEl("div", { class: "row end" }, done));
  document.body.append(dlg);
  dlg.showModal();
  draw();
}
const plmStateText = (x) => (x.st === "off" ? "Off (turned off before)" : x.st === "never" ? "Never for server plugins" : x.st === "nosrv" ? "Not allowed by the server" : PL_STATES[x.st] || x.st);
function plmBadge(t, x) {
  if (x.st === "never" || x.st === "nosrv") return usPill(x.st === "never" ? "Never here" : "Server: not allowed");
  if (x.srvReq) return usPill("Required here", "warn");
  return x.req ? usPill(x.careful && t.sid ? "Required · your OK" : "Required", "warn") : usPill("Optional");
}
// the control for one permission of one plugin: required → a switch that, turned off, offers to turn the plugin off
// instead; optional (and careful ones of a server plugin) → the states; the server's or Hive's limits → text only
function plmControl(t, x, draw) {
  const label = `${PLUGIN_PERMS[x.p].label} for ${t.name}${t.sid ? " in " + t.s.name : ""}`, ctl = t.key + "|" + x.p;
  if (x.st === "never" || x.st === "nosrv") return mkEl("span", { class: "plm-fixed", text: plmStateText(x) });
  if (x.req && !(t.sid && x.careful)) {
    const sw = usSwitch(usId(), x.st === "allow", async (v) => {
      if (v) { plSetPerm(t, x.p, "allow"); return draw(); }
      const ok = await confirmBox({ title: `${t.name} needs this`, ok: "Turn off the plugin", text: `"${PLUGIN_PERMS[x.p].label}" is required: ${t.name} can't work without it. Turn off the plugin instead${t.sid ? " (for you, in " + t.s.name + ")" : ""}?` });
      if (ok) { if (t.sid) splSetMine(t.sid, t.id, { off: true }); else await plSetOn(t.id, false); }
      draw();
    });
    sw.setAttribute("aria-label", label + (x.st === "allow" ? " (required: on while the plugin is on)" : ""));
    sw.setAttribute("data-plm-ctl", ctl);
    return mkEl("span", { class: "plm-sw" }, sw, mkEl("span", { class: "us-desc", text: x.st === "allow" ? "On" : "Off" }));
  }
  const opts = Object.entries(PL_STATES).filter(([k]) => plStateOk(x.p, k));
  const sel = usSelect(usId(), opts, x.st, (v) => { plSetPerm(t, x.p, v); draw(); });
  sel.setAttribute("aria-label", label);
  sel.setAttribute("data-plm-ctl", ctl);
  return sel;
}
function plmRow(t, x, draw, { name = false } = {}) {
  const d = PLUGIN_PERMS[x.p], ui = PL_PERM_UI[x.p] || {}, risk = PL_RISK[d.risk] || PL_RISK[1];
  const why = t.man.reasons && t.man.reasons[x.p], used = plLastUse(t.key, x.p);
  return mkEl("div", { class: "plm-row", "data-plm-perm": x.p },
    mkEl("span", { class: "plm-ico", ico: name ? "puzzle" : ui.ico || "puzzle", "aria-hidden": "true" }),
    mkEl("div", { class: "plm-text" },
      mkEl("div", { class: "plm-label" }, mkEl("b", { text: name ? t.name : d.label }), name && mkEl("span", { class: "us-desc", text: t.scope }),
        !name && mkEl("span", { class: "pl-risk " + risk.cls, ico: risk.ico, text: risk.text }), plmBadge(t, x)),
      why && mkEl("p", { class: "us-desc plm-why", text: "Why: " + why }),
      !name && mkEl("details", { class: "plm-more" }, mkEl("summary", { text: "What this means" }), mkEl("p", { text: t.sid ? splDescOf(x.p) : d.desc })),
      mkEl("p", { class: "us-desc small plm-used", text: (used ? "Used " + fmtAgo(used) : ui.sens ? "Not used yet" : "") + (x.st === "ask" && plDenials(t, x.p) ? ` · denied ${plDenials(t, x.p)}×` : "") })),
    plmControl(t, x, draw));
}
function plmCardHead(t) {
  const running = PL.run.has(t.key), stopped = PL.stopped.get(t.key);
  return mkEl("div", { class: "pl-card-head" }, mkEl("div", { class: "pl-card-title" },
    plIconEl(plRegEntry(t.id), "sm"), mkEl("b", { text: t.name }), usPill(t.scope),
    !t.on ? usPill(t.sid ? "Off for you" : "Off") : stopped ? usPill("Stopped", "bad") : running ? usPill("Running", "ok") : null));
}
function plmByPlugin(body, ts, draw) {
  if (!ts.length) return body.append(usP("No plugins yet: none installed, and none on in your servers."));
  for (const t of ts) {
    const cfg = plTargetCfg(t);
    const card = mkEl("div", { class: "us-card plm-card", "data-plm": t.key }, plmCardHead(t));
    if (!cfg.length) card.append(usP("It asks for no permissions."));
    for (const x of cfg.filter((y) => y.req)) card.append(plmRow(t, x, draw));
    for (const x of cfg.filter((y) => !y.req)) card.append(plmRow(t, x, draw));
    if (t.sid) card.append(usP(`What ${t.s.name}'s admins allow is the most it can get. Careful ones also need your own OK; you can deny optional ones for yourself.`, "us-desc small"));
    body.append(card);
  }
}
function plmByPerm(body, ts, draw) {
  const unused = [];
  for (const p of Object.keys(PLUGIN_PERMS)) {
    const rows = ts.map((t) => [t, plTargetCfg(t).find((x) => x.p === p)]).filter((e) => e[1]);
    if (!rows.length) { unused.push(PLUGIN_PERMS[p].label); continue; }
    const d = PLUGIN_PERMS[p], risk = PL_RISK[d.risk] || PL_RISK[1];
    body.append(mkEl("div", { class: "us-card plm-card", "data-plm-p": p },
      mkEl("div", { class: "pl-card-head" }, mkEl("div", { class: "pl-card-title" }, mkEl("span", { class: "plm-ico", ico: (PL_PERM_UI[p] || {}).ico || "puzzle", "aria-hidden": "true" }), mkEl("b", { text: d.label }), mkEl("span", { class: "pl-risk " + risk.cls, ico: risk.ico, text: risk.text }))),
      usP(d.desc),
      ...rows.map(([t, x]) => plmRow(t, x, draw, { name: true }))));
  }
  if (unused.length) body.append(usP("No plugin asks for: " + unused.join(", ") + "."));
}
function plmRecent(body, ts, draw) {
  let any = false;
  for (const t of ts) {
    const l = plUseLog()[t.key];
    if (!Array.isArray(l) || !l.length) continue;
    any = true;
    const clear = usBtn("Clear", () => { plUseForget((k) => k === t.key); draw(); }, "ghost");
    clear.setAttribute("aria-label", `Clear the recent use of ${t.name}`);
    body.append(mkEl("div", { class: "us-card plm-card", "data-plm": t.key }, plmCardHead(t),
      mkEl("ul", { class: "plm-log" }, ...l.slice().reverse().map((e) => mkEl("li", { title: new Date(e.at).toLocaleString() },
        mkEl("span", { class: "plm-ico", ico: (PL_PERM_UI[e.p] || {}).ico || "puzzle", "aria-hidden": "true" }),
        mkEl("span", { text: `${hasOwn(PLUGIN_PERMS, e.p) ? PLUGIN_PERMS[e.p].label : e.p} · ${fmtAgo(e.at)}${e.ch ? " · " + e.ch : ""}` })))),
      mkEl("div", { class: "row end" }, clear)));
  }
  if (!any) body.append(usP("Nothing yet. Each time a plugin reads messages, sees who's online, sends as you, uses your AI key or opens a floating window, it shows here (the last 50 per plugin, on this device, no message content)."));
}
function plmNever(body) {
  body.append(usP("These are never permissions: no plugin can get them, whatever you, an admin or the plugin say, so there is nothing to switch."),
    mkEl("ul", { class: "plm-never" }, ...PL_NEVER.map(([a, b]) => mkEl("li", {}, mkEl("span", { class: "plm-ico", ico: "lock", "aria-hidden": "true" }), mkEl("span", {}, mkEl("b", { text: a + ": " }), mkEl("span", { text: b }))))));
}


// the plugin site line with Check for updates / Sync (/ Update all, automatic updates: Settings only)
function plSourceBox(where) {
  const x = PL.regx, src = plSource(), pend = plPending().filter((u) => !u.down);
  const box = mkEl("div", { class: "pl-source" });
  box.append(mkEl("p", { class: "us-desc", text: (src.url ? `Plugins hosted with Hive come from ${src.url}${src.dev ? " (test source)" : ""}` : `No plugin source: ${src.err}`)
    + (x.at ? ` · checked ${fmtAgo(x.at)}` : " · not checked yet") }));
  if (!x.ok && x.err) box.append(mkEl("p", { class: "pl-warn", text: `Couldn't reach the plugin site (${x.err}). Plugins keep running the last version that was checked and approved on this device.` }));
  for (const b of [...PL.built.values()].filter((y) => y && y.stale && y.man)) if (x.ok) box.append(mkEl("p", { class: "pl-warn", text: `${b.man.name}: ${b.stale}. This device keeps running ${b.version}, the last version that matched.` }));
  const btn = (text, fn, busy) => { const b = mkEl("button", { type: "button", text, "data-fb": "pl-src-" + where + "-" + text.replace(/\W/g, "") }); b.onclick = () => withFeedback(b, fn, { busy, fail: "Failed" }); return b; };
  const row = mkEl("div", { class: "us-btns" }, btn("Check for updates", () => plCheckUpdates({ manual: true }), "Checking…"), btn("Sync", plSyncAll, "Syncing…"));
  if (where === "user" && pend.length) row.prepend(btn(`Update all (${pend.length})`, plUpdateAll, "Updating…"));
  box.append(row);
  return box;
}
async function plDevFlow(on) {
  const reg = plReg();
  if (on && !(await confirmBox({ title: "Allow plugins from outside Hive?", ok: "I understand the risks",
    text: "You can then install plugins from a link or a file. Their code isn't checked by anyone. Hive keeps them in a sandbox and asks you what each may do, but a plugin you let read your messages could try to pass them on. Only install plugins from people you trust." }))) return usRefresh();
  reg.dev = !!on;
  plSave();
  for (const rec of Object.values(reg.list)) if (rec.src !== "builtin") { if (on) plStart(rec.id); else plStop(rec.id); }
  usRefresh();
}
async function plUrlFlow() {
  const url = await ask({ title: "Install a plugin from a link", hint: "A link to the plugin's manifest (JSON), over https. Hive can download from this site and cdn.jsdelivr.net (GitHub and npm files).", placeholder: "https://cdn.jsdelivr.net/gh/…/manifest.json", ok: "Next", max: 500 });
  if (!url) return;
  try { if (await plInstall(await plFromUrl(url))) toast("Plugin installed"); }
  catch (e) { toast(String(e.message || e), { ms: 6000 }); }
  usRefresh();
}
function plFileFlow() {
  const inp = mkEl("input", { type: "file", accept: ".json,application/json", hidden: true });
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    inp.remove();
    if (!f) return;
    try { if (await plInstall(await plFromFile(f))) toast("Plugin installed"); }
    catch (e) { toast(String(e.message || e), { ms: 6000 }); }
    usRefresh();
  };
  document.body.append(inp);
  inp.click();
}

// ---- Settings → Plugins
// Since 10 Nov 2026 (the plugin store) it lists only what I installed: the plugins hosted with Hive are found and turned
// on in Browse plugins (plGallery), the way in at the top and in the empty state.
function usPlugins(el) {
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


// --- Server settings → Plugins (Manage plugins changes them; everyone sees them)
function srvPlugins(s, el) {
  const may = iCan(s, P.MANAGE_PLUGINS);
  // (the plugin store) only the ones that are on here; the others are turned on from Browse plugins
  const ids = [...PLUGIN_BUILTIN.filter(plServerable), ...(DEMO ? [...PL.testSrv] : [])].filter((id) => !!splEntry(s, id));
  const missing = ids.filter((id) => !PL.built.has(id));
  if (missing.length) Promise.all(missing.map(plLoadBuiltin)).then(() => { if (SD.s === s && SD.tab === "plugins") renderServerSettings(); });
  el.append(srvCard("Plugins",
    mkEl("p", { class: "muted", text: "Plugins add features for everyone in this server. They come with Hive: nobody downloads or installs anything, turning one on (Browse plugins) is all it takes. Each member's Hive runs it walled off in a sandbox, only while they have this server open. It only sees this server (never other servers, direct messages or anyone's account), and only what you allow. Only the ones that are on are listed here." }),
    mkEl("p", { class: "muted", text: "Members can turn a plugin off for themselves. \"Careful\" permissions (reading everything, sending messages as the member) also need each member's own OK." }),
    !may && mkEl("p", { class: "muted", text: "You need Manage plugins to change these." }),
    mkEl("div", { class: "us-btns" }, mkEl("button", { type: "button", class: "primary", ico: "search", text: "Browse plugins", "data-plg-open": "server", onclick: () => plGallery({ s }) })), // (the gallery)
    ids.length > 0 && plSourceBox("server")));
  if (!splList(s).length) el.append(srvCard(null, mkEl("p", { class: "muted", text: may ? "No plugins are on in this server yet. Browse plugins to find one and turn it on for everyone here." : "No plugins are on in this server." })));
  for (const id of ids) {
    const b = PL.built.get(id), e = s.g.plugins.get(id);
    if (!b) { el.append(srvCard(plName(id), mkEl("p", { class: "muted", text: "Loading…" }))); continue; }
    if (!b.man) { el.append(srvCard(plName(id), mkEl("p", { class: "muted", text: "Couldn't be loaded" + (b.err ? ": " + b.err : "") }))); continue; }
    const man = b.man, on = !!(e && e.on), fid = "spl-" + id;
    const onBox = mkEl("input", { type: "checkbox", id: fid + "-on", class: "us-switch", role: "switch", disabled: !may, "aria-label": `${man.name} on for this server` });
    onBox.checked = on;
    // (permissions) the plugin's required and optional ones; an optional one that's allowed here can be made
    // "required here" (members can't deny it for themselves; careful ones still need each member's OK)
    const checks = new Map(), reqs = new Map(), list = mkEl("div", { class: "pl-perm-list" });
    for (const p of plDeclared(man)) {
      const d = PLUGIN_PERMS[p], opt = plIsOpt(man, p), c = mkEl("input", { type: "checkbox", id: fid + "-" + p.replace(/[^a-z]/g, "-"), disabled: !may });
      c.checked = e ? e.perms.includes(p) : d.risk < 2;
      checks.set(p, c);
      let rq = null;
      if (opt && !PL_USER_ONLY.has(p)) {
        rq = mkEl("input", { type: "checkbox", id: c.id + "-req", disabled: !may || !c.checked, "data-spl-req": p });
        rq.checked = !!(e && Array.isArray(e.req) && e.req.includes(p));
        reqs.set(p, rq);
        c.addEventListener("change", () => { rq.disabled = !may || !c.checked; if (!c.checked) rq.checked = false; });
      }
      const why = man.reasons && man.reasons[p];
      list.append(mkEl("div", { class: "pl-perm spl-adm-perm" }, c, mkEl("span", { class: "pl-perm-text" },
        mkEl("label", { class: "pl-perm-label", for: c.id, text: d.label }, mkEl("span", { class: "us-pill", text: opt ? "optional" : "required" }), d.risk >= 2 && mkEl("span", { class: "us-pill bad", text: "careful: each member decides too" })),
        why && mkEl("span", { class: "us-desc plm-why", text: "Why: " + why }),
        mkEl("span", { class: "us-desc", text: splDescOf(p) }),
        rq && mkEl("label", { class: "spl-req", for: rq.id }, rq, mkEl("span", { text: "Required for this server (members can't deny it for themselves)" })))));
    }
    if (!plDeclared(man).length) list.append(mkEl("p", { class: "muted", text: "It asks for no permissions." }));
    const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": fid, hidden: !may });
    save.onclick = () => withFeedback(save, async () => {
      const perms = plDeclared(man).filter((p) => checks.get(p).checked), want = onBox.checked;
      const req = [...reqs].filter(([p, x]) => x.checked && perms.includes(p)).map(([p]) => p);
      const cur0 = s.g.plugins.get(id), same = (a, b) => a.length === b.length && a.every((p) => b.includes(p));
      if ((!cur0 && !want) || (cur0 && cur0.on === want && (!want || (same(cur0.perms, perms) && same(cur0.req || [], req))))) return "No change";
      await sendGov(s, { k: "server-plugin", id, on: want, perms, req });
      splMarkSeen(s);
      if (PLUGIN_BUILTIN_REG[id] && PLUGIN_BUILTIN_REG[id].since) splSetAsked(s, id, Object.keys(PLUGIN_BUILTIN_REG[id].since)); // decided here: no "allow?" notice later
      setTimeout(() => { if (SD.s === s && SD.tab === "plugins") renderServerSettings(); }, 50);
      return want ? (cur0 && cur0.on ? "Saved" : "Turned on") : "Turned off";
    }, { busy: "Saving…", fail: "Not saved" });
    const state = e ? `${on ? "On" : "Off"} for this server · ${on ? "turned on" : "turned off"} by ${e.by ? nameOf(s, e.by) : "someone"} · ${fmtDate(on ? e.since || e.at : e.at)}` : "Off for this server";
    // a newer version asks for more than this server gives it (Dice 1.1.0: slash commands): say so, with one click
    const neu = on ? splNewPerms(s, id) : [];
    let newBox = null;
    if (neu.length) {
      const allow = mkEl("button", { type: "button", class: "primary", text: "Allow", "data-fb": fid + "-new", hidden: !may });
      allow.onclick = () => withFeedback(allow, async () => { if (!(await splAllow(s, id, neu))) throw new Error("Not saved"); return "Allowed"; }, { busy: "Saving…", fail: "Not saved" });
      newBox = mkEl("div", { class: "spl-new" }, mkEl("p", { class: "pl-warn", text: `New in ${man.name} ${man.version}: it can ${neu.map((p) => plPermText(id, p)).join(", ")}. Not allowed here yet${may ? "" : " (someone with Manage plugins can allow it)"}.` }), may && allow);
    }
    el.append(srvCard(null,
      mkEl("div", { class: "pl-card-head" }, mkEl("div", { class: "pl-card-title" }, plIconEl(plRegEntry(id), "sm"), mkEl("b", { text: man.name }), mkEl("span", { class: "us-pill", text: "v" + man.version }), on && mkEl("span", { class: "us-pill ok", text: "On" })),
        mkEl("label", { class: "spl-on", for: onBox.id }, onBox, mkEl("span", { text: "On for everyone here" }))),
      man.description && mkEl("p", { class: "muted", text: man.description }),
      mkEl("p", { class: "muted small", text: state }),
      newBox,
      mkEl("p", { class: "muted small pl-fp-line", title: b.hash, text: `Hosted with Hive (${(b.src || plSource().url || "")}${id}/) · fingerprint ${plFp(b.hash)}…` }),
      b.stale && mkEl("p", { class: "muted small", text: `Saved copy: ${b.stale}. This device runs ${b.version}, the last version that was checked.` }),
      mkEl("h4", { class: "spl-h4", text: "What it may do here" }), list,
      may && saveBar(save, { discard: () => { fbReset(fid); renderServerSettings(); } })));
  }
  // on in this server, but this Hive doesn't have it (a newer Hive turned it on)
  for (const e of splList(s).filter((x) => !ids.includes(x.id))) {
    const off = mkEl("button", { type: "button", text: "Turn off", "data-fb": "spl-off-" + e.id, hidden: !may });
    off.onclick = () => withFeedback(off, async () => { await sendGov(s, { k: "server-plugin", id: e.id, on: false, perms: [], req: [] }); setTimeout(() => renderServerSettings(), 50); return "Turned off"; }, { busy: "Saving…", fail: "Not saved" });
    el.append(srvCard(e.id, mkEl("p", { class: "muted", text: "On for this server, but this version of Hive doesn't have this plugin, so it doesn't run here." }), may && mkEl("div", { class: "row end" }, off)));
  }
  if (iCan(s, P.VIEW_AUDIT_LOG)) {
    const log = s.g.audit.filter((a) => a.k === "server-plugin").slice(-20).reverse();
    el.append(srvCard("Changes", log.length ? mkEl("ul", { class: "spl-log" }, ...log.map((a) => mkEl("li", { text: `${a.actor ? nameOf(s, a.actor) : a.n} ${a.desc} · ${fmtDate(a.at)}` })))
      : mkEl("p", { class: "muted", text: "No plugin has been turned on here yet." })));
  }
}
// --- what a member sees: one card per plugin that's on in server s (the dialog, and Settings → Plugins)
function splMemberCard(s, e, redraw) {
  const id = e.id, known = plServerable(id), b = PL.built.get(id), man = b && b.man, key = splKey(s.id, id);
  if (known && !b) plLoadBuiltin(id).then(redraw);
  const mine = splMine(s.id, id), on = !mine.off, uid = (s.id + "-" + id).replace(/[^\w-]/g, "");
  const sw = usSwitch("spl-me-" + uid, on && known, (v) => { splSetMine(s.id, id, { off: !v }); redraw(); });
  sw.setAttribute("aria-label", `${plName(id)} on for me in ${s.name}`);
  if (!known) sw.disabled = true;
  const pills = [];
  if (!known) pills.push(mkEl("span", { class: "us-pill warn", text: "Not in this version of Hive" }));
  else if (!on) pills.push(mkEl("span", { class: "us-pill", text: "Off for you" }));
  else if (PL.stopped.get(key)) pills.push(mkEl("span", { class: "us-pill bad", text: "Stopped: " + PL.stopped.get(key) }));
  else if (PL.run.has(key)) pills.push(mkEl("span", { class: "us-pill ok", text: "Running" }));
  else if (S.current !== s.id || S.home) pills.push(mkEl("span", { class: "us-pill", text: "Runs while this server is open" }));
  const perms = (man ? plDeclared(man) : Object.keys(PLUGIN_PERMS)).filter((p) => e.perms.includes(p) && PLUGIN_PERMS[p]);
  const cfg = man ? splCfg(s, id, man, { all: true }) : [], badge = (p) => { const x = cfg.find((y) => y.p === p); return x ? mkEl("span", { class: "us-pill" + (x.req ? " warn" : ""), text: x.srvReq ? "required here" : x.req ? "required" : `optional · ${(PL_STATES[x.st] || x.st).toLowerCase()}` }) : null; }; // (permissions)
  const ok = Array.isArray(mine.ok) ? mine.ok : [];
  const list = mkEl("div", { class: "pl-perm-list" });
  for (const p of perms) {
    const d = PLUGIN_PERMS[p];
    if (d.risk >= 2) {
      const c = mkEl("input", { type: "checkbox", id: "spl-ok-" + uid + "-" + p.replace(/[^a-z]/g, "-"), disabled: !on || !known });
      c.checked = ok.includes(p);
      c.onchange = () => { const set = new Set(splMine(s.id, id, true).ok || []); if (c.checked) set.add(p); else set.delete(p); splSetMine(s.id, id, { ok: [...set] }); redraw(); };
      list.append(mkEl("label", { class: "pl-perm", for: c.id }, c, mkEl("span", { class: "pl-perm-text" },
        mkEl("span", { class: "pl-perm-label", text: d.label }, mkEl("span", { class: "us-pill bad", text: "careful" }), badge(p)),
        mkEl("span", { class: "us-desc", text: splDescOf(p) + " The server allows it, but it only gets this when you tick it." }))));
    } else list.append(mkEl("div", { class: "pl-perm spl-perm" }, mkEl("span", { class: "pl-perm-text" }, mkEl("span", { class: "pl-perm-label", text: d.label }, badge(p)), mkEl("span", { class: "us-desc", text: splDescOf(p) }))));
  }
  if (!perms.length) list.append(usP("The server lets it do nothing."));
  const neu = known ? splNewPerms(s, id) : []; // (a newer version's permission the server hasn't given yet)
  return mkEl("div", { class: "us-card pl-card spl-card" },
    mkEl("div", { class: "pl-card-head" }, mkEl("div", { class: "pl-card-title" }, plIconEl(known ? plRegEntry(id) : null, "sm"), mkEl("b", { text: plName(id) }), ...pills), sw),
    man && man.description && usP(man.description),
    usP(`Turned on for ${s.name} by ${e.by ? nameOf(s, e.by) : "someone"}${e.since ? " · " + fmtDate(e.since) : ""} · comes with Hive, nothing to install`),
    perms.length > 0 && usP("What it may do here:"), list,
    neu.length > 0 && mkEl("p", { class: "pl-warn", text: `Version ${man.version} can also ${neu.map((p) => plPermText(id, p)).join(", ")}, but this server doesn't allow that yet. ${iCan(s, P.MANAGE_PLUGINS) ? "You can allow it in Server settings → Plugins." : "An admin can allow it in Server settings → Plugins."}` }),
    b && b.hash && mkEl("p", { class: "us-desc pl-fp-line", title: b.hash, text: "Fingerprint " + plFp(b.hash) + "…" }),
    known && man && mkEl("div", { class: "us-btns" }, // (permissions) the manager on this one; a plugin I stopped can start again
      mkEl("button", { type: "button", text: "Permissions", "aria-label": `Permissions of ${man.name} in ${s.name}`, onclick: () => plPermManager({ key }) }),
      PL.stopped.get(key) && mkEl("button", { type: "button", text: "Start again", onclick: () => { PL.stopped.delete(key); splSync(); redraw(); } })));
}
// Server menu → Plugins in this server
function splDialog(s) {
  const old = document.querySelector("dialog.spl-dlg");
  if (old) { if (old.open) old.close(); old.remove(); }
  const dlg = mkEl("dialog", { class: "pl-dlg spl-dlg", "aria-label": `Plugins in ${s.name}` });
  const body = mkEl("div", { class: "spl-list" });
  const draw = () => {
    if (!dlg.isConnected) return;
    body.textContent = "";
    const list = splList(s);
    if (!list.length) body.append(usP("This server uses no plugins right now."));
    for (const e of list) body.append(splMemberCard(s, e, draw));
  };
  dlg.redraw = draw;
  const done = mkEl("button", { type: "button", class: "primary", text: "Done" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  done.onclick = close;
  dlg.oncancel = (ev) => { ev.preventDefault(); close(); };
  dlg.append(mkEl("h3", { ico: "puzzle", text: `Plugins in ${s.name}` }),
    usP("The server's admins turned these on for everyone here. They come with Hive, so there's nothing to install. Each runs walled off in a sandbox on your device, only while you have this server open, and only sees this server: never your other servers, your direct messages or your account. Turn one off and it stays off for you."),
    body, mkEl("div", { class: "row end" }, done));
  document.body.append(dlg);
  dlg.showModal();
  draw();
  done.focus();
}
// Settings → Plugins, second half
function usServerPlugins(el) {
  el.append(usHr(), mkEl("h2", { class: "us-h pl-scope-h", ico: "puzzle", text: "Server plugins" }));
  el.append(usP("Turned on by a server's admins for everyone there. They run only while you have that server open, only see that server, and keep their data per server on this device (deleted when you leave it). You can turn any of them off for yourself."));
  let any = false;
  for (const id of S.order) {
    const s = S.servers.get(id), list = splList(s);
    if (!list.length) continue;
    any = true;
    el.append(mkEl("h4", { class: "pl-srv-h", text: s.name }));
    for (const e of list) el.append(splMemberCard(s, e, () => { if (usIsOpen()) usRefresh(); }));
  }
  if (!any) el.append(usP("None of your servers use plugins."));
}


// the server the gallery talks about: the one given, else the open one (owned, not a DM)
function plgServer(s) { const x = s || (S.home ? null : cur()); return x && !x.dm && x.g && x.g.secured && !x.g.deleted ? x : null; }
const plgRec = (id) => { const r = hasOwn(plReg().list, id) ? plReg().list[id] : null; return r && r.src === "builtin" ? r : null; };
function plGallery({ s = null, list = null } = {}) {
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
    if (!rec || !rec.on) row.append(act("Turn on for me", "primary", "Turning on…", () => plSetOn(e.id, true), `Turn on for me: ${e.name}`));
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
function plgOpenUser(id, closeGallery) {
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


return { plReview, plInstall, plPermsFlow, plSetOn, plPermManager, usPlugins, srvPlugins, splDialog, plGallery, plgOpenUser };
});
