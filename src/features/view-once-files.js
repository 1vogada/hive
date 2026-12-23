import { isImage, isVideo, VIDEO_TYPES } from "../shared/messages.js";
import { DEMO } from "../core/constants.js";
import { isTouch, store, toast } from "../core/helpers.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fileCap } from "../account/trusted.js";
import { nameOf } from "../server/rekey.js";
import { quietError } from "../server/role-picker.js";
import { otherName } from "../people/profiles.js";
import { closeViewer, viewerUp } from "../chat/files.js";
import { renderTray } from "../composer/attachments.js";
import { cur } from "../render/render.js";
import { fmtTime } from "../render/message.js";
import { sendEvent } from "../chat/actions.js";
import { curThread } from "../threads/rules.js";
import { sendThreadEvent } from "../threads/sending.js";
import { fmtTtl, nowSrv } from "./disappearing.js";
import { voCheck, voLeftText, voRedraw, voState } from "./view-once.js";
import { fileBytes } from "../chat/forwarding.js";
import { fpDecode, fpKind } from "./file-previews.js";
import { SP } from "./split.js";

// ---------- view-once attachments ("view once" on a picture, video or text file) ----------
// The attach tray has a "1 View once" toggle (off by default, per message: it resets once the tray is empty).
// On, the message carries its files in vf instead of f: {k:"msg", t, vf: [the same file meta as f], exp}. Older
// apps don't know vf and show only the text (a message without text doesn't show there at all). Everything that
// reads m.files (inline images, the image viewer's ⤓ Save, right-click Save, file previews, search by file name,
// forwarding, export, plugins, embeds, the MCP's attachments) never sees these files; snippet() says
// "📷 Photo · view once" (notifications, reply lines, the DM list, pins, the inbox).
// Receivers get a placeholder card (nothing is downloaded before the click). A click decrypts the file into memory
// (fileBytes, no cache) and shows it full-screen (#viewer, so Esc and the motion work) without Save, copy, drag or a
// context menu; its blob: URL is revoked when it closes. Once it is on screen, my app posts a signed
// {k:"seen", ids: [id], exp, o: 1} ("opened") row in its room (older apps take it for a view-once mode "seen" row,
// which only matters for messages they can't show anyway) and keeps "server id|message id" in this browser
// (hive-vof-opened), so a failed send or a reload can't open it twice. Closing the viewer leaves an "Opened" card.
// The sender can't open it again and sees who has opened it (vofLine, under the card).
// Who has to open it: view-once mode's rule (voNeed) minus bots, which can't (the MCP refuses these files).
// When it goes, on view-once mode's machinery (m.vo = {grace: VOF_GRACE, max, vof: true}; box.openBy, not seenBy):
//   VOF_GRACE after the last one opened it: the sender's app and the last opener's app ask hive_expire_early
//     (voAsk, setup-viewonce.sql) to bring the rows' expires_at forward; hive_sweep deletes them.
//   at the latest VOF_MAX after it was sent: exp in the payload = expires_at (setup-disappearing.sql). 7 days: the
//     longest /disappear and view-once mode's longer fallback, enough for someone away for a week. A channel timer,
//     the composer's ⏱ or view-once mode's 1-day fallback win when they are earlier. Receivers cap it at that too.
// Without setup-disappearing.sql the row has no expires_at: every app hides it on time, the row stays. Without
// setup-viewonce.sql it is hidden on time and its rows are deleted at the 7-day fallback. The encrypted file stays
// in the storage bucket either way (the public key can only add files, setup-storage.sql); once the row is gone,
// nobody without a copy of the message has its path and iv. Not in open (unencrypted) channels: anyone with the
// app's public key can read those rows and files. Screenshots can't be stopped and a modified app can keep a copy:
// the toggle's and the card's tooltips say so.
const VOF_GRACE = 30;              // gone for everyone this long after the last one opened it
const VOF_MAX = 7 * 86400;         // at the latest: 7 days after it was sent
const VOF_KEY = "hive-vof-opened"; // this browser: "server id|message id" of what I opened
const VOF_LIMITS = "Screenshots and photos of the screen can't be stopped, and a modified Hive app could keep a copy.";
// demo mode only: localStorage hive-demo-vof-max = seconds, a shorter fallback for trying it out
export const vofMax = () => { const d = DEMO ? Number(store.get("hive-demo-vof-max")) : 0; return d > 0 ? Math.min(d, VOF_MAX) : VOF_MAX; };
// what the viewer can show: img | video | text, or null
function vofKind(f) {
  if (!f || f.voice) return null;
  if (isImage(f)) return "img";
  const k = fpKind(f);
  if (isVideo(f) || (k && k.k === "video")) return "video";
  return k && ["text", "md", "json", "csv", "code"].includes(k.k) ? "text" : null;
}
function vofLabel(list) {
  const kinds = list.map(vofKind), n = list.length;
  if (n === 1) return kinds[0] === "img" ? "Photo" : kinds[0] === "video" ? "Video" : "File";
  return kinds.every((k) => k === "img") ? n + " photos" : kinds.every((k) => k === "video") ? n + " videos" : n + " files";
}
export const vofSnippet = (m) => (m.vf.every(isImage) ? "📷 " : m.vf.every((f) => vofKind(f) === "video") ? "🎬 " : "📎 ") + vofLabel(m.vf) + " · view once";
const vofOpenedHere = (s, m) => store.json(VOF_KEY, []).includes(s.id + "|" + m.id);
function vofKeep(s, m) {
  const k = s.id + "|" + m.id, l = store.json(VOF_KEY, []).filter((x) => x !== k);
  l.push(k);
  store.set(VOF_KEY, JSON.stringify(l.slice(-500)));
}
// have I opened it (on any of my devices: my opened row; or in this browser)
const vofOpened = (s, box, m) => m.s !== s.me && (!!voState(s, box, m).mine || vofOpenedHere(s, m));

// --- in: handleRowInner / handleThreadRow, right after the msg is built
export function vofMsg(s, msg, vf) {
  if (!vf.length) return;
  msg.vf = vf;
  s.vofAny = true; // voRecheck: roster changes count
  const max = Math.min(vofMax(), msg.vo ? msg.vo.max : Infinity); // view-once mode's fallback when it is shorter
  msg.vo = { grace: VOF_GRACE, max, vof: true };
  const cap = (Date.parse(msg.at) || nowSrv()) + max * 1000;
  if (!msg.exp || msg.exp > cap) msg.exp = msg.exp0 = cap;
}

// --- out: the composers (payload.vo1 until the upload, then the files go to vf: vofMove in deliverLocal)
export function vofOut(s, chId, list, payload) {
  if (!list.vo1 || !list.length) return;
  const c = s.channels.get(chId), bad = list.find((a) => !vofKind(a));
  if (c && c.plain) throw quietError("View once isn't available in open (unencrypted) channels");
  if (payload.at) throw quietError("A view-once attachment can't be sent later");
  if (bad) throw quietError(`View once works for pictures, videos and text files, not ${bad.name}`);
  payload.vo1 = true; // outExp: exp = at the latest 7 days from now
}
export function vofMove(p) { if (p.vo1) { p.vf = p.f; delete p.f; delete p.vo1; } }

// --- the toggle, first in the attach tray (renderTray's hook)
export function vofTray(tray, list) {
  tray.classList.remove("vof-on");
  if (!list.length) { list.vo1 = false; return; }
  const sp = tray.id === "splitTray", s = sp ? S.servers.get(SP.sid) : cur(), t = tray.id === "tTray" ? curThread() : null, chId = sp ? SP.chId : t ? t.chId : s && s.current;
  const c = s && chId ? s.channels.get(chId) : null, bad = list.find((a) => !vofKind(a));
  const why = c && c.plain ? "View once isn't available in open (unencrypted) channels: anyone with the app's public key can read them."
    : bad ? `View once works for pictures, videos and text files, not ${bad.name}.` : "";
  if (why) list.vo1 = false;
  const on = !!list.vo1;
  tray.classList.toggle("vof-on", on);
  const b = mkEl("button", { type: "button", class: "vof-tog" + (on ? " on" : ""), "aria-pressed": on ? "true" : "false", "aria-disabled": why ? "true" : null,
    title: why || (on ? "View once is on: each person can open it one time, it's gone for them when they close it, and for everyone once all have opened it (at the latest after 7 days). "
      : "View once: each person can open it one time only. ") + (why ? "" : VOF_LIMITS) },
    mkEl("span", { class: "vof-one", "aria-hidden": "true", text: "1" }), mkEl("span", { class: "vof-tog-txt", text: on ? "View once: on" : "View once" }));
  b.onclick = () => { if (why) return toast(why); list.vo1 = !list.vo1; renderTray(tray, list); };
  tray.prepend(b);
}

// --- the card in the message (appendMessage's hook) and the line under it (voLine's hook)
export function vofCard(s, box, m, body) {
  const mine = m.s === s.me, opened = vofOpened(s, box, m), what = vofLabel(m.vf), can = !mine && !opened;
  const b = mkEl("button", { type: "button", class: "vof-card" + (opened ? " opened" : "") + (mine ? " mine" : ""), "aria-disabled": can ? null : "true",
    "aria-label": opened ? `Opened: ${what}, view once` : `${what}, view once` + (can ? ": open it" : ""),
    title: (can ? "Opens full-screen. Once you close it, it's gone for you. " : mine ? "You can't open your own view-once attachment after sending it. " : "") + VOF_LIMITS },
    mkEl("span", { class: "vof-ico", "aria-hidden": "true" }, icon(m.vf.every(isImage) ? "image" : "file"), mkEl("span", { class: "vof-one", text: "1" })),
    mkEl("span", { class: "file-txt" },
      mkEl("b", { text: opened ? "Opened" : what + " · view once" }),
      mkEl("small", { text: opened ? what + " · view once" : mine ? "View once · you can't open it again" : `${isTouch ? "Tap" : "Click"} to open · gone for you once you close it` })));
  if (can) b.onclick = (e) => { e.stopPropagation(); vofOpen(s, box, m); };
  body.append(mkEl("div", { class: "files vof-files" }, b));
}
export function vofLine(s, box, m) {
  const st = voState(s, box, m), mine = m.s === s.me, nm = (u) => (u === s.me ? "you" : otherName(u, nameOf(s, u)));
  const done = st.need.filter((u) => st.by.has(u)), wait = st.need.filter((u) => !st.by.has(u));
  const list = (l) => (l.length <= 3 ? l.map(nm).join(", ") : `${l.length} people`);
  let text;
  if (st.all) text = "Opened by everyone · disappears in ";
  else if (!mine) text = "View once · gone for everyone once all have opened it, at the latest in ";
  else if (!st.need.length) text = "Nobody else can open it yet · gone at the latest in ";
  else if (done.length) text = `Opened by ${list(done)} · waiting for ${list(wait)} · gone at the latest in `;
  else text = "Not opened yet · gone at the latest in ";
  const left = mkEl("span", { class: "vo-left" });
  left.dataset.exp = String(m.exp || 0);
  const el = mkEl("div", { class: "vostat vofstat" + (st.all ? " due" : "") }, mkEl("span", { class: "vo-ico", ico: "eye" }), mkEl("span", { text: " " + text }), left);
  const when = (u) => nm(u) + " " + fmtTime(new Date(st.by.get(u) - CLOCK.off));
  el.title = [`View once: gone ${fmtTtl(VOF_GRACE)} after everyone who can see this channel has opened it, at the latest ${fmtTtl(m.vo.max)} after it was sent.`,
    mine && done.length && "Opened by " + done.map(when).join(", "), mine && wait.length && "Not opened yet by " + wait.map(nm).join(", ")].filter(Boolean).join("\n");
  voLeftText(left);
  return el;
}

// --- opening it: full-screen, one time
function vofMarkOpened(s, box, m, t) {
  vofKeep(s, m);
  box.openBy ||= new Map();
  let by = box.openBy.get(m.id);
  if (!by) box.openBy.set(m.id, (by = new Map()));
  if (!by.has(s.me)) by.set(s.me, nowSrv());
  voCheck(s, box, m); // the last one to open it: the database is asked to delete it soon (voAsk)
  const body = { k: "seen", ids: [Number(m.id)], exp: m.exp0, o: 1 };
  (t ? sendThreadEvent(s, t, body) : sendEvent(s, m.vch, body)).catch((e) => console.warn("couldn't send the opened row:", (e && e.message) || e));
}
async function vofLoad(s, f) {
  const kind = vofKind(f), b = await fileBytes(s, f);
  if (b.length > fileCap(f) + 1024) throw quietError("That file is bigger than Hive allows");
  if (kind === "img") return { url: URL.createObjectURL(new Blob([b], { type: f.type })) };
  if (kind === "video") return { url: URL.createObjectURL(new Blob([b], { type: VIDEO_TYPES.has(f.type) ? f.type : fpKind(f).mime })), video: true };
  if (kind === "text") { const r = fpDecode(b); return r.bin ? { none: "This file doesn't look like text, so it can't be shown." } : { text: r.text, cut: r.cut }; }
  return { none: "This kind of file can't be shown in the view-once viewer." };
}
function vofOpen(s, box, m) {
  if (m.s === s.me || m.local || vofOpened(s, box, m)) return;
  closeViewer();
  const files = m.vf.slice(), got = [], t = m.th && s.thr ? s.thr.byId.get(m.th) || null : null;
  let i = 0, marked = 0; // marked: since when it is on the screen, and so counts as opened
  const stage = mkEl("div", { class: "vof-stage" });
  const what = mkEl("span", { class: "vof-what" });
  const step = (d) => mkEl("button", { type: "button", "aria-label": d < 0 ? "Previous" : "Next", text: d < 0 ? "‹" : "›", onclick: (e) => { e.stopPropagation(); show(i + d); } });
  const x = mkEl("button", { type: "button", "aria-label": "Close", ico: "x", onclick: (e) => { e.stopPropagation(); closeViewer(); } });
  const bar = mkEl("div", { class: "viewer-bar" }, what, files.length > 1 && step(-1), files.length > 1 && step(1), x);
  const note = mkEl("div", { class: "vof-note", id: "vofNote", text: "View once: gone for you when you close this. " + VOF_LIMITS });
  const v = mkEl("div", { class: "viewer vof-viewer", "aria-describedby": "vofNote" }, stage, bar, note);
  const no = (e) => e.preventDefault(); // no context menu (Save image as…), dragging out, copying or selecting
  for (const ev of ["contextmenu", "dragstart", "copy", "cut", "selectstart"]) v.addEventListener(ev, no);
  // a click beside it closes it. Not one on it (a picture takes no clicks itself: css/view-once.css), nor in the first second: that one
  // was still for the card, and what is closed is gone
  v.onclick = (e) => {
    if (e.target !== v && e.target !== stage) return;
    const r = marked && stage.firstChild && stage.firstChild.getBoundingClientRect();
    if (r && (performance.now() - marked < 1000 || (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom))) return;
    closeViewer();
  };
  const keys = (e) => { if (files.length > 1 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); show(i + (e.key === "ArrowLeft" ? -1 : 1)); } };
  document.addEventListener("keydown", keys);
  v.vofDone = () => { // closeViewer: forget the file, then the card says "Opened"
    document.removeEventListener("keydown", keys);
    for (const g of got) if (g && g.url) URL.revokeObjectURL(g.url);
    got.length = 0;
    stage.textContent = "";
    if (marked) voRedraw(s, box, t);
  };
  const wait = (text, bad) => { stage.textContent = ""; stage.append(mkEl("div", { class: "vof-wait", role: bad ? "alert" : null, text })); };
  async function show(k) {
    const me = (i = (k + files.length) % files.length);
    what.textContent = vofLabel(files) + " · view once" + (files.length > 1 ? ` · ${me + 1} / ${files.length}` : "");
    let g = got[me];
    if (!g) {
      wait("Opening…");
      try { g = await vofLoad(s, files[me]); }
      catch (e) { console.warn("view-once attachment:", (e && e.message) || e); if (v.vofDone && i === me) wait("Couldn't open it. Close this and try again.", true); return; }
      if (!v.vofDone) { if (g.url) URL.revokeObjectURL(g.url); return; } // closed meanwhile
      got[me] = g;
    }
    if (i !== me) return;
    if (!marked) { marked = performance.now(); vofMarkOpened(s, box, m, t); }
    stage.textContent = "";
    if (g.video) stage.append(mkEl("video", { src: g.url, controls: true, playsInline: true, disablePictureInPicture: true, controlsList: "nodownload noplaybackrate noremoteplayback", preload: "metadata" }));
    else if (g.url) { const img = mkEl("img", { src: g.url, alt: "View-once photo" }); img.draggable = false; stage.append(img); }
    else if (g.text != null) stage.append(mkEl("pre", { class: "vof-text", tabindex: "0", text: g.text + (g.cut ? "\n…" : "") })); // (the keys scroll it)
    else wait(g.none);
  }
  viewerUp(v, vofLabel(files) + ", view once");
  show(0);
}
if (DEMO) window.hiveVof = { vofKind, vofMax, vofOpened, VOF_KEY };
