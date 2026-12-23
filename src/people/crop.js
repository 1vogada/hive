import { isTouch, rangeFill, toast } from "../core/helpers.js";
import { mkEl } from "../kit/el.js";
import { dialogBox } from "../kit/dialog.js";


// ---------- cutting a picture to size ----------
// cropImage(file, {w, h, round, title}) → a w×h webp (a Blob), null on Cancel. The whole picture on a stage, a frame (round
// for a profile picture) over the part that is kept, the rest dimmed: drag it or use the arrow keys, the slider, the wheel,
// two fingers or + and - for the size, ↻ (or R) for a quarter turn. For a round one: how it looks small, as in a chat.
const CROP_MAX = 5, CROP_SIDE = 2600; // the most it can be enlarged; a bigger picture is made smaller first
export async function cropImage(file, { w, h, round = false, title = "Cut the picture to size" }) {
  let pic;
  try {
    pic = await createImageBitmap(file);
    const k = CROP_SIDE / Math.max(pic.width, pic.height);
    if (k < 1) { const was = pic; pic = await createImageBitmap(was, { resizeWidth: Math.max(1, Math.round(was.width * k)), resizeHeight: Math.max(1, Math.round(was.height * k)), resizeQuality: "high" }); was.close(); }
  } catch { toast("That picture can't be read"); return null; }
  const cv = mkEl("canvas", { class: "crop-cv", tabindex: "0", role: "img", "aria-label": "The picture. Drag it or use the arrow keys to move it, + and - for its size, R to turn it" });
  const frame = mkEl("div", { class: "crop-frame" + (round ? " round" : "") }), stage = mkEl("div", { class: "crop-stage" }, cv, frame);
  const small = round ? [48, 32, 20].map((px) => mkEl("canvas", { class: "crop-small", width: px * 2, height: px * 2, style: `width:${px}px;height:${px}px` })) : [];
  // the middle of the frame, in the picture's own pixels, and how much larger than "just fills the frame" it is
  let cx = pic.width / 2, cy = pic.height / 2, zoom = 1, SW = 0, SH = 0, FW = 0, FH = 0;
  const scale = () => Math.max(FW / pic.width, FH / pic.height) * zoom;
  const draw = () => {
    const k = scale(), hw = FW / 2 / k, hh = FH / 2 / k, d = cv.width / SW, c = cv.getContext("2d");
    cx = Math.min(pic.width - hw, Math.max(hw, cx)); cy = Math.min(pic.height - hh, Math.max(hh, cy));
    c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, SW, SH);
    c.drawImage(pic, SW / 2 - cx * k, SH / 2 - cy * k, pic.width * k, pic.height * k);
    for (const s of small) { const x = s.getContext("2d"); x.imageSmoothingQuality = "high"; x.clearRect(0, 0, s.width, s.height); x.drawImage(pic, cx - hw, cy - hh, hw * 2, hh * 2, 0, 0, s.width, s.height); }
  };
  const fit = () => {
    SW = stage.clientWidth; SH = stage.clientHeight;
    if (!SW || !SH) return;
    const f = Math.min((SW - 32) / w, (SH - 32) / h), dpr = Math.min(2, devicePixelRatio || 1);
    FW = Math.round(w * f); FH = Math.round(h * f);
    frame.style.width = FW + "px"; frame.style.height = FH + "px";
    cv.width = Math.round(SW * dpr); cv.height = Math.round(SH * dpr);
    draw();
  };
  const size = mkEl("input", { type: "range", min: "1", max: String(CROP_MAX), step: "0.01", value: "1", "aria-label": "Size" });
  // x, y: the point of the stage that stays where it is, from its middle
  const zoomTo = (z, x = 0, y = 0) => {
    const px = cx + x / scale(), py = cy + y / scale();
    zoom = Math.min(CROP_MAX, Math.max(1, z));
    cx = px - x / scale(); cy = py - y / scale();
    size.value = String(zoom); rangeFill(size); draw();
  };
  size.oninput = () => zoomTo(Number(size.value));
  const turn = () => {
    const c = mkEl("canvas", { width: pic.height, height: pic.width }), g = c.getContext("2d"), was = [cx, cy], old = pic;
    g.translate(pic.height, 0); g.rotate(Math.PI / 2); g.drawImage(pic, 0, 0);
    pic = c; cx = old.height - was[1]; cy = was[0];
    if (old.close) old.close();
    draw();
  };
  const at = new Map(); // the fingers (or the mouse) on it
  const between = () => { const [a, b] = [...at.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); at.set(e.pointerId, { x: e.clientX, y: e.clientY }); stage.classList.add("held"); };
  cv.onpointermove = (e) => {
    const p = at.get(e.pointerId);
    if (!p) return;
    const was = at.size === 2 ? between() : 0, dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    cx -= dx / at.size / scale(); cy -= dy / at.size / scale();
    if (was) { const r = stage.getBoundingClientRect(), [a, b] = [...at.values()]; zoomTo(zoom * between() / was, (a.x + b.x) / 2 - r.left - SW / 2, (a.y + b.y) / 2 - r.top - SH / 2); } else draw();
  };
  cv.onpointerup = cv.onpointercancel = (e) => { at.delete(e.pointerId); if (!at.size) stage.classList.remove("held"); };
  cv.onwheel = (e) => { e.preventDefault(); zoomTo(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.offsetX - SW / 2, e.offsetY - SH / 2); };
  cv.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const s = e.shiftKey ? 40 : 10, mv = { ArrowLeft: [s, 0], ArrowRight: [-s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key];
    if (mv) { cx -= mv[0] / scale(); cy -= mv[1] / scale(); draw(); }
    else if (e.key === "+" || e.key === "=") zoomTo(zoom * 1.1);
    else if (e.key === "-") zoomTo(zoom / 1.1);
    else if (e.key === "r" || e.key === "R") turn();
    else if (e.key === "Enter") cv.closest("form").requestSubmit(); // (it has the focus from the start: Enter takes the picture as it is)
    else return;
    e.preventDefault();
  };
  const tool = (ic, label, run) => mkEl("button", { type: "button", class: "icon-btn", ico: ic, title: label, "aria-label": label, onclick: run });
  let out = null;
  const use = () => new Promise((done) => {
    const c = mkEl("canvas", { width: w, height: h }), g = c.getContext("2d"), k = scale(), hw = FW / 2 / k, hh = FH / 2 / k;
    g.imageSmoothingQuality = "high";
    g.drawImage(pic, cx - hw, cy - hh, hw * 2, hh * 2, 0, 0, w, h);
    c.toBlob((b) => { out = b; done(!!b); }, "image/webp", 0.86);
  });
  const box = dialogBox({ id: "dlgCrop", size: "md", cls: "crop-dlg", title, icon: "crop", sub: isTouch ? "Move it with a finger, two fingers for its size." : "Drag it to move it, scroll for its size.", focus: cv,
    body: [stage, mkEl("div", { class: "crop-bar" }, tool("minus", "Smaller", () => zoomTo(zoom / 1.2)), size, tool("plus", "Larger", () => zoomTo(zoom * 1.2)), tool("rotate", "Turn it a quarter", turn), small.length > 0 && mkEl("span", { class: "crop-smalls", "aria-hidden": "true" }, small))],
    acts: [{ label: "Cancel", close: true }, { label: "Use this picture", primary: true, fb: { busy: "Cutting…", done: "Done", fail: "Not cut" }, run: use }] });
  const see = window.ResizeObserver && new ResizeObserver(fit);
  if (see) see.observe(stage);
  fit(); rangeFill(size);
  const ok = await box.done;
  if (see) see.disconnect();
  if (pic.close) pic.close();
  return ok ? out : null;
}
export function pickImage() {
  return new Promise((resolve) => {
    const inp = mkEl("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp" });
    inp.onchange = () => resolve(inp.files[0] || null);
    inp.oncancel = () => resolve(null);
    inp.click();
  });
}
