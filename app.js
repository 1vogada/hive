(() => {
"use strict";

// =====================================================================
// Hive: end-to-end encrypted servers and channels on a static page.
//
// Every server has a 32-byte secret. The invite link is  <page>#<secret>.
// The part after # never leaves the browser. From the secret we derive:
//   key       AES-GCM key for everything in the server
//   id        public hash that groups the server's rows in the database
//   metaRoom  hash of the server's settings log (name, channels)
//   room(ch)  hash for each channel
// The database only sees those hashes and ciphertext.
//
// Exception: a channel created as "not encrypted" stores its rows as plain
// JSON (iv = "plaintext") so tools like Claude can read it with the public key.
//
// Rows in a channel are events: msg, edit, del, react. Edits/deletes only
// count when they come from the same sender id as the original message.
// =====================================================================

const $ = (id) => document.getElementById(id);
const enc = new TextEncoder();
const dec = new TextDecoder();
const cfg = window.CHAT_CONFIG || {};
// ?demo in the address forces demo mode (handy for testing without touching the real database)
const DEMO = !cfg.supabaseUrl || !cfg.supabaseAnonKey || new URLSearchParams(location.search).has("demo");
const MAX_LEN = 2000;
const HISTORY = 200;
const PAGE = 1000;          // rows per request when reading forward by id (Supabase's own max is 1000)
const MAX_PAGES = 30;       // per full read of one room: anyone with the public key can flood a room with junk rows
const GROUP_MS = 5 * 60 * 1000;
const PLAIN_IV = "plaintext";
const QUICK = ["👍", "❤️", "😂", "😭", "🔥", "💀"];
// only used when the full emoji list (emojibase-data, loaded from jsDelivr) can't be fetched
const FALLBACK_EMOJI = [
  "😀", "😁", "😂", "🤣", "😭", "🥲", "😅", "😊", "😍", "🥰", "😘", "😎", "🤓", "🤔", "🤨", "😐", "🙄", "😏", "😬", "😮",
  "😱", "😳", "🥺", "😢", "😤", "😡", "🤬", "🤯", "😴", "🤤", "🤢", "🤮", "🥵", "🥶", "😈", "💀", "☠️", "👻", "🤡", "💩",
  "👍", "👎", "👌", "✌️", "🤞", "🤙", "👋", "👏", "🙌", "🙏", "💪", "🫡", "🫶", "👀", "🧠", "🫩", "🤫", "🤧", "🥀", "💔",
  "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "💯", "🔥", "✨", "⭐", "🎉", "🎊", "✅", "❌", "⚠️", "❓", "❗", "💤",
  "🐝", "🍯", "🌻", "🐶", "🐱", "🐸", "🦆", "🍕", "🍔", "🍟", "🌮", "🍺", "☕", "🎮", "💻", "📱", "🖨️", "📦", "🚀", "🏆",
  "😔", "😮", "✌️", "💯",
];
const MAX_FILE = 10 * 1024 * 1024;
const MAX_FILES = 10;
const BUCKET = "hive";

// ---------- helpers ----------
function b64u(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64u(str) {
  str = str.replace(/-/g, "+").replace(/_/g, "/");
  while (str.length % 4) str += "=";
  return Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
}
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const rand = (n) => b64u(crypto.getRandomValues(new Uint8Array(n)));
// ?demo=alice / ?demo=bob: a test identity per tab. It gets its own copy of every per-user key
// (name, sender ids, saved servers, settings...), while the shared demo "database"
// (hive-demo-*) stays common, so two tabs act as two different people in the same servers.
// Plain ?demo (or a real setup) uses the keys as they are.
const DEMO_USER = DEMO ? (new URLSearchParams(location.search).get("demo") || "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 20) : "";
const userKey = (k) => (DEMO_USER && !k.startsWith("hive-demo-") ? "hive-as-" + DEMO_USER + ":" + k : k);
const store = {
  get(k) { try { return localStorage.getItem(userKey(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(userKey(k), v); } catch {} },
  del(k) { try { localStorage.removeItem(userKey(k)); } catch {} },
  json(k, d) { try { return JSON.parse(localStorage.getItem(userKey(k))) ?? d; } catch { return d; } },
};
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2200);
}
function clean(s, max) { return String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max); }
function channelSlug(s) { return clean(s, 40).toLowerCase().replace(/[^a-z0-9\-_ ]/g, "").replace(/ /g, "-") || "channel"; }
function colorFor(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 45% 45%)`;
}
function initials(name) {
  const parts = clean(name, 40).split(" ").filter(Boolean);
  if (!parts.length) return "?";
  return ([...parts[0]][0] + (parts[1] ? [...parts[1]][0] : "")).toUpperCase();
}
function inviteUrl(secret) { return location.origin + location.pathname + "#" + secret; }
// The secret never stays in the address bar (screen sharing, screenshots, synced history).
// Keeps ?demo=... so a demo tab stays a demo tab.
function clearHash() { if (location.hash) history.replaceState(null, "", location.pathname + location.search); }
function secretFrom(text) {
  const s = String(text || "").trim();
  const frag = s.includes("#") ? s.slice(s.lastIndexOf("#") + 1) : s;
  try { return unb64u(frag).length === 32 ? frag : null; } catch { return null; }
}
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg || "Copied"); }
  catch { ask({ title: "Copy this", value: text, max: 4000 }); }
}
const isTouch = matchMedia("(hover: none)").matches;

// ---------- crypto ----------
async function deriveServer(secret) {
  const raw = unb64u(secret);
  if (raw.length !== 32) throw new Error("bad secret");
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey", "deriveBits"]);
  const hk = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) });
  const bits = async (info) => hex(await crypto.subtle.deriveBits(hk(info), ikm, 256));
  return {
    key: await crypto.subtle.deriveKey(hk("hive/aes-gcm/v1"), ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
    id: await bits("hive/server/v1"),
    metaRoom: await bits("hive/meta/v1"),
    roomFor: (channelId) => bits("hive/channel/v1/" + channelId),
  };
}
async function seal(key, aad, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, enc.encode(JSON.stringify(obj)));
  return { iv: b64u(iv), ct: b64u(new Uint8Array(ct)) };
}
async function unseal(key, aad, iv, ct) {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv), additionalData: enc.encode(aad) }, key, unb64u(ct));
  return JSON.parse(dec.decode(pt));
}

// ---------- identity and signatures ----------
// One ECDSA P-256 key pair per person (each ?demo=<name> tab is its own person), kept in localStorage
// as JWK ("hive-identity"). uid = b64u(sha256(raw public key)).slice(0, 22) is the id others see.
// A signed event keeps the old fields at the top level, so older clients still read it:
//   {k, ...fields, n, s: uid, v: 2, nc: 12-byte nonce, ts: ms, pk: raw public key, sig}
//   sig = ECDSA-SHA256 over canon(event without sig) + "|" + server id + "|" + room
// It counts when the signature checks out, uid == hash(pk), no earlier row used the same nonce, and
// ts is within 10 minutes of the row's created_at. Results are cached by row id, keys by pk.
const ID = { uid: "", pk: "", priv: null, ready: null };
const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
const ECDSA_SIG = { name: "ECDSA", hash: "SHA-256" };
const TS_SKEW = 10 * 60 * 1000;
const CLOCK = { off: 0 }; // the database's clock minus mine (from my own inserts), so ts lands in the window
const UID_RE = /^[A-Za-z0-9_-]{22}$/;
async function uidOf(raw) { return b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", raw))).slice(0, 22); }
function loadIdentity() {
  if (!ID.ready) ID.ready = (async () => {
    const saved = store.json("hive-identity", null);
    let priv = null, pub = null;
    if (saved && saved.priv && saved.pub) {
      try {
        priv = await crypto.subtle.importKey("jwk", saved.priv, ECDSA, true, ["sign"]);
        pub = await crypto.subtle.importKey("jwk", saved.pub, ECDSA, true, ["verify"]);
      } catch (e) { console.error("identity unreadable, making a new one", e); priv = null; }
    }
    if (!priv) {
      const kp = await crypto.subtle.generateKey(ECDSA, true, ["sign", "verify"]);
      priv = kp.privateKey; pub = kp.publicKey;
      store.set("hive-identity", JSON.stringify({ v: 1, at: Date.now(), priv: await crypto.subtle.exportKey("jwk", priv), pub: await crypto.subtle.exportKey("jwk", pub) }));
    }
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pub));
    ID.priv = priv; ID.pk = b64u(raw); ID.uid = await uidOf(raw);
    return ID;
  })();
  return ID.ready;
}
// canonical JSON: keys sorted at every level, undefined left out (what JSON.parse gives back)
function canon(v) {
  if (Array.isArray(v)) return "[" + v.map((x) => canon(x === undefined ? null : x)).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
const FX_KINDS = new Set(["edit", "del", "react"]);
async function signEvent(s, room, body) {
  await loadIdentity();
  const o = JSON.parse(JSON.stringify({ ...body, s: ID.uid, v: 2, nc: rand(12), ts: Math.round(Date.now() + CLOCK.off), pk: ID.pk }));
  delete o.sig;
  // lme: my old random sender id, so my edits/deletes/reactions still reach messages I sent before signing
  if (FX_KINDS.has(o.k) && s.lme && s.lme !== ID.uid) o.lme = s.lme;
  const sig = await crypto.subtle.sign(ECDSA_SIG, ID.priv, enc.encode(canon(o) + "|" + s.id + "|" + room));
  o.sig = b64u(new Uint8Array(sig));
  return o;
}
function noteClock(row, t0) {
  const at = row && Date.parse(row.created_at);
  if (!at) return;
  const off = at - (t0 + Date.now()) / 2;
  CLOCK.off = Math.abs(off) < 2000 || Math.abs(off) > 7 * 86400e3 ? 0 : off;
}
const pkCache = new Map(); // pk -> Promise<{key, uid} | null>
function importPk(pk) {
  let p = pkCache.get(pk);
  if (!p) {
    p = (async () => {
      try {
        const raw = unb64u(pk);
        if (raw.length !== 65) return null;
        return { key: await crypto.subtle.importKey("raw", raw, ECDSA, false, ["verify"]), uid: await uidOf(raw) };
      } catch { return null; }
    })();
    if (pkCache.size > 5000) pkCache.clear();
    pkCache.set(pk, p);
  }
  return p;
}
// {ok: true, uid} or {ok: false, why: "unsigned" | "bad" | "stale" | "replay"}
async function verifyRow(s, row, p) {
  const key = String(row.id);
  const hit = s.verCache.get(key);
  if (hit) return hit;
  const r = await verifyEvent(s, row, p);
  if (!s.verCache.has(key)) s.verCache.set(key, r);
  return s.verCache.get(key);
}
async function verifyEvent(s, row, p) {
  if (!p || typeof p !== "object" || p.v !== 2 || typeof p.sig !== "string") return { ok: false, why: "unsigned" };
  if (typeof p.pk !== "string" || typeof p.s !== "string" || !UID_RE.test(p.s) || typeof p.nc !== "string" || p.nc.length < 8 || p.nc.length > 40 || typeof p.ts !== "number") return { ok: false, why: "bad" };
  if (!(Math.abs(p.ts - Date.parse(row.created_at)) <= TS_SKEW)) return { ok: false, why: "stale" };
  const k = await importPk(p.pk);
  if (!k || k.uid !== p.s) return { ok: false, why: "bad" };
  const { sig, ...rest } = p;
  let good = false;
  try { good = await crypto.subtle.verify(ECDSA_SIG, k.key, unb64u(sig), enc.encode(canon(rest) + "|" + s.id + "|" + row.room)); } catch {}
  if (!good) return { ok: false, why: "bad" };
  // the same signed event copied into another row is a replay; the lowest row id keeps it
  const id = Number(row.id), prev = s.nonces.get(p.nc);
  if (prev != null && prev !== id) {
    if (prev < id) return { ok: false, why: "replay" };
    s.verCache.set(String(prev), { ok: false, why: "replay" });
  }
  s.nonces.set(p.nc, id);
  return { ok: true, uid: p.s };
}

// ---------- transport ----------
// One connection per server. Handlers: row(row), presence([{key,iv,ct}]), typing({iv,ct}), status(s)
// history(room, {afterId}) returns up to PAGE rows with a higher id, oldest id first;
// history(room, {beforeId}) / history(room) the newest HISTORY rows (below beforeId), oldest id first.
let sbClient = null;
// one Supabase client for everything (chat and accounts), made on first use
function getSb() {
  if (!sbClient) {
    sbClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return sbClient;
}
function supabaseConn(serverId, me, h) {
  const sb = getSb();
  let tracked = null, live = false;
  const ch = sb.channel("hive:" + serverId.slice(0, 24), { config: { presence: { key: me }, broadcast: { self: false } } });
  ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "server=eq." + serverId },
      (p) => h.row(p.new))
    .on("presence", { event: "sync" }, () => {
      const list = [];
      for (const [key, metas] of Object.entries(ch.presenceState())) {
        const m = metas[metas.length - 1];
        if (m && m.iv && m.ct) list.push({ key, iv: m.iv, ct: m.ct });
      }
      h.presence(list);
    })
    .on("broadcast", { event: "typing" }, ({ payload }) => h.typing(payload))
    .on("broadcast", { event: "ack" }, ({ payload }) => h.ack && h.ack(payload))
    .subscribe((status) => {
      live = status === "SUBSCRIBED";
      h.status(status);
      if (live && tracked) ch.track(tracked).catch(() => {});
    });

  return {
    // Paging goes by row id (bigint, given out by the database in insert order), never by
    // created_at: a row can carry a created_at up to a minute ahead, which would hide rows after it.
    async history(room, { afterId = null, beforeId = null } = {}) {
      let q = sb.from("messages").select("id,room,iv,ct,created_at").eq("room", room);
      if (afterId != null) {
        const { data, error } = await q.gt("id", afterId).order("id", { ascending: true }).limit(PAGE);
        if (error) throw error;
        return data;
      }
      if (beforeId != null) q = q.lt("id", beforeId);
      const { data, error } = await q.order("id", { ascending: false }).limit(HISTORY);
      if (error) throw error;
      return data.reverse();
    },
    async send(room, iv, ct) {
      const { data, error } = await sb.from("messages").insert({ server: serverId, room, iv, ct })
        .select("id,room,iv,ct,created_at").single();
      if (error) throw error;
      return data;
    },
    track(iv, ct) { tracked = { iv, ct }; if (live) ch.track(tracked).catch(() => {}); },
    typing(iv, ct) { if (live) ch.send({ type: "broadcast", event: "typing", payload: { iv, ct } }).catch(() => {}); },
    ack(iv, ct) { if (live) ch.send({ type: "broadcast", event: "ack", payload: { iv, ct } }).catch(() => {}); },
    async upload(path, bytes, type) {
      const { error } = await sb.storage.from(BUCKET).upload(path, new Blob([bytes], { type }), { contentType: type, upsert: false });
      if (error) throw error;
    },
    fileUrl(path) { return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl; },
    async download(path) {
      const r = await fetch(this.fileUrl(path));
      if (!r.ok) throw new Error("HTTP " + r.status);
      return new Uint8Array(await r.arrayBuffer());
    },
    close() { sb.removeChannel(ch); },
  };
}

// Demo: same interface, but over BroadcastChannel + localStorage (tabs of one browser only).
function demoConn(serverId, me, h) {
  const rowsKey = "hive-demo-rows-" + serverId;
  const seqKey = "hive-demo-seq-" + serverId; // last row id handed out, like the database's id sequence
  const bc = new BroadcastChannel("hive-demo-" + serverId);
  const peers = new Map();
  let tracked = null;
  const load = () => {
    const all = store.json(rowsKey, []);
    if (all.some((r) => typeof r.id !== "number")) { // rows saved before demo ids were numbers
      all.forEach((r, i) => { r.id = i + 1; });
      store.set(rowsKey, JSON.stringify(all));
      store.set(seqKey, String(Math.max(Number(store.get(seqKey)) || 0, all.length)));
    }
    return all;
  };
  const byId = (a, b) => a.id - b.id;
  const emitPresence = () => {
    const now = Date.now();
    for (const [k, p] of peers) if (now - p.at > 20000) peers.delete(k);
    const list = [...peers].map(([key, p]) => ({ key, iv: p.iv, ct: p.ct }));
    if (tracked) list.push({ key: me, ...tracked });
    h.presence(list);
  };
  const announce = () => { if (tracked) bc.postMessage({ type: "here", key: me, ...tracked }); };
  const files = new Map(); // demo files only live in the open tabs' memory
  bc.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === "file") files.set(m.path, m.bytes);
    else if (m.type === "row") h.row(m.row);
    else if (m.type === "typing") h.typing(m.payload);
    else if (m.type === "ack") { if (h.ack) h.ack(m.payload); }
    else if (m.type === "here") { const fresh = !peers.has(m.key); peers.set(m.key, { iv: m.iv, ct: m.ct, at: Date.now() }); emitPresence(); if (fresh) announce(); }
    else if (m.type === "bye") { peers.delete(m.key); emitPresence(); }
  };
  const timer = setInterval(() => { announce(); emitPresence(); }, 8000);
  addEventListener("pagehide", () => bc.postMessage({ type: "bye", key: me }));
  setTimeout(() => h.status("SUBSCRIBED"), 30);
  return {
    async history(room, { afterId = null, beforeId = null } = {}) {
      const mine = load().filter((r) => r.room === room).sort(byId);
      if (afterId != null) return mine.filter((r) => r.id > afterId).slice(0, PAGE);
      return mine.filter((r) => beforeId == null || r.id < beforeId).slice(-HISTORY);
    },
    async send(room, iv, ct) {
      const all = load();
      const id = Math.max(Number(store.get(seqKey)) || 0, ...all.map((r) => r.id)) + 1;
      store.set(seqKey, String(id));
      const row = { id, room, iv, ct, created_at: new Date().toISOString() };
      all.push(row);
      store.set(rowsKey, JSON.stringify(all.slice(-3000)));
      bc.postMessage({ type: "row", row });
      return row;
    },
    track(iv, ct) { tracked = { iv, ct }; announce(); emitPresence(); },
    typing(iv, ct) { bc.postMessage({ type: "typing", payload: { iv, ct } }); },
    ack(iv, ct) { bc.postMessage({ type: "ack", payload: { iv, ct } }); },
    async upload(path, bytes) { files.set(path, bytes); bc.postMessage({ type: "file", path, bytes }); },
    fileUrl() { return null; },
    async download(path) { if (!files.has(path)) throw new Error("not in this tab"); return files.get(path); },
    close() { clearInterval(timer); bc.postMessage({ type: "bye", key: me }); bc.close(); },
  };
}

// ---------- state ----------
const S = {
  name: store.get("hive-name") || "",
  servers: new Map(),          // id -> server
  order: [],                   // server ids in rail order
  current: null,               // server id
  swReg: null,
  compose: null,               // {mode: "reply"|"edit", id, n, t}
  installPrompt: null,
  attach: [],                  // files waiting in the composer: {file, name, type, size, url, w, h}
  marker: null,                // {chId, at}: where the "new messages" line goes
  sound: store.get("hive-sound") !== "0",
  theme: store.get("hive-theme") || "system",
  emoji: store.get("hive-emoji") || "native",   // native | apple | twitter
  emojiMine: store.get("hive-emoji-mode") === "mine", // true: ignore each sender's style, use S.emoji everywhere
};

// ---------- emoji packs ----------
const EMOJI_PACKS = {
  native: { label: "Unicode (your system's emoji)", base: null },
  apple: { label: "iOS", base: "https://cdn.jsdelivr.net/npm/emoji-datasource-apple@16.0.0/img/apple/64/" },
  twitter: { label: "Discord (Twemoji)", base: "https://cdn.jsdelivr.net/npm/emoji-datasource-twitter@16.0.0/img/twitter/64/" },
};
const PACK_KEYS = new Set(Object.keys(EMOJI_PACKS));
const EMOJI_TEST = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;
const ONLY_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u;
const ONE_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component})+$/u;
const graphemes = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
// The style a message's own text is drawn in: the sender's (payload `es`), unless the viewer picked
// "always use my emoji style" or the message is older than `es` (then the viewer's style).
function msgPack(m) { return !S.emojiMine && m && m.es ? m.es : S.emoji; }
// "👍️" and "👍" are the same emoji: drop a trailing VS16 after characters that are emoji by default
function normEmoji(e) {
  const cps = [...e];
  return cps.length === 2 && cps[1] === "\uFE0F" && /\p{Emoji_Presentation}/u.test(cps[0]) ? cps[0] : e;
}
// exactly one emoji (incl. ZWJ sequences, flags, keycaps, skin tones), normalized, or null
function oneEmoji(e) {
  if (typeof e !== "string" || !e || e.length > 32 || !ONE_EMOJI.test(e) || !EMOJI_TEST.test(e)) return null;
  if (graphemes) { let n = 0; for (const _ of graphemes.segment(e)) if (++n > 1) return null; }
  return normEmoji(e);
}
// Can this system's fonts draw emoji e? Windows 10's Segoe UI Emoji, for one, stops at Unicode 12 and has no
// flags, so newer emoji come out as empty boxes or as their pieces side by side. Checked with canvas
// measureText (cheap): a drawable emoji is about as wide as 😀; a box (.notdef) or a split ZWJ sequence /
// flag isn't. Only when the width matches the box's do we compare pixels. Cached per emoji, and in
// sessionStorage (the first measurement of an emoji costs ~0.4 ms of font fallback lookup).
const FALLBACK_BASE = EMOJI_PACKS.twitter.base; // images for emoji the system can't draw (Twemoji: the most neutral)
const PACK_BASES = Object.values(EMOJI_PACKS).map((p) => p.base).filter(Boolean);
let drawable = null, drawableSave = 0, probe = null;
function canDraw(e) {
  if (!drawable) {
    drawable = new Map();
    try { for (const [k, v] of Object.entries(JSON.parse(sessionStorage.getItem("hive-emoji-drawable")) || {})) drawable.set(k, v === 1); } catch {}
  }
  let ok = drawable.get(e);
  if (ok !== undefined) return ok;
  try {
    if (!probe) {
      const c = document.createElement("canvas"); c.width = c.height = 32;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.font = "20px " + getComputedStyle(document.body).fontFamily;
      ctx.textBaseline = "top";
      const pixels = (s) => { ctx.clearRect(0, 0, 32, 32); ctx.fillText(s, 0, 4); return ctx.getImageData(0, 0, 32, 32).data.join(); };
      const box = "\u0378"; // unassigned forever, so it's always the "missing glyph" box
      probe = { ctx, pixels, box, ref: ctx.measureText("😀").width, boxW: ctx.measureText(box).width, boxPx: null, blank: null };
    }
    const w = probe.ctx.measureText(e).width;
    ok = w >= probe.ref * 0.75 && w <= probe.ref * 1.3;
    if (ok && Math.abs(w - probe.boxW) < 0.5) {
      if (probe.boxPx == null) { probe.boxPx = probe.pixels(probe.box); probe.blank = probe.pixels(""); }
      const px = probe.pixels(e);
      ok = px !== probe.boxPx && px !== probe.blank;
    }
  } catch { ok = true; }
  drawable.set(e, ok);
  clearTimeout(drawableSave);
  drawableSave = setTimeout(() => {
    try { sessionStorage.setItem("hive-emoji-drawable", JSON.stringify(Object.fromEntries([...drawable].map(([k, v]) => [k, v ? 1 : 0])))); } catch {}
  }, 1000);
  return ok;
}
// <img> for emoji ch from the pack at `base`. If that pack lacks it: the system's own glyph when it can draw
// it, else the other packs' image, and only then the bare character.
function emojiImg(ch, base, lazy) {
  const cps = [...ch].map((c) => c.codePointAt(0).toString(16).padStart(4, "0"));
  const noVs = cps.filter((c) => c !== "fe0f").join("-");
  const names = [...new Set([cps.join("-"), noVs, cps.length === 1 ? noVs + "-fe0f" : null].filter(Boolean))];
  const own = names.map((n) => base + n + ".png");
  const others = PACK_BASES.filter((b) => b !== base).flatMap((b) => names.map((n) => b + n + ".png"));
  let tries = own;
  const img = document.createElement("img");
  img.className = "emoji"; img.alt = ch; img.draggable = false;
  if (lazy) img.loading = "lazy";
  let i = 0;
  img.onerror = () => {
    i++;
    if (i >= tries.length && tries === own) {
      if (canDraw(ch)) { img.replaceWith(document.createTextNode(ch)); return; }
      tries = others; i = 0;
    }
    if (i < tries.length) img.src = tries[i]; else img.replaceWith(document.createTextNode(ch));
  };
  img.src = own[0];
  return img;
}
// how emoji u looks in `pack` (native: the system's glyph, or a fallback image if the system can't draw it)
function emojiGlyph(u, pack, lazy) {
  const base = PACK_KEYS.has(pack) ? EMOJI_PACKS[pack].base : null;
  if (base) return emojiImg(u, base, lazy);
  return canDraw(u) ? document.createTextNode(u) : emojiImg(u, FALLBACK_BASE, lazy);
}
// Swap emoji characters inside root for images of `pack` (skips code). With the native pack only the emoji
// the system can't draw become (fallback) images. Elements marked data-es inside root have their own
// style and are emojified separately.
function emojify(root, pack = S.emoji) {
  if (!graphemes || !root) return;
  const base = PACK_KEYS.has(pack) ? EMOJI_PACKS[pack].base : null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = n.parentElement;
      if (p && p.closest("code, pre, textarea, input")) return NodeFilter.FILTER_REJECT;
      const own = p && p.closest("[data-es]");
      if (own && own !== root && root.contains(own)) return NodeFilter.FILTER_REJECT;
      return EMOJI_TEST.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const frag = document.createDocumentFragment();
    let buf = "", changed = false;
    for (const { segment } of graphemes.segment(node.nodeValue)) {
      const cp = segment.codePointAt(0);
      const textStyle = [...segment].length === 1 && cp < 0x2600; // ©, ®, ™, arrows etc. stay text
      if (EMOJI_TEST.test(segment) && !textStyle && (base || !canDraw(segment))) {
        if (buf) { frag.append(buf); buf = ""; }
        frag.append(emojiImg(segment, base || FALLBACK_BASE));
        changed = true;
      } else buf += segment;
    }
    if (!changed) continue;
    if (buf) frag.append(buf);
    node.replaceWith(frag);
  }
}

// ---------- accounts ----------
// Username + password + one recovery code, for things that follow you to other devices (GIF
// favorites). Nothing to do with your chat name. The database side is setup-accounts.sql: plain
// Postgres functions called with rpc. In demo mode a fake backend in localStorage stands in for it.
const account = {
  token: store.get("hive-session") || "",
  user: store.get("hive-session-user") || "",
  set(token, user) {
    this.token = token; this.user = user;
    store.set("hive-session", token); store.set("hive-session-user", user);
    gifFavs.reset(); gifFavs.load();
  },
  clear() {
    this.token = ""; this.user = "";
    store.del("hive-session"); store.del("hive-session-user");
    gifFavs.reset();
  },
};
async function accountRpc(fn, args) {
  let data, error;
  if (DEMO) {
    try { data = await demoAccountRpc(fn, args); } catch (e) { error = { message: e.message, code: e.code }; }
  } else {
    try { ({ data, error } = await getSb().rpc(fn, args)); } catch (e) { error = { message: String(e && e.message || e) }; }
  }
  if (error) {
    if (error.code === "28000") account.clear(); // session ended on the server
    const offline = !error.code && /fetch|network/i.test(error.message || "");
    const e = new Error(offline ? "Couldn't reach the server. Check your connection and try again." : error.message || "Something went wrong.");
    e.code = error.code;
    throw e;
  }
  if (data && typeof data === "object" && typeof data.error === "string") throw new Error(data.error);
  return data;
}
// Demo stand-in for setup-accounts.sql with the same functions, messages and lockout rules.
// SHA-256 instead of bcrypt: only for trying the app out, never for real accounts.
async function demoAccountRpc(fn, a) {
  await new Promise((r) => setTimeout(r, 120));
  const KEY = "hive-demo-accounts";
  const db = store.json(KEY, null) || {};
  db.users ||= {}; db.sessions ||= {}; db.data ||= {};
  const save = () => store.set(KEY, JSON.stringify(db));
  const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
  const norm = (c) => String(c ?? "").replace(/[\s-]/g, "").toUpperCase();
  const pwHash = (n, p) => sha("pw:" + n + ":" + p);
  const codeHash = (n, c) => sha("rc:" + n + ":" + norm(c));
  const raise = (msg, code) => { const e = new Error(msg); if (code) e.code = code; throw e; };
  const checkPw = (p) => {
    if (typeof p !== "string" || [...p].length < 8) raise("The password needs at least 8 characters.");
    if (enc.encode(p).length > 72) raise("The password is too long (at most 72 bytes).");
  };
  const newCode = () => {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    return [...crypto.getRandomValues(new Uint8Array(16))].map((x, i) => (i && i % 4 === 0 ? "-" : "") + A[x % 32]).join("");
  };
  const newToken = async (n) => {
    for (const [k, s] of Object.entries(db.sessions)) if (s.exp < Date.now()) delete db.sessions[k];
    const t = hex(crypto.getRandomValues(new Uint8Array(32)));
    db.sessions[await sha(t)] = { u: n, at: Date.now(), exp: Date.now() + 90 * 864e5 };
    return t;
  };
  const sessionUser = async (t) => {
    if (typeof t !== "string" || !/^[0-9a-f]{64}$/.test(t)) return null;
    const s = db.sessions[await sha(t)];
    return s && s.exp > Date.now() && db.users[s.u] ? s.u : null;
  };
  const needUser = async (t) => (await sessionUser(t)) || raise("You are signed out. Please sign in again.", "28000");
  const lockedMsg = (u) => (u.locked_until > Date.now() ? `Too many wrong tries. This account is locked for ${Math.max(1, Math.ceil((u.locked_until - Date.now()) / 6e4))} more minute(s).` : null);
  const fail = (u, msg) => {
    u.failed = (u.failed || 0) + 1;
    if (u.failed >= 10) { u.failed = 0; u.locked_until = Date.now() + 15 * 6e4; msg = "Too many wrong tries. This account is locked for 15 minutes."; }
    save(); return { error: msg };
  };
  const checkKey = (k) => { if (typeof k !== "string" || !/^[a-z0-9_-]{1,40}$/.test(k)) raise("Bad key."); };
  const name = String(a.p_username ?? "").trim().toLowerCase();
  switch (fn) {
    case "hive_signup": {
      if (!/^[a-z0-9_.-]{3,24}$/.test(name)) raise("Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore.");
      checkPw(a.p_password);
      if (db.users[name]) raise("That username is taken.");
      const code = newCode();
      db.users[name] = { pass: await pwHash(name, a.p_password), rec: await codeHash(name, code), failed: 0, locked_until: 0, at: Date.now() };
      const token = await newToken(name); save();
      return { token, recovery_code: code, username: name };
    }
    case "hive_login": {
      const u = db.users[name];
      if (!u) return { error: "Wrong username or password." };
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.pass !== await pwHash(name, String(a.p_password ?? ""))) return fail(u, "Wrong username or password.");
      u.failed = 0; u.locked_until = 0;
      const token = await newToken(name); save();
      return { token, username: name };
    }
    case "hive_recover": {
      checkPw(a.p_new_password);
      const u = db.users[name];
      if (!u) return { error: "Wrong username or recovery code." };
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.rec !== await codeHash(name, a.p_code)) return fail(u, "Wrong username or recovery code.");
      const code = newCode();
      Object.assign(u, { pass: await pwHash(name, a.p_new_password), rec: await codeHash(name, code), failed: 0, locked_until: 0 });
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === name) delete db.sessions[k];
      const token = await newToken(name); save();
      return { token, recovery_code: code, username: name };
    }
    case "hive_change_password": {
      const n = await needUser(a.p_token);
      checkPw(a.p_new);
      const u = db.users[n];
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.pass !== await pwHash(n, String(a.p_old ?? ""))) return fail(u, "The current password is wrong.");
      Object.assign(u, { pass: await pwHash(n, a.p_new), failed: 0, locked_until: 0 });
      const mine = await sha(a.p_token);
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === n && k !== mine) delete db.sessions[k];
      save(); return { ok: true };
    }
    case "hive_logout":
      if (typeof a.p_token === "string" && /^[0-9a-f]{64}$/.test(a.p_token)) { delete db.sessions[await sha(a.p_token)]; save(); }
      return null;
    case "hive_whoami": { const n = await sessionUser(a.p_token); return n ? { username: n } : null; }
    case "hive_get": { const n = await needUser(a.p_token); checkKey(a.p_key); return db.data[n]?.[a.p_key] ?? null; }
    case "hive_set": {
      const n = await needUser(a.p_token); checkKey(a.p_key);
      if (a.p_value == null) raise("No value.");
      if (enc.encode(JSON.stringify(a.p_value)).length > 262144) raise("That is too much data to save (256 KB at most).");
      (db.data[n] ||= {})[a.p_key] = a.p_value; save();
      return null;
    }
  }
  raise("Unknown function " + fn);
}
async function accountBoot() {
  if (!account.token) return;
  try {
    const me = await accountRpc("hive_whoami", { p_token: account.token });
    if (!me) { account.clear(); toast("You were signed out of your Hive account"); return; }
    if (me.username !== account.user) { account.user = me.username; store.set("hive-session-user", me.username); }
    gifFavs.load();
  } catch (e) { console.error(e); } // offline: keep the session, try again later
}
async function signOut() {
  const t = account.token;
  await gifFavs.flush();
  account.clear();
  toast("Signed out");
  try { await accountRpc("hive_logout", { p_token: t }); } catch (e) { console.error(e); }
}
// for settingsMenu: spread into its items
function accountMenuItems() {
  if (!account.token) return ["-", { label: "Sign in or create account", icon: "👤", run: () => accountDialog("signin") }];
  return [
    "-",
    { title: "Signed in as " + account.user },
    { label: "Change password", icon: "🔑", run: () => accountDialog("change") },
    { label: "Sign out", icon: "⎋", run: signOut },
  ];
}
// Sign in / create account / recovery code / change password, all in one dialog.
// Resolves true once signed in (after the recovery code has been saved, for new codes).
function accountDialog(mode = "signin", { reason = "" } = {}) {
  let dlg = $("dlgAccount");
  if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "dlgAccount"; dlg.className = "acc-dlg"; document.body.append(dlg); }
  if (dlg.open) dlg.close();
  return new Promise((resolve) => {
    let done = false, lockClose = false;
    const finish = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v); };
    dlg.oncancel = (e) => { if (lockClose) e.preventDefault(); else finish(false); };
    const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
    const field = (label, props) => {
      const input = el("input", { spellcheck: false, ...props });
      input.setAttribute("autocapitalize", "none");
      return { row: el("label", { className: "acc-field" }, el("span", { textContent: label }), input), input };
    };
    const link = (text, to) => { const b = el("button", { type: "button", className: "link-btn", textContent: text }); b.onclick = () => show(to); return b; };
    const show = (m) => {
      mode = m;
      dlg.textContent = "";
      const form = el("form", { noValidate: true });
      const err = el("p", { className: "acc-err" }); err.setAttribute("role", "alert"); err.hidden = true;
      const user = field("Username", { autocomplete: "username", maxLength: 24, value: account.user || "" });
      const pw = field(m === "change" ? "Current password" : "Password", { type: "password", autocomplete: m === "signin" || m === "change" ? "current-password" : "new-password", maxLength: 200 });
      const pwNew = field(m === "signup" ? "Password" : "New password", { type: "password", autocomplete: "new-password", maxLength: 200 });
      const pw2 = field(m === "signup" ? "Password again" : "New password again", { type: "password", autocomplete: "new-password", maxLength: 200 });
      const code = field("Recovery code", { autocomplete: "off", maxLength: 40, placeholder: "XXXX-XXXX-XXXX-XXXX" });
      const ok = el("button", { className: "primary", type: "submit" });
      const cancel = el("button", { type: "button", className: "ghost", textContent: "Cancel" }); cancel.onclick = () => finish(false);
      const T = {
        signin: ["Sign in", reason || "Your Hive account keeps your GIF favorites on all your devices. It's separate from your chat name.", [user, pw], "Sign in"],
        signup: ["Create an account", "Just a username and a password, no email. You'll get a recovery code to keep.", [user, pwNew, pw2], "Create account"],
        recover: ["Reset your password", "Use the recovery code you saved when you made the account. You'll get a new code afterwards.", [user, code, pwNew, pw2], "Reset password"],
        change: ["Change password", "Signed in as " + account.user + ". Your other devices will be signed out.", [pw, pwNew, pw2], "Change password"],
      }[m];
      ok.textContent = T[3];
      form.append(el("h3", { textContent: T[0] }), el("p", { className: "muted", textContent: T[1] }), ...T[2].map((f) => f.row), err);
      const links = el("div", { className: "acc-links" });
      if (m === "signin") links.append(link("Create an account", "signup"), link("Forgot password? Use your recovery code", "recover"));
      if (m === "signup" || m === "recover") links.append(link("I have an account, sign in", "signin"));
      if (links.childElementCount) form.append(links);
      form.append(el("div", { className: "row end" }, cancel, ok));
      const say = (msg) => { err.textContent = msg; err.hidden = !msg; };
      form.onsubmit = async (e) => {
        e.preventDefault();
        say("");
        const u = user.input.value.trim().toLowerCase();
        if (m !== "change" && !/^[a-z0-9_.-]{3,24}$/.test(u)) return say(m === "signup" ? "Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore." : "Enter your username.");
        if (m === "signin" && !pw.input.value) return say("Enter your password.");
        if (m === "change" && !pw.input.value) return say("Enter your current password.");
        if (m === "recover" && norm(code.input.value).length !== 16) return say("The recovery code has 16 letters and numbers, like ABCD-EFGH-JKLM-NPQR.");
        if (m !== "signin") {
          if ([...pwNew.input.value].length < 8) return say("The password needs at least 8 characters.");
          if (pwNew.input.value !== pw2.input.value) return say("The two passwords don't match.");
        }
        ok.disabled = true; ok.classList.add("busy");
        try {
          if (m === "signin") {
            const r = await accountRpc("hive_login", { p_username: u, p_password: pw.input.value });
            account.set(r.token, r.username); toast("Signed in as " + r.username); finish(true);
          } else if (m === "signup" || m === "recover") {
            const r = m === "signup"
              ? await accountRpc("hive_signup", { p_username: u, p_password: pwNew.input.value })
              : await accountRpc("hive_recover", { p_username: u, p_code: code.input.value, p_new_password: pwNew.input.value });
            account.set(r.token, r.username);
            showCode(r.recovery_code, m === "signup" ? "Account created" : "Password changed");
          } else {
            await accountRpc("hive_change_password", { p_token: account.token, p_old: pw.input.value, p_new: pwNew.input.value });
            toast("Password changed"); finish(true);
          }
        } catch (e2) {
          say(e2.message);
          if (!account.token && m === "change") { finish(false); toast(e2.message); }
        } finally { ok.disabled = false; ok.classList.remove("busy"); }
      };
      dlg.append(form);
      if (!dlg.open) dlg.showModal();
      (m === "change" ? pw.input : m === "signin" && user.input.value ? pw.input : user.input).focus();
    };
    const norm = (c) => String(c || "").replace(/[\s-]/g, "");
    // the new recovery code; can't be closed until "I saved it" is ticked
    const showCode = (codeText, title) => {
      lockClose = true;
      dlg.textContent = "";
      const box = el("div", { className: "acc-code", textContent: codeText });
      const copyBtn = el("button", { type: "button", textContent: "Copy" }); copyBtn.onclick = () => copy(codeText, "Recovery code copied");
      const cb = el("input", { type: "checkbox", id: "accSaved" });
      const doneBtn = el("button", { type: "button", className: "primary", textContent: "Done", disabled: true });
      cb.onchange = () => { doneBtn.disabled = !cb.checked; };
      doneBtn.onclick = () => { if (!cb.checked) return; lockClose = false; toast("Signed in as " + account.user); finish(true); };
      dlg.append(
        el("h3", { textContent: title + ": save your recovery code" }),
        el("p", { textContent: "This code is the ONLY way back into your account if you forget your password. Nobody can reset it for you. Keep it somewhere safe, like a password manager. You won't see it again." }),
        el("div", { className: "acc-code-row" }, box, copyBtn),
        el("label", { className: "check" }, cb, el("span", { textContent: "I saved my recovery code" })),
        el("div", { className: "row end" }, doneBtn),
      );
      if (!dlg.open) dlg.showModal();
      copyBtn.focus();
    };
    show(mode === "change" && !account.token ? "signin" : mode);
  });
}

// ---------- GIFs (KLIPY / Giphy) ----------
// Searching needs API keys in config.js. Pasting a KLIPY, Giphy or (old) Tenor GIF link works without keys.
const GIF_HOST = /^https:\/\/(static\.klipy\.com|media\d?\.tenor\.com|media\d?\.giphy\.com|i\.giphy\.com)\/[^\s]+$/i;
const gifProviders = () => [cfg.klipyKey && "klipy", cfg.giphyKey && "giphy"].filter(Boolean);
const GIF_NAMES = { klipy: "KLIPY", giphy: "GIPHY" };
function klipyCustomer() {
  let id = store.get("hive-klipy-id");
  if (!id) { id = rand(12); store.set("hive-klipy-id", id); }
  return id;
}
// page counts from 0; returns { list, more } where more = the provider has another page
const GIF_PAGE = 30;
async function gifSearch(provider, q, page = 0) {
  if (provider === "klipy") {
    const u = new URL(`https://api.klipy.com/api/v1/${encodeURIComponent(cfg.klipyKey)}/gifs/${q ? "search" : "trending"}`);
    u.search = new URLSearchParams({ page: String(page + 1), per_page: String(GIF_PAGE), customer_id: klipyCustomer(), content_filter: "medium", format_filter: "gif", ...(q ? { q } : {}) });
    const j = await (await fetch(u)).json();
    const raw = Array.isArray(j.data) ? j.data : (j.data && j.data.data) || [];
    const hasNext = j.data && !Array.isArray(j.data) ? j.data.has_next : j.has_next;
    const list = raw.map((g) => {
      const f = g.file || {};
      const big = (f.md || f.hd || f.sm || {}).gif, small = (f.sm || f.xs || f.md || {}).gif;
      const pv = small || big || {};
      return { url: big && big.url, preview: pv.url, w: pv.width, h: pv.height, title: g.title || "", provider: "klipy" };
    }).filter((g) => g.url && GIF_HOST.test(g.url));
    return { list, more: raw.length > 0 && (hasNext === undefined ? raw.length >= GIF_PAGE : !!hasNext) };
  }
  const offset = page * GIF_PAGE;
  const u = new URL(`https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}`);
  u.search = new URLSearchParams({ api_key: cfg.giphyKey, limit: String(GIF_PAGE), offset: String(offset), rating: "pg-13", ...(q ? { q } : {}) });
  const j = await (await fetch(u)).json();
  const raw = j.data || [];
  const total = j.pagination && j.pagination.total_count;
  // GIPHY refuses offsets past 4999
  const more = raw.length > 0 && offset + raw.length < Math.min(total == null ? Infinity : total, 4999);
  const list = raw.map((g) => ({ url: g.images?.downsized?.url || g.images?.original?.url, preview: g.images?.fixed_width?.url, w: +g.images?.fixed_width?.width, h: +g.images?.fixed_width?.height, title: g.title || "", provider: "giphy" })).filter((g) => g.url);
  return { list, more };
}
// GIF links in a message text (the ones that show as inline GIFs)
const gifUrlsIn = (t) => (String(t || "").match(/https:\/\/\S+/g) || []).filter((u) => GIF_HOST.test(u)).slice(0, 4);
const gifProviderOf = (url) => { const m = /(klipy|giphy|tenor)\.com\//i.exec(url); return m ? m[1].toLowerCase() : ""; };
// Favorite GIFs are saved in your Hive account (key gif_favs), so they show on every device you
// sign in on. This is the in-memory copy: loaded at start, on sign-in and whenever the picker
// opens; changes are saved a moment later (one save at a time, in order). The server takes
// 256 KB per key, so the oldest favorites are dropped when the list gets bigger than that.
const GIF_FAVS_KEY = "gif_favs", GIF_FAVS_BYTES = 250000;
const gifFavs = {
  items: [], loaded: false, failed: false, dirty: false, gen: 0, timer: 0, loading: null, saving: Promise.resolve(),
  clean(l) {
    if (!Array.isArray(l)) return [];
    const seen = new Set();
    return l.filter((f) => f && typeof f.url === "string" && GIF_HOST.test(f.url) && !seen.has(f.url) && seen.add(f.url));
  },
  list() { return this.items.slice(); },
  has(url) { return this.items.some((f) => f.url === url); },
  // after a load or sign-out: an open picker redraws its stars (and the favorites view)
  changed() { const p = $("gifPanel"); if (p && p.favsChanged) p.favsChanged(); },
  reset() {
    clearTimeout(this.timer); this.timer = 0;
    this.items = []; this.loaded = false; this.failed = false; this.dirty = false; this.loading = null; this.gen++;
    this.changed();
  },
  load() {
    if (!account.token) return Promise.resolve();
    if (this.dirty) return this.flush();   // local changes win; they get saved instead
    if (this.loading) return this.loading;
    const g = this.gen, token = account.token;
    const p = this.loading = (async () => {
      try {
        await this.saving;
        const v = await accountRpc("hive_get", { p_token: token, p_key: GIF_FAVS_KEY });
        if (g !== this.gen || this.dirty) return;
        this.items = this.clean(v); this.loaded = true; this.failed = false;
        this.changed();
      } catch (e) {
        console.error(e);
        if (g === this.gen && !this.loaded) { this.failed = true; this.changed(); }
      }
      finally { if (this.loading === p) this.loading = null; }
    })();
    return p;
  },
  // only after the list is loaded (else a save would wipe the favorites on the server);
  // returns true when the GIF is now a favorite
  toggle(g) {
    const i = this.items.findIndex((f) => f.url === g.url);
    if (i >= 0) this.items.splice(i, 1);
    else {
      const preview = typeof g.preview === "string" && GIF_HOST.test(g.preview) ? g.preview : g.url;
      this.items.unshift({ url: g.url, preview, w: +g.w || 0, h: +g.h || 0, title: String(g.title || "").slice(0, 200), provider: g.provider || gifProviderOf(g.url), at: Date.now() });
    }
    this.dirty = true;
    clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 600);
    return i < 0;
  },
  flush() {
    clearTimeout(this.timer); this.timer = 0;
    if (!this.dirty || !account.token) return this.saving;
    this.dirty = false;
    const g = this.gen, token = account.token;
    // newest first; drop the oldest until it fits
    const l = this.items.slice().sort((a, c) => (c.at || 0) - (a.at || 0));
    while (l.length && enc.encode(JSON.stringify(l)).length > GIF_FAVS_BYTES) l.pop();
    if (l.length < this.items.length) {
      this.items = this.items.filter((f) => l.includes(f));
      toast("Your GIF favorites were full, so the oldest ones were removed");
    }
    this.saving = this.saving.then(async () => {
      try { await accountRpc("hive_set", { p_token: token, p_key: GIF_FAVS_KEY, p_value: l }); }
      catch (e) {
        console.error(e);
        if (g !== this.gen || !account.token) return;
        this.dirty = true;
        toast("Couldn't save your GIF favorites: " + e.message);
      }
    });
    return this.saving;
  },
};
// Star / menu action. Signed out: asks to sign in first, then adds the GIF (if it isn't already a
// favorite on the account). Returns the new state, or null when nothing changed.
async function toggleGifFav(g) {
  let addOnly = false;
  if (!account.token) {
    if (!(await accountDialog("signin", { reason: "Sign in to save favorites on all your devices." }))) return null;
    addOnly = true;
  }
  if (!gifFavs.loaded) await gifFavs.load();
  if (!gifFavs.loaded) { toast("Couldn't load your GIF favorites. Try again in a moment."); return null; }
  if (addOnly && gifFavs.has(g.url)) return true;
  return gifFavs.toggle(g);
}
// favorites stay in sync when the tab is closed or hidden soon after a change
addEventListener("pagehide", () => gifFavs.flush());
document.addEventListener("visibilitychange", () => { if (document.hidden) gifFavs.flush(); });
function closeGifs() { const p = $("gifPanel"); if (p) p.remove(); }
function openGifs() {
  if ($("gifPanel")) return closeGifs();
  const providers = gifProviders();
  const panel = document.createElement("div"); panel.className = "gif-panel"; panel.id = "gifPanel";
  const head = document.createElement("div"); head.className = "gif-head";
  const input = document.createElement("input"); input.placeholder = "Search GIFs"; input.type = "search";
  const grid = document.createElement("div"); grid.className = "gif-grid";
  const foot = document.createElement("div"); foot.className = "gif-foot";
  // every provider with a key has an on/off switch; results from the ones that are on take turns
  const saved = store.json("hive-gif-off", []);
  const on = new Set(providers.filter((p) => !saved.includes(p)));
  const tabs = document.createElement("div"); tabs.className = "gif-tabs";
  const x = document.createElement("button"); x.type = "button"; x.className = "icon-btn"; x.textContent = "✕"; x.onclick = closeGifs; x.setAttribute("aria-label", "Close");
  const drawTabs = () => {
    const active = providers.filter((p) => on.has(p));
    foot.textContent = active.length ? "Powered by " + active.map((p) => GIF_NAMES[p]).join(" + ") : "";
    tabs.textContent = "";
    for (const p of providers) {
      const b = document.createElement("label"); b.className = "gif-switch" + (on.has(p) ? " on" : "");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = on.has(p);
      const knob = document.createElement("span"); knob.className = "knob";
      const name = document.createElement("span"); name.textContent = GIF_NAMES[p];
      cb.onchange = () => {
        if (cb.checked) on.add(p); else on.delete(p);
        store.set("hive-gif-off", JSON.stringify(providers.filter((q) => !on.has(q))));
        drawTabs(); run();
      };
      b.append(cb, knob, name);
      tabs.append(b);
    }
    const fb = document.createElement("button"); fb.type = "button"; fb.className = "gif-fav-tab" + (fav ? " on" : "");
    fb.textContent = (fav ? "★" : "☆") + " Favorites"; fb.setAttribute("aria-pressed", String(fav));
    fb.title = fav ? "Back to all GIFs" : "Show your favorite GIFs";
    fb.onclick = () => { fav = !fav; input.placeholder = fav ? "Search favorites" : "Search GIFs"; drawTabs(); run(); input.focus(); };
    tabs.append(fb);
  };
  let fav = false; // showing favorites instead of search results
  const chickens = () => {
    grid.textContent = "";
    const box = document.createElement("div"); box.className = "chickens";
    const big = document.createElement("div"); big.className = "chickens-ico"; big.textContent = "🐔🐔🐔";
    const txt = document.createElement("div"); txt.textContent = "Nobody here but us chickens!";
    box.append(big, txt);
    emojify(box);
    grid.append(box);
  };
  // Flex columns (one per ~140px, at least 2); each GIF goes into the shortest one (heights known
  // from w/h, leftmost on a tie), so the grid scrolls down and the alternating provider order
  // still reads left to right, top to bottom.
  // st = paging state of the current search; a new search replaces it, so late answers are dropped.
  let st = null;
  const colCount = () => Math.max(2, Math.floor((grid.clientWidth - 16 + 6) / 146));
  const place = (it) => {
    let i = 0;
    for (let k = 1; k < st.heights.length; k++) if (st.heights[k] < st.heights[i] - 0.05) i = k;
    st.heights[i] += it.ratio + 0.05;
    st.cols[i].append(it.el);
  };
  // (re)build the columns and put the loaded GIFs back in their order; no refetch
  const layout = () => {
    if (!st) return;
    const n = colCount();
    if (n === st.cols.length) return;
    st.wrap.textContent = "";
    st.cols = Array.from({ length: n }, () => { const c = document.createElement("div"); c.className = "gif-col"; return c; });
    st.wrap.append(...st.cols);
    st.heights = st.cols.map(() => 0);
    for (const it of st.items) place(it);
  };
  const addGif = (g) => {
    const ok = g.w > 0 && g.h > 0;
    const tile = document.createElement("div"); tile.className = "gif-tile";
    const b = document.createElement("button"); b.type = "button"; b.className = "gif-pick"; b.title = g.title;
    const img = document.createElement("img"); img.src = g.preview; img.alt = g.title; img.loading = "lazy";
    img.style.aspectRatio = ok ? `${g.w} / ${g.h}` : "1";
    b.append(img);
    b.onclick = () => { closeGifs(); sendGif(g.url); };
    // the star is a sibling of the pick button, so clicking it never sends the GIF
    const star = document.createElement("button"); star.type = "button"; star.className = "gif-star";
    const drawStar = (isFav) => {
      star.textContent = isFav ? "★" : "☆"; star.classList.toggle("on", isFav);
      star.setAttribute("aria-pressed", String(isFav));
      star.title = isFav ? "Remove from favorites" : "Add to favorites"; star.setAttribute("aria-label", star.title);
    };
    drawStar(gifFavs.has(g.url));
    star.onclick = async (e) => {
      e.stopPropagation();
      if (star.disabled) return;
      star.disabled = true;
      try { const now = await toggleGifFav(g); if (now != null) drawStar(now); } finally { star.disabled = false; }
    };
    tile.redrawStar = () => drawStar(gifFavs.has(g.url));
    tile.append(b, star);
    const it = { ratio: ok ? g.h / g.w : 1, el: tile };
    st.items.push(it);
    place(it);
  };
  // favorites view: newest first, filtered by title; an unstarred tile stays until the view is redrawn
  const showFavs = () => {
    if (!account.token) {
      st.status.textContent = "Sign in to keep favorite GIFs on all your devices. ";
      const b = document.createElement("button"); b.type = "button"; b.className = "link-btn"; b.textContent = "Sign in or create an account";
      b.onclick = () => accountDialog("signin");
      st.status.append(b);
      return;
    }
    if (!gifFavs.loaded && gifFavs.failed) {
      st.status.textContent = "Couldn't load your favorites. ";
      const b = document.createElement("button"); b.type = "button"; b.className = "link-btn"; b.textContent = "Try again";
      b.onclick = () => { gifFavs.failed = false; run(); };
      st.status.append(b);
      return;
    }
    if (!gifFavs.loaded) { st.status.textContent = "Loading your favorites…"; gifFavs.load(); return; }
    const q = st.q.toLowerCase();
    const list = gifFavs.list().sort((a, c) => (c.at || 0) - (a.at || 0)).filter((f) => !q || String(f.title || "").toLowerCase().includes(q));
    for (const f of list) addGif(f);
    st.count = list.length;
    st.status.textContent = list.length ? "" : q ? `No favorites match “${st.q}”.` : "No favorites yet. Hover a GIF (or tap it on a phone) and press ☆ to keep it here. You can also right-click a GIF in the chat.";
    st.status.classList.toggle("msg", !list.length);
  };
  // the account's favorites were (re)loaded or you signed in/out: redraw the stars, and the
  // favorites view itself (an unstarred tile still stays until then)
  panel.favsChanged = () => {
    if (fav) { const top = grid.scrollTop; run(); grid.scrollTop = top; return; }
    if (st) for (const it of st.items) it.el.redrawStar();
  };
  const loadMore = async () => {
    const s = st;
    if (!s || s.loading) return;
    const want = s.feeds.filter((f) => f.more);
    if (!want.length) return;
    s.loading = true;
    s.status.textContent = "Loading…";
    const res = await Promise.allSettled(want.map((f) => gifSearch(f.p, s.q, f.page)));
    if (s !== st) return;
    s.loading = false;
    const lists = res.map((r, k) => {
      const f = want[k];
      if (r.status === "rejected") { console.error(r.reason); f.more = false; return []; }
      f.page++; f.more = r.value.more;
      return r.value.list.filter((g) => !s.seen.has(g.url) && s.seen.add(g.url));
    });
    // take turns per page: KLIPY, GIPHY, KLIPY, GIPHY, ...
    for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) { addGif(l[i]); s.count++; }
    const failed = res.every((r) => r.status === "rejected");
    s.status.textContent = s.count ? (failed ? "Couldn't load more GIFs" : "") : (failed ? "Couldn't load GIFs" : "No GIFs found");
    s.status.classList.toggle("msg", !s.count);
    if (!failed) fill();
  };
  // keep loading while the bottom is (nearly) in view, e.g. the first page doesn't fill the panel
  const fill = () => { if (st && grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 300) loadMore(); };
  grid.addEventListener("scroll", fill, { passive: true });
  const run = () => {
    st = null;
    grid.textContent = ""; grid.scrollTop = 0;
    const active = providers.filter((p) => on.has(p));
    // favorites show whatever the provider switches say
    if (!fav && !active.length) return chickens();
    const wrap = document.createElement("div"); wrap.className = "gif-cols";
    const status = document.createElement("div"); status.className = "gif-status msg";
    grid.append(wrap, status);
    st = { q: input.value.trim(), feeds: fav ? [] : active.map((p) => ({ p, page: 0, more: true })), wrap, cols: [], heights: [], items: [], seen: new Set(), count: 0, loading: false, status };
    layout();
    if (fav) showFavs(); else loadMore();
  };
  if (window.ResizeObserver) new ResizeObserver(() => { layout(); fill(); }).observe(grid);
  // The panel sits at the right of the composer: drag its left edge for width, its top edge for
  // height. Sizes are remembered and clamped to the chat area; on narrow screens it stays full width.
  const MIN_W = 300, MIN_H = 260;
  const size = { w: +store.get("hive-gif-width") || 0, h: +store.get("hive-gif-height") || 0 };
  const room = () => {
    const m = (panel.closest(".main") || document.body).getBoundingClientRect(), r = panel.getBoundingClientRect();
    return { w: r.right - Math.max(m.left, 0) - 8, h: r.bottom - Math.max(m.top, 0) - 8 };
  };
  const applySize = () => {
    if (!panel.isConnected) return;
    const r = room();
    const can = innerWidth >= 500 && r.w >= MIN_W + 20;
    panel.classList.toggle("resizable", can);
    panel.style.width = can && size.w ? Math.round(Math.min(Math.max(size.w, MIN_W), r.w)) + "px" : "";
    panel.style.height = can && size.h ? Math.round(Math.min(Math.max(size.h, MIN_H), r.h)) + "px" : "";
    layout(); fill();
  };
  const grip = (axis) => {
    const el = document.createElement("div"); el.className = "gif-grip gif-grip-" + axis; el.setAttribute("aria-hidden", "true");
    el.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch {}
      const r = panel.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
      const move = (ev) => {
        if (axis === "x") size.w = r.width + x0 - ev.clientX; else size.h = r.height + y0 - ev.clientY;
        applySize();
      };
      const up = () => {
        el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
        const b = panel.getBoundingClientRect();
        if (axis === "x") { size.w = Math.round(b.width); store.set("hive-gif-width", String(size.w)); }
        else { size.h = Math.round(b.height); store.set("hive-gif-height", String(size.h)); }
      };
      el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    });
    return el;
  };
  const onWinResize = () => { if (!panel.isConnected) removeEventListener("resize", onWinResize); else applySize(); };
  addEventListener("resize", onWinResize);
  head.append(input, x);
  panel.append(grip("x"), grip("y"), tabs, head, grid, foot);
  if (!providers.length) {
    head.remove(); tabs.remove();
    grid.className = "gif-empty";
    grid.textContent = "GIF search needs a free KLIPY or Giphy API key in config.js. Until then you can paste a GIF link from klipy.com or giphy.com and it shows up as a GIF.";
  } else {
    drawTabs();
    let t = 0;
    input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(run, 350); });
    input.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeGifs(); $("text").focus(); } });
    run();
  }
  (S.gifThread && curThread() ? $("tComposer") : $("composer")).append(panel);
  applySize();
  if (providers.length && on.size) input.focus();
  gifFavs.load(); // pick up favorites added on another device
}
async function sendGif(url) {
  if (S.gifThread && curThread()) return sendThreadGif(url);
  const s = cur();
  if (!s || !s.current || !GIF_HOST.test(url)) return;
  if (!(await ensureName())) return;
  try {
    const payload = { k: "msg", t: url };
    if (S.compose && S.compose.mode === "reply") payload.re = S.compose.id;
    setCompose(null);
    sendOptimistic(s, { chId: s.current }, payload);
  } catch (e) { console.error(e); toast("Couldn't send the GIF"); }
}
// GIF links in a message become inline GIFs; a message that is only a GIF link hides the link
function renderGifs(m, body, textEl) {
  const urls = gifUrlsIn(m.t);
  if (!urls.length) return;
  if (textEl && m.t.trim() === urls[0] && !m.edited) textEl.remove();
  const wrap = document.createElement("div"); wrap.className = "files";
  for (const u of urls) {
    const b = document.createElement("div"); b.className = "gif";
    const img = document.createElement("img"); img.src = u; img.alt = "GIF"; img.referrerPolicy = "no-referrer";
    img.onerror = () => b.remove();
    b.append(img);
    wrap.append(b);
  }
  body.append(wrap);
}

const muted = {
  server: (id) => store.get("hive-mute-s-" + id) === "1",
  channel: (id) => store.get("hive-mute-c-" + id) === "1",
  toggle(kind, id) {
    const k = `hive-mute-${kind}-${id}`;
    if (store.get(k) === "1") { store.del(k); return false; }
    store.set(k, "1"); return true;
  },
};

function saveServers() {
  store.set("hive-servers", JSON.stringify(S.order.map((id) => {
    const s = S.servers.get(id);
    return { secret: s.secret, name: s.name };
  })));
}

// ---------- server lifecycle ----------
async function addServer(secret, cachedName) {
  const d = await deriveServer(secret);
  if (S.servers.has(d.id)) return S.servers.get(d.id);
  let me = store.get("hive-me-" + d.id);
  if (!me) { me = rand(9); store.set("hive-me-" + d.id, me); }
  const s = {
    secret, ...d, me, name: cachedName || "Server",
    // chOrder: channel ids in display order (built by sortChannels from created + orderPref)
    channels: new Map(), chOrder: [], created: [], orderPref: null, rooms: new Map(), msgs: new Map(),
    cats: new Map(), catOrder: [], catCreated: [], catPref: null, chCat: new Map(),
    status: "connecting", members: [], typing: new Map(), unread: new Map(),
    current: store.get("hive-chan-" + d.id), queue: Promise.resolve(), pending: new Map(),
    metaSeen: new Set(), metaLastId: 0, ready: false, // metaLastId: highest settings-log row id read so far
  };
  govInit(s); // s.me becomes my signing uid; the old random id stays as s.lme
  S.servers.set(s.id, s);
  S.order.push(s.id);
  saveServers();

  const handlers = {
    row: (row) => enqueue(s, () => handleRow(s, row, true)),
    presence: (list) => onPresence(s, list),
    typing: (p) => onTyping(s, p),
    ack: (p) => onAck(s, p),
    status: (st) => { s.status = st; if (st === "SUBSCRIBED") { catchUp(s); catchUpThreads(s); } renderStatus(); },
  };
  s.conn = DEMO ? demoConn(s.id, me, handlers) : supabaseConn(s.id, me, handlers);
  trackMe(s);

  // the WHOLE settings log, oldest id first: a window of the newest rows could be pushed out by junk
  try { await readMeta(s, false); }
  catch (e) { console.error(e); toast("Couldn't load server " + s.name); }
  s.ready = true;
  await govAfterLoad(s);
  renderRail();
  return s;
}

function enqueue(s, fn) {
  s.queue = s.queue.then(fn).catch((e) => console.error(e));
  return s.queue;
}

async function createServer(name) {
  const secret = rand(32);
  const s = await addServer(secret, name);
  await sendMeta(s, { k: "genesis", name }); // the very first row: I own it, unsigned changes never count
  await sendMeta(s, { k: "server", name });
  await sendMeta(s, { k: "channel", id: rand(12), name: "general" });
  await rosterSync(s);
  await openServer(s.id);
  copy(inviteUrl(s.secret), "Server made. Invite link copied, send it to your friends");
}

function leaveServer(s) {
  if (T.s === s) closeThread();
  store.del(rememberKey(s));
  s.conn.close();
  S.servers.delete(s.id);
  S.order = S.order.filter((id) => id !== s.id);
  saveServers();
  store.del("hive-chan-" + s.id);
  store.del(closedKey(s));
  if (S.current === s.id) {
    S.current = null;
    clearHash();
    if (S.order.length) openServer(S.order[0]); else renderAll();
  } else renderRail();
}

async function sendMeta(s, obj) {
  const payload = await signEvent(s, s.metaRoom, { ...obj, by: s.lme, n: S.name });
  const { iv, ct } = await seal(s.key, s.metaRoom, payload);
  const row = await s.conn.send(s.metaRoom, iv, ct);
  await enqueue(s, () => handleRow(s, row, false));
}

async function applyMeta(s, m) {
  if (m.k === "server" || m.k === "rename-server") {
    const n = clean(m.name, 60);
    if (n) { s.name = n; saveServers(); }
  } else if (m.k === "channel") {
    if (typeof m.id !== "string" || s.channels.has(m.id)) return;
    const room = await s.roomFor(m.id);
    s.channels.set(m.id, { id: m.id, name: channelSlug(m.name), room, plain: m.plain === true });
    setChannelMode(s.channels.get(m.id), m.mode);
    s.created.push(m.id);
    if (typeof m.cat === "string") s.chCat.set(m.id, m.cat);
    sortChannels(s);
    s.rooms.set(room, m.id);
    const waiting = s.pending.get(room);
    if (waiting) { s.pending.delete(room); for (const r of waiting) await handleRow(s, r, true); }
  } else if (m.k === "rename-channel") {
    const c = s.channels.get(m.id);
    if (c) c.name = channelSlug(m.name);
  } else if (m.k === "topic") {
    const c = s.channels.get(m.id);
    if (c) c.topic = clean(m.topic, 200);
  } else if (m.k === "delete-channel") {
    const c = s.channels.get(m.id);
    if (!c) return;
    s.channels.delete(m.id);
    s.created = s.created.filter((x) => x !== m.id);
    sortChannels(s);
    s.rooms.delete(c.room);
    s.unread.delete(m.id);
    if (s.current === m.id) s.current = null;
  } else if (m.k === "order") { // {k:"order", ids:[channel ids]}: the latest one wins
    if (!Array.isArray(m.ids)) return;
    s.orderPref = m.ids.filter((x) => typeof x === "string").slice(0, 2000);
    sortChannels(s);
  } else if (m.k === "category") { // {k:"category", id, name}
    if (typeof m.id !== "string" || s.cats.has(m.id)) return;
    s.cats.set(m.id, { id: m.id, name: catName(m.name) });
    s.catCreated.push(m.id);
    sortCats(s);
  } else if (m.k === "rename-category") {
    const c = s.cats.get(m.id);
    if (c) c.name = catName(m.name);
  } else if (m.k === "delete-category") { // its channels fall back to "no category"
    if (!s.cats.delete(m.id)) return;
    s.catCreated = s.catCreated.filter((x) => x !== m.id);
    sortCats(s);
  } else if (m.k === "category-order") { // {k:"category-order", ids:[category ids]}
    if (!Array.isArray(m.ids)) return;
    s.catPref = m.ids.filter((x) => typeof x === "string").slice(0, 500);
    sortCats(s);
  } else if (m.k === "channel-category") { // {k:"channel-category", id, cat: category id | null}
    if (typeof m.id !== "string") return;
    if (typeof m.cat === "string") s.chCat.set(m.id, m.cat); else s.chCat.delete(m.id);
  } else if (m.k === "channel-mode") { // {k:"channel-mode", id, mode: "normal"|"silent"|"important"}: the latest one wins
    setChannelMode(s.channels.get(m.id), m.mode); // who may: authorize()
  } else if (m.k === "server-setting") { // {k:"server-setting", key, value}: latest wins, unknown keys ignored
    applyServerSetting(s, m.key, m.value); // who may: authorize()
  }
}

// Preferred order first (existing ids only, no doubles), then everything else in creation order.
function orderIds(pref, created, exists) {
  const seen = new Set(), out = [];
  for (const id of [...(pref || []), ...created]) if (exists(id) && !seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}
function sortChannels(s) { s.chOrder = orderIds(s.orderPref, s.created, (id) => s.channels.has(id)); }
function sortCats(s) { s.catOrder = orderIds(s.catPref, s.catCreated, (id) => s.cats.has(id)); }
function catName(n) { return clean(n, 40) || "category"; }
const catOf = (s, chId) => { const c = s.chCat.get(chId); return c && s.cats.has(c) ? c : null; };
// What the sidebar shows: channels without a category first, then each category with its channels.
function sideGroups(s) {
  const groups = [{ cat: null, chs: [] }], byCat = new Map();
  for (const id of s.catOrder) { const g = { cat: id, chs: [] }; groups.push(g); byCat.set(id, g); }
  for (const chId of s.chOrder) (byCat.get(catOf(s, chId)) || groups[0]).chs.push(chId);
  return groups;
}

// ---------- server governance: owner, roles, permissions, audit log ----------
// The server's state is a deterministic replay of its WHOLE settings log in row-id order. Each event
// is checked against the state just before it (never re-checked later); events that fail are counted
// and skipped. A row that arrives with a lower id than the last applied one rebuilds from scratch.
//
// Ownership:
//   v2 server: {k:"genesis", name} signed, the very first row. Its signer owns it, and unsigned
//     settings events are ignored from the start.
//   legacy server (no genesis): old rules (anyone can change anything) until a signed {k:"claim"}
//     (the earliest one wins). After that, unsigned events are ignored.
//   {k:"owner", uid}        transfer, signed by the owner
//   {k:"delete-server"}     signed by the owner: honest clients drop the server
// Roles ("everyone" is the implicit @everyone role, position 0):
//   {k:"role", rid, name, color:"#rrggbb"|null, perms, hoist, mentionable}  create or update
//   {k:"role-delete", rid}   {k:"role-order", ids:[rid, top first]}
//   {k:"member-roles", uid, roles:[rid]}  the member's full role list
// Roster, self-signed: {k:"member", name} (join), {k:"profile", name}, {k:"leave"}
// Server profile: {k:"server-profile", desc}
// Messages in channels and threads are checked against the state as of their row id (authAt).
const P = {
  ADMIN: 1 << 0, MANAGE_SERVER: 1 << 1, MANAGE_ROLES: 1 << 2, MANAGE_CHANNELS: 1 << 3, KICK: 1 << 4, BAN: 1 << 5,
  MANAGE_MESSAGES: 1 << 6, MENTION_EVERYONE: 1 << 7, CREATE_INVITE: 1 << 8, VIEW_AUDIT_LOG: 1 << 9,
  MANAGE_NICKNAMES: 1 << 10, MANAGE_THREADS: 1 << 11, SEND: 1 << 12, REACT: 1 << 13, ATTACH: 1 << 14,
};
const P_ALL = (1 << 15) - 1;
const P_DEFAULT = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE;
const PERM_INFO = [ // [bit, name, what it allows]; the settings dialog lists them in this order
  ["ADMIN", "Administrator", "Every permission below. Only the owner can transfer or delete the server."],
  ["MANAGE_SERVER", "Manage server", "Rename the server, change its description and settings."],
  ["MANAGE_ROLES", "Manage roles", "Create, edit, order and hand out roles below their own top role."],
  ["MANAGE_CHANNELS", "Manage channels", "Create, rename, move and delete channels and categories."],
  ["MANAGE_MESSAGES", "Manage messages", "Delete other people's messages, pin messages."],
  ["MANAGE_THREADS", "Manage threads", "Rename, close and reopen anyone's threads, post in closed ones."],
  ["MENTION_EVERYONE", "Mention @everyone", "@everyone, @here and every role actually ping people."],
  ["VIEW_AUDIT_LOG", "View audit log", "See who changed what."],
  ["CREATE_INVITE", "Create invite", "Copy the invite link."],
  ["SEND", "Send messages", "Post in channels and start threads."],
  ["REACT", "Add reactions", "React to messages."],
  ["ATTACH", "Attach files", "Send images and files."],
  ["KICK", "Kick members", "Coming in the next update."],
  ["BAN", "Ban members", "Coming in the next update."],
  ["MANAGE_NICKNAMES", "Manage nicknames", "Coming in the next update."],
];
// which permission each settings event needs (unknown kinds: MANAGE_SERVER)
const META_NEED = {
  server: P.MANAGE_SERVER, "rename-server": P.MANAGE_SERVER, "server-profile": P.MANAGE_SERVER, "server-setting": P.MANAGE_SERVER,
  channel: P.MANAGE_CHANNELS, "rename-channel": P.MANAGE_CHANNELS, topic: P.MANAGE_CHANNELS, "delete-channel": P.MANAGE_CHANNELS,
  order: P.MANAGE_CHANNELS, category: P.MANAGE_CHANNELS, "rename-category": P.MANAGE_CHANNELS, "delete-category": P.MANAGE_CHANNELS,
  "category-order": P.MANAGE_CHANNELS, "channel-category": P.MANAGE_CHANNELS, "channel-mode": P.MANAGE_CHANNELS,
};
const SELF_KINDS = new Set(["member", "profile", "leave"]);
const LOCKED_KINDS = new Set(["owner", "delete-server", "role", "role-delete", "role-order", "member-roles"]); // need an owner first
const GOV_KINDS = new Set(["genesis", "claim", "server-profile", ...SELF_KINDS, ...LOCKED_KINDS]);
const AUTH_KINDS = new Set(["genesis", "claim", "owner", "role", "role-delete", "role-order", "member-roles"]); // change who may do what
const CLAIM_WAIT = 14 * 86400e3; // others than the creator may claim a legacy server after this long
const RID_RE = /^[A-Za-z0-9_-]{6,24}$/;
const LEGACY_AUTH = { secured: false };

function govDefaults() {
  return {
    seen: 0, v2: false, secured: false, securedAt: 0, owner: null, deleted: false,
    roles: new Map([["everyone", { id: "everyone", name: "@everyone", color: null, perms: P_DEFAULT, hoist: false, mentionable: false }]]),
    roleOrder: [], memberRoles: new Map(), bans: new Map(), roster: new Map(), profile: { desc: "" },
    audit: [], ignored: 0, ignoredList: [], creatorBy: null, createdAt: null,
  };
}
// addServer's hook, right after the server object exists
function govInit(s) {
  if (!ID.uid) throw new Error("identity not loaded");
  s.lme = s.me;  // the old random per-server sender id: meta "by", legacy messages, the claim banner
  s.me = ID.uid; // what I sign as, and what my messages, presence and typing carry
  s.g = govDefaults();
  s.metaLog = []; s.metaApplied = 0; s.metaHeld = []; s.authHist = [];
  s.verCache = new Map(); s.nonces = new Map();
  const rf = s.roomFor, rooms = new Map(); // rebuilds re-derive every channel's room: remember them
  s.roomFor = (id) => { if (!rooms.has(id)) rooms.set(id, rf(id)); return rooms.get(id); };
}
// addServer's hook, once the whole settings log is in
async function govAfterLoad(s) {
  const send = s.conn.send.bind(s.conn);
  s.conn.send = async (...a) => { const t0 = Date.now(); const row = await send(...a); noteClock(row, t0); return row; };
  for (const r of s.metaHeld.splice(0)) await enqueue(s, () => handleRow(s, r, true));
  if (s.g.deleted) return serverGone(s);
  rosterSync(s);
}
// every row goes through here: s.evalAt is the row being handled, so permission checks made while
// handling it (threads, messages) use the server's state as of that row
async function handleRow(s, row, live) {
  const prev = s.evalAt;
  s.evalAt = Number(row.id);
  try { return await handleRowInner(s, row, live); } finally { s.evalAt = prev; }
}

// --- permissions
function permsIn(a, uid) {
  if (!a.secured) return P_ALL; // legacy server nobody owns: old rules
  if (!uid) return 0;
  if (uid === a.owner) return P_ALL;
  if (a.bans && a.bans.has(uid)) return 0; // next update: bans
  let p = a.roles.get("everyone").perms;
  for (const rid of a.memberRoles.get(uid) || []) { const r = a.roles.get(rid); if (r) p |= r.perms; }
  // next update: channel overrides (allow/deny per role and member) and timeouts slot in here
  return p & P.ADMIN ? P_ALL : p;
}
function authAt(s, rowId) {
  const h = s.authHist;
  if (!s.g) return LEGACY_AUTH;
  if (rowId == null || !h.length || rowId > h[h.length - 1].id) return s.g;
  let lo = 0, hi = h.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (h[mid].id < rowId) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best < 0 ? LEGACY_AUTH : h[best];
}
// may uid do perm? While a row is being handled: as of that row; otherwise now
function can(s, uid, perm) { return !s || !s.g ? true : (permsIn(authAt(s, s.evalAt), uid) & perm) === perm; }
const iCan = (s, perm) => !!s && !!s.g && (permsIn(s.g, s.me) & perm) === perm; // me, now (for the UI)
const securedAt = (s) => !!s.g && authAt(s, s.evalAt).secured;
const isOwner = (s, uid = s.me) => !!s.g && s.g.secured && s.g.owner === uid;
function rolePos(a, rid) {
  if (rid === "everyone") return 0;
  const i = a.roleOrder.indexOf(rid);
  return i < 0 ? -1 : a.roleOrder.length - i;
}
function topPos(a, uid) {
  if (uid === a.owner) return Infinity;
  let best = 0;
  for (const rid of a.memberRoles.get(uid) || []) best = Math.max(best, rolePos(a, rid));
  return best;
}
const rolesOf = (a, uid) => { const mine = new Set(a.memberRoles.get(uid) || []); return a.roleOrder.filter((rid) => mine.has(rid)); }; // top first
function roleColor(a, uid) {
  if (!a.secured) return null;
  for (const rid of rolesOf(a, uid)) { const r = a.roles.get(rid); if (r && r.color) return r.color; }
  return null;
}
function hoistOf(a, uid) { for (const rid of rolesOf(a, uid)) { const r = a.roles.get(rid); if (r && r.hoist) return rid; } return null; }

// (the "who may" stubs of other features call can(): canManageChannel, canManageServer, canStartThread,
// canRenameThread, canCloseThread, canPostInThread)

// --- the settings log
async function metaArrived(s, row, m) {
  if (!m || typeof m !== "object" || typeof m.k !== "string") return;
  const e = { id: Number(row.id), at: row.created_at, m, ver: await verifyRow(s, row, m) };
  if (e.id > s.metaApplied) { s.metaLog.push(e); await applyEntry(s, e); return; }
  let i = s.metaLog.length;
  while (i > 0 && s.metaLog[i - 1].id > e.id) i--;
  s.metaLog.splice(i, 0, e);
  await rebuildMeta(s);
}
async function rebuildMeta(s) {
  Object.assign(s, { channels: new Map(), chOrder: [], created: [], orderPref: null, rooms: new Map(), cats: new Map(), catOrder: [], catCreated: [], catPref: null, chCat: new Map() });
  delete s.receipts;
  s.g = govDefaults(); s.authHist = []; s.metaApplied = 0;
  for (const e of s.metaLog) await applyEntry(s, e);
}
async function applyEntry(s, e) {
  const g = s.g, m = e.m;
  s.metaApplied = e.id;
  g.seen++;
  if (g.createdAt == null) g.createdAt = e.at;
  if (m.k === "server" && g.creatorBy == null) g.creatorBy = typeof m.by === "string" ? m.by : "";
  const actor = e.ver.ok ? e.ver.uid : null;
  const why = authorize(s, e, actor);
  if (why) {
    g.ignored++;
    g.ignoredList.push({ id: e.id, at: e.at, k: clean(m.k, 30), actor, n: clean(m.n, 30) || "someone", why });
    if (g.ignoredList.length > 200) g.ignoredList.shift();
    return;
  }
  const desc = describeMeta(s, m);
  if (GOV_KINDS.has(m.k)) applyGov(s, e, actor); else await applyMeta(s, m);
  g.audit.push({ id: e.id, at: e.at, actor, n: clean(m.n, 30) || "someone", k: m.k, desc, target: typeof m.uid === "string" ? m.uid : null });
  if (AUTH_KINDS.has(m.k)) s.authHist.push({ id: e.id, secured: g.secured, owner: g.owner, roles: new Map(g.roles), roleOrder: g.roleOrder.slice(), memberRoles: new Map(g.memberRoles), bans: new Map(g.bans) });
}
// null when the event may happen, else why not
function authorize(s, e, actor) {
  const g = s.g, m = e.m, k = m.k;
  if (g.deleted) return "server deleted";
  if (e.ver.why && e.ver.why !== "unsigned") return "signature " + e.ver.why; // forged, replayed or stale: never
  if (k === "genesis") return actor && g.seen === 1 ? null : "genesis that isn't the first event";
  if (!g.secured) {
    if (k === "claim" || SELF_KINDS.has(k)) return actor ? null : "unsigned";
    if (LOCKED_KINDS.has(k)) return "nobody owns the server yet";
    return null; // old rules: anyone may change anything
  }
  if (!actor) return "unsigned";
  if (k === "claim") return "the server already has an owner";
  if (SELF_KINDS.has(k)) return null;
  if (k === "owner") return actor !== g.owner ? "only the owner can transfer" : typeof m.uid === "string" && UID_RE.test(m.uid) && m.uid !== g.owner ? null : "bad user id";
  if (k === "delete-server") return actor === g.owner ? null : "only the owner can delete the server";
  if (LOCKED_KINDS.has(k)) return checkRoles(g, actor, m);
  return (permsIn(g, actor) & (META_NEED[k] ?? P.MANAGE_SERVER)) ? null : "missing permission";
}
function checkRoles(g, actor, m) {
  const owner = actor === g.owner, mine = permsIn(g, actor), top = topPos(g, actor);
  if (!(mine & P.MANAGE_ROLES)) return "missing Manage roles";
  const below = (rid) => owner || rolePos(g, rid) < top;
  if (m.k === "role") {
    if (typeof m.rid !== "string" || (m.rid !== "everyone" && !RID_RE.test(m.rid))) return "bad role id";
    const old = g.roles.get(m.rid);
    if (old && !below(m.rid)) return "role isn't below theirs";
    if (!old && !owner && top < 1) return "needs a role to make roles";
    if (!old && g.roleOrder.length >= 250) return "too many roles";
    const add = normRole(m.rid, m, old).perms & ~(old ? old.perms : 0);
    return !owner && (add & ~mine) ? "can't grant permissions they don't have" : null;
  }
  if (m.k === "role-delete") return g.roles.has(m.rid) && m.rid !== "everyone" && below(m.rid) ? null : "can't delete that role";
  if (m.k === "role-order") {
    if (!Array.isArray(m.ids)) return "bad order";
    if (owner) return null;
    const fixed = g.roleOrder.length - top + 1; // their top role and everything above it stay put
    const next = normOrder(g, m.ids);
    for (let i = 0; i < fixed && i < g.roleOrder.length; i++) if (next[i] !== g.roleOrder[i]) return "can't move roles at or above their own";
    return null;
  }
  if (m.k === "member-roles") {
    if (typeof m.uid !== "string" || !UID_RE.test(m.uid) || !Array.isArray(m.roles)) return "bad member";
    if (owner) return null;
    if (m.uid === g.owner) return "can't change the owner's roles";
    if (m.uid !== actor && topPos(g, m.uid) >= top) return "member isn't below them";
    const before = new Set(g.memberRoles.get(m.uid) || []), after = new Set(normRoleList(g, m.roles));
    for (const rid of new Set([...before, ...after])) {
      if (before.has(rid) === after.has(rid)) continue;
      if (!below(rid)) return "role isn't below theirs";
      if (after.has(rid) && (g.roles.get(rid).perms & ~mine)) return "can't grant permissions they don't have";
    }
    return null;
  }
  return "unknown";
}
function normRole(rid, m, old) {
  const perms = (Number.isInteger(m.perms) ? m.perms : old ? old.perms : 0) & P_ALL;
  if (rid === "everyone") return { id: "everyone", name: "@everyone", color: null, perms, hoist: false, mentionable: false };
  return {
    id: rid, name: clean(m.name, 40).replace(/^@+/, "") || "new role",
    color: typeof m.color === "string" && /^#[0-9a-f]{6}$/i.test(m.color) ? m.color.toLowerCase() : null,
    perms, hoist: m.hoist === true, mentionable: m.mentionable === true,
  };
}
function normOrder(g, ids) {
  const want = new Set(g.roleOrder), seen = new Set(), out = [];
  for (const id of [...(Array.isArray(ids) ? ids : []), ...g.roleOrder]) if (want.has(id) && !seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}
const normRoleList = (g, list) => [...new Set((Array.isArray(list) ? list : []).filter((r) => typeof r === "string" && r !== "everyone" && g.roles.has(r)))].slice(0, 50);
function applyGov(s, e, actor) {
  const g = s.g, m = e.m;
  switch (m.k) {
    case "genesis":
      g.v2 = g.secured = true; g.owner = actor; g.securedAt = e.id;
      if (clean(m.name, 60)) { s.name = clean(m.name, 60); saveServers(); }
      break;
    case "claim": g.secured = true; g.owner = actor; g.securedAt = e.id; break;
    case "owner": g.owner = m.uid; break;
    case "delete-server": g.deleted = true; break;
    case "server-profile": g.profile = { desc: String(m.desc ?? "").slice(0, 1000) }; break;
    case "role": {
      const old = g.roles.get(m.rid);
      g.roles.set(m.rid, normRole(m.rid, m, old));
      if (!old) g.roleOrder.push(m.rid); // new roles start at the bottom, just above @everyone
      break;
    }
    case "role-delete":
      g.roles.delete(m.rid);
      g.roleOrder = g.roleOrder.filter((x) => x !== m.rid);
      for (const [u, l] of g.memberRoles) if (l.includes(m.rid)) g.memberRoles.set(u, l.filter((x) => x !== m.rid));
      break;
    case "role-order": g.roleOrder = normOrder(g, m.ids); break;
    case "member-roles": g.memberRoles.set(m.uid, normRoleList(g, m.roles)); break;
    case "member": case "profile": {
      const old = g.roster.get(actor);
      g.roster.set(actor, { uid: actor, name: clean(m.name, 30) || clean(m.n, 30) || "someone", joined: old ? old.joined : e.at, left: false });
      break;
    }
    case "leave": { const old = g.roster.get(actor); if (old) g.roster.set(actor, { ...old, left: true }); break; }
  }
}
function nameOf(s, uid) {
  if (!uid) return "someone";
  const r = s.g && s.g.roster.get(uid);
  if (r) return r.name;
  const p = s.members.find((x) => x.s === uid);
  return p ? p.n : "#" + uid.slice(0, 6);
}
// the audit log's line, made before the event is applied (so it can name what was there before)
function describeMeta(s, m) {
  const g = s.g;
  const ch = (id) => (s.channels.get(id) ? "#" + s.channels.get(id).name : "a channel");
  const cat = (id) => (s.cats.get(id) ? s.cats.get(id).name : "a category");
  const role = (rid) => (g.roles.get(rid) ? g.roles.get(rid).name : "a role");
  switch (m.k) {
    case "genesis": return `created the server "${clean(m.name, 60)}"`;
    case "server": return `named the server "${clean(m.name, 60)}"`;
    case "rename-server": return `renamed the server from "${s.name}" to "${clean(m.name, 60)}"`;
    case "server-profile": return "changed the server description";
    case "server-setting": return `set ${clean(m.key, 30)} to ${clean(String(m.value), 30)}`;
    case "channel": return `created ${m.plain ? "the not-encrypted channel" : "channel"} #${channelSlug(m.name)}`;
    case "rename-channel": return `renamed ${ch(m.id)} to #${channelSlug(m.name)}`;
    case "topic": return `changed the topic of ${ch(m.id)}`;
    case "delete-channel": return `deleted ${ch(m.id)}`;
    case "order": return "reordered the channels";
    case "category": return `created the category ${catName(m.name)}`;
    case "rename-category": return `renamed the category ${cat(m.id)} to ${catName(m.name)}`;
    case "delete-category": return `deleted the category ${cat(m.id)}`;
    case "category-order": return "reordered the categories";
    case "channel-category": return `moved ${ch(m.id)} ${typeof m.cat === "string" ? "to " + cat(m.cat) : "out of its category"}`;
    case "channel-mode": return `made ${ch(m.id)} ${(MODE_INFO[m.mode] || MODE_INFO.normal).label.toLowerCase()}`;
    case "claim": return "claimed ownership of the server";
    case "owner": return `transferred ownership to ${nameOf(s, m.uid)}`;
    case "delete-server": return "deleted the server";
    case "role": return g.roles.has(m.rid) ? `updated the role ${role(m.rid)}` : `created the role ${clean(m.name, 40) || "new role"}`;
    case "role-delete": return `deleted the role ${role(m.rid)}`;
    case "role-order": return "reordered the roles";
    case "member-roles": {
      const before = new Set(g.memberRoles.get(m.uid) || []), after = normRoleList(g, m.roles);
      const add = after.filter((r) => !before.has(r)).map(role), del = [...before].filter((r) => !after.includes(r)).map(role);
      return `changed ${nameOf(s, m.uid)}'s roles` + (add.length ? `: added ${add.join(", ")}` : "") + (del.length ? `${add.length ? "," : ":"} removed ${del.join(", ")}` : "");
    }
    case "member": return "joined the server";
    case "profile": return `changed their name to ${clean(m.name, 30)}`;
    case "leave": return "left the server";
    default: return `${clean(m.k, 30)}`;
  }
}
// after a settings event while the server is up: redraw what depends on it
function govChanged(s) {
  if (s.g.deleted) return serverGone(s);
  if (S.current === s.id) { renderMembers(); renderGovHead(s, curChannel()); scheduleRender(); }
  if (SD.s === s) refreshServerSettings();
  rosterSync(s); // e.g. a server that got an owner before I had a roster entry
}
function serverGone(s) {
  if (s.gone || !S.servers.has(s.id)) return;
  s.gone = true;
  if (SD.s === s) closeServerSettings();
  leaveServer(s);
  toast(`"${s.name}" was deleted by its owner`);
}
// my own roster entry: join once, then whenever my name changes
async function rosterSync(s) {
  if (!s.ready || s.gone || !S.servers.has(s.id) || !s.g.seen || s.g.deleted || s.rosterBusy || !S.name) return;
  const r = s.g.roster.get(s.me);
  const k = !r || r.left ? "member" : r.name !== S.name ? "profile" : null;
  if (!k) return;
  s.rosterBusy = true;
  try { await sendMeta(s, { k, name: S.name }); } catch (e) { console.error(e); } finally { s.rosterBusy = false; }
}

// --- channel and thread rows: one gate before anything is applied.
// null: drop it. Else {ok: signed and valid, sec: the server had an owner at that row, ev: may ping
// everyone, mm: may manage messages}. Unsigned messages after an owner exists still show (marked).
async function gateEvent(s, row, p) {
  const ver = await verifyRow(s, row, p);
  if (ver.why && ver.why !== "unsigned") return null; // forged, replayed or stale
  const a = authAt(s, Number(row.id)), kind = p.k || "msg";
  if (!a.secured) return { ok: ver.ok, sec: false, ev: true, mm: false };
  if (!ver.ok) return kind === "msg" ? { ok: false, sec: true, ev: false, mm: false } : null;
  const perms = permsIn(a, ver.uid);
  const need = kind === "msg" ? P.SEND | (Array.isArray(p.f) && p.f.length ? P.ATTACH : 0)
    : kind === "react" ? P.REACT : kind === "pin" ? P.MANAGE_MESSAGES : kind === "thread" ? P.SEND : 0;
  if ((perms & need) !== need) return null;
  return { ok: true, sec: true, ev: !!(perms & P.MENTION_EVERYONE), mm: !!(perms & P.MANAGE_MESSAGES) };
}
function govMsg(s, msg, gate) {
  msg.v = gate.ok; msg.ev = gate.ev; msg.sec = gate.sec;
  if (!gate.ok) { msg.ls = msg.s; if (msg.s === s.lme && !gate.sec) msg.s = s.me; } // my own pre-signing messages
}
function govFx(f, gate, p) {
  f.v = gate.ok; f.sec = gate.sec; f.mm = gate.mm;
  f.lme = gate.ok && typeof p.lme === "string" ? p.lme : null;
}
// edit (and delete) of msg by f's sender: a signed message only by its signer; an unsigned one by the
// same sender id while nobody owns the server, never after (moderators can still delete it)
function mayEdit(msg, f) {
  if (msg.v) return !!f.v && f.s === msg.s;
  if (f.sec) return false;
  return f.s === msg.s || (!!f.lme && f.lme === (msg.ls || msg.s));
}
const mayDelete = (msg, f) => mayEdit(msg, f) || (!!f.sec && !!f.v && !!f.mm);
// role mentions: "@Role" pings its members when the role is mentionable or the sender may ping everyone
function mentionsMyRole(s, t, ev) {
  if (!s || !s.g || !s.g.secured) return false;
  for (const rid of rolesOf(s.g, s.me)) {
    const r = s.g.roles.get(rid);
    if (!r || !(r.mentionable || ev)) continue;
    if (new RegExp("(^|[^\\w@])@" + r.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", "iu").test(t)) return true;
  }
  return false;
}

// --- claiming a legacy server
const claimable = (s) => !!s.g && !s.g.secured && !s.g.deleted && s.g.seen > 0;
const isCreator = (s) => !!s.g.creatorBy && s.g.creatorBy === s.lme;
const claimOpensAt = (s) => (s.g.createdAt ? Date.parse(s.g.createdAt) + CLAIM_WAIT : Infinity);
const mayClaim = (s) => claimable(s) && (isCreator(s) || Date.now() >= claimOpensAt(s));
async function claimFlow(s) {
  if (!mayClaim(s)) return;
  const ok = await confirmBox({ title: `Claim ${s.name}?`, text: "You become its owner: from then on only signed changes count, and only people you give roles to can change channels, roles and settings. People on an old version of Hive can still read and chat, but their messages show as unverified.", ok: "Claim ownership" });
  if (!ok) return;
  try {
    await sendMeta(s, { k: "claim" });
    toast(isOwner(s) ? `You own ${s.name} now` : "Someone else claimed it first");
  } catch (e) { console.error(e); toast("Couldn't claim the server"); }
}
// renderHead's hook: the claim banner, and the message box when I may not send
function renderGovHead(s, c) {
  const b = $("claimBanner");
  if (b) b.hidden = !(s && s.ready && claimable(s) && isCreator(s) && !store.get("hive-claim-later-" + s.id));
  const ta = $("text");
  const mute = !!(s && c && s.g && s.g.secured && !iCan(s, P.SEND));
  if (ta.disabled !== mute) ta.disabled = mute;
  if (mute) ta.placeholder = "You don't have permission to send messages in this server";
}

// ---------- server settings dialog, member list, profiles ----------
// A full-screen dialog with tabs. Tabs are a list, so later ones (bans, channels, welcome screen)
// only need an entry here and a render function.
const SD = { s: null, tab: "overview", role: null, draft: null, auditUser: "", auditKind: "", memberQ: "", dirty: false };
const SRV_TABS = [
  { id: "overview", label: "Overview", render: srvOverview },
  { id: "roles", label: "Roles", render: srvRoles },
  { id: "members", label: "Members", render: srvMembers },
  { id: "audit", label: "Audit log", render: srvAudit, show: (s) => iCan(s, P.VIEW_AUDIT_LOG) },
  { id: "invites", label: "Invites", render: srvInvites },
];
function mkEl(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k === "style") n.style.cssText = v;
    else if (k.startsWith("on")) n[k] = v;
    else if (k in n && typeof v !== "string") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
}
const uidTag = (uid) => (uid ? "#" + uid.slice(0, 6) : "");
const fmtDate = (at) => (at ? new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "");
// a safety number to compare in person: 8 groups of 5 digits from the uid (which is a hash of the key)
function safetyNumber(uid) {
  let b;
  try { b = unb64u(uid); } catch { return ""; }
  const out = [];
  for (let i = 0; i + 1 < b.length && out.length < 8; i += 2) out.push(String(((b[i] << 8) | b[i + 1]) % 100000).padStart(5, "0"));
  return out.join(" ");
}
function memberAvatar(name, uid, cls = "avatar sm") {
  const av = mkEl("div", { class: cls, text: initials(name) });
  av.style.background = colorFor(uid);
  return av;
}
function roleChip(r, onRemove) {
  const c = mkEl("span", { class: "role-chip" }, mkEl("i", { style: `background:${r.color || "var(--muted)"}` }), r.name);
  if (onRemove) c.append(mkEl("button", { type: "button", class: "x", title: "Remove role", "aria-label": "Remove " + r.name, text: "✕", onclick: onRemove }));
  return c;
}
function rosterAll(s) { // everyone known: the roster plus whoever is online with a user id
  const out = new Map();
  for (const r of s.g.roster.values()) if (!r.left) out.set(r.uid, { ...r });
  for (const m of s.members) if (UID_RE.test(m.s) && !out.has(m.s)) out.set(m.s, { uid: m.s, name: m.n, joined: null });
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function openServerSettings(s, tab = "overview") {
  if (!s || !s.g) return;
  closeMenu();
  let dlg = $("dlgServer");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgServer", class: "srv-dlg", "aria-label": "Server settings" });
    dlg.addEventListener("close", () => { SD.s = null; });
    dlg.addEventListener("focusout", () => setTimeout(() => { if (SD.dirty && !dlg.contains(document.activeElement)) refreshServerSettings(); }, 0));
    document.body.append(dlg);
  }
  Object.assign(SD, { s, tab, role: null, draft: null, auditUser: "", auditKind: "", memberQ: "", dirty: false });
  renderServerSettings();
  if (!dlg.open) dlg.showModal();
}
function closeServerSettings() { const d = $("dlgServer"); SD.s = null; if (d && d.open) d.close(); }
// redraw on news, but not under someone's fingers: a focused text box waits until it loses focus
function refreshServerSettings() {
  const d = $("dlgServer");
  if (!d || !SD.s) return;
  const a = document.activeElement;
  if (a && d.contains(a) && (a.matches("input:not([type=checkbox]):not([type=color]), textarea, select"))) { SD.dirty = true; return; }
  renderServerSettings();
}
function renderServerSettings() {
  const d = $("dlgServer"), s = SD.s;
  if (!d || !s) return;
  SD.dirty = false;
  const tabs = SRV_TABS.filter((t) => !t.show || t.show(s));
  if (!tabs.some((t) => t.id === SD.tab)) SD.tab = "overview";
  const tab = tabs.find((t) => t.id === SD.tab);
  const keep = d.querySelector(".srv-content");
  const scroll = keep ? keep.scrollTop : 0;
  d.textContent = "";
  const nav = mkEl("nav", { class: "srv-nav" },
    mkEl("div", { class: "srv-nav-title", text: s.name }),
    tabs.map((t) => mkEl("button", { type: "button", class: t.id === SD.tab ? "on" : "", text: t.label, onclick: () => { SD.tab = t.id; renderServerSettings(); } })));
  const body = mkEl("section", { class: "srv-body" },
    mkEl("header", {}, mkEl("h2", { text: tab.label }), mkEl("button", { type: "button", class: "icon-btn", title: "Close (Esc)", "aria-label": "Close", text: "✕", onclick: closeServerSettings })),
  );
  const content = mkEl("div", { class: "srv-content" });
  tab.render(s, content);
  body.append(content);
  d.append(mkEl("div", { class: "srv-wrap" }, nav, body));
  emojify(d);
  content.scrollTop = scroll;
}
function srvCard(title, ...kids) { return mkEl("div", { class: "srv-card" }, title && mkEl("h3", { text: title }), ...kids); }
function modeText(s) {
  const g = s.g;
  if (g.v2) return "Signed server: it was made with an owner, and only signed changes from people with the right permissions count.";
  if (g.secured) return "Claimed server: it has an owner since the claim. Only signed changes from people with the right permissions count.";
  return "Nobody owns this server yet (it was made with an older Hive). Until someone claims it, anyone with the invite link can change anything.";
}

function srvOverview(s, el) {
  const g = s.g, manage = iCan(s, P.MANAGE_SERVER);
  const name = mkEl("input", { value: s.name, maxLength: 60, disabled: !manage, "aria-label": "Server name" });
  const desc = mkEl("textarea", { rows: 3, maxLength: 1000, disabled: !manage, placeholder: manage ? "What's this server about?" : "", "aria-label": "Description" });
  desc.value = g.profile.desc || "";
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", disabled: !manage, onclick: async () => {
    const n = clean(name.value, 60), dsc = desc.value.trim().slice(0, 1000);
    try {
      if (n && n !== s.name) await sendMeta(s, { k: "rename-server", name: n });
      if (dsc !== (g.profile.desc || "")) await sendMeta(s, { k: "server-profile", desc: dsc });
      toast("Saved");
    } catch (e) { console.error(e); toast("Couldn't save"); }
    renderServerSettings();
  } });
  el.append(srvCard("Server", mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), name),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Description" }), desc),
    manage ? mkEl("div", { class: "row end" }, save) : mkEl("p", { class: "muted", text: "You need Manage server to change these." })));

  const own = srvCard("Ownership", mkEl("p", { class: "muted", text: modeText(s) }));
  if (g.secured) {
    own.append(mkEl("div", { class: "srv-owner" }, memberAvatar(nameOf(s, g.owner), g.owner), mkEl("b", { text: nameOf(s, g.owner) }), mkEl("span", { class: "uid", text: uidTag(g.owner) }), g.owner === s.me && mkEl("span", { class: "muted", text: "(you)" })));
  } else if (claimable(s)) {
    if (mayClaim(s)) own.append(mkEl("p", { text: isCreator(s) ? "You made this server, so you can claim it now." : "Its creator didn't claim it within 14 days, so anyone in it may now." }), mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Claim ownership", onclick: () => claimFlow(s) })));
    else own.append(mkEl("p", { class: "muted", text: `The person who made it can claim it now. Anyone else can from ${fmtDate(claimOpensAt(s))}.` }));
  }
  if (isOwner(s)) {
    own.append(mkEl("div", { class: "row" },
      mkEl("button", { type: "button", text: "Transfer ownership…", onclick: () => transferFlow(s) }),
      mkEl("button", { type: "button", class: "danger-fill", text: "Delete server…", onclick: () => deleteServerFlow(s) })));
  }
  el.append(own);
  el.append(srvCard("Your identity", mkEl("p", { class: "muted", text: "Everything you send is signed with a key that lives in this browser. Others see you as:" }),
    mkEl("div", { class: "srv-owner" }, memberAvatar(S.name || "?", s.me), mkEl("b", { text: S.name || "you" }), mkEl("span", { class: "uid", text: uidTag(s.me) })),
    mkEl("p", { class: "muted", text: "Safety number: " + safetyNumber(s.me) })));
}

function srvInvites(s, el) {
  el.append(srvCard("Invite link",
    mkEl("p", { text: "This server has one invite link. Anyone who has it can read everything and join, and that can't be taken back yet: there's no way to revoke it or to remove someone for real." }),
    mkEl("p", { class: "muted", text: "Roles decide what people may change, but not who can read. Real invites (that expire, can be revoked, and come with kicks and bans that lock people out) are coming later. Until then, only share the link with people you trust." }),
    iCan(s, P.CREATE_INVITE) ? mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Copy invite link", onclick: () => copy(inviteUrl(s.secret), "Invite link copied. Anyone with it can join, share it privately") }))
      : mkEl("p", { class: "muted", text: "You don't have Create invite." })));
}

// --- roles
function canEditRole(s, rid) {
  const g = s.g;
  if (!g.secured || !iCan(s, P.MANAGE_ROLES)) return false;
  return isOwner(s) || rolePos(g, rid) < topPos(g, s.me);
}
function srvRoles(s, el) {
  const g = s.g;
  if (!g.secured) {
    el.append(srvCard("Roles", mkEl("p", { text: "Roles need an owner. Claim the server first (in Overview); until then anyone can change anything anyway." })));
    return;
  }
  const manage = iCan(s, P.MANAGE_ROLES);
  if (!SD.role || !g.roles.has(SD.role)) { SD.role = g.roleOrder[0] || "everyone"; SD.draft = null; }
  const list = mkEl("ul", { class: "role-list" });
  const count = (rid) => rid === "everyone" ? rosterAll(s).length : rosterAll(s).filter((m) => (g.memberRoles.get(m.uid) || []).includes(rid)).length;
  for (const rid of [...g.roleOrder, "everyone"]) {
    const r = g.roles.get(rid);
    const movable = rid !== "everyone" && canEditRole(s, rid);
    const li = mkEl("li", { class: (rid === SD.role ? "on" : "") + (movable ? " movable" : ""), "data-rid": rid, draggable: movable ? "true" : null, tabindex: 0,
      onclick: () => { if (SD.role !== rid) { SD.role = rid; SD.draft = null; renderServerSettings(); } },
      onkeydown: (e) => { if (e.key === "Enter") li.click(); } },
    movable && mkEl("span", { class: "grip-dots", text: "⋮⋮", title: "Drag to reorder" }),
    mkEl("i", { class: "dot", style: `background:${r.color || "var(--muted)"}` }), mkEl("span", { class: "nm", text: r.name }), mkEl("span", { class: "n", text: String(count(rid)) }));
    list.append(li);
  }
  wireRoleDrag(s, list);
  const left = mkEl("div", { class: "role-col" },
    manage && mkEl("button", { type: "button", class: "primary", text: "+ Create role", onclick: () => createRoleFlow(s) }),
    list,
    mkEl("p", { class: "muted small", text: "Higher roles outrank lower ones. You can only edit, hand out and move roles below your own top role." }));
  el.append(mkEl("div", { class: "roles-grid" }, left, roleEditor(s)));
}
function roleEditor(s) {
  const g = s.g, rid = SD.role, r = g.roles.get(rid);
  const editable = canEditRole(s, rid), mine = permsIn(g, s.me), owner = isOwner(s);
  if (!SD.draft || SD.draft.id !== rid) SD.draft = { ...r };
  const d = SD.draft, every = rid === "everyone";
  const box = mkEl("div", { class: "role-edit" });
  box.append(mkEl("h3", { text: every ? "@everyone" : "Edit role" }));
  if (every) box.append(mkEl("p", { class: "muted", text: "What everybody in the server may do, whatever their roles." }));
  if (!editable) box.append(mkEl("p", { class: "muted", text: every || iCan(s, P.MANAGE_ROLES) ? "You can't change this role: it isn't below your top role, or you lack Manage roles." : "You need Manage roles to change roles." }));
  if (!every) {
    const nm = mkEl("input", { value: d.name, maxLength: 40, disabled: !editable, "aria-label": "Role name", oninput: () => { d.name = nm.value; } });
    const col = mkEl("input", { type: "color", value: d.color || "#99aab5", disabled: !editable || !d.color, "aria-label": "Role color", oninput: () => { d.color = col.value; } });
    const noCol = mkEl("input", { type: "checkbox", checked: !d.color, disabled: !editable, onchange: () => { d.color = noCol.checked ? null : col.value; col.disabled = noCol.checked; } });
    const hoist = mkEl("input", { type: "checkbox", checked: d.hoist, disabled: !editable, onchange: () => { d.hoist = hoist.checked; } });
    const ment = mkEl("input", { type: "checkbox", checked: d.mentionable, disabled: !editable, onchange: () => { d.mentionable = ment.checked; } });
    box.append(
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), nm),
      mkEl("div", { class: "srv-field" }, mkEl("span", { text: "Color" }), mkEl("div", { class: "row" }, col, mkEl("label", { class: "check" }, noCol, " No color"))),
      mkEl("label", { class: "check" }, hoist, mkEl("span", { text: "Show members with this role separately in the member list" })),
      mkEl("label", { class: "check" }, ment, mkEl("span", { text: "Let anyone @mention this role" })));
  }
  const perms = mkEl("div", { class: "perm-list" });
  for (const [key, label, hint] of PERM_INFO) {
    const bit = P[key];
    const grantable = editable && (owner || (mine & bit) || (d.perms & bit));
    const cb = mkEl("input", { type: "checkbox", "aria-label": label, checked: !!(d.perms & bit), disabled: !grantable, onchange: () => { d.perms = cb.checked ? d.perms | bit : d.perms & ~bit; } });
    perms.append(mkEl("label", { class: "perm" + (key === "ADMIN" ? " admin" : "") }, mkEl("span", {}, mkEl("b", { text: label }), mkEl("small", { class: "muted", text: hint })), cb));
  }
  box.append(mkEl("h4", { text: "Permissions" }), perms);
  if (editable) {
    box.append(mkEl("div", { class: "row end sticky" },
      !every && mkEl("button", { type: "button", class: "ghost danger-text", text: "Delete role", onclick: () => deleteRoleFlow(s, rid) }),
      mkEl("button", { type: "button", class: "ghost", text: "Reset", onclick: () => { SD.draft = null; renderServerSettings(); } }),
      mkEl("button", { type: "button", class: "primary", text: "Save changes", onclick: () => saveRole(s) })));
  }
  if (!every) {
    const holders = rosterAll(s).filter((m) => (g.memberRoles.get(m.uid) || []).includes(rid));
    const canGive = editable && (owner || !(r.perms & ~mine));
    const ml = mkEl("div", { class: "role-members" });
    for (const m of holders) {
      const can = canGive && (owner || m.uid === s.me || topPos(g, m.uid) < topPos(g, s.me)) && m.uid !== g.owner;
      ml.append(mkEl("span", { class: "role-chip" }, mkEl("i", { style: `background:${colorFor(m.uid)}` }), m.name, mkEl("small", { class: "uid", text: uidTag(m.uid) }),
        can && mkEl("button", { type: "button", class: "x", text: "✕", title: "Take the role away", onclick: () => setMemberRole(s, m.uid, rid, false) })));
    }
    if (!holders.length) ml.append(mkEl("span", { class: "muted", text: "Nobody has this role yet." }));
    box.append(mkEl("h4", { text: `Members (${holders.length})` }), ml);
    if (canGive) {
      const others = rosterAll(s).filter((m) => !(g.memberRoles.get(m.uid) || []).includes(rid) && (owner || m.uid === s.me || topPos(g, m.uid) < topPos(g, s.me)) && (owner || m.uid !== g.owner));
      if (others.length) {
        const sel = mkEl("select", { "aria-label": "Add a member" }, mkEl("option", { value: "", text: "Add a member…" }), others.map((m) => mkEl("option", { value: m.uid, text: `${m.name} ${uidTag(m.uid)}` })));
        sel.onchange = () => { if (sel.value) setMemberRole(s, sel.value, rid, true); };
        box.append(sel);
      }
    }
  }
  return box;
}
async function createRoleFlow(s) {
  const n = await ask({ title: "Create role", placeholder: "Role name", value: "new role", ok: "Create", max: 40 });
  if (!n || !clean(n, 40)) return;
  const rid = rand(9);
  try {
    await sendMeta(s, { k: "role", rid, name: clean(n, 40), color: null, perms: 0, hoist: false, mentionable: false });
    if (s.g.roles.has(rid)) { SD.role = rid; SD.draft = null; } else toast("Couldn't create the role (not allowed)");
  } catch (e) { console.error(e); toast("Couldn't create the role"); }
  renderServerSettings();
}
async function saveRole(s) {
  const d = SD.draft;
  if (!d) return;
  const ev = d.id === "everyone" ? { k: "role", rid: "everyone", perms: d.perms }
    : { k: "role", rid: d.id, name: clean(d.name, 40) || "new role", color: d.color, perms: d.perms, hoist: !!d.hoist, mentionable: !!d.mentionable };
  try {
    await sendMeta(s, ev);
    const r = s.g.roles.get(d.id);
    toast(r && r.perms === d.perms ? "Role saved" : "Not allowed: that change was ignored");
  } catch (e) { console.error(e); toast("Couldn't save the role"); }
  SD.draft = null;
  renderServerSettings();
}
async function deleteRoleFlow(s, rid) {
  const r = s.g.roles.get(rid);
  if (!r || !(await confirmBox({ title: `Delete the role ${r.name}?`, text: "Everyone who has it loses it.", ok: "Delete" }))) return;
  try { await sendMeta(s, { k: "role-delete", rid }); } catch (e) { console.error(e); toast("Couldn't delete the role"); }
  SD.role = null; SD.draft = null;
  renderServerSettings();
}
async function setMemberRole(s, uid, rid, on) {
  const now = s.g.memberRoles.get(uid) || [];
  const roles = on ? [...new Set([...now, rid])] : now.filter((x) => x !== rid);
  try {
    await sendMeta(s, { k: "member-roles", uid, roles });
    if ((s.g.memberRoles.get(uid) || []).includes(rid) !== on) toast("Not allowed: that change was ignored");
  } catch (e) { console.error(e); toast("Couldn't change the roles"); }
  renderServerSettings();
}
function wireRoleDrag(s, list) {
  let dragRid = null;
  list.addEventListener("dragstart", (e) => { const li = e.target.closest("li[data-rid]"); if (!li) return; dragRid = li.dataset.rid; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", dragRid); } catch {} li.classList.add("dragging"); });
  list.addEventListener("dragend", () => { dragRid = null; list.querySelectorAll(".drop-above, .drop-below, .dragging").forEach((x) => x.classList.remove("drop-above", "drop-below", "dragging")); });
  const target = (e) => {
    const li = e.target.closest("li[data-rid]");
    if (!li || !dragRid || li.dataset.rid === dragRid || li.dataset.rid === "everyone") return null;
    const r = li.getBoundingClientRect();
    return { li, after: e.clientY > r.top + r.height / 2 };
  };
  list.addEventListener("dragover", (e) => {
    const t = target(e);
    list.querySelectorAll(".drop-above, .drop-below").forEach((x) => x.classList.remove("drop-above", "drop-below"));
    if (!t) return;
    e.preventDefault();
    t.li.classList.add(t.after ? "drop-below" : "drop-above");
  });
  list.addEventListener("drop", async (e) => {
    const t = target(e);
    if (!t) return;
    e.preventDefault();
    const ids = s.g.roleOrder.filter((x) => x !== dragRid);
    const at = ids.indexOf(t.li.dataset.rid) + (t.after ? 1 : 0);
    ids.splice(at, 0, dragRid);
    try {
      await sendMeta(s, { k: "role-order", ids });
      if (s.g.roleOrder.join() !== ids.join()) toast("You can only move roles below your own top role");
    } catch (err) { console.error(err); toast("Couldn't reorder"); }
    renderServerSettings();
  });
}

// --- members
function srvMembers(s, el) {
  const g = s.g, online = new Set(s.members.map((m) => m.s));
  const q = mkEl("input", { type: "search", placeholder: "Search members", value: SD.memberQ, "aria-label": "Search members",
    oninput: () => { SD.memberQ = q.value; draw(); } });
  const table = mkEl("div", { class: "mem-table" });
  const draw = () => {
    table.textContent = "";
    const needle = SD.memberQ.trim().toLowerCase();
    const all = rosterAll(s).filter((m) => !needle || m.name.toLowerCase().includes(needle) || m.uid.toLowerCase().startsWith(needle.replace(/^#/, "")));
    for (const m of all) {
      const nm = mkEl("span", { class: "nm", text: m.name });
      if (roleColor(g, m.uid)) nm.style.color = roleColor(g, m.uid);
      const row = mkEl("div", { class: "mem-row" + (online.has(m.uid) ? " online" : "") },
        memberAvatar(m.name, m.uid),
        mkEl("div", { class: "who-col" }, mkEl("div", {}, nm, g.secured && m.uid === g.owner && mkEl("span", { class: "crown", title: "Owner", text: "👑" }), m.uid === s.me && mkEl("span", { class: "muted", text: " (you)" })),
          mkEl("div", { class: "muted small" }, mkEl("span", { class: "uid", text: uidTag(m.uid) }), m.joined ? " · joined " + fmtDate(m.joined) : "", online.has(m.uid) ? " · online" : "")),
        mkEl("div", { class: "chips" }, rolesOf(g, m.uid).map((rid) => roleChip(g.roles.get(rid)))),
        mkEl("button", { type: "button", class: "icon-btn", text: "⋯", title: "Member options", "aria-label": "Options for " + m.name,
          onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); memberActions(s, m, r.left, r.bottom + 4); } }));
      table.append(row);
    }
    if (!all.length) table.append(mkEl("p", { class: "muted", text: needle ? "Nobody matches." : "Nobody has joined with a new version of Hive yet." }));
  };
  draw();
  el.append(mkEl("p", { class: "muted", text: "Everyone who joined with this version of Hive, online or not. People on older versions only show while they're online." }), q, table);
}
// one list of what can be done to a member; kick, ban, timeout and nickname slot in here next
function memberActions(s, m, x, y) {
  const g = s.g, owner = isOwner(s);
  const manageable = g.secured && iCan(s, P.MANAGE_ROLES) && (owner || ((m.uid === s.me || topPos(g, m.uid) < topPos(g, s.me)) && m.uid !== g.owner));
  const has = new Set(g.memberRoles.get(m.uid) || []);
  const roleItems = manageable ? g.roleOrder.filter((rid) => canEditRole(s, rid) && (owner || !(g.roles.get(rid).perms & ~permsIn(g, s.me)))).map((rid) => ({
    label: g.roles.get(rid).name, icon: has.has(rid) ? "☑" : "☐", run: () => setMemberRole(s, m.uid, rid, !has.has(rid)),
  })) : [];
  openMenu(x, y, [
    { title: m.name },
    { label: "View profile", icon: "👤", run: () => openProfile(s, m.uid, m.name) },
    roleItems.length && { title: "Roles" },
    ...roleItems,
    "-",
    { label: "Copy user id", icon: "⧉", run: () => copy(m.uid, "User id copied") },
    owner && m.uid !== s.me && { label: "Transfer ownership to " + m.name, icon: "👑", danger: true, run: () => transferTo(s, m.uid) },
  ]);
}
async function transferFlow(s) {
  const people = rosterAll(s).filter((m) => m.uid !== s.me);
  if (!people.length) return toast("Nobody else has joined with this version of Hive yet");
  const r = document.querySelector(".srv-content").getBoundingClientRect();
  openMenu(r.left + 16, r.top + 16, [{ title: "Transfer ownership to" }, ...people.map((m) => ({ label: `${m.name} ${uidTag(m.uid)}`, icon: "👑", run: () => transferTo(s, m.uid) }))]);
}
async function transferTo(s, uid) {
  const n = nameOf(s, uid);
  if (!(await confirmBox({ title: `Make ${n} the owner?`, text: `${n} (${uidTag(uid)}) gets full control, including deleting the server. You can't take it back yourself.`, ok: "Transfer ownership" }))) return;
  try {
    await sendMeta(s, { k: "owner", uid });
    toast(s.g.owner === uid ? `${n} owns ${s.name} now` : "That didn't go through");
  } catch (e) { console.error(e); toast("Couldn't transfer ownership"); }
  renderServerSettings();
}
async function deleteServerFlow(s) {
  const typed = await ask({ title: `Delete ${s.name}?`, hint: `It disappears for everyone on an up-to-date Hive. Type the server's name to confirm.`, placeholder: s.name, ok: "Delete server", max: 60 });
  if (typed === null) return;
  if (clean(typed, 60) !== s.name) return toast("The name didn't match, nothing deleted");
  try { await sendMeta(s, { k: "delete-server" }); } catch (e) { console.error(e); toast("Couldn't delete the server"); }
}

// --- audit log
function srvAudit(s, el) {
  const g = s.g;
  const actors = new Map();
  for (const a of g.audit) if (a.actor) actors.set(a.actor, nameOf(s, a.actor));
  const kinds = [...new Set(g.audit.map((a) => a.k))].sort();
  const who = mkEl("select", { "aria-label": "Filter by user" }, mkEl("option", { value: "", text: "Everyone" }), mkEl("option", { value: "-", text: "Unsigned (old app)" }),
    [...actors].map(([u, n]) => mkEl("option", { value: u, text: `${n} ${uidTag(u)}` })));
  who.value = SD.auditUser;
  const what = mkEl("select", { "aria-label": "Filter by action" }, mkEl("option", { value: "", text: "All actions" }), kinds.map((k) => mkEl("option", { value: k, text: k })));
  what.value = SD.auditKind;
  who.onchange = () => { SD.auditUser = who.value; renderServerSettings(); };
  what.onchange = () => { SD.auditKind = what.value; renderServerSettings(); };
  el.append(mkEl("div", { class: "row" }, who, what));
  const list = mkEl("ol", { class: "audit" });
  const rows = g.audit.filter((a) => (!SD.auditUser || (SD.auditUser === "-" ? !a.actor : a.actor === SD.auditUser)) && (!SD.auditKind || a.k === SD.auditKind)).slice(-500).reverse();
  for (const a of rows) {
    const n = a.actor ? nameOf(s, a.actor) : a.n;
    list.append(mkEl("li", {}, memberAvatar(n, a.actor || a.n),
      mkEl("div", {}, mkEl("div", {}, mkEl("b", { text: n }), " ", a.actor ? mkEl("span", { class: "uid", text: uidTag(a.actor) }) : mkEl("span", { class: "tag unverified", text: "unsigned" }), " " + a.desc),
        mkEl("div", { class: "muted small", text: new Date(a.at).toLocaleString() }))));
  }
  if (!rows.length) list.append(mkEl("li", { class: "muted", text: "Nothing yet." }));
  el.append(list);
  if (isOwner(s) || !g.secured) {
    const ign = mkEl("details", { class: "srv-card" }, mkEl("summary", { text: `${g.ignored} change${g.ignored === 1 ? " was" : "s were"} ignored (not allowed, unsigned or forged)` }));
    const il = mkEl("ol", { class: "audit" });
    for (const x of g.ignoredList.slice().reverse()) il.append(mkEl("li", {}, mkEl("div", {}, mkEl("div", {}, mkEl("b", { text: x.actor ? nameOf(s, x.actor) : x.n + " (unsigned)" }), ` tried ${x.k}: ${x.why}`), mkEl("div", { class: "muted small", text: new Date(x.at).toLocaleString() }))));
    ign.append(il);
    el.append(ign);
  }
}

// --- member list (right side): hoisted roles, then Online, then Offline (the roster minus who's here)
function memberGroups(s) {
  const g = s.g, online = new Map();
  for (const m of s.members) if (!online.has(m.s)) online.set(m.s, m);
  const groups = [], used = new Set();
  if (g && g.secured) for (const rid of g.roleOrder) {
    const r = g.roles.get(rid);
    if (!r || !r.hoist) continue;
    const list = [...online.values()].filter((m) => !used.has(m.s) && hoistOf(g, m.s) === rid);
    for (const m of list) used.add(m.s);
    if (list.length) groups.push({ title: r.name, list });
  }
  const rest = [...online.values()].filter((m) => !used.has(m.s));
  if (rest.length) groups.push({ title: "Online", list: rest });
  const off = g ? [...g.roster.values()].filter((r) => !r.left && !online.has(r.uid)).map((r) => ({ s: r.uid, n: r.name, offline: true })).sort((a, b) => a.n.localeCompare(b.n)) : [];
  if (off.length) groups.push({ title: "Offline", list: off });
  return groups;
}
function memberRow(s, m) {
  const li = mkEl("li", { class: (m.idle ? "idle" : "") + (m.offline ? " offline" : ""), title: m.offline ? "Offline" : m.idle ? "Away" : null });
  li.dataset.member = m.s;
  li.dataset.name = m.n;
  const n = mkEl("span", { class: "name", text: m.n });
  const c = s.g && roleColor(s.g, m.s);
  if (c) n.style.color = c;
  li.append(memberAvatar(m.n, m.s), n);
  if (s.g && s.g.secured && m.s === s.g.owner) li.append(mkEl("span", { class: "crown", title: "Server owner", text: "👑" }));
  if (m.s === s.me) li.append(mkEl("span", { class: "you", text: "(you)" }));
  li.onclick = () => { if (UID_RE.test(m.s)) openProfile(s, m.s, m.n); };
  return li;
}

// --- profile popup: name, roles, and the safety number to compare in person
function openProfile(s, uid, name) {
  closeMenu();
  let dlg = $("dlgProfile");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgProfile", class: "profile-dlg" });
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
  }
  const g = s.g, r = g.roster.get(uid), n = (r && r.name) || name || nameOf(s, uid);
  dlg.textContent = "";
  dlg.append(mkEl("div", { class: "profile-top" }, memberAvatar(n, uid, "avatar lg"), mkEl("div", {},
      mkEl("h3", { text: n }), mkEl("div", { class: "muted small" }, mkEl("span", { class: "uid", text: uidTag(uid) }), g.secured && uid === g.owner ? " · 👑 owner" : "", uid === s.me ? " · you" : ""))),
    rolesOf(g, uid).length ? mkEl("div", { class: "chips" }, rolesOf(g, uid).map((rid) => roleChip(g.roles.get(rid)))) : null,
    r && r.joined ? mkEl("p", { class: "muted small", text: "Joined " + fmtDate(r.joined) }) : null,
    mkEl("h4", { text: "Safety number" }),
    mkEl("div", { class: "safety", text: safetyNumber(uid) }),
    mkEl("p", { class: "muted small", text: uid === s.me ? "Others see this number for you. If it matches on their screen, they're talking to this browser." : `Compare this with what ${n} sees on their own profile (in person or on a call). If it matches, their messages really come from them.` }),
    mkEl("div", { class: "row end" },
      uid !== s.me && mkEl("button", { type: "button", text: "Mention", onclick: () => { dlg.close(); insertMention(n); } }),
      mkEl("button", { type: "button", class: "primary", text: "Close", onclick: () => dlg.close() })));
  emojify(dlg);
  if (!dlg.open) dlg.showModal();
}

// appendMessage's hook: role color on the name, and the "unverified" mark once the server has an owner
function decorateAuthor(s, m, who, meta) {
  if (!s.g || m.local) return;
  if (m.v) { const c = roleColor(s.g, m.s); if (c) who.style.color = c; return; }
  if (m.v === false && s.g.secured) {
    meta.append(mkEl("span", { class: "tag unverified", text: m.sec ? "unverified (old app)" : "unverified",
      title: m.sec ? "Not signed: sent from an old version of Hive, or by someone pretending to be " + m.n + ". It can't be checked who sent it."
        : "Sent before this server had an owner, without a signature. It can't be checked who sent it." }));
  }
}

// ---------- incoming rows ----------
function boxFor(s, chId) {
  let b = s.msgs.get(chId);
  if (!b) {
    b = { rows: [], byId: new Map(), seen: new Set(), pendingFx: new Map(), pins: new Map(), last: null, firstId: null, lastId: null, loaded: false, more: false, batch: false };
    s.msgs.set(chId, b);
  }
  return b;
}
function insertSorted(arr, msg) {
  let i = arr.length;
  while (i > 0 && arr[i - 1].at > msg.at) i--;
  arr.splice(i, 0, msg);
  return i;
}
function applyFx(msg, f) {
  if (f.k === "edit") {
    if (f.t == null || !mayEdit(msg, f)) return;
    if (!msg.editAt || f.at >= msg.editAt) { msg.t = f.t; msg.edited = true; msg.editAt = f.at; }
  } else if (f.k === "del") {
    if (mayDelete(msg, f)) msg.deleted = true;
  } else if (f.k === "react") {
    if (!f.e) return;
    if (!msg.reacts) msg.reacts = new Map();
    const who = msg.reacts.get(f.e) || new Map();
    if (f.on) who.set(f.s, f.n); else { who.delete(f.s); if (f.lme && !f.sec) who.delete(f.lme); }
    if (who.size) msg.reacts.set(f.e, who); else msg.reacts.delete(f.e);
  }
}

async function handleRowInner(s, row, live) {
  if (row.room === s.metaRoom) {
    const id = String(row.id);
    if (s.metaSeen.has(id)) return;
    if (live && !s.ready) { s.metaHeld.push(row); return; } // live rows wait until the whole log is in
    s.metaSeen.add(id);
    let m;
    try { m = await unseal(s.key, s.metaRoom, row.iv, row.ct); } catch { return; }
    await metaArrived(s, row, m);
    if (s.ready) {
      renderRail();
      if (S.current === s.id) {
        const before = s.current;
        pickChannel(s);
        renderSide(); renderHead();
        if (s.current !== before) { if (s.current) openChannel(s, s.current); else renderLog(); }
      }
      govChanged(s);
    }
    return;
  }

  if (await threadRow(s, row, live)) return; // a thread's own room

  const chId = s.rooms.get(row.room);
  if (!chId) { // channel (or thread) not known yet, keep it for when it shows up
    const list = s.pending.get(row.room) || [];
    if (list.length < 300) list.push(row);
    s.pending.set(row.room, list);
    return;
  }
  const c = s.channels.get(chId);
  const box = boxFor(s, chId);
  const id = String(row.id);
  if (box.seen.has(id)) return;
  box.seen.add(id);
  if (!box.last || row.created_at > box.last) box.last = row.created_at; // for the "read up to" marker
  if (box.firstId == null || Number(row.id) < box.firstId) box.firstId = Number(row.id); // "load older" goes below this id

  // plain channels only accept plain rows and encrypted channels only encrypted ones,
  // so nobody can slip readable junk into an encrypted channel with just the public key
  let p;
  if (c.plain) {
    if (row.iv !== PLAIN_IV) return;
    try { p = JSON.parse(row.ct); } catch { return; }
  } else {
    if (row.iv === PLAIN_IV) return;
    try { p = await unseal(s.key, row.room, row.iv, row.ct); } catch { return; }
  }
  if (!p || typeof p !== "object") return;
  const gate = await gateEvent(s, row, p); // signature + permission as of this row; null: ignore it
  if (!gate) return;
  const kind = p.k || "msg";
  const viewing = S.current === s.id && s.current === chId;

  if (kind === "msg") {
    const files = cleanFiles(p.f, c.plain, s.id);
    const t = typeof p.t === "string" ? p.t.slice(0, MAX_LEN) : "";
    if (!t.trim() && !files.length) return;
    const msg = {
      id, at: row.created_at, s: String(p.s || ""), n: clean(p.n, 30) || "someone",
      t, files, re: p.re ? String(p.re) : null, edited: false, deleted: false, reacts: null,
      es: PACK_KEYS.has(p.es) ? p.es : null, // sender's emoji style; edits keep it
      sl: p.sl === true, // sent with /silent: no notification or sound for anyone
      im: p.im === true && p.sl !== true, // sent with /important: the only thing that gets through mute
    };
    govMsg(s, msg, gate);
    if (adoptLocal(s, box, msg, p.cn)) return; // my own message that was already showing as "sending"
    insertSorted(box.rows, msg);
    box.byId.set(id, msg);
    const fx = box.pendingFx.get(id);
    if (fx) { box.pendingFx.delete(id); for (const f of fx) applyFx(msg, f); }

    const mine = msg.s === s.me;
    if (viewing && !box.batch) renderMessage(s, chId, msg);
    if (live && !mine) {
      queueAck(s, msg.id, "delivered");
      s.typing.delete(msg.s);
      renderTyping();
      if (!viewing || away()) {
        s.unread.set(chId, (s.unread.get(chId) || 0) + 1);
        renderRail(); if (S.current === s.id) renderSide();
        updateTitle();
        // /silent or a silent channel: never; /important or an important channel: always; else unless muted
        if (shouldNotify(s, chId, msg)) { notify(s, chId, msg); ding(); }
      } else if (viewing) markSeen(s, chId);
      if (viewing && !box.batch) bumpJump();
    }
    return;
  }

  if (kind === "thread" || kind === "thread-name" || kind === "thread-state") {
    await threadEvent(s, chId, p, row, viewing && !box.batch);
    return;
  }

  if (kind === "pin") {
    const ref = String(p.ref || "");
    if (!ref) return;
    if (p.on === false) box.pins.delete(ref);
    else box.pins.set(ref, { id: ref, n: clean(p.pn, 30) || "someone", t: typeof p.pt === "string" ? p.pt.slice(0, 300) : "", at: typeof p.pat === "string" ? p.pat : row.created_at, by: clean(p.n, 30) });
    if (viewing && !box.batch) { scheduleRender(); renderHead(); }
    return;
  }

  if (kind === "edit" || kind === "del" || kind === "react") {
    const f = {
      k: kind, s: String(p.s || ""), n: clean(p.n, 30) || "someone", at: row.created_at,
      t: typeof p.t === "string" && p.t.trim() ? p.t.slice(0, MAX_LEN) : null,
      e: oneEmoji(p.e), on: p.on !== false,
    };
    govFx(f, gate, p);
    const ref = String(p.ref || "");
    const target = box.byId.get(ref);
    if (target) {
      applyFx(target, f);
      if (viewing && !box.batch) scheduleRender();
    } else {
      const list = box.pendingFx.get(ref) || [];
      if (list.length < 100) list.push(f);
      box.pendingFx.set(ref, list);
    }
  }
}

// @everyone and @here ping everybody; @Name pings that name only as a whole word,
// so "@v" doesn't ping someone because another person is called "vasko"
const EVERYONE_RE = /(^|[^\w@])@(everyone|here)(?![\w])/i;
// ev: the sender may ping everyone (false for unsigned messages and people without Mention @everyone)
function mentionsMe(text, ev = true, s = null) {
  const t = String(text || "");
  if (ev !== false && EVERYONE_RE.test(t)) return true;
  if (mentionsMyRole(s, t, ev !== false)) return true;
  if (!S.name) return false;
  const name = S.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(^|[^\\w@])@" + name + "(?![\\w])", "iu").test(t);
}
// "/silent hi" or "@silent hi" sends "hi" without notifying anyone
const SILENT_RE = /^\s*[\/@]silent(\s+|$)/i;
// "/important hi" or "@important hi" notifies even people who muted the server or channel
const IMPORTANT_RE = /^\s*[\/@]important(\s+|$)/i;

async function loadChannel(s, chId) {
  const box = boxFor(s, chId);
  if (box.loaded) return;
  box.loaded = true;
  const c = s.channels.get(chId);
  try {
    const rows = await s.conn.history(c.room, {});
    box.more = rows.length >= HISTORY;
    box.lastId = rows.reduce((m, r) => Math.max(m, Number(r.id)), box.lastId || 0); // catchUp goes on from here
    await enqueue(s, async () => { box.batch = true; for (const r of rows) await handleRow(s, r, false); box.batch = false; });
  } catch (e) { console.error(e); box.loaded = false; box.batch = false; toast("Couldn't load messages"); }
}

async function loadOlder(s, chId) {
  const box = boxFor(s, chId);
  const c = s.channels.get(chId);
  if (!c || box.firstId == null) return;
  const log = $("log");
  const fromBottom = log.scrollHeight - log.scrollTop;
  try {
    const rows = await s.conn.history(c.room, { beforeId: box.firstId });
    box.more = rows.length >= HISTORY;
    await enqueue(s, async () => { box.batch = true; for (const r of rows) await handleRow(s, r, false); box.batch = false; });
  } catch (e) { console.error(e); box.batch = false; toast("Couldn't load older messages"); return; }
  if (S.current === s.id && s.current === chId) {
    renderLog({ keep: false });
    log.scrollTop = log.scrollHeight - fromBottom;
  }
}

// Every row of a room with an id above afterId, oldest id first, a page at a time, through handleRow.
// Returns the highest id read. Stops after MAX_PAGES pages (capped: true); the next call goes on from there.
async function readForward(s, room, afterId, live) {
  let last = afterId || 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await s.conn.history(room, { afterId: last });
    for (const r of rows) last = Math.max(last, Number(r.id));
    await enqueue(s, async () => {
      for (const r of rows) { try { await handleRow(s, r, live); } catch (e) { console.error(e); } }
    });
    if (rows.length < PAGE) return { last, capped: false };
  }
  return { last, capped: true };
}

// The server's settings log (name, channels, categories). Rows that don't decrypt are junk and get skipped.
async function readMeta(s, live) {
  const { last, capped } = await readForward(s, s.metaRoom, s.metaLastId, live);
  s.metaLastId = last;
  if (capped && !s.metaCapped) {
    s.metaCapped = true;
    console.warn("settings log of", s.id, "has more than", MAX_PAGES * PAGE, "rows, reading the rest later");
    toast(`"${s.name}" has a flooded settings log. Stopped after ${MAX_PAGES * PAGE} rows, the rest loads later`);
  }
}

// Picks up anything missed while the socket was down (phones sleep a lot).
// Goes by row id, not created_at: a row may carry a created_at up to a minute ahead.
// The cursors only move here and in the history loads, never on live rows, so a live row
// that arrives right after a reconnect can't make catch-up skip the rows before it.
async function catchUp(s) {
  if (!s.ready || s.catching) return;
  s.catching = true;
  try {
    await readMeta(s, true);
    for (const [chId, box] of s.msgs) {
      if (box.lastId == null || !s.channels.has(chId)) continue; // not loaded (yet)
      box.lastId = (await readForward(s, s.channels.get(chId).room, box.lastId, true)).last;
    }
  } catch (e) { console.error(e); }
  finally { s.catching = false; }
}

// ---------- presence + typing ----------
async function trackMe(s) {
  const { iv, ct } = await seal(s.key, "presence:" + s.id, { n: S.name || "someone", s: s.me, idle: document.hidden });
  s.conn.track(iv, ct);
}
async function onPresence(s, list) {
  const out = [], seen = new Set();
  for (const p of list) {
    try {
      const m = await unseal(s.key, "presence:" + s.id, p.iv, p.ct);
      if (seen.has(m.s)) continue;
      seen.add(m.s);
      out.push({ s: m.s, n: clean(m.n, 30) || "someone", idle: m.idle === true });
    } catch {}
  }
  out.sort((a, b) => (a.idle - b.idle) || a.n.localeCompare(b.n));
  s.members = out;
  if (S.current === s.id) renderMembers();
}
async function onTyping(s, p) {
  let m;
  try { m = await unseal(s.key, "typing:" + s.id, p.iv, p.ct); } catch { return; }
  if (m.s === s.me) return;
  clearTimeout((s.typing.get(m.s) || {}).timer);
  const timer = setTimeout(() => { s.typing.delete(m.s); renderTyping(); }, 5000);
  s.typing.set(m.s, { n: clean(m.n, 30) || "someone", c: m.c, timer });
  renderTyping();
}
let lastTyping = 0;
async function sendTyping() {
  const s = cur();
  if (!s || !s.current || Date.now() - lastTyping < 3000) return;
  lastTyping = Date.now();
  const { iv, ct } = await seal(s.key, "typing:" + s.id, { n: S.name, s: s.me, c: s.current });
  s.conn.typing(iv, ct);
}

// ---------- notifications ----------
function away() { return document.hidden || !document.hasFocus(); }
function totalUnread() {
  let n = 0;
  for (const s of S.servers.values()) for (const v of s.unread.values()) n += v;
  return n;
}
function updateTitle() {
  const n = totalUnread();
  const s = cur();
  const base = s && s.current && s.channels.get(s.current) ? `#${s.channels.get(s.current).name} · ${s.name}` : "Hive";
  document.title = (n ? `(${n}) ` : "") + base;
}
// t: the thread the message is in (null for a channel message)
async function notify(s, chId, msg, t = null) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const c = s.channels.get(chId);
  const title = t ? `${msg.n} · 🧵 ${t.name} in #${c ? c.name : "?"} (${s.name})` : `${msg.n} · #${c ? c.name : "?"} (${s.name})`;
  const opts = {
    body: snippet(msg, 180),
    tag: t ? "hive-t-" + t.id : "hive-" + chId, renotify: true, icon: "icon-192.png",
    data: t ? { server: s.id, channel: chId, thread: t.id } : { server: s.id, channel: chId },
  };
  try { if (S.swReg) { await S.swReg.showNotification(title, opts); return; } } catch {}
  try {
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); openServer(s.id, chId).then(() => { if (t) openThread(s, t.id); }); n.close(); };
  } catch {}
}
function renderBell() {
  const b = $("bell");
  if (!("Notification" in window)) { b.hidden = true; return; }
  const p = Notification.permission;
  b.textContent = p === "granted" ? "🔔" : "🔕";
  b.title = p === "granted" ? "Notifications on" : p === "denied" ? "Notifications blocked in your browser's site settings" : "Turn on notifications";
}
async function askNotify() {
  if (!("Notification" in window)) return toast("This browser can't show notifications");
  if (Notification.permission === "granted") return toast("Notifications are on. Mute servers or channels with right-click");
  if (Notification.permission === "denied") return toast("Blocked: allow notifications in this site's settings");
  await Notification.requestPermission();
  renderBell();
  if (Notification.permission === "granted") toast("You'll get a notification for new messages while you're away");
}

// ---------- files ----------
// Images we are willing to show inline. SVG is left out on purpose: decrypted files are blob:
// URLs on our own origin, so we never render or open anything that could run script.
const IMG_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
const isImage = (f) => IMG_TYPES.has(f.type);
const fmtSize = (n) => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1) + " MB";

function snippet(m, max) {
  let t = (m.t || "").replace(/\s+/g, " ").trim();
  if (!t && m.files && m.files.length) t = m.files.length === 1 ? (isImage(m.files[0]) ? "📷 Image" : "📎 " + m.files[0].name) : `📎 ${m.files.length} files`;
  return t.length > max ? t.slice(0, max) + "…" : t;
}

function cleanFiles(list, plain, serverId) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const f of list.slice(0, MAX_FILES)) {
    if (!f || typeof f.p !== "string" || !f.p.startsWith(serverId + "/") || !/^[0-9a-f]{64}\/[A-Za-z0-9_-]{8,64}$/.test(f.p)) continue;
    if (!plain && (typeof f.iv !== "string" || f.iv.length > 32)) continue;
    out.push({
      p: f.p, iv: plain ? null : f.iv, name: clean(f.name, 120) || "file",
      type: typeof f.type === "string" ? f.type.slice(0, 100).toLowerCase() : "application/octet-stream",
      size: Number.isFinite(f.size) ? f.size : 0,
      w: Number.isFinite(f.w) && f.w > 0 ? Math.min(f.w, 20000) : 0, h: Number.isFinite(f.h) && f.h > 0 ? Math.min(f.h, 20000) : 0,
    });
  }
  return out;
}

async function encryptFile(s, path, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("file:" + path) }, s.key, bytes);
  return { iv: b64u(iv), data: new Uint8Array(ct) };
}
const fileCache = new Map(); // path -> Promise<blob url>
function fileUrl(s, f) {
  if (!fileCache.has(f.p)) {
    const job = (async () => {
      const bytes = await s.conn.download(f.p);
      const plain = f.iv
        ? new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(f.iv), additionalData: enc.encode("file:" + f.p) }, s.key, bytes))
        : bytes;
      return URL.createObjectURL(new Blob([plain], { type: isImage(f) ? f.type : "application/octet-stream" }));
    })();
    job.catch(() => fileCache.delete(f.p));
    fileCache.set(f.p, job);
  }
  return fileCache.get(f.p);
}
async function downloadFile(s, f) {
  try {
    const url = await fileUrl(s, f);
    const a = document.createElement("a");
    a.href = url; a.download = f.name || "file";
    document.body.append(a); a.click(); a.remove();
  } catch (e) { console.error(e); toast("Couldn't download that file"); }
}

function renderFiles(s, m, body) {
  const wrap = document.createElement("div"); wrap.className = "files";
  for (const f of m.files) {
    if (isImage(f)) {
      const b = document.createElement("button");
      b.className = "img";
      b.title = f.name;
      if (f.w && f.h) {
        const scale = Math.min(1, 400 / f.w, 300 / f.h);
        b.style.width = Math.max(40, Math.round(f.w * scale)) + "px";
        b.style.aspectRatio = `${f.w} / ${f.h}`;
      }
      const img = document.createElement("img");
      img.alt = f.name; img.draggable = false;
      b.append(img);
      fileUrl(s, f).then((u) => { img.src = u; b.classList.add("ready"); })
        .catch(() => { b.classList.add("err"); b.textContent = "⚠ couldn't load image"; });
      b.onclick = (e) => { e.stopPropagation(); openViewer(s, f); };
      wrap.append(b);
    } else {
      const b = document.createElement("button");
      b.className = "file";
      const ico = document.createElement("span"); ico.className = "file-ico"; ico.textContent = "📄";
      const txt = document.createElement("span"); txt.className = "file-txt";
      const nm = document.createElement("b"); nm.textContent = f.name;
      const sz = document.createElement("small"); sz.textContent = fmtSize(f.size);
      txt.append(nm, sz);
      const dl = document.createElement("span"); dl.className = "file-dl"; dl.textContent = "⤓";
      b.append(ico, txt, dl);
      b.onclick = (e) => { e.stopPropagation(); downloadFile(s, f); };
      wrap.append(b);
    }
  }
  body.append(wrap);
}

// full-screen image viewer
function openViewer(s, f) {
  closeViewer();
  const box = document.createElement("div"); box.className = "viewer"; box.id = "viewer";
  const img = document.createElement("img"); img.alt = f.name;
  const bar = document.createElement("div"); bar.className = "viewer-bar";
  const name = document.createElement("span"); name.textContent = `${f.name} · ${fmtSize(f.size)}`;
  const dl = document.createElement("button"); dl.textContent = "⤓ Save"; dl.onclick = (e) => { e.stopPropagation(); downloadFile(s, f); };
  const x = document.createElement("button"); x.textContent = "✕"; x.setAttribute("aria-label", "Close"); x.onclick = closeViewer;
  bar.append(name, dl, x);
  box.append(img, bar);
  box.onclick = (e) => { if (e.target === box) closeViewer(); };
  document.body.append(box);
  fileUrl(s, f).then((u) => { img.src = u; }).catch(() => { name.textContent = "Couldn't load image"; });
}
function closeViewer() { const v = $("viewer"); if (v) v.remove(); }

// ---------- composer attachments ----------
async function shrinkImage(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  const bmp = await createImageBitmap(file);
  const big = Math.max(bmp.width, bmp.height);
  if (file.size <= 4 * 1024 * 1024 && big <= 4096) { bmp.close(); return file; }
  const scale = Math.min(1, 2560 / big);
  const cv = document.createElement("canvas");
  cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
  cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
  bmp.close();
  const blob = await new Promise((r) => cv.toBlob(r, "image/webp", 0.9));
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], (file.name || "image").replace(/\.\w+$/, "") + ".webp", { type: "image/webp" });
}

// toThread: add them to the open thread's composer instead of the channel's
async function addFiles(list, toThread = false) {
  if (toThread ? !curThread() : !curChannel()) return;
  const into = toThread ? T.attach : S.attach;
  for (const original of list) {
    if (into.length >= MAX_FILES) { toast(`Max ${MAX_FILES} files per message`); break; }
    let f = original;
    try { f = await shrinkImage(original); } catch {}
    if (f.size > MAX_FILE) { toast(`${original.name || "That file"} is over 10 MB`); continue; }
    if (!f.size) continue;
    const a = { file: f, name: clean(f.name, 120) || (IMG_TYPES.has(f.type) ? "image.png" : "file"), type: f.type || "application/octet-stream", size: f.size, url: null, w: 0, h: 0 };
    if (IMG_TYPES.has(a.type)) {
      a.url = URL.createObjectURL(f);
      try { const bmp = await createImageBitmap(f); a.w = bmp.width; a.h = bmp.height; bmp.close(); } catch {}
    }
    into.push(a);
  }
  if (toThread) { renderTray($("tTray"), T.attach); $("tText").focus(); return; }
  renderTray();
  $("text").focus();
}
function clearAttach() {
  for (const a of S.attach) if (a.url) URL.revokeObjectURL(a.url);
  S.attach = [];
  renderTray();
}
function renderTray(tray = $("tray"), list = S.attach) {
  tray.textContent = "";
  tray.hidden = !list.length;
  list.forEach((a, i) => {
    const item = document.createElement("div"); item.className = "tray-item";
    if (a.url) { const img = document.createElement("img"); img.src = a.url; img.alt = a.name; item.append(img); }
    else { const ico = document.createElement("div"); ico.className = "tray-ico"; ico.textContent = "📄"; item.append(ico); }
    const nm = document.createElement("div"); nm.className = "tray-name"; nm.textContent = a.name; nm.title = `${a.name} · ${fmtSize(a.size)}`;
    const x = document.createElement("button"); x.className = "tray-x"; x.textContent = "✕"; x.title = "Remove"; x.setAttribute("aria-label", "Remove " + a.name);
    x.onclick = () => { if (a.url) URL.revokeObjectURL(a.url); list.splice(i, 1); renderTray(tray, list); };
    item.append(nm, x);
    tray.append(item);
  });
}
async function uploadAttachments(s, c, list = S.attach) {
  const out = [];
  for (const a of list) {
    const path = `${s.id}/${rand(18)}`;
    const bytes = new Uint8Array(await a.file.arrayBuffer());
    const meta = { p: path, name: a.name, type: a.type, size: a.size };
    if (a.w) { meta.w = a.w; meta.h = a.h; }
    if (c.plain) await s.conn.upload(path, bytes, a.type);
    else {
      const { iv, data } = await encryptFile(s, path, bytes);
      meta.iv = iv;
      await s.conn.upload(path, data, "application/octet-stream");
    }
    out.push(meta);
  }
  return out;
}

// ---------- pins, read markers, jump, search ----------
async function togglePin(s, m) {
  const on = !boxFor(s, s.current).pins.has(m.id);
  try { await sendEvent(s, s.current, { k: "pin", ref: m.id, on, pn: m.n, pt: snippet(m, 300), pat: m.at }); toast(on ? "Pinned" : "Unpinned"); }
  catch (e) { console.error(e); toast("Couldn't pin"); }
}
function pinsMenu() {
  const s = cur(), c = curChannel();
  if (!s || !c) return;
  const pins = [...boxFor(s, s.current).pins.values()].sort((a, b) => (a.at < b.at ? 1 : -1));
  const r = $("pinsBtn").getBoundingClientRect();
  if (!pins.length) return openMenu(r.left, r.bottom + 4, [{ title: "Pinned messages" }, { label: "Nothing pinned yet. Right-click a message → Pin", icon: "📌", run: () => {} }]);
  openMenu(r.left, r.bottom + 4, [{ title: `Pinned in #${c.name}` }, ...pins.map((p) => ({ label: `${p.n}: ${p.t}`, icon: "📌", run: () => jumpTo(p.id) }))]);
}

function markSeen(s, chId) {
  const box = boxFor(s, chId);
  if (box.last) store.set("hive-read-" + chId, box.last);
}

function jumpState() {
  const log = $("log"), btn = $("jump");
  const far = log.scrollHeight - log.scrollTop - log.clientHeight > 400;
  if (!far) S.jumpNew = 0;
  btn.hidden = !far || log.hidden;
  btn.textContent = S.jumpNew ? `${S.jumpNew} new message${S.jumpNew > 1 ? "s" : ""} ↓` : "Jump to present ↓";
}
function bumpJump() {
  const log = $("log");
  if (log.scrollHeight - log.scrollTop - log.clientHeight > 400) { S.jumpNew = (S.jumpNew || 0) + 1; jumpState(); }
}

async function searchFlow() {
  const s = cur(), c = curChannel();
  if (!s || !c) return;
  const q = await ask({ title: `Search #${c.name}`, hint: "Searches the messages loaded in this channel (they're encrypted, so the server can't search for you).", placeholder: "Search", ok: "Search", max: 100, value: S.lastSearch || "" });
  if (!q) return;
  S.lastSearch = q;
  const needle = q.toLowerCase();
  const hits = boxFor(s, s.current).rows.filter((m) => !m.deleted && ((m.t || "").toLowerCase().includes(needle) || m.n.toLowerCase().includes(needle) || (m.files || []).some((f) => f.name.toLowerCase().includes(needle))));
  const r = $("searchBtn").getBoundingClientRect();
  if (!hits.length) return toast(`Nothing found for "${q}"`);
  openMenu(r.left, r.bottom + 4, [{ title: `${hits.length} result${hits.length > 1 ? "s" : ""}` }, ...hits.slice(-30).reverse().map((m) => ({
    label: `${m.n} · ${new Date(m.at).toLocaleDateString()}: ${snippet(m, 70)}`, icon: "🔎", run: () => jumpTo(m.id),
  }))]);
}

// ---------- sound, theme, settings ----------
let audio = null;
function ding() {
  if (!S.sound || !audio || audio.state !== "running") return;
  try {
    const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(880, t);
    o.frequency.setValueAtTime(1320, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(audio.destination);
    o.start(t); o.stop(t + 0.26);
  } catch {}
}
// browsers only allow sound after the first click, so set it up then
function unlockAudio() {
  try { if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === "suspended") audio.resume(); } catch {}
}
function applyTheme() {
  const root = document.documentElement;
  if (S.theme === "system") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", S.theme);
  const dark = S.theme === "dark" || (S.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? "#17150f" : "#f6f4ef";
}
function setEmojiMine(on) {
  S.emojiMine = on;
  store.set("hive-emoji-mode", on ? "mine" : "sender");
  renderLog({ keep: true });
  toast(on ? "Showing all emoji in your style" : "Showing emoji as each sender chose");
}
function settingsMenu(x, y) {
  const notif = "Notification" in window ? Notification.permission : "none";
  const th = (v, label) => ({ label: (S.theme === v ? "✓ " : "   ") + label, icon: v === "dark" ? "🌙" : v === "light" ? "☀️" : "🖥", run: () => { S.theme = v; store.set("hive-theme", v); applyTheme(); } });
  openMenu(x, y, [
    { title: S.name || "You" },
    { label: "Change my name", icon: "✎", run: editName },
    "-",
    { title: "Theme" },
    th("system", "Match my system"), th("dark", "Dark"), th("light", "Light"),
    "-",
    { title: "Emoji style" },
    ...Object.entries(EMOJI_PACKS).map(([k, p]) => ({
      label: (S.emoji === k ? "✓ " : "   ") + p.label, icon: k === "apple" ? "🍏" : k === "twitter" ? "🎮" : "🙂",
      run: () => { S.emoji = k; store.set("hive-emoji", k); renderLog({ keep: true }); toast("Emoji style: " + p.label); },
    })),
    { title: "Other people's emoji" },
    { label: (S.emojiMine ? "   " : "✓ ") + "Show emoji as each sender chose", icon: "👥", run: () => setEmojiMine(false) },
    { label: (S.emojiMine ? "✓ " : "   ") + "Always use my emoji style", icon: "🙋", run: () => setEmojiMine(true) },
    "-",
    { label: S.sound ? "Sound: on" : "Sound: off", icon: S.sound ? "🔊" : "🔈", run: () => { S.sound = !S.sound; store.set("hive-sound", S.sound ? "1" : "0"); unlockAudio(); if (S.sound) setTimeout(ding, 50); toast(S.sound ? "Sound on" : "Sound off"); } },
    { label: notif === "granted" ? "Notifications: on" : notif === "denied" ? "Notifications: blocked" : "Turn on notifications", icon: notif === "granted" ? "🔔" : "🔕", run: askNotify },
    S.installPrompt && { label: "Install as an app", icon: "⤓", run: () => $("install").click() },
    ...accountMenuItems(),
  ]);
}

// ---------- @mention autocomplete ----------
const mention = { list: [], sel: 0, start: -1 };
function mentionCandidates(q) {
  const s = cur();
  if (!s) return [];
  const names = new Map();
  for (const m of s.members) names.set(m.n.toLowerCase(), m.n);
  const box = s.current ? boxFor(s, s.current) : null;
  if (box) for (let i = box.rows.length - 1; i >= 0 && names.size < 50; i--) { const n = box.rows[i].n; if (!names.has(n.toLowerCase())) names.set(n.toLowerCase(), n); }
  names.delete((S.name || "").toLowerCase());
  const ql = q.toLowerCase();
  return [...names.values()].filter((n) => n.toLowerCase().startsWith(ql)).slice(0, 8);
}
function updateMention() {
  const ta = $("text"), pop = $("mentionPop");
  const before = ta.value.slice(0, ta.selectionStart);
  const m = before.match(/(^|\s)@([^\s@]{0,30})$/);
  mention.list = m ? mentionCandidates(m[2]) : [];
  if (!mention.list.length) { pop.hidden = true; return; }
  mention.start = before.length - m[2].length - 1;
  mention.sel = Math.min(mention.sel, mention.list.length - 1);
  pop.textContent = "";
  mention.list.forEach((n, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = i === mention.sel ? "sel" : "";
    b.textContent = "@" + n;
    b.onmousedown = (e) => { e.preventDefault(); mention.sel = i; acceptMention(); };
    pop.append(b);
  });
  pop.hidden = false;
}
function acceptMention() {
  const ta = $("text");
  const n = mention.list[mention.sel];
  if (!n) return;
  const end = ta.selectionStart;
  ta.value = ta.value.slice(0, mention.start) + "@" + n + " " + ta.value.slice(end);
  const pos = mention.start + n.length + 2;
  ta.setSelectionRange(pos, pos);
  $("mentionPop").hidden = true;
  mention.list = [];
  ta.dispatchEvent(new Event("input"));
}
function insertAtCaret(text, ta = $("text")) {
  const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
  ta.value = ta.value.slice(0, a) + text + ta.value.slice(b);
  ta.setSelectionRange(a + text.length, a + text.length);
  ta.dispatchEvent(new Event("input"));
}

// ---------- rendering ----------
const cur = () => S.servers.get(S.current) || null;
const curChannel = () => { const s = cur(); return s && s.current ? s.channels.get(s.current) : null; };

function renderAll() { renderRail(); renderSide(); renderHead(); renderLog(); renderMembers(); renderTyping(); renderStatus(); renderMe(); updateTitle(); }

function unreadOf(s) { let n = 0; for (const v of s.unread.values()) n += v; return n; }

function renderRail() {
  const list = $("serverList");
  list.textContent = "";
  for (const id of S.order) {
    const s = S.servers.get(id);
    const b = document.createElement("button");
    b.className = "rail-btn" + (id === S.current ? " active" : "") + (muted.server(id) ? " muted-srv" : "");
    b.title = s.name;
    b.dataset.server = id;
    b.setAttribute("aria-label", s.name);
    b.textContent = initials(s.name);
    const unread = unreadOf(s);
    if (id === S.current || unread) { const pip = document.createElement("span"); pip.className = "pip"; b.prepend(pip); }
    if (unread) { const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = unread > 99 ? "99+" : unread; b.append(bd); }
    b.onclick = () => { openServer(id); };
    list.append(b);
  }
}

function renderSide() {
  const s = cur();
  $("serverName").textContent = s ? s.name : "No server";
  $("serverMenu").disabled = !s;
  $("addChannel").hidden = !s || !iCan(s, P.MANAGE_CHANNELS);
  const ul = $("channelList");
  if (sideDrag) { sideDrag.dirty = true; return; } // redraw once the drag is over
  ul.textContent = "";
  if (!s) return;
  const closed = closedCats(s);
  for (const g of sideGroups(s)) {
    if (g.cat) ul.append(catRow(s, g.cat, closed.has(g.cat)));
    for (const chId of g.chs) {
      // a collapsed category still shows the open channel and unread ones, like Discord
      if (g.cat && closed.has(g.cat) && chId !== s.current && !s.unread.get(chId)) continue;
      ul.append(channelRow(s, chId));
    }
  }
}

function catRow(s, catId, isClosed) {
  const li = document.createElement("li");
  li.className = "cat" + (isClosed ? " closed" : "");
  li.dataset.cat = catId;
  li.tabIndex = 0;
  li.setAttribute("role", "button");
  li.setAttribute("aria-expanded", String(!isClosed));
  const caret = document.createElement("span"); caret.className = "caret"; caret.textContent = "▾";
  const n = document.createElement("span"); n.className = "name"; n.textContent = s.cats.get(catId).name;
  const add = document.createElement("button");
  add.className = "icon-btn add"; add.textContent = "+"; add.title = "New channel here"; add.setAttribute("aria-label", "New channel in " + s.cats.get(catId).name);
  add.onclick = (e) => { e.stopPropagation(); const r = add.getBoundingClientRect(); newChannelMenu(s, r.left, r.bottom + 4, catId); };
  li.append(caret, n, add);
  li.onclick = () => { if (Date.now() - dragEndedAt > 300) toggleCat(s, catId); };
  li.onkeydown = (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === li) { e.preventDefault(); toggleCat(s, catId); } };
  return li;
}

function channelRow(s, chId) {
  const c = s.channels.get(chId);
  const li = document.createElement("li");
  li.dataset.channel = chId;
  const unread = s.unread.get(chId) || 0;
  li.className = [chId === s.current ? "active" : "", unread ? "unread" : "", muted.channel(chId) ? "muted-ch" : ""].join(" ").trim();
  const h = document.createElement("span"); h.className = "hash"; h.textContent = c.plain ? "🔓" : "#";
  const n = document.createElement("span"); n.className = "name"; n.textContent = c.name;
  li.append(h, n);
  channelRowExtras(s, chId, li, unread); // notification type icon, new-in-a-thread dot
  if (unread) { const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = unread > 99 ? "99+" : unread; li.append(bd); }
  const g = document.createElement("button");
  g.className = "icon-btn gear"; g.textContent = "⚙"; g.title = "Channel options"; g.setAttribute("aria-label", "Channel options");
  g.onclick = (e) => { e.stopPropagation(); const r = g.getBoundingClientRect(); channelMenu(s, chId, r.left, r.bottom + 4); };
  li.append(g);
  li.onclick = () => { if (Date.now() - dragEndedAt < 300) return; openChannel(s, chId); $("app").classList.remove("show-side"); };
  return li;
}

// ---------- channel sidebar: order, categories, drag and drop ----------
const closedKey = (s) => "hive-cats-closed-" + s.id;
const closedCats = (s) => new Set(store.json(closedKey(s), []));
function toggleCat(s, catId) {
  const set = closedCats(s);
  if (set.has(catId)) set.delete(catId); else set.add(catId);
  if (set.size) store.set(closedKey(s), JSON.stringify([...set])); else store.del(closedKey(s));
  renderSide();
}

// Move a channel to a spot: t = {cat, before: id} | {cat, after: id} | {cat, start: true} | {cat, end: true}
// (cat null = no category). Sends a "channel-category" event when the category changes and an
// "order" event with the full new order when the order changes. Shown right away, undone if sending fails.
async function placeChannel(s, chId, t) {
  if (!s.channels.has(chId)) return;
  const groups = sideGroups(s);
  const before = groups.flatMap((g) => g.chs).join();
  const from = catOf(s, chId);
  for (const g of groups) g.chs = g.chs.filter((x) => x !== chId);
  const g = groups.find((x) => x.cat === (t.cat || null)) || groups[0];
  let i = t.start ? 0 : t.end ? -1 : g.chs.indexOf(t.before || t.after);
  if (i < 0) i = g.chs.length; else if (t.after) i++;
  g.chs.splice(i, 0, chId);
  const ids = groups.flatMap((x) => x.chs);
  const to = g.cat;
  const orderChanged = from !== to ? ids.join() !== s.chOrder.join() : ids.join() !== before;
  if (from === to && !orderChanged) return;
  const prev = { pref: s.orderPref, cat: s.chCat.get(chId) };
  if (from !== to) { if (to) s.chCat.set(chId, to); else s.chCat.delete(chId); }
  if (orderChanged) { s.orderPref = ids; sortChannels(s); }
  renderSide();
  try {
    if (from !== to) await sendMeta(s, { k: "channel-category", id: chId, cat: to });
    if (orderChanged) await sendMeta(s, { k: "order", ids });
  } catch (e) {
    console.error(e);
    toast("Couldn't move the channel");
    s.orderPref = prev.pref; sortChannels(s);
    if (prev.cat) s.chCat.set(chId, prev.cat); else s.chCat.delete(chId);
    if (S.current === s.id) renderSide();
  }
}
// one step up or down in the sidebar; at the edge of a category it hops into the next one
function channelSteps(s, chId) {
  const groups = sideGroups(s);
  const gi = groups.findIndex((g) => g.chs.includes(chId));
  if (gi < 0) return {};
  const g = groups[gi], i = g.chs.indexOf(chId);
  return {
    up: i > 0 ? { cat: g.cat, before: g.chs[i - 1] } : gi > 0 ? { cat: groups[gi - 1].cat, end: true } : null,
    down: i < g.chs.length - 1 ? { cat: g.cat, after: g.chs[i + 1] } : gi < groups.length - 1 ? { cat: groups[gi + 1].cat, start: true } : null,
  };
}

async function placeCategory(s, catId, beforeId) {
  const ids = s.catOrder.filter((x) => x !== catId);
  let i = beforeId ? ids.indexOf(beforeId) : -1;
  if (i < 0) i = ids.length;
  ids.splice(i, 0, catId);
  if (ids.join() === s.catOrder.join()) return;
  const prev = s.catPref;
  s.catPref = ids; sortCats(s); renderSide();
  try { await sendMeta(s, { k: "category-order", ids }); }
  catch (e) { console.error(e); toast("Couldn't move the category"); s.catPref = prev; sortCats(s); if (S.current === s.id) renderSide(); }
}
function moveCategory(s, catId, dir) {
  const i = s.catOrder.indexOf(catId);
  if (i < 0) return;
  placeCategory(s, catId, dir < 0 ? s.catOrder[i - 1] : s.catOrder[i + 2] || null);
}

// Drag and drop in the channel list. Mouse/pen: press and move. Touch: long-press (opens the menu
// as before), then move the finger without lifting it. A line shows where the item will land.
let sideDrag = null, dragEndedAt = 0;
function dragStart(li, s) {
  const ul = $("channelList");
  const kind = li.dataset.channel ? "ch" : "cat";
  const line = document.createElement("li");
  line.className = "drop-line"; line.setAttribute("aria-hidden", "true"); line.hidden = true;
  ul.append(line);
  li.classList.add("dragging");
  ul.classList.add("drag-on");
  sideDrag = { s, kind, id: kind === "ch" ? li.dataset.channel : li.dataset.cat, li, line, target: null, dirty: false };
}
function dragMove(x, y) {
  const d = sideDrag, ul = $("channelList"), s = d.s;
  const box = ul.getBoundingClientRect();
  if (y < box.top + 28) ul.scrollTop -= 10; else if (y > box.bottom - 28) ul.scrollTop += 10;
  const rows = [...ul.querySelectorAll("li[data-channel], li[data-cat]")];
  if (!rows.length) return;
  let lineAt = null; // element and edge the line sits on
  if (d.kind === "cat") {
    const heads = rows.filter((el) => el.dataset.cat);
    const h = heads.find((el) => { const b = el.getBoundingClientRect(); return y < b.top + b.height / 2; });
    d.target = { before: h ? h.dataset.cat : null };
    lineAt = h ? [h, "top"] : [rows[rows.length - 1], "bottom"];
  } else {
    let row = rows.find((el) => y < el.getBoundingClientRect().bottom) || rows[rows.length - 1];
    const b = row.getBoundingClientRect();
    const upper = y < b.top + b.height / 2;
    if (row.dataset.channel) {
      const cat = catOf(s, row.dataset.channel);
      d.target = upper ? { cat, before: row.dataset.channel } : { cat, after: row.dataset.channel };
      lineAt = [row, upper ? "top" : "bottom"];
    } else if (upper) { // top half of a category header: end of the group above it
      const groups = sideGroups(s);
      const gi = groups.findIndex((g) => g.cat === row.dataset.cat);
      d.target = { cat: groups[Math.max(0, gi - 1)].cat, end: true };
      lineAt = [row, "top"];
    } else { // bottom half of a header (or below the last one): start of that category
      d.target = { cat: row.dataset.cat, start: true };
      lineAt = [row, "bottom"];
    }
  }
  const [el, edge] = lineAt;
  d.line.hidden = false;
  d.line.style.top = (el.offsetTop + (edge === "bottom" ? el.offsetHeight : 0)) + "px";
}
function dragEnd(commit) {
  const d = sideDrag;
  if (!d) return;
  sideDrag = null;
  dragEndedAt = Date.now();
  d.line.remove();
  d.li.classList.remove("dragging");
  $("channelList").classList.remove("drag-on");
  if (commit && d.target && S.servers.get(d.s.id) === d.s) {
    if (d.kind === "ch") placeChannel(d.s, d.id, d.target); else placeCategory(d.s, d.id, d.target.before);
  }
  if (d.dirty || !commit) renderSide();
}
function wireSideDrag() {
  const ul = $("channelList");
  let pend = null;
  ul.addEventListener("pointerdown", (e) => {
    pend = null;
    if (e.pointerType === "touch" || e.button !== 0 || sideDrag) return;
    const li = e.target.closest("li[data-channel], li[data-cat]");
    if (!li || e.target.closest("button") || !cur() || !iCan(cur(), P.MANAGE_CHANNELS)) return;
    pend = { id: e.pointerId, x: e.clientX, y: e.clientY, li };
  });
  ul.addEventListener("pointermove", (e) => {
    if (sideDrag && sideDrag.pointer === e.pointerId) { dragMove(e.clientX, e.clientY); return; }
    if (!pend || pend.id !== e.pointerId || Math.hypot(e.clientX - pend.x, e.clientY - pend.y) < 5) return;
    closeMenu();
    dragStart(pend.li, cur());
    sideDrag.pointer = e.pointerId;
    pend = null;
    try { ul.setPointerCapture(e.pointerId); } catch {}
    dragMove(e.clientX, e.clientY);
  });
  const up = (commit) => (e) => {
    if (pend && pend.id === e.pointerId) pend = null;
    if (sideDrag && sideDrag.pointer === e.pointerId) dragEnd(commit);
  };
  ul.addEventListener("pointerup", up(true));
  ul.addEventListener("pointercancel", up(false));
  ul.addEventListener("lostpointercapture", up(true));
  // touch: only after the long-press menu opened for this row
  let touch = null;
  ul.addEventListener("touchstart", (e) => {
    const li = e.touches.length === 1 && e.target.closest("li[data-channel], li[data-cat]");
    touch = li && !e.target.closest("button") && cur() && iCan(cur(), P.MANAGE_CHANNELS) ? { x: e.touches[0].clientX, y: e.touches[0].clientY, li } : null;
  }, { passive: true });
  ul.addEventListener("touchmove", (e) => {
    if (!touch) return;
    const t = e.touches[0];
    if (sideDrag) { if (e.cancelable) e.preventDefault(); dragMove(t.clientX, t.clientY); return; }
    if (!menuEl || menuOwner !== touch.li || Math.hypot(t.clientX - touch.x, t.clientY - touch.y) < 10) return;
    if (!e.cancelable) return; // the page is already scrolling
    e.preventDefault();
    closeMenu();
    dragStart(touch.li, cur());
    sideDrag.touch = true;
    if (navigator.vibrate) navigator.vibrate(10);
    dragMove(t.clientX, t.clientY);
  }, { passive: false });
  const tend = (commit) => () => { touch = null; if (sideDrag && sideDrag.touch) dragEnd(commit); };
  ul.addEventListener("touchend", tend(true));
  ul.addEventListener("touchcancel", tend(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sideDrag) { e.preventDefault(); dragEnd(false); } });
}

// ---------- channel sidebar: collapse and resize ----------
const PANES = {
  side: { min: 180, max: 420, def: 240, key: "hive-side-w", css: "--side-w", el: "side", grip: "sideGrip", sign: 1 },
  mem: { min: 180, max: 420, def: 220, key: "hive-mem-w", css: "--mem-w", el: "members", grip: "memGrip", sign: -1 },
};
const MIN_MAIN = 360;
const phoneLayout = () => matchMedia("(max-width: 680px)").matches;
const sideShown = () => !phoneLayout() && !$("app").classList.contains("side-collapsed");
const membersShown = () => !matchMedia("(max-width: 1000px)").matches && !$("app").classList.contains("no-members");
function setPaneWidth(kind, w, save) {
  const p = PANES[kind];
  const other = kind === "side" ? (membersShown() ? $("members").getBoundingClientRect().width : 0) : (sideShown() ? $("side").getBoundingClientRect().width : 0);
  // keep the chat at least MIN_MAIN wide; the min width wins on small windows
  w = Math.round(Math.max(p.min, Math.min(p.max, innerWidth - 72 - other - MIN_MAIN, w)));
  $("app").style.setProperty(p.css, w + "px");
  $(p.grip).setAttribute("aria-valuenow", String(w));
  if (save) store.set(p.key, String(w));
  return w;
}
function applyPaneWidths() {
  for (const k of ["side", "mem"]) setPaneWidth(k, Number(store.get(PANES[k].key)) || PANES[k].def, false);
}
function updateSideBtn() {
  const b = $("openSide");
  const phone = phoneLayout(), hidden = $("app").classList.contains("side-collapsed");
  b.title = phone ? "Show channels" : (hidden ? "Show channels" : "Hide channels") + " (Ctrl+\\)";
  b.setAttribute("aria-label", phone || hidden ? "Show channels" : "Hide channels");
  b.setAttribute("aria-expanded", String(phone ? $("app").classList.contains("show-side") : !hidden));
}
function toggleSide() {
  const app = $("app");
  if (phoneLayout()) app.classList.toggle("show-side");
  else {
    const now = app.classList.toggle("side-collapsed");
    if (now) store.set("hive-side-collapsed", "1"); else store.del("hive-side-collapsed");
    applyPaneWidths();
  }
  updateSideBtn();
}
function wireGrip(kind) {
  const p = PANES[kind], grip = $(p.grip), pane = $(p.el);
  grip.setAttribute("aria-valuemin", String(p.min));
  grip.setAttribute("aria-valuemax", String(p.max));
  grip.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    try { grip.setPointerCapture(e.pointerId); } catch {}
    const x0 = e.clientX, w0 = pane.getBoundingClientRect().width;
    grip.classList.add("active");
    document.body.classList.add("resizing");
    const move = (ev) => setPaneWidth(kind, w0 + p.sign * (ev.clientX - x0), false);
    const up = () => {
      grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up);
      grip.classList.remove("active");
      document.body.classList.remove("resizing");
      setPaneWidth(kind, pane.getBoundingClientRect().width, true);
    };
    grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
  });
  grip.addEventListener("dblclick", () => { store.del(p.key); setPaneWidth(kind, p.def, false); });
  grip.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowRight" ? 16 : e.key === "ArrowLeft" ? -16 : 0;
    if (step) { e.preventDefault(); setPaneWidth(kind, pane.getBoundingClientRect().width + p.sign * step, true); }
    else if (e.key === "Enter" || e.key === "Home") { e.preventDefault(); store.del(p.key); setPaneWidth(kind, p.def, false); }
  });
}
function wireSideLayout() {
  const app = $("app");
  if (store.get("hive-side-collapsed") === "1") app.classList.add("side-collapsed");
  wireGrip("side"); wireGrip("mem");
  applyPaneWidths();
  updateSideBtn();
  addEventListener("resize", () => { applyPaneWidths(); updateSideBtn(); });
  // Ctrl+\ (Cmd+\ on a Mac). Ctrl+Shift+B is taken: bookmarks bar in Chrome/Edge, Library in Firefox.
  document.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (e.code !== "Backslash" && e.key !== "\\")) return;
    if (document.querySelector("dialog[open]")) return;
    e.preventDefault();
    toggleSide();
  });
}

function renderHead() {
  const s = cur();
  const c = curChannel();
  $("chanName").textContent = c ? c.name : s ? "no channels" : "welcome";
  $("chanIcon").textContent = c && c.plain ? "🔓" : "#";
  $("chanTopic").textContent = c && c.topic ? c.topic : "";
  $("chanTopic").title = c && c.topic ? c.topic : "";
  $("searchBtn").hidden = !c;
  $("pinsBtn").hidden = !c;
  const pinCount = c ? boxFor(s, s.current).pins.size : 0;
  $("pinsBtn").title = pinCount ? `${pinCount} pinned` : "Pinned messages";
  $("invite").hidden = !s;
  $("toggleMembers").hidden = !s;
  $("demo").hidden = !DEMO;
  $("plainBanner").hidden = !(c && c.plain);
  $("welcome").hidden = !!s;
  $("log").hidden = !s;
  $("composer").hidden = !c;
  if (!c) setCompose(null);
  if (c) $("text").placeholder = `Message ${c.plain ? "🔓" : "#"}${c.name}${c.plain ? " (not encrypted)" : ""}`;
  renderHeadExtras(s, c);
  renderGovHead(s, c);
  updateTitle();
}

let renderTimer = 0;
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => renderLog({ keep: true }), 16);
}

function renderLog({ keep = false } = {}) {
  const log = $("log");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 150;
  const prevTop = log.scrollTop;
  log.textContent = "";
  log._last = null;
  log._markerDone = false;
  const s = cur();
  if (!s) return;
  const c = curChannel();
  const box = c ? boxFor(s, s.current) : null;
  if (box && box.more) {
    const b = document.createElement("button");
    b.className = "older"; b.textContent = "Load older messages";
    b.onclick = () => { b.disabled = true; b.textContent = "Loading…"; loadOlder(s, s.current); };
    log.append(b);
  } else {
    const intro = document.createElement("div");
    intro.className = "intro";
    const h = document.createElement("h2");
    const p = document.createElement("p");
    if (c) {
      h.textContent = `Welcome to ${c.plain ? "🔓" : "#"}${c.name}`;
      p.textContent = c.plain
        ? "This channel is NOT encrypted. Anyone with the site's public key can read it, which is how Claude can read along."
        : "This is the start of the channel. Only people with the invite link can read it.";
    } else {
      h.textContent = "No channels yet";
      p.textContent = "Make one with the + next to Channels.";
    }
    intro.append(h, p);
    log.append(intro);
  }
  if (!c) return;
  for (const m of box.rows) appendMessage(s, box, m);
  if (!keep || atBottom) log.scrollTop = log.scrollHeight;
  else log.scrollTop = prevTop;
}

// --- tiny safe formatter: **bold** *italic* ~~strike~~ ||spoiler|| `code` ```blocks``` > quotes, links, @mentions
const INLINE_RE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\|\|[^|\n]+\|\|)|(\*[^*\s][^*\n]*\*)|(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|(@[^\s@]{1,30})/g;
function fillInline(el, text) {
  let i = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    if (m.index > i) el.append(text.slice(i, m.index));
    const tok = m[0];
    let node;
    if (m[1]) { node = document.createElement("code"); node.textContent = tok.slice(1, -1); }
    else if (m[2]) { node = document.createElement("b"); node.textContent = tok.slice(2, -2); }
    else if (m[3]) { node = document.createElement("s"); node.textContent = tok.slice(2, -2); }
    else if (m[4]) {
      node = document.createElement("span"); node.className = "spoiler"; node.textContent = tok.slice(2, -2);
      node.title = "Spoiler, click to show";
      node.onclick = (e) => { e.stopPropagation(); node.classList.toggle("shown"); };
    }
    else if (m[5]) { node = document.createElement("i"); node.textContent = tok.slice(1, -1); }
    else if (m[6]) { node = document.createElement("a"); node.href = tok; node.textContent = tok; node.target = "_blank"; node.rel = "noopener noreferrer"; }
    else { node = document.createElement("span"); node.className = "at"; node.textContent = tok; }
    el.append(node);
    i = m.index + tok.length;
  }
  if (i < text.length) el.append(text.slice(i));
}
function fillLines(el, text) {
  const lines = text.split("\n");
  let buf = "";
  const flush = () => { if (buf) { fillInline(el, buf); buf = ""; } };
  lines.forEach((line, i) => {
    if (/^>\s?/.test(line)) {
      flush();
      const q = document.createElement("div"); q.className = "quote";
      fillInline(q, line.replace(/^>\s?/, ""));
      el.append(q);
    } else buf += line + (i < lines.length - 1 ? "\n" : "");
  });
  flush();
}
function fillText(el, text) {
  const parts = text.split(/```/);
  parts.forEach((part, idx) => {
    if (idx % 2 === 1 && idx < parts.length - 1) {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = part.replace(/^[a-z0-9+-]*\n/i, "").replace(/\n$/, "");
      pre.append(code);
      el.append(pre);
    } else {
      fillLines(el, idx % 2 === 1 ? "```" + part : part);
    }
  });
}

const fmtTime = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const fmtShort = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
function fmtDay(d) {
  const t = new Date(), y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
}

// BOT tag: only in plaintext Claude channels, for the ids the CLI ("claude") and the MCP server
// ("claude-<hash>") post as. It's only a label: in a plaintext channel anyone can post as anyone.
// Encrypted channels show no BOT tag until bots can prove who they are (signatures).
function isBot(s, m) {
  const c = s.channels.get(s.current);
  return !!(c && c.plain) && (m.s === "claude" || m.s.startsWith("claude-"));
}

// logEl: the thread panel's log for thread messages (m.th set), else the channel log
function appendMessage(s, box, m, logEl) {
  if (m.deleted) return;
  const log = logEl || $("log");
  const when = new Date(m.at);
  const prev = log._last;
  if (!prev || new Date(prev.at).toDateString() !== when.toDateString()) {
    const d = document.createElement("div"); d.className = "day"; d.textContent = fmtDay(when);
    log.append(d);
    log._last = null;
  }
  const mine = m.s === s.me;
  let newLine = false;
  if (!m.th && !log._markerDone && S.marker && S.marker.chId === s.current && S.marker.at && m.at > S.marker.at && !mine) {
    const nl = document.createElement("div"); nl.className = "new-line"; nl.innerHTML = "<span>new</span>";
    log.append(nl);
    log._markerDone = true;
    newLine = true;
  }
  const cont = !newLine && !m.re && log._last && log._last.s === m.s && log._last.n === m.n && when - new Date(log._last.at) < GROUP_MS;
  const row = document.createElement("div");
  row.className = "msg" + (cont ? " cont" : " first") + (mine ? " mine" : "") + (!mine && mentionsMe(m.t, m.ev, s) ? " mention" : "");
  row.dataset.id = m.id;

  const gutter = document.createElement("div"); gutter.className = "gutter";
  const body = document.createElement("div"); body.className = "body";
  if (cont) {
    const st = document.createElement("span"); st.className = "side-time"; st.textContent = fmtShort(when); st.title = when.toLocaleString();
    gutter.append(st);
  } else {
    const av = document.createElement("div"); av.className = "avatar"; av.textContent = initials(m.n); av.style.background = colorFor(m.s);
    gutter.append(av);
  }
  if (m.re) {
    const orig = box.byId.get(m.re);
    const rl = document.createElement("div"); rl.className = "reply-line";
    const b = document.createElement("b"); b.textContent = orig && !orig.deleted ? orig.n : "";
    const sp = document.createElement("span");
    sp.textContent = !orig ? "an older message" : orig.deleted ? "deleted message" : snippet(orig, 120);
    if (orig && !orig.deleted) { sp.dataset.es = msgPack(orig); emojify(sp, sp.dataset.es); }
    rl.append(b, sp);
    rl.onclick = () => jumpTo(m.re, log);
    body.append(rl);
  }
  if (!cont) {
    const meta = document.createElement("div"); meta.className = "meta";
    const who = document.createElement("span"); who.className = "who"; who.textContent = m.n;
    who.onclick = () => insertMention(m.n);
    meta.append(who);
    decorateAuthor(s, m, who, meta);
    if (isBot(s, m)) { const tg = document.createElement("span"); tg.className = "tag"; tg.textContent = "BOT"; meta.append(tg); }
    const t = document.createElement("span"); t.className = "time"; t.textContent = fmtTime(when); t.title = when.toLocaleString();
    meta.append(t);
    body.append(meta);
  }
  const pinned = box.pins.has(m.id);
  let text = null;
  if (m.t || m.edited || pinned) {
    text = document.createElement("div"); text.className = "text";
    fillText(text, m.t);
    text.dataset.es = msgPack(m);   // the message itself: sender's emoji style
    emojify(text, text.dataset.es);
    if (m.t && m.t.length <= 60 && ONLY_EMOJI.test(m.t) && EMOJI_TEST.test(m.t)) text.classList.add("jumbo");
    if (m.edited) { const e = document.createElement("span"); e.className = "edited"; e.textContent = "(edited)"; text.append(e); }
    if (pinned) { const e = document.createElement("span"); e.className = "edited"; e.textContent = "📌"; e.title = "Pinned"; e.dataset.es = S.emoji; emojify(e); text.append(e); }
    if (m.sl) { const e = document.createElement("span"); e.className = "edited silent-tag"; e.textContent = "🔕 silent"; e.title = "Sent silently: nobody got a notification"; e.dataset.es = S.emoji; emojify(e); text.append(e); }
    if (m.im) { const e = document.createElement("span"); e.className = "edited important-tag"; e.textContent = "❗ important"; e.title = "Important: notifies everyone, even if they muted this"; e.dataset.es = S.emoji; emojify(e); text.append(e); }
    body.append(text);
  }
  if (m.t) renderGifs(m, body, text);
  if (m.files && m.files.length) renderFiles(s, m, body);

  if (m.reacts && m.reacts.size) {
    const rx = document.createElement("div"); rx.className = "reacts";
    for (const [e, who] of m.reacts) {
      const b = document.createElement("button");
      b.className = "react" + (who.has(s.me) ? " on" : "");
      b.title = [...who.values()].join(", ");
      const em = document.createElement("span"); em.textContent = e;
      const n = document.createElement("span"); n.className = "n"; n.textContent = who.size;
      b.append(em, n);
      b.onclick = () => react(s, m, e);
      rx.append(b);
    }
    body.append(rx);
  }
  if (!m.th) { const t = threadOf(s, m.id); if (t) body.append(threadBar(s, t)); }

  const acts = document.createElement("div"); acts.className = "actions";
  const mk = (label, title, fn) => { const b = document.createElement("button"); b.textContent = label; b.title = title; b.setAttribute("aria-label", title); b.onclick = (e) => { e.stopPropagation(); fn(b); }; acts.append(b); };
  mk("😀", "React", (b) => { const r = b.getBoundingClientRect(); emojiMenu(s, m, r.left, r.bottom + 4); });
  mk("↩", "Reply", () => startReply(m));
  if (mine && m.t) mk("✎", "Edit", () => startEdit(m));
  if (!m.th && !threadOf(s, m.id) && canStartThread(s, s.current, s.me)) mk("🧵", "Start thread", () => startThreadFlow(s, m));
  mk("⋯", "More", (b) => { const r = b.getBoundingClientRect(); messageMenu(s, m, r.left, r.bottom + 4); });

  if (m.local) localDecorate(s, m, row, body, acts);
  row.append(gutter, body, acts);
  emojify(body); // names, reactions etc.: my style (parts with data-es are already done)
  log.append(row);
  log._last = m;
  if (mine && !m.local) markDelivery(s, box, log, m);
}

function renderMessage(s, chId, m) {
  const log = $("log");
  const rows = boxFor(s, chId).rows;
  if (rows[rows.length - 1] !== m || m.re) { scheduleRender(); return; }
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 150;
  appendMessage(s, boxFor(s, chId), m);
  if (near || m.s === s.me) log.scrollTop = log.scrollHeight;
}

function jumpTo(id, log = $("log")) {
  const el = log.querySelector(`.msg[data-id="${CSS.escape(id)}"]`);
  if (!el) return toast("That message isn't loaded");
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

function renderMembers() {
  const s = cur();
  const ul = $("memberList");
  ul.textContent = "";
  const list = s ? s.members : [];
  $("onlineCount").textContent = list.length;
  $("onlineCount2").textContent = list.length;
  if (!s) return;
  const groups = memberGroups(s); // hoisted roles, Online, Offline
  for (const g of groups) {
    if (groups.length > 1 || g.title !== "Online") ul.append(mkEl("li", { class: "mgroup", text: `${g.title} — ${g.list.length}` }));
    for (const m of g.list) ul.append(memberRow(s, m));
  }
}

function renderTyping() {
  const s = cur();
  const el = $("typing");
  if (!s || !s.current) { el.textContent = ""; return; }
  const names = [...s.typing.values()].filter((t) => t.c === s.current).map((t) => t.n);
  el.textContent = !names.length ? "" : names.length === 1 ? `${names[0]} is typing…`
    : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : "Several people are typing…";
}

function renderStatus() {
  const s = cur();
  const st = s ? s.status : null;
  const dot = $("dot"), txt = $("statusText");
  if (!s) { dot.className = "dot"; txt.textContent = DEMO ? "demo mode" : "no server"; return; }
  if (st === "SUBSCRIBED") { dot.className = "dot ok"; txt.textContent = DEMO ? "demo mode" : "connected"; }
  else if (st === "CHANNEL_ERROR" || st === "TIMED_OUT" || st === "CLOSED") { dot.className = "dot bad"; txt.textContent = "reconnecting…"; }
  else { dot.className = "dot wait"; txt.textContent = "connecting…"; }
}

function renderMe() {
  $("meName").textContent = S.name || "set your name";
  const av = $("meAvatar");
  av.textContent = initials(S.name || "?");
  av.style.background = colorFor(S.name || "?");
  renderBell();
}

// ---------- navigation ----------
function pickChannel(s) {
  if (s.current && s.channels.has(s.current)) return;
  s.current = sideGroups(s).flatMap((g) => g.chs)[0] || null; // the top one in the sidebar
}

async function openServer(id, chId) {
  const s = S.servers.get(id);
  if (!s) return;
  if (S.current !== id) setCompose(null);
  S.current = id;
  store.set("hive-last", id); // reload reopens it from here, not from the address bar
  clearHash();
  if (chId && s.channels.has(chId)) s.current = chId;
  pickChannel(s);
  renderAll();
  if (s.current) await openChannel(s, s.current);
}

async function openChannel(s, chId) {
  const t = curThread();
  if (t && (T.s !== s || t.chId !== chId)) closeThread(); // the thread panel belongs to its channel
  if (s.current !== chId) setCompose(null);
  s.current = chId;
  store.set("hive-chan-" + s.id, chId);
  s.unread.delete(chId);
  S.marker = { chId, at: store.get("hive-read-" + chId) };
  S.jumpNew = 0;
  renderRail(); renderSide(); renderHead(); renderTyping();
  renderLog();
  await loadChannel(s, chId);
  if (S.current === s.id && s.current === chId) {
    renderLog(); renderHead();
    const line = $("log").querySelector(".new-line");
    if (line) line.scrollIntoView({ block: "center" });
    if (!away()) markSeen(s, chId);
  }
  jumpState();
  updateTitle();
  if (!isTouch) $("text").focus();
}

function markRead(s, chId) {
  if (chId) s.unread.delete(chId); else s.unread.clear();
  renderRail(); if (S.current === s.id) renderSide(); updateTitle();
}

// ---------- dialogs ----------
// check: label of an optional checkbox; select: {label, options: [[value, label]], value} for an optional
// drop-down. With either, it resolves to {value, checked, choice} instead of the text.
function ask({ title, hint = "", value = "", placeholder = "", ok = "OK", max = 60, check = null, select = null }) {
  return new Promise((resolve) => {
    const dlg = $("dlgInput"), f = $("dlgInputField");
    $("dlgInputTitle").textContent = title;
    $("dlgInputHint").textContent = hint;
    $("dlgInputHint").hidden = !hint;
    $("dlgInputOk").textContent = ok;
    $("dlgInputCheckRow").hidden = !check;
    $("dlgInputCheck").checked = false;
    if (check) $("dlgInputCheckText").textContent = check;
    const sel = $("dlgInputSelect");
    $("dlgInputSelectRow").hidden = !select;
    sel.textContent = "";
    if (select) {
      $("dlgInputSelectText").textContent = select.label;
      for (const [v, l] of select.options) { const o = document.createElement("option"); o.value = v; o.textContent = l; sel.append(o); }
      sel.value = select.value;
    }
    f.value = value; f.placeholder = placeholder; f.maxLength = max;
    // Resolve straight from the buttons: the dialog's own close event can lag behind.
    let done = false;
    const finish = (v) => {
      if (done) return; done = true; if (dlg.open) dlg.close();
      resolve(v === null ? null : check || select ? { value: v, checked: $("dlgInputCheck").checked, choice: select ? sel.value : null } : v);
    };
    $("dlgInputCancel").onclick = () => finish(null);
    $("dlgInputForm").onsubmit = (e) => { e.preventDefault(); finish(f.value.trim()); };
    dlg.oncancel = () => finish(null);
    dlg.showModal();
    f.focus(); f.select();
  });
}
function confirmBox({ title, text = "", ok = "OK" }) {
  return new Promise((resolve) => {
    const dlg = $("dlgConfirm");
    $("dlgConfirmTitle").textContent = title;
    $("dlgConfirmText").textContent = text;
    $("dlgConfirmText").hidden = !text;
    $("dlgConfirmOk").textContent = ok;
    let done = false;
    const finish = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v); };
    $("dlgConfirmCancel").onclick = () => finish(false);
    $("dlgConfirmForm").onsubmit = (e) => { e.preventDefault(); finish(true); };
    dlg.oncancel = () => finish(false);
    dlg.showModal();
    $("dlgConfirmOk").focus();
  });
}

// ---------- right-click menus ----------
let menuEl = null, menuOpenedAt = 0, menuOwner = null;
function closeMenu() {
  if (menuEl) { menuEl.remove(); menuEl = null; }
  if (menuOwner) { menuOwner.classList.remove("menu-open"); menuOwner = null; }
}
// items: {label, icon, run, danger} | "-" | {title} | {emojis: [...], pick(e), grid}
function openMenu(x, y, items, owner) {
  closeMenu();
  const m = document.createElement("div");
  m.className = "ctx";
  m.setAttribute("role", "menu");
  for (const it of items) {
    if (!it) continue;
    if (it === "-") { const d = document.createElement("div"); d.className = "sep"; m.append(d); continue; }
    if (it.title) { const d = document.createElement("div"); d.className = "label"; d.textContent = it.title; m.append(d); continue; }
    if (it.emojis) {
      const row = document.createElement("div"); row.className = "emojis" + (it.grid ? " grid" : "");
      for (const e of it.emojis) {
        const b = document.createElement("button"); b.textContent = e; b.title = e;
        if (e === "…") b.title = "More emoji";
        b.onclick = () => { const keep = it.pick(e); if (!keep) closeMenu(); };
        row.append(b);
      }
      m.append(row);
      continue;
    }
    const b = document.createElement("button");
    b.setAttribute("role", "menuitem");
    if (it.danger) b.className = "danger";
    const ico = document.createElement("span"); ico.className = "ico"; ico.textContent = it.icon || "";
    const lab = document.createElement("span"); lab.textContent = it.label;
    b.append(ico, lab);
    b.onclick = () => { closeMenu(); it.run(); };
    m.append(b);
  }
  emojify(m);
  ([...document.querySelectorAll("dialog[open]")].pop() || document.body).append(m);
  const r = m.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, innerWidth - r.width - 8));
  const top = y + r.height > innerHeight - 8 ? Math.max(8, y - r.height) : y;
  m.style.left = left + "px";
  m.style.top = top + "px";
  menuEl = m;
  menuOpenedAt = Date.now();
  if (owner) { menuOwner = owner; owner.classList.add("menu-open"); }
  const first = m.querySelector("button");
  if (first && !isTouch) first.focus({ preventScroll: true });
  m.addEventListener("keydown", (e) => {
    const btns = [...m.querySelectorAll("button")];
    const i = btns.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
  });
}

function messageMenu(s, m, x, y) {
  if (m.local) return localMenu(s, m, x, y);
  const mine = m.s === s.me;
  const mod = !!s.g && s.g.secured && iCan(s, P.MANAGE_MESSAGES);
  const owner = (m.th ? $("threadLog") : $("log")).querySelector(`.msg[data-id="${CSS.escape(m.id)}"]`);
  const thread = m.th ? null : threadOf(s, m.id);
  const link = menuLink, gifImg = menuGif;
  menuLink = null; menuGif = null;
  // GIF favorites: the GIF that was right-clicked, else every GIF in the message
  const gifs = gifUrlsIn(m.t);
  const clicked = gifImg && gifImg.getAttribute("src");
  const favGifs = clicked && gifs.includes(clicked) ? [clicked] : gifs;
  const favItems = favGifs.map((u, i) => {
    const isFav = gifFavs.has(u);
    return {
      label: (isFav ? "Remove GIF from favorites" : "Add GIF to favorites") + (favGifs.length > 1 ? ` (${i + 1})` : ""), icon: isFav ? "☆" : "★",
      run: async () => {
        const im = owner && [...owner.querySelectorAll(".files .gif img")].find((el) => el.getAttribute("src") === u);
        const now = await toggleGifFav({ url: u, preview: u, w: im ? im.naturalWidth : 0, h: im ? im.naturalHeight : 0, title: "" });
        if (now != null) toast(now ? "Added to your GIF favorites" : "Removed from your GIF favorites");
      },
    };
  });
  openMenu(x, y, [
    { emojis: [...QUICK, "…"], pick: (e) => { if (e === "…") { const r = menuEl.getBoundingClientRect(); emojiMenu(s, m, r.left, r.top); return true; } react(s, m, e); } },
    "-",
    { label: "Reply", icon: "↩", run: () => startReply(m) },
    thread && { label: `Open thread: ${thread.name}`, icon: "🧵", run: () => openThread(s, thread.id) },
    !m.th && !thread && canStartThread(s, s.current, s.me) && { label: "Start thread", icon: "🧵", run: () => startThreadFlow(s, m) },
    mine && m.t && { label: "Edit message", icon: "✎", run: () => startEdit(m) },
    m.t && { label: "Copy text", icon: "⧉", run: () => copy(m.t, "Message copied") },
    !m.th && (mod || !s.g.secured) && { label: boxFor(s, s.current).pins.has(m.id) ? "Unpin message" : "Pin message", icon: "📌", run: () => togglePin(s, m) },
    ...(m.files || []).map((f) => ({ label: `Save ${f.name}`, icon: "⤓", run: () => downloadFile(s, f) })),
    ...favItems,
    link &&{ label: "Copy link", icon: "🔗", run: () => copy(link, "Link copied") },
    link && { label: "Open link", icon: "↗", run: () => window.open(link, "_blank", "noopener,noreferrer") },
    !mine && { label: `Mention ${m.n}`, icon: "@", run: () => insertMention(m.n, !!m.th) },
    !m.th && { label: "Mark unread from here", icon: "●", run: () => markUnreadFrom(s, m) },
    UID_RE.test(m.s) && { label: "View profile", icon: "👤", run: () => openProfile(s, m.s, m.n) },
    (mine || mod) && "-",
    (mine || mod) && { label: "Delete message", icon: "🗑", danger: true, run: () => deleteMessage(s, m) },
  ], owner);
}

function emojiMenu(s, m, x, y) {
  openEmojiPicker(x, y, { title: "React", pick: (e) => react(s, m, e) });
}

// ---------- full emoji picker ----------
// Every Unicode emoji from emojibase-data (pinned version, checked with SRI), fetched the first time the picker opens.
const EMOJI_DATA = {
  url: "https://cdn.jsdelivr.net/npm/emojibase-data@16.0.3/en/compact.json",
  integrity: "sha384-H804zLYY1lvVk+UrOESN3ciovOecnk153QA/ycXujGbxvb6ohcSglh3GYaQNt3o2",
};
const EMOJI_GROUPS = [ // [emojibase group, heading, tab icon]; group 2 (bare skin tones / hair parts) is left out
  [0, "Smileys & emotion", "😀"], [1, "People & body", "👋"], [3, "Animals & nature", "🐻"], [4, "Food & drink", "🍔"],
  [5, "Travel & places", "✈️"], [6, "Activities", "⚽"], [7, "Objects", "💡"], [8, "Symbols", "🔣"], [9, "Flags", "🏁"],
];
const SKIN_MODS = ["", "1F3FB", "1F3FC", "1F3FD", "1F3FE", "1F3FF"];
const SKIN_NAMES = ["Default", "Light", "Medium-light", "Medium", "Medium-dark", "Dark"];
const RECENT_MAX = 27;
let emojiGroups = null, emojiLoading = null;
const emojiNames = new Map();
function loadEmojiData() {
  if (emojiGroups) return Promise.resolve(emojiGroups);
  if (!emojiLoading) emojiLoading = (async () => {
    const res = await fetch(EMOJI_DATA.url, { integrity: EMOJI_DATA.integrity, credentials: "omit" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const list = await res.json();
    const groups = EMOJI_GROUPS.map(([, label, icon], i) => ({ key: "g" + i, label, icon, items: [] }));
    const byGroup = new Map(EMOJI_GROUPS.map(([g], i) => [g, groups[i]]));
    list.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9));
    for (const e of list) {
      const grp = byGroup.get(e.group);
      if (!grp || typeof e.unicode !== "string") continue;
      const u = normEmoji(e.unicode);
      let skins = null;
      if (Array.isArray(e.skins)) {
        // per tone, the variant where every person has that tone
        skins = SKIN_MODS.map((mod, i) => {
          if (!i) return null;
          const sk = e.skins.find((x) => { const mods = String(x.hexcode).split("-").filter((h) => SKIN_MODS.includes(h)); return mods.length && mods.every((h) => h === mod); });
          if (sk) emojiNames.set(sk.unicode, sk.label);
          return sk ? sk.unicode : null;
        });
      }
      const emoticons = e.emoticon ? [].concat(e.emoticon).join(" ") : "";
      grp.items.push({ u, hex: e.hexcode, codes: [], order: e.order ?? 1e9, name: e.label, find: (e.label + " " + (e.tags || []).join(" ") + " " + emoticons).toLowerCase(), skins });
      emojiNames.set(u, e.label);
    }
    emojiGroups = groups;
    return groups;
  })().finally(() => { emojiLoading = null; });
  return emojiLoading;
}
const recentEmoji = () => { const r = store.json("hive-emoji-recent", []); return Array.isArray(r) ? r.filter((e) => oneEmoji(e)).slice(0, RECENT_MAX) : []; };
function rememberEmoji(e) { store.set("hive-emoji-recent", JSON.stringify([e, ...recentEmoji().filter((x) => x !== e)].slice(0, RECENT_MAX))); }

// ---------- :shortcode: emoji ----------
// Names from emojibase-data's GitHub and iamcal (Slack/Discord-style) sets, same version as the emoji data,
// mapped by hexcode. Emoji that neither set names get one made from their label (face_with_bags_under_eyes).
const SHORTCODE_DATA = [
  { url: "https://cdn.jsdelivr.net/npm/emojibase-data@16.0.3/en/shortcodes/github.json", integrity: "sha384-jXwc84PiykE3926+raHxCsZXbbMl1jwjCXAJi9+Uv/mUz9Hti/559Z3pSDPAINWL" },
  { url: "https://cdn.jsdelivr.net/npm/emojibase-data@16.0.3/en/shortcodes/iamcal.json", integrity: "sha384-HX+Upa11q9OLQU6VLDba61Ag8AT3guxL0neJOUPG6pCU8RqIqI6FYbqyw524JOI0" },
];
let shortcodes = null, shortcodeLoading = null, shortcodeFailedAt = 0; // shortcodes: Map name -> emoji item
function loadShortcodes() {
  if (shortcodes) return Promise.resolve(shortcodes);
  if (!shortcodeLoading) shortcodeLoading = (async () => {
    const [groups, ...lists] = await Promise.all([loadEmojiData(), ...SHORTCODE_DATA.map(async (d) => {
      const res = await fetch(d.url, { integrity: d.integrity, credentials: "omit" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })]);
    const byHex = new Map();
    for (const g of groups) for (const it of g.items) byHex.set(it.hex, it);
    const map = new Map();
    const add = (name, it) => { if (!name || map.has(name)) return; map.set(name, it); it.codes.push(name); };
    for (const list of lists) for (const [hex, names] of Object.entries(list)) {
      const it = byHex.get(hex);
      if (it) for (const n of [].concat(names)) add(String(n).toLowerCase(), it);
    }
    for (const it of byHex.values()) {
      if (!it.codes.length) add(it.name.toLowerCase().replace(/[^a-z0-9+]+/g, "_").replace(/^_+|_+$/g, ""), it);
      it.find += " " + it.codes.join(" "); // picker search finds them by shortcode too
    }
    shortcodes = map;
    return map;
  })().catch((err) => { shortcodeFailedAt = Date.now(); throw err; }).finally(() => { shortcodeLoading = null; });
  return shortcodeLoading;
}
const shortcodesWanted = () => !shortcodes && !shortcodeLoading && Date.now() - shortcodeFailedAt > 30000;
const skinTone = () => Math.min(5, Math.max(0, parseInt(store.get("hive-skin"), 10) || 0));
const withTone = (it) => { const t = skinTone(); return (t && it.skins && it.skins[t]) || it.u; };
function codeEmoji(name) { const it = shortcodes && shortcodes.get(name.toLowerCase()); return it ? withTone(it) : null; }
// is position pos of text inside `inline code` or a ``` block (an unclosed one counts too: it's still being typed)
function inCode(text, pos) {
  const re = /```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|$)/g;
  for (let m; (m = re.exec(text)) && m.index < pos;) if (pos < m.index + m[0].length) return true;
  return false;
}
// A code needs no word character, ':' or '/' right before it, so times (12:30:45) and URLs stay as they are.
const SC_DONE = /(^|[^\w:/]):([a-z0-9_+-]{1,40}):$/i;   // just typed the closing colon
const SC_TYPING = /(^|[^\w:/]):([a-z0-9_+-]{2,40})$/i;  // still typing, for the suggestions
function replaceShortcodes(text) {
  if (!shortcodes || !text.includes(":")) return text;
  const re = /(^|[^\w:/]):([a-z0-9_+-]{1,40}):/gi;
  for (let pass = 0; pass < 20; pass++) { // repeat for back-to-back codes (:fire::fire:)
    const src = text;
    text = src.replace(re, (all, pre, name, off) => {
      const e = codeEmoji(name);
      return e && !inCode(src, off + pre.length) ? pre + e : all;
    });
    if (text === src) break;
  }
  return text;
}
// on input: turn ":name:" just before the caret into its emoji
function shortcodeTyped(ev) {
  const ta = $("text");
  if (!ev || !String(ev.inputType || "").startsWith("insert") || ta.selectionStart !== ta.selectionEnd) return;
  const pos = ta.selectionStart;
  const m = ta.value.slice(0, pos).match(SC_DONE);
  if (!m) return;
  if (!shortcodes) { if (shortcodesWanted()) loadShortcodes().then(() => shortcodeTyped(ev)).catch(() => {}); return; }
  const start = pos - m[0].length + m[1].length;
  const e = codeEmoji(m[2]);
  if (!e || inCode(ta.value, start) || ta.selectionStart !== pos) return;
  ta.setRangeText(e, start, pos, "end");
  emojiSug.list = [];
  $("emojiPop").hidden = true;
}
// suggestions popup for ":so", next to the @mention one
const emojiSug = { list: [], sel: 0, start: -1, q: "", dismissed: -1 };
function updateEmojiSug() {
  const ta = $("text"), pop = $("emojiPop");
  const pos = ta.selectionStart;
  const m = pos === ta.selectionEnd ? ta.value.slice(0, pos).match(SC_TYPING) : null;
  const start = m ? pos - m[2].length - 1 : -1;
  if (!m || start === emojiSug.dismissed || inCode(ta.value, start)) {
    if (!m) emojiSug.dismissed = -1;
    emojiSug.list = []; pop.hidden = true; return;
  }
  if (!shortcodes) {
    pop.hidden = true;
    if (shortcodesWanted()) loadShortcodes().then(() => { if (document.activeElement === ta) updateEmojiSug(); }).catch(() => {});
    return;
  }
  const q = m[2].toLowerCase();
  if (q !== emojiSug.q || start !== emojiSug.start) emojiSug.sel = 0;
  emojiSug.q = q; emojiSug.start = start;
  // exact name first, then names starting with q, then containing it; the quick reactions and your
  // recently used emoji go first within each, then shorter names, then Unicode order
  const fav = new Set([...QUICK, ...recentEmoji()]);
  const isFav = (it) => fav.has(it.u) || (!!it.skins && it.skins.some((x) => x && fav.has(x)));
  const hits = [];
  for (const [name, it] of shortcodes) {
    const rank = name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 3 : -1;
    if (rank >= 0) hits.push({ name, it, rank: rank && !isFav(it) ? rank + 1 : rank });
  }
  hits.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.it.order - b.it.order);
  const seen = new Set();
  emojiSug.list = [];
  for (const h of hits) { if (seen.has(h.it)) continue; seen.add(h.it); emojiSug.list.push(h); if (emojiSug.list.length >= 8) break; }
  if (!emojiSug.list.length) { pop.hidden = true; return; }
  emojiSug.sel = Math.min(emojiSug.sel, emojiSug.list.length - 1);
  pop.textContent = "";
  emojiSug.list.forEach((h, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = i === emojiSug.sel ? "sel" : "";
    const g = document.createElement("span"); g.className = "sug-emoji"; g.append(emojiGlyph(withTone(h.it), S.emoji));
    b.append(g, ":" + h.name + ":");
    b.onmousedown = (e) => { e.preventDefault(); emojiSug.sel = i; acceptEmojiSug(); };
    pop.append(b);
  });
  pop.hidden = false;
}
function acceptEmojiSug() {
  const ta = $("text");
  const h = emojiSug.list[emojiSug.sel];
  if (!h) return;
  const e = withTone(h.it);
  ta.setRangeText(e + " ", emojiSug.start, ta.selectionStart, "end");
  $("emojiPop").hidden = true;
  emojiSug.list = [];
  ta.dispatchEvent(new Event("input"));
}
function closeEmojiSug() { emojiSug.dismissed = emojiSug.start; emojiSug.list = []; $("emojiPop").hidden = true; }

// Opens the picker as the current menu (so outside clicks / Escape close it). keep: stay open after a pick.
// The picker itself is drawn in the viewer's emoji style.
function openEmojiPicker(x, y, { title, pick, keep = false }) {
  closeMenu();
  let tone = Math.min(5, Math.max(0, parseInt(store.get("hive-skin"), 10) || 0));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const glyph = (u) => emojiGlyph(u, S.emoji, true); // never a box: see canDraw
  const hand = (i) => "✋" + (i ? String.fromCodePoint(0x1F3FA + i) : "");

  const m = el("div", "ctx picker");
  m.setAttribute("role", "dialog"); m.setAttribute("aria-label", title || "Emoji");
  const top = el("div", "pk-top");
  const search = el("input", "pk-search");
  search.type = "search"; search.placeholder = title === "React" ? "Search emoji to react with" : "Search emoji";
  search.setAttribute("aria-label", "Search emoji"); search.autocomplete = "off"; search.spellcheck = false;
  const skinBtn = el("button", "pk-skin"); skinBtn.type = "button";
  const tones = el("div", "pk-tones"); tones.hidden = true;
  const tabs = el("div", "pk-tabs");
  const list = el("div", "pk-body");
  const foot = el("div", "pk-foot");
  top.append(search, skinBtn);
  m.append(top, tones, tabs, list, foot);

  const drawSkinBtn = () => { skinBtn.textContent = ""; skinBtn.append(glyph(hand(tone))); skinBtn.title = "Skin tone: " + SKIN_NAMES[tone]; skinBtn.setAttribute("aria-label", skinBtn.title); };
  drawSkinBtn();
  SKIN_NAMES.forEach((name, i) => {
    const b = el("button"); b.type = "button"; b.title = name; b.setAttribute("aria-label", name); b.append(glyph(hand(i)));
    b.onclick = () => { tone = i; store.set("hive-skin", String(i)); tones.hidden = true; drawSkinBtn(); render(); };
    tones.append(b);
  });
  skinBtn.onclick = () => { tones.hidden = !tones.hidden; };

  const hint = () => { foot.textContent = ""; foot.append(el("span", "pk-hint", title || "Emoji")); };
  const shown = (it) => (tone && it.skins && it.skins[tone]) || it.u;
  const secs = [];
  let seq = 0;
  // adds up to `max` more buttons to a section; returns true once it is complete
  const fill = (sec, max = Infinity) => {
    if (sec.filled) return true;
    const frag = document.createDocumentFragment();
    const end = Math.min(sec.items.length, sec.done + max);
    for (; sec.done < end; sec.done++) {
      const it = sec.items[sec.done];
      const u = shown(it);
      const b = el("button", "pk-e"); b.type = "button"; b.dataset.e = u;
      const name = (u !== it.u && emojiNames.get(u)) || it.name || emojiNames.get(u) || "";
      if (name) { b.dataset.n = name; b.title = name; }
      if (it.codes && it.codes.length) b.dataset.c = ":" + it.codes[0] + ":";
      b.setAttribute("aria-label", name || u);
      b.append(glyph(u));
      frag.append(b);
    }
    sec.grid.append(frag);
    if (sec.done < sec.items.length) return false;
    sec.filled = true;
    sec.grid.style.minHeight = "";
    return true;
  };
  const addSection = (key, label, icon, items) => {
    const box = el("div", "pk-sec");
    const grid = el("div", "pk-grid");
    grid.style.minHeight = Math.ceil(items.length / 9) * 36 + "px"; // rough, until it's filled
    box.append(el("div", "pk-h", label), grid);
    list.append(box);
    const sec = { key, items, box, grid, done: 0, filled: false, tab: null };
    if (icon) {
      const t = el("button", "pk-tab"); t.type = "button"; t.title = label; t.setAttribute("aria-label", label);
      t.append(glyph(icon));
      t.onclick = () => {
        for (const o of secs) { fill(o); if (o === sec) break; }
        list.scrollTop = box.offsetTop;
        spy();
      };
      tabs.append(t);
      sec.tab = t;
    }
    secs.push(sec);
    return sec;
  };
  const spy = () => {
    let at = secs[0];
    for (const o of secs) if (o.box.offsetTop <= list.scrollTop + 8) at = o;
    for (const o of secs) if (o.tab) o.tab.classList.toggle("on", o === at);
  };
  const render = () => {
    const my = ++seq;
    list.textContent = ""; tabs.textContent = ""; secs.length = 0;
    list.scrollTop = 0;
    const words = search.value.trim().toLowerCase().replace(/:/g, " ").split(/\s+/).filter(Boolean); // ":sob:" works too
    tabs.hidden = words.length > 0;
    if (words.length) {
      const hits = [];
      for (const g of emojiGroups || []) for (const it of g.items) if (words.every((w) => it.find.includes(w))) hits.push(it);
      const q = words.join(" ");
      const score = (it) => { const n = it.name.toLowerCase(); return n === q || it.codes.includes(q) ? 0 : n.startsWith(q) ? 1 : (" " + it.find).includes(" " + words[0]) ? 2 : 3; };
      hits.sort((a, b) => score(a) - score(b));
      const label = hits.length ? "Results" : emojiGroups ? "No emoji found" : "Loading emoji…";
      fill(addSection("search", label, null, hits.slice(0, 300)));
      return;
    }
    const rec = recentEmoji();
    addSection("recent", rec.length ? "Recently used" : "Frequently used", "🕘", (rec.length ? rec : QUICK).map((u) => ({ u })));
    if (emojiGroups) for (const g of emojiGroups) addSection(g.key, g.label, g.icon, g.items);
    else list.append(el("div", "pk-loading", "Loading emoji…"));
    fill(secs[0]);
    spy();
    // the rest in small chunks, so opening stays instant even when canDraw has to measure every emoji
    let i = 1;
    const step = () => {
      if (my !== seq || !m.isConnected || i >= secs.length) return;
      if (fill(secs[i], 80)) i++;
      setTimeout(step, 0);
    };
    step();
  };
  const fallback = () => {
    list.textContent = ""; tabs.textContent = ""; secs.length = 0;
    fill(addSection("fallback", "Emoji", "😀", FALLBACK_EMOJI.map((u) => ({ u }))));
  };

  const choose = (u) => {
    rememberEmoji(u);
    if (!keep) closeMenu();
    pick(u);
  };
  list.onclick = (e) => { const b = e.target.closest("button.pk-e"); if (b) choose(b.dataset.e); };
  list.addEventListener("scroll", spy, { passive: true });
  list.onpointerover = (e) => {
    const b = e.target.closest("button.pk-e");
    if (!b) return;
    foot.textContent = "";
    foot.append(glyph(b.dataset.e), el("span", "", b.dataset.n || ""), el("span", "pk-code", b.dataset.c || ""));
  };
  m.onpointerleave = hint;
  search.oninput = render;
  search.onkeydown = (e) => {
    if (e.key === "Enter") { e.preventDefault(); const b = list.querySelector("button.pk-e"); if (b) choose(b.dataset.e); }
  };

  document.body.append(m); // before render(): its background filling stops once the picker is gone
  hint();
  render();
  m._place = () => {
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
    m.style.top = Math.max(8, y + r.height > innerHeight - 8 ? y - r.height : y) + "px";
  };
  m._place();
  menuEl = m;
  menuOpenedAt = Date.now();
  if (!isTouch) search.focus({ preventScroll: true });
  if (shortcodesWanted()) loadShortcodes().catch(() => {}); // also loads the emoji data; adds :codes: to search
  if (!emojiGroups) {
    loadEmojiData().then(() => { if (m.isConnected) render(); }).catch((err) => {
      console.error(err);
      if (!m.isConnected) return;
      toast("Couldn't load the full emoji list");
      fallback();
    });
  }
}

function channelMenu(s, chId, x, y) {
  const c = s.channels.get(chId);
  if (!c) return;
  const isMuted = muted.channel(chId);
  const steps = channelSteps(s, chId);
  const mc = iCan(s, P.MANAGE_CHANNELS);
  openMenu(x, y, [
    { title: (c.plain ? "🔓 " : "#") + c.name },
    s.unread.get(chId) && { label: "Mark as read", icon: "✓", run: () => markRead(s, chId) },
    { label: isMuted ? "Unmute channel" : "Mute channel", icon: isMuted ? "🔔" : "🔕", run: () => { const now = muted.toggle("c", chId); toast(now ? `#${c.name} muted (only /important messages still notify)` : `#${c.name} unmuted`); renderSide(); } },
    canManageChannel(s, s.me) && { label: `Notification type: ${MODE_INFO[channelMode(s, chId)].label}…`, icon: MODE_INFO[channelMode(s, chId)].icon || "🔔", run: () => channelModeMenu(s, chId, x, y) },
    { label: "Copy channel name", icon: "⧉", run: () => copy("#" + c.name, "Copied") },
    c.plain && { label: "How Claude reads this", icon: "🤖", run: () => toast("Tell Claude to read the unencrypted Hive channel. It uses the public key from config.js") },
    mc && "-",
    mc && steps.up && { label: "Move up", icon: "↑", run: () => placeChannel(s, chId, steps.up) },
    mc && steps.down && { label: "Move down", icon: "↓", run: () => placeChannel(s, chId, steps.down) },
    mc && s.cats.size && { label: "Move to category…", icon: "▤", run: () => moveToCategoryMenu(s, chId, x, y) },
    mc && { label: c.topic ? "Change topic" : "Set topic", icon: "💬", run: () => setTopic(s, chId) },
    mc && { label: "Rename channel", icon: "✎", run: () => renameChannel(s, chId) },
    mc && { label: "Delete channel", icon: "🗑", danger: true, run: () => deleteChannel(s, chId) },
  ], $("channelList").querySelector(`li[data-channel="${CSS.escape(chId)}"]`));
}

function moveToCategoryMenu(s, chId, x, y) {
  const c = s.channels.get(chId);
  const now = catOf(s, chId);
  if (!c) return;
  openMenu(x, y, [
    { title: `Move #${c.name} to` },
    { label: "No category", icon: now === null ? "✓" : "", run: () => placeChannel(s, chId, { cat: null, end: true }) },
    ...s.catOrder.map((id) => ({ label: s.cats.get(id).name, icon: now === id ? "✓" : "", run: () => placeChannel(s, chId, { cat: id, end: true }) })),
    "-",
    { label: "New category…", icon: "+", run: () => addCategoryFlow(s, chId) },
  ], $("channelList").querySelector(`li[data-channel="${CSS.escape(chId)}"]`));
}

function categoryMenu(s, catId, x, y) {
  const c = s.cats.get(catId);
  if (!c) return;
  const isClosed = closedCats(s).has(catId);
  const i = s.catOrder.indexOf(catId);
  const mc = iCan(s, P.MANAGE_CHANNELS);
  openMenu(x, y, [
    { title: c.name },
    { label: isClosed ? "Expand category" : "Collapse category", icon: isClosed ? "▸" : "▾", run: () => toggleCat(s, catId) },
    mc && { label: "New channel here", icon: "+", run: () => addChannelFlow(s, false, catId) },
    mc && { label: "New Claude channel here", icon: "🔓", run: () => addChannelFlow(s, true, catId) },
    mc && "-",
    mc && i > 0 && { label: "Move category up", icon: "↑", run: () => moveCategory(s, catId, -1) },
    mc && i < s.catOrder.length - 1 && { label: "Move category down", icon: "↓", run: () => moveCategory(s, catId, 1) },
    mc && { label: "Rename category", icon: "✎", run: () => renameCategory(s, catId) },
    mc && { label: "Delete category", icon: "🗑", danger: true, run: () => deleteCategory(s, catId) },
  ], $("channelList").querySelector(`li[data-cat="${CSS.escape(catId)}"]`));
}

function newChannelMenu(s, x, y, catId = null) {
  if (!iCan(s, P.MANAGE_CHANNELS)) return;
  openMenu(x, y, [
    { label: "New channel", icon: "+", run: () => addChannelFlow(s, false, catId) },
    { label: "New Claude channel (not encrypted)", icon: "🔓", run: () => addChannelFlow(s, true, catId) },
    !catId && { label: "New category", icon: "▤", run: () => addCategoryFlow(s) },
  ]);
}

function serverMenuAt(s, x, y) {
  const isMuted = muted.server(s.id);
  openMenu(x, y, [
    { title: s.name },
    unreadOf(s) && { label: "Mark all as read", icon: "✓", run: () => markRead(s) },
    { label: "Server settings", icon: "⚙", run: () => openServerSettings(s) },
    mayClaim(s) && { label: "Claim ownership…", icon: "👑", run: () => claimFlow(s) },
    iCan(s, P.CREATE_INVITE) && { label: "Copy invite link", icon: "🔗", run: () => copy(inviteUrl(s.secret), "Invite link copied. Anyone with it can join, share it privately") },
    iCan(s, P.MANAGE_CHANNELS) && { label: "New channel", icon: "+", run: () => { if (S.current !== s.id) openServer(s.id); addChannelFlow(s); } },
    iCan(s, P.MANAGE_CHANNELS) && { label: "New category", icon: "▤", run: () => { if (S.current !== s.id) openServer(s.id); addCategoryFlow(s); } },
    { label: isMuted ? "Unmute server" : "Mute server", icon: isMuted ? "🔔" : "🔕", run: () => { const now = muted.toggle("s", s.id); toast(now ? `${s.name} muted (only /important messages still notify)` : `${s.name} unmuted`); renderRail(); } },
    canManageServer(s, s.me) && { label: `Message receipts: ${RECEIPTS[receiptsMode(s)]}…`, icon: "✓", run: () => receiptsMenu(s, x, y) },
    iCan(s, P.MANAGE_SERVER) && { label: "Rename server", icon: "✎", run: () => renameServer(s) },
    "-",
    { label: "Leave server", icon: "⎋", danger: true, run: () => leaveFlow(s) },
  ]);
}

function memberMenu(s, member, x, y) {
  openMenu(x, y, [
    { title: member.n },
    UID_RE.test(member.s) && { label: "View profile", icon: "👤", run: () => openProfile(s, member.s, member.n) },
    member.s !== s.me && { label: `Mention ${member.n}`, icon: "@", run: () => insertMention(member.n) },
    { label: "Copy name", icon: "⧉", run: () => copy(member.n, "Copied") },
    member.s === s.me && { label: "Change my name", icon: "✎", run: editName },
  ]);
}

function addMenu(x, y) {
  openMenu(x, y, [
    { label: "Create a server", icon: "+", run: createFlow },
    { label: "Join with an invite link", icon: "🔗", run: joinFlow },
  ]);
}

// one place that decides what a right-click (or long-press) means
let menuLink = null, menuGif = null;
function contextAt(target, x, y) {
  const s = cur();
  const msgEl = target.closest(".msg");
  if (msgEl && s && s.current) {
    const m = msgEl.closest("#threadLog") ? threadMsg(msgEl.dataset.id) : boxFor(s, s.current).byId.get(msgEl.dataset.id);
    if (m) { const a = target.closest("a"); menuLink = a ? a.href : null; menuGif = target.closest(".files .gif img"); messageMenu(s, m, x, y); return true; }
  }
  const li = target.closest(".channel-list li");
  if (li && s && li.dataset.channel) { channelMenu(s, li.dataset.channel, x, y); return true; }
  if (li && s && li.dataset.cat) { categoryMenu(s, li.dataset.cat, x, y); return true; }
  if (target.closest(".channel-list") && s) { newChannelMenu(s, x, y); return true; }
  const rb = target.closest(".rail-btn");
  if (rb && rb.dataset.server) { serverMenuAt(S.servers.get(rb.dataset.server), x, y); return true; }
  if (rb && rb.id === "addServer") { addMenu(x, y); return true; }
  const mem = target.closest(".member-list li");
  if (mem && s) { memberMenu(s, { s: mem.dataset.member, n: mem.dataset.name }, x, y); return true; }
  if (target.closest(".server-title") && s) { serverMenuAt(s, x, y); return true; }
  return false;
}

function wireMenus() {
  const app = $("app");
  app.addEventListener("contextmenu", (e) => {
    if (e.shiftKey) return; // shift + right-click keeps the browser's own menu
    if (e.target.closest("textarea, input")) return;
    if (Date.now() - menuOpenedAt < 600 && menuEl) { e.preventDefault(); return; } // long-press already opened one
    if (contextAt(e.target, e.clientX, e.clientY)) e.preventDefault();
  });
  // long-press for phones (iOS never fires contextmenu)
  let pressTimer = 0, pressStart = null;
  app.addEventListener("touchstart", (e) => {
    suppressClick = false; // a long-press that turned into a drag never gets its click; don't eat this tap's
    if (e.touches.length !== 1 || e.target.closest("textarea, input, .actions, .ctx")) return;
    const t = e.touches[0];
    pressStart = { x: t.clientX, y: t.clientY, target: e.target };
    pressTimer = setTimeout(() => {
      if (pressStart && contextAt(pressStart.target, pressStart.x, pressStart.y)) {
        if (navigator.vibrate) navigator.vibrate(10);
        suppressClick = true;
      }
      pressStart = null;
    }, 480);
  }, { passive: true });
  const cancelPress = (e) => {
    if (!pressStart) return;
    if (e.type === "touchmove") {
      const t = e.touches[0];
      if (Math.abs(t.clientX - pressStart.x) < 10 && Math.abs(t.clientY - pressStart.y) < 10) return;
    }
    clearTimeout(pressTimer); pressStart = null;
  };
  app.addEventListener("touchmove", cancelPress, { passive: true });
  app.addEventListener("touchend", cancelPress);
  app.addEventListener("touchcancel", cancelPress);
  let suppressClick = false;
  app.addEventListener("click", (e) => { if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); } }, true);

  document.addEventListener("pointerdown", (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && menuEl) { e.preventDefault(); closeMenu(); } });
  addEventListener("resize", () => { if (menuEl && menuEl._place) menuEl._place(); else closeMenu(); }); // the picker survives the phone keyboard
  addEventListener("blur", closeMenu);
  document.addEventListener("scroll", (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
}

// ---------- message actions ----------
async function sendEvent(s, chId, payload) {
  const c = s.channels.get(chId);
  if (!c) throw new Error("no channel");
  const body = { ...payload, n: S.name, s: s.me };
  // others draw this message's emoji in my style (unless they chose "always use my emoji style")
  if ((body.k || "msg") === "msg") body.es = PACK_KEYS.has(S.emoji) ? S.emoji : "native";
  let iv, ct;
  if (c.plain) {
    // ch so tools can find the channel by name; never the server's name (srv), that one is secret
    if ((body.k || "msg") === "msg") body.ch = c.name;
    iv = PLAIN_IV; ct = JSON.stringify(await signEvent(s, c.room, body));
  } else {
    ({ iv, ct } = await seal(s.key, c.room, await signEvent(s, c.room, body)));
  }
  const row = await s.conn.send(c.room, iv, ct);
  await enqueue(s, () => handleRow(s, row, false));
}

async function react(s, m, e) {
  const who = m.reacts && m.reacts.get(e);
  const on = !(who && (who.has(s.me) || who.has(s.lme)));
  try { await sendFor(s, m, { k: "react", ref: m.id, e, on }); }
  catch (err) { console.error(err); toast("Couldn't react"); }
}

async function deleteMessage(s, m) {
  if (!(await confirmBox({ title: "Delete message?", text: snippet(m, 140), ok: "Delete" }))) return;
  try {
    await sendFor(s, m, { k: "del", ref: m.id });
    if (S.compose && S.compose.id === m.id) setCompose(null);
    if (T.compose && T.compose.id === m.id) setThreadCompose(null);
  }
  catch (err) { console.error(err); toast("Couldn't delete"); }
}

function markUnreadFrom(s, m) {
  const box = boxFor(s, s.current);
  const n = box.rows.filter((r) => !r.deleted && r.at >= m.at && r.s !== s.me).length;
  if (!n) return toast("Nothing from others after this");
  s.unread.set(s.current, n);
  renderRail(); renderSide(); updateTitle();
  toast(`Marked ${n} as unread`);
}

function insertMention(name, intoThread = false) {
  const ta = intoThread ? $("tText") : $("text");
  if ((intoThread ? $("tComposer") : $("composer")).hidden) return;
  const add = "@" + name + " ";
  const at = ta.selectionStart ?? ta.value.length;
  const before = ta.value.slice(0, at);
  ta.value = before + (before && !/\s$/.test(before) ? " " : "") + add + ta.value.slice(ta.selectionEnd ?? at);
  ta.focus();
  ta.dispatchEvent(new Event("input"));
}

function setCompose(state) {
  S.compose = state;
  const bar = $("composeBar"), txt = $("composeBarText");
  if (!state) { bar.hidden = true; return; }
  bar.hidden = false;
  txt.textContent = "";
  const b = document.createElement("b");
  if (state.mode === "reply") { txt.append("Replying to "); b.textContent = state.n; txt.append(b); }
  else { b.textContent = "Editing message"; txt.append(b, " · Esc to cancel"); }
}
function startReply(m) {
  if (m.local) return;
  if (m.th) return threadStartReply(m);
  setCompose({ mode: "reply", id: m.id, n: m.n });
  $("text").focus();
}
function startEdit(m) {
  if (m.local) return;
  if (m.th) return threadStartEdit(m);
  setCompose({ mode: "edit", id: m.id, n: m.n, prev: $("text").value });
  const ta = $("text");
  ta.value = m.t;
  ta.dispatchEvent(new Event("input"));
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}
function cancelCompose() {
  if (!S.compose) return false;
  const ta = $("text");
  if (S.compose.mode === "edit") { ta.value = S.compose.prev || ""; ta.dispatchEvent(new Event("input")); }
  setCompose(null);
  return true;
}

// ---------- flows ----------
async function ensureName() {
  while (!S.name) {
    const n = await ask({ title: "What should people call you?", hint: "Your name is encrypted too, only people in your servers see it.", placeholder: "Your name", ok: "Save", max: 30 });
    if (n === null) return false;
    if (clean(n, 30)) setName(clean(n, 30));
  }
  return true;
}
function setName(n) {
  S.name = n;
  store.set("hive-name", n);
  renderMe();
  for (const s of S.servers.values()) { trackMe(s); rosterSync(s); }
}
async function editName() {
  const n = await ask({ title: "Your name", value: S.name, ok: "Save", max: 30 });
  if (n && clean(n, 30)) setName(clean(n, 30));
}

async function createFlow() {
  if (!(await ensureName())) return;
  const n = await ask({ title: "Name your server", value: `${S.name}'s server`, ok: "Create" });
  if (!n || !clean(n, 60)) return;
  try { await createServer(clean(n, 60)); } catch (e) { console.error(e); toast("Couldn't create the server, check your connection"); }
}
async function joinFlow() {
  const link = await ask({ title: "Join a server", hint: "Paste the invite link you got.", placeholder: "https://…#…", ok: "Join", max: 500 });
  if (!link) return;
  const secret = secretFrom(link);
  if (!secret) return toast("That doesn't look like a full invite link");
  await joinSecret(secret);
}
async function joinSecret(secret) {
  if (!(await ensureName())) return;
  try {
    const s = await addServer(secret);
    if (s.gone) { clearHash(); return; }
    await openServer(s.id);
    if (!s.chOrder.length && s.name === "Server") toast("Joined, but this server looks empty. Is the link right?");
  } catch (e) { console.error(e); toast("Couldn't join that server"); }
}

async function renameServer(s) {
  const n = await ask({ title: "Rename server", value: s.name, ok: "Save" });
  if (n && clean(n, 60) && clean(n, 60) !== s.name) sendMeta(s, { k: "rename-server", name: clean(n, 60) }).catch(() => toast("Couldn't rename"));
}
async function leaveFlow(s) {
  if (!(await confirmBox({ title: `Leave ${s.name}?`, text: "You can only get back in with the invite link.", ok: "Leave" }))) return;
  await sendMeta(s, { k: "leave" }).catch((e) => console.error(e)); // off the member list
  leaveServer(s);
}
async function renameChannel(s, chId) {
  const ch = s.channels.get(chId);
  const n = await ask({ title: "Rename channel", value: ch.name, ok: "Save", max: 40 });
  if (n && channelSlug(n) !== ch.name) sendMeta(s, { k: "rename-channel", id: chId, name: channelSlug(n) }).catch(() => toast("Couldn't rename"));
}
async function setTopic(s, chId) {
  const ch = s.channels.get(chId);
  const t = await ask({ title: `Topic for #${ch.name}`, hint: "Shows next to the channel name. Leave empty to clear it.", value: ch.topic || "", ok: "Save", max: 200 });
  if (t === null || clean(t, 200) === (ch.topic || "")) return;
  sendMeta(s, { k: "topic", id: chId, topic: clean(t, 200) }).catch(() => toast("Couldn't set the topic"));
}
async function deleteChannel(s, chId) {
  const ch = s.channels.get(chId);
  if (await confirmBox({ title: `Delete #${ch.name}?`, text: `It disappears for everyone in ${s.name}.`, ok: "Delete" }))
    sendMeta(s, { k: "delete-channel", id: chId }).catch(() => toast("Couldn't delete"));
}

async function addCategoryFlow(s = cur(), chId = null) {
  if (!s) return;
  const n = await ask({ title: "New category", hint: chId ? "" : "Drag channels into it, or use Move to category on a channel.", placeholder: "Category name", ok: "Create", max: 40 });
  if (!n || !clean(n, 40)) return;
  const id = rand(12);
  try {
    await sendMeta(s, { k: "category", id, name: clean(n, 40) });
    if (chId) await placeChannel(s, chId, { cat: id, end: true });
  } catch (e) { console.error(e); toast("Couldn't make the category"); }
}
async function renameCategory(s, catId) {
  const c = s.cats.get(catId);
  const n = await ask({ title: "Rename category", value: c.name, ok: "Save", max: 40 });
  if (n && clean(n, 40) && clean(n, 40) !== c.name) sendMeta(s, { k: "rename-category", id: catId, name: clean(n, 40) }).catch(() => toast("Couldn't rename"));
}
async function deleteCategory(s, catId) {
  const c = s.cats.get(catId);
  if (await confirmBox({ title: `Delete category ${c.name}?`, text: "Only the category goes. Its channels stay, without a category.", ok: "Delete" }))
    sendMeta(s, { k: "delete-category", id: catId }).catch(() => toast("Couldn't delete"));
}

async function addChannelFlow(s = cur(), plain = false, cat = null) {
  if (!s) return;
  const r = await ask({
    title: plain ? "New Claude channel" : "New channel",
    hint: plain ? "This channel is NOT encrypted, so Claude can read it with the site's public key. So can anyone else who digs that key out of the page." : "",
    placeholder: plain ? "claude" : "new-channel", value: plain ? "claude" : "", ok: "Create", max: 40,
    check: plain ? null : "Not encrypted, so Claude can read it",
    select: { label: "Notifications", value: "normal", options: CH_MODES.map((k) => [k, MODE_INFO[k].choice]) },
  });
  if (r === null) return;
  const name = typeof r === "string" ? r : r.value;
  const isPlain = plain || (typeof r === "object" && r.checked);
  if (!clean(name, 40)) return;
  const id = rand(12);
  try {
    const meta = { k: "channel", id, name: channelSlug(name) };
    if (isPlain) meta.plain = true;
    if (typeof r === "object" && r.choice && r.choice !== "normal" && CH_MODES.includes(r.choice)) meta.mode = r.choice;
    if (cat && s.cats.has(cat)) meta.cat = cat; // older clients ignore this and list it without a category
    await sendMeta(s, meta);
    if (S.current !== s.id) await openServer(s.id, id); else await openChannel(s, id);
  } catch (e) { console.error(e); toast("Couldn't make the channel"); }
}

// ---------- sending ----------
async function submitComposer(text) {
  const s = cur();
  if (!s || !s.current) return;
  const c = S.compose;
  if (c && c.mode === "edit") {
    const m = boxFor(s, s.current).byId.get(c.id);
    if (m && text !== m.t) await sendEvent(s, s.current, { k: "edit", ref: c.id, t: text });
    setCompose(null);
    return;
  }
  const payload = { k: "msg", t: text };
  if (SILENT_RE.test(text)) { payload.t = text.replace(SILENT_RE, "").trim(); payload.sl = true; }
  else if (IMPORTANT_RE.test(text)) { payload.t = text.replace(IMPORTANT_RE, "").trim(); payload.im = true; }
  if (!payload.t && !S.attach.length) return;
  if (c && c.mode === "reply") payload.re = c.id;
  // shows right away as "sending"; uploads and the insert carry on in the background (see sendOptimistic)
  const files = S.attach.splice(0);
  for (const a of files) if (a.url) { URL.revokeObjectURL(a.url); a.url = null; }
  renderTray();
  setCompose(null);
  S.marker = null;
  sendOptimistic(s, { chId: s.current }, payload, files);
  markSeen(s, s.current);
}

// ---------- channel notification types ----------
// Meta event {k:"channel-mode", id: channel id, mode: "normal"|"silent"|"important"} (the latest one
// wins); the {k:"channel"} create event may carry `mode` too.
//   silent:    nothing in the channel notifies or plays a sound (as if every message were /silent);
//              unread counts still show
//   important: every message notifies, even when the server or channel is muted (as if every message
//              were /important); a /silent message in it still stays silent
const CH_MODES = ["normal", "silent", "important"];
const MODE_INFO = {
  normal: { icon: "", label: "Normal", choice: "Normal (mute works as usual)", hint: "" },
  silent: { icon: "🔕", label: "Silent", choice: "🔕 Silent: never notifies", hint: "Silent channel: messages never notify or play a sound" },
  important: { icon: "❗", label: "Important", choice: "❗ Important: always notifies, even if muted", hint: "Important channel: every message notifies, even if muted" },
};
// Who may change a channel's notification type: Manage channels.
function canManageChannel(s, senderId) { return can(s, senderId, P.MANAGE_CHANNELS); }
function setChannelMode(c, mode) { if (c) c.mode = CH_MODES.includes(mode) ? mode : "normal"; }
function channelMode(s, chId) { const c = s.channels.get(chId); return c && CH_MODES.includes(c.mode) ? c.mode : "normal"; }
// Does an incoming message from someone else notify me (notification + sound)? The one place for it:
//   /silent or a silent channel → never; else /important or an important channel → always, even when
//   muted; else only when neither the server nor the channel is muted. A thread message also needs me
//   to be in the thread (participant: started it, posted in it, or @mentioned) unless it's important.
function shouldNotify(s, chId, msg, { participant = true } = {}) {
  const mode = channelMode(s, chId);
  if (msg.sl || mode === "silent") return false;
  if (msg.im || mode === "important") return true;
  if (!participant) return false;
  return !muted.server(s.id) && !muted.channel(chId);
}
function channelModeMenu(s, chId, x, y) {
  const c = s.channels.get(chId);
  if (!c) return;
  const now = channelMode(s, chId);
  openMenu(x, y, [
    { title: `Notification type for #${c.name}` },
    ...CH_MODES.map((k) => ({ label: MODE_INFO[k].choice, icon: now === k ? "✓" : "", run: () => setChannelModeFlow(s, chId, k) })),
  ], $("channelList").querySelector(`li[data-channel="${CSS.escape(chId)}"]`));
}
function setChannelModeFlow(s, chId, mode) {
  const c = s.channels.get(chId);
  if (!c || channelMode(s, chId) === mode || !canManageChannel(s, s.me)) return;
  sendMeta(s, { k: "channel-mode", id: chId, mode })
    .then(() => toast(`#${c.name}: ${MODE_INFO[mode].choice}`))
    .catch(() => toast("Couldn't change the notification type"));
}
// bits of a sidebar channel row: the notification type icon, and a dot for new messages in its threads
function channelRowExtras(s, chId, li, unread) {
  const mode = channelMode(s, chId);
  if (mode !== "normal") {
    const i = document.createElement("span"); i.className = "chan-mode"; i.textContent = MODE_INFO[mode].icon; i.title = MODE_INFO[mode].hint;
    li.append(i);
  }
  if (!unread && threadUnreadIn(s, chId)) {
    const d = document.createElement("span"); d.className = "thread-dot"; d.title = "New messages in a thread";
    li.append(d);
  }
}
function renderHeadExtras(s, c) {
  const mode = c ? channelMode(s, c.id) : "normal";
  const el = $("chanMode");
  el.hidden = mode === "normal";
  el.textContent = MODE_INFO[mode].icon;
  el.title = MODE_INFO[mode].hint;
  $("threadsBtn").hidden = !c;
  renderThreadsBtn(s);
  const t = curThread();
  if (t && (T.s !== s || !c || t.chId !== c.id || !s.channels.has(t.chId))) closeThread();
  else if (t) renderThreadHead();
}

// ---------- threads ----------
// A thread hangs off one message. Its lifecycle events go in the parent channel's room:
//   {k:"thread", id, ref: parent message id, name}   start; one thread per message (the earliest wins)
//   {k:"thread-name", id, name}                       rename (latest wins)
//   {k:"thread-state", id, closed: true|false}        close / reopen (latest wins)
// Its messages (msg/edit/del/react, same payloads as in a channel) live in a room of their own, derived
// from the secret like a channel's: roomFor("thread/" + id), sealed with the server key. Threads of a
// not-encrypted channel are not encrypted either. Their rows come in over the server's one realtime
// subscription; handleRow hands them to threadRow by room.
const T = { s: null, id: null, compose: null, attach: [] }; // the thread open in the side panel
const THREAD_ID = /^[A-Za-z0-9_-]{8,40}$/;
const THREAD_NAME_MAX = 100;
const threadRoom = (s, id) => s.roomFor("thread/" + id);
const rememberKey = (s) => "hive-threads-" + s.id;

// ---- who may do what with a thread: one function per action. Starting one and posting needs Send
// messages. Renaming, closing and reopening: the person who started it (sender id `s` of the signed
// {k:"thread"} event), or, once the server has an owner, anyone with Manage threads, who may also post
// in closed threads. While a row is being handled, can() answers as of that row.
// THREADS_OPEN_TO_ALL = true lets anyone rename/close instead.
const THREADS_OPEN_TO_ALL = false;
function canStartThread(s, chId, senderId) { return can(s, senderId, P.SEND); }
function canRenameThread(s, t, senderId) { return THREADS_OPEN_TO_ALL || (!!t && !!senderId && (t.starter === senderId || (securedAt(s) && can(s, senderId, P.MANAGE_THREADS)))); }
function canCloseThread(s, t, senderId) { return canRenameThread(s, t, senderId); }
// closed threads: only for Manage threads (blocked in the UI; not enforced on receive, a later close
// would hide messages written while it was open)
function canPostInThread(s, t, senderId) { return !!t && (!t.closed || (securedAt(s) && can(s, senderId, P.MANAGE_THREADS))) && can(s, senderId, P.SEND); }

function thr(s) {
  if (!s.thr) s.thr = { byId: new Map(), byRef: new Map(), rooms: new Map(), early: new Map(), init: null, catching: false };
  return s.thr;
}
function makeThread(s, id, room, chId) {
  const t = {
    id, room, chId, ref: null, name: "thread", nameAt: "", closed: false, stateAt: "", starter: null, starterN: "", at: "",
    stub: true,   // only known from this browser's memory (a thread I'm in), its start event not seen yet
    lost: false,  // another thread was started on the same message first
    mine: false,  // I started it or posted in it: its messages notify me
    unread: 0,
    box: { rows: [], byId: new Map(), seen: new Set(), pendingFx: new Map(), pins: new Map(), last: null, first: null, loaded: false, more: false, batch: false },
  };
  thr(s).byId.set(id, t);
  thr(s).rooms.set(room, id);
  return t;
}
const threadOf = (s, msgId) => { const t = s.thr && s.thr.byRef.get(msgId); return t && !t.lost && !t.stub ? t : null; };
const curThread = () => (T.s && T.id && T.s.thr ? T.s.thr.byId.get(T.id) || null : null);
const threadMsg = (id) => { const t = curThread(); return t ? t.box.byId.get(id) : null; };
function threadsIn(s, chId) { return s.thr ? [...s.thr.byId.values()].filter((t) => !t.stub && !t.lost && t.chId === chId) : []; }
function threadUnreadIn(s, chId) { if (s.thr) for (const t of s.thr.byId.values()) if (t.unread && !t.lost && t.chId === chId) return true; return false; }
function threadCount(t) { let n = 0; for (const m of t.box.rows) if (!m.deleted) n++; return n; }
function threadLastAt(t) { const r = t.box.rows; for (let i = r.length - 1; i >= 0; i--) if (!r[i].deleted) return r[i].at; return t.at; }
function fmtAgo(at) {
  if (!at) return "";
  const d = Date.now() - new Date(at).getTime();
  if (d < 60e3) return "just now";
  if (d < 3600e3) return Math.floor(d / 60e3) + "m ago";
  if (d < 86400e3) return Math.floor(d / 3600e3) + "h ago";
  if (d < 7 * 86400e3) return Math.floor(d / 86400e3) + "d ago";
  return new Date(at).toLocaleDateString();
}

// Threads I'm in are remembered per server, so their messages can notify me before their channel
// has been opened in this session (we only learn about threads from the parent channel's history).
function rememberThread(s, t) {
  let all = store.json(rememberKey(s), {});
  if (!all || typeof all !== "object" || Array.isArray(all)) all = {};
  delete all[t.id];
  all[t.id] = { c: t.chId, n: t.name };
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - 300))) delete all[id];
  store.set(rememberKey(s), JSON.stringify(all));
}
function joinThread(s, t) { if (!t.mine) { t.mine = true; rememberThread(s, t); } }
function initThreads(s) {
  const st = thr(s);
  if (!st.init) st.init = (async () => {
    const all = store.json(rememberKey(s), {});
    for (const [id, v] of Object.entries(all && typeof all === "object" ? all : {})) {
      if (!THREAD_ID.test(id) || !v || typeof v.c !== "string" || st.byId.has(id)) continue;
      const t = makeThread(s, id, await threadRoom(s, id), v.c);
      t.name = clean(v.n, THREAD_NAME_MAX) || "thread";
      t.mine = true;
    }
  })().catch((e) => console.error(e));
  return st.init;
}

// handleRow's hook: true when the row belongs to a thread's room (and was handled)
async function threadRow(s, row, live) {
  await initThreads(s);
  const id = s.thr.rooms.get(row.room);
  if (!id) return false;
  await handleThreadRow(s, s.thr.byId.get(id), row, live);
  return true;
}

async function handleThreadRow(s, t, row, live) {
  const c = s.channels.get(t.chId);
  if (!c) return; // its channel isn't known (yet): not marked seen, so a later load still picks it up
  const box = t.box, id = String(row.id);
  if (box.seen.has(id)) return;
  box.seen.add(id);
  if (!box.last || row.created_at > box.last) box.last = row.created_at;
  if (!box.first || row.created_at < box.first) box.first = row.created_at;
  // same rule as channels: a plain channel's threads take plain rows only, an encrypted one's sealed ones only
  let p;
  if (c.plain) {
    if (row.iv !== PLAIN_IV) return;
    try { p = JSON.parse(row.ct); } catch { return; }
  } else {
    if (row.iv === PLAIN_IV) return;
    try { p = await unseal(s.key, row.room, row.iv, row.ct); } catch { return; }
  }
  if (!p || typeof p !== "object") return;
  const gate = await gateEvent(s, row, p);
  if (!gate) return;
  const kind = p.k || "msg";
  const open = curThread() === t;
  const draw = open && !box.batch;

  if (kind === "msg") {
    const files = cleanFiles(p.f, c.plain, s.id);
    const text = typeof p.t === "string" ? p.t.slice(0, MAX_LEN) : "";
    if (!text.trim() && !files.length) return;
    const msg = {
      id, at: row.created_at, s: String(p.s || ""), n: clean(p.n, 30) || "someone",
      t: text, files, re: p.re ? String(p.re) : null, edited: false, deleted: false, reacts: null,
      es: PACK_KEYS.has(p.es) ? p.es : null, sl: p.sl === true, im: p.im === true && p.sl !== true,
      th: t.id, // a thread message: reacting/editing/deleting it goes to the thread's room
    };
    govMsg(s, msg, gate);
    if (msg.s === s.me) joinThread(s, t); // posting makes me a participant
    // my own optimistic copy gets swapped in place; the bar under the parent still needs the new count
    if (adoptLocal(s, box, msg, p.cn)) { if (!box.batch) refreshThreadBar(s, t); return; }
    insertSorted(box.rows, msg);
    box.byId.set(id, msg);
    const fx = box.pendingFx.get(id);
    if (fx) { box.pendingFx.delete(id); for (const f of fx) applyFx(msg, f); }
    const mine = msg.s === s.me;
    if (mine) joinThread(s, t);
    if (draw) renderThreadMessage(s, t, msg);
    if (live && !mine) queueAck(s, msg.id, "delivered");
    if (live && !mine && (!open || away())) {
      t.unread++; // on the thread bar; the channel's own badge doesn't count it (only a dot in the sidebar)
      if (shouldNotify(s, t.chId, msg, { participant: t.mine || mentionsMe(msg.t, msg.ev, s) })) { notify(s, t.chId, msg, t); ding(); }
      if (S.current === s.id) { renderSide(); renderThreadsBtn(s); }
    }
    if (!box.batch) refreshThreadBar(s, t);
    return;
  }

  if (kind === "edit" || kind === "del" || kind === "react") {
    const f = {
      k: kind, s: String(p.s || ""), n: clean(p.n, 30) || "someone", at: row.created_at,
      t: typeof p.t === "string" && p.t.trim() ? p.t.slice(0, MAX_LEN) : null,
      e: oneEmoji(p.e), on: p.on !== false,
    };
    govFx(f, gate, p);
    const ref = String(p.ref || "");
    const target = box.byId.get(ref);
    if (target) {
      applyFx(target, f);
      if (draw) scheduleThreadRender();
      if (!box.batch && kind === "del") refreshThreadBar(s, t);
    } else {
      const list = box.pendingFx.get(ref) || [];
      if (list.length < 100) list.push(f);
      box.pendingFx.set(ref, list);
    }
  }
}

// thread / thread-name / thread-state events from a channel's room
async function threadEvent(s, chId, p, row, draw) {
  await initThreads(s);
  const st = thr(s);
  const id = typeof p.id === "string" && THREAD_ID.test(p.id) ? p.id : null;
  if (!id) return;
  const sender = String(p.s || "");
  if (p.k === "thread") {
    const ref = String(p.ref || "");
    if (!ref || ref.length > 64 || !canStartThread(s, chId, sender)) return;
    let t = st.byId.get(id);
    if (t && !t.stub) return; // seen it already
    if (!t) t = makeThread(s, id, await threadRoom(s, id), chId);
    Object.assign(t, {
      chId, ref, starter: sender, starterN: clean(p.n, 30) || "someone", at: row.created_at, stub: false,
      name: clean(p.name, THREAD_NAME_MAX) || "thread", nameAt: row.created_at,
    });
    // one thread per message: the earliest start wins (then the smaller id), in whatever order they arrive
    const other = st.byRef.get(ref);
    if (other && other !== t && (other.at < t.at || (other.at === t.at && other.id < t.id))) t.lost = true;
    else { if (other && other !== t) other.lost = true; st.byRef.set(ref, t); t.lost = false; }
    if (sender === s.me) joinThread(s, t); else if (t.mine) rememberThread(s, t);
    const early = st.early.get(id); // renames / closes that came before the start
    if (early) { st.early.delete(id); for (const f of early) applyThreadFx(s, t, f); }
    const waiting = s.pending.get(t.room); // its messages that came before we knew the thread
    if (waiting) { s.pending.delete(t.room); for (const r of waiting) await handleRow(s, r, true); }
    if (draw) scheduleRender();
    if (curThread() === t) renderThread({ keep: true });
    return;
  }
  const f = { k: p.k, s: sender, at: row.created_at, chId, name: clean(p.name, THREAD_NAME_MAX), closed: p.closed === true };
  const t = st.byId.get(id);
  if (!t || t.stub) {
    const list = st.early.get(id) || [];
    if (list.length < 50) list.push(f);
    st.early.set(id, list);
    return;
  }
  applyThreadFx(s, t, f);
  if (draw) refreshThreadBar(s, t);
  if (curThread() === t) renderThreadHead();
}
function applyThreadFx(s, t, f) {
  if (f.chId !== t.chId) return;
  if (f.k === "thread-name") {
    if (!f.name || f.at < t.nameAt || !canRenameThread(s, t, f.s)) return;
    t.name = f.name; t.nameAt = f.at;
    if (t.mine) rememberThread(s, t);
  } else if (f.k === "thread-state") {
    if (f.at < t.stateAt || !canCloseThread(s, t, f.s)) return;
    t.closed = f.closed; t.stateAt = f.at;
  }
}

// History of a thread, loaded once: when its panel opens, or when its bar is on screen (for the count).
function loadThread(s, t) {
  const box = t.box;
  if (box.loaded) return box.loading || Promise.resolve();
  box.loaded = true;
  box.loading = (async () => {
    try {
      const rows = await s.conn.history(t.room, {});
      box.more = rows.length >= HISTORY;
      trackThreadIds(box, rows);
      await enqueue(s, async () => { box.batch = true; try { for (const r of rows) await handleRow(s, r, false); } finally { box.batch = false; } });
    } catch (e) { console.error(e); box.loaded = false; if (curThread() === t) toast("Couldn't load the thread"); }
    refreshThreadBar(s, t);
    if (curThread() === t) renderThread();
  })();
  return box.loading;
}
async function loadOlderThread(s, t) {
  const box = t.box;
  if (box.tFirstId == null) return;
  const log = $("threadLog"), fromBottom = log.scrollHeight - log.scrollTop;
  try {
    const rows = await s.conn.history(t.room, { beforeId: box.tFirstId });
    box.more = rows.length >= HISTORY;
    trackThreadIds(box, rows);
    await enqueue(s, async () => { box.batch = true; try { for (const r of rows) await handleRow(s, r, false); } finally { box.batch = false; } });
  } catch (e) { console.error(e); toast("Couldn't load older messages"); return; }
  refreshThreadBar(s, t);
  if (curThread() === t) { renderThread({ keep: true }); log.scrollTop = log.scrollHeight - fromBottom; }
}
// Thread history paging by row id, like channels (catch-up after, "load older" before).
function trackThreadIds(box, rows) {
  for (const r of rows) {
    const id = Number(r.id);
    if (box.tFirstId == null || id < box.tFirstId) box.tFirstId = id;
    if (box.tLastId == null || id > box.tLastId) box.tLastId = id;
  }
  if (box.tLastId == null) box.tLastId = 0; // loaded but empty: catch up from the start
}
// Like catchUp, for threads whose history is loaded.
async function catchUpThreads(s) {
  if (!s.ready || !s.thr || s.thr.catching) return;
  s.thr.catching = true;
  try {
    for (const t of [...s.thr.byId.values()]) {
      if (!t.box.loaded || t.box.tLastId == null) continue;
      t.box.tLastId = (await readForward(s, t.room, t.box.tLastId, true)).last;
    }
  } catch (e) { console.error(e); }
  finally { s.thr.catching = false; }
}

// ---- sending
async function sendThreadEvent(s, t, payload) {
  const c = s.channels.get(t.chId);
  if (!c) throw new Error("no channel");
  const body = { ...payload, n: S.name, s: s.me };
  if ((body.k || "msg") === "msg") body.es = PACK_KEYS.has(S.emoji) ? S.emoji : "native";
  let iv, ct;
  if (c.plain) { iv = PLAIN_IV; ct = JSON.stringify(await signEvent(s, t.room, body)); }
  else ({ iv, ct } = await seal(s.key, t.room, await signEvent(s, t.room, body)));
  const row = await s.conn.send(t.room, iv, ct);
  await enqueue(s, () => handleRow(s, row, false));
}
// an event about message m goes where m lives: its thread's room, or the open channel's
function sendFor(s, m, payload) {
  if (!m.th) return sendEvent(s, s.current, payload);
  const t = s.thr && s.thr.byId.get(m.th);
  return t ? sendThreadEvent(s, t, payload) : Promise.reject(new Error("no thread"));
}
async function submitThread(text) {
  const t = curThread(), s = T.s;
  if (!t) return;
  if (!canPostInThread(s, t, s.me)) throw new Error("closed");
  const st = T.compose;
  if (st && st.mode === "edit") {
    const m = t.box.byId.get(st.id);
    if (m && text !== m.t) await sendThreadEvent(s, t, { k: "edit", ref: st.id, t: text });
    setThreadCompose(null);
    return;
  }
  const payload = { k: "msg", t: text };
  if (SILENT_RE.test(text)) { payload.t = text.replace(SILENT_RE, "").trim(); payload.sl = true; }
  else if (IMPORTANT_RE.test(text)) { payload.t = text.replace(IMPORTANT_RE, "").trim(); payload.im = true; }
  if (!payload.t && !T.attach.length) return;
  if (st && st.mode === "reply") payload.re = st.id;
  const files = T.attach.splice(0);
  for (const a of files) if (a.url) { URL.revokeObjectURL(a.url); a.url = null; }
  renderTray($("tTray"), T.attach);
  setThreadCompose(null);
  sendOptimistic(s, { t }, payload, files);
}
async function sendThreadGif(url) {
  const t = curThread(), s = T.s;
  if (!t || !GIF_HOST.test(url) || !canPostInThread(s, t, s.me)) return;
  if (!(await ensureName())) return;
  try {
    const payload = { k: "msg", t: url };
    if (T.compose && T.compose.mode === "reply") payload.re = T.compose.id;
    setThreadCompose(null);
    sendOptimistic(s, { t }, payload);
  } catch (e) { console.error(e); toast("Couldn't send the GIF"); }
}

// ---- flows
function defaultThreadName(m) {
  let out = "";
  for (const w of (m.t || "").replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim().split(" ")) {
    if (!w || (out + " " + w).trim().length > 40) break;
    out = (out + " " + w).trim();
  }
  return out || clean(snippet(m, 40), THREAD_NAME_MAX) || "Thread";
}
async function startThreadFlow(s, m) {
  if (threadOf(s, m.id)) return openThread(s, threadOf(s, m.id).id);
  const chId = s.current;
  if (!chId || !canStartThread(s, chId, s.me)) return;
  if (!(await ensureName())) return;
  const def = defaultThreadName(m);
  const name = await ask({ title: "Start a thread", hint: `On ${m.n}'s message. Its replies go in a side panel.`, value: def, placeholder: "Thread name", ok: "Start thread", max: THREAD_NAME_MAX });
  if (name === null) return;
  if (threadOf(s, m.id)) return openThread(s, threadOf(s, m.id).id); // someone was quicker
  try {
    await sendEvent(s, chId, { k: "thread", id: rand(12), ref: m.id, name: clean(name, THREAD_NAME_MAX) || def });
    const t = threadOf(s, m.id);
    if (t) await openThread(s, t.id);
  } catch (e) { console.error(e); toast("Couldn't start the thread"); }
}
async function renameThreadFlow(s, t) {
  if (!t || !canRenameThread(s, t, s.me)) return;
  const n = await ask({ title: "Rename thread", value: t.name, ok: "Save", max: THREAD_NAME_MAX });
  const name = clean(n, THREAD_NAME_MAX);
  if (!name || name === t.name) return;
  sendEvent(s, t.chId, { k: "thread-name", id: t.id, name }).catch(() => toast("Couldn't rename"));
}
function setThreadClosed(s, t, closed) {
  if (!t || !canCloseThread(s, t, s.me) || t.closed === closed) return;
  sendEvent(s, t.chId, { k: "thread-state", id: t.id, closed })
    .then(() => toast(closed ? "Thread closed. People can still read it" : "Thread reopened"))
    .catch(() => toast("Couldn't change the thread"));
}

// ---- panel
async function openThread(s, id) {
  const t = s.thr && s.thr.byId.get(id);
  if (!t || t.stub || t.lost || !s.channels.has(t.chId)) return toast("That thread isn't loaded");
  if (S.current !== s.id) await openServer(s.id, t.chId);
  else if (s.current !== t.chId) await openChannel(s, t.chId);
  if (curThread() !== t) { closeThread(); $("tText").value = ""; }
  T.s = s; T.id = id;
  t.unread = 0;
  $("app").classList.add("thread-open");
  $("app").classList.remove("show-members");
  $("threadPane").hidden = false;
  renderThread();
  renderSide(); renderThreadsBtn(s); refreshThreadBar(s, t);
  await loadThread(s, t);
  if (curThread() === t && !isTouch && !$("tComposer").hidden) $("tText").focus();
}
async function openThreadIn(serverId, id) { const s = S.servers.get(serverId); if (s) await openThread(s, id); }
function closeThread() {
  const g = $("gifPanel"); if (g && g.closest("#threadPane")) closeGifs();
  T.s = null; T.id = null;
  setThreadCompose(null);
  clearThreadAttach();
  $("threadPane").hidden = true;
  $("app").classList.remove("thread-open");
}

// the "🧵 name · N messages · last activity" bar under a message that has a thread
function threadBar(s, t) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "thread-bar" + (t.closed ? " closed" : "") + (t.unread ? " unread" : "");
  b.dataset.thread = t.id;
  const ico = document.createElement("span"); ico.className = "tb-ico"; ico.textContent = t.closed ? "🔒" : "🧵";
  const nm = document.createElement("b"); nm.textContent = t.name;
  const info = document.createElement("span"); info.className = "tb-info";
  const n = threadCount(t), parts = [];
  if (t.box.loaded) parts.push(`${n}${t.box.more ? "+" : ""} message${n === 1 && !t.box.more ? "" : "s"}`);
  parts.push(fmtAgo(threadLastAt(t)));
  if (t.closed) parts.push("closed");
  info.textContent = parts.filter(Boolean).join(" · ");
  b.append(ico, nm, info);
  if (t.unread) { const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = t.unread > 99 ? "99+" : t.unread; b.append(bd); }
  b.title = "Open thread: " + t.name;
  b.onclick = (e) => { e.stopPropagation(); openThread(s, t.id); };
  emojify(b);
  if (!t.box.loaded) loadThread(s, t); // for the count; only threads under messages on screen
  return b;
}
function refreshThreadBar(s, t) {
  if (S.current !== s.id || s.current !== t.chId) return;
  const old = $("log").querySelector(`.thread-bar[data-thread="${CSS.escape(t.id)}"]`);
  if (old) old.replaceWith(threadBar(s, t));
}
function renderThreadsBtn(s) {
  const c = cur() === s ? curChannel() : null;
  $("threadsBtn").classList.toggle("has-new", !!(c && threadUnreadIn(s, c.id)));
}
// the 🧵 button in the channel header: the channel's threads, open ones first, then closed
function threadsMenu() {
  const s = cur(), c = curChannel();
  if (!s || !c) return;
  const r = $("threadsBtn").getBoundingClientRect();
  const list = threadsIn(s, c.id);
  if (!list.length) return openMenu(r.left, r.bottom + 4, [{ title: `Threads in #${c.name}` }, { label: "No threads yet. Hover a message → 🧵 to start one", icon: "🧵", run: () => {} }]);
  const recent = (a, b) => (threadLastAt(a) < threadLastAt(b) ? 1 : -1);
  const open = list.filter((t) => !t.closed).sort(recent), closed = list.filter((t) => t.closed).sort(recent);
  const item = (t) => {
    if (!t.box.loaded) loadThread(s, t);
    const n = threadCount(t);
    const bits = [t.name, t.box.loaded ? `${n}${t.box.more ? "+" : ""} msg` : "", fmtAgo(threadLastAt(t)), t.unread ? `${t.unread} new` : ""];
    return { label: bits.filter(Boolean).join(" · "), icon: t.closed ? "🔒" : "🧵", run: () => openThread(s, t.id) };
  };
  openMenu(r.left, r.bottom + 4, [
    { title: `Threads in #${c.name}` },
    ...open.map(item),
    closed.length && "-",
    closed.length && { title: "Closed" },
    ...closed.map(item),
  ]);
}

let threadRenderTimer = 0;
function scheduleThreadRender() {
  clearTimeout(threadRenderTimer);
  threadRenderTimer = setTimeout(() => renderThread({ keep: true }), 16);
}
function renderThreadHead() {
  const t = curThread();
  if (!t) return;
  const s = T.s, c = s.channels.get(t.chId);
  const nm = $("threadName");
  nm.textContent = t.name; nm.title = t.name;
  emojify(nm);
  $("threadChan").textContent = c ? (c.plain ? "🔓" : "#") + c.name : "";
  $("threadClosedTag").hidden = !t.closed;
  const mayClose = canCloseThread(s, t, s.me);
  const cb = $("threadCloseBtn");
  cb.hidden = !mayClose;
  cb.textContent = t.closed ? "↺ Reopen" : "🔒 Close";
  cb.title = t.closed ? "Reopen this thread" : "Close this thread (people can still read it)";
  $("threadRename").hidden = !canRenameThread(s, t, s.me);
  const canPost = canPostInThread(s, t, s.me);
  if (!canPost) setThreadCompose(null);
  $("tComposer").hidden = !canPost;
  $("tTray").hidden = !canPost || !T.attach.length;
  $("tClosed").hidden = canPost;
  $("tReopen").hidden = !(t.closed && mayClose);
  $("threadPlain").hidden = !(c && c.plain);
  $("tText").placeholder = "Message this thread";
}
function renderThread({ keep = false } = {}) {
  const t = curThread();
  if (!t) return;
  const s = T.s, c = s.channels.get(t.chId);
  if (!c) return closeThread();
  renderThreadHead();
  const log = $("threadLog");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 150, prevTop = log.scrollTop;
  log.textContent = "";
  log._last = null;
  log._markerDone = true;
  if (t.box.more) {
    const b = document.createElement("button");
    b.className = "older"; b.textContent = "Load older messages";
    b.onclick = () => { b.disabled = true; b.textContent = "Loading…"; loadOlderThread(s, t); };
    log.append(b);
  } else log.append(threadIntro(s, t, c));
  for (const m of t.box.rows) appendMessage(s, t.box, m, log);
  if (!keep || atBottom) log.scrollTop = log.scrollHeight; else log.scrollTop = prevTop;
}
function threadIntro(s, t, c) {
  const intro = document.createElement("div"); intro.className = "intro thread-intro";
  const h = document.createElement("h2"); h.textContent = "🧵 " + t.name;
  const p = document.createElement("p");
  p.textContent = `${t.starterN} started this thread in ${c.plain ? "🔓" : "#"}${c.name}.` + (t.box.loaded ? "" : " Loading…");
  intro.append(h, p);
  const parent = boxFor(s, t.chId).byId.get(t.ref);
  if (parent && !parent.deleted) {
    const rl = document.createElement("div"); rl.className = "reply-line thread-parent";
    const b = document.createElement("b"); b.textContent = parent.n;
    const sp = document.createElement("span"); sp.textContent = snippet(parent, 200);
    sp.dataset.es = msgPack(parent); emojify(sp, sp.dataset.es);
    rl.append(b, sp);
    rl.title = "Show it in the channel";
    rl.onclick = () => { if (phoneLayout()) closeThread(); jumpTo(parent.id); };
    intro.append(rl);
  }
  emojify(intro);
  return intro;
}
function renderThreadMessage(s, t, m) {
  const log = $("threadLog");
  if (t.box.rows[t.box.rows.length - 1] !== m || m.re) return scheduleThreadRender();
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 150;
  appendMessage(s, t.box, m, log);
  if (near || m.s === s.me) log.scrollTop = log.scrollHeight;
}

// ---- the panel's composer
function setThreadCompose(state) {
  T.compose = state;
  const bar = $("tComposeBar"), txt = $("tComposeBarText");
  if (!state) { bar.hidden = true; return; }
  bar.hidden = false;
  txt.textContent = "";
  const b = document.createElement("b");
  if (state.mode === "reply") { txt.append("Replying to "); b.textContent = state.n; txt.append(b); }
  else { b.textContent = "Editing message"; txt.append(b, " · Esc to cancel"); }
}
function threadStartReply(m) {
  if ($("tComposer").hidden) return;
  setThreadCompose({ mode: "reply", id: m.id, n: m.n });
  $("tText").focus();
}
function threadStartEdit(m) {
  if ($("tComposer").hidden) return;
  const ta = $("tText");
  setThreadCompose({ mode: "edit", id: m.id, n: m.n, prev: ta.value });
  ta.value = m.t;
  ta.dispatchEvent(new Event("input"));
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}
function cancelThreadCompose() {
  if (!T.compose) return false;
  const ta = $("tText");
  if (T.compose.mode === "edit") { ta.value = T.compose.prev || ""; ta.dispatchEvent(new Event("input")); }
  setThreadCompose(null);
  return true;
}
function clearThreadAttach() {
  for (const a of T.attach) if (a.url) URL.revokeObjectURL(a.url);
  T.attach = [];
  renderTray($("tTray"), T.attach);
}

function wireThreads() {
  $("threadsBtn").onclick = threadsMenu;
  $("threadX").onclick = closeThread;
  $("threadBack").onclick = closeThread;
  $("threadCloseBtn").onclick = () => { const t = curThread(); if (t) setThreadClosed(T.s, t, !t.closed); };
  $("tReopen").onclick = () => { const t = curThread(); if (t) setThreadClosed(T.s, t, false); };
  $("threadRename").onclick = () => renameThreadFlow(T.s, curThread());
  $("tComposeBarCancel").onclick = () => { cancelThreadCompose(); $("tText").focus(); };
  $("tAttachBtn").onclick = () => $("tFileInput").click();
  $("tFileInput").onchange = () => { addFiles([...$("tFileInput").files], true); $("tFileInput").value = ""; };
  $("tGifBtn").onclick = () => { S.gifThread = true; openGifs(); };
  $("tEmojiBtn").onclick = () => {
    const r = $("tEmojiBtn").getBoundingClientRect();
    openEmojiPicker(r.left, r.top - 8, { title: "Emoji", keep: true, pick: (e) => insertAtCaret(e, $("tText")) });
  };
  // a name clicked in the thread gets mentioned in the thread's composer, not the channel's
  $("threadLog").addEventListener("click", (e) => {
    const w = e.target.closest(".who");
    const m = w && threadMsg(w.closest(".msg").dataset.id);
    if (!m) return;
    e.stopPropagation();
    insertMention(m.n, true);
  }, true);

  const ta = $("tText");
  const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 180) + "px"; };
  ta.addEventListener("input", () => {
    grow();
    const box = ta.closest(".input-box");
    box.classList.toggle("silent", SILENT_RE.test(ta.value));
    box.classList.toggle("important", IMPORTANT_RE.test(ta.value));
  });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("tComposer").requestSubmit(); }
    else if (e.key === "Escape") {
      e.preventDefault();
      if (cancelThreadCompose()) return;
      if (T.attach.length) clearThreadAttach(); else { closeThread(); $("text").focus(); }
    } else if (e.key === "ArrowUp" && !ta.value) {
      const t = curThread();
      if (!t) return;
      const rows = t.box.rows;
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].s === T.s.me && !rows[i].deleted && !rows[i].local && rows[i].t) { e.preventDefault(); threadStartEdit(rows[i]); break; }
    }
  });
  let sending = false;
  $("tComposer").onsubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    if (!shortcodes && /:[a-z0-9_+-]+:/i.test(ta.value) && shortcodesWanted()) { sending = true; await loadShortcodes().catch(() => {}); sending = false; }
    const text = replaceShortcodes(ta.value).trim();
    const editing = T.compose && T.compose.mode === "edit";
    if (!text && (editing || !T.attach.length)) return;
    if (text.length > MAX_LEN) return toast(`Max ${MAX_LEN} characters`);
    if (!(await ensureName())) return;
    sending = true;
    const btn = $("tComposer").querySelector(".send");
    btn.disabled = true;
    if (T.attach.length && !editing) btn.classList.add("busy");
    try { await submitThread(text); ta.value = ""; grow(); ta.closest(".input-box").classList.remove("silent", "important"); }
    catch (err) {
      console.error(err);
      toast(err.message === "closed" ? "This thread is closed" : /upload|set up/i.test(err.message || "") ? err.message : "Couldn't send, check your connection");
    }
    finally { sending = false; btn.disabled = false; btn.classList.remove("busy"); if (!$("tComposer").hidden) ta.focus(); }
  };

  // files dropped on the panel go into the thread's composer
  const pane = $("threadPane");
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  pane.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  pane.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (curThread() && !$("tComposer").hidden) addFiles([...e.dataTransfer.files], true);
  });

  const back = () => {
    if (document.hidden) return;
    const t = curThread();
    if (t && !away() && t.unread) { t.unread = 0; refreshThreadBar(T.s, t); renderSide(); renderThreadsBtn(T.s); }
    for (const sv of S.servers.values()) catchUpThreads(sv);
  };
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  window.addEventListener("online", back);
  // "5m ago" on the bars goes stale: redraw them now and then
  setInterval(() => {
    const s = cur();
    if (!s || !s.thr || document.hidden) return;
    for (const el of $("log").querySelectorAll(".thread-bar")) { const t = s.thr.byId.get(el.dataset.thread); if (t) el.replaceWith(threadBar(s, t)); }
  }, 60000);
}

// ---------- delivery status: sending → sent → delivered (→ read) ----------
// A message I send shows up at once, greyed out ("sending"). Its payload carries a random client nonce
// `cn` (inside the encrypted payload); when the row comes back (insert response or realtime echo,
// whichever comes first) that local copy turns into the real message in place. If the insert fails it
// turns red with Retry (same payload, same nonce) and Delete (drops it locally).
// Acks go over the realtime channel like typing, sealed with the server key (aad "ack:" + server id):
//   {k:"delivered", s, n, ids: [message ids]}   sent by every client for new messages from others
//   {k:"read", s, n, ids}                        only when the server's receipts setting is "read":
//                                                messages that were on screen in a focused tab
// batched per server (one broadcast per kind every 1.5 s at most). Only my own last message shows it.
// Demo test hook: localStorage "hive-demo-fail-once" = "1" makes the next send fail (then it's removed).
const receipts = new Map(); // message id -> Map(sender id -> {n, read}) from acks
const readSent = new Set();  // message ids I already sent a read ack for
const ackQ = new Map();      // server id -> {delivered: Set, read: Set, timer}

// ---- server setting: message receipts. Meta event {k:"server-setting", key:"receipts", value:
// "delivered"|"read"} (latest wins). "delivered" (default): received ✓✓ only, and clients never send
// read acks. "read": also "read by …".
const RECEIPTS = { delivered: "Received only", read: "Received + read" };
// Who may change server settings: Manage server.
function canManageServer(s, senderId) { return can(s, senderId, P.MANAGE_SERVER); }
function applyServerSetting(s, key, value) {
  if (key === "receipts" && Object.prototype.hasOwnProperty.call(RECEIPTS, value)) {
    s.receipts = value;
    if (s.ready) refreshDelivery();
  }
}
const receiptsMode = (s) => (s.receipts === "read" ? "read" : "delivered");
function receiptsMenu(s, x, y) {
  const now = receiptsMode(s);
  const pick = (k) => {
    if (k === now || !canManageServer(s, s.me)) return;
    sendMeta(s, { k: "server-setting", key: "receipts", value: k })
      .then(() => toast("Message receipts: " + RECEIPTS[k]))
      .catch(() => toast("Couldn't change the setting"));
  };
  openMenu(x, y, [
    { title: "Message receipts" },
    { label: RECEIPTS.delivered + ": ✓✓ when it reached someone", icon: now === "delivered" ? "✓" : "", run: () => pick("delivered") },
    { label: RECEIPTS.read + ": also who read it", icon: now === "read" ? "✓" : "", run: () => pick("read") },
  ]);
}

// ---- optimistic sending
// where: {chId} for a channel or {t: thread}; attach: files from the composer (uploaded here)
function sendOptimistic(s, where, payload, attach = []) {
  const t = where.t || null;
  const box = t ? t.box : boxFor(s, where.chId);
  const cn = rand(9);
  payload.cn = cn;
  const m = {
    id: "local:" + cn, local: true, cn, state: "sending", error: "", at: new Date().toISOString(),
    s: s.me, n: S.name || "someone", t: payload.t || "", files: [], re: payload.re || null,
    edited: false, deleted: false, reacts: null, es: PACK_KEYS.has(S.emoji) ? S.emoji : "native",
    sl: payload.sl === true, im: payload.im === true, th: t ? t.id : undefined,
    upNames: attach.map((a) => a.name), send: { where, payload, attach },
  };
  if (!box.local) box.local = new Map();
  box.local.set(cn, m);
  box.rows.push(m); // at the bottom, whatever the clocks say; it's re-sorted when the real row arrives
  box.byId.set(m.id, m);
  drawLocal(s, m, true);
  return deliverLocal(s, m);
}
async function deliverLocal(s, m) {
  const { where, payload, attach } = m.send;
  try {
    if (DEMO && store.get("hive-demo-fail-once")) { store.del("hive-demo-fail-once"); throw new Error("Simulated failure (hive-demo-fail-once)"); }
    if (attach.length && !payload.f) {
      try { payload.f = await uploadAttachments(s, s.channels.get(where.t ? where.t.chId : where.chId) || {}, attach); }
      catch (e) {
        const msg = String(e && (e.message || e.error) || e);
        throw new Error(/bucket/i.test(msg) ? "Image uploads aren't set up yet: run setup-storage.sql in Supabase" : "Upload failed: " + msg);
      }
    }
    if (where.t) await sendThreadEvent(s, where.t, payload); else await sendEvent(s, where.chId, payload);
  } catch (e) {
    console.error(e);
    if (!m.local) return; // the row got in after all
    m.state = "failed";
    m.error = String(e && (e.message || e.error) || e || "error").slice(0, 300);
    drawLocal(s, m, false);
    if (/upload|set up/i.test(m.error)) toast(m.error);
  }
}
function localBox(s, m) {
  if (m.th) { const t = s.thr && s.thr.byId.get(m.th); return t ? t.box : null; }
  return m.send ? boxFor(s, m.send.where.chId) : null;
}
function drawLocal(s, m, fresh) {
  if (m.th) {
    const t = curThread();
    if (t && t.id === m.th && T.s === s) { if (fresh) renderThreadMessage(s, t, m); else scheduleThreadRender(); }
  } else if (S.current === s.id && m.send && s.current === m.send.where.chId) {
    if (fresh) renderMessage(s, s.current, m); else scheduleRender();
  }
}
function retryLocal(s, m) {
  if (!m.local || m.state !== "failed") return;
  m.state = "sending"; m.error = "";
  drawLocal(s, m, false);
  deliverLocal(s, m);
}
function dropLocal(s, m) {
  const box = localBox(s, m);
  if (!box || !m.local) return;
  if (box.local) box.local.delete(m.cn);
  const i = box.rows.indexOf(m);
  if (i >= 0) box.rows.splice(i, 1);
  box.byId.delete(m.id);
  drawLocal(s, m, false);
}
// handleRow's hook: the row is my message that is already showing locally → swap it in place
function adoptLocal(s, box, msg, cn) {
  const m = typeof cn === "string" && box.local ? box.local.get(cn) : null;
  if (!m || msg.s !== s.me) return false;
  box.local.delete(cn);
  const oldId = m.id, hadFiles = m.upNames.length > 0 || msg.files.length > 0;
  box.byId.delete(oldId);
  const i = box.rows.indexOf(m);
  if (i >= 0) box.rows.splice(i, 1);
  Object.assign(m, msg, { local: false, state: "", error: "", upNames: null, send: null });
  insertSorted(box.rows, m);
  box.byId.set(m.id, m);
  const fx = box.pendingFx.get(m.id);
  if (fx) { box.pendingFx.delete(m.id); for (const f of fx) applyFx(m, f); }
  const log = m.th ? $("threadLog") : $("log");
  const el = log.querySelector(`.msg[data-id="${CSS.escape(oldId)}"]`);
  if (!el) return true;
  if (hadFiles || fx || box.rows[box.rows.length - 1] !== m) { if (m.th) scheduleThreadRender(); else scheduleRender(); return true; }
  // text only and still the last one: same element, no redraw
  el.dataset.id = m.id;
  el.classList.remove("pending", "failed");
  for (const x of el.querySelectorAll(".local-status, .local-files")) x.remove();
  const acts = el.querySelector(".actions");
  if (acts) acts.hidden = false;
  markDelivery(s, box, log);
  return true;
}
// appendMessage's hook for a local message
function localDecorate(s, m, row, body, acts) {
  row.classList.add(m.state === "failed" ? "failed" : "pending");
  acts.hidden = true;
  if (m.upNames && m.upNames.length) {
    const u = document.createElement("div"); u.className = "local-files";
    u.textContent = (m.state === "failed" ? "📎 " : "⏫ Uploading… ") + m.upNames.join(", ");
    body.append(u);
  }
  if (m.state !== "failed") return;
  const st = document.createElement("div"); st.className = "local-status";
  const why = document.createElement("span"); why.textContent = "Couldn't send"; why.title = m.error || "";
  const btn = (label, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "link-btn"; b.textContent = label; b.onclick = (e) => { e.stopPropagation(); fn(); }; return b; };
  st.append(why, " · ", btn("Retry", () => retryLocal(s, m)), " · ", btn("Delete", () => dropLocal(s, m)));
  body.append(st);
}
function localMenu(s, m, x, y) {
  openMenu(x, y, [
    { title: m.state === "failed" ? "Couldn't send" : "Sending…" },
    m.state === "failed" && { label: "Retry", icon: "↻", run: () => retryLocal(s, m) },
    m.t && { label: "Copy text", icon: "⧉", run: () => copy(m.t, "Message copied") },
    m.state === "failed" && { label: "Delete", icon: "🗑", danger: true, run: () => dropLocal(s, m) },
  ]);
}

// ---- the status line on my own last message
function lastMine(s, box) {
  for (let i = box.rows.length - 1; i >= 0; i--) { const r = box.rows[i]; if (r.s === s.me && !r.local && !r.deleted) return r; }
  return null;
}
function deliveryOf(s, box, m) {
  const got = receipts.get(m.id);
  if (got && receiptsMode(s) === "read") {
    const readers = [...got.values()].filter((r) => r.read).map((r) => r.n);
    if (readers.length) return { kind: "read", text: readers.length === 1 ? "✓✓ Read by " + readers[0] : `✓✓ Read by ${readers.length}`, title: "Read by " + readers.join(", ") };
  }
  if (got && got.size) return { kind: "delivered", text: "✓✓ Delivered", title: "Received by " + [...got.values()].map((r) => r.n).join(", ") };
  // after a reload the acks are gone; someone answering after it means it reached them
  for (let j = box.rows.indexOf(m) + 1; j > 0 && j < box.rows.length; j++) if (box.rows[j].s !== s.me && !box.rows[j].local) return { kind: "delivered", text: "✓✓ Delivered", title: "Someone has posted since" };
  return { kind: "sent", text: "✓ Sent", title: "Saved on the server. Nobody else's app has picked it up yet" };
}
// only: called from appendMessage for message `only`; does nothing unless that's my last one
function markDelivery(s, box, log, only) {
  const m = lastMine(s, box);
  if (only && only !== m) return;
  for (const el of log.querySelectorAll(".dstat")) el.remove();
  if (!m) return;
  const body = log.querySelector(`.msg[data-id="${CSS.escape(m.id)}"] > .body`);
  if (!body) return;
  const st = deliveryOf(s, box, m);
  const d = document.createElement("div");
  d.className = "dstat " + st.kind; d.textContent = st.text; d.title = st.title;
  body.append(d);
}
function refreshDelivery() {
  const s = cur();
  if (!s) return;
  if (s.current) markDelivery(s, boxFor(s, s.current), $("log"));
  const t = curThread();
  if (t && T.s === s) markDelivery(s, t.box, $("threadLog"));
}

// ---- acks
function queueAck(s, id, kind) {
  if (!s.conn || !s.conn.ack) return;
  if (kind === "read" && receiptsMode(s) !== "read") return; // privacy: no read acks unless the server is set to it
  let q = ackQ.get(s.id);
  if (!q) { q = { delivered: new Set(), read: new Set(), timer: 0 }; ackQ.set(s.id, q); }
  q[kind].add(String(id));
  if (!q.timer) q.timer = setTimeout(() => flushAcks(s), 1500);
}
async function flushAcks(s) {
  const q = ackQ.get(s.id);
  ackQ.delete(s.id);
  if (!q || S.servers.get(s.id) !== s) return;
  for (const k of ["delivered", "read"]) {
    if (!q[k].size || (k === "read" && receiptsMode(s) !== "read")) continue;
    try {
      const { iv, ct } = await seal(s.key, "ack:" + s.id, { k, s: s.me, n: S.name || "someone", ids: [...q[k]].slice(-200) });
      s.conn.ack(iv, ct);
    } catch (e) { console.error(e); }
  }
}
async function onAck(s, p) {
  let a;
  try { a = await unseal(s.key, "ack:" + s.id, p.iv, p.ct); } catch { return; }
  if (!a || typeof a.s !== "string" || a.s === s.me || !Array.isArray(a.ids)) return;
  const read = a.k === "read";
  for (const raw of a.ids.slice(0, 200)) {
    if (typeof raw !== "string" && typeof raw !== "number") continue;
    const id = String(raw);
    let got = receipts.get(id);
    if (!got) { got = new Map(); receipts.set(id, got); }
    const prev = got.get(a.s);
    got.set(a.s, { n: clean(a.n, 30) || "someone", read: read || !!(prev && prev.read) });
  }
  while (receipts.size > 5000) receipts.delete(receipts.keys().next().value);
  refreshDelivery();
}
// Read acks ("read" servers only): messages from others that are on screen in a visible, focused tab.
function scanReads() {
  if (document.hidden || !document.hasFocus()) return;
  const s = cur();
  if (!s || receiptsMode(s) !== "read") return;
  const scan = (log, box) => {
    const r = log.getBoundingClientRect();
    if (log.hidden || !r.height) return;
    for (const el of log.querySelectorAll(".msg")) {
      const e = el.getBoundingClientRect();
      if (e.bottom < r.top || e.top > r.bottom) continue;
      const m = box.byId.get(el.dataset.id);
      if (!m || m.local || m.s === s.me || readSent.has(m.id)) continue;
      readSent.add(m.id);
      queueAck(s, m.id, "read");
    }
  };
  const t = curThread();
  const paneOpen = t && T.s === s && !$("threadPane").hidden;
  if (s.current && !(paneOpen && phoneLayout())) scan($("log"), boxFor(s, s.current)); // on a phone the panel covers the chat
  if (paneOpen) scan($("threadLog"), t.box);
  if (readSent.size > 10000) readSent.clear();
}
function wireReceipts() {
  let timer = 0;
  const soon = () => { clearTimeout(timer); timer = setTimeout(scanReads, 400); };
  $("log").addEventListener("scroll", soon, { passive: true });
  $("threadLog").addEventListener("scroll", soon, { passive: true });
  window.addEventListener("focus", soon);
  document.addEventListener("visibilitychange", soon);
  setInterval(scanReads, 2000); // picks up new messages and channel switches
}

// demo mode only: a handle for poking at the state from the console / tests
if (DEMO) window.hiveGov = { S, ID, P, can, iCan, permsIn, authAt, signEvent, sendMeta, canon, openServerSettings, enqueue, handleRow, seal, rawMeta, legacyServer };
if (DEMO) window.hiveTest = { S, T, thr, shouldNotify, channelMode, canCloseThread, canRenameThread, canManageChannel, receipts, receiptsMode, scanReads };

// demo only: what an old client sends (unsigned), to test legacy servers and claims
async function rawMeta(s, obj) {
  const { iv, ct } = await seal(s.key, s.metaRoom, { ...obj, by: s.lme, n: S.name });
  const row = await s.conn.send(s.metaRoom, iv, ct);
  await enqueue(s, () => handleRow(s, row, false));
  return row;
}
async function legacyServer(name) {
  const s = await addServer(rand(32), name);
  await rawMeta(s, { k: "server", name });
  await rawMeta(s, { k: "channel", id: rand(12), name: "general" });
  await openServer(s.id);
  return inviteUrl(s.secret);
}

// ---------- boot ----------
async function main() {
  renderMe();
  if (!window.crypto || !crypto.subtle) {
    $("welcome").hidden = false;
    $("welcome").querySelector("p").textContent = "This browser can't do the encryption. Open the page over https in a recent browser.";
    $("welcome").querySelector(".row").hidden = true;
    return;
  }
  await loadIdentity(); // my signing key: servers need it

  if ("serviceWorker" in navigator && isSecureContext) {
    navigator.serviceWorker.register("sw.js").then((r) => { S.swReg = r; }).catch(() => {});
    navigator.serviceWorker.addEventListener("message", (e) => {
      const d = e.data || {};
      if (d.open && d.open.server) openServer(d.open.server, d.open.channel).then(() => { if (d.open.thread) openThreadIn(d.open.server, d.open.thread); });
    });
  }
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); S.installPrompt = e; $("install").hidden = false; });
  $("install").onclick = async () => {
    if (!S.installPrompt) return;
    S.installPrompt.prompt();
    await S.installPrompt.userChoice.catch(() => {});
    S.installPrompt = null; $("install").hidden = true;
  };

  // wire up UI
  wireMenus();
  $("addServer").onclick = () => { const r = $("addServer").getBoundingClientRect(); addMenu(r.right + 8, r.top); };
  $("welcomeCreate").onclick = createFlow;
  $("welcomeJoin").onclick = joinFlow;
  $("serverMenu").onclick = () => { const s = cur(); if (!s) return; const r = $("serverMenu").getBoundingClientRect(); serverMenuAt(s, r.left + 8, r.bottom); };
  $("addChannel").onclick = () => { const s = cur(); if (!s) return; const r = $("addChannel").getBoundingClientRect(); newChannelMenu(s, r.left, r.bottom + 4); };
  wireSideDrag();
  $("invite").onclick = () => { const s = cur(); if (s) copy(inviteUrl(s.secret), "Invite link copied. Anyone with it can join, share it privately"); };
  $("bell").onclick = askNotify;
  $("editMe").onclick = () => { const r = $("editMe").getBoundingClientRect(); settingsMenu(r.left, r.top - 8); };
  $("meText").onclick = () => { const r = $("meText").getBoundingClientRect(); settingsMenu(r.left, r.top - 8); };
  $("composeBarCancel").onclick = () => { cancelCompose(); $("text").focus(); };
  $("searchBtn").onclick = searchFlow;
  $("pinsBtn").onclick = pinsMenu;
  $("claimBtn").onclick = () => { const s = cur(); if (s) claimFlow(s); };
  $("claimLater").onclick = () => { const s = cur(); if (s) { store.set("hive-claim-later-" + s.id, "1"); renderHead(); toast("You can still claim it in Server settings"); } };
  $("jump").onclick = () => { const log = $("log"); log.scrollTop = log.scrollHeight; S.jumpNew = 0; jumpState(); };
  $("log").addEventListener("scroll", () => jumpState(), { passive: true });
  $("attachBtn").onclick = () => $("fileInput").click();
  $("fileInput").onchange = () => { addFiles([...$("fileInput").files]); $("fileInput").value = ""; };
  $("gifBtn").onclick = () => { S.gifThread = false; openGifs(); };
  // clicks outside close the GIF panel, but not clicks in a dialog it opened (sign in)
  document.addEventListener("pointerdown", (e) => { const p = $("gifPanel"); if (p && !p.contains(e.target) && e.target !== $("gifBtn") && e.target !== $("tGifBtn") && !(e.target.closest && e.target.closest("dialog"))) closeGifs(); }, true);
  $("emojiBtn").onclick = () => {
    const r = $("emojiBtn").getBoundingClientRect();
    openEmojiPicker(r.left, r.top - 8, { title: "Emoji", keep: true, pick: (e) => insertAtCaret(e) });
  };
  applyTheme();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  document.addEventListener("pointerdown", unlockAudio, { once: true, capture: true });
  document.addEventListener("keydown", unlockAudio, { once: true, capture: true });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("viewer")) { e.preventDefault(); closeViewer(); } });

  // paste screenshots / files, anywhere except other text boxes
  window.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData ? e.clipboardData.files : [])];
    if (!files.length || !curChannel() || $("composer").hidden) return;
    const t = e.target;
    if (t && t.closest && t.closest("#threadPane")) { if (curThread() && !$("tComposer").hidden) { e.preventDefault(); addFiles(files, true); } return; }
    if (t && t.closest && t.closest("input, dialog")) return;
    e.preventDefault();
    addFiles(files);
  });
  // drag and drop
  const main = $("main");
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  main.addEventListener("dragenter", (e) => { if (!hasFiles(e) || !curChannel()) return; e.preventDefault(); dragDepth++; $("drop").hidden = false; });
  main.addEventListener("dragover", (e) => { if (hasFiles(e) && curChannel()) e.preventDefault(); });
  main.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("drop").hidden = true; } });
  main.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; $("drop").hidden = true;
    addFiles([...e.dataTransfer.files]);
  });
  const app = $("app");
  if (store.get("hive-members") === "0") app.classList.add("no-members");
  wireSideLayout();
  wireThreads();
  wireReceipts();
  $("toggleMembers").onclick = () => {
    if (matchMedia("(max-width: 1000px)").matches) app.classList.toggle("show-members");
    else { app.classList.toggle("no-members"); store.set("hive-members", app.classList.contains("no-members") ? "0" : "1"); applyPaneWidths(); }
  };
  $("openSide").onclick = toggleSide; // desktop: collapse/expand the channel list; phone: the drawer
  $("scrim").onclick = () => { app.classList.remove("show-side", "show-members"); updateSideBtn(); };

  const ta = $("text");
  const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 180) + "px"; };
  ta.addEventListener("input", (ev) => { shortcodeTyped(ev); grow(); updateMention(); updateEmojiSug(); ta.closest(".input-box").classList.toggle("silent", SILENT_RE.test(ta.value)); ta.closest(".input-box").classList.toggle("important", IMPORTANT_RE.test(ta.value)); if (ta.value.trim() && !(S.compose && S.compose.mode === "edit")) sendTyping(); });
  ta.addEventListener("click", () => { updateMention(); updateEmojiSug(); });
  ta.addEventListener("blur", () => setTimeout(() => { $("mentionPop").hidden = true; $("emojiPop").hidden = true; }, 150));
  ta.addEventListener("keydown", (e) => {
    const pop = !$("mentionPop").hidden && mention.list.length;
    const epop = !pop && !$("emojiPop").hidden && emojiSug.list.length;
    if (pop && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      mention.sel = (mention.sel + (e.key === "ArrowDown" ? 1 : -1) + mention.list.length) % mention.list.length;
      updateMention();
    }
    else if (pop && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) { e.preventDefault(); acceptMention(); }
    else if (pop && e.key === "Escape") { e.preventDefault(); $("mentionPop").hidden = true; mention.list = []; }
    else if (epop && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      emojiSug.sel = (emojiSug.sel + (e.key === "ArrowDown" ? 1 : -1) + emojiSug.list.length) % emojiSug.list.length;
      updateEmojiSug();
    }
    else if (epop && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) { e.preventDefault(); acceptEmojiSug(); }
    else if (epop && e.key === "Escape") { e.preventDefault(); closeEmojiSug(); }
    else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); }
    else if (e.key === "Escape") { if (cancelCompose()) e.preventDefault(); else if (S.attach.length) { e.preventDefault(); clearAttach(); } }
    else if (e.key === "ArrowUp" && !ta.value) {
      const s = cur();
      if (!s || !s.current) return;
      const rows = boxFor(s, s.current).rows;
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].s === s.me && !rows[i].deleted && !rows[i].local) { e.preventDefault(); startEdit(rows[i]); break; }
    }
  });
  let sending = false;
  $("composer").onsubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    // :codes: still in the text (typed before the names had loaded, or pasted) become emoji too
    if (!shortcodes && /:[a-z0-9_+-]+:/i.test(ta.value) && shortcodesWanted()) { sending = true; await loadShortcodes().catch(() => {}); sending = false; }
    const text = replaceShortcodes(ta.value).trim();
    const editing = S.compose && S.compose.mode === "edit";
    if (sending || (!text && (editing || !S.attach.length))) return;
    if (text.length > MAX_LEN) return toast(`Max ${MAX_LEN} characters`);
    if (!(await ensureName())) return;
    sending = true;
    const btn = $("composer").querySelector(".send");
    btn.disabled = true;
    if (S.attach.length && !editing) btn.classList.add("busy");
    try { await submitComposer(text); ta.value = ""; grow(); lastTyping = 0; ta.closest(".input-box").classList.remove("silent", "important"); }
    catch (err) { console.error(err); toast(/upload|set up|too many messages/i.test(err.message || "") ? err.message : "Couldn't send, check your connection"); }
    finally { sending = false; btn.disabled = false; btn.classList.remove("busy"); ta.focus(); }
  };

  const back = () => {
    if (document.hidden) return;
    const s = cur();
    if (!away() && s && s.current) {
      if (s.unread.has(s.current)) { s.unread.delete(s.current); renderRail(); renderSide(); }
      markSeen(s, s.current);
    }
    updateTitle();
    for (const sv of S.servers.values()) catchUp(sv);
  };
  document.addEventListener("visibilitychange", () => { for (const sv of S.servers.values()) trackMe(sv); });
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  window.addEventListener("online", back);
  window.addEventListener("hashchange", () => {
    const sec = secretFrom(location.hash);
    const s = cur();
    if (!sec) return;
    if (s && s.secret === sec) clearHash();
    else { const known = [...S.servers.values()].find((x) => x.secret === sec); if (known) openServer(known.id); else joinSecret(sec); }
  });

  accountBoot(); // checks the saved sign-in and loads GIF favorites, in the background

  // load saved servers
  const saved = store.json("hive-servers", []);
  renderAll();
  await Promise.all(saved.map((x) => addServer(x.secret, x.name).catch((e) => console.error(e))));
  const want = saved.map((x) => x.secret);
  S.order.sort((a, b) => want.indexOf(S.servers.get(a).secret) - want.indexOf(S.servers.get(b).secret));
  saveServers();

  const hashSecret = location.hash.length > 1 ? secretFrom(location.hash) : null;
  if (location.hash.length > 1 && !hashSecret) toast("That invite link is incomplete");
  if (hashSecret) {
    const known = [...S.servers.values()].find((s) => s.secret === hashSecret);
    if (known) await openServer(known.id);
    else await joinSecret(hashSecret);
  } else {
    const last = store.get("hive-last");
    if (last && S.servers.has(last)) await openServer(last);
    else if (S.order.length) await openServer(S.order[0]);
    else renderAll();
  }
}

main();
})();
