import { $ } from "../core/constants.js";
import { cur } from "../render/render.js";
import { T } from "../threads/rules.js";

// ---------- motion: small enter / exit animations ----------
// One layer over the rest of the UI (Web Animations + CSS, no library). Timings and the reduced-motion
// switch are CSS custom properties (--m-in, --m-out, --m-move... in the "motion" block of style.css), so
// Appearance > Animations (and the system setting) change everything in one place.
// - Dialogs: showModal / show / close are wrapped. Opening scales up from 0.96 toward what was clicked (a
//   bottom sheet slides up instead; the backdrop fades). close() still closes at once (open, returnValue, the
//   close event and focus are exactly as before); an inert, click-through "ghost" of it then fades out where
//   it was. Escape goes through close() too. remove() right after close() waits for the ghost.
// - Popups the code appends (.ctx menus and the emoji picker, the GIF panel, the side panels, the image
//   viewer, anything with a data-motion attribute) come in from where they were opened: the last click, or
//   the button that had focus. motion.out(el) plays that backwards, then removes the element (it loses its id
//   and stops taking input right away, so the next one can open while it fades).
// - New messages at the bottom, new reactions, rising badges, the typing line, the toast and settings
//   sections: see handle() and the toast observer below.
// - Things that toggle `hidden` (composer pop-ups, jump button, thread pane, side panels) are CSS only.
// data-motion values: pop | reveal | fade | from-bottom | from-top | from-left | from-right | none;
// data-motion-origin="x y" (fractions of the box) is where it grows from when nothing was clicked.
export const motion = (() => {
  const root = document.documentElement;
  const now = () => performance.now();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const safe = (fn) => { try { return fn(); } catch (e) { console.error(e); } };
  const msOf = (v) => { v = String(v || "").trim(); const n = parseFloat(v); return !isFinite(n) ? 0 : /ms$/.test(v) ? n : /s$/.test(v) ? n * 1000 : n; };
  // the current timings; all 0 in a hidden tab (no frames run there, so nothing animates at all)
  // The --m-* values only come from style.css's :root, html.reduce-motion and the prefers-reduced-motion rule
  // (html:not(.full-motion)), so they can only change with html's classes, that media query or the tab's visibility:
  // read once per combination instead of a getComputedStyle (a style recalculation) for every batch of DOM changes
  const rmq = matchMedia("(prefers-reduced-motion: reduce)");
  let tKey = "", tVal = null;
  function timing() {
    const key = root.className + "|" + document.hidden + "|" + rmq.matches;
    if (key === tKey && tVal) return { ...tVal };
    tVal = timingNow(); tKey = key;
    return { ...tVal };
  }
  function timingNow() {
    const cs = getComputedStyle(root), v = (k) => cs.getPropertyValue(k).trim();
    const off = document.hidden || typeof root.animate !== "function";
    const d = (k) => (off ? 0 : msOf(v(k)));
    return {
      in: d("--m-in"), big: d("--m-in-big"), out: d("--m-out"), outBig: d("--m-out-big"), quick: d("--m-quick"),
      move: v("--m-move") !== "0", ease: v("--m-ease") || "cubic-bezier(.2,.8,.2,1)", easeIn: v("--m-ease-in") || "cubic-bezier(.4,0,1,1)",
    };
  }

  // --- where things open from: the last click (or long press, right click), else the focused button
  let trig = null; // {x, y, el, t}
  const setTrig = (x, y, el) => { trig = { x, y, el, t: now() }; };
  addEventListener("pointerdown", (e) => setTrig(e.clientX, e.clientY, e.target), true);
  addEventListener("contextmenu", (e) => { if (e.clientX || e.clientY) setTrig(e.clientX, e.clientY, e.target); }, true);
  addEventListener("keydown", (e) => {
    const a = document.activeElement;
    const act = e.key === "Enter" || e.key === " " || e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
    if (act && a && a !== document.body && a.matches && !a.matches("textarea, input, select, [contenteditable]")) {
      const r = a.getBoundingClientRect();
      setTrig(r.left + r.width / 2, r.top + r.height / 2, a);
    } else if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) trig = null; // a shortcut: no origin
  }, true);
  const recent = () => (trig && now() - trig.t < 2000 ? trig : null);
  // the point inside box r to grow from (px from its top left): the trigger, else fb (fractions of the box)
  function originOf(r, fb = [0.5, 0.5]) {
    const p = recent();
    if (p) return [clamp(p.x, r.left, r.right) - r.left, clamp(p.y, r.top, r.bottom) - r.top];
    return [r.width * fb[0], r.height * fb[1]];
  }

  // --- keyframes: kind "pop" (scale from a point), "reveal" (a circle growing from a point into the box),
  // "slide" (a few px from an edge), "sheet" (all of it, from the bottom edge), "fade". Reduced motion: opacity only.
  function frames(kind, el, t, o) {
    if (!t.move || kind === "fade") return [{ opacity: 0 }, { opacity: 1 }];
    const x = o.ox || 0, y = o.oy || 0, at = `${x}px ${y}px`;
    if (kind === "pop") return [{ opacity: 0, scale: String(o.s || 0.94), transformOrigin: at }, { opacity: 1, scale: "1", transformOrigin: at }];
    if (kind === "sheet") return [{ translate: `0px ${o.dy}px` }, { translate: "0px 0px" }];
    if (kind === "slide") return [{ opacity: 0, translate: `${o.dx || 0}px ${o.dy || 0}px` }, { opacity: 1, translate: "0px 0px" }];
    if (kind === "reveal") {
      const w = el.offsetWidth, h = el.offsetHeight;
      const R = Math.ceil(Math.max(Math.hypot(x, y), Math.hypot(w - x, y), Math.hypot(x, h - y), Math.hypot(w - x, h - y))) + 2;
      return [{ opacity: 0, clipPath: `circle(0px at ${at})` }, { opacity: 1, offset: 0.3 }, { opacity: 1, clipPath: `circle(${R}px at ${at})` }];
    }
    return [{ opacity: 0 }, { opacity: 1 }];
  }
  const backwards = (kf) => kf.slice().reverse().map((k) => (k.offset == null ? k : { ...k, offset: 1 - k.offset }));
  // the image viewer: from the thumbnail's box (cropped like the thumbnail) to the full picture
  function flipFrames(F, R, radius) {
    const k = Math.max(R.width / F.width, R.height / F.height);
    const dx = R.left + R.width / 2 - (F.left + F.width / 2), dy = R.top + R.height / 2 - (F.top + F.height / 2);
    const ix = Math.max(0, (F.width - R.width / k) / 2), iy = Math.max(0, (F.height - R.height / k) / 2);
    return [
      { transformOrigin: "50% 50%", transform: `translate(${dx}px, ${dy}px) scale(${k})`, clipPath: `inset(${iy}px ${ix}px round ${radius / k}px)` },
      { transformOrigin: "50% 50%", transform: "translate(0px, 0px) scale(1)", clipPath: "inset(0px 0px round 6px)" },
    ];
  }

  const live = new WeakMap(); // el -> its running Animation
  const how = new WeakMap(); // el -> {kind, o}: how it came in (out plays it backwards)
  const leaving = new WeakSet();
  const seen = new WeakSet(); // already animated in
  // fn once: when the animation ends, is cancelled, or ms + 50 later (hidden tabs run no animation frames)
  function whenDone(a, ms, fn) {
    let done = false;
    const go = () => { if (done) return; done = true; clearTimeout(timer); safe(fn); };
    const timer = setTimeout(go, ms + 50);
    a.addEventListener("finish", go);
    a.addEventListener("cancel", go);
  }
  function play(el, kf, dur, easing, fill = "none") {
    const prev = live.get(el);
    if (prev) prev.cancel();
    const a = el.animate(kf, { duration: dur, easing, fill });
    live.set(el, a);
    return a;
  }
  const progress = (a) => (a && a.playState === "running" ? clamp((a.currentTime || 0) / (a.effect.getTiming().duration || 1), 0, 1) : 1);
  function animIn(el, kind, o = {}, dur) {
    const t = timing();
    dur = dur || t.in;
    how.set(el, { kind, o });
    if (!dur) return null;
    const a = play(el, frames(kind, el, t, o), dur, t.ease);
    whenDone(a, dur, () => { if (a.playState === "running") a.finish(); }); // never left half-way in
    return a;
  }

  // --- out: play it backwards, then remove it. For the app it is gone at once.
  function leave(el) {
    if (!el || leaving.has(el)) return;
    const t = timing(), rec = how.get(el), prev = live.get(el), p = progress(prev);
    if (prev) prev.cancel();
    if (!el.isConnected || !t.out) { el.remove(); return; }
    leaving.add(el);
    if (el.id) el.removeAttribute("id"); // $(id) now finds the next one, or nothing
    if (el.contains(document.activeElement)) document.activeElement.blur();
    el.inert = true;
    el.setAttribute("aria-hidden", "true");
    el.style.pointerEvents = "none";
    if (rec && rec.kind === "viewer") return viewerOut(el, t);
    const a = play(el, backwards(frames(rec ? rec.kind : "fade", el, t, rec ? rec.o : {})), t.out, t.easeIn, "forwards");
    if (p < 1) a.currentTime = t.out * (1 - p); // closed while still coming in: go back from where it is
    whenDone(a, t.out, () => el.remove());
  }

  // --- popups added to the page
  const AUTO = [[".ctx.pk-sheet", "sheet", [0, 1]], [".ctx.picker", "reveal", [0, 1]], [".ctx", "pop", [0, 0]], [".gif-panel", "reveal", [1, 1]], [".mf-panel", "reveal", [1, 0]]];
  const EDGE = { "from-bottom": [0, 12], "from-top": [0, -12], "from-left": [-12, 0], "from-right": [12, 0] };
  const POPUPS = ".ctx, .gif-panel, .mf-panel, .viewer, [data-motion]";
  function enter(el, force) {
    if ((seen.has(el) && !force) || leaving.has(el) || !el.isConnected) return;
    seen.add(el);
    if (el.matches(".viewer")) return viewerIn(el);
    let kind = null, fb = [0.5, 0.5];
    const o = {};
    const dm = el.getAttribute("data-motion");
    if (dm != null) {
      if (dm === "none") return;
      kind = EDGE[dm] ? "slide" : ["reveal", "fade"].includes(dm) ? dm : "pop";
      if (EDGE[dm]) [o.dx, o.dy] = EDGE[dm];
      const f = (el.getAttribute("data-motion-origin") || "").trim().split(/[\s,]+/).map(Number);
      if (f.length === 2 && f.every((n) => isFinite(n))) fb = f;
    } else {
      const hit = AUTO.find(([sel]) => el.matches(sel));
      if (!hit) return;
      [, kind, fb] = hit;
    }
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return; // not displayed
    [o.ox, o.oy] = originOf(r, fb);
    if (kind === "sheet") o.dy = r.height;
    animIn(el, kind, o, kind === "reveal" || kind === "sheet" ? timing().big : 0);
  }

  // --- the image viewer: zooms from the clicked thumbnail and back into it
  const viewerFrom = new WeakMap(), viewerBg = new WeakMap();
  function thumbOf() {
    const p = recent(), el = p && p.el;
    if (!el || !el.isConnected || !el.closest) return null;
    const img = el.tagName === "IMG" ? el : el.querySelector ? el.querySelector("img") : null;
    return img && img.isConnected && img.getBoundingClientRect().width ? img : null;
  }
  const radiusOf = (el) => Math.max(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, el.parentElement ? parseFloat(getComputedStyle(el.parentElement).borderTopLeftRadius) || 0 : 0);
  function viewerIn(v) {
    const t = timing(), img = v.querySelector("img"), bar = v.querySelector(".viewer-bar"), from = thumbOf();
    how.set(v, { kind: "viewer" });
    viewerFrom.set(v, from);
    if (!t.in) return;
    const bg = v.animate([{ opacity: 0 }, { opacity: 1 }], { duration: t.big, easing: t.ease, pseudoElement: "::before" });
    viewerBg.set(v, bg);
    whenDone(bg, t.big, () => { if (bg.playState === "running") bg.finish(); });
    if (bar) animIn(bar, "slide", { dx: 0, dy: 8 });
    if (!img) return;
    // the picture loads after the viewer opens: keep it invisible until it has a size, then zoom it in
    const t0 = now(), WAIT = 800;
    const hold = play(img, [{ opacity: 0 }, { opacity: 0 }], WAIT, "linear");
    const stop = setTimeout(() => hold.cancel(), WAIT + 50);
    const go = () => {
      clearTimeout(stop);
      if (live.get(img) !== hold) return;
      hold.cancel();
      if (!v.isConnected || leaving.has(v) || now() - t0 > WAIT) return;
      const F = img.getBoundingClientRect();
      if (!F.width || !F.height) return;
      const R = from && from.isConnected ? from.getBoundingClientRect() : null;
      if (t.move && R && R.width && R.height) {
        const a = play(img, flipFrames(F, R, radiusOf(from)), t.big, t.ease);
        whenDone(a, t.big, () => { if (a.playState === "running") a.finish(); });
      } else animIn(img, t.move ? "pop" : "fade", { ox: F.width / 2, oy: F.height / 2, s: 0.96 });
    };
    if (img.complete && img.naturalWidth) go();
    else {
      img.addEventListener("load", go, { once: true });
      img.addEventListener("error", () => { clearTimeout(stop); hold.cancel(); }, { once: true });
    }
  }
  function viewerOut(v, t) {
    const img = v.querySelector("img"), bar = v.querySelector(".viewer-bar"), from = viewerFrom.get(v), dur = t.outBig;
    const bg0 = viewerBg.get(v);
    const p = progress(bg0);
    if (bg0) bg0.cancel();
    const bg = v.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, easing: t.easeIn, fill: "forwards", pseudoElement: "::before" });
    if (p < 1) bg.currentTime = dur * (1 - p);
    if (bar) { const b = live.get(bar); if (b) b.cancel(); play(bar, backwards(frames("slide", bar, t, { dx: 0, dy: 8 })), dur, t.easeIn, "forwards"); }
    if (img) {
      const i = live.get(img);
      if (i) i.cancel();
      const F = img.getBoundingClientRect();
      const R = from && from.isConnected ? from.getBoundingClientRect() : null;
      const onScreen = R && R.width && R.height && R.bottom > 0 && R.top < innerHeight && R.right > 0 && R.left < innerWidth;
      if (F.width && F.height) {
        const kf = t.move && onScreen ? flipFrames(F, R, radiusOf(from)) : frames(t.move ? "pop" : "fade", img, t, { ox: F.width / 2, oy: F.height / 2, s: 0.96 });
        play(img, backwards(kf), dur, t.easeIn, "forwards");
      }
    }
    whenDone(bg, dur, () => v.remove());
  }

  // --- dialogs
  const DP = window.HTMLDialogElement && HTMLDialogElement.prototype;
  const realRemove = Element.prototype.remove;
  const ghosts = new Map(); // closed dialog -> its fading ghost
  const opened = new WeakMap(); // dialog -> {kind, o} of its last opening
  const tabState = new WeakMap(); // dialog -> settings section state (see sections())
  const GHOST_VARS = ["--mg-l", "--mg-t", "--mg-w", "--mg-h", "--mg-d", "--mg-ox", "--mg-oy"];
  function dialogIn(dlg, modal) {
    const t = timing();
    if (!t.in) return;
    if (modal) dlg.setAttribute("data-m-in", ""); // fades the ::backdrop (CSS)
    // after the caller's own code: it may still move the dialog (the profile card sits next to the click)
    queueMicrotask(() => safe(() => {
      if (!dlg.open) { dlg.removeAttribute("data-m-in"); return; }
      const r = dlg.getBoundingClientRect(), W = innerWidth, H = innerHeight;
      const full = r.width >= W - 2 && r.height >= H - 2;
      let kind = "pop";
      const o = {};
      if (!full && r.width >= W - 2 && r.bottom >= H - 2) { kind = "sheet"; o.dy = r.height; } // a bottom sheet
      else {
        [o.ox, o.oy] = originOf(r);
        const cs = getComputedStyle(dlg);
        // placed by the code next to something (a popover, like the profile card): a bit more scale
        o.s = !full && parseFloat(cs.marginTop) === 0 && parseFloat(cs.marginLeft) === 0 ? 0.92 : 0.96;
      }
      opened.set(dlg, { kind, o });
      sections(dlg, t); // a settings page: remember its section, so the next switch can animate
      const dur = full || kind === "sheet" ? t.big : t.in;
      const a = play(dlg, frames(kind, dlg, t, o), dur, t.ease);
      whenDone(a, dur, () => { dlg.removeAttribute("data-m-in"); if (a.playState === "running") a.finish(); });
    }));
  }
  function ghostOut(dlg, look, t, p) {
    const r = look.r;
    if (!r.width || !r.height) return;
    const g = { at: now(), anims: [], timer: 0, bd: null, id: null, removeLater: false, inert: dlg.inert };
    ghosts.set(dlg, g);
    const vals = [r.left + "px", r.top + "px", r.width + "px", r.height + "px", look.display === "none" ? "block" : look.display, look.ovx, look.ovy];
    GHOST_VARS.forEach((k, i) => dlg.style.setProperty(k, vals[i]));
    dlg.setAttribute("data-m-ghost", "");
    dlg.inert = true;
    const full = r.width >= innerWidth - 2 && r.height >= innerHeight - 2, dur = full ? t.outBig : t.out;
    if (look.bd && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(look.bd)) {
      const b = document.createElement("div");
      b.className = "m-bd-ghost";
      b.style.background = look.bd;
      document.body.append(b);
      g.bd = b;
      const ba = b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, easing: "linear", fill: "forwards" });
      if (p < 1) ba.currentTime = dur * (1 - p);
      g.anims.push(ba);
    }
    const w = opened.get(dlg) || { kind: "pop", o: { ox: r.width / 2, oy: r.height / 2, s: 0.96 } };
    const a = dlg.animate(backwards(frames(w.kind, dlg, t, w.o)), { duration: dur, easing: t.easeIn, fill: "forwards" });
    if (p < 1) a.currentTime = dur * (1 - p);
    g.anims.push(a);
    a.addEventListener("finish", () => endGhost(dlg));
    g.timer = setTimeout(() => endGhost(dlg), dur + 50);
  }
  // keep: it is being shown again (do not remove it, even if remove() was called meanwhile)
  function endGhost(dlg, keep) {
    const g = ghosts.get(dlg);
    if (!g) return;
    ghosts.delete(dlg);
    clearTimeout(g.timer);
    for (const a of g.anims) safe(() => a.cancel());
    if (g.bd) g.bd.remove();
    dlg.removeAttribute("data-m-ghost");
    for (const k of GHOST_VARS) dlg.style.removeProperty(k);
    if (dlg.getAttribute("style") === "") dlg.removeAttribute("style");
    dlg.inert = g.inert;
    if (g.id && !dlg.id) dlg.id = g.id;
    if (g.removeLater && !keep) realRemove.call(dlg);
  }
  if (DP && DP.showModal && DP.close && !DP.close.motion) {
    const realShowModal = DP.showModal, realShow = DP.show, realClose = DP.close;
    const wrapOpen = (real, modal) => function (...args) {
      const was = this.open, g = ghosts.get(this), again = g && now() - g.at < 32; // closed and reopened in one go
      if (g) safe(() => endGhost(this, true));
      const res = real.apply(this, args);
      if (!was && this.open && !again) safe(() => dialogIn(this, modal));
      return res;
    };
    DP.showModal = wrapOpen(realShowModal, true);
    if (realShow) DP.show = wrapOpen(realShow, false);
    DP.close = function (...args) {
      if (!this.open || !this.isConnected) return realClose.apply(this, args);
      const t = timing();
      let look = null, p = 1;
      if (t.out) safe(() => {
        handle(mo.takeRecords()); // changes made before closing are not "the content changed while fading"
        const cs = getComputedStyle(this);
        let modal = true;
        try { modal = this.matches(":modal"); } catch {}
        let bd = null;
        if (modal) { try { bd = getComputedStyle(this, "::backdrop").backgroundColor; } catch {} }
        look = { r: this.getBoundingClientRect(), display: cs.display, ovx: cs.overflowX, ovy: cs.overflowY, bd: modal ? bd || "rgba(0, 0, 0, 0.5)" : null };
        const a = live.get(this);
        p = progress(a);
        if (a) a.cancel();
      });
      this.removeAttribute("data-m-in");
      tabState.delete(this);
      const res = realClose.apply(this, args);
      if (look && !this.open) safe(() => ghostOut(this, look, t, p));
      return res;
    };
    DP.close.motion = true;
    // dialog.remove() right after close(): it goes once the ghost has faded (it loses its id at once)
    DP.remove = function (...args) {
      const g = ghosts.get(this);
      if (g && !this.open) {
        if (!g.removeLater) { g.removeLater = true; if (this.id) { g.id = this.id; this.removeAttribute("id"); } }
        return;
      }
      return realRemove.apply(this, args);
    };
    // Escape: when nothing stops it, close through close() above so it fades too
    document.addEventListener("cancel", (e) => {
      const d = e.target;
      if (!(d instanceof HTMLDialogElement)) return;
      d.addEventListener("cancel", (ev) => { if (ev === e && !ev.defaultPrevented && d.open) d.close(); }, { once: true });
    }, true);
  }

  // --- settings pages (server, channel, user settings): a section switch crossfades; on a phone, opening a
  // section from the list slides it in from the right and going back slides the list in from the left
  const shown = (el) => !!el && el.getClientRects().length > 0;
  function sections(d, t) {
    const nav = d.querySelector("nav"), pane = d.querySelector(".us-scroll, [role=tabpanel]");
    if (!nav || !pane) return;
    const on = nav.querySelector(".on, [aria-current=page], [role=tab][aria-selected=true]");
    const st = { label: on ? on.textContent : "", nav: shown(nav), pane: shown(pane) };
    const was = tabState.get(d);
    tabState.set(d, st);
    if (!was || !t.in) return;
    if (st.nav && st.pane) { // side by side: a quick crossfade of the section
      if (st.label !== was.label && t.quick) play(pane, [{ opacity: 0.35 }, { opacity: 1 }], t.quick, t.ease);
    } else if (st.pane && !was.pane) animIn(pane, "slide", { dx: 12, dy: 0 });
    else if (st.nav && !was.nav) animIn(nav, "slide", { dx: -12, dy: 0 });
  }

  // --- everything else that appears: one observer for the page
  const logCtx = new Map(); // log id -> what it shows (server:channel, or the thread)
  function ctxOf(id) {
    return safe(() => {
      if (id === "log") { const s = cur(); return s ? s.id + ":" + s.current : ""; }
      return T.id ? "t:" + T.id : "";
    }) || "";
  }
  const reactSeen = new Map(); // log|message id -> the reactions it had
  const chipKey = (c) => { const f = c.firstElementChild; return (f && (f.textContent || (f.querySelector("img") || {}).alt)) || c.textContent; };
  function reactions(log, rows, pop, t) {
    if (reactSeen.size > 4000) reactSeen.clear();
    for (const row of rows) {
      if (!row.dataset || !row.dataset.id) continue;
      const key = log.id + "|" + row.dataset.id, chips = [...row.querySelectorAll(".react")];
      const now_ = new Set(chips.map(chipKey)), before = reactSeen.get(key);
      reactSeen.set(key, now_);
      if (!pop || !before || !t.in) continue;
      for (const c of chips) {
        if (before.has(chipKey(c))) continue;
        if (t.move) play(c, [{ opacity: 0, scale: "0.6" }, { opacity: 1, scale: "1.08", offset: 0.6 }, { opacity: 1, scale: "1" }], t.big, t.ease);
        else play(c, [{ opacity: 0 }, { opacity: 1 }], t.in, t.ease);
      }
    }
  }
  // badges: pop when the number goes up (keyed by what they count, since lists are redrawn)
  const badgeSeen = new Map(); // scope id -> Map(key -> n)
  const HOLDERS = "[data-server], [data-channel], [data-thread], [data-folder]";
  function badges(scope, t) {
    const prev = badgeSeen.get(scope.id), next = new Map();
    const list = scope.matches(".badge, .mf-badge") ? [scope] : scope.querySelectorAll(HOLDERS);
    for (const h of list) {
      const b = h === scope ? h : h.querySelector(":scope > .badge, :scope > .mf-badge");
      const n = !b || b.hidden ? 0 : parseInt(b.textContent, 10) || 0;
      const a = h.dataset || {};
      const key = h.tagName + ":" + (a.server || "") + ":" + (a.channel || "") + ":" + (a.thread || "") + ":" + (a.folder || "");
      const before = prev ? prev.get(key) : undefined;
      next.set(key, n);
      if (b && before !== undefined && n > before && t.move && t.big && shown(b))
        play(b, [{ scale: "1" }, { scale: "1.25", offset: 0.35 }, { scale: "1" }], t.big, "ease-out");
    }
    badgeSeen.set(scope.id, next);
  }
  const BADGE_SCOPES = "#serverList, #channelList, #log, #threadLog, #inboxBadge";
  const badgeWait = new Set(); let badgeRaf = 0; // scopes whose badges are checked at the next frame (handle)
  const slideWait = new Map(); let slideRaf = 0; // log -> [rows] that slide in at the next frame if the bottom is in view
  function slideSoon(log, rows) {
    if (!rows.length) return;
    const l = slideWait.get(log) || []; l.push(rows); slideWait.set(log, l);
    if (slideRaf) return;
    slideRaf = requestAnimationFrame(() => {
      slideRaf = 0;
      const all = [...slideWait]; slideWait.clear();
      for (const [lg, batches] of all) {
        if (!lg.isConnected || !(lg._pinT || lg.scrollHeight - lg.scrollTop - lg.clientHeight < 150) || !shown(lg)) continue; // (_pinT: going to the bottom this frame, pinLog)
        for (const b of batches) for (const n of b) if (n.isConnected) animIn(n, "slide", { dx: 0, dy: 8 });
      }
    });
  }
  const isOurs = (n) => leaving.has(n) || (n.nodeType === 1 && (n.classList.contains("m-bd-ghost") || n.id === "toast"));
  let typingWas = "";
  function handle(recs) {
    if (!recs || !recs.length) return;
    const t = timing();
    const logs = new Map(), scopes = new Set(), dialogs = new Set(), added = [];
    let typing = false;
    for (const r of recs) {
      const tg = r.target;
      if (tg.nodeType !== 1) continue;
      // a dialog that is fading out but whose content changed: stop the ghost (it would show the change)
      if (ghosts.size) {
        const d = tg.closest("dialog");
        if (d && ghosts.has(d) && !d.open && (r.type === "attributes" || ![...r.addedNodes, ...r.removedNodes].every(isOurs))) endGhost(d);
      }
      const sc = tg.closest(BADGE_SCOPES);
      if (sc) scopes.add(sc);
      if (r.type === "attributes") { // hidden
        if (!tg.hidden && tg.hasAttribute("data-motion")) added.push([tg, true]);
        // hidden, but still fading out (CSS): it must not keep the focus, as it would not have before
        else if (tg.hidden && tg.contains(document.activeElement)) document.activeElement.blur();
        continue;
      }
      if (tg.id === "typing") typing = true;
      if (r.removedNodes.length) { const d = tg.closest("dialog[open]"); if (d) dialogs.add(d); }
      if (tg.id === "log" || tg.id === "threadLog") {
        let L = logs.get(tg);
        if (!L) logs.set(tg, (L = { full: false, rows: [], inner: new Set() }));
        if (r.removedNodes.length) L.full = true;
        for (const n of r.addedNodes) if (n.nodeType === 1) L.rows.push(n);
      } else {
        const lg = tg.closest("#log, #threadLog");
        if (lg) {
          let L = logs.get(lg);
          if (!L) logs.set(lg, (L = { full: false, rows: [], inner: new Set() }));
          const row = tg.closest(".msg[data-id]");
          if (row) L.inner.add(row);
        }
      }
      for (const n of r.addedNodes) if (n.nodeType === 1) added.push([n, false]);
    }
    for (const [n, force] of added) {
      if (!n.isConnected) continue;
      if (n.matches(POPUPS)) enter(n, force);
      else if (n.firstElementChild && !n.closest("#log, #threadLog")) for (const m of n.querySelectorAll("[data-motion]")) enter(m);
    }
    for (const [log, L] of logs) {
      const ctx = ctxOf(log.id), was = logCtx.get(log.id);
      const full = L.full || L.rows.includes(log.firstElementChild);
      if (full) {
        logCtx.set(log.id, ctx);
        const switched = ctx !== was;
        // another channel or thread: a quick fade of the log
        if (switched && was && ctx && t.quick && t.move) play(log, [{ opacity: 0.4 }, { opacity: 1 }], t.quick, t.ease);
        reactions(log, log.querySelectorAll(".msg[data-id]"), !switched, t);
        continue;
      }
      // a few new messages at the bottom, while the bottom is in view: slide up into place
      const rows = L.rows.filter((n) => n.isConnected && n.parentNode === log);
      const atEnd = rows.length && rows.length <= 4 && rows.every((n) => !n.nextElementSibling || rows.includes(n.nextElementSibling));
      // "is the bottom in view" needs a layout: asked once at the frame for every batch of new rows until then (a
      // stream of messages, a catch-up), not once per row; the rows still start sliding in the frame they first show
      if (atEnd && t.in) slideSoon(log, rows.filter((n) => n.matches(".msg, .day")));
      reactions(log, [...rows.filter((n) => n.matches(".msg[data-id]")), ...L.inner], true, t);
    }
    // badges: when one may pop, its check (is it shown?) needs a layout, so it waits for the frame and runs once for
    // all the changes until then (a catch-up bumps the unread badges once per row); else (no motion, hidden tab) now
    if (!(t.move && t.big)) { for (const sc of scopes) if (sc.isConnected) badges(sc, t); }
    else if (scopes.size) {
      for (const sc of scopes) badgeWait.add(sc);
      if (!badgeRaf) badgeRaf = requestAnimationFrame(() => { badgeRaf = 0; const tt = timing(), l = [...badgeWait]; badgeWait.clear(); for (const sc of l) if (sc.isConnected) badges(sc, tt); });
    }
    for (const d of dialogs) if (d.open) sections(d, t);
    if (typing) {
      const el = $("typing"), txt = el ? el.textContent : "";
      if (txt && !typingWas && t.in) animIn(el, "slide", { dx: 0, dy: 4 });
      typingWas = txt;
    }
  }
  const mo = new MutationObserver((recs) => safe(() => handle(recs)));
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });

  // --- the toast: a circle growing from the bottom middle (it is always in the page; .show toggles it)
  const toastEl = $("toast");
  if (toastEl) {
    let on = toastEl.classList.contains("show");
    new MutationObserver(() => safe(() => {
      const now_ = toastEl.classList.contains("show");
      if (now_ === on) return;
      on = now_;
      const t = timing(), dur = on ? t.in : t.out, prev = live.get(toastEl), p = progress(prev);
      if (prev) prev.cancel();
      if (!dur) return;
      const w = toastEl.offsetWidth, h = toastEl.offsetHeight;
      const kf = t.move
        ? [{ opacity: 0, translate: "0px 6px", clipPath: `circle(0px at ${w / 2}px ${h}px)` }, { opacity: 1, offset: 0.3 },
          { opacity: 1, translate: "0px 0px", clipPath: `circle(${Math.ceil(Math.hypot(w / 2, h)) + 2}px at ${w / 2}px ${h}px)` }]
        : [{ opacity: 0 }, { opacity: 1 }];
      const a = play(toastEl, on ? kf : backwards(kf), dur, on ? t.ease : t.easeIn);
      if (p < 1) a.currentTime = dur * (1 - p);
      whenDone(a, dur, () => { if (a.playState === "running") a.finish(); });
    })).observe(toastEl, { attributes: true, attributeFilter: ["class"] });
  }

  // CSS enter animations (@starting-style) only after the first screen is up, not on page load, and not in
  // a hidden tab (no frames run there to finish a transition)
  const ready = () => root.classList.toggle("m-ready", !document.hidden);
  setTimeout(() => { ready(); document.addEventListener("visibilitychange", ready); }, 600);

  // in: animate el in now (kind: pop | reveal | fade | from-bottom... as data-motion), out: animate out + remove,
  // nudge: a short shake ("not yet": something typed would be lost)
  return {
    nudge(el) { const t = timing(); if (el && t.in && t.move) safe(() => el.animate([{ translate: "0px" }, { translate: "-7px" }, { translate: "6px" }, { translate: "-4px" }, { translate: "0px" }], { duration: 260, easing: "ease-out" })); },
    in(el, kind = "pop") { if (el && kind) { el.setAttribute("data-motion", kind); seen.delete(el); safe(() => enter(el)); } },
    out(el) { safe(() => leave(el)); },
  };
})();
