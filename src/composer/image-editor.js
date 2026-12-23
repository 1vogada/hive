import { $ } from "../core/constants.js";
import { mkEl } from "../kit/el.js";
import { goBack } from "../kit/float.js";
import { openPop } from "../kit/menu.js";
import { fmBtn, fmPoints } from "../kit/form.js";
import { lsEmpty } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { maxFile } from "../account/trusted.js";
import { fmtSize } from "../chat/files.js";
import { renderTray } from "./attachments.js";
import { DRAW_COLS, drawBar, drawOp, drawStraight, drawView, newCanvas, rectIn, rectOf } from "./drawing.js";

// ---------- edit a picture before sending ----------
// The ✎ on a picture in the tray (or a click on it): crop, turn, draw, arrows, boxes, text, blur and cover. Everything
// happens on this device; what is sent is the finished picture, never the original or the steps. The surface and the bar of
// tools are the whiteboard's too (drawing.js).
// The steps (ops) are in pixels of the picture as it is at that step. `done` is the picture with every step in it,
// drawn again from the source on undo; the one being made (live) is only drawn on screen until it's let go. While Crop is
// picked, `sel` is the part to keep: all of it until something is pulled.
const ED_TOOLS = [{ id: "crop", icon: "crop", label: "Crop", key: "C" }, { id: "turn", icon: "rotate", label: "Turn right", short: "Turn", key: "R" }, { id: "pen", icon: "edit", label: "Draw", key: "D" }, { id: "arrow", icon: "arrow", label: "Arrow", key: "A" }, { id: "box", icon: "square", label: "Box", key: "B" },
  { id: "text", icon: "text", label: "Text", key: "T" }, { id: "blur", icon: "droplet", label: "Blur", key: "U" }, { id: "cover", icon: "cover", label: "Cover", key: "V", tip: "Cover (V): nothing under it is left in the picture" }];
const ED_SIZES = [0.003, 0.006, 0.013], ED_TEXT = [0.024, 0.04, 0.07], ED_SHAPES = [["Free", 0], ["Square", 1], ["4:3", 4 / 3], ["16:9", 16 / 9]];
let edTool = "pen", edCol = 0, edCover = 7, edSize = 1; // kept for the next picture; what covers is black until another colour is picked for it
const edFirst = new WeakMap(); // an attachment that was edited → its picture as it was added, for as long as it is in the message box

// one step on canvas c → the canvas after it (the same one, but for a crop, a turn, a mirror and the way back to the first)
function edApply(c, op) {
  if (op.k === "crop") { const r = rectIn(op.r, c.width, c.height), n = newCanvas(r.w, r.h); n.getContext("2d").drawImage(c, -r.x, -r.y); return n; }
  if (op.k === "turn") { const n = newCanvas(c.height, c.width), ng = n.getContext("2d"); ng.translate(n.width, 0); ng.rotate(Math.PI / 2); ng.drawImage(c, 0, 0); return n; }
  if (op.k === "flip") { const n = newCanvas(c.width, c.height), ng = n.getContext("2d"); ng.translate(n.width, 0); ng.scale(-1, 1); ng.drawImage(c, 0, 0); return n; }
  if (op.k === "first") { const n = newCanvas(op.c.width, op.c.height); n.getContext("2d").drawImage(op.c, 0, 0); return n; }
  drawOp(c.getContext("2d"), op, c);
  return c;
}
const edOpen = async (file) => { const bmp = await createImageBitmap(file), c = newCanvas(bmp.width, bmp.height); c.getContext("2d").drawImage(bmp, 0, 0); bmp.close(); return c; };
export const canEditImage = (a) => /^image\/(png|jpeg|webp|avif|bmp)$/.test(a.type) && a.w > 0;
// a: the attachment in the tray; its file, size and preview are replaced on Done
export async function openImageEditor(a, tray, list) {
  const ops = [], undone = [];
  let src = null, done = newCanvas(a.w, a.h), live = null, small = null, sel = null, shape = 0, drag = null;
  const W = () => done.width, H = () => done.height, whole = () => ({ x: 0, y: 0, w: W(), h: H() }), cut = () => !!sel && (sel.w < W() - 0.5 || sel.h < H() - 0.5);
  const changed = () => ops.length > 0 || cut() || !!(view.typing && view.typing.text);
  const say = mkEl("span", { class: "dr-sub" }), size = () => { const r = sel ? rectIn(sel, W(), H()) : { w: W(), h: H() }; say.textContent = `${r.w} × ${r.h} · ${a.name}`; };

  // --- the steps
  // c: the picture from now on; part: what is marked on it
  const fresh = (c = done, part = null) => { const other = c.width !== W() || c.height !== H(); done = c; if (edTool === "crop") { sel = part || whole(); if (!part) reshape(); } else sel = null; if (other) view.reset(); view.draw(); show(); };
  const push = (op) => {
    const r = cut() ? sel : null, part = r && (op.k === "flip" ? { ...r, x: W() - r.x - r.w } : op.k === "turn" ? { x: H() - r.y - r.h, y: r.x, w: r.h, h: r.w } : null); // (what is marked turns with it)
    if (op.k === "turn" && W() === H() && shape > 1) shape = 0;
    ops.push(op); undone.length = 0; fresh(edApply(done, op), part);
  };
  const undo = () => {
    if (cut()) { shape = 0; return fresh(); } // first what is marked but not cut yet
    if (!ops.length) return;
    undone.push(ops.pop());
    let c = edApply(null, { k: "first", c: src });
    for (const x of ops) c = edApply(c, x);
    fresh(c);
  };
  const redo = () => { if (undone.length) { const op = undone.pop(); ops.push(op); fresh(edApply(done, op)); } };
  const crop = () => { if (cut()) { const r = sel; sel = null; shape = 0; push({ k: "crop", r }); } };
  const width = () => Math.max(2, Math.max(W(), H()) * ED_SIZES[edSize]), letters = () => Math.max(12, Math.max(W(), H()) * ED_TEXT[edSize]), colour = () => DRAW_COLS[edTool === "cover" ? edCover : edCol];

  // --- the part to keep: its corners and sides can be pulled, it can be moved, and a drag beside it marks another
  const ratio = () => { const r = ED_SHAPES[shape][1]; return r && H() > W() ? 1 / r : r; }; // (a tall picture: 3:4)
  function reshape() { // the largest one of that shape, around the middle of what was marked
    const r = ratio();
    if (!r) return;
    const w = Math.min(W(), H() * r), h = w / r, cx = sel.x + sel.w / 2, cy = sel.y + sel.h / 2;
    sel = { x: Math.max(0, Math.min(W() - w, cx - w / 2)), y: Math.max(0, Math.min(H() - h, cy - h / 2)), w, h };
  }
  const GRIPS = [["nwse", 0, 0], ["nesw", 1, 0], ["nwse", 1, 1], ["nesw", 0, 1], ["ns", 0.5, 0], ["ew", 1, 0.5], ["ns", 0.5, 1], ["ew", 0, 0.5]];
  const grip = (p, far) => { // the corner or side near p
    let best = null, d = far;
    for (const [cur, x, y] of ratio() ? GRIPS.slice(0, 4) : GRIPS) {
      const side = x === 0.5 || y === 0.5, dx = sel.x + sel.w * x - p.x, dy = sel.y + sel.h * y - p.y;
      const n = side ? (x === 0.5 ? (Math.abs(dx) < sel.w / 2 ? Math.abs(dy) : Infinity) : Math.abs(dy) < sel.h / 2 ? Math.abs(dx) : Infinity) + far * 0.3 : Math.hypot(dx, dy);
      if (n < d) { d = n; best = { cur, x, y }; }
    }
    return best;
  };
  const inside = (p) => p.x > sel.x && p.x < sel.x + sel.w && p.y > sel.y && p.y < sel.y + sel.h;
  const keep = (p) => ({ x: Math.min(W(), Math.max(0, p.x)), y: Math.min(H(), Math.max(0, p.y)) });
  function spread(a, p) { // from its corner a to p, in the shape that was picked
    const r = ratio();
    if (!r) return rectOf(a, p);
    const right = p.x >= a.x, down = p.y >= a.y, w = Math.min(Math.max(Math.abs(p.x - a.x), Math.abs(p.y - a.y) * r), right ? W() - a.x : a.x, (down ? H() - a.y : a.y) * r);
    return { x: right ? a.x : a.x - w, y: down ? a.y : a.y - w / r, w, h: w / r };
  }
  function pull(p) {
    if (drag.move) { const r = drag.was; sel.x = Math.min(W() - r.w, Math.max(0, r.x + p.x - drag.move.x)); sel.y = Math.min(H() - r.h, Math.max(0, r.y + p.y - drag.move.y)); return; }
    p = keep(p);
    const r = drag.was, side = drag.side;
    if (!side) sel = spread(drag.a, p);
    else if (side.x === 0.5) sel = rectOf({ x: r.x, y: side.y ? r.y : r.y + r.h }, { x: r.x + r.w, y: p.y });
    else sel = rectOf({ x: side.x ? r.x : r.x + r.w, y: r.y }, { x: p.x, y: r.y + r.h });
  }
  function frame(g, k) {
    const u = 1 / k, { x, y, w, h } = sel;
    g.fillStyle = "rgba(0,0,0,.6)"; g.beginPath(); g.rect(0, 0, W(), H()); g.rect(x, y, w, h); g.fill("evenodd");
    const line = (c, n, ...l) => { g.strokeStyle = c; g.lineWidth = n * u; g.beginPath(); for (const [i, ...m] of l) { g.moveTo(...i); for (const q of m) g.lineTo(...q); } g.stroke(); };
    if (drag) line("rgba(255,255,255,.55)", 1, ...[1, 2].flatMap((n) => [[[x + w * n / 3, y], [x + w * n / 3, y + h]], [[x, y + h * n / 3], [x + w, y + h * n / 3]]]));
    const L = Math.min(20 * u, w / 3, h / 3), o = 1.5 * u, grips = [];
    for (const [, i, j] of ratio() ? GRIPS.slice(0, 4) : GRIPS) {
      const gx = x + w * i + (i ? (i === 1 ? o : 0) : -o), gy = y + h * j + (j ? (j === 1 ? o : 0) : -o), sx = i ? -L : L, sy = j ? -L : L;
      if (i === 0.5) { if (w > 90 * u) grips.push([[gx - L / 2, gy], [gx + L / 2, gy]]); } else if (j === 0.5) { if (h > 90 * u) grips.push([[gx, gy - L / 2], [gx, gy + L / 2]]); } else grips.push([[gx + sx, gy], [gx, gy], [gx, gy + sy]]);
    }
    // (the corners and sides to pull stick out of the picture: white in a dark window, in a light one the accent)
    const css = getComputedStyle(view.el), dark = css.colorScheme.includes("dark");
    g.lineCap = g.lineJoin = "round";
    line(dark ? "rgba(0,0,0,.6)" : "rgba(255,255,255,.9)", 7, ...grips); g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 3 * u; g.strokeRect(x, y, w, h);
    g.strokeStyle = "#fff"; g.lineWidth = 1.25 * u; g.strokeRect(x, y, w, h); line(dark ? "#fff" : css.getPropertyValue("--accent"), 4, ...grips);
  }

  // --- what a stroke does
  const view = drawView({
    label: "The picture", cls: "ed-stage", size: () => [W(), H()], changed: () => bar.zoomed(), typed: () => show(),
    paint: (g) => { if (src) g.drawImage(done, 0, 0); if (live) drawOp(g, live, small || done, W(), H()); },
    over: (g, k) => { if (sel && src) frame(g, k); },
    down: (p, e) => {
      if (!src) return false;
      const k = view.k;
      if (edTool === "crop") {
        const was = { ...sel }, side = grip(p, (e.pointerType === "touch" ? 30 : 14) / k);
        if (side && side.x !== 0.5 && side.y !== 0.5) drag = { was, a: { x: side.x ? was.x : was.x + was.w, y: side.y ? was.y : was.y + was.h } };
        else if (side) drag = { was, side };
        else if (cut() && inside(p)) drag = { was, move: p };
        else drag = { was, a: keep(p), fresh: true };
        return true;
      }
      if (edTool === "text") {
        if (p.x < 0 || p.y < 0 || p.x > W() || p.y > H()) return false;
        view.type({ p, px: letters(), col: colour(), max: 200, end: (t, at) => { if (t) push({ k: "text", t, ...at, px: letters(), col: DRAW_COLS[edCol] }); } });
        return false;
      }
      live = edTool === "pen" ? { k: "pen", pts: [p], col: colour(), w: width() } : { k: edTool, a: p, b: p, col: colour(), w: width() };
      if (edTool === "blur" && Math.max(W(), H()) > 900) { const f = 900 / Math.max(W(), H()); small = newCanvas(W() * f, H() * f); small.getContext("2d").drawImage(done, 0, 0, small.width, small.height); } // (a big one would stutter)
      return true;
    },
    move: (l, e) => {
      if (drag) { pull(l[l.length - 1]); size(); return; }
      if (live.k === "pen") { for (const p of l) { const q = live.pts[live.pts.length - 1]; if (Math.hypot(p.x - q.x, p.y - q.y) * view.k > 1.5) live.pts.push(p); } return; }
      live.b = drawStraight(live.a, l[l.length - 1], live.k, e); live.cells = null;
    },
    up: () => {
      const k = view.k, op = live, d = drag;
      live = small = drag = null;
      if (d) { if (sel.w * k < 8 || sel.h * k < 8) sel = d.was; view.draw(); return show(); } // (a tap: what was marked stays)
      const pts = op.k === "pen" ? op.pts : [op.a, op.b], r = rectOf({ x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)) }, { x: Math.max(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)) });
      if ((op.k !== "pen" && Math.hypot(r.w, r.h) * k < 5) || r.x > W() || r.y > H() || r.x + r.w < 0 || r.y + r.h < 0) return; // a tap, or all of it beside the picture
      op.cells = null;
      push(op);
    },
    drop: () => { if (drag) sel = drag.was; live = small = drag = null; show(); },
    key: (e) => { // cropping without a mouse: the arrows move what is marked, with Shift they make it smaller and larger
      if (edTool !== "crop" || !sel) return false;
      if (e.key === "Enter") { crop(); return true; }
      const n = 10 / view.k, d = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }[e.key];
      if (!d) return false;
      if (e.shiftKey) {
        const r = ratio(), w = Math.max(2 * n, Math.min(W() - sel.x, (H() - sel.y) * (r || Infinity), sel.w + d[0] + (r ? d[1] : 0)));
        sel = { ...sel, w, h: r ? w / r : Math.max(2 * n, Math.min(H() - sel.y, sel.h + d[1])) };
      }
      else { sel.x = Math.max(0, Math.min(W() - sel.w, sel.x + d[0])); sel.y = Math.max(0, Math.min(H() - sel.h, sel.y + d[1])); }
      view.draw(); show();
      return true;
    },
    cursor: (p) => { if (edTool === "text") return "text"; if (edTool !== "crop" || !sel) return ""; const g = grip(p, 14 / view.k); return g ? g.cur : cut() && inside(p) ? "move" : ""; },
  });
  const cropB = fmBtn({ label: "Crop", icon: "check", small: true, cls: "ed-crop", tip: "Cut off the rest (Enter)", aria: "Crop to the frame", run: crop });
  const shapes = ED_SHAPES.map(([name], i) => mkEl("button", { type: "button", class: "icon-btn dr-b dr-word", onclick: () => { shape = i; reshape(); view.draw(); show(); } }));
  const flip = mkEl("button", { type: "button", class: "icon-btn dr-b", ico: "mirror", title: "Mirror it", "aria-label": "Mirror", onclick: () => push({ k: "flip" }) });
  const cropG = mkEl("div", { class: "dr-g ed-shapes", role: "group", "aria-label": "Shape" }, ...shapes, flip, cropB), hint = mkEl("span", { class: "dr-hint", text: "Drag over what to blur. For a password, use Cover" });
  const pick = (id) => {
    if (edTool === "crop" && id !== "crop" && cut()) { edTool = id; return crop(); } // (they marked it to keep it; Ctrl+Z brings the rest back)
    edTool = id; shape = 0; fresh();
  };
  const bar = drawBar({
    view, tools: ED_TOOLS.map((t) => (t.id === "turn" ? { ...t, run: () => push({ k: "turn" }) } : t)), opts: [cropG, hint], tool: pick, undo, redo,
    col: (i) => { if (edTool === "cover") edCover = i; else edCol = i; if (view.typing) view.typing.set({ col: colour() }); bar.set(); },
    size: (i) => { edSize = i; if (view.typing) view.typing.set({ px: letters() }); bar.set(); },
    more: edFirst.has(a) && edFirst.get(a) !== a.file ? [{ icon: "history", label: "Back to the original", off: () => !src || (ops.length > 0 && ops[ops.length - 1].k === "first"), run: async () => { try { push({ k: "first", c: await edOpen(edFirst.get(a)) }); } catch { w.say("The original can't be opened any more"); } } }] : [],
    now: () => ({ tool: edTool, col: edTool === "crop" || edTool === "blur" ? undefined : edTool === "cover" ? edCover : edCol, size: ["pen", "arrow", "box", "text"].includes(edTool) ? edSize : undefined, undo: ops.length > 0 || cut(), redo: undone.length > 0 }),
  });
  const show = () => {
    cropG.hidden = edTool !== "crop"; hint.hidden = edTool !== "blur"; cropB.disabled = !cut();
    shapes.forEach((b, i) => { const r = ED_SHAPES[i][0]; b.textContent = H() > W() ? r.split(":").reverse().join(":") : r; b.setAttribute("aria-pressed", String(i === shape)); b.classList.toggle("on", i === shape); });
    bar.set(); size();
    w.ready(!!src && changed(), "Nothing is changed yet");
  };

  // --- the window
  const save = async () => {
    if (view.typing) view.typing.end(true);
    crop(); // the part that is marked is what they want
    const first = edFirst.get(a), f = first && ops.length && ops[ops.length - 1].k === "first" ? first : await edFile(done, a);
    if (f.size > maxFile()) throw new Error(`The edited picture is over ${fmtSize(maxFile())}. Crop it smaller`);
    if (!w.el.isConnected) return false; // closed meanwhile
    if (list.includes(a)) {
      if (a.url) URL.revokeObjectURL(a.url);
      if (!first) edFirst.set(a, a.file);
      Object.assign(a, { file: f, name: f.name, type: f.type, size: f.size, url: URL.createObjectURL(f), w: done.width, h: done.height });
      renderTray(tray, list);
    }
  };
  const w = dialogBox({
    id: "dlgImgEdit", size: "full", cls: "dr-dlg", icon: "image", title: "Edit picture", sub: say, body: [bar.el, view.el], focus: view.cv,
    tools: [{ icon: "info", label: "What is sent", run: (_, b) => openPop(b, edAbout, { label: "What is sent", align: "end", cls: "dr-about" }) }],
    guard: () => (changed() ? "What you changed isn't in your message yet." : ""),
    acts: [{ label: "Cancel", close: true }, { label: "Done", primary: true, run: save, fb: { busy: "One moment", fail: "The picture couldn't be saved" } }],
    onclose: () => { view.close(); goBack(() => $(tray.id === "tTray" ? "tText" : tray.id === "splitTray" ? "splitText" : "text").focus()); },
  });
  // Esc goes one step back: a stroke, the hand, what is marked; then it is the window's
  const back = () => { if (view.esc()) return true; if (!cut()) return false; shape = 0; fresh(); return true; };
  w.el.addEventListener("keydown", (e) => { if (e.key === "Escape" ? back() : bar.key(e)) { e.preventDefault(); e.stopPropagation(); } });
  view.el.dataset.wait = "Opening the picture…";
  show();
  try { src = await edOpen(a.file); }
  catch {
    view.close();
    return w.set({ sub: null, tools: [], body: lsEmpty({ icon: "image", title: "That picture can't be opened", text: "It stays in your message as it is." }), acts: [] });
  }
  delete view.el.dataset.wait;
  view.reset();
  fresh(edApply(null, { k: "first", c: src }));
}
const edAbout = () => fmPoints([
  { icon: "monitor", title: "Only the finished picture", text: "Everything happens on this device. The original and the steps aren't sent, nor where and with what it was taken." },
  { icon: "crop", title: "What is gone is gone", text: "What you cut off, blur or cover isn't in the picture any more." },
  { icon: "cover", title: "For a password, use Cover", text: "Blur leaves a few patches of colour with noise in them. Letters can't be worked out from those, but Cover leaves nothing at all." }]);
// the finished picture as a file: a png stays one (screenshots stay sharp) unless that gets big
async function edFile(c, a) {
  const blob = (type, q) => new Promise((r) => c.toBlob(r, type, q)), base = (a.name || "image").replace(/\.\w+$/, "") || "image";
  let b = a.type === "image/jpeg" ? await blob("image/jpeg", 0.92) : a.type === "image/webp" || a.type === "image/avif" ? await blob("image/webp", 0.92) : await blob("image/png");
  if (b && b.type === "image/png" && b.size > 4 * 1024 * 1024) b = (await blob("image/webp", 0.92)) || b;
  if (!b) throw new Error("The picture couldn't be saved");
  return new File([b], base + { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" }[b.type], { type: b.type });
}
