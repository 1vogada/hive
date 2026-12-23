import { clean } from "../shared/basics.js";
import { isBotIn, P, permsIn } from "../shared/governance.js";
import { b64u, rand, toast, unb64u } from "../core/helpers.js";
import { aesKey, CAN_ZIP, seal, sha256hex, unseal } from "../core/crypto.js";
import { CLOCK, presenceSigOk, signEvent } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { openPop } from "../kit/menu.js";
import { fmPoints } from "../kit/form.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan } from "../server/governance.js";
import { lastSent, slowLeft } from "../server/legacy-claim.js";
import { fmtLeft } from "../server/role-picker.js";
import { lastSentThread, threadSlowLeft } from "../channels/slowmode.js";
import { dispName } from "../people/profiles.js";
import { markSeen } from "../chat/read-markers.js";
import { confirmBox } from "../ui/dialogs.js";
import { ensureName } from "../chat/flows.js";
import { canPostInThread } from "../threads/rules.js";
import { sendOptimistic } from "../chat/delivery.js";
import { voiceTarget } from "./voice.js";
import { dmBlockNote } from "../dm/direct.js";
import { cmpButton } from "../composer/extra-buttons.js";
import { DRAW_COLS, drawBar, drawOp, drawStraight, drawView, newCanvas, strokePath } from "../composer/drawing.js";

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
const WB_TOOLS = [{ id: "pen", icon: "edit", label: "Draw", key: "D" }, { id: "rub", icon: "eraser", label: "Rub out", key: "R" }, { id: "arrow", icon: "arrow", label: "Arrow", key: "A" }, { id: "box", icon: "square", label: "Box", key: "B" }, { id: "text", icon: "text", label: "Text", key: "T" }], WB_TEXT = [28, 44, 80];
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
    mkEl("div", { class: "wb-info" }, mkEl("b", { text: "Draw together" }), mkEl("span", { text: "Everyone here can join in. Post it as a picture to keep it: it's gone when nobody has it open in Hive anymore" })),
    mkEl("button", { type: "button", class: "primary", text: "Open", onclick: (e) => { e.stopPropagation(); wbOpen(s, chId, t, wb); } })));
}

// ---- the window: the surface and the bar of tools are the picture editor's too (composer/drawing.js)
function wbOpen(s, chId, t, wb) {
  if (wbOpenNow) return;
  const b = wbBoard(s, chId, wb), may = () => wbMay(b, s.me) && !(s.dm && dmBlockNote(s)), can = may();
  const done = newCanvas(WB_W * 2, WB_H * 2), g0 = done.getContext("2d"); // (twice as fine as the board: sharp from close by)
  let all = true, drag = null, sentN = 0;
  const paintOp = (g, o) => {
    const w = WB_SIZES[o.w], col = DRAW_COLS[o.c], p = o.p;
    if (o.g === "pen" || o.g === "rub") { const pts = []; for (let i = 0; i < p.length; i += 2) pts.push({ x: p[i], y: p[i + 1] }); strokePath(g, pts, o.g === "rub" ? "#ffffff" : col, o.g === "rub" ? rubber(o.w) : w); }
    else drawOp(g, o.g === "text" ? { k: "text", t: o.t, x: p[0], y: p[1], px: WB_TEXT[o.w], col } : { k: o.g, a: { x: p[0], y: p[1] }, b: { x: p[2], y: p[3] }, col, w });
  };
  const rubber = (w) => WB_SIZES[w] * 4 + 10, line = (o) => o.g === "pen" || o.g === "rub", any = () => [...b.ops.values()].some((o) => !wbGone(b, o));
  const paint = (g) => {
    if (all) { all = false; g0.setTransform(2, 0, 0, 2, 0, 0); g0.fillStyle = "#ffffff"; g0.fillRect(0, 0, WB_W, WB_H); for (const o of wbShown(b)) paintOp(g0, o); }
    g.drawImage(done, 0, 0, WB_W, WB_H);
    for (const [i, p] of b.parts) if (Date.now() - p.at > 12000) b.parts.delete(i); else paintOp(g, p); // (they went before it was finished)
    if (drag) paintOp(g, drag.o);
  };
  const names = (g, k) => { // who draws what, while they do
    for (const p of b.parts.values()) {
      const x = p.p[p.p.length - 2], y = p.p[p.p.length - 1], px = 13 / k;
      g.font = `600 ${px}px system-ui, sans-serif`; g.textBaseline = "middle";
      const tw = g.measureText(p.n).width;
      g.fillStyle = "rgba(20,20,20,.8)"; g.beginPath(); g.roundRect(x + px, y - px * 1.9, tw + px, px * 1.6, px * 0.5); g.fill();
      g.fillStyle = "#fff"; g.fillText(p.n, x + px * 1.5, y - px * 1.1);
    }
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
    say(x, true).then(show);
  };
  const mine = () => wbShown(b).findLast((x) => x.u === s.me);
  const undo = () => { const o = mine(); if (o) { b.rm.add(o.i + "|" + s.me); b.undone.push(o); b.view.redraw(); say({ e: "rm", i: o.i }, true); } };
  const redo = () => { const o = b.undone.pop(), l = b.undone.slice(); if (o) { put({ g: o.g, c: o.c, w: o.w, p: o.p, ...(o.t ? { t: o.t } : {}) }); b.undone = l; show(); } };
  const pt = (p) => [p.x, p.y].map((n) => Math.max(-400, Math.min(2000, Math.round(n))));
  // the points of my stroke so far, to the others (every WB_TICK ms)
  // (the free Supabase plan takes 100 realtime messages a second for the whole Hive, and one to n people counts as n + 1:
  // the more people here, the further apart, so all of them drawing at once stays under 60)
  let sentAt = 0;
  const part = () => {
    if (!drag || drag.o.p.length <= sentN || !line(drag.o) || !b.here.size || Date.now() - drag.at < 200 || Date.now() - sentAt < Math.min(2000, (b.here.size + 1) ** 2 / 60 * 1000)) return; // (at: a second finger may still make it a zoom)
    const { i, g, c, w, p } = drag.o;
    sentAt = Date.now(); say({ e: "part", i, g, c, w, p: p.slice(sentN) }); sentN = p.length;
  };
  const finish = () => { const { i, g, c, w, p } = drag.o; drag = null; put({ i, g, c, w, p }); };
  const begin = (p) => { drag = { at: Date.now(), o: { i: rand(6), g: wbTool, c: wbCol, w: wbSize, p: line({ g: wbTool }) ? p : [...p, ...p] } }; sentN = 0; };
  const view = drawView({
    label: "The whiteboard", cls: "wb-stage", look: !can, most: 6, size: () => [WB_W, WB_H], paint, over: names, changed: () => bar.zoomed(), typed: () => show(),
    down: (p, e) => {
      if (wbTool !== "text") { empty.hidden = true; begin(pt(p)); return true; }
      if (p.x < 0 || p.y < 0 || p.x > WB_W || p.y > WB_H) return false;
      empty.hidden = true;
      view.type({ p, px: WB_TEXT[wbSize], col: DRAW_COLS[wbCol], max: 120, end: (x, at) => { x = clean(x, 120); if (x) put({ g: "text", c: wbCol, w: wbSize, p: pt(at), t: x }); } });
      return false;
    },
    move: (l, e) => {
      const o = drag.o;
      if (!line(o)) { const a = { x: o.p[0], y: o.p[1] }; o.p = o.p.slice(0, 2).concat(pt(drawStraight(a, l[l.length - 1], o.g, e))); return; }
      for (const q of l) {
        const p = pt(q), have = drag.o.p, n = have.length;
        if (Math.hypot(p[0] - have[n - 2], p[1] - have[n - 1]) < 2.5) continue;
        have.push(...p);
        if (have.length >= WB_PTS * 2) { finish(); begin(p); } // a very long line goes on as the next one
      }
    },
    up: () => {
      const o = drag.o, xs = o.p.filter((_, i) => !(i % 2)), ys = o.p.filter((_, i) => i % 2);
      if ((!line(o) && Math.hypot(o.p[0] - o.p[2], o.p[1] - o.p[3]) * view.k < 5) || Math.min(...xs) > WB_W || Math.max(...xs) < 0 || Math.min(...ys) > WB_H || Math.max(...ys) < 0) { drag = null; return show(); } // a tap, or all of it beside the board
      finish();
    },
    drop: () => { drag = null; show(); },
    cursor: () => (wbTool === "text" ? "text" : ""), ring: () => (wbTool === "rub" ? rubber(wbSize) : 0),
  });
  const empty = mkEl("div", { class: "dr-empty", hidden: true }, mkEl("b", { text: can ? "Draw here" : "Nothing on it yet" }), mkEl("span", { text: can ? "Everyone who opens the board sees it while you do" : "What the others draw shows up here" }));
  view.el.append(empty);
  const bar = drawBar({
    view, tools: can ? WB_TOOLS : [], undo, redo, undoName: "Undo your last", tool: (id) => { wbTool = id; view.draw(); show(); },
    col: (i) => { wbCol = i; if (wbTool === "rub") wbTool = "pen"; if (view.typing) view.typing.set({ col: DRAW_COLS[i] }); view.draw(); show(); },
    size: (i) => { wbSize = i; if (view.typing) view.typing.set({ px: WB_TEXT[i] }); show(); },
    more: [{ icon: "trash", label: "Clear the board…", off: () => !any(), run: async () => { if ((await confirmBox({ title: "Clear the whiteboard?", text: "Everything on it goes, for everyone, and it can't be undone.", ok: "Clear", danger: true })) && b.view) say({ e: "clr", z: b.z }, true).then(show); } }],
    now: () => ({ tool: wbTool, col: wbTool === "rub" ? null : wbCol, size: wbSize, undo: can && !!mine(), redo: b.undone.length > 0 }),
  });
  const show = () => { if (!b.view) return; bar.set(); empty.hidden = any() || !!drag || b.parts.size > 0 || !!view.typing; w.ready(any() || !!(view.typing && view.typing.text), "Nothing on the board yet"); };

  // --- as a picture: into the chat, or onto this device
  const picture = async () => {
    if (view.typing) view.typing.end(true);
    await b.q;
    const c = newCanvas(WB_W, WB_H), g = c.getContext("2d"); g.fillStyle = "#ffffff"; g.fillRect(0, 0, WB_W, WB_H);
    for (const o of wbShown(b)) paintOp(g, o);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    if (!blob) throw new Error("This device couldn't make the picture");
    return blob;
  };
  const post = async () => {
    const wait = t ? threadSlowLeft(s, t) : slowLeft(s, chId), no = wait ? `Slowmode: you can send again in ${fmtLeft(wait)}.` : !wbMay(b, s.me) || (s.g.secured && !iCan(s, P.ATTACH, chId)) || (t && !canPostInThread(s, t, s.me)) ? "You can't send pictures here. You can save it on this device instead." : "";
    if (no) { w.say(no); return false; }
    const blob = await picture();
    sendOptimistic(s, t ? { t } : { chId }, { k: "msg", t: "" }, [{ file: blob, name: "whiteboard.png", type: "image/png", size: blob.size, url: null, w: WB_W, h: WB_H }]);
    if (t) lastSentThread.set(t.id, Date.now()); else { lastSent.set(chId, Date.now()); markSeen(s, chId); }
  };
  const save = async () => {
    if (!any() && !view.typing) return toast("Nothing on the board yet");
    try { const url = URL.createObjectURL(await picture()), a = mkEl("a", { href: url, download: "whiteboard.png" }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 60e3); }
    catch (e) { console.error(e); toast(e.message); }
  };

  const who = mkEl("span", { role: "status" }), ro = setInterval(part, WB_TICK);
  const w = dialogBox({
    id: "dlgWb", size: "full", cls: "dr-dlg", icon: "easel", title: "Whiteboard", sub: who, body: [bar.el, view.el], focus: view.cv,
    tools: [{ icon: "download", label: "Save on this device", run: save }, { icon: "info", label: "How the board works", run: (_, x) => openPop(x, () => wbAbout(s, chId), { label: "How the board works", align: "end", cls: "dr-about" }) }],
    acts: can ? [{ label: "Close", close: true }, { label: "Post as a picture", primary: true, run: post, fb: { busy: "Posting", done: "Posted", fail: "Couldn't post the picture" } }] : [],
    onclose: () => {
      if (view.typing) view.typing.end(true);
      if (drag) finish();
      view.close(); clearInterval(ro); clearInterval(hi);
      b.view = null; wbOpenNow = null;
      wbHi(b); wbSave(b);
      // still answers people who open it later, for half an hour; the two newest boards
      clearTimeout(b.leaveT); b.shutAt = Date.now();
      b.leaveT = setTimeout(() => wbLeave(b), WB_KEEP);
      for (const x of [...WBS.values()].filter((y) => y.conn && !y.view).sort((p, q) => q.shutAt - p.shutAt).slice(2)) wbLeave(x);
    },
  });
  w.done.then((v) => { if (v) toast("Posted. The board stays open to the others"); });
  w.el.addEventListener("keydown", (e) => { if (e.key === "Escape" ? view.esc() : bar.key(e)) { e.preventDefault(); e.stopPropagation(); } });
  b.view = {
    add: (o) => { if (!all) { g0.setTransform(2, 0, 0, 2, 0, 0); paintOp(g0, o); } view.draw(); show(); },
    redraw: () => { all = true; view.draw(); show(); },
    draw: () => { if (b.parts.size) empty.hidden = true; view.draw(); },
    people: () => {
      const l = [...b.here.values()].map((x) => x.n), n = l.length, some = n > 4 ? l.slice(0, 3).concat(`${n - 3} more`) : l;
      const text = (!b.live ? "Connecting…" : !n ? "Only you are here right now" : `${some.length > 1 ? some.slice(0, -1).join(", ") + " and " + some[some.length - 1] : some[0]} ${n > 1 ? "are" : "is"} here too`) + (can ? "" : ". You can look, not draw");
      if (who.textContent !== text) who.textContent = text;
    },
  };
  const hi = setInterval(() => {
    for (const [u, x] of b.here) if (Date.now() - x.at > WB_HI * 2.6) b.here.delete(u);
    if (b.parts.size) view.draw();
    b.view.people(); wbHi(b); wbSave(b);
    if (!S.servers.has(s.id) || !s.channels.has(chId)) return w.close(); // left, or the channel is gone
    if (may() !== can && !drag && !view.typing) { w.close(); wbOpen(s, chId, t, wb); } // (a timeout, another role: the tools come or go)
  }, WB_HI);
  wbOpenNow = b;
  show(); b.view.people();
  wbJoin(b).then(() => { if (b.live) wbHi(b); }).catch((e) => { console.error(e); toast("The whiteboard couldn't connect"); });
}
const wbAbout = (s, chId) => fmPoints([
  { icon: "users", title: "Who may draw", text: "Everyone who can read the message can open the board. Those who may send messages here can draw, the others can look." },
  { icon: "hourglass", title: "It isn't stored anywhere", text: "It lives in the Hive windows of those who opened it. Once none of them has Hive open any more it is empty, so post it as a picture to keep it." },
  s.channels.has(chId) && s.channels.get(chId).plain ? { icon: "unlock", tone: "warn", title: "This channel isn't encrypted", text: "Every line is encrypted with a key that is in the message, and here that can be read like the message itself." }
    : { icon: "lock", title: "Only for those who have the message", text: "Every line is encrypted with a key that is only in the message, and signed by who drew it." },
  { icon: "undo", title: "Undo is for your own lines", text: "Clear empties the board for everyone, and that can't be undone." }]);
export function wireWhiteboard() {
  for (const k of ["main", "thread"]) cmpButton(k, { id: "wbBtn", tid: "tWbBtn", ico: "easel", title: "Draw together on a whiteboard (or type /whiteboard)", run: () => wbStart(k) });
}
