import { P } from "../shared/governance.js";
import { DEMO } from "../core/constants.js";
import { b64u, isTouch, store, toast } from "../core/helpers.js";
import { fbText, metaVerdict, sendGov } from "../ui/save-bar.js";
import { ECDSA, signEvent, uidOf } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { cameUp } from "../kit/float.js";
import {
  fmBtn, fmDrop, fmFacts, fmGroup, fmMore, fmNote, fmPick, fmPill, fmPoints, fmRow, fmSwitch, fmText, fmTicks,
} from "../kit/form.js";
import { lsEmpty, lsFind, lsWait } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { enqueue, sendMeta } from "../server/lifecycle.js";
import { handleRow, iCan } from "../server/governance.js";
import { sendSealed } from "../protected/keys.js";
import {
  fmtDate, openServerSettings, refreshServerSettings, renderServerSettings, SD,
} from "../server/settings-dialog.js";
import { cur } from "../render/render.js";
import { confirmBox } from "../ui/dialogs.js";
import { fmtAgo } from "../threads/rules.js";
import { openUserSettings, usIsOpen, usRefresh } from "../settings/page.js";
import { slashAll, slashCommand, slashParse } from "../composer/slash.js";
import { openHome } from "../dm/home.js";
import {
  PL, plCfg, plDeclared, plIsOpt, plPermsOf, plRecState, plReg, plSave, PLUGIN_BUILTIN_REG, PLUGIN_DATA, PLUGIN_PERMS,
} from "./plugins.js";
import { plFail, plHash, plManifest } from "./manifests.js";
import {
  hasOwn, plFetchEntry, plGalleryFields, plRefreshRegistry, plRegistryParse, plRegistryReady, plRegLoad, plSource,
  plSourceCheck, PLUGIN_CHECK_MS, PLUGIN_SOURCE_KEY, plVerCmp,
} from "./source.js";
import {
  plAsset, plAssetCheck, plForgetBuilt, plFromFile, plIconEl, plLoadAsked, plLoadBuiltin, plLoadWhy, plName, plRegEntry,
  plSandbox, PLUGIN_MAX_ICON, PLUGIN_MAX_SHOT,
} from "./pictures.js";
import { plMayRun, plPin, plSalt, plStart, plStop } from "./runtime.js";
import { plCurrent, pluginMsgLive, pluginsView, plVisible } from "./rpc.js";
import { plData, PLUGIN_RPC } from "./methods.js";
import { plRunCommand, plSlash } from "./commands.js";
import { plBannersDraw, plCloseSurface, plComposerBtn, plOpenPanel, plOpenPip } from "./surfaces.js";
import { OV, PL_USER_ONLY, plOvBox, plOvMenu, plOvPlace, plOvSetOff, plOvStep } from "./overlay.js";
import { plActDraft, plActErr, plActSent, plActTyping, plComposerMenu, pluginMsgItems } from "./activity.js";
import { plByRisk, plCareful, plFace, plFrom, plPermRow, plStep, plWaysList, plWords } from "./parts.js";
import { plInstall, plRestart, plSetOn } from "./install.js";
import {
  plActive, plLastUse, plPermManager, plPrivacyDraw, plQuery, plSetPerm, plTargetOf, plTargets, plUseLog,
} from "./permissions.js";
import { plApplyUpdate, plCheckNow, plCheckUpdates, plPending, plSyncAll, plUpdateInfo } from "./updates.js";
import {
  plServerable, pluginsServerLeft, splCfg, splEntry, splHere, splKey, splList, splMarkSeen, splMine, splPerms,
  splSavePrefs, splSetAsked, splSetMine, splSync,
} from "./server-plugins.js";
import { splDialog, srvPlugins } from "./server-page.js";
import { aiMovedNote } from "./ai-provider.js";

// ---- the plugin gallery: "Browse plugins" in Settings → Plugins and in a server's Plugins page (admins)
// One window. First every plugin on the plugin list (registry.json) as a card: search, for whom, order; a click shows all
// about it in the same window; and adding one is the next step there (install.js plReview, splReview below), then back to
// it with what happened. The actions go through the usual paths: a user plugin through plSetOn (the review), a server
// plugin through a review of what it may do here, then the signed server-plugin event like Save in Server settings.
// Everything from the list is untrusted: text only as text nodes, links only https (plGalleryFields), pictures only as
// checked blobs (plIconEl / plAsset). PLUGINS.md, "The plugin gallery".
const PLG = { q: "", scope: "all", free: false, inst: false, sort: "name" }; // filters, kept for the session
// the server the gallery talks about: the one given, else the open one (owned, not a DM)
function plgServer(s) { const x = s || (S.home ? null : cur()); return x && !x.dm && x.g && x.g.secured && !x.g.deleted ? x : null; }
const plgRec = (id) => { const r = hasOwn(plReg().list, id) ? plReg().list[id] : null; return r && r.src === "builtin" ? r : null; };
// s: opened for that server (its admins' page), so "Add" is for the server; list: a list of its own (tests); id: one of them open
export function plGallery({ s = null, list = null, id = "" } = {}) {
  const srv = plgServer(s), x = { srv, first: !!s && !!srv && iCan(srv, P.MANAGE_PLUGINS), w: null, find: null, entries: null, err: "", at: 0, open: "", asks: "", turn: 0 }; // (open, asks: whose page or review is there; turn: counts what the window showed)
  let scope = x.first ? "server" : PLG.scope; // (opened for a server: what it can have, to begin with)
  const count = mkEl("span", { class: "fm-hint", role: "status" }), grid = mkEl("div", { class: "pl-g-grid" }), src = mkEl("span", { class: "fm-hint" });
  const draw = () => {
    const r = PL.regx;
    src.textContent = list ? "A test list (demo)" : (r.src ? `From ${r.src}` : "No plugin source") + (r.at ? `, ${r.ok ? "checked" : "tried"} ${fmtAgo(r.at)}` : "") + (!r.ok && r.err && x.entries ? `. ${r.err}` : "");
    if (!x.entries) { count.textContent = ""; grid.replaceChildren(x.err ? lsEmpty({ icon: "alert", title: "The plugin list didn't load", text: x.err, act: { label: "Try again", icon: "refresh", fb: { busy: "Loading…" }, run: async () => { use(await plRefreshRegistry().catch(() => PL.regx)); (grid.querySelector("button") || x.w.el).focus({ preventScroll: true }); return false; } } }) : lsWait(4)); return; }
    const words = PLG.q.toLowerCase().split(/\s+/).filter(Boolean), all = Object.values(x.entries);
    const shown = all.filter((e) => {
      if (scope !== "all" && !e.scopes.includes(scope)) return false;
      if (PLG.free && (e.permissions.length || (e.optional || []).length)) return false;
      if (PLG.inst && !plgRec(e.id) && !(srv && splEntry(srv, e.id))) return false;
      const hay = [e.id, e.name, e.description, e.author, ...e.tags, ...e.commands.map((c) => "/" + c.name)].join(" ").toLowerCase();
      return words.every((q) => hay.includes(q));
    }).sort((a, b) => (PLG.sort === "new" ? (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0) : 0) || a.name.localeCompare(b.name));
    count.textContent = shown.length === all.length ? `${all.length} plugin${all.length === 1 ? "" : "s"}` : `${shown.length} of ${all.length} plugins`;
    grid.replaceChildren(...shown.map((e) => plgCard(x, e)));
    if (!shown.length) grid.append(lsEmpty({ cls: "pl-g-empty", icon: "search", title: all.length ? "No plugin matches" : "The plugin list is empty", text: all.length ? "Try another word, or fewer filters." : "" }));
    emojify(grid);
  };
  const find = lsFind({ id: "plgQ", label: "Search plugins", value: PLG.q, input: (v) => { PLG.q = v; draw(); } }); find.input.maxLength = 80; x.find = find.input;
  const more = fmTicks({ label: "Only some of them", look: "chips", on: [PLG.inst && "inst", PLG.free && "free"].filter(Boolean), options: [["inst", "Added"], ["free", "Asks for nothing"]], set: (k, on) => { PLG[k] = on; draw(); } });
  for (const [k, n] of [["inst", "plgInst"], ["free", "plgFree"]]) more.querySelector(`input[value="${k}"]`).id = n;
  const top = mkEl("div", { class: "pl-g-list" },
    mkEl("div", { class: "pl-g-tools" }, find, fmDrop({ label: "Order", options: [["name", "By name"], ["new", "Newest first"]], value: PLG.sort, set: (v) => { PLG.sort = v; draw(); } })),
    mkEl("div", { class: "pl-g-chips" }, fmPick({ id: "plgScope", label: "Who it is for", look: "chips", options: [["all", "All"], ["user", "For you"], ["server", "For servers"]], value: scope, set: (v) => { scope = v; if (!x.first) PLG.scope = v; draw(); } }), more, count),
    grid, mkEl("div", { class: "pl-g-src" }, src, !list && fmBtn({ label: "Check for updates", icon: "refresh", ghost: true, small: true, fbKey: "plg-refresh", fb: { busy: "Checking…", fail: "Couldn't check" }, run: () => plCheckNow().finally(() => { x.entries = PL.regx.list; x.err = x.entries ? "" : PL.regx.err; draw(); }) })));
  const head = { title: "Browse plugins", sub: x.first ? `For everyone in ${srv.name}. Each runs in a sandbox and only gets what you allow.` : "Each runs in a sandbox and only gets what you allow.", icon: "puzzle", pic: null, back: null, tools: [], acts: [] };
  x.home = (dir = -1) => {
    const was = x.open;
    x.open = x.asks = ""; x.turn++;
    draw();
    x.w.set({ ...head, body: top, dir, focus: () => (was && grid.querySelector(`[data-plg="${CSS.escape(was)}"] .pl-g-open`)) || (isTouch ? null : find.input) });
    x.w.body.scrollTop = x.w.el.scrollTop = x.at;
    cameUp();
  };
  x.draw = draw;
  x.w = dialogBox({ ...head, id: "dlgPlugins", cls: "pl-gallery", size: "xl", body: top, focus: isTouch ? "none" : find.input });
  x.w.el.redraw = draw;
  const use = (r) => { x.entries = r.list || x.entries; x.err = x.entries ? "" : r.err || "no list"; draw(); if (id && !x.turn && x.entries && hasOwn(x.entries, id)) { const e = x.entries[id]; id = ""; plgOpen(x, e); } };
  if (list) use({ list });
  else {
    draw();
    // the store shows the stored list at once, and fetches the current one whenever that's over a minute old (the
    // 6-hour automatic check is for updates; the store must show new plugins as soon as they're published)
    plRegistryReady().catch(() => PL.regx).then((r) => {
      use(r);
      if (r.list && Date.now() - (r.at || 0) > 60e3) plRefreshRegistry().catch(() => PL.regx).then(use);
    });
  }
  return x.w.el;
}
const plgTop = (x) => x.w.body.scrollTop || x.w.el.scrollTop; // how far the list is scrolled (on a low screen all of the window scrolls)
// how plugin e stands: mine (rec), an update for it, the server's entry (se, on or off), and what I may do there
function plgState(x, e) {
  const { srv } = x, rec = plgRec(e.id), forUser = e.scopes.includes("user"), forSrv = e.scopes.includes("server"), ver = rec ? rec.ver || (rec.manifest && rec.manifest.version) || "" : "";
  const se = srv && forSrv && srv.g.plugins.has(e.id) ? srv.g.plugins.get(e.id) : null;
  return { rec, forUser, forSrv, se, srvOn: !!(se && se.on), may: !!srv && forSrv && iCan(srv, P.MANAGE_PLUGINS), upd: !!ver && plVerCmp(e.version, ver) > 0 };
}
const plgBy = (e) => [e.author && plWords(e.author), e.author && ", ", `version ${e.version}`].filter(Boolean);
// a card in the list: what it is in a glance, and Add. All of it opens the details
function plgCard(x, e) {
  const st = plgState(x, e), all = [...e.permissions, ...(e.optional || [])], risky = all.some((p) => PLUGIN_PERMS[p].risk >= 2), n = "plg-n-" + e.id;
  const srvs = st.forSrv && (x.first || !st.forUser), forSrv = srvs && st.may, done = srvs ? st.srvOn : !!st.rec; // (srvs: the card is about the server, else about me)
  return mkEl("article", { class: "pl-g-card", "data-plg": e.id, "aria-labelledby": n },
    mkEl("div", { class: "pl-g-top" }, plIconEl(e), mkEl("div", { class: "pl-g-title" }, mkEl("button", { type: "button", class: "pl-g-open", id: n, text: e.name, onclick: () => plgOpen(x, e) }), mkEl("span", { class: "pl-g-by" }, e.author ? plWords(e.author) : `Version ${e.version}`))),
    e.description && mkEl("p", { class: "pl-g-desc", text: e.description }),
    mkEl("div", { class: "pl-g-foot" }, mkEl("span", { class: "pl-g-pills" }, risky && plCareful(), !all.length && fmPill("Asks for nothing"), st.forSrv && !st.forUser && fmPill("For servers"), x.first && !st.forSrv && fmPill("Only for you")),
      st.upd ? fmBtn({ label: "Update", icon: "refresh", small: true, primary: true, aria: `Update ${e.name} to ${e.version}`, fbKey: "plg-do-" + e.id, fb: { busy: "Updating…" }, run: () => plgDo(x, e, (w) => plgUpdate(e.id, w)) })
        : done ? mkEl("span", { class: "pl-g-done", ico: "check", text: srvs ? "On" : st.rec.on ? "Added" : "Added, off" })
          : (forSrv || !srvs) && fmBtn({ label: "Add", icon: "plus", small: true, aria: `Add ${e.name}${forSrv ? " for everyone in " + x.srv.name : ""}`, fbKey: "plg-do-" + e.id, fb: { busy: "Loading…" }, run: () => plgDo(x, e, (w) => (forSrv ? splTurnOnFlow(x.srv, e.id, w) : plgAddMine(e, w))) })));
}
// (a record under this id that isn't the hosted one, from a link or a file, is never what "Add" turns on)
async function plgAddMine(e, w) {
  const other = hasOwn(plReg().list, e.id) && !plgRec(e.id);
  if (other) throw new Error(`Another plugin uses the id "${e.id}" here. Remove it in Settings → Plugins first`);
  await plSetOn(e.id, true, { w });
}
// do something about e: work(w), w the window that its review is a step of. Then show where that left it: its details, or the
// list again when it was said no to from there. Gives back false, for the button: nothing to say on it.
// It may take a while (its code is downloaded, the change is sent), and someone may be looking at something else by then:
// that stays, and what became of e is said in a toast (w.still: parts.js plStep)
async function plgDo(x, e, work) {
  const from = x.open, was = JSON.stringify(plgSnap(x, e));
  let turn = x.turn, said = "", err = null;
  const w = Object.create(x.w, { still: { value: () => x.turn === turn }, set: { value: (p) => { turn = ++x.turn; x.asks = e.id; return x.w.set(p); } } });
  if (!from) x.at = plgTop(x);
  try { said = await work(w); } catch (bad) { if (!bad || !bad.quiet) console.error(bad); err = bad || new Error("something went wrong"); }
  const did = was !== JSON.stringify(plgSnap(x, e)), what = typeof said === "string" ? said : "", why = (start) => fbText(err, err.plain ? "" : start);
  const news = err ? why(`${e.name} didn't work`) : !did ? "" : what ? `${e.name}: ${what}` : plgSaid(x, e);
  const show = (dir) => { plgOpen(x, e, dir); if (err) x.w.say(why("Didn't work")); else if (did) x.w.say(what || plgSaid(x, e), "ok"); };
  if (!x.w.el.isConnected) { if (news) toast(news, { ms: 6000 }); }
  else if (w.still()) { if (from || news) show(-1); else x.home(); }
  else if (x.open === e.id && !x.asks) { if (news) show(0); }
  else if (x.asks !== e.id) { // (the same: it was asked for twice, and its review is there)
    if (!x.open && !x.asks) x.draw(); // (the list: its card says it too)
    toast(news || `${e.name} waits for your yes`, news ? { ms: 6000 } : { ms: 10000, action: "Review…", run: () => { if (x.w.el.isConnected) { plgOpen(x, e); plgDo(x, e, work); } } });
  }
  return false;
}
const plgSnap = (x, e) => { const { rec, se } = plgState(x, e); return [rec && [rec.on, rec.ver, rec.hash], se && [se.on, se.at]]; };
const plgSaid = (x, e) => { const { rec, srvOn } = plgState(x, e); return rec && rec.on ? `${e.name} is on` : srvOn ? `${e.name} is on for everyone in ${x.srv.name}` : `${e.name} is off`; };
// all about one plugin, in the same window
function plgOpen(x, e, dir = 1) {
  const st = plgState(x, e), { rec, srvOn, may } = st, srv = x.srv, close = () => x.w.close(), all = plByRisk([...e.permissions, ...(e.optional || [])]);
  if (!x.open && !x.asks) x.at = plgTop(x);
  x.open = e.id; x.asks = ""; x.turn++;
  // what's new: this version's line, then the earlier ones
  const vers = Object.keys(e.changelog || {}).sort((a, b) => plVerCmp(b, a)), earlier = vers.filter((v) => v !== e.version);
  const latest = (e.changelog && hasOwn(e.changelog, e.version) && e.changelog[e.version]) || (!vers.length && e.changes) || "";
  // screenshots (checked pictures; a click shows one bigger)
  const shots = (e.screenshots || []).length > 0 && mkEl("div", { class: "pl-g-shots" }, e.screenshots.map((f, i) => {
    const b = mkEl("button", { type: "button", class: "pl-g-shot", "aria-label": `Screenshot ${i + 1} of ${e.name}`, "aria-pressed": "false", onclick: () => { const on = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(on)); b.classList.toggle("big", on); } });
    plAsset(e, f, { max: PLUGIN_MAX_SHOT }).then((url) => b.append(mkEl("img", { alt: "", src: url, draggable: "false", decoding: "async" })), () => b.remove());
    return b;
  }));
  const on = [rec && fmSwitch({ icon: "user", title: "On for you", desc: rec.on ? "In every server and direct message." : "It is added, but doesn't run.", on: rec.on, set: async (v) => { await plSetOn(e.id, v); if (x.open === e.id && !x.asks) plgOpen(x, e, 0); } }),
    rec && fmRow({ icon: "gear", title: "What it may do for you", desc: "And what it used lately, its data, removing it.", go: () => plgOpenUser(e.id, close) }),
    st.se && may && fmSwitch({ icon: "users", title: `On for everyone in ${srv.name}`, desc: splMine(srv.id, e.id).off ? "Off for you." : null, on: srvOn, set: (v) => { plgDo(x, e, (w) => (v ? splTurnOnFlow(srv, e.id, w) : splTurnOffFlow(srv, e.id))); } }),
    srvOn && may && fmRow({ icon: "gear", title: "What it may do in the server", go: () => { close(); openServerSettings(srv, "plugins", e.id); } }),
    srvOn && !may && fmRow({ icon: "users", title: `On in ${srv.name}`, desc: splMine(srv.id, e.id).off ? "Turned on by its admins, off for you." : "Turned on by its admins.", go: () => { splDialog(srv, e.id); } })].filter(Boolean);
  const ways = plWaysList(e, e, null, rec && rec.on ? e.id : srvOn ? splKey(srv.id, e.id) : "");
  const main = [e.description && mkEl("p", { class: "pl-g-about", text: e.description }),
    st.forSrv && !st.forUser && !may && !srvOn && fmNote({ text: srv ? "It is for servers. Someone with Manage plugins can turn it on here." : "It is for servers: a server's admins turn it on (Server settings → Plugins)." }),
    on.length > 0 && fmGroup({}, on), shots,
    fmGroup({ title: "What it may do" }, all.map((p) => plPermRow({ p, man: e, srv: !st.forUser, badges: [(e.optional || []).includes(p) && fmPill("Optional")] })), !all.length && fmRow({ icon: "check", title: "It asks for no permissions", desc: "It can't see or do anything of yours." })),
    (latest || earlier.length > 0) && fmGroup({ title: `What's new in ${e.version}` }, mkEl("p", { class: "fm-p" }, latest || "Nothing was said about this version."), earlier.length > 0 && fmMore({ label: "Earlier versions", badge: String(earlier.length) }, fmFacts(earlier.map((v) => ({ label: v, value: plWords(e.changelog[v]) })))))];
  const side = [ways && fmGroup({ title: "Where to find it" }, ways),
    fmGroup({ title: "About it" }, fmFacts([{ label: "By", value: e.author ? plWords(e.author) : "It doesn't say" }, { label: "Version", value: e.version }, e.updated && !isNaN(Date.parse(e.updated)) && { label: "Updated", value: fmtDate(Date.parse(e.updated)) },
      e.homepage && { label: "Home page", value: mkEl("a", { href: e.homepage, target: "_blank", rel: "noopener noreferrer nofollow", referrerpolicy: "no-referrer", class: "pl-g-link", text: (() => { try { return new URL(e.homepage).host; } catch { return "Homepage"; } })() }) },
      { label: "For", value: st.forUser && st.forSrv ? "You, or a whole server" : st.forSrv ? "A whole server" : "You" },
      e.tags.length > 0 && { label: "Tags", value: mkEl("span", { class: "pl-g-tags" }, e.tags.map((t) => mkEl("button", { type: "button", class: "pl-g-tag", text: t, title: "Show the plugins with this tag", onclick: () => { x.find.value = t; x.find.dispatchEvent(new Event("input")); x.at = 0; x.home(); } }))) }]))];
  const body = mkEl("div", { class: "pl-g-more", "data-plg": e.id }, mkEl("div", { class: "pl-g-main" }, main), mkEl("div", { class: "pl-g-side" }, side));
  const mine = st.forUser && !rec && { label: st.may && !srvOn ? "Add for me" : "Add it", icon: "plus", keep: true, primary: !(x.first && may && !srvOn), fb: { busy: "Loading…" }, run: () => plgDo(x, e, (w) => plgAddMine(e, w)) };
  const server = may && !srvOn && { label: `Add to ${srv.name}`, icon: "users", keep: true, primary: !mine || !mine.primary, fb: { busy: "Loading…" }, run: () => plgDo(x, e, (w) => splTurnOnFlow(srv, e.id, w)) };
  const update = st.upd && { label: `Update to ${e.version}`, icon: "refresh", keep: true, primary: true, fb: { busy: "Updating…" }, run: () => plgDo(x, e, (w) => plgUpdate(e.id, w)) };
  const acts = (update ? [server && { ...server, primary: false }, update] : [server && !server.primary && server, mine && !mine.primary && mine, server && server.primary && server, mine && mine.primary && mine]).filter(Boolean);
  x.w.set({ title: e.name, sub: mkEl("p", { class: "dlg-sub" }, plgBy(e)), icon: null, pic: plIconEl(e), tools: [], back: () => x.home(), acts, body, dir, focus: "none" });
  cameUp(); // (the second half of a double click on "Add it" isn't for a button of this page)
}
// a user plugin's page in Settings → Plugins
export function plgOpenUser(id, closeGallery) {
  closeGallery();
  openUserSettings("plugins", "", id);
}
// Update from the gallery: the list's version loaded (and checked) first, then the usual update (a review if it asks for more).
// Gives back what was installed ("" when it was said no to)
async function plgUpdate(id, w) {
  const e = plRegEntry(id), b = PL.built.get(id);
  if (e && (!b || !b.man || b.stale || b.version !== e.version)) plForgetBuilt(id);
  await plLoadBuiltin(id);
  const now = PL.built.get(id), r = await plApplyUpdate(id, { w, quiet: true });
  if (r === "No update") throw plFail(now && now.stale ? `The new version couldn't be loaded: ${now.stale}` : now && now.man ? "You have this version already" : plLoadWhy(id));
  return /^Not/.test(r) ? "" : r;
}
// for everyone in a server: what it may do here (careful ones start off, as in Server settings), then the signed
// server-plugin event (sendGov: the same checks and refusals as Save in Server settings → Plugins). w: the window the
// review is a step of
export async function splTurnOnFlow(s, id, w = null) {
  if (!iCan(s, P.MANAGE_PLUGINS)) throw new Error(`You need Manage plugins in ${s.name}`);
  if (!plServerable(id)) throw new Error("It can't run in servers");
  const b = await plLoadAsked(id);
  if (!b || !b.man) throw plFail(plLoadWhy(id));
  const ok = await splReview(s, b, w, async (perms, req) => {
    await sendGov(s, { k: "server-plugin", id, on: true, perms, req });
    splMarkSeen(s);
    if (PLUGIN_BUILTIN_REG[id] && PLUGIN_BUILTIN_REG[id].since) splSetAsked(s, id, Object.keys(PLUGIN_BUILTIN_REG[id].since)); // (decided now)
  });
  if (!ok) return false;
  if (!w) toast(`${b.man.name} is on for everyone in ${s.name}`);
  splShow(s, id);
  return true;
}
// the server's page under it: at once when it is about this plugin; what isn't saved about another one stays
const splShow = (s, id) => { if (SD.s === s && SD.tab === "plugins") setTimeout(() => (SD.sub === id ? renderServerSettings : refreshServerSettings)(), 50); };
export async function splTurnOffFlow(s, id) {
  const e = splEntry(s, id);
  if (!e) return false;
  const ok = await confirmBox({ title: `Turn ${plName(id)} off for everyone in ${s.name}?`, text: "It stops for every member at once. You can turn it on again at any time.", ok: "Turn off", fb: { busy: "Turning off…" }, run: () => sendGov(s, { k: "server-plugin", id, on: false, perms: e.perms, req: e.req || [] }) });
  if (ok) splShow(s, id);
  return ok;
}
// the admin's review: a switch per permission, as each reads for a server plugin (what it had here before starts as it
// was). run(perms, req) sends it; resolves to true, or null for no
function splReview(s, b, w, run) {
  const man = b.man, was = s.g.plugins.get(man.id), req = (was && was.req) || [], checks = new Map(), src = plSource().url || "";
  const rows = plByRisk(plDeclared(man).filter((p) => !PL_USER_ONLY.has(p))).map((p) => { // (optional ones too; never the user-only ones: the AI key, ui:overlay, activity:read)
    const d = PLUGIN_PERMS[p], row = plPermRow({ p, man, srv: true, open: true, id: "splr-" + p.replace(/[^a-z]/g, "-"), badges: [plIsOpt(man, p) && fmPill(req.includes(p) ? "Required here" : "Optional")], say: [d.risk >= 2 && "Each member also has to say yes for themselves."], on: was ? was.perms.includes(p) : d.risk < 2, set: () => {} });
    checks.set(p, row.querySelector("input"));
    return row;
  });
  return plStep(w, { title: `Add ${man.name} to ${s.name}?`, sub: man.description, pic: plFace(man.id), ok: "Turn on for everyone", cls: "spl-review", fb: { busy: "Turning on…", done: "On" }, body: [
    fmPoints([{ icon: "users", title: "Everyone here gets it", text: "Nobody installs anything. Members can turn it off for themselves." }, { icon: "shield", title: "It only sees this server", text: "It runs in a sandbox on each member's device, only while they have this server open." }]),
    b.stale && fmNote({ icon: "download", title: "This is a saved copy", text: b.stale }),
    fmGroup({ title: "What it may do here" }, rows, !rows.length && fmText("It asks for no permissions.")),
    fmMore({ label: "Where its code comes from", desc: "Hosted with Hive, and checked against the plugin list.", icon: "info" }, plFrom({ man, hash: b.hash, src: "builtin", url: src && src + man.id + "/" }))],
    run: async () => { const perms = [...checks].filter(([, c]) => c.checked).map(([p]) => p); await run(perms, req.filter((p) => perms.includes(p))); return true; } });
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
