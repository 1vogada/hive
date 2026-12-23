import { S } from "../core/state.js";
import { composerBlock } from "../server/legacy-claim.js";
import { canSee } from "../channels/private.js";
import { isPostChan } from "../channels/forums.js";
import { nsfwBlocked } from "../channels/options.js";
import { srvName } from "../people/profiles.js";
import { cur, curChannel } from "../render/render.js";
import { nowSrv } from "../features/disappearing.js";
import { isBlocked } from "../dm/friends.js";
import { dmTitle } from "../dm/names.js";
import { PL, PL_PERM_UI, plCanRead, plCfg, plGranted, plIsOpt, PLUGIN_MAX_MSG } from "./plugins.js";
import { hasOwn } from "./source.js";
import { plEmit, plId, plPost, plStop } from "./runtime.js";
import { PLUGIN_RPC } from "./methods.js";
import { plBannersGone } from "./surfaces.js";
import { plOvSoon, plOvTicket } from "./overlay.js";
import { plActChan, plActMsg } from "./activity.js";
import { plAskText, plQuery, plUse } from "./permissions.js";
import { splHere, splSync } from "./server-plugins.js";
import { plAiMoved, plAiNews } from "./ai-provider.js";

// ---- the RPC: checks, then the method
// plain JSON data only (no Blobs, ports, Dates, Maps...), bounded in depth and size
function plPlain(v, depth = 0, budget = { n: 0 }) {
  if (++budget.n > 5000 || depth > 8) return false;
  if (v === null || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "string") return v.length <= PLUGIN_MAX_MSG;
  if (Array.isArray(v)) return v.length <= 1000 && v.every((x) => plPlain(x, depth + 1, budget));
  if (typeof v === "object") {
    const pr = Object.getPrototypeOf(v);
    if (pr !== Object.prototype && pr !== null) return false;
    const ks = Object.keys(v);
    return ks.length <= 100 && ks.every((k) => k.length <= 64 && plPlain(v[k], depth + 1, budget));
  }
  return false;
}
// argument shapes: {name: "str:max" | "str?:max" | "int:min:max" | "int?:min:max" | "bool?" | "json?" | [allowed values]}
function plArgs(a, shape) {
  if (a == null) a = {};
  if (typeof a !== "object" || Array.isArray(a)) return null;
  for (const k of Object.keys(a)) if (!hasOwn(shape, k)) return null; // (own keys only: "constructor", "toString" aren't arguments)
  const out = {};
  for (const [k, sp] of Object.entries(shape)) {
    const v = a[k];
    if (Array.isArray(sp)) { if (v === undefined) continue; if (!sp.includes(v)) return null; out[k] = v; continue; }
    const [t, x, y] = sp.split(":");
    const opt = t.endsWith("?"), ty = t.replace("?", "");
    if (v === undefined) { if (!opt) return null; continue; }
    if (ty === "str") { if (typeof v !== "string" || v.length > Number(x)) return null; }
    else if (ty === "int") { if (!Number.isInteger(v) || v < Number(x) || v > Number(y)) return null; }
    else if (ty === "bool") { if (typeof v !== "boolean") return null; }
    else if (ty !== "json") return null;
    out[k] = v;
  }
  return out;
}
// calls per plugin: 40 a second, bursts of 80. A plugin that keeps flooding is stopped.
function plRate(r) {
  const now = Date.now();
  r.bucket = Math.min(80, r.bucket + ((now - r.bucketAt) / 1000) * 40);
  r.bucketAt = now;
  if (r.bucket >= 1) { r.bucket -= 1; return true; }
  if (now - r.strikeAt > 10000) { r.strikes = 0; r.strikeAt = now; }
  if (++r.strikes > 400) plStop(r.key, "it sent far too many requests");
  return false;
}
// one call type at most every ms milliseconds per plugin
export function plEvery(r, key, ms) { const now = Date.now(); if (now - (r.last[key] || 0) < ms) return false; r.last[key] = now; return true; }
export async function plRpc(r, fr, msg) {
  if (PL.run.get(r.key) !== r || !r.frames.has(fr)) return;
  fr.calls = (fr.calls || 0) + 1;
  fr.ovFrame = !!(msg && msg.m === "ui.overlay.draw" && plOvTicket(r, fr)); // (ui:overlay) the answer to a tick: outside the call budget
  if (!fr.ovFrame && !plRate(r)) {
    if (r.strikes < 20 && msg && Number.isInteger(msg.id)) plPost(fr, { r: msg.id, ok: false, err: "rate_limited" });
    return;
  }
  const id = msg && typeof msg === "object" && Number.isInteger(msg.id) && msg.id > 0 && msg.id < 2 ** 31 ? msg.id : null;
  const reply = (ok, v, why) => { if (id != null && r.frames.has(fr)) plPost(fr, ok ? { r: id, ok: true, v: v === undefined ? null : v } : why ? { r: id, ok: false, err: v, msg: why } : { r: id, ok: false, err: v }); };
  if (id == null || !plPlain(msg) || Object.keys(msg).some((k) => !["id", "m", "a"].includes(k)) || typeof msg.m !== "string") return reply(false, "bad_message");
  let size = 0;
  try { size = JSON.stringify(msg).length; } catch { return reply(false, "bad_message"); }
  if (size > PLUGIN_MAX_MSG) return reply(false, "too_big");
  if (r.sid && !splHere(r)) return reply(false, "denied"); // a server plugin whose server isn't open (or that was just turned off): nothing at all
  const spec = Object.prototype.hasOwnProperty.call(PLUGIN_RPC, msg.m) ? PLUGIN_RPC[msg.m] : null;
  if (!spec) return reply(false, "unknown_method");
  const a = plArgs(msg.a, spec.args || {});
  if (!a) return reply(false, "bad_args");
  const need = typeof spec.perm === "function" ? spec.perm(a, r) : spec.perm;
  const held = need ? [].concat(need).filter((p) => plGranted(r, p)) : [];
  if (need && !held.length) {
    if (plEvery(r, "deny:" + msg.m, 5000)) console.info(`[plugin ${r.man.id}] denied ${msg.m}: needs ${[].concat(need).join(" or ")}`);
    // (permissions) an optional permission it doesn't hold right now: "permission", with which one and whether it may
    // ask for it (state "prompt") or not ("denied"); anything else stays "denied", as it always was
    const opt = [].concat(need).find((p) => plIsOpt(r.man, p) && plCfg(r).some((x) => x.p === p));
    if (opt) {
      const state = plQuery(r, opt);
      return id != null && r.frames.has(fr) && plPost(fr, { r: id, ok: false, err: "permission", perm: opt, state,
        msg: `${r.man.name} may not ${plAskText(r, opt)} right now (${state === "prompt" ? "it can ask you" : "Settings → Plugins → Permissions"})` });
    }
    return reply(false, "denied");
  }
  if (spec.surface && !spec.surface.includes(fr.surface)) return reply(false, "wrong_surface");
  if (spec.use !== false) for (const p of held) if (PL_PERM_UI[p] && PL_PERM_UI[p].sens) { plUse(r, p); break; } // (permissions) recent use, the privacy dot (use: false: holds it, doesn't use it)
  try { reply(true, await spec.run(r, fr, a)); }
  catch (e) { if (!e.plCode) console.error(e); reply(false, e.plCode || "failed", e.plMsg || ""); }
}

// ---- what plugins see: the open channel, its messages, who's online
// r: the plugin asking. A server plugin only ever gets a channel of its own server.
export function plCurrent(r) {
  const s = cur(), c = curChannel();
  if (!s || !c || (S.home && !s.dm) || !canSee(s, c.id) || nsfwBlocked(s, c)) return null;
  if (r && r.sid && (s.id !== r.sid || s.dm || S.home)) return null;
  return { s, c };
}
export function plChanInfo(r, s, c) {
  return { id: plId(r, "c|" + s.id + "|" + c.id), name: c.name, title: s.dm ? dmTitle(s) : "#" + c.name,
    server: s.dm ? (s.dm.kind === "group" ? s.name : "") : s.name, kind: s.dm ? s.dm.kind : "channel",
    canSend: !composerBlock(s, c) && !isPostChan(s, c.id), plain: !!c.plain };
}
// what a plugin may see of a message: never deleted, gone, view-once or blocked people's ones, folded bot messages
// (bot settings: not allowed there) or scheduled ones that aren't due yet. A plugin that may use my AI key (r with
// ai:generate: whatever it reads can go to the provider) also never gets disappearing messages or my own ones that
// haven't reached the database yet (the old Catch up's and "include recent messages"' rule, kept by the host now).
export function plVisible(s, m, r = null) {
  if (!m || m.deleted || m.vo || m.botOff) return false;
  if (m.lat && m.lat > nowSrv()) return false;
  if (m.exp && m.exp <= nowSrv() && !m.local) return false;
  if (m.v && m.s !== s.me && !(s.dm && s.dm.kind === "dm") && isBlocked(m.s)) return false;
  if (r && (m.exp || m.local || (m.v && m.s !== s.me && isBlocked(m.s))) && plGranted(r, "ai:generate")) return false;
  return true;
}
export function plMsg(r, s, m) {
  return { id: String(m.id), at: String(m.at || ""), text: String(m.t || ""), edited: !!m.edited, reply: m.re ? String(m.re) : null,
    files: (m.files || []).length, pending: !!m.local, thread: !!m.th,
    author: { id: plId(r, "u|" + m.s), name: String(m.v ? srvName(s, m.s, m.n) : m.n || "someone"), me: m.s === s.me } };
}
// hooks: renderLog / renderMessage / renderHead (the open channel), renderMembers (who's online)
export function pluginsView(what = "log") {
  splSync(); // server plugins follow the open server (cheap when nothing changed)
  if (!PL.run.size) return;
  plOvSoon(); // (ui:overlay) the layer follows the chat
  if (what === "members") { clearTimeout(PL.presT); PL.presT = setTimeout(plPresence, 250); return; }
  clearTimeout(PL.viewT);
  PL.viewT = setTimeout(plViewNow, 120);
}
export function plViewNow() {
  const x = plCurrent();
  const key = x ? x.s.id + "|" + x.c.id : "";
  if (key !== PL.ctx) {
    PL.ctx = key;
    plBannersGone(); // (ui:banner) a bar belongs to the channel it was shown in
    plAiMoved(); // (ai:generate) a request for another channel stops
    plActChan(); // (activity:read)
    plEmit("channel", (r) => { if (!plCanRead(r)) return undefined; const y = plCurrent(r); return y ? plChanInfo(r, y.s, y.c) : null; });
    plPresence();
  }
  plAiNews(); // (ai:generate) it may be used here now, or no longer
  plEmit("messages", (r) => (plGranted(r, "messages:read:current") ? {} : undefined));
}
export function plOnline(r) {
  const s = cur();
  if (!s || (S.home && !s.dm)) return [];
  if (r && r.sid && s.id !== r.sid) return [];
  return s.members.filter((m) => m.st !== "invisible").map((m) => String(srvName(s, m.s, m.n) || m.n || "someone")).slice(0, 500);
}
function plPresence() {
  const list = plOnline(), sig = list.join("\n");
  if (sig === PL.pres) return;
  PL.pres = sig;
  plEmit("presence", (r) => (plGranted(r, "presence:read") ? { online: plOnline(r) } : undefined));
}
// hook in handleRowInner: a new message arrived live (mine too, when the database has it)
export function pluginMsgLive(s, chId, m) {
  if (!PL.run.size) return;
  const c = s.channels.get(chId);
  if (!c || !canSee(s, chId) || !plVisible(s, m)) return;
  const x = plCurrent(), open = !!x && x.s === s && x.c.id === chId;
  plEmit("message", (r) => (r.sid && r.sid !== s.id ? undefined // a server plugin: its own server's messages only
    : !plVisible(s, m, r) ? undefined // (ai:generate: no disappearing or not-yet-posted ones)
    : plGranted(r, "messages:read:all") || (open && plGranted(r, "messages:read:current")) ? (plUse(r, plGranted(r, "messages:read:all") ? "messages:read:all" : "messages:read:current", { s, c }), { channel: plChanInfo(r, s, c), message: plMsg(r, s, m) }) : undefined));
  plActMsg(s, chId, m, open); // (activity:read)
}
