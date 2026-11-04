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
const DEMO = !cfg.supabaseUrl || !cfg.supabaseAnonKey;
const MAX_LEN = 2000;
const HISTORY = 200;
const GROUP_MS = 5 * 60 * 1000;
const PLAIN_IV = "plaintext";
const QUICK = ["👍", "❤️", "😂", "😭", "🔥", "💀"];
const EMOJI = ["👍", "👎", "❤️", "😂", "😭", "🔥", "💀", "🥀", "🙏", "✌️", "😮", "😡", "🤔", "👀", "✅", "❌", "🎉", "💯", "🐝", "🍯", "😔", "🫩", "🧠", "🤫"];
const EMOJI_SET = new Set(EMOJI);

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
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
  json(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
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
// history(room, {since, before}) returns rows oldest first.
let sbClient = null;
function supabaseConn(serverId, me, h) {
  if (!sbClient) {
    sbClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  const sb = sbClient;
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
    async history(room, { since, before } = {}) {
      let q = sb.from("messages").select("id,room,iv,ct,created_at").eq("room", room)
        .order("created_at", { ascending: false }).limit(since ? 1000 : HISTORY);
      if (since) q = q.gt("created_at", since);
      if (before) q = q.lt("created_at", before);
      const { data, error } = await q;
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
    close() { sb.removeChannel(ch); },
  };
}

// Demo: same interface, but over BroadcastChannel + localStorage (tabs of one browser only).
function demoConn(serverId, me, h) {
  const rowsKey = "hive-demo-rows-" + serverId;
  const bc = new BroadcastChannel("hive-demo-" + serverId);
  const peers = new Map();
  let tracked = null;
  const load = () => store.json(rowsKey, []);
  const emitPresence = () => {
    const now = Date.now();
    for (const [k, p] of peers) if (now - p.at > 20000) peers.delete(k);
    const list = [...peers].map(([key, p]) => ({ key, iv: p.iv, ct: p.ct }));
    if (tracked) list.push({ key: me, ...tracked });
    h.presence(list);
  };
  const announce = () => { if (tracked) bc.postMessage({ type: "here", key: me, ...tracked }); };
  bc.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === "row") h.row(m.row);
    else if (m.type === "typing") h.typing(m.payload);
    else if (m.type === "here") { const fresh = !peers.has(m.key); peers.set(m.key, { iv: m.iv, ct: m.ct, at: Date.now() }); emitPresence(); if (fresh) announce(); }
    else if (m.type === "bye") { peers.delete(m.key); emitPresence(); }
  };
  const timer = setInterval(() => { announce(); emitPresence(); }, 8000);
  addEventListener("pagehide", () => bc.postMessage({ type: "bye", key: me }));
  setTimeout(() => h.status("SUBSCRIBED"), 30);
  return {
    async history(room, { since, before } = {}) {
      return load().filter((r) => r.room === room && (!since || r.created_at > since) && (!before || r.created_at < before)).slice(-HISTORY);
    },
    async send(room, iv, ct) {
      const row = { id: "d" + Date.now() + rand(4), room, iv, ct, created_at: new Date().toISOString() };
      const all = load(); all.push(row);
      store.set(rowsKey, JSON.stringify(all.slice(-3000)));
      bc.postMessage({ type: "row", row });
      return row;
    },
    track(iv, ct) { tracked = { iv, ct }; announce(); emitPresence(); },
    typing(iv, ct) { bc.postMessage({ type: "typing", payload: { iv, ct } }); },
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
};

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
    channels: new Map(), chOrder: [], rooms: new Map(), msgs: new Map(),
    status: "connecting", members: [], typing: new Map(), unread: new Map(),
    current: store.get("hive-chan-" + d.id), queue: Promise.resolve(), pending: new Map(),
    metaSeen: new Set(), metaLast: null, ready: false,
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

  try {
    const rows = await s.conn.history(s.metaRoom, {});
    for (const r of rows) await enqueue(s, () => handleRow(s, r, false));
  } catch (e) { console.error(e); toast("Couldn't load server " + s.name); }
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
  if (S.current === s.id) {
    S.current = null;
    history.replaceState(null, "", location.pathname);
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
    s.chOrder.push(m.id);
    s.rooms.set(room, m.id);
    const waiting = s.pending.get(room);
    if (waiting) { s.pending.delete(room); for (const r of waiting) await handleRow(s, r, true); }
  } else if (m.k === "rename-channel") {
    const c = s.channels.get(m.id);
    if (c) c.name = channelSlug(m.name);
  } else if (m.k === "delete-channel") {
    const c = s.channels.get(m.id);
    if (!c) return;
    s.channels.delete(m.id);
    s.chOrder = s.chOrder.filter((x) => x !== m.id);
    s.rooms.delete(c.room);
    s.unread.delete(m.id);
    if (s.current === m.id) s.current = null;
  }
}

// ---------- incoming rows ----------
function boxFor(s, chId) {
  let b = s.msgs.get(chId);
  if (!b) {
    b = { rows: [], byId: new Map(), seen: new Set(), pendingFx: new Map(), last: null, first: null, loaded: false, more: false, batch: false };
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
    if (!s.metaLast || row.created_at > s.metaLast) s.metaLast = row.created_at;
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
  if (!box.last || row.created_at > box.last) box.last = row.created_at;
  if (!box.first || row.created_at < box.first) box.first = row.created_at;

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
    if (typeof p.t !== "string" || !p.t.trim()) return;
    const msg = {
      id, at: row.created_at, s: String(p.s || ""), n: clean(p.n, 30) || "someone",
      t: p.t.slice(0, MAX_LEN), re: p.re ? String(p.re) : null, edited: false, deleted: false, reacts: null,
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
        if (mention || (!muted.server(s.id) && !muted.channel(chId))) notify(s, chId, msg);
      }
    }
    return;
  }

  if (kind === "edit" || kind === "del" || kind === "react") {
    const f = {
      k: kind, s: String(p.s || ""), n: clean(p.n, 30) || "someone", at: row.created_at,
      t: typeof p.t === "string" && p.t.trim() ? p.t.slice(0, MAX_LEN) : null,
      e: EMOJI_SET.has(p.e) ? p.e : null, on: p.on !== false,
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

function mentionsMe(text) {
  if (!S.name) return false;
  return text.toLowerCase().includes("@" + S.name.toLowerCase());
}

async function loadChannel(s, chId) {
  const box = boxFor(s, chId);
  if (box.loaded) return;
  box.loaded = true;
  const c = s.channels.get(chId);
  try {
    const rows = await s.conn.history(c.room, {});
    box.more = rows.length >= HISTORY;
    await enqueue(s, async () => { box.batch = true; for (const r of rows) await handleRow(s, r, false); box.batch = false; });
  } catch (e) { console.error(e); box.loaded = false; box.batch = false; toast("Couldn't load messages"); }
}

async function loadOlder(s, chId) {
  const box = boxFor(s, chId);
  const c = s.channels.get(chId);
  if (!c || !box.first) return;
  const log = $("log");
  const fromBottom = log.scrollHeight - log.scrollTop;
  try {
    const rows = await s.conn.history(c.room, { before: box.first });
    box.more = rows.length >= HISTORY;
    await enqueue(s, async () => { box.batch = true; for (const r of rows) await handleRow(s, r, false); box.batch = false; });
  } catch (e) { console.error(e); box.batch = false; toast("Couldn't load older messages"); return; }
  if (S.current === s.id && s.current === chId) {
    renderLog({ keep: false });
    log.scrollTop = log.scrollHeight - fromBottom;
  }
}

// Picks up anything missed while the socket was down (phones sleep a lot).
async function catchUp(s) {
  if (!s.ready || s.catching) return;
  s.catching = true;
  try {
    for (const r of await s.conn.history(s.metaRoom, { since: s.metaLast })) await enqueue(s, () => handleRow(s, r, true));
    for (const [chId, box] of s.msgs) {
      if (!box.loaded || !s.channels.has(chId)) continue;
      for (const r of await s.conn.history(s.channels.get(chId).room, { since: box.last })) await enqueue(s, () => handleRow(s, r, true));
    }
  } catch (e) { console.error(e); }
  finally { s.catching = false; }
}

// ---------- presence + typing ----------
async function trackMe(s) {
  const { iv, ct } = await seal(s.key, "presence:" + s.id, { n: S.name || "someone", s: s.me });
  s.conn.track(iv, ct);
}
async function onPresence(s, list) {
  const out = [], seen = new Set();
  for (const p of list) {
    try {
      const m = await unseal(s.key, "presence:" + s.id, p.iv, p.ct);
      if (seen.has(m.s)) continue;
      seen.add(m.s);
      out.push({ s: m.s, n: clean(m.n, 30) || "someone" });
    } catch {}
  }
  out.sort((a, b) => a.n.localeCompare(b.n));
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
    body: msg.t.length > 180 ? msg.t.slice(0, 180) + "…" : msg.t,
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
  ul.textContent = "";
  if (!s) return;
  for (const chId of s.chOrder) {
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
    li.onclick = () => { openChannel(s, chId); $("app").classList.remove("show-side"); };
    ul.append(li);
  }
}

function renderHead() {
  const s = cur();
  const c = curChannel();
  $("chanName").textContent = c ? c.name : s ? "no channels" : "welcome";
  $("chanIcon").textContent = c && c.plain ? "🔓" : "#";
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

// --- tiny safe formatter: **bold** *italic* ~~strike~~ `code` ```blocks``` links @mentions
const INLINE_RE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\s][^*\n]*\*)|(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|(@[^\s@]{1,30})/g;
function fillInline(el, text) {
  let i = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    if (m.index > i) el.append(text.slice(i, m.index));
    const tok = m[0];
    let node;
    if (m[1]) { node = document.createElement("code"); node.textContent = tok.slice(1, -1); }
    else if (m[2]) { node = document.createElement("b"); node.textContent = tok.slice(2, -2); }
    else if (m[3]) { node = document.createElement("s"); node.textContent = tok.slice(2, -2); }
    else if (m[4]) { node = document.createElement("i"); node.textContent = tok.slice(1, -1); }
    else if (m[5]) { node = document.createElement("a"); node.href = tok; node.textContent = tok; node.target = "_blank"; node.rel = "noopener noreferrer"; }
    else { node = document.createElement("span"); node.className = "at"; node.textContent = tok; }
    el.append(node);
    i = m.index + tok.length;
  }
  if (i < text.length) el.append(text.slice(i));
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
      fillInline(el, idx % 2 === 1 ? "```" + part : part);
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
  const cont = !m.re && log._last && log._last.s === m.s && log._last.n === m.n && when - new Date(log._last.at) < GROUP_MS;
  const mine = m.s === s.me;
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
    sp.textContent = !orig ? "an older message" : orig.deleted ? "deleted message" : orig.t.replace(/\s+/g, " ").slice(0, 120);
    rl.append(b, sp);
    rl.onclick = () => jumpTo(m.re);
    body.append(rl);
  }
  if (!cont) {
    const meta = document.createElement("div"); meta.className = "meta";
    const who = document.createElement("span"); who.className = "who"; who.textContent = m.n;
    who.onclick = () => insertMention(m.n);
    meta.append(who);
    if (m.s === "claude") { const tg = document.createElement("span"); tg.className = "tag"; tg.textContent = "BOT"; meta.append(tg); }
    const t = document.createElement("span"); t.className = "time"; t.textContent = fmtTime(when); t.title = when.toLocaleString();
    meta.append(t);
    body.append(meta);
  }
  const text = document.createElement("div"); text.className = "text";
  fillText(text, m.t);
  if (m.edited) { const e = document.createElement("span"); e.className = "edited"; e.textContent = "(edited)"; text.append(e); }
  body.append(text);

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
  if (mine) mk("✎", "Edit", () => startEdit(m));
  mk("⋯", "More", (b) => { const r = b.getBoundingClientRect(); messageMenu(s, m, r.left, r.bottom + 4); });

  row.append(gutter, body, acts);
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
  s.current = s.chOrder[0] || null;
}

async function openServer(id, chId) {
  const s = S.servers.get(id);
  if (!s) return;
  if (S.current !== id) setCompose(null);
  S.current = id;
  store.set("hive-last", id);
  history.replaceState(null, "", "#" + s.secret);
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
  renderRail(); renderSide(); renderHead(); renderTyping();
  renderLog();
  await loadChannel(s, chId);
  if (S.current === s.id && s.current === chId) renderLog();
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
  const link = menuLink;
  menuLink = null;
  openMenu(x, y, [
    { emojis: [...QUICK, "…"], pick: (e) => { if (e === "…") { const r = menuEl.getBoundingClientRect(); emojiMenu(s, m, r.left, r.top); return true; } react(s, m, e); } },
    "-",
    { label: "Reply", icon: "↩", run: () => startReply(m) },
    mine && { label: "Edit message", icon: "✎", run: () => startEdit(m) },
    { label: "Copy text", icon: "⧉", run: () => copy(m.t, "Message copied") },
    link && { label: "Copy link", icon: "🔗", run: () => copy(link, "Link copied") },
    link && { label: "Open link", icon: "↗", run: () => window.open(link, "_blank", "noopener,noreferrer") },
    !mine && { label: `Mention ${m.n}`, icon: "@", run: () => insertMention(m.n) },
    { label: "Mark unread from here", icon: "●", run: () => markUnreadFrom(s, m) },
    mine && "-",
    mine && { label: "Delete message", icon: "🗑", danger: true, run: () => deleteMessage(s, m) },
  ], owner);
}

function emojiMenu(s, m, x, y) {
  openMenu(x, y, [{ title: "React" }, { emojis: EMOJI, grid: true, pick: (e) => { react(s, m, e); } }]);
}

function channelMenu(s, chId, x, y) {
  const c = s.channels.get(chId);
  if (!c) return;
  const isMuted = muted.channel(chId);
  openMenu(x, y, [
    { title: (c.plain ? "🔓 " : "#") + c.name },
    s.unread.get(chId) && { label: "Mark as read", icon: "✓", run: () => markRead(s, chId) },
    { label: isMuted ? "Unmute channel" : "Mute channel", icon: isMuted ? "🔔" : "🔕", run: () => { const now = muted.toggle("c", chId); toast(now ? `#${c.name} muted (mentions still notify)` : `#${c.name} unmuted`); renderSide(); } },
    { label: "Copy channel name", icon: "⧉", run: () => copy("#" + c.name, "Copied") },
    c.plain && { label: "How Claude reads this", icon: "🤖", run: () => toast("Tell Claude to read the unencrypted Hive channel. It uses the public key from config.js") },
    "-",
    { label: "Rename channel", icon: "✎", run: () => renameChannel(s, chId) },
    { label: "Delete channel", icon: "🗑", danger: true, run: () => deleteChannel(s, chId) },
  ], $("channelList").querySelector(`li[data-channel="${CSS.escape(chId)}"]`));
}

function serverMenuAt(s, x, y) {
  const isMuted = muted.server(s.id);
  openMenu(x, y, [
    { title: s.name },
    unreadOf(s) && { label: "Mark all as read", icon: "✓", run: () => markRead(s) },
    { label: "Copy invite link", icon: "🔗", run: () => copy(inviteUrl(s.secret), "Invite link copied. Anyone with it can join, share it privately") },
    { label: "New channel", icon: "+", run: () => { if (S.current !== s.id) openServer(s.id); addChannelFlow(s); } },
    { label: isMuted ? "Unmute server" : "Mute server", icon: isMuted ? "🔔" : "🔕", run: () => { const now = muted.toggle("s", s.id); toast(now ? `${s.name} muted (mentions still notify)` : `${s.name} unmuted`); renderRail(); } },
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
let menuLink = null;
function contextAt(target, x, y) {
  const s = cur();
  const msgEl = target.closest(".msg");
  if (msgEl && s && s.current) {
    const m = boxFor(s, s.current).byId.get(msgEl.dataset.id);
    if (m) { const a = target.closest("a"); menuLink = a ? a.href : null; messageMenu(s, m, x, y); return true; }
  }
  const li = target.closest(".channel-list li");
  if (li && s) { channelMenu(s, li.dataset.channel, x, y); return true; }
  if (target.closest(".channel-list") && s) {
    openMenu(x, y, [{ label: "New channel", icon: "+", run: () => addChannelFlow(s) }, { label: "New Claude channel (not encrypted)", icon: "🔓", run: () => addChannelFlow(s, true) }]);
    return true;
  }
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
  addEventListener("resize", closeMenu);
  addEventListener("blur", closeMenu);
  document.addEventListener("scroll", (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
}

// ---------- message actions ----------
async function sendEvent(s, chId, payload) {
  const c = s.channels.get(chId);
  if (!c) throw new Error("no channel");
  const body = { ...payload, n: S.name, s: s.me };
  let iv, ct;
  if (c.plain) {
    if ((body.k || "msg") === "msg") { body.srv = s.name; body.ch = c.name; }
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
  if (!(await confirmBox({ title: "Delete message?", text: m.t.length > 140 ? m.t.slice(0, 140) + "…" : m.t, ok: "Delete" }))) return;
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
async function deleteChannel(s, chId) {
  const ch = s.channels.get(chId);
  if (await confirmBox({ title: `Delete #${ch.name}?`, text: `It disappears for everyone in ${s.name}.`, ok: "Delete" }))
    sendMeta(s, { k: "delete-channel", id: chId }).catch(() => toast("Couldn't delete"));
}

async function addChannelFlow(s = cur(), plain = false) {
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
  if (c && c.mode === "reply") payload.re = c.id;
  await sendEvent(s, s.current, payload);
  setCompose(null);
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
  $("addChannel").onclick = () => { const r = $("addChannel").getBoundingClientRect(); openMenu(r.left, r.bottom + 4, [{ label: "New channel", icon: "+", run: () => addChannelFlow() }, { label: "New Claude channel (not encrypted)", icon: "🔓", run: () => addChannelFlow(cur(), true) }]); };
  $("invite").onclick = () => { const s = cur(); if (s) copy(inviteUrl(s.secret), "Invite link copied. Anyone with it can join, share it privately"); };
  $("bell").onclick = askNotify;
  $("editMe").onclick = editName;
  $("composeBarCancel").onclick = () => { cancelCompose(); $("text").focus(); };
  const app = $("app");
  if (store.get("hive-members") === "0") app.classList.add("no-members");
  $("toggleMembers").onclick = () => {
    if (matchMedia("(max-width: 1000px)").matches) app.classList.toggle("show-members");
    else { app.classList.toggle("no-members"); store.set("hive-members", app.classList.contains("no-members") ? "0" : "1"); }
  };
  $("openSide").onclick = () => app.classList.add("show-side");
  $("scrim").onclick = () => app.classList.remove("show-side", "show-members");

  const ta = $("text");
  const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 180) + "px"; };
  ta.addEventListener("input", () => { grow(); if (ta.value.trim() && !(S.compose && S.compose.mode === "edit")) sendTyping(); });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); }
    else if (e.key === "Escape") { if (cancelCompose()) e.preventDefault(); }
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
    const text = ta.value.trim();
    if (!text || sending) return;
    if (text.length > MAX_LEN) return toast(`Max ${MAX_LEN} characters`);
    if (!(await ensureName())) return;
    sending = true;
    try { await submitComposer(text); ta.value = ""; grow(); lastTyping = 0; }
    catch (err) { console.error(err); toast("Couldn't send, check your connection"); }
    finally { sending = false; ta.focus(); }
  };

  const back = () => {
    if (document.hidden) return;
    const s = cur();
    if (!away() && s && s.current && s.unread.has(s.current)) { s.unread.delete(s.current); renderRail(); renderSide(); }
    updateTitle();
    for (const sv of S.servers.values()) catchUp(sv);
  };
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  window.addEventListener("online", back);
  window.addEventListener("hashchange", () => {
    const sec = secretFrom(location.hash);
    const s = cur();
    if (sec && (!s || s.secret !== sec)) joinSecret(sec);
  });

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
