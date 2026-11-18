#!/usr/bin/env node
// Demo people for a Hive test server: a few made-up members (Sanne (demo), Jeroen (demo), ...) that post a scripted,
// friendly conversation so a demo looks alive. They are ordinary members, not bots: the server's user-only channels
// (no AI may read them) are where most of the conversation happens, and the app only gives those keys to people.
// Each one is clearly labelled: the display name ends in " (demo)" and the profile says "Demo account for testing.
// Not a real person."
//
//   node tools/demo-users.mjs join --invite <invite link>        every demo person asks to join with that invite and
//                                                                 waits until a member's open Hive lets them in
//   node tools/demo-users.mjs join                                keep waiting for joins asked earlier
//   node tools/demo-users.mjs post --server "Imkershop Test" [--dry-run] [--again] [--gap 2-6] [--channel general]
//   node tools/demo-users.mjs status
//   node tools/demo-users.mjs leave --server "Imkershop Test" [--forget]
//
//   options: --dir <folder>   where the demo identities live (default ~/.hive-demo-users; never inside this repo)
//            --script <file>  the conversation (default tools/demo-users.json)
//            --only a,b       only these people (ids from the script)
//            --wait <s>       join: how long to wait for the let-in and the channel keys (default 300)
//            --gap <a-b>      post: seconds between messages, random in a..b (default 2-6; 0 for none)
//   The invite can also come from env HIVE_DEMO_INVITE. It is never printed or written anywhere: like the MCP server,
//   each person's config keeps only what the join needs (the invite's id and lobby, then the server secret).
//
// How: every person has its own identity file <dir>/<id>.json in the MCP server's config format (name, servers,
// identity, pendingJoins) plus a "demo" entry, and its own instance of mcp/hive-mcp.mjs (imported with ?person=<id>,
// so the module's caches never mix identities). The module does the security-relevant part: deriving the server,
// replaying and checking the settings log, which keys count (configuredServer). This file only builds and posts rows:
//   - join: the same protocol as hive_add_server (open the invite, signed {k:"join", inv, ek, name} in the lobby, wait
//     for a {k:"grant"} that hands over the server secret), but the roster entry it posts afterwards is a person's:
//     {k:"member", name, about, ek} without bot: true. (hive_add_server always posts bot: true, and in Hive "once an AI
//     member, always one", so the module's join can't be used for people.)
//   - post: {k:"msg", t, re?} and {k:"react", ref, e, on: true}, signed with the person's identity, sealed with the
//     channel's own key when it has one (user-only channels always do; a member's Hive shares it with new people),
//     else with the server's current key version, and posted through hive_post with the current write token.
//     Channel keys are taken only for the version the replay authorized (its kid must match).
// It never reads or prints anyone's messages: it only posts its script. State (what was posted, ids for replies and
// reactions) is in <dir>/posted-<server>.json, so a second run doesn't post twice (--again starts over).

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, chmodSync, readdirSync, unlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, resolve as resolvePath, relative, isAbsolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sharedSocket } from "../mcp/realtime.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolvePath(here, "..");
const MCP_FILE = join(REPO, "mcp", "hive-mcp.mjs");
const DEFAULT_SCRIPT = join(here, "demo-users.json");
const DEMO_SUFFIX = " (demo)";
const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();

class DemoError extends Error {}
const fail = (msg) => { throw new DemoError(msg); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const say = (...a) => console.log(...a);

// ---------- arguments ----------
export function parseArgs(argv) {
  const out = { cmd: null, opts: {} };
  const flags = new Set(["dry-run", "again", "forget", "help"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      if (flags.has(k)) out.opts[k] = true;
      else if (v !== undefined) out.opts[k] = v;
      else if (i + 1 < argv.length) out.opts[k] = argv[++i];
      else fail(`--${k} needs a value.`);
    } else if (!out.cmd) out.cmd = a;
    else fail(`Unexpected argument "${a.length > 40 ? a.slice(0, 12) + "…" : a}".`); // (never echo a whole link)
  }
  return out;
}
export function parseGap(s) {
  if (s == null || s === "") return [2, 6];
  const m = String(s).trim().match(/^(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?$/);
  if (!m) fail(`--gap must be seconds like 3 or a range like 2-6.`);
  const a = Number(m[1]), b = m[2] != null ? Number(m[2]) : a;
  if (b < a || b > 600) fail(`--gap: the range must go up and stay under 600 seconds.`);
  return [a, b];
}

// ---------- the script (tools/demo-users.json) ----------
const ID_RE = /^[a-z][a-z0-9-]{0,19}$/;
const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component})+$/u;
// every problem with a script, as a list of lines (empty: fine)
export function scriptProblems(s) {
  const bad = [];
  if (!s || typeof s !== "object") return ["not a JSON object"];
  if (typeof s.about !== "string" || !s.about.trim() || s.about.length > 120) bad.push(`"about" must be a short text (the profile bio)`);
  const ids = new Set();
  if (!Array.isArray(s.people) || !s.people.length) bad.push(`"people" must be a list`);
  for (const p of s.people || []) {
    if (!p || !ID_RE.test(p.id || "")) { bad.push(`a person without a valid id (a-z, 0-9, -): ${JSON.stringify(p).slice(0, 60)}`); continue; }
    if (ids.has(p.id)) bad.push(`person "${p.id}" twice`);
    ids.add(p.id);
    if (typeof p.name !== "string" || !p.name.endsWith(DEMO_SUFFIX) || p.name.length > 30) bad.push(`${p.id}: the name must end in "${DEMO_SUFFIX}" and be at most 30 characters`);
    if (p.job != null && (typeof p.job !== "string" || p.job.length > 40)) bad.push(`${p.id}: job must be a short text`);
  }
  const chans = new Set();
  if (!Array.isArray(s.channels)) bad.push(`"channels" must be a list`);
  for (const c of s.channels || []) {
    const name = c && typeof c.channel === "string" ? c.channel.replace(/^#/, "") : "";
    if (!name) { bad.push(`a channel block without "channel"`); continue; }
    if (chans.has(name)) bad.push(`#${name} twice`);
    chans.add(name);
    if (!Array.isArray(c.messages) || !c.messages.length) { bad.push(`#${name}: no messages`); continue; }
    c.messages.forEach((m, i) => {
      const at = `#${name} message ${i}`;
      if (!m || !ids.has(m.by)) bad.push(`${at}: "by" must be one of the people`);
      if (!m || typeof m.text !== "string" || !m.text.trim() || m.text.length > 2000) bad.push(`${at}: text must be 1 to 2000 characters`);
      if (m && m.reply_to != null && !(Number.isInteger(m.reply_to) && m.reply_to >= 0 && m.reply_to < i)) bad.push(`${at}: reply_to must be the index of an earlier message in the same channel`);
      for (const r of (m && m.react) || []) {
        if (!r || !ids.has(r.by)) bad.push(`${at}: a reaction "by" must be one of the people`);
        if (!r || typeof r.emoji !== "string" || !EMOJI_RE.test(r.emoji) || [...new Intl.Segmenter().segment(r.emoji)].length !== 1) bad.push(`${at}: a reaction must be exactly one emoji`);
      }
    });
  }
  return bad;
}
export function loadScript(path = DEFAULT_SCRIPT) {
  let s;
  try { s = JSON.parse(readFileSync(path, "utf8")); } catch (e) { fail(`Can't read the script ${path}: ${e.message}`); }
  const bad = scriptProblems(s);
  if (bad.length) fail(`The script ${path} has problems:\n  - ${bad.join("\n  - ")}`);
  for (const c of s.channels) c.channel = c.channel.replace(/^#/, "");
  return s;
}
const aboutOf = (s, p) => (s.about.trim() + (p.job ? ` Demo role: ${p.job}.` : "")).slice(0, 190);

// ---------- files ----------
function readJson(path) { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } }
function writeJson(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + ".tmp-" + process.pid;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
  try { chmodSync(path, 0o600); } catch {}
}
export function demoDir(opt) {
  const raw = opt || process.env.HIVE_DEMO_DIR || join(homedir(), ".hive-demo-users");
  const dir = resolvePath(raw.replace(/^~(?=$|[\\/])/, homedir()));
  const real = (p) => { try { return realpathSync(p); } catch { return p; } };
  const fold = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const rel = relative(fold(real(REPO)), fold(real(dir)));
  if (!rel || (!rel.startsWith("..") && !isAbsolute(rel))) fail(`--dir must be outside the repo (it holds private keys and the repo is served publicly): ${dir}`);
  return dir;
}

// ---------- Supabase (the public URL + publishable key, like the MCP server: env, else ../config.js) ----------
function sbSettings() {
  let url = process.env.HIVE_SUPABASE_URL, key = process.env.HIVE_SUPABASE_KEY;
  if (!url || !key) {
    try {
      const js = readFileSync(join(REPO, "config.js"), "utf8");
      url ||= js.match(/supabaseUrl:\s*["']([^"']+)["']/)?.[1];
      key ||= js.match(/supabaseAnonKey:\s*["']([^"']+)["']/)?.[1];
    } catch {}
  }
  if (!url || !key) fail("No Supabase URL/key: set HIVE_SUPABASE_URL and HIVE_SUPABASE_KEY, or run this from a clone of the repo (config.js).");
  return { url: url.replace(/\/+$/, ""), key };
}
class RpcError extends DemoError { constructor(msg, hint) { super(msg); this.hint = hint; } }
async function rpc(P, fn, args) {
  const sb = sbSettings(), t0 = Date.now();
  let r;
  try { r = await fetch(`${sb.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: sb.key, "Content-Type": "application/json" }, body: JSON.stringify(args), signal: AbortSignal.timeout(20000) }); }
  catch (e) { fail(`Couldn't reach the Hive database (${e.name === "TimeoutError" ? "timeout" : e.cause?.code || e.message}).`); }
  const text = await r.text().catch(() => "");
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!r.ok) throw new RpcError((data && data.message) || `HTTP ${r.status}`, (data && data.hint) || "");
  if (P) P.M.noteDateHeader(r, t0);
  return data;
}
async function rows(P, query) {
  const sb = sbSettings(), t0 = Date.now();
  let r;
  try { r = await fetch(`${sb.url}/rest/v1/messages?${query}`, { headers: { apikey: sb.key }, signal: AbortSignal.timeout(20000) }); }
  catch (e) { fail(`Couldn't reach the Hive database (${e.name === "TimeoutError" ? "timeout" : e.cause?.code || e.message}).`); }
  if (!r.ok) fail(`The Hive database said HTTP ${r.status}.`);
  P.M.noteDateHeader(r, t0);
  return r.json();
}
const isStale = (e) => !!e && (e.hint === "hive-stale" || /key changed/i.test(e.message || ""));
const isFlood = (e) => !!e && /too many messages/i.test(e.message || "");

// ---------- crypto bits the module keeps to itself (same formulas as app.js / hive-mcp.mjs) ----------
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hkdfHex(raw, info) {
  const ikm = await subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  return hex(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) }, ikm, 256));
}
const aesKey = (raw) => subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

// ---------- people ----------
// one person: its config file, its own instance of the MCP module, its identity
const instances = new Map();
async function personModule(id) {
  if (!instances.has(id)) instances.set(id, import(pathToFileURL(MCP_FILE).href + "?person=" + encodeURIComponent(id)));
  return instances.get(id);
}
// the module reads its config path from HIVE_MCP_CONFIG on every call: everything here runs one person at a time
const use = (P) => { process.env.HIVE_MCP_CONFIG = P.path; return P.M; };
async function openPerson(dir, script, p, { create = false } = {}) {
  const path = join(dir, p.id + ".json");
  let conf = readJson(path);
  if (!conf && !create) return null;
  const about = aboutOf(script, p);
  if (!conf || conf.name !== p.name || !conf.demo || conf.demo.about !== about) {
    conf = { ...(conf || {}), name: p.name, demo: { ...((conf && conf.demo) || {}), id: p.id, about,
      note: "A demo person of tools/demo-users.mjs (a person, not a bot). Don't use this file as an MCP config: the MCP server would mark it as a bot." },
      servers: (conf && conf.servers) || [] };
    writeJson(path, conf);
  }
  const P = { id: p.id, name: p.name, about, path, M: await personModule(p.id) };
  use(P);
  P.who = await P.M.loadIdentity(path, { ecdh: true }); // made on first use, kept in the file (never printed)
  return P;
}
const confOf = (P) => readJson(P.path) || {};
function saveConf(P, fn) { writeJson(P.path, fn(confOf(P))); }
const pendingOf = (conf) => (Array.isArray(conf.pendingJoins) ? conf.pendingJoins.filter((j) => j && /^[0-9a-f]{64}$/.test(j.pid || "") && typeof j.g === "string" && /^[0-9a-f]{64}$/.test(j.inv || "")) : []);

// every server in a person's config: [{pid, ctx, srv}] (the module's replay, fresh)
async function personServers(P) {
  const M = use(P), out = [];
  for (const e of confOf(P).servers || []) {
    const secret = M.secretFrom(typeof e === "string" ? e : "");
    if (!secret) continue;
    const d = await M.deriveServer(secret);
    use(P);
    const r = await M.configuredServer(d.pid);
    if (r) out.push({ pid: d.pid, ...r });
  }
  return out;
}
async function personServer(P, spec) {
  const want = String(spec || "").trim().toLowerCase();
  const list = await personServers(P);
  if (!want) return list.length === 1 ? list[0] : null;
  return list.find((x) => (x.srv.name || "").toLowerCase() === want || x.pid.startsWith(want) || x.srv.id.startsWith(want)) || null;
}
async function refresh(P, x) { use(P); const r = await P.M.configuredServer(x.pid); if (r) Object.assign(x, r); return x; }

// ---------- what a person may do in a server (the app's rules, from the module's replay) ----------
function hasEpochKey(srv) { return srv.g.epoch === 0 || !!srv.ks.k[srv.g.epoch]; }
function accessWhy(P, srv) {
  const g = srv.g, r = g.roster.get(srv.me);
  if (!g.prot) return "not a protected server (this tool only does protected servers)";
  if (g.deleted) return "the server was deleted";
  if (g.bans.has(srv.me)) return "banned";
  if (r && r.left && r.kicked) return "kicked";
  if (P.M.aiRules.isBotIn(g, srv.me) || (r && r.bot)) return "marked as an AI member in this server (a person with Administrator can take the mark away; this tool only posts as people)";
  if (!hasEpochKey(srv)) return "doesn't have the server's current key (keep Hive open: a member's Hive shares it)";
  return null;
}
const chanByName = (srv, name) => { for (const id of srv.chOrder) { const c = srv.channels.get(id); if (c && c.name.toLowerCase() === name.toLowerCase()) return c; } return null; };
const ckCur = (g, ch) => { const c = g.ckeys && g.ckeys.get(ch); return c && c.vers.length ? c.vers[c.vers.length - 1] : null; };
// a channel's current key, unwrapped from a chan-keys event to this person, only if it matches the authorized version's kid
async function chanKey(P, srv, chId) {
  const cur = ckCur(srv.g, chId);
  if (!cur) return null;
  const cache = (P.ck ||= new Map()), k = srv.pid + "|" + chId + "|" + cur.kid;
  if (cache.has(k)) return cache.get(k);
  for (const o of srv.metaOpen.values()) {
    const m = o && o.p;
    if (!m || o.L === "x" || m.k !== "chan-keys" || m.id !== chId || m.kid !== cur.kid || !Array.isArray(m.w)) continue;
    for (const w of m.w.slice(0, 5000)) {
      if (!w || w.u !== srv.me) continue;
      const x = await P.M.unwrapFrom(srv.who, srv.pid + "|ch|" + chId, m.epk, w);
      if (x && typeof x.k === "string" && (await P.M.sha256hex("hive/chankey|" + x.k)).slice(0, 16) === cur.kid) {
        const v = { v: cur.v, key: await aesKey(P.M.unb64u(x.k)) };
        cache.set(k, v);
        return v;
      }
    }
  }
  return null;
}
// null, or why this person can't post (or react) in channel ch right now
async function chanWhy(P, srv, ch, react = false) {
  const g = srv.g, A = P.M.aiRules, PP = P.M.P;
  if (g.secured) {
    const perms = A.permsIn(g, srv.me, ch.id);
    if (!(perms & PP.VIEW_CHANNEL)) return `may not see #${ch.name}`;
    if (!(perms & (react ? PP.REACT : PP.SEND))) return react ? `may not react in #${ch.name}` : `may not post in #${ch.name}${(g.chans.get(ch.id) || {}).ann ? " (an announcement channel)" : ""}`;
    const to = g.timeouts.get(srv.me);
    if (to && to.until > Date.now()) return "timed out";
  }
  if (ch.plain) return null;
  if (ckCur(g, ch.id)) return (await chanKey(P, srv, ch.id)) ? null : `no key for #${ch.name} yet (a member's open Hive shares it within seconds)`;
  if (P.M.channelAi(srv, ch) === "none") return `#${ch.name} has no channel key yet (a member's open Hive makes one)`; // never under the server key: AI members have that
  if (A.ckDue(g, ch.id)) return `#${ch.name} is due a new channel key (a member's open Hive makes it)`;
  return null;
}

// ---------- posting ----------
async function sealFor(P, srv, room, obj, ch) {
  const M = P.M;
  if (ch && ch.plain) return { iv: "plaintext", ct: JSON.stringify(obj) };
  if (ch && ckCur(srv.g, ch.id)) {
    const k = await chanKey(P, srv, ch.id);
    if (!k) fail(`${P.name} has no key for #${ch.name}.`);
    const r = await M.seal(k.key, room, obj);
    return { iv: "c" + k.v + ":" + r.iv, ct: r.ct };
  }
  if (ch && M.channelAi(srv, ch) === "none") fail(`#${ch.name} is user only and has no channel key yet.`);
  const e = srv.g.epoch, raw = e ? srv.ks.k[e] : null;
  if (e && !raw) fail(`${P.name} doesn't have the server's current key.`);
  const r = await M.seal(e ? await aesKey(M.unb64u(raw)) : srv.key, room, obj);
  return { iv: (e ? "e" + e + ":" : "") + r.iv, ct: r.ct };
}
const writeToken = async (P, srv) => (srv.g.epoch ? hkdfHex(P.M.unb64u(srv.ks.k[srv.g.epoch]), "hive/write/v2") : srv.wt0);
// sign, seal and post one event (ch: a channel, or null for the settings log); again with the new key when it changed
async function postEvent(P, x, body, ch) {
  for (let i = 0; ; i++) {
    const M = use(P), srv = x.srv, room = ch ? ch.room : srv.metaRoom;
    const obj = ch ? { ...body, n: P.name } : { ...body, by: srv.lme, n: P.name };
    if (ch && (obj.k || "msg") === "msg") { obj.es = "native"; if (ch.plain) obj.ch = ch.name; }
    const signed = await M.signEvent(srv, room, obj, srv.who);
    const { iv, ct } = await sealFor(P, srv, room, signed, ch);
    const args = { p_server: srv.pid, p_room: room, p_iv: iv, p_ct: ct, p_token: await writeToken(P, srv) };
    const t0 = Date.now();
    try {
      let r;
      if (Number.isFinite(obj.exp)) {
        try { r = await rpc(P, "hive_post2", { ...args, p_expires_at: new Date(obj.exp).toISOString() }); } catch (e) { if (!/hive_post2/.test(e.message)) throw e; }
      }
      r ||= await rpc(P, "hive_post", args);
      M.noteClock({ created_at: r.created_at }, t0);
      return { id: String(r.id), at: r.created_at };
    } catch (e) {
      if (isFlood(e) && i < 2) { say("  (the database's flood brake: waiting 11 s)"); await sleep(11000); continue; }
      if (!isStale(e) || i >= 3) throw e;
      await sleep(700 * (i + 1));
      await refresh(P, x);
      const why = accessWhy(P, x.srv);
      if (why) fail(`${P.name}: ${why}.`);
    }
  }
}
// the roster entry of a person: {k:"member" | "profile", name, about, ek}, never bot: true. Remembered per server in
// the person's config, so it only goes out again when something changed.
async function ensurePerson(P, x) {
  const srv = x.srv, r = srv.g.roster.get(srv.me), conf = confOf(P);
  const sig = JSON.stringify([P.name, P.about, srv.who.ek]);
  const sent = (conf.demo && conf.demo.roster) || {};
  const k = !r || r.left ? "member" : r.name !== P.name || r.ek !== srv.who.ek || sent[x.pid] !== sig ? "profile" : null;
  if (!k) return false;
  await postEvent(P, x, { k, name: P.name, about: P.about, ek: srv.who.ek }, null);
  saveConf(P, (c) => ({ ...c, demo: { ...(c.demo || {}), roster: { ...((c.demo && c.demo.roster) || {}), [x.pid]: sig } } }));
  await refresh(P, x);
  return true;
}

// ---------- join ----------
// open the invite (counts one use), keep the join in the person's config like hive_add_server does
async function askToJoin(P, I) {
  const M = use(P), ik = await M.inviteKeys(M.unb64u(I));
  const had = pendingOf(confOf(P)).find((j) => j.inv === ik.id);
  if (had) return { pending: had };
  let res, b;
  try { res = await rpc(P, "hive_invite_open", { p_token: ik.open }); }
  catch (e) { if (e instanceof RpcError) fail(`${P.name} can't use the invite: ${e.message}`); throw e; }
  try { b = await M.unseal(ik.key, "hive/invite/" + ik.id, res.iv, res.ct); } catch { fail("This invite is damaged."); }
  if (!b || b.pid !== res.server || !/^[0-9a-f]{64}$/.test(b.pid || "") || typeof b.g !== "string") fail("This invite is damaged.");
  for (const x of await personServers(P)) if (x.pid === b.pid && !accessWhy(P, x.srv)) return { already: x };
  const j = { pid: b.pid, g: b.g, inv: ik.id, n: String(b.n || "Server").slice(0, 60), at: Date.now() };
  saveConf(P, (c) => ({ ...c, pendingJoins: [...pendingOf(c).filter((y) => y.pid !== j.pid), j] }));
  return { pending: j };
}
// one look at the lobby: the join request goes out if it isn't there; {secret} once a member let this person in
// what lookOnce already read of a lobby, per person and server: {last: highest row id, sent: my join request is in}.
// The join loop looks again only when a Realtime event says something happened (joinWaker); only rows newer than the
// last look come down each time.
const LOOKED = new Map();
async function lookOnce(P, j) {
  const M = use(P), who = P.who, lob = await M.lobbyKeys(M.unb64u(j.g));
  const lk = P.name + "|" + j.pid, seen = LOOKED.get(lk) || { last: 0, sent: false };
  LOOKED.set(lk, seen);
  let sent = seen.sent;
  const got = await rows(P, `room=eq.${lob.room}&server=eq.${j.pid}&id=gt.${seen.last}&select=id,server,room,iv,ct,created_at&order=id.asc&limit=1000`);
  for (const row of got) {
    seen.last = Math.max(seen.last, Number(row.id) || 0);
    let p;
    try { p = await M.unseal(lob.key, row.room, row.iv, row.ct); } catch { continue; }
    if (!p || typeof p !== "object") continue;
    if (p.k === "join" && p.s === who.uid && p.inv === j.inv) { sent = seen.sent = true; continue; }
    if (p.k !== "grant" || p.u !== who.uid || !Array.isArray(p.w)) continue;
    for (const w of p.w) {
      if (!w || w.u !== who.uid) continue;
      const x = await M.unwrapFrom(who, j.pid, p.epk, w);
      const secret = x && typeof x.s === "string" ? M.secretFrom(x.s) : null;
      if (secret && (await M.deriveServer(secret)).pid === j.pid) return { secret }; // only the real server's secret
    }
  }
  if (!sent) {
    const body = await M.signEvent({ id: j.pid, lme: null }, lob.room, { k: "join", inv: j.inv, ek: who.ek, name: P.name }, who);
    const { iv, ct } = await M.seal(lob.key, lob.room, body);
    try { await rpc(P, "hive_post", { p_server: j.pid, p_room: lob.room, p_iv: iv, p_ct: ct, p_token: lob.token }); }
    catch (e) { if (isStale(e)) return { gone: "the invite expired or was revoked before the join request went out" }; throw e; }
  }
  return { waiting: true };
}
// channels this person may see that need their own key, and which of them it doesn't have yet
async function keyNeeds(P, srv) {
  const need = [], missing = [];
  for (const id of srv.chOrder) {
    const ch = srv.channels.get(id);
    if (!ch || ch.plain) continue;
    if (srv.g.secured && !(P.M.aiRules.permsIn(srv.g, srv.me, id) & P.M.P.VIEW_CHANNEL)) continue;
    if (!ckCur(srv.g, id) && P.M.channelAi(srv, ch) !== "none") continue; // the server key does
    need.push(ch.name);
    if (!ckCur(srv.g, id) || !(await chanKey(P, srv, id))) missing.push(ch.name);
  }
  return { need, missing };
}

// join: wait for something to happen instead of asking the database every few seconds. A Realtime subscription per
// server (filter server=eq.<id>: the lobby's rows, the grant, the settings log with the keys); any INSERT there, or the
// subscription going live (first time, after a reconnect: a catch-up), ends next(). No socket: next() just waits out ms.
function joinWaker() {
  const sb = sbSettings(), chans = new Map();
  let wake = null, pending = false, sock = null;
  const fire = () => { if (wake) wake(); else pending = true; };
  try { sock = sharedSocket({ url: sb.url, apikey: sb.key, log: () => {}, label: "realtime" }); } catch (e) { say(`(no live updates: ${e.message})`); }
  return {
    watch(id) {
      if (!sock || !id || chans.has(id)) return;
      const ch = sock.channel("demo-join:" + id, { pg: ["server=eq." + id], label: "join" });
      ch.onRow(fire); ch.onState((st) => { if (st === "live") fire(); });
      chans.set(id, ch);
    },
    next(ms) {
      if (pending) { pending = false; return Promise.resolve("event"); }
      return new Promise((ok) => { const t = setTimeout(() => { wake = null; ok("timer"); }, Math.max(0, ms)); wake = () => { clearTimeout(t); wake = null; pending = false; ok("event"); }; });
    },
    close() { for (const ch of chans.values()) ch.leave(); chans.clear(); },
  };
}

async function cmdJoin(o) {
  const dir = demoDir(o.dir), script = loadScript(o.script), wait = Math.max(0, Number(o.wait ?? 300)) * 1000;
  const link = o.invite || process.env.HIVE_DEMO_INVITE || "";
  const people = pick(script, o.only);
  let I = null;
  if (link) {
    // (inviteFrom of any person's module: the same function)
    const M = await personModule(people[0].id);
    I = M.inviteFrom(link);
    if (!I) fail("That is not a Hive invite link (it should end in #i. followed by 43 characters). Make one in Hive: Server settings → Invites.");
  }
  const list = [];
  for (const p of people) {
    const P = await openPerson(dir, script, p, { create: true });
    const st = { P, stage: "ask", note: "" };
    if (I) {
      const r = await askToJoin(P, I);
      if (r.already) { st.stage = "in"; st.x = r.already; }
      else st.j = r.pending;
    } else {
      const pend = pendingOf(confOf(P));
      if (pend.length) st.j = pend[pend.length - 1];
      else { st.stage = "skip"; st.note = "nothing to wait for (give --invite)"; }
    }
    list.push(st);
  }
  if (list.every((s) => s.stage === "skip")) fail("No invite given and no join waiting. Use: join --invite <invite link> (Server settings → Invites in Hive; allow at least " + people.length + " uses).");
  say(`Demo people: ${list.map((s) => s.P.name).join(", ")}. Folder: ${dir}`);
  if (list.some((s) => s.stage === "ask")) say("Asked to join. Keep Hive open on one of your devices: it lets them in on its own within seconds.");
  const end = Date.now() + wait;
  let last = "", lastAt = 0;
  const waker = joinWaker();
  let why = "event";
  try {
  for (;;) {
    if (why === "event") for (const s of list) { // the database only when something happened (or the first time)
      try {
        if (s.stage === "ask") {
          const r = await lookOnce(s.P, s.j);
          if (r.gone) { s.stage = "fail"; s.note = r.gone; saveConf(s.P, (c) => ({ ...c, pendingJoins: pendingOf(c).filter((y) => y.pid !== s.j.pid) })); }
          else if (r.secret) {
            saveConf(s.P, (c) => ({ ...c, servers: [...new Set([...(c.servers || []), r.secret])], pendingJoins: pendingOf(c).filter((y) => y.pid !== s.j.pid) }));
            s.stage = "in";
            s.x = await personServer(s.P, s.j.pid);
          }
        }
        if (s.stage === "in") {
          if (!s.x) s.x = await personServer(s.P, s.j.pid); else await refresh(s.P, s.x);
          const why = s.x ? accessWhy(s.P, s.x.srv) : "not configured";
          if (why && /current key/.test(why)) s.note = "let in, waiting for the key";
          else if (why) { s.stage = "fail"; s.note = why; }
          else { await ensurePerson(s.P, s.x); s.stage = "keys"; }
        }
        if (s.stage === "keys") {
          await refresh(s.P, s.x);
          const k = await keyNeeds(s.P, s.x.srv);
          s.note = k.missing.length ? `in; channel keys ${k.need.length - k.missing.length}/${k.need.length}` : "";
          if (!k.missing.length) { s.stage = "done"; s.note = `in "${s.x.srv.name}"${k.need.length ? `, all ${k.need.length} channel keys` : ""}`; }
          else s.missing = k.missing;
        }
      } catch (e) {
        if (!(e instanceof DemoError)) throw e;
        s.stage = "fail"; s.note = e.message;
      }
    }
    const line = list.map((s) => `${s.P.name}: ${s.stage === "ask" ? "waiting to be let in" : s.stage === "done" ? "in" : s.note || s.stage}`).join(" | ");
    const left = list.filter((s) => s.stage === "ask" || s.stage === "in" || s.stage === "keys");
    if (line !== last || Date.now() - lastAt > 30000) { say(`[${Math.round((wait - Math.max(0, end - Date.now())) / 1000)} s] ${line}`); last = line; lastAt = Date.now(); }
    if (!left.length || Date.now() >= end) break;
    for (const s of left) { waker.watch(s.j && s.j.pid); if (s.x && s.x.srv) waker.watch(s.x.srv.id); }
    why = await waker.next(Math.min(end - Date.now(), 30000)); // an event, or 30 s for the status line (no request then)
  }
  } finally { waker.close(); }
  say("");
  for (const s of list) {
    if (s.stage === "done") say(`  ok  ${s.P.name}: ${s.note}`);
    else if (s.stage === "ask") say(`  ..  ${s.P.name}: still waiting to be let in. Keep Hive open and run "join" again (no new invite needed), or let them in by hand if the server approves joins.`);
    else if (s.stage === "keys" || s.stage === "in") say(`  ..  ${s.P.name}: in, but still waiting for ${s.missing ? "the keys of #" + s.missing.join(", #") : "the server key"}. Keep Hive open and run "join" or "status" again.`);
    else if (s.stage === "skip") say(`  --  ${s.P.name}: ${s.note}`);
    else say(`  !!  ${s.P.name}: ${s.note}`);
  }
  const bad = list.filter((s) => s.stage === "fail").length, open = list.filter((s) => !["done", "fail", "skip"].includes(s.stage)).length;
  return bad ? 1 : open ? 2 : 0;
}

// ---------- post ----------
const stateFile = (dir, pid) => join(dir, `posted-${pid.slice(0, 16)}.json`);
function loadState(path, again) {
  const s = again ? null : readJson(path);
  return s && s.v === 1 && s.posts && s.reacts ? s : { v: 1, posts: {}, reacts: {} };
}
const keyOf = (ch, i) => `${ch}#${i}`;
const rnd = ([a, b]) => (a + Math.random() * (b - a)) * 1000;
const short = (t, n = 70) => (t.length > n ? t.slice(0, n - 1) + "…" : t).replace(/\n/g, " ");

async function cmdPost(o) {
  const dir = demoDir(o.dir), script = loadScript(o.script), gap = parseGap(o.gap), dry = !!o["dry-run"];
  if (!o.server) fail(`Which server? post --server "<server name>"`);
  const only = o.channel ? String(o.channel).replace(/^#/, "").toLowerCase() : null;
  const blocks = script.channels.filter((c) => !only || c.channel.toLowerCase() === only);
  if (!blocks.length) fail(`The script has no channel "${o.channel}".`);
  // the people: who is in the server, and what they may do
  const ppl = new Map();
  for (const p of script.people) {
    const P = await openPerson(dir, script, p);
    const st = { P, why: null, x: null };
    if (!P) st.why = "hasn't joined yet (run join)";
    else {
      st.x = await personServer(P, o.server);
      if (!st.x) st.why = pendingOf(confOf(P)).length ? "still waiting to be let in (run join)" : `not in "${o.server}" (run join with an invite of that server)`;
      else st.why = accessWhy(P, st.x.srv);
    }
    ppl.set(p.id, st);
  }
  const anyIn = [...ppl.values()].find((s) => s.x);
  const pid = anyIn ? anyIn.x.pid : null;
  const sPath = pid ? stateFile(dir, pid) : null;
  const state = sPath ? loadState(sPath, !!o.again) : { v: 1, posts: {}, reacts: {} };
  if (!dry && !anyIn) fail(`None of the demo people is in "${o.server}" yet. Run: node tools/demo-users.mjs join --invite <invite link>`);
  if (!dry && o.again && sPath) say("--again: posting the whole script again.");
  // roster entries first (name, demo bio), so the first message already shows the right name
  if (!dry) for (const s of ppl.values()) if (s.x && !s.why) {
    try { await ensurePerson(s.P, s.x); } catch (e) { if (!(e instanceof DemoError)) throw e; s.why = e.message; }
  }
  // plan
  const plan = [], skipped = [];
  for (const b of blocks) {
    for (let i = 0; i < b.messages.length; i++) {
      const m = b.messages[i], k = keyOf(b.channel, i), s = ppl.get(m.by);
      const item = { b, i, m, k, s, done: !!state.posts[k], why: null, reacts: [] };
      if (!item.done) {
        if (s.why || !s.x) item.why = `${s.P ? s.P.name : m.by}: ${s.why}`;
        else {
          const ch = chanByName(s.x.srv, b.channel);
          item.ch = ch;
          item.why = !ch ? `no channel #${b.channel} in "${s.x.srv.name}"` : await chanWhy(s.P, s.x.srv, ch);
          if (item.why && !/^no channel/.test(item.why)) item.why = `${s.P.name} ${item.why}`;
        }
      }
      for (const r of m.react || []) {
        const rk = `${k}|${r.by}|${r.emoji}`, rs = ppl.get(r.by);
        const ri = { r, rk, s: rs, done: !!state.reacts[rk], why: null };
        if (!ri.done) {
          if (rs.why || !rs.x) ri.why = `${rs.P ? rs.P.name : r.by}: ${rs.why}`;
          else { const ch = chanByName(rs.x.srv, b.channel); ri.ch = ch; ri.why = !ch ? `no channel #${b.channel}` : await chanWhy(rs.P, rs.x.srv, ch, true); }
        }
        item.reacts.push(ri);
      }
      plan.push(item);
    }
  }
  if (dry) {
    say(`Dry run for "${o.server}": nothing is posted.${sPath ? "" : " (No demo person is in that server yet, so channels and permissions aren't checked.)"}`);
    let cur = null;
    for (const it of plan) {
      if (it.b !== cur) { cur = it.b; say(`\n#${it.b.channel}${it.b.optional ? " (optional)" : ""}`); }
      const p = script.people.find((x) => x.id === it.m.by);
      const tag = it.done ? " [posted already]" : it.why && sPath ? ` [skip: ${it.why}]` : "";
      say(`  ${String(it.i).padStart(2)} ${p.name}${it.m.reply_to != null ? ` ↳${it.m.reply_to}` : ""}: ${short(it.m.text)}${tag}`);
      for (const ri of it.reacts) say(`       + ${ri.r.emoji} by ${script.people.find((x) => x.id === ri.r.by).name}${ri.done ? " [posted already]" : ri.why && sPath ? ` [skip: ${ri.why}]` : ""}`);
    }
    const todo = plan.filter((x) => !x.done && !(x.why && sPath)).length;
    say(`\n${plan.length} messages in the script, ${plan.filter((x) => x.done).length} posted already, ${todo} would be posted now.`);
    return 0;
  }
  // post
  let posted = 0, reacted = 0, first = true;
  const saveState = () => writeJson(sPath, state);
  let cur = null;
  for (const it of plan) {
    if (it.b !== cur) { cur = it.b; say(`#${it.b.channel}`); }
    if (!it.done && it.why) {
      if (!it.b.optional) skipped.push(`#${it.b.channel} ${it.i}: ${it.why}`);
      say(`  skip ${it.i}: ${it.why}`);
    } else if (!it.done) {
      if (!first) await sleep(rnd(gap));
      first = false;
      const body = { k: "msg", t: it.m.text };
      if (it.m.reply_to != null) { const t = state.posts[keyOf(it.b.channel, it.m.reply_to)]; if (t) body.re = t.id; }
      if (it.ch.ttl) body.exp = Math.round(it.s.P.M.nowDb() + it.ch.ttl * 1000);
      try {
        const r = await postEvent(it.s.P, it.s.x, body, it.ch);
        state.posts[it.k] = { id: r.id, by: it.m.by, at: r.at, ...(body.exp ? { exp: body.exp } : {}) };
        saveState();
        posted++;
        say(`  ${it.s.P.name}: ${short(it.m.text, 60)}`);
      } catch (e) { return stopped(e, `#${it.b.channel} message ${it.i} (${it.s.P.name})`, posted, reacted); }
    }
    const target = state.posts[it.k];
    for (const ri of it.reacts) {
      if (ri.done || !target) continue;
      if (ri.why) { skipped.push(`#${it.b.channel} ${it.i} ${ri.r.emoji}: ${ri.why}`); continue; }
      await sleep(Math.min(rnd(gap), 1500));
      try {
        await postEvent(ri.s.P, ri.s.x, { k: "react", ref: target.id, e: ri.r.emoji, on: true, ...(target.exp ? { exp: target.exp } : {}) }, ri.ch);
        state.reacts[ri.rk] = true;
        saveState();
        reacted++;
        say(`    + ${ri.r.emoji} ${ri.s.P.name}`);
      } catch (e) { return stopped(e, `a reaction in #${it.b.channel} (${ri.s.P.name})`, posted, reacted); }
    }
  }
  say(`\nDone: ${posted} message${posted === 1 ? "" : "s"} and ${reacted} reaction${reacted === 1 ? "" : "s"} posted${posted + reacted === 0 ? " (everything was posted already; --again posts it all once more)" : ""}.`);
  if (skipped.length) { say(`Skipped ${skipped.length}:`); for (const l of skipped) say("  - " + l); }
  return skipped.length ? 3 : 0;
}
function stopped(e, where, posted, reacted) {
  if (!(e instanceof DemoError)) throw e;
  console.error(`\nStopped at ${where}: ${e.message}`);
  console.error(`Posted before that: ${posted} messages, ${reacted} reactions (saved). Run the same command again to go on from here.`);
  return 1;
}

// ---------- status ----------
async function cmdStatus(o) {
  const dir = demoDir(o.dir), script = loadScript(o.script);
  say(`Folder: ${dir}`);
  let any = false;
  for (const p of script.people) {
    const P = await openPerson(dir, script, p);
    if (!P) { say(`\n${p.name}: not made yet (join makes it)`); continue; }
    any = true;
    say(`\n${P.name}  (member id #${P.who.uid.slice(0, 6)}, a person, not a bot)`);
    const conf = confOf(P);
    for (const j of pendingOf(conf)) say(`  waiting to be let in: "${j.n}" since ${new Date(j.at).toISOString().slice(0, 16).replace("T", " ")}`);
    const list = await personServers(P);
    if (!list.length && !pendingOf(conf).length) say("  in no server");
    for (const x of list) {
      const srv = x.srv, why = accessWhy(P, srv), r = srv.g.roster.get(srv.me);
      const k = why ? null : await keyNeeds(P, srv);
      const st = why || (!r || r.left ? "let in, roster entry not posted yet (post or join does it)" : `in${k.missing.length ? `, missing keys: #${k.missing.join(", #")}` : k.need.length ? `, all ${k.need.length} channel keys` : ""}`);
      say(`  "${srv.name || "?"}": ${st}`);
    }
  }
  for (const f of existsSync(dir) ? readdirSync(dir).filter((f) => /^posted-[0-9a-f]{16}\.json$/.test(f)) : []) {
    const s = readJson(join(dir, f));
    if (s && s.posts) say(`\nPosted (${f}): ${Object.keys(s.posts).length} messages, ${Object.keys(s.reacts || {}).length} reactions`);
  }
  if (!any) say(`\nNo demo people yet. Start with: node tools/demo-users.mjs join --invite <invite link>`);
  return 0;
}

// ---------- leave ----------
async function cmdLeave(o) {
  const dir = demoDir(o.dir), script = loadScript(o.script);
  if (!o.server) fail(`Which server? leave --server "<server name>"`);
  const names = [];
  for (const p of pick(script, o.only)) {
    const P = await openPerson(dir, script, p);
    if (!P) continue;
    const x = await personServer(P, o.server);
    if (x) {
      names.push(P.name);
      const why = accessWhy(P, x.srv), r = x.srv.g.roster.get(x.srv.me);
      if (!why && r && !r.left) {
        try { await postEvent(P, x, { k: "leave" }, null); say(`  ${P.name}: left "${x.srv.name}"`); }
        catch (e) { if (!(e instanceof DemoError)) throw e; say(`  ${P.name}: couldn't post "leave" (${e.message})`); }
      } else say(`  ${P.name}: ${why || "not on the member list"}`);
      saveConf(P, (c) => ({ ...c, servers: (c.servers || []).filter((s) => P.M.secretFrom(s) !== x.srv.secret) }));
    }
    saveConf(P, (c) => ({ ...c, pendingJoins: [] }));
    if (o.forget) { try { unlinkSync(P.path); say(`  ${P.name}: identity file deleted`); } catch {} }
  }
  if (!names.length) { say(`None of the demo people is in "${o.server}".`); return 0; }
  say(`\nThey left the member list. Leaving doesn't change the server key (the same as when a person leaves in the app),`);
  say(`so these identities could still read new messages with the old key. For a clean cut, kick them in Hive BEFORE`);
  say(`running leave (right-click the name → Kick: the key changes): ${names.join(", ")}.`);
  say(`Already ran leave? Server settings → Reset server key does the same.`);
  if (o.forget) for (const f of existsSync(dir) ? readdirSync(dir).filter((f) => /^posted-[0-9a-f]{16}\.json$/.test(f)) : []) try { unlinkSync(join(dir, f)); } catch {}
  return 0;
}

function pick(script, only) {
  if (!only) return script.people;
  const want = String(only).split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const list = script.people.filter((p) => want.includes(p.id));
  if (!list.length) fail(`--only: none of ${want.join(", ")} is in the script (${script.people.map((p) => p.id).join(", ")}).`);
  return list;
}

const HELP = `Demo people for a Hive test server (made-up members labelled "(demo)", not bots).

  node tools/demo-users.mjs join --invite <invite link>     ask to join; wait until a member's open Hive lets them in
  node tools/demo-users.mjs post --server "<name>" [--dry-run] [--again] [--gap 2-6] [--channel <name>]
  node tools/demo-users.mjs status
  node tools/demo-users.mjs leave --server "<name>" [--forget]

  --dir <folder> (default ~/.hive-demo-users)  --script <file> (default tools/demo-users.json)  --only sanne,daan  --wait 300
  The invite can also come from env HIVE_DEMO_INVITE. Make it with enough uses for every demo person.`;

export async function main(argv) {
  const { cmd, opts } = parseArgs(argv);
  if (!cmd || opts.help || cmd === "help") { say(HELP); return cmd ? 0 : 1; }
  switch (cmd) {
    case "join": return cmdJoin(opts);
    case "post": return cmdPost(opts);
    case "status": return cmdStatus(opts);
    case "leave": return cmdLeave(opts);
    default: fail(`Unknown command "${cmd}". ${HELP}`);
  }
}

const isMain = (() => { try { return realpathSync(process.argv[1] || "").toLowerCase() === realpathSync(fileURLToPath(import.meta.url)).toLowerCase(); } catch { return false; } })();
if (isMain) {
  main(process.argv.slice(2)).then((code) => process.exit(code ?? 0), (e) => {
    console.error(e instanceof DemoError ? e.message : (e && e.stack) || String(e));
    process.exit(1);
  });
}
