import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { maxFile } from "../account/trusted.js";
import { mkEl } from "../server/settings-dialog.js";
import { fmtSize } from "../chat/files.js";
import { renderTray } from "./attachments.js";
import { confirmBox } from "../ui/dialogs.js";
import { cfDialog } from "../settings/prefs.js";

// ---------- edit a picture before sending ----------
// The ✎ on a picture in the tray (or a click on it): crop, turn, draw, arrows, boxes, text, blur and cover. Everything
// happens on this device; what is sent is the finished picture, never the original or the steps.
// The steps (ED.ops) are in pixels of the picture as it is at that step. `done` is the picture with every step in it,
// drawn again from the source on undo; the one being made is only drawn on screen until it's let go.
export const DRAW_COLS = ["#e5383b", "#ff9f1c", "#ffd60a", "#2fb344", "#2f7de1", "#8e44ec", "#ffffff", "#111111"];
const ED_TOOLS = [["crop", "Crop", "crop"], ["pen", "Draw", "edit"], ["arrow", "Arrow", "arrow"], ["box", "Box", "square"], ["text", "Text", "text"], ["blur", "Blur", "droplet"], ["cover", "Cover: nothing under it is left in the picture", "cover"]];
const ED_SIZES = [["S", 0.003, "Thin"], ["M", 0.006, "Medium"], ["L", 0.013, "Thick"]];
let edTool = "pen", edCol = DRAW_COLS[0], edSize = 1; // kept for the next picture
const newCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const rectOf = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
const within = (r, W, H) => { const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y)); return { x, y, w: Math.min(W, Math.ceil(r.x + r.w)) - x, h: Math.min(H, Math.ceil(r.y + r.h)) - y }; };

// a line through points [{x, y}] with round corners (the whiteboard draws with it too)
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
const edFont = (px) => `600 ${px}px system-ui, "Segoe UI", Roboto, sans-serif`;
// Blur: the patch is boiled down to a few cells with noise added, and drawn big again. Few enough that letters can't be
// worked out from them (a plain blur or a fine mosaic of text can be undone by trying every text).
function blurPatch(src, r) {
  const cell = Math.max(14, Math.max(src.width, src.height) / 48, Math.min(r.w, r.h) / 6);
  const n = newCanvas(Math.max(1, r.w / cell), Math.max(1, r.h / cell)), g = n.getContext("2d");
  // the average of each cell, not one pixel of it: halve step by step
  let c = newCanvas(r.w, r.h);
  c.getContext("2d").drawImage(src, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  while (c.width > n.width * 2 || c.height > n.height * 2) {
    const s = newCanvas(Math.max(n.width, c.width / 2), Math.max(n.height, c.height / 2)), sg = s.getContext("2d");
    sg.drawImage(c, 0, 0, s.width, s.height); c = s;
  }
  g.drawImage(c, 0, 0, n.width, n.height);
  const d = g.getImageData(0, 0, n.width, n.height), rnd = crypto.getRandomValues(new Uint8Array(Math.min(65536, n.width * n.height)));
  for (let i = 0; i < d.data.length; i += 4) { const j = (rnd[(i / 4) % rnd.length] / 255 - 0.5) * 36; for (let k = 0; k < 3; k++) d.data[i + k] += j; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0);
  return n;
}
// one step on canvas c → the canvas after it (the same one, but for a crop or a turn)
function edApply(c, op) {
  const g = c.getContext("2d");
  if (op.k === "crop") { const r = within(op.r, c.width, c.height), n = newCanvas(r.w, r.h); n.getContext("2d").drawImage(c, -r.x, -r.y); return n; }
  if (op.k === "turn") { const n = newCanvas(c.height, c.width), ng = n.getContext("2d"); ng.translate(n.width, 0); ng.rotate(Math.PI / 2); ng.drawImage(c, 0, 0); return n; }
  edDraw(g, op, c);
  return c;
}
export function edDraw(g, op, src) {
  if (op.k === "pen") strokePath(g, op.pts, op.col, op.w);
  else if (op.k === "arrow") arrowPath(g, op.a, op.b, op.col, op.w);
  else if (op.k === "box") { const r = rectOf(op.a, op.b); g.strokeStyle = op.col; g.lineWidth = op.w; g.lineJoin = "round"; g.strokeRect(r.x, r.y, r.w, r.h); }
  else if (op.k === "cover") { const r = rectOf(op.a, op.b); g.fillStyle = op.col; g.fillRect(r.x, r.y, r.w, r.h); }
  else if (op.k === "text") {
    g.font = edFont(op.px); g.textBaseline = "top"; g.lineJoin = "round"; g.lineWidth = op.px / 8;
    g.strokeStyle = op.col === "#ffffff" || op.col === "#ffd60a" ? "rgba(0,0,0,.7)" : "rgba(255,255,255,.9)"; g.fillStyle = op.col;
    g.strokeText(op.t, op.x, op.y); g.fillText(op.t, op.x, op.y);
  } else if (op.k === "blur") {
    const r = within(rectOf(op.a, op.b), src.width, src.height);
    if (r.w < 2 || r.h < 2) return;
    if (!op.cells) op.cells = blurPatch(src, r);
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.drawImage(op.cells, r.x, r.y, r.w, r.h); g.restore();
  }
}

export const canEditImage = (a) => /^image\/(png|jpeg|webp|avif|bmp)$/.test(a.type) && a.w > 0;
// a: the attachment in the tray; its file, size and preview are replaced on Done
export async function openImageEditor(a, tray, list) {
  let src;
  try { const bmp = await createImageBitmap(a.file); src = newCanvas(bmp.width, bmp.height); src.getContext("2d").drawImage(bmp, 0, 0); bmp.close(); }
  catch { return toast("That picture can't be opened"); }
  const dlg = cfDialog("dlgImgEdit");
  dlg.classList.add("ed-dlg");
  const ops = [], undone = [];
  let done = null, live = null, sel = null, scale = 1, saving = false;
  const cv = mkEl("canvas", { class: "ed-cv", tabindex: "0", "aria-label": "The picture" }), stage = mkEl("div", { class: "ed-stage" }, cv);
  const redo = () => { done = newCanvas(src.width, src.height); done.getContext("2d").drawImage(src, 0, 0); for (const op of ops) done = edApply(done, op); fit(); };
  const push = (op) => { ops.push(op); undone.length = 0; const was = done; done = edApply(done, op); if (done !== was) fit(); else draw(); bar(); };
  const undo = () => { if (sel) { sel = null; draw(); return bar(); } if (ops.length) { undone.push(ops.pop()); redo(); bar(); } };
  const again = () => { if (undone.length) { const op = undone.pop(); ops.push(op); done = edApply(done, op); fit(); bar(); } };
  // --- on screen: the picture scaled to the room there is, at the screen's own sharpness
  function fit() {
    const w = stage.clientWidth - 16, h = stage.clientHeight - 16;
    if (w < 20 || h < 20) return;
    const k = Math.min(w / done.width, h / done.height, Math.max(1, 480 / Math.max(done.width, done.height))), dpr = Math.min(3, devicePixelRatio || 1);
    cv.style.width = done.width * k + "px"; cv.style.height = done.height * k + "px";
    cv.width = Math.max(1, Math.round(done.width * k * dpr)); cv.height = Math.max(1, Math.round(done.height * k * dpr));
    scale = k;
    draw();
  }
  let raf = 0;
  function draw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); }
  function paint() {
    const g = cv.getContext("2d"), z = cv.width / done.width;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
    g.imageSmoothingQuality = "high"; g.drawImage(done, 0, 0, cv.width, cv.height);
    g.setTransform(z, 0, 0, z, 0, 0);
    if (live) edDraw(g, live, done);
    if (sel) {
      const u = 1 / scale;
      g.fillStyle = "rgba(0,0,0,.55)";
      g.beginPath(); g.rect(0, 0, done.width, done.height); g.rect(sel.x, sel.y, sel.w, sel.h); g.fill("evenodd");
      g.strokeStyle = "#fff"; g.lineWidth = 1.5 * u; g.strokeRect(sel.x, sel.y, sel.w, sel.h);
      g.fillStyle = "#fff"; for (const [x, y] of corners(sel)) g.fillRect(x - 5 * u, y - 5 * u, 10 * u, 10 * u);
    }
  }
  const corners = (r) => [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
  const width = () => Math.max(2, Math.max(done.width, done.height) * ED_SIZES[edSize][1]);
  // --- the pointer
  const at = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }; };
  const clip = (p) => ({ x: Math.min(done.width, Math.max(0, p.x)), y: Math.min(done.height, Math.max(0, p.y)) });
  let drag = null;
  stage.onpointerdown = (e) => {
    if (e.button || drag || e.target.closest(".ed-text")) return;
    const typing = stage.querySelector(".ed-text");
    if (typing) { typing.blur(); return; }
    const p = at(e);
    if (edTool === "crop") {
      const near = sel ? corners(sel).findIndex(([x, y]) => Math.hypot(x - p.x, y - p.y) < 18 / scale) : -1;
      if (near >= 0) { const [x, y] = corners(sel)[(near + 2) % 4]; drag = { a: { x, y } }; }
      else if (sel && p.x > sel.x && p.x < sel.x + sel.w && p.y > sel.y && p.y < sel.y + sel.h) drag = { move: p, was: { ...sel } };
      else { drag = { a: clip(p), fresh: true }; }
    } else {
      if (p.x < 0 || p.y < 0 || p.x > done.width || p.y > done.height) return;
      if (edTool === "text") { e.preventDefault(); return typeText(p); }
      drag = {};
      live = edTool === "pen" ? { k: "pen", pts: [p], col: edCol, w: width() } : { k: edTool, a: p, b: p, col: edTool === "cover" && edCol === DRAW_COLS[0] ? "#111111" : edCol, w: width() };
    }
    drag.id = e.pointerId;
    stage.setPointerCapture(e.pointerId);
    e.preventDefault(); draw();
  };
  stage.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (live) {
      if (live.k === "pen") for (const x of (e.getCoalescedEvents ? e.getCoalescedEvents() : [e]).concat(e)) { const p = at(x), l = live.pts[live.pts.length - 1]; if (Math.hypot(p.x - l.x, p.y - l.y) * scale > 1.5) live.pts.push(p); }
      else { live.b = at(e); live.cells = null; }
    } else {
      const p = at(e);
      if (drag.move) { sel.x = Math.min(done.width - sel.w, Math.max(0, drag.was.x + p.x - drag.move.x)); sel.y = Math.min(done.height - sel.h, Math.max(0, drag.was.y + p.y - drag.move.y)); }
      else sel = rectOf(drag.a, clip(p));
    }
    draw();
  };
  const up = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    if (live) {
      const op = live; live = null;
      if (e.type === "pointercancel" || (op.k !== "pen" && Math.hypot(op.a.x - op.b.x, op.a.y - op.b.y) * scale < 5)) return draw(); // a tap
      return push(op);
    }
    if (sel && (sel.w * scale < 8 || sel.h * scale < 8)) sel = null;
    draw(); bar();
  };
  stage.onpointerup = stage.onpointercancel = up;
  function typeText(p) {
    const px = Math.max(12, Math.max(done.width, done.height) * [0.024, 0.04, 0.07][edSize]);
    const inp = mkEl("input", { type: "text", class: "ed-text", maxlength: 200, "aria-label": "Text", placeholder: "Type here" }), r = cv.getBoundingClientRect(), o = stage.getBoundingClientRect();
    inp.style.left = r.left - o.left + p.x * scale + "px"; inp.style.top = r.top - o.top + p.y * scale + "px";
    inp.style.font = edFont(px * scale); inp.style.color = edCol; inp.style.maxWidth = Math.max(60, o.right - r.left - p.x * scale - 8) + "px";
    let gone = false;
    const end = (keep) => { if (gone) return; gone = true; const t = inp.value.trim(); inp.remove(); if (keep && t) push({ k: "text", t, x: p.x, y: p.y, px, col: edCol }); };
    inp.onblur = () => end(true);
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); end(true); cv.focus(); } else if (e.key === "Escape") { e.preventDefault(); end(false); cv.focus(); } };
    stage.append(inp);
    inp.focus();
  }
  // --- the tools
  const tools = mkEl("div", { class: "ed-bar", role: "toolbar", "aria-label": "Tools" });
  const tb = (ico, title, run, o = {}) => mkEl("button", { type: "button", class: "icon-btn" + (o.on ? " on" : ""), title, "aria-label": title, "aria-pressed": o.on === undefined ? null : String(o.on), disabled: !!o.off, ico, onclick: run });
  const applyCrop = () => { if (!sel) return; const r = sel; sel = null; push({ k: "crop", r }); };
  function bar() {
    const f = document.activeElement, key = f && tools.contains(f) ? f.title : "";
    tools.replaceChildren(...[
      mkEl("div", { class: "ed-grp" }, ...ED_TOOLS.map(([k, name, ico]) => tb(ico, name, () => { edTool = k; sel = null; cv.dataset.tool = k; draw(); bar(); }, { on: edTool === k })),
        tb("rotate", "Turn right", () => { sel = null; push({ k: "turn" }); })),
      edTool === "crop" || edTool === "blur" ? null : mkEl("div", { class: "ed-grp" }, ...DRAW_COLS.map((c) => { const b = mkEl("button", { type: "button", class: "ed-col" + (edCol === c ? " on" : ""), title: "Colour " + (DRAW_COLS.indexOf(c) + 1), "aria-label": ["Red", "Orange", "Yellow", "Green", "Blue", "Purple", "White", "Black"][DRAW_COLS.indexOf(c)], "aria-pressed": String(edCol === c), onclick: () => { edCol = c; bar(); } }); b.style.setProperty("--c", c); b.title = b.getAttribute("aria-label"); return b; })),
      edTool === "crop" || edTool === "blur" || edTool === "cover" ? null : mkEl("div", { class: "ed-grp" }, ...ED_SIZES.map(([, , name], i) => { const b = mkEl("button", { type: "button", class: "icon-btn ed-size" + (edSize === i ? " on" : ""), title: name, "aria-label": name, "aria-pressed": String(edSize === i), onclick: () => { edSize = i; bar(); } }, mkEl("span")); b.style.setProperty("--d", [4, 8, 13][i] + "px"); return b; })),
      edTool === "crop" ? mkEl("div", { class: "ed-grp" }, sel ? mkEl("button", { type: "button", class: "primary ed-crop", text: "Crop", onclick: applyCrop }) : mkEl("span", { class: "muted ed-hint", text: "Drag over the part to keep" })) : null,
      edTool === "blur" ? mkEl("div", { class: "ed-grp" }, mkEl("span", { class: "muted ed-hint", text: "Drag over what to blur. For a password, use Cover" })) : null,
      mkEl("div", { class: "ed-grp" }, tb("undo", "Undo (Ctrl+Z)", undo, { off: !ops.length && !sel }), tb("redo", "Redo (Ctrl+Y)", again, { off: !undone.length }))].filter(Boolean));
    ok.disabled = !ops.length && !sel;
    if (key) { const b = [...tools.querySelectorAll("button")].find((x) => x.title === key && !x.disabled); if (b) b.focus(); else cv.focus(); }
  }
  const leave = async () => {
    if (saving) return;
    if ((ops.length || sel) && !(await confirmBox({ title: "Throw away your changes?", text: "The picture stays in your message as it was.", ok: "Throw away", danger: true }))) return;
    dlg.close();
  };
  const ok = mkEl("button", { type: "button", class: "primary", text: "Done", onclick: async () => {
    const typing = stage.querySelector(".ed-text"); if (typing) typing.blur();
    if (sel) applyCrop(); // the part marked is what they want
    if (saving) return;
    saving = ok.disabled = true;
    try {
      const f = await edFile(done, a);
      if (f.size > maxFile()) throw new Error(`The edited picture is over ${fmtSize(maxFile())}. Crop it smaller`);
      if (list.includes(a)) {
        if (a.url) URL.revokeObjectURL(a.url);
        Object.assign(a, { file: f, name: f.name, type: f.type, size: f.size, url: URL.createObjectURL(f), w: done.width, h: done.height });
        renderTray(tray, list);
      }
      ops.length = 0;
      dlg.close();
    } catch (e) { console.error(e); toast(e.message || "The picture couldn't be saved"); }
    finally { saving = false; ok.disabled = !ops.length; }
  } });
  dlg.onkeydown = (e) => {
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); if (e.shiftKey) again(); else undo(); }
    else if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); again(); }
    else if (e.key === "Enter" && sel && e.target === cv) { e.preventDefault(); applyCrop(); }
  };
  dlg.oncancel = (e) => { e.preventDefault(); leave(); };
  const ro = new ResizeObserver(() => fit());
  dlg.onclose = () => { ro.disconnect(); dlg.textContent = ""; $(tray.id === "tTray" ? "tText" : tray.id === "splitTray" ? "splitText" : "text").focus(); };
  dlg.append(mkEl("h3", { text: "Edit picture" }), tools, stage,
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: leave }), ok));
  cv.dataset.tool = edTool;
  dlg.showModal();
  redo(); bar();
  ro.observe(stage);
  cv.focus();
}
// the finished picture as a file: a png stays one (screenshots stay sharp) unless that gets big
async function edFile(c, a) {
  const blob = (type, q) => new Promise((r) => c.toBlob(r, type, q)), base = (a.name || "image").replace(/\.\w+$/, "") || "image";
  let b = a.type === "image/jpeg" ? await blob("image/jpeg", 0.92) : a.type === "image/webp" || a.type === "image/avif" ? await blob("image/webp", 0.92) : await blob("image/png");
  if (b && b.type === "image/png" && b.size > 4 * 1024 * 1024) b = (await blob("image/webp", 0.92)) || b;
  if (!b) throw new Error("The picture couldn't be saved");
  return new File([b], base + { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" }[b.type], { type: b.type });
}
