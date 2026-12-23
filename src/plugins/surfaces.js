import { LONG_MAX } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { saveHolds } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn } from "../kit/form.js";
import { openChannel, openServer } from "../ui/navigation.js";
import { openUserSettings } from "../settings/page.js";
import { cbAnchor } from "../composer/drawer.js";
import { draftHere } from "../composer/drafts.js";
import { PL, plGranted, PLUGIN_SCRIPTS } from "./plugins.js";
import { plDropFrame, plEmit, plFrame, plPost } from "./runtime.js";
import { plCurrent, plViewNow } from "./rpc.js";
import { mkElIn } from "./commands.js";
import { plOvOff, plOvSetOff } from "./overlay.js";
import { plComposerMenu } from "./activity.js";
import { plFace } from "./parts.js";
import { plPermsChanged, plPrivacySoon } from "./permissions.js";
import { splDialog } from "./server-page.js";
import { plGallery, plgOpenUser } from "./gallery.js";

// ---- surfaces: the floating window and the panel
// a plugin's page: mine in Settings → Plugins, a server's in "Plugins in this server"
const plOpenPage = (r) => { const s = r.sid && S.servers.get(r.sid); if (s) splDialog(s, r.man.id); else plgOpenUser(r.key, () => {}); };
// a window frame with Hive's own title bar ("🧩 Plugin · name", its page, ✕), a slot for questions, and the plugin's frame
function plChrome(doc, r, surface, onClose) {
  const close = mkElIn(doc, "button", { type: "button", class: "icon-btn pl-x", title: "Close", "aria-label": "Close", text: "✕" });
  close.onclick = onClose;
  const page = doc === document && mkEl("button", { type: "button", class: "icon-btn pl-gear", ico: "gear", title: "What it may do", "aria-label": `What ${r.man.name} may do`, onclick: () => plOpenPage(r) }); // (a window of its own can't open one here)
  const head = mkElIn(doc, "div", { class: "pl-head" },
    mkElIn(doc, "span", { class: "pl-badge", ico: "puzzle", text: r.sid ? "Server plugin" : "Plugin" }), mkElIn(doc, "span", { class: "pl-name", text: r.man.name }), ...(page ? [page] : []), close);
  const ask = mkElIn(doc, "div", { class: "pl-ask", role: "alertdialog", "aria-label": "A plugin wants to send a message", hidden: true });
  const body = mkElIn(doc, "div", { class: "pl-body" });
  // it may come up right under the pointer: the second half of a double click isn't meant for the plugin (and would count as a
  // click on something of its own, plGesture). cameUp can't see into its frame. Only the pointer waits, not the keyboard
  body.style.pointerEvents = "none"; setTimeout(() => { body.style.pointerEvents = ""; }, 500);
  const wrap = mkElIn(doc, "div", { class: "pl-win pl-win-" + surface }, head, ask, body);
  return { wrap, head, ask, body };
}
export async function plOpenPip(r, { width = 380, height = 540 } = {}) {
  if (r.pip) { try { r.pip.win ? r.pip.win.focus() : r.pip.wrap.focus(); } catch {} return { mode: r.pip.mode }; }
  const dpip = window.documentPictureInPicture;
  if (dpip && typeof dpip.requestWindow === "function") {
    let w = null;
    try { w = await dpip.requestWindow({ width, height }); } catch (e) { console.info("picture-in-picture not available", e); }
    if (w) {
      if (PL.pipOwner && PL.pipOwner !== r) plCloseSurface(PL.pipOwner, "pip"); // the browser closed it anyway: one per page
      const d = w.document;
      // its own policy, the same as this page's for frames (only this site), and no scripts in it at all
      d.head.append(mkElIn(d, "meta", { "http-equiv": "Content-Security-Policy", content: "default-src 'none'; script-src " + PLUGIN_SCRIPTS + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://cdn.jsdelivr.net; frame-src 'none'; base-uri 'none'; form-action 'none'" })); // (the plugin's srcdoc frame inherits it)
      d.head.append(mkElIn(d, "link", { rel: "stylesheet", href: new URL("style.css", location.href).href }));
      d.title = `${r.man.name} · Hive plugin`;
      for (const at of ["data-theme", "style", "class"]) { const v = document.documentElement.getAttribute(at); if (v != null) d.documentElement.setAttribute(at, v); }
      d.body.className = "pl-pip-body";
      const ch = plChrome(d, r, "pip", () => w.close());
      d.body.append(ch.wrap);
      r.pip = { mode: "pip", win: w, ...ch, fr: plFrame(r, "pip", ch.body) };
      PL.pipOwner = r;
      w.addEventListener("pagehide", () => { if (r.pip && r.pip.win === w) plSurfaceGone(r, "pip"); });
      plEmitSurface(r);
      return { mode: "pip" };
    }
  }
  return plOpenPanel(r, "pip");
}
// a floating panel in this page: drag it by its title bar, resize it from the corner
export function plOpenPanel(r, surface) {
  if (r[surface]) return { mode: r[surface].mode };
  const ch = plChrome(document, r, surface, () => plCloseSurface(r, surface));
  ch.wrap.classList.add("pl-float");
  ch.wrap.tabIndex = -1;
  const n = [...PL.run.values()].filter((x) => x.pip || x.panel).length;
  ch.wrap.style.right = 16 + n * 24 + "px"; ch.wrap.style.bottom = 90 + n * 24 + "px";
  plDrag(ch.wrap, ch.head);
  document.body.append(ch.wrap);
  r[surface] = { mode: "panel", win: null, ...ch, fr: plFrame(r, surface, ch.body) };
  plEmitSurface(r);
  return { mode: "panel" };
}
function plDrag(wrap, handle) {
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    e.preventDefault();
    const r0 = wrap.getBoundingClientRect(), dx = e.clientX - r0.left, dy = e.clientY - r0.top;
    handle.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const x = Math.max(0, Math.min(innerWidth - 60, ev.clientX - dx)), y = Math.max(0, Math.min(innerHeight - 40, ev.clientY - dy));
      wrap.style.left = x + "px"; wrap.style.top = y + "px"; wrap.style.right = "auto"; wrap.style.bottom = "auto";
    };
    const up = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up); handle.removeEventListener("pointercancel", up); };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
}
export function plCloseSurface(r, surface) {
  const x = r[surface];
  if (!x) return;
  if (x.win) { try { x.win.close(); } catch {} }
  plSurfaceGone(r, surface);
}
function plSurfaceGone(r, surface) {
  const x = r[surface];
  if (!x) return;
  r[surface] = null;
  if (x.onClose) x.onClose();
  if (x.fr) plDropFrame(x.fr);
  if (!x.win) x.wrap.remove();
  if (PL.pipOwner === r && surface === "pip") PL.pipOwner = null;
  plEmitSurface(r);
}
// "Open" where a plugin's page and Browse plugins say how to get to its window. What is open over the chat closes first,
// unless something in it isn't saved. Hidden while the plugin doesn't run: one that is starting gets it a moment later.
// key: "games", or "s:<server>:games"
export function plWinBtn(key, man) {
  const may = () => { const r = PL.run.get(key); return r && ["ui:pip", "ui:panel"].find((p) => plGranted(r, p)); };
  const open = async () => {
    const r = PL.run.get(key), how = may(), over = [...document.querySelectorAll("dialog[open]:not([data-m-ghost])")].reverse();
    if (!how || over.some(saveHolds)) return;
    for (const d of over) d.close();
    if (how === "ui:pip") await plOpenPip(r); else plOpenPanel(r, "panel");
    const at = r.pip || r.panel;
    if (at && !at.win) at.wrap.focus(); // (the next Tab goes into it)
  };
  const b = fmBtn({ label: "Open", icon: "pip", small: true, aria: `Open the window of ${man.name}`, run: () => { open(); } });
  let n = 0;
  const see = () => { b.hidden = !may(); if (b.hidden && ++n < 25 && (n < 5 || b.isConnected)) setTimeout(see, 200); };
  see();
  return b;
}
function plEmitSurface(r) {
  const d = { pip: !!r.pip, panel: !!r.panel, pipMode: r.pip ? r.pip.mode : null };
  for (const fr of r.frames) plPost(fr, { ev: "surface", d });
  if (PL.run.get(r.key) === r) plPermsChanged(r); // (permissions) "only while its window is open" starts or ends here
  plPrivacySoon();
}

// ---- extension points in Hive's UI
// the 🧩 button in the channel header: open a plugin's window or panel
export function plToolbar() {
  let b = $("plToolbarBtn");
  const list = [...PL.run.values()].filter((r) => plGranted(r, "ui:pip") || plGranted(r, "ui:panel") || (!r.sid && plGranted(r, "ui:overlay")));
  if (!b) {
    if (!list.length) return;
    b = mkEl("button", { type: "button", class: "icon-btn", id: "plToolbarBtn", title: "Plugins", "aria-label": "Plugins", ico: "puzzle" });
    b.onclick = () => plToolbarMenu(b);
    const anchor = $("dmMenuBtn");
    if (anchor) anchor.before(b); else return;
  }
  b.hidden = !list.length;
}
// a row for each place a plugin has here (its window, its panel, what it draws on the chat): whose it is, where, on or off
function plToolbarMenu(at) {
  const items = () => [...[...PL.run.values()].flatMap((r) => {
    const name = r.man.name + (r.sid ? " (server)" : ""), pic = () => plFace(r.man.id, !r.sid && r.rec.src !== "builtin");
    const sw = (hint, on, set) => ({ label: name, hint, pic, on, set });
    return [plGranted(r, "ui:pip") && sw("Floating window", !!r.pip, (on) => (on ? plOpenPip(r) : plCloseSurface(r, "pip"))),
      plGranted(r, "ui:panel") && sw("Panel beside the chat", !!r.panel, (on) => (on ? plOpenPanel(r, "panel") : plCloseSurface(r, "panel"))),
      !r.sid && plGranted(r, "ui:overlay") && sw("On the chat", !plOvOff(r), (on) => plOvSetOff(r.key, !on))].filter(Boolean); // (ui:overlay)
  }), "-", { label: "Your plugins", icon: "gear", run: () => openUserSettings("plugins") }, { label: "Browse plugins", icon: "search", run: () => { plGallery(); } }];
  openMenu(at, items, { kind: "plugin", label: "Plugins", align: "end", head: { title: "Plugins", icon: "puzzle" } });
}
// the 🧩 button in the message box: the plugins' message box entries
export function plComposerBtn() {
  const box = $("composer") && $("composer").querySelector(".input-box");
  if (!box) return;
  let b = $("plComposerBtn");
  const any = [...PL.run.values()].some((r) => [...r.actions.values()].some((a) => a.where === "composer" && !a.pin) && plGranted(r, "ui:composer"));
  if (!b && any) {
    b = mkEl("button", { type: "button", class: "icon-btn", id: "plComposerBtn", title: "Plugins", "aria-label": "Plugin actions", ico: "puzzle" });
    b.onclick = () => plComposerMenu(cbAnchor(b));
    box.append(b); // cbFit puts it in the bar or the drawer (composer drawer)
  }
  if (b) b.hidden = !any;
  // pinned entries (ui.addAction pin: true, one per plugin): their own button, a slot of the composer drawer
  // ("pl:<plugin id>", "pl:s.<plugin id>" for a server plugin; in the drawer until moved). The label and the plugin's
  // name are in its tooltip and accessible name; the icon is one of Hive's (an unknown glyph shows as text).
  const want = [];
  for (const r of PL.run.values()) {
    if (!plGranted(r, "ui:composer")) continue;
    for (const a of r.actions.values()) if (a.where === "composer" && a.pin) want.push({ r, a, id: "plPin-" + r.key.replace(/[^\w-]/g, "_") });
  }
  for (const el of [...$("composer").querySelectorAll(".pl-pin")]) if (!want.some((w) => w.id === el.id && el._pl && el._pl.r === w.r && el._pl.a === w.a)) el.remove();
  for (const w of want) {
    let p = $(w.id);
    const t = `${w.a.label} (${w.r.man.name}${w.r.sid ? ", server plugin" : ", plugin"})`;
    if (!p) {
      p = mkEl("button", { type: "button", class: "icon-btn pl-pin", id: w.id, "data-slot": "pl:" + (w.r.sid ? "s." : "") + String(w.r.rec.id).replace(/[^\w.-]/g, "_").slice(0, 64) });
      p.onclick = () => { const x = p._pl; if (x && PL.run.get(x.r.key) === x.r) plComposerPick(x.r, x.a); };
      box.append(p); // cbFit places it (composer drawer)
    }
    p._pl = { r: w.r, a: w.a };
    if (p.dataset.ico !== w.a.icon) { p.replaceChildren(icon(w.a.icon)); p.dataset.ico = w.a.icon; }
    p.title = t; p.setAttribute("aria-label", t);
  }
}
// the person picked one of r's message box entries (the 🧩 menu or its pinned button): it gets the box's text and 30 s
// of composer.insert
export function plComposerPick(r, a) {
  if (!plGranted(r, "ui:composer") || !r.actions.has(a.id)) return; // switched servers, or it went, while the menu was open
  plComposerOpen(r, "main");
  r.clickUntil = Date.now() + 30000;
  plEmit("action", (x) => (x === r ? { id: a.id, where: "composer", composer: { text: $("text").value.slice(0, LONG_MAX) } } : undefined), { bgOnly: true });
}
// composer.insert's window: box k ("main" | "thread"), for ms, only while that box writes to the same conversation
export function plComposerOpen(r, k, ms = 30000) { r.cw = { k, here: draftHere(k), until: Date.now() + ms }; }
export function plComposerWin(r, fr) {
  if (r.cw && Date.now() <= r.cw.until) return r.cw;
  // a click (or Enter) in its own panel or window right now: the main box (the browser says whether there was one;
  // a plugin can't fake it)
  // (the click must be in that frame: focus sits in it, which the focus guard only allows after a real click or Tab.
  // Any keypress in Hive's own message box also makes the page "active", and that let a panel type into my draft)
  if (fr && fr.surface !== "background" && navigator.userActivation && navigator.userActivation.isActive && fr.doc.activeElement === fr.f) return { k: "main", here: draftHere("main"), until: Date.now() };
  return null;
}
// a channel's menu: the plugins' entries (ui:banner); picking one opens that channel first
menuAdd("channel", "plugin", { id: "plugins", name: "Plugin entries", short: "Plugins", icon: "puzzle", at: 10, make: ({ s, chId }) => pluginChanItems(s, chId) });
function pluginChanItems(s, chId) {
  if (!PL.run.size) return [];
  const out = [];
  for (const r of PL.run.values()) {
    if (r.sid && r.sid !== s.id) continue;
    if (!plGranted(r, "ui:banner")) continue;
    for (const a of r.actions.values()) {
      if (a.where !== "channel") continue;
      out.push({ label: a.label, hint: r.man.name + (r.sid ? " (server)" : ""), icon: a.icon || "puzzle", run: async () => {
        if (S.current !== s.id || S.home) await openServer(s.id, chId);
        else if (s.current !== chId) await openChannel(s, chId);
        if (S.current !== s.id || s.current !== chId || PL.run.get(r.key) !== r || !plGranted(r, "ui:banner")) return;
        plViewNow(); // (its channel event first, so the plugin knows where it is)
        r.clickUntil = Date.now() + 30000;
        plComposerOpen(r, "main");
        plEmit("action", (x) => (x === r ? { id: a.id, where: "channel" } : undefined), { bgOnly: true });
      } });
    }
  }
  return out;
}
// ---- ui:banner: one small bar per plugin above the open channel's messages, with Hive's frame (the plugin's icon and name,
// then what it says as text with the emoji it chose, one button, ✕). It belongs to the channel it was shown in: a switch removes it (plViewNow).
export function plBannersGone() { let any = false; for (const r of PL.run.values()) if (r.banner) { r.banner = null; any = true; } if (any) plBannersDraw(); }
export function plBannersDraw() {
  const main = $("main"), wrap = main && main.querySelector(".log-wrap");
  if (!wrap) return;
  let box = $("plBanners");
  const x = plCurrent(), key = x ? x.s.id + "|" + x.c.id : "";
  const list = [...PL.run.values()].filter((r) => r.banner && r.banner.key === key && plGranted(r, "ui:banner")).sort((a, b) => a.banner.n - b.banner.n).slice(0, 2);
  if (!box) { if (!list.length) return; box = mkEl("div", { id: "plBanners", class: "pl-banners" }); wrap.before(box); }
  box.hidden = !list.length;
  box.replaceChildren(...list.map((r) => {
    const b = r.banner, kids = [plFace(r.man.id, !r.sid && r.rec.src !== "builtin"),
      mkEl("span", { class: "pl-banner-say" }, mkEl("span", { class: "pl-banner-who", text: r.man.name + (r.sid ? " (server plugin)" : "") + ":" }), " ",
        b.icon && mkEl("span", { class: "pl-banner-ico", "aria-hidden": "true" }, icon(b.icon)), mkEl("span", { class: "pl-banner-text", text: b.text }))];
    if (b.button) kids.push(mkEl("button", { type: "button", class: "pl-banner-btn", text: b.button, onclick: () => {
      if (PL.run.get(r.key) !== r || r.banner !== b) return;
      r.clickUntil = Date.now() + 30000;
      plComposerOpen(r, "main");
      plEmit("banner", (y) => (y === r ? { action: "button" } : undefined), { bgOnly: true });
    } }));
    kids.push(mkEl("button", { type: "button", class: "icon-btn pl-banner-x", ico: "x", title: "Close", "aria-label": `Close ${r.man.name}'s bar`, onclick: () => {
      if (r.banner !== b) return;
      r.banner = null; plBannersDraw();
      plEmit("banner", (y) => (y === r ? { action: "close" } : undefined), { bgOnly: true });
    } }));
    return mkEl("div", { class: "pl-banner", role: "status" }, ...kids);
  }));
}
