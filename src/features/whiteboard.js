import { clean } from "../shared/basics.js";
import { isBotIn, P, permsIn } from "../shared/governance.js";
import { b64u, rand, toast, unb64u } from "../core/helpers.js";
import { aesKey, CAN_ZIP, seal, sha256hex, unseal } from "../core/crypto.js";
import { CLOCK, presenceSigOk, signEvent } from "../core/identity.js";
import { S } from "../core/state.js";
import { iCan } from "../server/governance.js";
import { lastSent, slowLeft } from "../server/legacy-claim.js";
import { fmtLeft } from "../server/role-picker.js";
import { mkEl } from "../server/settings-dialog.js";
import { lastSentThread, threadSlowLeft } from "../channels/slowmode.js";
import { dispName } from "../people/profiles.js";
import { markSeen } from "../chat/read-markers.js";
import { confirmBox } from "../ui/dialogs.js";
import { ensureName } from "../chat/flows.js";
import { canPostInThread } from "../threads/rules.js";
import { sendOptimistic } from "../chat/delivery.js";
import { cfDialog } from "../settings/prefs.js";
import { voiceTarget } from "./voice.js";
import { dmBlockNote } from "../dm/direct.js";
import { cmpButton } from "../composer/extra-buttons.js";
import { DRAW_COLS, edDraw, strokePath } from "../composer/image-editor.js";

// ---------- shared whiteboard ----------
// A message with a board on it: wb: {id, k} in its (signed, encrypted) payload. k is a random key only this board has, so
// whoever can read the message can open the board. People who have it open draw together live; nothing of it is stored:
// it lives in the tabs that opened it (and their sessionStorage, for a reload) until those are closed. "Post as a picture"
// keeps it.
// The wire: a realtime channel of its own per board (conn.board), so only the people on it get the strokes. Each packet is
// an event signed like a row ("room" "wb:<id>", core/identity.js), sealed with k. Events (x):
//   {e: "op", i, z, g, c, w, p, t}  a finished stroke, arrow, box, text or a rub-out (which is white paint). i: its id,
//                                   z: its place in the pile, p: [x, y, x, y…] on a board of 1600 × 1000
//   {e: "rm", i}                    undo: only counts from the one who drew it
//   {e: "clr", z}                   everything up to z is gone
// those three are kept, and the board is just the set of them: whatever order they come in, everyone ends up the same.
//   {e: "part", i, g, c, w, p}      points of a stroke being drawn, a preview until its "op" comes
//   {e: "hi", h, v}                 every few seconds: which set I have (wbSum), v: looking at it. A different sum: whoever
//                                   sees it first sends theirs, as {e: "st", l: [the signed events]}
// Whoever may not send in the channel can look but not draw: their events are dropped by everyone else (wbMay).
const WB_W = 1600, WB_H = 1000, WB_EV = 4000, WB_PTS = 600, WB_SIZES = [4, 9, 22], WB_TICK = 130, WB_HI = 8000, WB_KEEP = 30 * 60e3;
const WB_TOOLS = [["pen", "Draw", "edit"], ["rub", "Rub out", "eraser"], ["arrow", "Arrow", "arrow"], ["box", "Box", "square"], ["text", "Text", "text"]];
const WBS = new Map(); // board id → the board, for as long as this tab is open
let wbOpenNow = null, wbTool = "pen", wbCol = 7, wbSize = 1;

export function cleanWb(o) {
  return o && typeof o === "object" && /^[A-Za-z0-9_-]{16}$/.test(o.id || "") && /^[A-Za-z0-9_-]{43}$/.test(o.k || "") ? { id: o.id, k: o.k } : null;
}
const wbInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
const wbPts = (p, min, max) => Array.isArray(p) && p.length % 2 === 0 && p.length >= min && p.length <= max && p.every((n) => wbInt(n, -400, 2000));
const wbId = (i) => typeof i === "string" && /^[A-Za-z0-9_-]{6,16}$/.test(i);
// an event as it may be kept and drawn, or null
function cleanWbEvent(x) {
  if (!x || typeof x !== "object") return null;
  if (x.e === "rm") return wbId(x.i) ? { e: "rm", i: x.i } : null;
  if (x.e === "clr") return wbInt(x.z, 0, 1e9) ? { e: "clr", z: x.z } : null;
  if (x.e !== "op" && x.e !== "part") return null;
  if (!wbId(x.i) || !wbInt(x.c, 0, DRAW_COLS.length - 1) || !wbInt(x.w, 0, WB_SIZES.length - 1)) return null;
  const line = x.g === "pen" || x.g === "rub", o = { e: x.e, i: x.i, g: x.g, c: x.c, w: x.w };
  if (line ? !wbPts(x.p, 2, WB_PTS * 2) : x.g === "text" ? !wbPts(x.p, 2, 2) : !((x.g === "arrow" || x.g === "box") && wbPts(x.p, 4, 4))) return null;
  o.p = x.p;
  if (x.e === "part") return line ? o : null;
  if (!wbInt(x.z, 0, 1e9)) return null;
  o.z = x.z;
  if (x.g === "text") { o.t = clean(x.t, 120); if (!o.t) return null; }
  return o;
}
// may uid draw there, now? As for sending a message (bots: no)
function wbMay(b, uid) {
  const s = b.s;
  if (!s.channels.has(b.chId) || !s.g || isBotIn(s.g, uid)) return false;
  const need = P.VIEW_CHANNEL | P.SEND;
  if ((permsIn(s.g, uid, b.chId, Date.now() + CLOCK.off) & need) !== need) return false;
  const r = s.g.secured && s.g.roster.get(uid);
  return !r || !r.left;
}
// which events a board has, as a number: the same set gives the same sum
const wbHash = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return h >>> 0; };

// ---- a board: its events and what they come to
function wbBoard(s, chId, wb) {
  let b = WBS.get(wb.id);
  if (b) return b;
  b = { id: wb.id, s, chId, room: "wb:" + wb.id, ev: new Map(), ops: new Map(), rm: new Set(), pre: new Set(), clr: 0, z: 0, sum: 0, parts: new Map(), here: new Map(), told: new Map(), undone: [], conn: null, live: false, q: Promise.resolve(), out: [], view: null };
  b.key = aesKey(unb64u(wb.k));
  WBS.set(wb.id, b);
  for (const body of wbLoad(b)) b.q = b.q.then(() => wbTake(b, body, true)).catch(() => {});
  return b;
}
const wbGone = (b, o) => o.z <= b.clr || b.rm.has(o.i + "|" + o.u);
const wbShown = (b) => [...b.ops.values()].filter((o) => !wbGone(b, o)).sort((x, y) => x.z - y.z || (x.i < y.i ? -1 : 1));
// a signed event: checked, kept, drawn. old: from someone's copy (any age), else it has to be fresh
async function wbTake(b, body, old = false) {
  const x = cleanWbEvent(body && body.x);
  if (!x || body.k !== "wb" || typeof body.sig !== "string" || b.ev.has(body.sig)) return;
  const now = Date.now() + CLOCK.off;
  if (!(typeof body.ts === "number" && body.ts < now + 10 * 60e3)) return;
  const v = body.s === b.s.me && body.own === b ? { ok: true } : await presenceSigOk(b.s.id, body, old ? body.ts : now, null, b.room);
  if (!v.ok || !wbMay(b, body.s)) return;
  if (x.e === "part") return wbPart(b, x, body);
  if (b.ev.has(body.sig) || b.ev.size >= WB_EV) return;
  const pre = x.e === "op" && b.pre.delete(x.i); // mine, on screen already
  if (x.e === "op" && b.ops.has(x.i) && !pre) return;
  b.ev.set(body.sig, body);
  b.sum = (b.sum + wbHash(body.sig)) >>> 0;
  b.dirty = true;
  if (x.e === "rm") { b.rm.add(x.i + "|" + body.s); const o = b.ops.get(x.i); if (o && o.u === body.s) wbRedraw(b); return; }
  if (x.e === "clr") { if (x.z > b.clr) { b.clr = x.z; b.z = Math.max(b.z, x.z); wbRedraw(b); if (b.view && body.s !== b.s.me && !old) toast(`${dispName(b.s, body.s, body.n)} cleared the board`); } return; }
  const o = { ...x, u: body.s }, top = o.z > b.z;
  b.ops.set(o.i, o);
  b.parts.delete(o.i);
  b.z = Math.max(b.z, o.z);
  if (pre || wbGone(b, o)) return;
  if (top && b.view) { b.view.add(o); } else wbRedraw(b);
}
function wbRedraw(b) { if (b.view) b.view.redraw(); }
// somebody's stroke while they draw it
function wbPart(b, x, body) {
  if (b.ops.has(x.i)) return;
  let p = b.parts.get(x.i);
  if (!p) { if (b.parts.size > 60) return; b.parts.set(x.i, p = { ...x, p: [], u: body.s }); }
  if (p.u !== body.s || p.p.length + x.p.length > WB_PTS * 2) return;
  p.p = p.p.concat(x.p); p.at = Date.now(); p.n = dispName(b.s, body.s, body.n);
  if (b.view) b.view.draw();
}

// ---- the wire
async function wbSay(b, x, keep) {
  const body = await signEvent(b.s, b.room, { k: "wb", n: S.name || "someone", x });
  if (keep) { b.ev.has(body.sig) || await wbTake(b, Object.defineProperty(body, "own", { value: b })); }
  if (!b.conn) return;
  const r = await seal(await b.key, b.room, body, CAN_ZIP);
  if (!b.conn.send(r.iv, r.ct) && keep) b.told.clear(); // no connection: the next "hi" shows the difference
}
const wbHi = (b) => wbSay(b, { e: "hi", h: b.sum, v: b.view ? 1 : 0 }).catch((e) => console.error(e));
async function wbJoin(b) {
  clearTimeout(b.leaveT);
  if (b.conn) return;
  const topic = (await sha256hex("hive-wb|" + b.id)).slice(0, 32);
  if (b.conn || !S.servers.has(b.s.id)) return;
  b.conn = b.s.conn.board(topic, (p) => { b.q = b.q.then(() => wbIn(b, p)).catch(() => {}); }, (live) => { b.live = live; if (b.view) b.view.people(); if (live) wbHi(b); });
}
function wbLeave(b) { if (b.conn) b.conn.close(); b.conn = null; b.live = false; b.here.clear(); }
async function wbIn(b, p) {
  if (!p || typeof p.iv !== "string" || typeof p.ct !== "string" || p.ct.length > 200000) return;
  const body = await unseal(await b.key, b.room, p.iv, p.ct), x = body && body.x;
  if (!x || body.k !== "wb") return;
  if (x.e !== "hi" && x.e !== "st") return wbTake(b, body);
  if (!(await presenceSigOk(b.s.id, body, Date.now() + CLOCK.off, null, b.room)).ok) return;
  if (x.e === "st") {
    b.gotAt = Date.now();
    if (Array.isArray(x.l)) for (const e of x.l.slice(0, 500)) await wbTake(b, e, true);
    return;
  }
  if (!wbInt(x.h, 0, 2 ** 32)) return;
  if (body.s !== b.s.me) {
    const known = b.here.has(body.s);
    if (x.v === 1) b.here.set(body.s, { n: dispName(b.s, body.s, body.n), at: Date.now() }); else b.here.delete(body.s);
    if (b.view && known !== (x.v === 1)) { b.view.people(); if (!known) wbHi(b); } // new here: they see me too
  }
  if (x.h === b.sum || !b.ev.size) return;
  // they have another set: my copy, after a moment, unless somebody else's was quicker. At most twice a minute for the
  // same sum (an event only one of us accepts would go back and forth for ever)
  const at = Date.now(), tk = `${body.s}|${x.h}|${b.sum}|${Math.floor(at / 60e3)}`, n = b.told.get(tk) || 0;
  if (n >= 2 || b.sending) return;
  b.sending = true;
  setTimeout(async () => {
    try {
      if ((b.gotAt || 0) > at) return; // (what they still miss shows at the next "hi")
      if (b.told.size > 200) b.told.clear();
      b.told.set(tk, n + 1);
      let part = [], size = 0;
      const all = [...b.ev.values()], go = async () => { if (part.length) { await wbSay(b, { e: "st", l: part }); await new Promise((r) => setTimeout(r, 120)); } part = []; size = 0; };
      for (const e of all) { const l = JSON.stringify(e).length; if (size + l > 40000) await go(); part.push(e); size += l; }
      await go();
    } catch (e) { console.error(e); } finally { b.sending = false; }
  }, 80 + Math.random() * 500);
}
// a reload of the tab keeps the boards it had
const wbKey = (b) => "hive-wb-" + b.id;
function wbLoad(b) { try { const l = JSON.parse(sessionStorage.getItem(wbKey(b)) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } }
function wbSave(b) {
  if (!b.dirty) return;
  b.dirty = false;
  try { const t = JSON.stringify([...b.ev.values()]); if (t.length < 1500000) sessionStorage.setItem(wbKey(b), t); } catch {}
}
// a reset, or another account on this device (account/resets.js)
export function wbWipe() { try { for (const k of Object.keys(sessionStorage)) if (k.startsWith("hive-wb-")) sessionStorage.removeItem(k); } catch {} }

// ---- starting one, and the card
export async function wbStart(k) {
  const tgt = voiceTarget(k);
  if (!tgt) return toast("You can't draw here");
  if (!(await ensureName())) return;
  const { s, chId, t } = tgt, wait = t ? threadSlowLeft(s, t) : slowLeft(s, chId);
  if (wait) return toast(`Slowmode: you can send again in ${fmtLeft(wait)}`);
  const wb = { id: b64u(crypto.getRandomValues(new Uint8Array(12))), k: b64u(crypto.getRandomValues(new Uint8Array(32))) };
  try { sendOptimistic(s, t ? { t } : { chId }, { k: "msg", t: "🎨 Whiteboard", wb }); }
  catch (e) { if (!e || !e.quiet) console.error(e); return toast(e && e.quiet ? e.message : "Couldn't start a whiteboard"); }
  if (t) lastSentThread.set(t.id, Date.now()); else { lastSent.set(chId, Date.now()); markSeen(s, chId); }
  wbOpen(s, chId, t, wb);
}
// renderMsgExtras' hook: the card instead of the text
export function renderWb(s, m, wb, body, text) {
  if (text) text.classList.add("wb-title");
  const t = m.th && s.thr ? s.thr.byId.get(m.th) || null : null, chId = t ? t.chId : m.vch || (m.send && m.send.where.chId);
  body.append(mkEl("div", { class: "wb-card" }, mkEl("span", { class: "wb-ico", ico: "easel" }),
    mkEl("div", { class: "wb-info" }, mkEl("b", { text: "Draw together" }), mkEl("span", { class: "muted", text: "Everyone here can join in. Post it as a picture to keep it: it's gone when nobody has it open in Hive anymore" })),
    mkEl("button", { type: "button", class: "primary", text: "Open", onclick: (e) => { e.stopPropagation(); wbOpen(s, chId, t, wb); } })));
}

// ---- the window
function wbOpen(s, chId, t, wb) {
  if (wbOpenNow) return;
  const b = wbBoard(s, chId, wb), can = wbMay(b, s.me) && !(s.dm && dmBlockNote(s));
  const dlg = cfDialog("dlgWb");
  dlg.classList.add("ed-dlg", "wb-dlg");
  const rs = Math.min(2, Math.max(1, Math.ceil(devicePixelRatio || 1)));
  const done = document.createElement("canvas"); done.width = WB_W * rs; done.height = WB_H * rs;
  const cv = mkEl("canvas", { class: "ed-cv", tabindex: "0", "aria-label": "The whiteboard" }), stage = mkEl("div", { class: "ed-stage wb-stage" }, cv);
  const tools = mkEl("div", { class: "ed-bar", role: "toolbar", "aria-label": "Tools" }), who = mkEl("div", { class: "wb-who muted", role: "status" });
  let scale = 1, raf = 0, all = true, drag = null, sentN = 0, posting = false;
  const g0 = done.getContext("2d");
  const paintOp = (g, o) => {
    const w = WB_SIZES[o.w], col = DRAW_COLS[o.c], p = o.p;
    if (o.g === "pen" || o.g === "rub") { const pts = []; for (let i = 0; i < p.length; i += 2) pts.push({ x: p[i], y: p[i + 1] }); strokePath(g, pts, o.g === "rub" ? "#ffffff" : col, o.g === "rub" ? w * 4 + 10 : w); }
    else edDraw(g, o.g === "text" ? { k: "text", t: o.t, x: p[0], y: p[1], px: [28, 44, 80][o.w], col } : { k: o.g, a: { x: p[0], y: p[1] }, b: { x: p[2], y: p[3] }, col, w });
  };
  function paint() {
    raf = 0;
    g0.setTransform(rs, 0, 0, rs, 0, 0);
    if (all) { all = false; g0.fillStyle = "#ffffff"; g0.fillRect(0, 0, WB_W, WB_H); for (const o of wbShown(b)) paintOp(g0, o); }
    const g = cv.getContext("2d"), z = cv.width / WB_W, now = Date.now();
    g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingQuality = "high"; g.drawImage(done, 0, 0, cv.width, cv.height);
    g.setTransform(z, 0, 0, z, 0, 0);
    for (const [i, p] of b.parts) {
      if (now - p.at > 12000) { b.parts.delete(i); continue; } // they went before it was finished
      paintOp(g, p);
      const x = p.p[p.p.length - 2], y = p.p[p.p.length - 1], px = 13 / scale;
      g.font = `600 ${px}px system-ui, sans-serif`; g.textBaseline = "middle";
      const tw = g.measureText(p.n).width;
      g.fillStyle = "rgba(20,20,20,.8)"; g.beginPath(); g.roundRect(x + px, y - px * 1.9, tw + px, px * 1.6, px * 0.5); g.fill();
      g.fillStyle = "#fff"; g.fillText(p.n, x + px * 1.5, y - px * 1.1);
    }
    if (drag) paintOp(g, drag.o);
  }
  const draw = () => { if (!raf) raf = requestAnimationFrame(paint); };
  const fit = () => {
    const w = stage.clientWidth - 8, h = stage.clientHeight - 8;
    if (w < 20 || h < 20) return;
    scale = Math.min(w / WB_W, h / WB_H);
    const dpr = Math.min(3, devicePixelRatio || 1);
    cv.style.width = WB_W * scale + "px"; cv.style.height = WB_H * scale + "px";
    cv.width = Math.round(WB_W * scale * dpr); cv.height = Math.round(WB_H * scale * dpr);
    draw();
  };
  b.view = {
    add: (o) => { if (!all) { g0.setTransform(rs, 0, 0, rs, 0, 0); paintOp(g0, o); } draw(); },
    redraw: () => { all = true; draw(); bar(); }, draw,
    people: () => {
      const l = [...b.here.values()].map((x) => x.n);
      who.textContent = (!b.live ? "Connecting… · " : "") + (l.length ? "Here with you: " + l.slice(0, 6).join(", ") + (l.length > 6 ? ` and ${l.length - 6} more` : "") : "Only you are here right now") + (can ? "" : " · You can look, not draw");
    },
  };
  // --- drawing
  const say = (x, keep) => wbSay(b, x, keep).catch((e) => console.error(e));
  const put = (o) => {
    if (b.ev.size >= WB_EV - 5) return toast("The board is full. Post it as a picture and start a new one");
    const x = { e: "op", ...o, i: o.i || rand(6), z: b.z + 1 };
    b.z = x.z; // (the next one goes on top of it, even before this one is signed)
    b.undone.length = 0;
    b.pre.add(x.i); b.ops.set(x.i, { ...x, u: s.me }); // on screen at once; wbTake keeps it once it is signed
    if (b.view) b.view.add(x);
    say(x, true).then(bar);
  };
  const mine = () => wbShown(b).findLast((x) => x.u === s.me);
  const undo = () => { const o = mine(); if (o) { b.rm.add(o.i + "|" + s.me); b.undone.push(o); b.view.redraw(); say({ e: "rm", i: o.i }, true); } };
  const redo = () => { const o = b.undone.pop(), l = b.undone.slice(); if (o) { put({ g: o.g, c: o.c, w: o.w, p: o.p, ...(o.t ? { t: o.t } : {}) }); b.undone = l; bar(); } };
  const at = (e) => { const r = cv.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / scale), Math.round((e.clientY - r.top) / scale)].map((n) => Math.max(-400, Math.min(2000, n))); };
  // the points of my stroke so far, to the others (every WB_TICK ms)
  // (the free Supabase plan takes 100 realtime messages a second for the whole Hive, and one to n people counts as n + 1:
  // the more people here, the further apart, so all of them drawing at once stays under 60)
  let sentAt = 0;
  const part = () => { if (!drag || drag.o.p.length <= sentN || (drag.o.g !== "pen" && drag.o.g !== "rub") || !b.here.size || Date.now() - sentAt < Math.min(2000, (b.here.size + 1) ** 2 / 60 * 1000)) return; const { i, g, c, w, p } = drag.o; sentAt = Date.now(); say({ e: "part", i, g, c, w, p: p.slice(sentN) }); sentN = p.length; };
  const finish = () => { const o = drag.o; drag = null; const { i, g, c, w, p } = o; put({ i, g, c, w, p }); };
  const begin = (p) => { drag = { id: drag ? drag.id : 0, o: { i: rand(6), g: wbTool, c: wbCol, w: wbSize, p: wbTool === "pen" || wbTool === "rub" ? p : [...p, ...p] } }; sentN = 0; };
  stage.onpointerdown = (e) => {
    if (!can || e.button || drag || e.target.closest(".ed-text")) return;
    const typing = stage.querySelector(".ed-text");
    if (typing) return typing.blur();
    const p = at(e);
    if (p[0] < 0 || p[1] < 0 || p[0] > WB_W || p[1] > WB_H) return;
    e.preventDefault();
    if (wbTool === "text") return typeText(p);
    begin(p); drag.id = e.pointerId;
    stage.setPointerCapture(e.pointerId);
    draw();
  };
  stage.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const o = drag.o;
    if (o.g !== "pen" && o.g !== "rub") o.p = o.p.slice(0, 2).concat(at(e));
    else for (const x of (e.getCoalescedEvents ? e.getCoalescedEvents() : []).concat(e)) {
      const p = at(x), l = drag.o.p, n = l.length;
      if (Math.hypot(p[0] - l[n - 2], p[1] - l[n - 1]) < 2.5) continue;
      l.push(...p);
      if (l.length >= WB_PTS * 2) { const id = drag.id; finish(); begin(p); drag.id = id; } // a very long line goes on as the next one
    }
    draw();
  };
  stage.onpointerup = stage.onpointercancel = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const o = drag.o;
    if (o.g !== "pen" && o.g !== "rub" && Math.hypot(o.p[0] - o.p[2], o.p[1] - o.p[3]) * scale < 5) { drag = null; return draw(); } // a tap
    finish();
  };
  function typeText(p) {
    const px = [28, 44, 80][wbSize], inp = mkEl("input", { type: "text", class: "ed-text", maxlength: 120, "aria-label": "Text", placeholder: "Type here" }), r = cv.getBoundingClientRect(), o = stage.getBoundingClientRect();
    inp.style.left = r.left - o.left + p[0] * scale + "px"; inp.style.top = r.top - o.top + p[1] * scale + "px";
    inp.style.font = `600 ${px * scale}px system-ui, "Segoe UI", Roboto, sans-serif`; inp.style.color = DRAW_COLS[wbCol]; inp.style.maxWidth = Math.max(60, o.right - r.left - p[0] * scale - 8) + "px";
    let gone = false;
    const end = (keep) => { if (gone) return; gone = true; const x = clean(inp.value, 120); inp.remove(); if (keep && x) put({ g: "text", c: wbCol, w: wbSize, p, t: x }); };
    inp.onblur = () => end(true);
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); end(true); cv.focus(); } else if (e.key === "Escape") { e.preventDefault(); end(false); cv.focus(); } };
    stage.append(inp);
    inp.focus();
  }
  // --- the tools
  function bar() {
    if (!can || !b.view) return;
    const f = document.activeElement, key = f && tools.contains(f) ? f.title : "";
    const tb = (ico, title, run, on, off) => { const x = mkEl("button", { type: "button", class: "icon-btn" + (on ? " on" : ""), title, "aria-label": title, ico, onclick: run }); if (on !== undefined) x.setAttribute("aria-pressed", String(!!on)); x.disabled = !!off; return x; };
    tools.replaceChildren(
      mkEl("div", { class: "ed-grp" }, ...WB_TOOLS.map(([k, name, ico]) => tb(ico, name, () => { wbTool = k; cv.dataset.tool = k; bar(); }, wbTool === k))),
      mkEl("div", { class: "ed-grp" }, ...DRAW_COLS.map((c, i) => { const x = mkEl("button", { type: "button", class: "ed-col" + (wbCol === i ? " on" : ""), title: "Color " + (i + 1), "aria-label": "Color " + (i + 1), "aria-pressed": String(wbCol === i), onclick: () => { wbCol = i; if (wbTool === "rub") { wbTool = "pen"; cv.dataset.tool = "pen"; } bar(); } }); x.style.setProperty("--c", c); return x; })),
      mkEl("div", { class: "ed-grp" }, ...["Thin", "Medium", "Thick"].map((name, i) => { const x = mkEl("button", { type: "button", class: "icon-btn ed-size" + (wbSize === i ? " on" : ""), title: name, "aria-label": name, "aria-pressed": String(wbSize === i), onclick: () => { wbSize = i; bar(); } }, mkEl("span")); x.style.setProperty("--d", 5 + i * 5 + "px"); return x; })),
      mkEl("div", { class: "ed-grp" }, tb("undo", "Undo your last (Ctrl+Z)", undo, undefined, !mine()), tb("redo", "Redo (Ctrl+Y)", redo, undefined, !b.undone.length),
        tb("trash", "Clear the board", clear, undefined, !wbShown(b).length)));
    if (key) { const x = [...tools.querySelectorAll("button")].find((y) => y.title === key && !y.disabled); if (x) x.focus(); }
  }
  async function clear() {
    if (!(await confirmBox({ title: "Clear the whiteboard?", text: "Everything on it goes, for everyone, and it can't be undone.", ok: "Clear", danger: true })) || !b.view) return;
    say({ e: "clr", z: b.z }, true).then(bar);
  }
  // --- posting it
  const post = mkEl("button", { type: "button", class: "primary", text: "Post as a picture", onclick: async () => {
    if (posting) return;
    const typing = stage.querySelector(".ed-text"); if (typing) typing.blur();
    await b.q;
    if (!wbShown(b).length) return toast("Nothing on the board yet");
    const wait = t ? threadSlowLeft(s, t) : slowLeft(s, chId);
    if (wait) return toast(`Slowmode: you can send again in ${fmtLeft(wait)}`);
    if (!wbMay(b, s.me) || (s.g.secured && !iCan(s, P.ATTACH, chId)) || (t && !canPostInThread(s, t, s.me))) return toast("You can't send pictures here");
    posting = post.disabled = true;
    try {
      const c = document.createElement("canvas"); c.width = WB_W; c.height = WB_H;
      const g = c.getContext("2d"); g.fillStyle = "#ffffff"; g.fillRect(0, 0, WB_W, WB_H);
      for (const o of wbShown(b)) paintOp(g, o);
      const blob = await new Promise((r) => c.toBlob(r, "image/png"));
      if (!blob) throw new Error("no picture");
      sendOptimistic(s, t ? { t } : { chId }, { k: "msg", t: "" }, [{ file: blob, name: "whiteboard.png", type: "image/png", size: blob.size, url: null, w: WB_W, h: WB_H }]);
      if (t) lastSentThread.set(t.id, Date.now()); else { lastSent.set(chId, Date.now()); markSeen(s, chId); }
      dlg.close();
      toast("Posted. The board stays open to the others");
    } catch (e) { if (!e || !e.quiet) console.error(e); toast(e && e.quiet ? e.message : "Couldn't post the picture"); }
    finally { posting = post.disabled = false; }
  } });
  dlg.onkeydown = (e) => {
    const k = e.key.toLowerCase();
    if (!can || !(e.ctrlKey || e.metaKey)) return;
    if (k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); } else if (k === "y") { e.preventDefault(); redo(); }
  };
  const ro = new ResizeObserver(fit), tick = setInterval(part, WB_TICK);
  const hi = setInterval(() => {
    for (const [u, x] of b.here) if (Date.now() - x.at > WB_HI * 2.6) b.here.delete(u);
    if (b.parts.size) draw();
    b.view.people(); wbHi(b); wbSave(b);
    if (!S.servers.has(s.id) || !s.channels.has(chId)) dlg.close(); // left, or the channel is gone
  }, WB_HI);
  dlg.onclose = () => {
    if (drag) finish();
    ro.disconnect(); clearInterval(tick); clearInterval(hi);
    b.view = null; wbOpenNow = null;
    wbHi(b); wbSave(b);
    // still answers people who open it later, for half an hour; the two newest boards
    clearTimeout(b.leaveT); b.shutAt = Date.now();
    b.leaveT = setTimeout(() => wbLeave(b), WB_KEEP);
    for (const x of [...WBS.values()].filter((y) => y.conn && !y.view).sort((p, q) => q.shutAt - p.shutAt).slice(2)) wbLeave(x);
    dlg.textContent = "";
  };
  dlg.append(mkEl("h3", { text: "Whiteboard" }), tools, stage, mkEl("div", { class: "row end wb-foot" }, who, mkEl("button", { type: "button", class: "ghost", text: "Close", onclick: () => dlg.close() }), ...(can ? [post] : [])));
  tools.hidden = !can;
  cv.dataset.tool = can ? wbTool : "look";
  wbOpenNow = b;
  dlg.showModal();
  ro.observe(stage);
  bar(); b.view.people(); cv.focus();
  wbJoin(b).then(() => { if (b.live) wbHi(b); }).catch((e) => { console.error(e); toast("The whiteboard couldn't connect"); });
}
export function wireWhiteboard() {
  for (const k of ["main", "thread"]) cmpButton(k, { id: "wbBtn", tid: "tWbBtn", ico: "easel", title: "Draw together on a whiteboard (or type /whiteboard)", run: () => wbStart(k) });
}
