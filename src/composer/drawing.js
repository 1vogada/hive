import { mkEl } from "../kit/el.js";
import { byKeys } from "../kit/float.js";
import { lsKeys } from "../kit/list.js";

// ---------- drawing ----------
// What the picture editor (image-editor.js) and the whiteboard (features/whiteboard.js) are both made of:
//   drawOp(g, op, src)   how a line, an arrow, a box, a text, a solid and a blurred patch look
//   drawView(o)          the surface: as large as there is room for, zoomed and moved about, and strokes on it, from a
//                        mouse, a finger, a pen or the arrow keys
//   drawBar(o)           the tools over it (around it on a phone), the same in both: a letter for each, one stop of Tab
export const DRAW_COLS = ["#e5383b", "#ff9f1c", "#ffd60a", "#2fb344", "#2f7de1", "#8e44ec", "#ffffff", "#111111"];
const DRAW_NAMES = ["Red", "Orange", "Yellow", "Green", "Blue", "Purple", "White", "Black"], DRAW_DOTS = [["Thin", 4], ["Medium", 8], ["Thick", 13]];
const DRAW_STEPS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48]; // 1: all of it is in view
const drawLim = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const newCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
export const rectOf = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
export const rectIn = (r, W, H) => { const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y)); return { x, y, w: Math.min(W, Math.ceil(r.x + r.w)) - x, h: Math.min(H, Math.ceil(r.y + r.h)) - y }; };

// ---- how things look
// a line through points [{x, y}] with round corners
export function strokePath(g, pts, col, w) {
  g.strokeStyle = g.fillStyle = col; g.lineWidth = w; g.lineCap = g.lineJoin = "round";
  if (pts.length === 1) { g.beginPath(); g.arc(pts[0].x, pts[0].y, w / 2, 0, Math.PI * 2); g.fill(); return; }
  g.beginPath(); g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) g.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
  const e = pts[pts.length - 1];
  g.lineTo(e.x, e.y); g.stroke();
}
function arrowPath(g, a, b, col, w) {
  const len = Math.hypot(b.x - a.x, b.y - a.y), t = Math.atan2(b.y - a.y, b.x - a.x), head = Math.min(len, w * 4.5), k = Math.max(0, len - head * 0.8);
  g.strokeStyle = g.fillStyle = col; g.lineWidth = w; g.lineCap = "round"; g.lineJoin = "round";
  g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(a.x + Math.cos(t) * k, a.y + Math.sin(t) * k); g.stroke();
  g.beginPath(); g.moveTo(b.x, b.y);
  for (const s of [-1, 1]) g.lineTo(b.x - Math.cos(t + s * 0.42) * head, b.y - Math.sin(t + s * 0.42) * head);
  g.closePath(); g.fill();
}
const drawFont = (px) => `600 ${px}px system-ui, "Segoe UI", Roboto, sans-serif`;
const textEdge = (col) => (col === "#ffffff" || col === "#ffd60a" ? "rgba(0,0,0,.7)" : "rgba(255,255,255,.9)"); // around the letters: readable on anything
// Blur: the patch is boiled down to a few cells with noise added, and drawn big again. Few enough that letters can't be
// worked out from them (a plain blur or a fine mosaic of text can be undone by trying every text).
// src: the picture, W wide and H high; a smaller copy of it does for a look while it is being drawn. rnd: the noise
function blurPatch(src, r, W, H, rnd) {
  const cell = Math.max(14, Math.max(W, H) / 48, Math.min(r.w, r.h) / 6), f = src.width / W;
  const n = newCanvas(Math.max(1, r.w / cell), Math.max(1, r.h / cell)), g = n.getContext("2d");
  // the average of each cell, not one pixel of it: halve step by step
  let c = newCanvas(r.w * f, r.h * f);
  c.getContext("2d").drawImage(src, r.x * f, r.y * f, r.w * f, r.h * f, 0, 0, c.width, c.height);
  while (c.width > n.width * 2 || c.height > n.height * 2) {
    const s = newCanvas(Math.max(n.width, c.width / 2), Math.max(n.height, c.height / 2)), sg = s.getContext("2d");
    sg.drawImage(c, 0, 0, s.width, s.height); c = s;
  }
  g.drawImage(c, 0, 0, n.width, n.height);
  const d = g.getImageData(0, 0, n.width, n.height);
  for (let i = 0; i < d.data.length; i += 4) { const j = (rnd[(i / 4) % rnd.length] / 255 - 0.5) * 36; for (let k = 0; k < 3; k++) d.data[i + k] += j; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0);
  return n;
}
// op: {k: "pen", pts, col, w} | {k: "arrow" | "box" | "cover", a, b, col, w} | {k: "text", t, x, y, px, col} | {k: "blur", a, b}
// src, W, H: for a blur, the picture under it
export function drawOp(g, op, src, W = src && src.width, H = src && src.height) {
  if (op.k === "pen") strokePath(g, op.pts, op.col, op.w);
  else if (op.k === "arrow") arrowPath(g, op.a, op.b, op.col, op.w);
  else if (op.k === "box") { const r = rectOf(op.a, op.b); g.strokeStyle = op.col; g.lineWidth = op.w; g.lineJoin = "round"; g.strokeRect(r.x, r.y, r.w, r.h); }
  else if (op.k === "cover") { const r = rectOf(op.a, op.b); g.fillStyle = op.col; g.fillRect(r.x, r.y, r.w, r.h); }
  else if (op.k === "text") {
    g.font = drawFont(op.px); g.textBaseline = "top"; g.lineJoin = "round"; g.lineWidth = op.px / 8;
    g.strokeStyle = textEdge(op.col); g.fillStyle = op.col;
    g.strokeText(op.t, op.x, op.y); g.fillText(op.t, op.x, op.y);
  } else if (op.k === "blur") {
    const r = rectIn(rectOf(op.a, op.b), W, H);
    if (r.w < 2 || r.h < 2) return;
    if (!op.rnd) op.rnd = crypto.getRandomValues(new Uint8Array(65536));
    if (!op.cells) op.cells = blurPatch(src, r, W, H, op.rnd);
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.drawImage(op.cells, r.x, r.y, r.w, r.h); g.restore();
  }
}
// Shift held (e: the pointer's event; with the arrow keys it only means bigger steps): an arrow in steps of 45 degrees, a box
// with four equal sides
export function drawStraight(a, b, kind, e) {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (!e.shiftKey || e.type === "keydown") return b;
  if (kind === "arrow") { const len = Math.hypot(dx, dy), t = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4); return { x: a.x + Math.cos(t) * len, y: a.y + Math.sin(t) * len }; }
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: a.x + (dx < 0 ? -m : m), y: a.y + (dy < 0 ? -m : m) };
}

// ---- the surface
// o: label          what a screen reader calls it
//    size()         [w, h]: how big the picture is, in pixels of its own. Every point here is in those
//    paint(g, k)    draws it (k: how many pixels of the screen one of its own is); over(g, k): what may stick out of it
//    down(p, e)     a stroke begins at p: true when it does. Then move([p, ...], e), and up(p, e), or drop() when it was
//                   called off (a second finger, Esc)
//    key(e)         a key on the surface; true: that was all. Else the arrow keys move a point and Enter draws with it
//    cursor(p)      what a mouse looks like over p: "" is a cross, "text", "move", "nwse", "ns"...
//    ring()         how wide the tool is there (a rubber): a circle at the pointer
//    look           nothing is drawn here: a drag moves the picture
//    changed()      it is zoomed or moved with the hand now, or not any more
//    typed()        something is being typed on it, or not any more
//    most           how far it zooms in (8 times)
// → {el, cv, k, z (1: all of it is in view), most, hand, busy, draw(), reset() (another size: all of it in view),
//    zoom(1 | -1 | 0), grab(on), type({p, px, col, max, end}), typing (what is being typed: text, set({px, col}),
//    end(keep)), esc() (true: there was something to call off), close()}
export function drawView(o) {
  const PAD = 10, help = mkEl("span", { id: "drHelp", hidden: true, text: o.look ? "Plus and minus zoom, the arrow keys move the picture." : "The arrow keys move a point, Enter starts a line there and ends it." });
  const cv = mkEl("canvas", { class: "dr-cv", tabindex: "0", role: "application", "aria-label": o.label, "aria-describedby": "drHelp" });
  const paper = mkEl("div", { class: "dr-paper" }), el = mkEl("div", { class: "dr-stage" + (o.cls ? " " + o.cls : "") }, paper, cv, help);
  let z = 1, most = 8, all = 1, k = 1, cx = null, cy = 0, ox = 0, oy = 0, sw = 0, sh = 0, raf = 0; // cx, cy: the point of the picture in the middle
  let mode = "", id = 0, last = null, two = null, hov = null, kp = null, space = false, hand = false, typing = null; // mode: draw | keys | move | pinch | rest
  const fingers = new Map(), changed = () => { if (o.changed) o.changed(); };

  function fit() {
    const [w, h] = o.size();
    sw = el.clientWidth; sh = el.clientHeight;
    if (sw < 40 || sh < 40) return;
    all = Math.min((sw - PAD * 2) / w, (sh - PAD * 2) / h, Math.max(1, 480 / Math.max(w, h)));
    most = Math.max(o.most || 8, 4 / all);
    z = drawLim(z, 1, most); k = all * z;
    if (cx === null) { cx = w / 2; cy = h / 2; }
    // in the middle while all of it is in view; from close by, any part of it can be brought there (what is at its edge too)
    const mid = (c, len, room) => { const lo = Math.min((room / 2 - PAD) / k, len / 2) * Math.max(0, 1 - (z - 1) / 0.4); return drawLim(c, lo, len - lo); };
    cx = mid(cx, w, sw); cy = mid(cy, h, sh);
    ox = sw / 2 - cx * k; oy = sh / 2 - cy * k;
    Object.assign(paper.style, { width: w * k + "px", height: h * k + "px", transform: `translate(${ox}px, ${oy}px)` });
    const dpr = Math.min(3, devicePixelRatio || 1), W = Math.round(sw * dpr), H = Math.round(sh * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; paint(); } else draw(); // (another size empties a canvas: no blank moment)
    place();
  }
  const draw = () => { if (!raf) raf = requestAnimationFrame(paint); };
  // the focus, with a ring around it only for who works with keys
  cv.onfocus = () => cv.classList.toggle("quiet", !byKeys());
  const quiet = () => { cv.focus({ preventScroll: true }); cv.classList.add("quiet"); };
  function paint() {
    cancelAnimationFrame(raf); raf = 0;
    if (!sw) return;
    const g = cv.getContext("2d"), [w, h] = o.size(), d = cv.width / sw;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
    g.setTransform(k * d, 0, 0, k * d, ox * d, oy * d);
    g.save(); g.beginPath(); g.rect(0, 0, w, h); g.clip();
    g.imageSmoothingEnabled = k * d < 3; g.imageSmoothingQuality = "high"; // (close up you want to see its pixels)
    o.paint(g, k);
    g.restore();
    if (o.over) { g.save(); o.over(g, k); g.restore(); }
    const ring = hov && !mode && !typing && !hand && !space && o.ring ? o.ring() : 0, seen = (r, x, y) => { for (const [c, n] of [["rgba(0,0,0,.55)", 3], ["#fff", 1.25]]) { g.strokeStyle = c; g.lineWidth = n / k; g.beginPath(); r(x, y); g.stroke(); } };
    if (ring * k > 12) seen((x, y) => g.arc(x, y, ring / 2, 0, Math.PI * 2), hov.x, hov.y);
    if (kp) seen((x, y) => { const a = 13 / k, b = 4 / k; for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x + i * b, y + j * b); g.lineTo(x + i * a, y + j * a); } }, kp.x, kp.y);
  }

  // --- zoom, and moving it about
  const spot = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const at = (e) => { const s = spot(e); return { x: (s.x - ox) / k, y: (s.y - oy) / k }; };
  function zoomTo(to, x = sw / 2, y = sh / 2) { // what is at x, y stays there
    const px = (x - ox) / k, py = (y - oy) / k;
    z = drawLim(to, 1, most); k = all * z;
    cx = px + (sw / 2 - x) / k; cy = py + (sh / 2 - y) / k;
    if (z <= 1.001) hand = false;
    fit(); changed();
  }
  const zoom = (dir) => zoomTo(dir > 0 ? DRAW_STEPS.find((x) => x > z * 1.01) || most : dir < 0 ? DRAW_STEPS.findLast((x) => x < z / 1.01) || 1 : 1);
  const pan = (dx, dy) => { cx -= dx / k; cy -= dy / k; fit(); };
  const grab = (on) => { hand = on && z > 1.001; cursor(); draw(); changed(); };
  const cursor = () => { el.dataset.cur = mode === "move" ? "grabbing" : space || hand || o.look ? (z > 1.001 ? "grab" : "none") : (hov && o.cursor && o.cursor(hov)) || ""; };
  el.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (mode) return;
    const u = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? sh : 1, s = spot(e);
    if (e.ctrlKey || e.metaKey) zoomTo(z * Math.exp(-drawLim(e.deltaY * u, -40, 40) * 0.01), s.x, s.y);
    else if (e.shiftKey && !e.deltaX) pan(-e.deltaY * u, 0); else pan(-e.deltaX * u, -e.deltaY * u);
  }, { passive: false });

  // --- the pointer. Two fingers zoom and move, and call off what the first one began
  const pair = () => { const [a, b] = [...fingers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
  el.onpointerdown = (e) => {
    if (e.target.closest("input, button")) return;
    const finger = e.pointerType === "touch";
    if (!finger) e.preventDefault(); // (the browser would take the focus out of the box that comes up for a text)
    quiet();
    if (typing) { typing.end(true); return; }
    if (finger && !(mode === "draw" && !fingers.size)) { // (a hand resting beside a pen that draws doesn't count)
      fingers.set(e.pointerId, spot(e));
      if (fingers.size === 2) { if (mode === "draw") o.drop(); mode = "pinch"; two = pair(); draw(); }
    }
    if (mode === "keys") { o.drop(); mode = ""; }
    kp = null;
    if (mode) return;
    if (e.button === 1 || (!e.button && (space || hand || o.look))) mode = "move";
    else if (e.button || !o.down(at(e), e)) return draw();
    else mode = "draw";
    id = e.pointerId; last = spot(e);
    try { el.setPointerCapture(id); } catch {} // (it was lifted already)
    cursor(); draw();
  };
  el.onpointermove = (e) => {
    const s = spot(e);
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, s);
    if (mode === "pinch") { if (fingers.size < 2 || !fingers.has(e.pointerId)) return; const n = pair(); pan(n.x - two.x, n.y - two.y); zoomTo(z * n.d / two.d, n.x, n.y); two = n; return; }
    if (e.pointerType !== "touch") hov = at(e);
    if (mode && e.pointerId === id) {
      if (mode === "move") { pan(s.x - last.x, s.y - last.y); last = s; return; }
      const l = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      o.move((l.length ? l : [e]).map(at), e);
      draw();
    } else if (!mode && e.pointerType !== "touch") { cursor(); if (o.ring && o.ring()) draw(); }
  };
  el.onpointerup = el.onpointercancel = (e) => {
    fingers.delete(e.pointerId);
    if (mode === "pinch" || mode === "rest") { mode = fingers.size ? "rest" : ""; return; } // (the finger that stays doesn't draw)
    if (!mode || mode === "keys" || e.pointerId !== id) return;
    const was = mode;
    mode = "";
    if (was === "draw") { if (e.type === "pointercancel") o.drop(); else o.up(at(e), e); }
    cursor(); draw();
  };
  el.onpointerleave = () => { if (hov) { hov = null; draw(); } };
  el.addEventListener("touchend", (e) => { if (e.cancelable && !e.target.closest("input, button")) e.preventDefault(); }); // (the same for a finger: no mouse events after a tap)
  el.onmousedown = (e) => { if (e.button === 1) e.preventDefault(); }; // (no scrolling by itself)
  el.oncontextmenu = (e) => { if (!e.target.closest("input")) e.preventDefault(); };

  // --- the same with keys
  cv.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || mode === "draw" || mode === "pinch") return;
    if (o.key && o.key(e)) { e.preventDefault(); return; }
    const step = e.shiftKey ? 40 : 10, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d && e.key !== "Enter") return;
    e.preventDefault();
    if (o.look || hand) { if (d) pan(-d[0], -d[1]); return; }
    const [w, h] = o.size();
    if (!kp) { kp = { x: drawLim((sw / 2 - ox) / k, 0, w), y: drawLim((sh / 2 - oy) / k, 0, h) }; draw(); return; } // the first press shows where
    if (d) {
      kp = { x: drawLim(kp.x + d[0] / k, 0, w), y: drawLim(kp.y + d[1] / k, 0, h) };
      const x = ox + kp.x * k, y = oy + kp.y * k; // it stays in view
      if (x < PAD || y < PAD || x > sw - PAD || y > sh - PAD) pan(drawLim(x, PAD, sw - PAD) - x, drawLim(y, PAD, sh - PAD) - y);
      if (mode === "keys") o.move([kp], e);
    } else if (e.repeat) return;
    else if (mode === "keys") { mode = ""; o.up(kp, e); }
    else if (o.down(kp, e)) mode = "keys";
    draw();
  };
  cv.onblur = () => { if (mode === "keys") { mode = ""; o.drop(); } if (kp) { kp = null; draw(); } };
  // Space held: a drag moves the picture
  const hold = (e) => {
    if (e.key !== " " || e.target.closest("input, textarea, button")) return;
    e.preventDefault();
    const on = e.type === "keydown";
    if (on !== space) { space = on; cursor(); draw(); }
  };
  const letGo = () => { space = false; };
  addEventListener("keydown", hold); addEventListener("keyup", hold); addEventListener("blur", letGo);

  // --- typing on it: a box of its own, looking like the text will. end(text, {x, y}): the text ("" for none) and where it fits
  const ruler = document.createElement("canvas").getContext("2d"), wide = (t, px) => { ruler.font = drawFont(px); return ruler.measureText(t).width; }, high = (px) => { ruler.font = drawFont(px); const m = ruler.measureText("g"); return m.fontBoundingBoxAscent + m.fontBoundingBoxDescent; };
  const where = (t) => { const [w, h] = o.size(); return { x: drawLim(t.p.x, 0, Math.max(0, w - wide(t.inp.value || t.inp.placeholder, t.px) - t.px / 8)), y: drawLim(t.p.y - high(t.px) / 2, 0, Math.max(0, h - high(t.px))) }; };
  function place() {
    if (!typing) return;
    const { inp, px, col } = typing, p = where(typing), real = px * k, big = Math.max(16, real); // (an iPhone zooms the page for letters under 16 px)
    Object.assign(inp.style, { font: drawFont(big), color: col, webkitTextStroke: `${big / 8}px ${textEdge(col)}`, width: Math.ceil(wide(inp.value || inp.placeholder, big) + big / 8) + "px", transform: `translate(${ox + p.x * k}px, ${oy + p.y * k}px) scale(${real / big})` });
  }
  function type({ p, px, col, max, end }) {
    const inp = mkEl("input", { type: "text", class: "dr-text", maxLength: max, placeholder: "Type here", "aria-label": "Text on the picture", autocomplete: "off", enterkeyhint: "done" });
    const t = typing = { inp, p, px, col, set: (x) => { Object.assign(t, x); place(); }, end: (keep) => { if (typing !== t) return; const to = where(t); typing = null; inp.remove(); end(keep ? inp.value.trim() : "", to); if (o.typed) o.typed(); }, get text() { return inp.value.trim(); } };
    kp = null;
    inp.oninput = () => { place(); if (o.typed) o.typed(); }; inp.onblur = () => t.end(true);
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return; e.preventDefault(); t.end(e.key === "Enter"); quiet(); };
    el.append(inp); place(); draw();
    inp.focus({ preventScroll: true });
  }

  const ro = new ResizeObserver(fit);
  ro.observe(el);
  return {
    el, cv, zoom, grab, type, draw: () => { cursor(); draw(); },
    get z() { return z; }, get k() { return k; }, get most() { return most; }, get hand() { return hand; }, get typing() { return typing; }, get busy() { return mode === "draw" || mode === "keys"; },
    reset: () => { z = 1; cx = null; hand = false; kp = null; fit(); changed(); },
    esc: () => { if (mode === "draw" || mode === "keys") { mode = ""; o.drop(); draw(); return true; } if (hand) { grab(false); return true; } return false; },
    close: () => { ro.disconnect(); cancelAnimationFrame(raf); removeEventListener("keydown", hold); removeEventListener("keyup", hold); removeEventListener("blur", letGo); },
  };
}

// ---- the bar
// o: view           the surface (drawView)
//    tools          [{id, icon, label, short, key, tip, run}]: a letter (key) picks it; run: it does something at once instead;
//                   short: its name where there is less room (under it on a phone)
//    tool(id), col(i), size(i), undo(), redo()     what was picked or pressed
//    now()          {tool, col, size, undo, redo}: what is picked and what can be undone; col or size undefined: this tool has
//                   none (null: they can be picked, but this one doesn't use them)
//    more           [{icon, label, run, off()}] beside undo and redo
//    opts           elements between the tools and those: what a tool has of its own
// → {el, set() (shows what now() says), zoomed() (only the zoom is another one), key(e) (a key anywhere in the window; true:
//    it was one of the bar's)}
export function drawBar(o) {
  const v = o.view, look = !o.tools.length, press = (b, on) => { b.setAttribute("aria-pressed", String(!!on)); b.classList.toggle("on", !!on); };
  const btn = (x, run, cls = "") => mkEl("button", { type: "button", class: "icon-btn dr-b" + cls, ico: x.icon, title: x.tip || x.label + (x.key ? ` (${x.key})` : ""), "aria-label": x.label, "data-name": x.short || x.label, "aria-keyshortcuts": x.key && x.key.replace("Ctrl", "Control"), onclick: run });
  const typed = (run) => () => { if (v.typing) v.typing.end(true); run(); }; // (a colour and a size are also for the text being typed)
  const pick = (t) => { if (v.typing) v.typing.end(true); if (t.run) return t.run(); if (v.hand) v.grab(false); o.tool(t.id); };
  const tools = o.tools.map((t) => btn(t, () => pick(t)));
  const cols = DRAW_COLS.map((c, i) => { const b = mkEl("button", { type: "button", class: "dr-col", title: `${DRAW_NAMES[i]} (${i + 1})`, "aria-label": DRAW_NAMES[i], "aria-keyshortcuts": String(i + 1), onclick: () => o.col(i) }); b.style.setProperty("--c", c); return b; });
  const sizes = DRAW_DOTS.map(([name, d], i) => { const b = mkEl("button", { type: "button", class: "icon-btn dr-b dr-size", title: name, "aria-label": name, onclick: () => o.size(i) }, mkEl("span")); b.style.setProperty("--d", d + "px"); return b; });
  const undo = btn({ icon: "undo", label: o.undoName || "Undo", key: "Ctrl+Z" }, typed(() => o.undo())), redo = btn({ icon: "redo", label: "Redo", key: "Ctrl+Y" }, typed(() => o.redo()));
  const more = (o.more || []).map((x) => btn(x, typed(() => x.run())));
  const hand = btn({ icon: "hand", label: "Move around", key: "H" }, () => v.grab(!v.hand)), less = btn({ icon: "minus", label: "Zoom out", key: "-" }, () => v.zoom(-1)), plus = btn({ icon: "plus", label: "Zoom in", key: "+" }, () => v.zoom(1));
  const pct = mkEl("button", { type: "button", class: "icon-btn dr-b dr-pct", title: "Show all of it (0)", "aria-keyshortcuts": "0", onclick: () => v.zoom(0) });
  const grp = (name, cls, ...kids) => mkEl("div", { class: "dr-g " + cls, role: "group", "aria-label": name }, ...kids);
  const colG = grp("Colour", "dr-cols", ...cols), sizeG = grp("How thick", "dr-sizes", ...sizes);
  const el = mkEl("div", { class: "dr-bar" + (look ? " look" : ""), role: "toolbar", "aria-label": "Drawing" },
    !look && grp("Tools", "dr-tools", ...tools), !look && mkEl("div", { class: "dr-opts" }, colG, sizeG, ...(o.opts || [])),
    !look && grp("Undo and redo", "dr-hist", undo, redo, ...more), grp("Zoom", "dr-zoom", hand, less, pct, plus));
  el.onmousedown = (e) => { if (e.target.closest("button")) e.preventDefault(); }; // the focus stays on the picture, or in the text being typed
  const again = lsKeys(el);
  let tool = "";
  const set = () => {
    const n = o.now();
    tool = n.tool;
    cols.forEach((b, i) => press(b, i === n.col)); colG.hidden = n.col === undefined;
    sizes.forEach((b, i) => press(b, i === n.size)); sizeG.hidden = n.size === undefined;
    undo.disabled = !n.undo; redo.disabled = !n.redo;
    more.forEach((b, i) => { b.disabled = !!(o.more[i].off && o.more[i].off()); });
    zoomed();
  };
  const zoomed = () => { // (the hand takes the place of the tool that is picked)
    const all = Math.round(v.z * 100) + "%", close = v.z > 1.001, f = document.activeElement;
    tools.forEach((b, i) => { if (!o.tools[i].run) press(b, o.tools[i].id === tool && !v.hand); });
    hand.hidden = less.disabled = !close; press(hand, v.hand); plus.disabled = v.z >= v.most - 0.001;
    pct.textContent = all; pct.setAttribute("aria-label", `Zoom: ${all}. Show all of it`);
    if (el.contains(f) && (f.disabled || !f.offsetParent)) v.cv.focus({ preventScroll: true }); // (it was pressed for the last time)
    again();
  };
  const key = (e) => {
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (e.altKey || e.target.closest("input, textarea, select")) return false;
    if (mod && !look && (k === "z" || k === "y")) { if (!v.busy) { if (k === "y" || e.shiftKey) o.redo(); else o.undo(); } return true; }
    if (mod) return false;
    const n = o.now(), t = o.tools.find((x) => x.key && x.key.toLowerCase() === k);
    if (t || (/^[1-8]$/.test(k) && n.col !== undefined)) { if (!v.busy) { if (t) pick(t); else o.col(k - 1); } return true; }
    if (k === "+" || k === "=" || k === "-" || k === "0") { v.zoom(k === "0" ? 0 : k === "-" ? -1 : 1); return true; }
    if (k === "h" && v.z > 1.001) { v.grab(!v.hand); return true; }
    return false;
  };
  return { el, set, zoomed, key };
}
