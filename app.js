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
  $("composer").append(panel);
  applySize();
  if (providers.length && on.size) input.focus();
  gifFavs.load(); // pick up favorites added on another device
}
async function sendGif(url) {
  const s = cur();
  if (!s || !s.current || !GIF_HOST.test(url)) return;
  if (!(await ensureName())) return;
  try {
    const payload = { k: "msg", t: url };
    if (S.compose && S.compose.mode === "reply") payload.re = S.compose.id;
    await sendEvent(s, s.current, payload);
    setCompose(null);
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
  S.servers.set(s.id, s);
  S.order.push(s.id);
  saveServers();

  const handlers = {
    row: (row) => enqueue(s, () => handleRow(s, row, true)),
    presence: (list) => onPresence(s, list),
    typing: (p) => onTyping(s, p),
    status: (st) => { s.status = st; if (st === "SUBSCRIBED") catchUp(s); renderStatus(); },
  };
  s.conn = DEMO ? demoConn(s.id, me, handlers) : supabaseConn(s.id, me, handlers);
  trackMe(s);

  // the WHOLE settings log, oldest id first: a window of the newest rows could be pushed out by junk
  try { await readMeta(s, false); }
  catch (e) { console.error(e); toast("Couldn't load server " + s.name); }
  s.ready = true;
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
  await sendMeta(s, { k: "server", name });
  await sendMeta(s, { k: "channel", id: rand(12), name: "general" });
  await openServer(s.id);
  copy(inviteUrl(s.secret), "Server made. Invite link copied, send it to your friends");
}

function leaveServer(s) {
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
  const payload = { ...obj, by: s.me, n: S.name };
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
    if (f.s !== msg.s || f.t == null) return;
    if (!msg.editAt || f.at >= msg.editAt) { msg.t = f.t; msg.edited = true; msg.editAt = f.at; }
  } else if (f.k === "del") {
    if (f.s === msg.s) msg.deleted = true;
  } else if (f.k === "react") {
    if (!f.e) return;
    if (!msg.reacts) msg.reacts = new Map();
    const who = msg.reacts.get(f.e) || new Map();
    if (f.on) who.set(f.s, f.n); else who.delete(f.s);
    if (who.size) msg.reacts.set(f.e, who); else msg.reacts.delete(f.e);
  }
}

async function handleRow(s, row, live) {
  if (row.room === s.metaRoom) {
    const id = String(row.id);
    if (s.metaSeen.has(id)) return;
    s.metaSeen.add(id);
    let m;
    try { m = await unseal(s.key, s.metaRoom, row.iv, row.ct); } catch { return; }
    await applyMeta(s, m);
    if (s.ready) {
      renderRail();
      if (S.current === s.id) {
        const before = s.current;
        pickChannel(s);
        renderSide(); renderHead();
        if (s.current !== before) { if (s.current) openChannel(s, s.current); else renderLog(); }
      }
    }
    return;
  }

  const chId = s.rooms.get(row.room);
  if (!chId) { // channel not known yet, keep it for when it shows up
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
    insertSorted(box.rows, msg);
    box.byId.set(id, msg);
    const fx = box.pendingFx.get(id);
    if (fx) { box.pendingFx.delete(id); for (const f of fx) applyFx(msg, f); }

    const mine = msg.s === s.me;
    if (viewing && !box.batch) renderMessage(s, chId, msg);
    if (live && !mine) {
      s.typing.delete(msg.s);
      renderTyping();
      if (!viewing || away()) {
        s.unread.set(chId, (s.unread.get(chId) || 0) + 1);
        renderRail(); if (S.current === s.id) renderSide();
        updateTitle();
        const mention = mentionsMe(msg.t);
        // mute silences everything (mentions too) except /important; /silent never notifies
        if (!msg.sl && (msg.im || (!muted.server(s.id) && !muted.channel(chId)))) { notify(s, chId, msg); ding(); }
      } else if (viewing) markSeen(s, chId);
      if (viewing && !box.batch) bumpJump();
    }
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
function mentionsMe(text) {
  const t = String(text || "");
  if (EVERYONE_RE.test(t)) return true;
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
async function notify(s, chId, msg) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const c = s.channels.get(chId);
  const title = `${msg.n} · #${c ? c.name : "?"} (${s.name})`;
  const opts = {
    body: snippet(msg, 180),
    tag: "hive-" + chId, renotify: true, icon: "icon-192.png",
    data: { server: s.id, channel: chId },
  };
  try { if (S.swReg) { await S.swReg.showNotification(title, opts); return; } } catch {}
  try {
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); openServer(s.id, chId); n.close(); };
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

async function addFiles(list) {
  if (!curChannel()) return;
  for (const original of list) {
    if (S.attach.length >= MAX_FILES) { toast(`Max ${MAX_FILES} files per message`); break; }
    let f = original;
    try { f = await shrinkImage(original); } catch {}
    if (f.size > MAX_FILE) { toast(`${original.name || "That file"} is over 10 MB`); continue; }
    if (!f.size) continue;
    const a = { file: f, name: clean(f.name, 120) || (IMG_TYPES.has(f.type) ? "image.png" : "file"), type: f.type || "application/octet-stream", size: f.size, url: null, w: 0, h: 0 };
    if (IMG_TYPES.has(a.type)) {
      a.url = URL.createObjectURL(f);
      try { const bmp = await createImageBitmap(f); a.w = bmp.width; a.h = bmp.height; bmp.close(); } catch {}
    }
    S.attach.push(a);
  }
  renderTray();
  $("text").focus();
}
function clearAttach() {
  for (const a of S.attach) if (a.url) URL.revokeObjectURL(a.url);
  S.attach = [];
  renderTray();
}
function renderTray() {
  const tray = $("tray");
  tray.textContent = "";
  tray.hidden = !S.attach.length;
  S.attach.forEach((a, i) => {
    const item = document.createElement("div"); item.className = "tray-item";
    if (a.url) { const img = document.createElement("img"); img.src = a.url; img.alt = a.name; item.append(img); }
    else { const ico = document.createElement("div"); ico.className = "tray-ico"; ico.textContent = "📄"; item.append(ico); }
    const nm = document.createElement("div"); nm.className = "tray-name"; nm.textContent = a.name; nm.title = `${a.name} · ${fmtSize(a.size)}`;
    const x = document.createElement("button"); x.className = "tray-x"; x.textContent = "✕"; x.title = "Remove"; x.setAttribute("aria-label", "Remove " + a.name);
    x.onclick = () => { if (a.url) URL.revokeObjectURL(a.url); S.attach.splice(i, 1); renderTray(); };
    item.append(nm, x);
    tray.append(item);
  });
}
async function uploadAttachments(s, c) {
  const out = [];
  for (const a of S.attach) {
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
function insertAtCaret(text) {
  const ta = $("text");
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
  $("addChannel").hidden = !s;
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
    if (!li || e.target.closest("button") || !cur()) return;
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
    touch = li && !e.target.closest("button") ? { x: e.touches[0].clientX, y: e.touches[0].clientY, li } : null;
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

function appendMessage(s, box, m) {
  if (m.deleted) return;
  const log = $("log");
  const when = new Date(m.at);
  const prev = log._last;
  if (!prev || new Date(prev.at).toDateString() !== when.toDateString()) {
    const d = document.createElement("div"); d.className = "day"; d.textContent = fmtDay(when);
    log.append(d);
    log._last = null;
  }
  const mine = m.s === s.me;
  let newLine = false;
  if (!log._markerDone && S.marker && S.marker.chId === s.current && S.marker.at && m.at > S.marker.at && !mine) {
    const nl = document.createElement("div"); nl.className = "new-line"; nl.innerHTML = "<span>new</span>";
    log.append(nl);
    log._markerDone = true;
    newLine = true;
  }
  const cont = !newLine && !m.re && log._last && log._last.s === m.s && log._last.n === m.n && when - new Date(log._last.at) < GROUP_MS;
  const row = document.createElement("div");
  row.className = "msg" + (cont ? " cont" : " first") + (mine ? " mine" : "") + (!mine && mentionsMe(m.t) ? " mention" : "");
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
    rl.onclick = () => jumpTo(m.re);
    body.append(rl);
  }
  if (!cont) {
    const meta = document.createElement("div"); meta.className = "meta";
    const who = document.createElement("span"); who.className = "who"; who.textContent = m.n;
    who.onclick = () => insertMention(m.n);
    meta.append(who);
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

  const acts = document.createElement("div"); acts.className = "actions";
  const mk = (label, title, fn) => { const b = document.createElement("button"); b.textContent = label; b.title = title; b.setAttribute("aria-label", title); b.onclick = (e) => { e.stopPropagation(); fn(b); }; acts.append(b); };
  mk("😀", "React", (b) => { const r = b.getBoundingClientRect(); emojiMenu(s, m, r.left, r.bottom + 4); });
  mk("↩", "Reply", () => startReply(m));
  if (mine && m.t) mk("✎", "Edit", () => startEdit(m));
  mk("⋯", "More", (b) => { const r = b.getBoundingClientRect(); messageMenu(s, m, r.left, r.bottom + 4); });

  row.append(gutter, body, acts);
  emojify(body); // names, reactions etc.: my style (parts with data-es are already done)
  log.append(row);
  log._last = m;
}

function renderMessage(s, chId, m) {
  const log = $("log");
  const rows = boxFor(s, chId).rows;
  if (rows[rows.length - 1] !== m || m.re) { scheduleRender(); return; }
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 150;
  appendMessage(s, boxFor(s, chId), m);
  if (near || m.s === s.me) log.scrollTop = log.scrollHeight;
}

function jumpTo(id) {
  const el = $("log").querySelector(`.msg[data-id="${CSS.escape(id)}"]`);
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
  for (const m of list) {
    const li = document.createElement("li");
    li.dataset.member = m.s;
    li.dataset.name = m.n;
    if (m.idle) { li.className = "idle"; li.title = "Away"; }
    const av = document.createElement("div"); av.className = "avatar sm"; av.textContent = initials(m.n); av.style.background = colorFor(m.s);
    const n = document.createElement("span"); n.className = "name"; n.textContent = m.n;
    li.append(av, n);
    if (m.s === s.me) { const y = document.createElement("span"); y.className = "you"; y.textContent = "(you)"; li.append(y); }
    ul.append(li);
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
function ask({ title, hint = "", value = "", placeholder = "", ok = "OK", max = 60, check = null }) {
  return new Promise((resolve) => {
    const dlg = $("dlgInput"), f = $("dlgInputField");
    $("dlgInputTitle").textContent = title;
    $("dlgInputHint").textContent = hint;
    $("dlgInputHint").hidden = !hint;
    $("dlgInputOk").textContent = ok;
    $("dlgInputCheckRow").hidden = !check;
    $("dlgInputCheck").checked = false;
    if (check) $("dlgInputCheckText").textContent = check;
    f.value = value; f.placeholder = placeholder; f.maxLength = max;
    // Resolve straight from the buttons: the dialog's own close event can lag behind.
    let done = false;
    const finish = (v) => {
      if (done) return; done = true; if (dlg.open) dlg.close();
      resolve(v === null ? null : check ? { value: v, checked: $("dlgInputCheck").checked } : v);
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
  document.body.append(m);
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
  const mine = m.s === s.me;
  const owner = $("log").querySelector(`.msg[data-id="${CSS.escape(m.id)}"]`);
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
    mine && m.t && { label: "Edit message", icon: "✎", run: () => startEdit(m) },
    m.t && { label: "Copy text", icon: "⧉", run: () => copy(m.t, "Message copied") },
    { label: boxFor(s, s.current).pins.has(m.id) ? "Unpin message" : "Pin message", icon: "📌", run: () => togglePin(s, m) },
    ...(m.files || []).map((f) => ({ label: `Save ${f.name}`, icon: "⤓", run: () => downloadFile(s, f) })),
    ...favItems,
    link &&{ label: "Copy link", icon: "🔗", run: () => copy(link, "Link copied") },
    link && { label: "Open link", icon: "↗", run: () => window.open(link, "_blank", "noopener,noreferrer") },
    !mine && { label: `Mention ${m.n}`, icon: "@", run: () => insertMention(m.n) },
    { label: "Mark unread from here", icon: "●", run: () => markUnreadFrom(s, m) },
    mine && "-",
    mine && { label: "Delete message", icon: "🗑", danger: true, run: () => deleteMessage(s, m) },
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
  openMenu(x, y, [
    { title: (c.plain ? "🔓 " : "#") + c.name },
    s.unread.get(chId) && { label: "Mark as read", icon: "✓", run: () => markRead(s, chId) },
    { label: isMuted ? "Unmute channel" : "Mute channel", icon: isMuted ? "🔔" : "🔕", run: () => { const now = muted.toggle("c", chId); toast(now ? `#${c.name} muted (only /important messages still notify)` : `#${c.name} unmuted`); renderSide(); } },
    { label: "Copy channel name", icon: "⧉", run: () => copy("#" + c.name, "Copied") },
    c.plain && { label: "How Claude reads this", icon: "🤖", run: () => toast("Tell Claude to read the unencrypted Hive channel. It uses the public key from config.js") },
    "-",
    steps.up && { label: "Move up", icon: "↑", run: () => placeChannel(s, chId, steps.up) },
    steps.down && { label: "Move down", icon: "↓", run: () => placeChannel(s, chId, steps.down) },
    s.cats.size && { label: "Move to category…", icon: "▤", run: () => moveToCategoryMenu(s, chId, x, y) },
    { label: c.topic ? "Change topic" : "Set topic", icon: "💬", run: () => setTopic(s, chId) },
    { label: "Rename channel", icon: "✎", run: () => renameChannel(s, chId) },
    { label: "Delete channel", icon: "🗑", danger: true, run: () => deleteChannel(s, chId) },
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
  openMenu(x, y, [
    { title: c.name },
    { label: isClosed ? "Expand category" : "Collapse category", icon: isClosed ? "▸" : "▾", run: () => toggleCat(s, catId) },
    { label: "New channel here", icon: "+", run: () => addChannelFlow(s, false, catId) },
    { label: "New Claude channel here", icon: "🔓", run: () => addChannelFlow(s, true, catId) },
    "-",
    i > 0 && { label: "Move category up", icon: "↑", run: () => moveCategory(s, catId, -1) },
    i < s.catOrder.length - 1 && { label: "Move category down", icon: "↓", run: () => moveCategory(s, catId, 1) },
    { label: "Rename category", icon: "✎", run: () => renameCategory(s, catId) },
    { label: "Delete category", icon: "🗑", danger: true, run: () => deleteCategory(s, catId) },
  ], $("channelList").querySelector(`li[data-cat="${CSS.escape(catId)}"]`));
}

function newChannelMenu(s, x, y, catId = null) {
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
    { label: "Copy invite link", icon: "🔗", run: () => copy(inviteUrl(s.secret), "Invite link copied. Anyone with it can join, share it privately") },
    { label: "New channel", icon: "+", run: () => { if (S.current !== s.id) openServer(s.id); addChannelFlow(s); } },
    { label: "New category", icon: "▤", run: () => { if (S.current !== s.id) openServer(s.id); addCategoryFlow(s); } },
    { label: isMuted ? "Unmute server" : "Mute server", icon: isMuted ? "🔔" : "🔕", run: () => { const now = muted.toggle("s", s.id); toast(now ? `${s.name} muted (only /important messages still notify)` : `${s.name} unmuted`); renderRail(); } },
    { label: "Rename server", icon: "✎", run: () => renameServer(s) },
    "-",
    { label: "Leave server", icon: "⎋", danger: true, run: () => leaveFlow(s) },
  ]);
}

function memberMenu(s, member, x, y) {
  openMenu(x, y, [
    { title: member.n },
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
    const m = boxFor(s, s.current).byId.get(msgEl.dataset.id);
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
    iv = PLAIN_IV; ct = JSON.stringify(body);
  } else {
    ({ iv, ct } = await seal(s.key, c.room, body));
  }
  const row = await s.conn.send(c.room, iv, ct);
  await enqueue(s, () => handleRow(s, row, false));
}

async function react(s, m, e) {
  const who = m.reacts && m.reacts.get(e);
  const on = !(who && who.has(s.me));
  try { await sendEvent(s, s.current, { k: "react", ref: m.id, e, on }); }
  catch (err) { console.error(err); toast("Couldn't react"); }
}

async function deleteMessage(s, m) {
  if (!(await confirmBox({ title: "Delete message?", text: snippet(m, 140), ok: "Delete" }))) return;
  try { await sendEvent(s, s.current, { k: "del", ref: m.id }); if (S.compose && S.compose.id === m.id) setCompose(null); }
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

function insertMention(name) {
  const ta = $("text");
  if ($("composer").hidden) return;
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
  setCompose({ mode: "reply", id: m.id, n: m.n });
  $("text").focus();
}
function startEdit(m) {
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
  for (const s of S.servers.values()) trackMe(s);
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
    await openServer(s.id);
    if (!s.chOrder.length && s.name === "Server") toast("Joined, but this server looks empty. Is the link right?");
  } catch (e) { console.error(e); toast("Couldn't join that server"); }
}

async function renameServer(s) {
  const n = await ask({ title: "Rename server", value: s.name, ok: "Save" });
  if (n && clean(n, 60) && clean(n, 60) !== s.name) sendMeta(s, { k: "rename-server", name: clean(n, 60) }).catch(() => toast("Couldn't rename"));
}
async function leaveFlow(s) {
  if (await confirmBox({ title: `Leave ${s.name}?`, text: "You can only get back in with the invite link.", ok: "Leave" })) leaveServer(s);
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
  });
  if (r === null) return;
  const name = typeof r === "string" ? r : r.value;
  const isPlain = plain || (typeof r === "object" && r.checked);
  if (!clean(name, 40)) return;
  const id = rand(12);
  try {
    const meta = { k: "channel", id, name: channelSlug(name) };
    if (isPlain) meta.plain = true;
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
  if (S.attach.length) {
    try { payload.f = await uploadAttachments(s, s.channels.get(s.current)); }
    catch (e) {
      const msg = String(e && (e.message || e.error) || e);
      throw new Error(/bucket/i.test(msg) ? "Image uploads aren't set up yet: run setup-storage.sql in Supabase" : "Upload failed: " + msg);
    }
  }
  await sendEvent(s, s.current, payload);
  setCompose(null);
  clearAttach();
  S.marker = null;
  markSeen(s, s.current);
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

  if ("serviceWorker" in navigator && isSecureContext) {
    navigator.serviceWorker.register("sw.js").then((r) => { S.swReg = r; }).catch(() => {});
    navigator.serviceWorker.addEventListener("message", (e) => {
      const d = e.data || {};
      if (d.open && d.open.server) openServer(d.open.server, d.open.channel);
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
  $("jump").onclick = () => { const log = $("log"); log.scrollTop = log.scrollHeight; S.jumpNew = 0; jumpState(); };
  $("log").addEventListener("scroll", () => jumpState(), { passive: true });
  $("attachBtn").onclick = () => $("fileInput").click();
  $("fileInput").onchange = () => { addFiles([...$("fileInput").files]); $("fileInput").value = ""; };
  $("gifBtn").onclick = openGifs;
  // clicks outside close the GIF panel, but not clicks in a dialog it opened (sign in)
  document.addEventListener("pointerdown", (e) => { const p = $("gifPanel"); if (p && !p.contains(e.target) && e.target !== $("gifBtn") && !(e.target.closest && e.target.closest("dialog"))) closeGifs(); }, true);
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
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].s === s.me && !rows[i].deleted) { e.preventDefault(); startEdit(rows[i]); break; }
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
