import { copy, store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { account } from "../account/accounts.js";
import { mkEl } from "../server/settings-dialog.js";
import { applyTheme, themeName } from "./sound-theme.js";
import { confirmBox } from "../ui/dialogs.js";
import { prefs, PREFS_KEY, savePrefs } from "./prefs.js";
import { usBtn, usId, usP, usPill, usRange, usRenderSection, usRow, usSelect, usSwitch } from "./page.js";
import { deleteCustomTheme, saveCustomTheme, usMini } from "./tab-appearance.js";
import { tedLay, tedLaySave, tedSums, usFxBlock, usFxSec, usGradEd, usTedHead, usTedOff } from "./effects-editor.js";

// --- message style, for me: bubbles whatever the theme says (or never), mine on the right or not, and the theme's
// message font, size and colours used or not (prefs.chat.bub / bubR / msTxt, synced). Self-contained builders (they
// return their nodes), used by usMessages (Layout) and usAccessibility (Text size); the quick Appearance dialog has the
// bubbles select too. redraw: the preview at the top of the page. Search: US_FIND "Message bubbles", "My messages on
// the right", "The theme's message font and colours", "Message cards" (prefs.chat.mcard, msgcards).
export function setMsPref(key, v) {
  prefs.chat[key] = v;
  savePrefs();
  applyTheme(); // CSS only: no redraw of the chat needed
}
// Settings → Messages → Layout, next to Compact mode: bubbles and mine on the right
export function usMsBubbleRows(redraw) {
  const bid = usId(), rid = usId(), cid = usId();
  const ms = HiveTheme.resolve(S.theme, prefs.themes).ms;
  const has = ms && ms.bub.on ? "on in this theme" : "off in this theme";
  const hasCard = ms && ms.card && ms.card.on ? "on in this theme" : "off in this theme"; // (message cards)
  const pick = (key) => (v) => { setMsPref(key, v); if (redraw) redraw(); };
  return [
    usRow({ title: "Message bubbles", id: bid, desc: `Messages in chat-app bubbles, in channels, threads and DMs. "Theme default" follows the theme (${has}); Always gives a theme without bubbles bubbles in its own colours. With Compact mode the bubbles get small.`,
      ctl: usSelect(bid, [["theme", "Theme default"], ["on", "Always"], ["off", "Never"]], prefs.chat.bub, pick("bub")) }),
    usRow({ title: "My messages on the right", id: rid, desc: "While messages are in bubbles. \"Theme default\" follows the theme (on unless the theme says otherwise).",
      ctl: usSelect(rid, [["theme", "Theme default"], ["on", "Always"], ["off", "Never"]], prefs.chat.bubR, pick("bubR")) }),
    usRow({ title: "Message cards", id: cid, desc: `Each group of messages from one person on its own rounded card, with the picture and name inside; frosted in themes with a pattern or your own background behind the chat. "Theme default" follows the theme (${hasCard}); Always gives every theme cards in its own colours. Cards replace bubbles, unless Message bubbles is Always and this is Theme default. Lighter effects keeps the cards without the blur.`,
      ctl: usSelect(cid, [["theme", "Theme default"], ["on", "Always"], ["off", "Never"]], prefs.chat.mcard, pick("mcard")) }),
  ];
}
// Settings → Accessibility → Text size, under Message text size: the theme's own message font, size, weight, line
// height, shadow and colours, or Hive's usual text
export function usMsTextRow(redraw) {
  const tid = usId();
  return usRow({ title: "The theme's message font and colours", id: tid,
    desc: "Some themes give message text their own font, size, weight, line height, shadow or colours (always kept readable, 4.5:1). Ignore them to keep Hive's usual text at Message text size.",
    ctl: usSelect(tid, [["theme", "Use them"], ["off", "Ignore them"]], prefs.chat.msTxt, (v) => { setMsPref("msTxt", v); if (redraw) redraw(); }) });
}

// --- message style: the theme editor's "Messages" block (bubbles, message text; theme.js "message style" for the
// format). st.ms is edited in place and is always whole here (normMs makes it null again when nothing differs
// from Hive's usual look). Switches keep their values while off: turning bubbles off keeps every bubble option,
// a fill keeps its colour and its gradient while another kind is picked, and a colour set back to "from the
// theme" is kept in ms.keep. draw() redraws the preview. Self-contained, so it can move with the editor.
function usMsBlock(st, draw) {
  const wrap = mkEl("div", { class: "us-fx us-ms us-ted-part" });
  const ms = st.ms, b = ms.bub, x = ms.txt, cd = ms.card;
  const keep = () => ms.keep || (ms.keep = {});
  const render = () => {
    const keepK = document.activeElement && wrap.contains(document.activeElement) ? document.activeElement.dataset.k || "" : "";
    wrap.textContent = "";
    const k = (el, key) => { el.dataset.k = key; return el; };
    const row = (title, ctl, id) => mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: title }), ctl);
    const range = (title, key, obj, prop, min, max, unit, redraw = false) => {
      const id = usId();
      return row(title, k(usRange(id, min, max, obj[prop], unit, (v) => { obj[prop] = v; draw(); }, redraw ? () => render() : null), key), id);
    };
    const select = (title, key, opts, value, set) => { const id = usId(); return row(title, k(usSelect(id, opts, value, (v) => { set(v); render(); draw(); }), key), id); };
    // off: why this one can't be used now (redesign: dimmed with the reason instead of left out)
    const check = (label, on, set, key, off = "") => {
      const id = usId(), c = mkEl("input", { type: "checkbox", id, disabled: !!off });
      c.checked = !!on; c.dataset.k = key;
      c.onchange = () => { set(c.checked); render(); draw(); };
      return mkEl("label", { class: "check us-fx-check", for: id, title: off || null }, c, mkEl("span", { text: label }, off && mkEl("small", { class: "us-ted-why", text: off })));
    };
    const checks = (...kids) => mkEl("div", { class: "us-fx-checks" }, ...kids);
    const checksL = (label, ...kids) => { const c = checks(...kids); c.setAttribute("role", "group"); c.setAttribute("aria-label", label); c.prepend(mkEl("span", { class: "us-fx-checks-l", "aria-hidden": "true", text: label })); return c; };
    // a colour that can follow the theme ("" in obj[prop]); the picker keeps its own colour meanwhile (ms.keep)
    const autoColor = (label, autoLabel, obj, prop, fallback, key, kk = prop) => { // kk: its name in ms.keep
      const id = usId(), aid = usId();
      const pick = mkEl("input", { type: "color", id, class: "us-color", value: obj[prop] || keep()[kk] || fallback });
      pick.disabled = !obj[prop]; pick.dataset.k = key;
      pick.oninput = () => { obj[prop] = pick.value; draw(); };
      const auto = mkEl("input", { type: "checkbox", id: aid }); auto.checked = !obj[prop]; auto.dataset.k = key + "-a";
      auto.onchange = () => {
        if (auto.checked) { keep()[kk] = pick.value; obj[prop] = ""; } else { obj[prop] = keep()[kk] || pick.value; delete keep()[kk]; }
        pick.disabled = auto.checked; draw();
      };
      return mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: label }), pick,
        mkEl("label", { class: "check us-ted-auto", for: aid }, auto, mkEl("span", { text: autoLabel })));
    };
    // a bubble's fill: from the theme, a colour or a gradient (both kept while the other kind is picked)
    const t = HiveTheme.derive(st.c, null, st.scroll);
    const fillEd = (f, title, key, start) => {
      const kids = [select(title, key, [["theme", "From the theme"], ["solid", "A colour"], ["grad", "A gradient"]], f.k, (v) => {
        f.k = v;
        if (v === "solid" && !f.c) f.c = start;
        if (v === "grad" && !f.g) f.g = { stops: [start, HiveTheme.mix(start, st.c.accent, 0.45)], deg: 136, type: "linear", anim: "none", speed: 4, vis: 40, pos: null };
      })];
      if (f.k === "solid") {
        const id = usId(), pick = mkEl("input", { type: "color", id, class: "us-color", value: f.c });
        pick.dataset.k = key + "-c";
        pick.oninput = () => { f.c = pick.value; draw(); };
        kids.push(row("Colour", pick, id));
      }
      if (f.k === "grad") kids.push(usGradEd(f.g, title, draw, false, true));
      return mkEl("div", { class: "us-ms-fill" }, ...kids);
    };
    const sid = usId();
    wrap.append(usTedHead("Messages", "Bubbles, message cards and the look of message text in this theme. People can still choose their own in Settings → Messages."));
    // bubbles
    const bubKids = [mkEl("div", { class: "us-ted-row us-ted-master" }, mkEl("label", { class: "us-row-title", for: sid, text: "Show messages in bubbles" }),
      k(usSwitch(sid, b.on, (on) => { b.on = on; render(); draw(); }), "bub-on"))];
    if (b.on && cd.on) bubKids.push(usP("Message cards are on (below): they replace the bubbles. People who pick bubbles \"Always\" for themselves get these bubbles instead.", "us-desc us-fx-note"));
    if (!b.on) {
      if (JSON.stringify({ ...b, on: false }) !== JSON.stringify({ ...HiveTheme.MS_BUB, on: false })) bubKids.push(usP("Your bubble settings are kept: turn this on again to get them back.", "us-desc us-fx-note"));
    } else {
      const panelish = HiveTheme.contrast(t.panel, t.bg) >= 1.08 ? t.panel : HiveTheme.mix(t.bg, t.text, 0.08);
      bubKids.push(
        checksL("Layout", check("My messages on the right", b.mineR, (on) => { b.mineR = on; }, "bub-r"),
          check("My name on my bubbles", b.myName, (on) => { b.myName = on; }, "bub-name", !b.mineR && "Only with my messages on the right"),
          check("Stack a run of messages (tighter corners)", b.group, (on) => { b.group = on; }, "bub-grp"),
          check("A small tail on the first bubble", b.tail, (on) => { b.tail = on; }, "bub-tail")),
        fillEd(b.mine, "My bubbles", "bub-m", HiveTheme.mix(panelish, st.c.accent, 0.3)),
        fillEd(b.other, "Others' bubbles", "bub-o", panelish),
        range("Opacity", "bub-op", b, "op", 20, 100, "%"),
        range("Glass blur", "bub-blur", b, "blur", 0, 20, "px"),
        range("Corners", "bub-rad", b, "rad", 0, 24, "px"),
        range("Padding", "bub-pad", b, "pad", 4, 16, "px"),
        range("Widest bubble", "bub-w", b, "maxW", 40, 100, "%"),
        checks(check("Thin border", b.line, (on) => { b.line = on; }, "bub-line")));
      bubKids.push(b.line ? autoColor("Border colour", "The theme's line colour", b, "lineC", t.line, "bub-lc") : usTedOff(autoColor("Border colour", "The theme's line colour", b, "lineC", t.line, "bub-lc"), "Turn on Thin border first."));
      bubKids.push(
        select("Name", "bub-meta", [["in", "Inside the bubble, at the top"], ["out", "Above the bubble"]], b.meta, (v) => { b.meta = v; }),
        select("Time", "bub-time", [["top", "Next to the name"], ["end", "Small, at the end of every bubble"]], b.time, (v) => { b.time = v; }),
        usP("Replies, reactions, attachments, polls, threads and the rest sit inside the bubble. Text, links, times and gradient text in a bubble are moved until they are 4.5:1 on it. Gradients in bubbles stand still. With compact mode (Appearance) bubbles get small and keep the name on the text's line; glass blur costs more on slow devices.", "us-desc us-fx-note"));
    }
    wrap.append(usFxSec("bub", "Bubbles", ...bubKids));
    // message cards (msgcards): each group of messages (or each message) on a rounded card, frosted where it shows
    const cid = usId();
    const cardKids = [mkEl("div", { class: "us-ted-row us-ted-master" }, mkEl("label", { class: "us-row-title", for: cid, text: "Show messages as cards" }),
      k(usSwitch(cid, cd.on, (on) => { cd.on = on; render(); draw(); }), "mc-on"))];
    if (!cd.on) {
      if (JSON.stringify({ ...cd, on: false }) !== JSON.stringify(HiveTheme.MS_CARD)) cardKids.push(usP("Your card settings are kept: turn this on again to get them back.", "us-desc us-fx-note"));
    } else {
      const panelish = HiveTheme.contrast(t.panel, t.bg) >= 1.08 ? t.panel : HiveTheme.mix(t.bg, t.text, t.dark ? 0.1 : 0.07);
      cardKids.push(
        select("Cards", "mc-run", [["run", "One per group of messages (picture and name inside)"], ["one", "One per message"]], cd.run ? "run" : "one", (v) => { cd.run = v === "run"; }),
        autoColor("Card colour", "The theme's panels", cd, "c", panelish, "mc-c", "cardC"),
        range("Fill", "mc-op", cd, "op", 30, 100, "%"),
        range("Accent on my cards", "mc-mine", cd, "mineT", 0, 40, "%"),
        range("Frosted blur", "mc-blur", cd, "blur", 0, 24, "px"),
        range("Corners", "mc-rad", cd, "rad", 0, 24, "px"),
        range("Padding", "mc-pad", cd, "pad", 4, 20, "px"),
        range("Gap between cards", "mc-gap", cd, "gap", 0, 16, "px"),
        checks(check("Rim (a thin edge, lighter on top)", cd.rim, (on) => { cd.rim = on; }, "mc-rim"),
          check("Soft shadow under each card", cd.shade, (on) => { cd.shade = on; }, "mc-shade"),
          check("Lift a little on hover", cd.lift, (on) => { cd.lift = on; }, "mc-lift", cd.run && "Only with one card per message")),
        usP("Cards replace bubbles while they are on. The blur only shows where something sharp is behind the chat (a pattern in Effects, or someone's own background) and only on the newest messages; under 100 % fill. With Lighter effects, reduced transparency or more contrast the cards stay without blur. The fill gets thicker on its own where the text would be hard to read over the background, and text, times and links are kept at 4.5:1 on the cards.", "us-desc us-fx-note"));
    }
    wrap.append(usFxSec("mcard", "Message cards", ...cardKids));
    // the text
    const lhOpts = [["0", "Normal"], ["120", "1.2"], ["135", "1.35"], ["150", "1.5"], ["165", "1.65"], ["180", "1.8"], ["200", "2"]];
    if (x.lh && !lhOpts.some(([v]) => +v === x.lh)) lhOpts.push([String(x.lh), (x.lh / 100).toFixed(2)]);
    const wtOpts = [["0", "Normal"], ["300", "Light"], ["500", "Medium"], ["600", "Semi-bold"], ["700", "Bold"], ["800", "Extra bold"]];
    if (x.wt === 400) wtOpts.push(["400", "Regular (400)"]);
    wrap.append(usFxSec("mtx", "Message text style",
      select("Font", "mtx-font", HiveTheme.MS_FONT_KEYS.map((f) => [f, HiveTheme.MS_FONTS[f][0]]), x.font, (v) => { x.font = v; }),
      range("Size", "mtx-size", x, "size", 80, 140, "%"),
      select("Weight", "mtx-wt", wtOpts, String(x.wt), (v) => { x.wt = +v; }),
      select("Line height", "mtx-lh", lhOpts, String(x.lh), (v) => { x.lh = +v; }),
      range("Letter spacing (1/100 em)", "mtx-ls", x, "ls", -3, 12, ""),
      select("Shadow", "mtx-sh", [["none", "None"], ["soft", "Soft shadow"], ["outline", "Outline"]], x.shadow, (v) => { x.shadow = v; }),
      checksL("Style", check("Italic", x.it, (on) => { x.it = on; }, "mtx-it"), check("Uppercase", x.up, (on) => { x.up = on; }, "mtx-up")),
      autoColor("My message text", "The theme's text colour", x, "mineC", st.c.text, "mtx-mc"),
      autoColor("Others' message text", "The theme's text colour", x, "otherC", st.c.text, "mtx-oc"),
      autoColor("Links", "The theme's link colour", x, "link", t.link, "mtx-ln"),
      usP("Fonts are the ones already on the device (nothing is downloaded), so they can look a little different elsewhere. The size is a share of Appearance → Chat font size. Every colour is moved toward a readable one until it is 4.5:1 against what is behind it. Code blocks keep their own font. The message text gradient and its glow are under Effects → Message text.", "us-desc us-fx-note")));
    const f = keepK && wrap.querySelector(`[data-k="${keepK}"]`);
    if (f) (f.matches("input, select, button") ? f : f.querySelector("input, select") || f).focus();
  };
  render();
  return wrap;
}

// The live preview of the theme editor as a panel you can make bigger (drag the corner, double-click it
// for the usual size), and on wide screens float as a window over the editor (drag its title bar, or
// arrow keys on it) or dock again. Its size and place are this device's (tedLay).
function usTedPreview(pv, grid, checks) {
  const lay = tedLay();
  const wrap = mkEl("div", { class: "us-ted-pvw" });
  const wide = () => !matchMedia("(max-width: 860px)").matches;
  const setH = (h) => { lay.h = Math.round(Math.min(640, Math.max(160, h))); wrap.style.setProperty("--ted-pv-h", lay.h + "px"); };
  const place = () => {
    const on = lay.float && wide();
    wrap.classList.toggle("float", on);
    grid.classList.toggle("pv-float", on);
    floatBtn.textContent = on ? "Dock" : "Float";
    floatBtn.title = on ? "Put the preview back next to the settings" : "Float the preview as a window you can move over the editor";
    floatBtn.setAttribute("aria-pressed", String(on));
    if (!on) { wrap.style.left = wrap.style.top = wrap.style.width = ""; return; }
    const w = Math.min(lay.w, innerWidth - 16);
    if (lay.x < 0 || lay.y < 0) { lay.x = innerWidth - w - 24; lay.y = 72; }
    lay.x = Math.round(Math.min(Math.max(8, lay.x), innerWidth - w - 8)); lay.y = Math.round(Math.min(Math.max(8, lay.y), innerHeight - 80));
    wrap.style.left = lay.x + "px"; wrap.style.top = lay.y + "px"; wrap.style.width = w + "px";
  };
  const save = () => tedLaySave({ h: lay.h, float: lay.float, x: lay.x, y: lay.y, w: lay.w });
  const btn = (text, title, onclick) => mkEl("button", { type: "button", class: "us-ted-pvb", text, title, "aria-label": title, onclick });
  const floatBtn = btn("Float", "", () => { lay.float = !lay.float; place(); save(); });
  const head = mkEl("div", { class: "us-ted-pvh" },
    mkEl("span", { class: "us-ted-pvt", tabindex: "0", text: "Live preview", title: "While floating: drag here to move it (or arrow keys)" }),
    mkEl("span", { class: "us-ted-pvz", role: "group", "aria-label": "Preview size" }, // (redesign) − and + as one small segmented control
      btn("−", "Make the preview smaller", () => { setH(lay.h - 40); save(); }),
      btn("+", "Make the preview bigger", () => { setH(lay.h + 40); save(); })),
    floatBtn);
  const title = head.firstChild;
  // moving it while it floats
  title.onpointerdown = (e) => {
    if (e.button || !wrap.classList.contains("float")) return;
    e.preventDefault();
    try { title.setPointerCapture(e.pointerId); } catch {}
    const sx = e.clientX - lay.x, sy = e.clientY - lay.y;
    title.onpointermove = (ev) => { lay.x = ev.clientX - sx; lay.y = ev.clientY - sy; place(); };
    title.onpointerup = title.onpointercancel = () => { title.onpointermove = null; save(); };
  };
  title.onkeydown = (e) => {
    if (!wrap.classList.contains("float")) return;
    const d = e.shiftKey ? 40 : 10, mv = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
    if (!mv) return;
    e.preventDefault(); lay.x += mv[0]; lay.y += mv[1]; place(); save();
  };
  // the resize corner: height (and width while floating); arrow keys too; double-click: the usual size
  const grip = mkEl("button", { type: "button", class: "us-ted-pvr", title: "Drag to resize the preview (arrow keys too); double-click for the usual size", "aria-label": "Resize the preview (arrow keys)" });
  grip.onpointerdown = (e) => {
    if (e.button) return;
    e.preventDefault();
    try { grip.setPointerCapture(e.pointerId); } catch {}
    const sx = e.clientX, sy = e.clientY, h0 = lay.h, w0 = wrap.getBoundingClientRect().width;
    grip.onpointermove = (ev) => { setH(h0 + ev.clientY - sy); if (wrap.classList.contains("float")) { lay.w = Math.round(Math.min(1400, Math.max(280, w0 + ev.clientX - sx))); place(); } };
    grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null; save(); };
  };
  grip.onkeydown = (e) => {
    const d = e.shiftKey ? 60 : 20, mv = { ArrowUp: [0, -d], ArrowDown: [0, d], ArrowLeft: [-d, 0], ArrowRight: [d, 0] }[e.key];
    if (!mv) return;
    e.preventDefault(); setH(lay.h + mv[1]);
    if (mv[0] && wrap.classList.contains("float")) { lay.w = Math.min(1400, Math.max(280, lay.w + mv[0])); place(); }
    save();
  };
  grip.ondblclick = () => { setH(210); lay.w = 460; place(); save(); };
  // the readability list rides along under the preview (docked, sticky and floating); it can be folded away
  const rd = checks && mkEl("details", { class: "us-ted-rd" }, mkEl("summary", {}, mkEl("span", { class: "us-fx-t", text: "Readability" }), mkEl("span", { class: "us-fx-sum" })), checks);
  if (rd) {
    rd.open = lay.open.rd !== false;
    rd.ontoggle = () => tedLaySave({ open: { ...tedLay().open, rd: rd.open } });
  }
  wrap.append(head, pv, ...(rd ? [rd] : []), grip);
  setH(lay.h);
  queueMicrotask(place);
  tedPlace = { wrap, place }; // one window resize listener for every editor (below): only the open one is kept
  return wrap;
}
// the open theme editor's preview placing; the one listener lets go of a closed editor on the next resize
let tedPlace = null;
addEventListener("resize", () => {
  if (!tedPlace) return;
  if (!tedPlace.wrap.isConnected) { tedPlace = null; return; }
  tedPlace.place();
});
// the divider between the settings and the preview: drag it (or arrow keys) to give either more room
function usTedDivider(grid) {
  const d = mkEl("div", { class: "us-ted-div", role: "separator", tabindex: "0", "aria-orientation": "vertical", "aria-label": "Width of the settings column (arrow keys)", "aria-valuemin": "25", "aria-valuemax": "75", title: "Drag to make the settings or the preview wider; double-click to reset" });
  const set = (v, keepIt) => {
    v = Math.min(0.75, Math.max(0.25, v));
    grid.style.setProperty("--ted-l", v.toFixed(3) + "fr"); grid.style.setProperty("--ted-r", (1 - v).toFixed(3) + "fr");
    d.setAttribute("aria-valuenow", String(Math.round(v * 100)));
    d._v = v;
    if (keepIt) tedLaySave({ split: v });
  };
  set(tedLay().split);
  d.onpointerdown = (e) => {
    if (e.button) return;
    e.preventDefault();
    try { d.setPointerCapture(e.pointerId); } catch {}
    const r = grid.getBoundingClientRect();
    d.classList.add("on");
    d.onpointermove = (ev) => set((ev.clientX - r.left) / r.width);
    d.onpointerup = d.onpointercancel = () => { d.onpointermove = null; d.classList.remove("on"); set(d._v, true); };
  };
  d.onkeydown = (e) => {
    const v = { ArrowLeft: d._v - 0.03, ArrowRight: d._v + 0.03, Home: 0.25, End: 0.75 }[e.key];
    if (v === undefined) return;
    e.preventDefault(); set(v, true);
  };
  d.ondblclick = () => set(0.55, true);
  return d;
}

// The custom theme editor, in box: a few base colours, everything else derived (theme.js), with a
// live preview and the contrast checks. th: {id ("" = new), name, c: {bg, panel, text, accent, on, box,
// boxLine, sb}, scroll: {size, shape, show}, fx: effects (theme.js normFx) or null, keep: values kept
// while a switch is off (theme.js normKeep) or null}. A stored theme (prefs.themes) can be passed as it is.
export function usThemeEditor(box, th) {
  const fx0 = th.fx2 !== undefined ? HiveTheme.themeFx(th) : HiveTheme.normFx(th.fx);
  const keep0 = th.fx2 !== undefined ? HiveTheme.themeKeep(th) : th.keep || null;
  const st = { name: th.name, c: { ...th.c }, scroll: HiveTheme.normScroll(th.scroll), fx: fx0 ? JSON.parse(JSON.stringify(fx0)) : null, keep: keep0 ? JSON.parse(JSON.stringify(keep0)) : {},
    ms: JSON.parse(JSON.stringify(HiveTheme.normMs(HiveTheme.themeMs(th)) || { bub: HiveTheme.MS_BUB, txt: HiveTheme.MS_TXT })) }; // (message style) always whole while editing
  if (!st.ms.card) st.ms.card = { ...HiveTheme.MS_CARD }; // (message cards, also whole; a stored theme keeps them in mc)
  box.textContent = "";
  box.hidden = false;
  const nid = usId();
  const nameIn = mkEl("input", { id: nid, class: "us-input", maxLength: 30, autocomplete: "off", value: st.name });
  const pv = mkEl("div", { class: "us-ted-pv" });
  const report = mkEl("div", { class: "us-ted-checks" });
  const rows = mkEl("div", { class: "us-ted-cols" });
  const colours = mkEl("div", { class: "us-ted-part us-ted-colours" }); // (redesign) the base colours, the optional ones, Scrollbars
  const autoRows = []; // optional colours: while "automatic", their picker shows what's used instead
  // unsaved changes: what Save would store, against what was stored
  const snap = () => { const f = HiveTheme.normFx(st.fx); return JSON.stringify([HiveTheme.cleanName(st.name), HiveTheme.normColors(st.c), HiveTheme.normScroll(st.scroll), f, HiveTheme.normKeep(st.keep, f), HiveTheme.normMs(st.ms)]); };
  let saved = th.id ? snap() : "";
  const hint = mkEl("span", { class: "us-ted-dirty", role: "status" });
  const bar = mkEl("div", { class: "us-ted-bar" });
  const markDirty = () => {
    const dirty = snap() !== saved;
    bar.classList.toggle("dirty", dirty);
    const prim = bar.querySelector("button.primary");
    if (prim) prim.classList.toggle("save-hl", dirty || !th.id); // (redesign) like the other save bars: the button that saves stands out
    const text = !th.id ? "New theme: not saved yet" : dirty ? "Unsaved changes" : "No unsaved changes";
    if (hint.textContent !== text) hint.textContent = text;
  };
  nameIn.oninput = () => { st.name = nameIn.value; markDirty(); };
  const draw = () => {
    const t = HiveTheme.derive(st.c, null, st.scroll), fx = HiveTheme.normFx(st.fx);
    pv.textContent = ""; pv.append(usMini(t, null, fx, HiveTheme.normMs(st.ms))); // the theme's own look (no personal override)
    for (const r of autoRows) if (!st.c[r.k]) r.set(r.shown(t));
    tedSums(rows, st); // (redesign) what each folded section holds
    report.textContent = "";
    const list = HiveTheme.checks(t, fx, st.ms);
    const low = list.filter(([, r, min]) => r < min);
    // WCAG AA for normal text: 4.5:1. Text on the background or panels is what the warning is about
    const hard = list.slice(0, 2).filter(([, r, min]) => r < min);
    if (hard.length) report.append(mkEl("p", { class: "us-warn", role: "alert", itext: "⚠ " + hard.map(([l, r]) => `${l}: ${r.toFixed(1)}:1`).join(", ") + ". That's below 4.5:1 (WCAG AA), so messages will be hard to read. Make the text and background colours further apart." }));
    else if (low.length) report.append(mkEl("p", { class: "us-warn soft", text: "Readable, but: " + low.map(([l, r, min]) => `${l.toLowerCase()} ${r.toFixed(1)}:1 (aim for ${min}:1)`).join(", ") + "." }));
    report.append(mkEl("ul", { class: "us-kv us-ratios" }, list.map(([l, r, min]) => mkEl("li", {}, mkEl("span", { class: "us-kv-k", text: l, title: l }),
      usPill(r.toFixed(1) + ":1 " + (r >= min ? "✓" : "✗"), r >= min ? "ok" : "bad")))));
    // (redesign) the folded Readability list still says how it stands, in words (not only a colour)
    const rsum = report.closest("details") && report.closest("details").querySelector(".us-fx-sum");
    if (rsum) { rsum.textContent = low.length ? `${low.length} to check` : `All ${list.length} pass`; rsum.classList.toggle("bad", !!hard.length); rsum.classList.toggle("warn", !hard.length && !!low.length); }
    markDirty();
  };
  // one colour: the picker plus its #hex, kept in step
  // auto: [tick box text, (tokens) => the colour used while it's ticked] for an optional colour
  const colorRow = (k, label, auto) => {
    const id = usId();
    const pick = mkEl("input", { type: "color", id, class: "us-color", value: st.c[k] || "#000000" });
    const hex = mkEl("input", { class: "us-hex", maxLength: 7, value: st.c[k] || "", autocomplete: "off", spellcheck: false, "aria-label": label + " as a hex code" });
    const set = (v) => { pick.value = v; hex.value = v; hex.classList.remove("bad"); };
    const after = () => { draw(); if (st.onDraw) st.onDraw(); };
    pick.oninput = () => { st.c[k] = pick.value; hex.value = pick.value; hex.classList.remove("bad"); after(); };
    hex.oninput = () => {
      const v = hex.value.trim().toLowerCase(), m = /^#?([0-9a-f]{6})$/.exec(v);
      hex.classList.toggle("bad", !m);
      if (m) { st.c[k] = "#" + m[1]; pick.value = st.c[k]; after(); }
    };
    const kids = [mkEl("label", { class: "us-row-title", for: id, text: label }), mkEl("div", { class: "us-ted-ctl" }, pick, hex)];
    if (auto) {
      const aid = usId();
      const a = mkEl("input", { type: "checkbox", id: aid });
      a.checked = !st.c[k];
      const sync = () => { pick.disabled = hex.disabled = a.checked; };
      a.onchange = () => { st.c[k] = a.checked ? "" : pick.value; sync(); after(); };
      sync();
      kids.push(mkEl("label", { class: "check us-ted-auto", for: aid }, a, mkEl("span", { text: auto[0] })));
      autoRows.push({ k, set, shown: auto[1] });
    }
    return mkEl("div", { class: "us-ted-row" }, ...kids);
  };
  colours.append(usTedHead("Colours", "Muted text, lines, hover, the red and green and the scrollbars are worked out from these, so they stay readable."),
    colorRow("bg", "Background"), colorRow("panel", "Panels"), colorRow("text", "Text"), colorRow("accent", "Accent"),
    colorRow("on", "Text on the accent", ["Pick automatically", (t) => t.onAccent]),
    colorRow("box", "Message box", ["Same as panels", (t) => t.box]),
    colorRow("boxLine", "Message box border", ["Same as the accent", (t) => t.boxFocus]));
  // Scrollbars: the thumb's colour, then width, shape and when it shows (theme.js normScroll)
  const sbOpt = (k, label, opts) => {
    const id = usId();
    return mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: label }),
      usSelect(id, opts, st.scroll[k], (v) => { st.scroll[k] = v; draw(); }));
  };
  colours.append(usFxSec("sb", "Scrollbars", // (redesign) folded like the effects' sections, with what is set in its title row
    colorRow("sb", "Thumb", ["Automatic (from the text and background)", (t) => t.scrollThumb]),
    sbOpt("size", "Width", [["thin", "Thin"], ["normal", "Normal"]]),
    sbOpt("shape", "Style", [["round", "Rounded"], ["square", "Square"]]),
    sbOpt("show", "Show", [["always", "Always"], ["scrolling", "Only while scrolling or pointed at"]])));
  const nameRow = mkEl("div", { class: "us-ted-part us-ted-name" }, mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: nid, text: "Name" }), nameIn));
  rows.append(nameRow, colours);
  rows.append(usFxBlock(st, () => draw()));
  rows.append(usMsBlock(st, () => draw())); // bubbles and message text (message style)
  const close = () => { box.hidden = true; box.textContent = ""; };
  // Save and the rest stay in view at the bottom while the editor scrolls (us-ted-bar)
  const btns = mkEl("div", { class: "us-btns" },
    usBtn(th.id ? "Save and use" : "Create and use", () => {
      const id = saveCustomTheme({ id: th.id, name: st.name, c: st.c, scroll: st.scroll, fx: st.fx, keep: st.keep, ms: st.ms });
      if (!id) return toast(`You have ${HiveTheme.MAX_THEMES} themes: delete one first`);
      // the page redraws right away, so the outcome is a toast: kept only if the browser really stored it
      if (store.get(PREFS_KEY) !== JSON.stringify(prefs)) return toast("Not saved: this browser's storage is full. It's in use until you reload");
      toast(`Theme "${themeName("c:" + id)}" saved` + (account.token ? " (syncs to your account)" : ""));
      usRenderSection({ keepScroll: true });
    }, "primary"),
    usBtn("Cancel", close, "ghost"),
    usBtn("Copy code", () => copy(HiveTheme.encode({ name: st.name, c: st.c, scroll: st.scroll, fx: st.fx, ms: st.ms }),
      HiveTheme.msOn(HiveTheme.normMs(st.ms)) ? `Theme code copied, with its ${HiveTheme.normFx(st.fx) ? "effects and " : ""}message style (an older Hive can't add it: it needs this version)`
        : !HiveTheme.normFx(st.fx) ? "Theme code copied: paste it to a friend"
          : HiveTheme.isV1(HiveTheme.normFx(st.fx)) ? "Theme code copied, with its effects (a Hive from before effects can't add it)"
            : "Theme code copied, with its effects (an older Hive can't add it: it needs this version)")),
    th.id && usBtn("Delete", async () => {
      if (!(await confirmBox({ title: `Delete "${th.name}"?`, text: "It goes on all your devices. Anyone you shared its code with keeps their copy.", ok: "Delete" }))) return;
      deleteCustomTheme(th.id);
      toast("Theme deleted");
      usRenderSection({ keepScroll: true });
    }, "us-danger"));
  bar.append(hint, btns);
  const left = mkEl("div", { class: "us-ted-main" }, rows);
  const side = mkEl("div", { class: "us-ted-side" });
  const grid = mkEl("div", { class: "us-ted-grid" });
  side.append(usTedPreview(pv, grid, report));
  grid.append(left, usTedDivider(grid), side);
  box.append(mkEl("h3", { class: "us-h", text: th.id ? "Edit theme" : "New theme" }), grid, bar);
  draw();
  nameIn.focus({ preventScroll: true }); // first: a focus() stops a smooth scroll that is under way
  box.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// "Pop" (effect themes, fx.pop): the last few letters typed in a message box light up and fade, drawn in
// a copy of the text laid over the box (aria-hidden, no pointer events). The text, the caret, IME input
// and screen readers are untouched; nothing while composing (IME), only with motion allowed.
const POP_N = 3;
const popSeg = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter() : null;
const POP_PROPS = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "wordSpacing", "lineHeight", "textTransform", "textIndent", "tabSize",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "boxSizing", "direction"];
function popInput(e) {
  const ta = e.target;
  if (!(ta instanceof HTMLTextAreaElement) || e.isComposing || e.inputType !== "insertText" || !ta.closest(".input-box")) return;
  setTimeout(() => popTyped(ta), 0); // after the message box's own input handler has grown it to fit
}
// the key listener is there only while the theme has pop and may move (theme.js tells us with "hive-fx"):
// without it, typing costs nothing extra
let popOn = false;
function popSync() {
  const root = document.documentElement, on = root.classList.contains("fx-pop") && root.classList.contains("fx-move");
  if (on === popOn) return;
  popOn = on;
  if (on) document.addEventListener("input", popInput, true);
  else { document.removeEventListener("input", popInput, true); for (const m of document.querySelectorAll(".fx-popm")) m.remove(); }
}
document.addEventListener("hive-fx", popSync);
popSync();
function popTyped(ta) {
  if (!popOn) return;
  let m = ta._pop;
  if (!m || !m.isConnected) { m = mkEl("div", { class: "fx-popm", "aria-hidden": "true" }); ta.after(m); ta._pop = m; m._k = ""; }
  // the copy takes the box's font and padding: copied again only when they or its place and size changed
  const cs = getComputedStyle(ta), vals = POP_PROPS.map((p) => cs[p]);
  const k = vals.join("|") + "|" + ta.offsetLeft + "," + ta.offsetTop + "," + ta.offsetWidth + "," + ta.offsetHeight;
  if (m._k !== k) {
    m._k = k;
    POP_PROPS.forEach((p, i) => { m.style[p] = vals[i]; });
    m.style.left = ta.offsetLeft + "px"; m.style.top = ta.offsetTop + "px"; m.style.width = ta.offsetWidth + "px"; m.style.height = ta.offsetHeight + "px";
  }
  const v = ta.value, end = ta.selectionEnd, before = v.slice(0, end);
  const tail = popSeg ? [...popSeg.segment(before.slice(-32))].map((x) => x.segment) : Array.from(before.slice(-8));
  const pop = tail.slice(-POP_N).join("");
  m.textContent = "";
  m.append(mkEl("span", { text: before.slice(0, before.length - pop.length) }), mkEl("span", { class: "fx-popc", text: pop }), mkEl("span", { text: v.slice(end) }));
  m.scrollTop = ta.scrollTop;
}
