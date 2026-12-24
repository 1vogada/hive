import { VIDEO_TYPES } from "../shared/messages.js";
import { DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { setIcon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fileCap } from "../account/trusted.js";
import { quietError } from "../server/role-picker.js";
import { downloadFile, fmtSize } from "../chat/files.js";
import { fillText, highlightInto } from "../render/highlight.js";
import { prefs } from "../settings/prefs.js";
import { fileBytes } from "../chat/forwarding.js";
import { keepVideo, videoEls, videoFile } from "./embeds.js";
import { vNow } from "./voice.js";

// ---------- file previews ----------
// Attachments other than pictures, voice messages and typed videos get a preview under the message, decrypted in
// this browser like every file (fileBytes). The contents are treated as hostile:
//   text, .md, .json, .csv, code, .log: only ever textContent (code is shown, never run or rendered as HTML);
//     Markdown goes through Hive's own message formatter (fillText: no HTML, no images, links like in messages);
//     at most FP_TEXT bytes are decoded, folded to a few lines with Show more; binary-looking files get no preview.
//   audio / video / PDF: a blob: URL whose type comes from our own lists below (never the sender's type string,
//     never text/html or SVG); a PDF must start with "%PDF-" and opens in a new tab in the browser's own viewer.
// Lazy: text up to FP_AUTO decrypts when it scrolls into view, bigger text and all media only on a click.
// Settings → Chat box: "File previews" (prefs.chat.files) off → download cards; "Video embeds" off → no video players.
// Hooks: renderFiles (filePreview, else fileCard), videoFile (getSrc), voiceToggle (one player at a time).
const FP_AUTO = 256 * 1024, FP_TEXT = 200 * 1024, FP_MD = 40 * 1024, FP_ROWS = 100, FP_COLS = 30, FP_FOLD = 12;
const FP_CODE = new Set(("js mjs cjs ts tsx jsx py rb go rs java kt kts c h cc cpp hpp cxx cs php sh bash zsh fish ps1 psm1 bat cmd "
  + "css scss sass less html htm xhtml xml svg sql yaml yml toml ini cfg conf properties lua r swift dart vue svelte diff patch "
  + "dockerfile makefile gradle pl pm scala ex exs hs clj elm erl nim zig asm s vb tex gitignore editorconfig env").split(" "));
const FP_AUDIO = { mp3: "audio/mpeg", mpga: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", weba: "audio/webm" };
const FP_AUDIO_T = { "audio/mpeg": "audio/mpeg", "audio/mp3": "audio/mpeg", "audio/ogg": "audio/ogg", "audio/opus": "audio/ogg", "audio/wav": "audio/wav", "audio/x-wav": "audio/wav", "audio/wave": "audio/wav",
  "audio/mp4": "audio/mp4", "audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4", "audio/aac": "audio/aac", "audio/flac": "audio/flac", "audio/x-flac": "audio/flac", "audio/webm": "audio/webm" };
const FP_VIDEO = { mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg" };
const FP_LABEL = { text: "text", md: "Markdown", json: "JSON", csv: "table", code: "code" };
const fpExt = (name) => { const n = String(name || "").toLowerCase(), i = n.lastIndexOf("."); return i >= 0 ? n.slice(i + 1) : ["dockerfile", "makefile"].includes(n) ? n : ""; };
// what preview a file gets: {k: text|md|json|csv|code|audio|video|pdf, mime?, tab?} or null (a download card)
export function fpKind(f) {
  const e = fpExt(f.name), t = f.type || "";
  const au = FP_AUDIO_T[t] || FP_AUDIO[e];
  if (au) return { k: "audio", mime: au };
  if (VIDEO_TYPES.has(t) || FP_VIDEO[e]) return { k: "video", mime: VIDEO_TYPES.has(t) ? t : FP_VIDEO[e] };
  if (e === "pdf" || t === "application/pdf") return { k: "pdf", mime: "application/pdf" };
  if (e === "md" || e === "markdown" || t === "text/markdown") return { k: "md" };
  if (e === "json" || t === "application/json") return { k: "json" };
  if (e === "csv" || e === "tsv" || t === "text/csv" || t === "text/tab-separated-values") return { k: "csv", tab: e === "tsv" || t === "text/tab-separated-values" };
  if (FP_CODE.has(e)) return { k: "code", ext: e };
  if (e === "txt" || e === "log" || e === "text" || t.startsWith("text/")) return { k: "text" };
  return null;
}
const fpCanPlay = (tag, mime) => { try { return !!document.createElement(tag).canPlayType(mime); } catch { return false; } };
// renderFiles hook: a preview element, or null for a plain download card
export function filePreview(s, f) {
  if (!prefs.chat.files || f.voice) return null;
  const kind = fpKind(f);
  if (!kind) return null;
  if (kind.k === "video") return prefs.chat.embeds && (VIDEO_TYPES.has(f.type) || fpCanPlay("video", kind.mime)) ? videoFile(s, f, () => fpUrl(s, f, kind.mime)) : null;
  if (kind.k === "audio") return fpCanPlay("audio", kind.mime) ? fpAudio(s, f, kind.mime) : null;
  if (kind.k === "pdf") return fpPdf(s, f);
  return fpText(s, f, kind);
}
async function fpBytes(s, f) {
  const b = await fileBytes(s, f);
  if (b.length > fileCap(f) + 1024) throw quietError("That file is bigger than Hive allows");
  return b;
}
const fpUrls = new Map(); // path|type -> Promise<blob: URL>, the type always one of ours
function fpUrl(s, f, mime, check = null) {
  const k = f.p + "|" + mime;
  if (!fpUrls.has(k)) {
    const job = fpBytes(s, f).then((b) => { if (check) check(b); return URL.createObjectURL(new Blob([b], { type: mime })); });
    job.catch(() => fpUrls.delete(k));
    fpUrls.set(k, job);
  }
  return fpUrls.get(k);
}
function fpHead(s, f, label) {
  return mkEl("div", { class: "fp-head" },
    mkEl("span", { class: "file-ico", "aria-hidden": "true", ico: label === "audio" ? "file-audio" : label === "PDF" ? "file-pdf" : "file-text" }),
    mkEl("span", { class: "file-txt" }, mkEl("b", { text: f.name, title: f.name }), mkEl("small", { text: fmtSize(f.size) + (label ? " · " + label : "") })),
    mkEl("button", { type: "button", class: "icon-btn fp-dl", title: "Download", "aria-label": "Download " + f.name, ico: "download", onclick: (e) => { e.stopPropagation(); downloadFile(s, f); } }));
}
// only one thing plays at a time: the other previews' players and a voice message
function fpOnly(el) {
  if (vNow && vNow.audio && !vNow.audio.paused) vNow.audio.pause();
  for (const m of document.querySelectorAll(".fp audio, .vid video")) if (m !== el && !m.paused) m.pause();
}

// ---- audio: ▶ decrypts it, then the browser's own compact player (never plays by itself)
function fpAudio(s, f, mime) {
  const key = "a:" + f.p;
  if (videoEls.has(key)) return videoEls.get(key); // the same <audio> after a redraw, so it keeps playing
  const box = mkEl("div", { class: "fp fp-audio", onclick: (e) => e.stopPropagation() });
  const media = mkEl("div", { class: "fp-media" });
  const start = mkEl("button", { type: "button", class: "fp-play", title: "Play (decrypts it first)", "aria-label": "Play " + f.name, ico: "play" });
  start.onclick = async (e) => {
    e.stopPropagation();
    start.disabled = true; start.textContent = "…";
    try {
      const a = mkEl("audio", { controls: true, preload: "metadata" });
      a.onplay = () => fpOnly(a);
      a.src = await fpUrl(s, f, mime);
      media.textContent = "";
      media.append(a);
      keepVideo(key, box);
      a.play().catch(() => {});
    } catch (err) { console.warn("file preview:", err && err.message); start.disabled = false; setIcon(start, "play"); toast(err && err.quiet ? err.message : "Couldn't load that audio file"); }
  };
  media.append(start, mkEl("span", { class: "fp-hint", text: "Play" }));
  box.append(fpHead(s, f, "audio"), media);
  return box;
}

// ---- PDF: decrypted on a click, checked, opened in a new tab (the browser's PDF viewer, not our page)
const fpIsPdf = (b) => b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d; // "%PDF-"
function fpPdf(s, f) {
  const box = mkEl("div", { class: "fp fp-pdf", onclick: (e) => e.stopPropagation() });
  const open = mkEl("button", { type: "button", class: "fp-open", text: "Open PDF ↗", title: "Decrypts it here and opens it in a new tab, in your browser's own PDF viewer" });
  open.onclick = async (e) => {
    e.stopPropagation();
    open.disabled = true; open.textContent = "Decrypting…";
    try {
      const url = await fpUrl(s, f, "application/pdf", (b) => { if (!fpIsPdf(b)) throw quietError("That file isn't really a PDF. Download it instead."); });
      const a = mkEl("a", { href: url, target: "_blank", rel: "noopener noreferrer", class: "fp-open", text: "Open PDF ↗" });
      open.replaceWith(a);
      a.click(); // a blocked pop-up leaves the link to click
    } catch (err) { open.disabled = false; open.textContent = "Open PDF ↗"; toast(err && err.quiet ? err.message : "Couldn't open that PDF"); }
  };
  box.append(fpHead(s, f, "PDF"), mkEl("div", { class: "fp-media" }, open));
  return box;
}

// ---- text-like files
const fpDone = new Map(); // path -> {text, cut} | {bin}: decoded, so a redraw draws it at once
const fpJobs = new Map(); // path -> Promise of the same
const fpOpen = new Set(); // paths opened with Show more (kept over redraws)
let fpIO = null;
const fpWaiting = new WeakMap();
// cb once el scrolls near the screen (elements dropped by a redraw before that never load)
function fpWatch(el, cb) {
  if (typeof IntersectionObserver === "undefined") return cb();
  if (!fpIO) fpIO = new IntersectionObserver((list) => {
    for (const x of list) {
      if (!x.isIntersecting && x.target.isConnected) continue;
      fpIO.unobserve(x.target);
      const go = fpWaiting.get(x.target);
      fpWaiting.delete(x.target);
      if (go && x.isIntersecting) go();
    }
  }, { rootMargin: "300px 0px" });
  fpWaiting.set(el, cb);
  setTimeout(() => { if (el.isConnected && fpWaiting.has(el)) fpIO.observe(el); }, 0); // once it is in the page (a timer: frames stop in a background tab)
}
export function fpDecode(b) {
  const head = b.subarray(0, 8192);
  let bad = 0;
  for (const x of head) if (x === 0) { bad = 1e9; break; } else if (x < 32 && x !== 9 && x !== 10 && x !== 13 && x !== 12 && x !== 27) bad++;
  if (bad > head.length * 0.05) return { bin: true };
  const cut = b.length > FP_TEXT;
  let text = new TextDecoder("utf-8").decode(cut ? b.subarray(0, FP_TEXT) : b); // not fatal: bad bytes become �
  if (cut) text = text.replace(/�+$/, ""); // a character cut in half
  return { text: text.replace(/^﻿/, "").replace(/\r\n?/g, "\n"), cut };
}
function fpLoad(s, f) {
  if (!fpJobs.has(f.p)) {
    const job = fpBytes(s, f).then((b) => {
      const r = fpDecode(b);
      fpDone.set(f.p, r);
      if (fpDone.size > 60) fpDone.delete(fpDone.keys().next().value);
      return r;
    });
    job.catch(() => fpJobs.delete(f.p));
    fpJobs.set(f.p, job);
    if (fpJobs.size > 100) fpJobs.delete(fpJobs.keys().next().value);
  }
  return fpJobs.get(f.p);
}
function fpText(s, f, kind) {
  const box = mkEl("div", { class: "fp fp-text fp-k-" + kind.k, onclick: (e) => e.stopPropagation() });
  const body = mkEl("div", { class: "fp-body" });
  box.append(fpHead(s, f, FP_LABEL[kind.k]), body);
  const done = fpDone.get(f.p);
  if (done) { fpFill(box, body, f, kind, done); return box; }
  const go = () => {
    body.textContent = "";
    body.append(mkEl("div", { class: "fp-wait", text: "Decrypting…" }));
    fpLoad(s, f).then((r) => fpFill(box, body, f, kind, r), (err) => {
      console.warn("file preview:", err && err.message);
      body.textContent = ""; body.style.minHeight = "";
      body.append(mkEl("div", { class: "fp-wait" }, "Couldn't load a preview. ", mkEl("button", { type: "button", class: "link-btn", text: "Try again", onclick: (e) => { e.stopPropagation(); go(); } })));
    });
  };
  if (f.size && f.size <= FP_AUTO) {
    body.style.minHeight = (Math.min(FP_FOLD, Math.max(1, Math.ceil(f.size / 60))) * 1.45 + 0.8).toFixed(2) + "em"; // about its folded size: less jumping
    body.append(mkEl("div", { class: "fp-wait", text: "…" }));
    fpWatch(box, go);
  } else {
    body.append(mkEl("button", { type: "button", class: "fp-show", text: `Show a preview (decrypts ${fmtSize(f.size)})`, onclick: (e) => { e.stopPropagation(); go(); } }));
  }
  return box;
}
function fpFill(box, body, f, kind, r) {
  const log = box.closest(".log"), atBottom = !!log && log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  body.textContent = ""; body.style.minHeight = "";
  if (r.bin) { body.append(mkEl("div", { class: "fp-wait", text: "This doesn't look like a text file, so there's no preview. Download it to open it." })); return; }
  const view = mkEl("div", { class: "fp-view" });
  const rows = fpRender(view, r.text, kind, r.cut);
  body.append(view);
  if (r.cut) body.append(mkEl("div", { class: "fp-note", text: `Only the first ${fmtSize(FP_TEXT)} is shown. Download the file for the rest.` }));
  if (rows > FP_FOLD) {
    const set = (on) => { view.classList.toggle("open", on); more.textContent = on ? "Show less" : "Show more"; more.setAttribute("aria-expanded", String(on)); };
    const more = mkEl("button", { type: "button", class: "link-btn fp-more", onclick: (e) => { e.stopPropagation(); const on = !fpOpen.has(f.p); if (on) fpOpen.add(f.p); else fpOpen.delete(f.p); set(on); } });
    view.classList.add("fold");
    body.append(more);
    set(fpOpen.has(f.p));
  }
  if (atBottom && log) log.scrollTop = log.scrollHeight;
}
// draws text into view as kind; returns about how many lines it takes (for the fold)
function fpRender(view, text, kind, cut) {
  if (kind.k === "csv") return fpTable(view, text, kind.tab);
  if (kind.k === "md" && text.length <= FP_MD) {
    const t = mkEl("div", { class: "text fp-md" });
    fillText(t, text, { md: prefs.chat.md }); // Hive's own formatter: elements and textContent only
    view.append(t);
    return text.split("\n").length;
  }
  if (kind.k === "json" && !cut) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch {} }
  const code = mkEl("code");
  if (!highlightInto(code, text, kind.k === "json" ? "json" : kind.ext)) code.textContent = text; // (syntax highlighting)
  view.append(mkEl("pre", { class: "fp-pre" }, code));
  return text.split("\n").length;
}
// a small table from CSV/TSV (quotes handled), FP_ROWS rows × FP_COLS columns at most
function fpTable(view, text, tab) {
  const first = text.split("\n", 1)[0];
  const d = tab ? "\t" : (first.split(";").length > first.split(",").length ? ";" : ",");
  const rows = [];
  let row = [], cell = "", q = false, i = 0;
  const push = () => { if (row.length < FP_COLS) row.push(cell.slice(0, 300)); cell = ""; };
  for (; i < text.length && rows.length <= FP_ROWS; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && !cell) q = true;
    else if (c === d) push();
    else if (c === "\n") { push(); rows.push(row); row = []; }
    else cell += c;
  }
  if (i >= text.length && (cell || row.length)) { push(); rows.push(row); }
  const more = i < text.length;
  const [head, ...rest] = rows.slice(0, FP_ROWS + 1);
  const cols = Math.max(0, ...rows.map((r) => r.length));
  const tr = (r, tag) => mkEl("tr", {}, Array.from({ length: cols }, (_, j) => mkEl(tag, { text: r[j] || "" })));
  const table = mkEl("table", { class: "fp-table" }, head ? mkEl("thead", {}, tr(head, "th")) : null, mkEl("tbody", {}, rest.map((r) => tr(r, "td"))));
  view.append(mkEl("div", { class: "fp-table-wrap" }, table));
  if (more) view.append(mkEl("div", { class: "fp-note", text: `The first ${FP_ROWS} rows. Download the file for the rest.` }));
  return rows.length * 1.3;
}
if (DEMO) window.hiveFp = { fpKind, fpDecode, fpTable, filePreview, fpDone, fpOpen, fpUrls }; // test handle
