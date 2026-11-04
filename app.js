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
// =====================================================================

const $ = (id) => document.getElementById(id);
const enc = new TextEncoder();
const dec = new TextDecoder();
const cfg = window.CHAT_CONFIG || {};
const DEMO = !cfg.supabaseUrl || !cfg.supabaseAnonKey;
const MAX_LEN = 2000;
const HISTORY = 200;
const GROUP_MS = 5 * 60 * 1000;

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
  toast.timer = setTimeout(() => t.classList.remove("show"), 2000);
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
  return (parts[0][0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
}
function inviteUrl(secret) { return location.origin + location.pathname + "#" + secret; }
function secretFrom(text) {
  const s = String(text || "").trim();
  const frag = s.includes("#") ? s.slice(s.lastIndexOf("#") + 1) : s;
  try { return unb64u(frag).length === 32 ? frag : null; } catch { return null; }
}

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
    async history(room, since) {
      let q = sb.from("messages").select("id,room,iv,ct,created_at").eq("room", room)
        .order("created_at", { ascending: false }).limit(since ? 1000 : HISTORY);
      if (since) q = q.gt("created_at", since);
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
  const peers = new Map(); // key -> {iv, ct, at}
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
    async history(room, since) { return load().filter((r) => r.room === room && (!since || r.created_at > since)).slice(-HISTORY); },
    async send(room, iv, ct) {
      const row = { id: "d" + Date.now() + rand(4), room, iv, ct, created_at: new Date().toISOString() };
      const all = load(); all.push(row);
      store.set(rowsKey, JSON.stringify(all.slice(-2000)));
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
  online: false,
};
// server = { secret, id, key, metaRoom, roomFor, me, name, channels: Map(chId -> {id,name,room}),
//            chOrder: [], rooms: Map(room -> chId), conn, status, members: [], typing: Map,
//            unread: Map(chId -> n), current: chId, queue, pending: Map(room -> rows),
//            msgs: Map(chId -> {rows: [], seen: Set, last, loaded}) }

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

  // replay the settings log (name + channels)
  try {
    const rows = await s.conn.history(s.metaRoom, null);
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
  copyInvite(s, "Server made. Invite link copied, send it to your friends");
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
    s.channels.set(m.id, { id: m.id, name: channelSlug(m.name), room });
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
    if (list.length < 200) list.push(row);
    s.pending.set(row.room, list);
    return;
  }
  const box = boxFor(s, chId);
  const id = String(row.id);
  if (box.seen.has(id)) return;
  box.seen.add(id);
  if (!box.last || row.created_at > box.last) box.last = row.created_at;

  let m;
  try { m = await unseal(s.key, row.room, row.iv, row.ct); } catch { return; }
  if (!m || typeof m.t !== "string") return;
  const msg = { id, at: row.created_at, s: String(m.s || ""), n: clean(m.n, 30) || "someone", t: m.t.slice(0, MAX_LEN) };
  insertSorted(box.rows, msg);

  const mine = msg.s === s.me;
  const viewing = S.current === s.id && s.current === chId;
  if (viewing) renderMessage(s, chId, msg);
  if (live && !mine) {
    s.typing.delete(msg.s);
    renderTyping();
    if (!viewing || away()) {
      s.unread.set(chId, (s.unread.get(chId) || 0) + 1);
      renderRail(); if (S.current === s.id) renderSide();
      updateTitle();
      notify(s, chId, msg);
    }
  }
}
function boxFor(s, chId) {
  let b = s.msgs.get(chId);
  if (!b) { b = { rows: [], seen: new Set(), last: null, loaded: false }; s.msgs.set(chId, b); }
  return b;
}
function insertSorted(arr, msg) {
  let i = arr.length;
  while (i > 0 && arr[i - 1].at > msg.at) i--;
  arr.splice(i, 0, msg);
  return i;
}

async function loadChannel(s, chId) {
  const box = boxFor(s, chId);
  if (box.loaded) return;
  box.loaded = true;
  const c = s.channels.get(chId);
  try {
    const rows = await s.conn.history(c.room, null);
    for (const r of rows) await enqueue(s, () => handleRow(s, r, false));
  } catch (e) { console.error(e); box.loaded = false; toast("Couldn't load messages"); }
}

// Picks up anything missed while the socket was down (phones sleep a lot).
async function catchUp(s) {
  if (!s.ready || s.catching) return;
  s.catching = true;
  try {
    for (const r of await s.conn.history(s.metaRoom, s.metaLast)) await enqueue(s, () => handleRow(s, r, true));
    for (const [chId, box] of s.msgs) {
      if (!box.loaded || !s.channels.has(chId)) continue;
      for (const r of await s.conn.history(s.channels.get(chId).room, box.last)) await enqueue(s, () => handleRow(s, r, true));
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
    tag: "hive-" + chId, renotify: true,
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
  if (Notification.permission === "granted") return toast("Notifications are on");
  if (Notification.permission === "denied") return toast("Blocked: allow notifications in this site's settings");
  await Notification.requestPermission();
  renderBell();
  if (Notification.permission === "granted") toast("You'll get a notification for new messages while you're away");
}

// ---------- rendering ----------
const cur = () => S.servers.get(S.current) || null;

function renderAll() { renderRail(); renderSide(); renderHead(); renderLog(); renderMembers(); renderTyping(); renderStatus(); renderMe(); updateTitle(); }

function renderRail() {
  const list = $("serverList");
  list.textContent = "";
  for (const id of S.order) {
    const s = S.servers.get(id);
    const b = document.createElement("button");
    b.className = "rail-btn" + (id === S.current ? " active" : "");
    b.title = s.name;
    b.setAttribute("aria-label", s.name);
    b.textContent = initials(s.name);
    const pip = document.createElement("span"); pip.className = "pip";
    const unread = [...s.unread.values()].reduce((a, v) => a + v, 0);
    if (id === S.current || unread) b.prepend(pip);
    if (unread) { const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = unread > 99 ? "99+" : unread; b.append(bd); }
    b.onclick = () => openServer(id);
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
    const unread = s.unread.get(chId) || 0;
    li.className = (chId === s.current ? "active" : "") + (unread ? " unread" : "");
    const h = document.createElement("span"); h.className = "hash"; h.textContent = "#";
    const n = document.createElement("span"); n.className = "name"; n.textContent = c.name;
    li.append(h, n);
    if (unread) { const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = unread > 99 ? "99+" : unread; li.append(bd); }
    const g = document.createElement("button");
    g.className = "icon-btn gear"; g.textContent = "⚙"; g.title = "Channel settings"; g.setAttribute("aria-label", "Channel settings");
    g.onclick = (e) => { e.stopPropagation(); channelMenu(s, chId); };
    li.append(g);
    li.onclick = () => { openChannel(s, chId); $("app").classList.remove("show-side"); };
    ul.append(li);
  }
}

function renderHead() {
  const s = cur();
  const c = s && s.current ? s.channels.get(s.current) : null;
  $("chanName").textContent = c ? c.name : s ? "no channels" : "welcome";
  $("invite").hidden = !s;
  $("toggleMembers").hidden = !s;
  $("demo").hidden = !DEMO;
  $("welcome").hidden = !!s;
  $("log").hidden = !s;
  $("composer").hidden = !c;
  if (c) $("text").placeholder = `Message #${c.name}`;
  updateTitle();
}

function renderLog() {
  const log = $("log");
  log.textContent = "";
  const s = cur();
  if (!s) return;
  const c = s.current ? s.channels.get(s.current) : null;
  const intro = document.createElement("div");
  intro.className = "intro";
  const h = document.createElement("h2");
  const p = document.createElement("p");
  if (c) {
    h.textContent = `Welcome to #${c.name}`;
    p.textContent = "This is the start of the channel. Only people with the invite link can read it.";
  } else {
    h.textContent = "No channels yet";
    p.textContent = "Make one with the + next to Channels.";
  }
  intro.append(h, p);
  log.append(intro);
  if (!c) return;
  log._last = null;
  for (const m of boxFor(s, s.current).rows) appendMessage(s, m);
  log.scrollTop = log.scrollHeight;
}

const URL_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g;
function fillText(el, text) {
  let i = 0;
  for (const m of text.matchAll(URL_RE)) {
    if (m.index > i) el.append(text.slice(i, m.index));
    const a = document.createElement("a");
    a.href = m[0]; a.textContent = m[0]; a.target = "_blank"; a.rel = "noopener noreferrer";
    el.append(a);
    i = m.index + m[0].length;
  }
  if (i < text.length) el.append(text.slice(i));
}
const fmtTime = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function fmtDay(d) {
  const t = new Date(), y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
}

function appendMessage(s, m) {
  const log = $("log");
  const when = new Date(m.at);
  const prev = log._last;
  if (!prev || new Date(prev.at).toDateString() !== when.toDateString()) {
    const d = document.createElement("div"); d.className = "day"; d.textContent = fmtDay(when);
    log.append(d);
    log._last = null;
  }
  const cont = log._last && log._last.s === m.s && when - new Date(log._last.at) < GROUP_MS;
  const row = document.createElement("div");
  row.className = "msg" + (cont ? " cont" : " first") + (m.s === s.me ? " mine" : "");
  row.dataset.at = m.at;
  if (cont) {
    const st = document.createElement("div"); st.className = "side-time"; st.textContent = fmtTime(when);
    row.append(st);
  } else {
    const av = document.createElement("div"); av.className = "avatar"; av.textContent = initials(m.n); av.style.background = colorFor(m.s);
    const meta = document.createElement("div"); meta.className = "meta";
    const who = document.createElement("span"); who.className = "who"; who.textContent = m.n;
    const t = document.createElement("span"); t.className = "time"; t.textContent = fmtTime(when); t.title = when.toLocaleString();
    meta.append(who, t);
    row.append(av, meta);
  }
  const text = document.createElement("div"); text.className = "text";
  fillText(text, m.t);
  row.append(text);
  log.append(row);
  log._last = m;
}

function renderMessage(s, chId, m) {
  const log = $("log");
  const rows = boxFor(s, chId).rows;
  // out of order (rare): just redraw the channel
  if (rows[rows.length - 1] !== m) { renderLog(); return; }
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 150;
  appendMessage(s, m);
  if (near || m.s === s.me) log.scrollTop = log.scrollHeight;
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
  S.current = id;
  store.set("hive-last", id);
  history.replaceState(null, "", "#" + s.secret);
  if (chId && s.channels.has(chId)) s.current = chId;
  pickChannel(s);
  renderAll();
  if (s.current) await openChannel(s, s.current);
}

async function openChannel(s, chId) {
  s.current = chId;
  store.set("hive-chan-" + s.id, chId);
  s.unread.delete(chId);
  renderRail(); renderSide(); renderHead(); renderTyping();
  renderLog();
  await loadChannel(s, chId);
  if (S.current === s.id && s.current === chId) renderLog();
  updateTitle();
  if (matchMedia("(min-width: 681px)").matches) $("text").focus();
}

// ---------- dialogs ----------
function ask({ title, hint = "", value = "", placeholder = "", ok = "OK", max = 60 }) {
  return new Promise((resolve) => {
    const dlg = $("dlgInput"), f = $("dlgInputField");
    $("dlgInputTitle").textContent = title;
    $("dlgInputHint").textContent = hint;
    $("dlgInputHint").hidden = !hint;
    $("dlgInputOk").textContent = ok;
    f.value = value; f.placeholder = placeholder; f.maxLength = max;
    // Resolve straight from the buttons: the dialog's own close event can lag behind.
    let done = false;
    const finish = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v); };
    $("dlgInputCancel").onclick = () => finish(null);
    $("dlgInputForm").onsubmit = (e) => { e.preventDefault(); finish(f.value.trim()); };
    dlg.oncancel = () => finish(null);
    dlg.showModal();
    f.focus(); f.select();
  });
}
function menu(dlg) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v); };
    for (const b of dlg.querySelectorAll("button")) b.onclick = (e) => { e.preventDefault(); finish(b.value); };
    dlg.oncancel = () => finish("cancel");
    dlg.showModal();
  });
}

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

async function addServerFlow() {
  const choice = await menu($("dlgAdd"));
  if (choice === "create") return createFlow();
  if (choice === "join") return joinFlow();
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

function copyInvite(s, msg) {
  const url = inviteUrl(s.secret);
  (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
    .then(() => toast(msg || "Invite link copied. Anyone with it can join, so share it privately"))
    .catch(() => ask({ title: "Invite link", hint: "Copy this and send it privately.", value: url, max: 500 }));
}

async function serverMenu() {
  const s = cur();
  if (!s) return;
  $("dlgServerTitle").textContent = s.name;
  const c = await menu($("dlgServer"));
  if (c === "invite") copyInvite(s);
  else if (c === "rename") {
    const n = await ask({ title: "Rename server", value: s.name, ok: "Save" });
    if (n && clean(n, 60) && clean(n, 60) !== s.name) sendMeta(s, { k: "rename-server", name: clean(n, 60) }).catch(() => toast("Couldn't rename"));
  } else if (c === "leave") {
    if (confirm(`Leave ${s.name}? You can only get back in with the invite link.`)) leaveServer(s);
  }
}

async function channelMenu(s, chId) {
  const ch = s.channels.get(chId);
  if (!ch) return;
  $("dlgChannelTitle").textContent = "#" + ch.name;
  const c = await menu($("dlgChannel"));
  if (c === "rename") {
    const n = await ask({ title: "Rename channel", value: ch.name, ok: "Save", max: 40 });
    if (n && channelSlug(n) !== ch.name) sendMeta(s, { k: "rename-channel", id: chId, name: channelSlug(n) }).catch(() => toast("Couldn't rename"));
  } else if (c === "delete") {
    if (confirm(`Delete #${ch.name} for everyone in ${s.name}?`)) sendMeta(s, { k: "delete-channel", id: chId }).catch(() => toast("Couldn't delete"));
  }
}

async function addChannelFlow() {
  const s = cur();
  if (!s) return;
  const n = await ask({ title: "New channel", placeholder: "new-channel", ok: "Create", max: 40 });
  if (!n) return;
  const id = rand(12);
  try { await sendMeta(s, { k: "channel", id, name: channelSlug(n) }); await openChannel(s, id); }
  catch (e) { console.error(e); toast("Couldn't make the channel"); }
}

// ---------- sending ----------
async function sendMessage(text) {
  const s = cur();
  if (!s || !s.current) return;
  const c = s.channels.get(s.current);
  const { iv, ct } = await seal(s.key, c.room, { n: S.name, s: s.me, t: text });
  const row = await s.conn.send(c.room, iv, ct);
  await enqueue(s, () => handleRow(s, row, false));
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

  // wire up UI
  $("addServer").onclick = addServerFlow;
  $("welcomeCreate").onclick = createFlow;
  $("welcomeJoin").onclick = joinFlow;
  $("serverMenu").onclick = serverMenu;
  $("addChannel").onclick = addChannelFlow;
  $("invite").onclick = () => cur() && copyInvite(cur());
  $("bell").onclick = askNotify;
  $("editMe").onclick = async () => {
    const n = await ask({ title: "Your name", value: S.name, ok: "Save", max: 30 });
    if (n && clean(n, 30)) setName(clean(n, 30));
  };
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
  ta.addEventListener("input", () => { grow(); if (ta.value.trim()) sendTyping(); });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); }
  });
  let sending = false;
  $("composer").onsubmit = async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text || sending) return;
    if (text.length > MAX_LEN) return toast(`Max ${MAX_LEN} characters`);
    if (!(await ensureName())) return;
    sending = true;
    try { await sendMessage(text); ta.value = ""; grow(); lastTyping = 0; }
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

  // invite link in the address bar?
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
