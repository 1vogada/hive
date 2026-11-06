(() => {
"use strict";

// A cached index.html from before theme.js existed can load this newer app.js (GitHub Pages caches
// for a while, file by file). Without theme.js nothing below works, so load the page once more
// past the cache (?fresh=...), and drop that marker again once everything is there.
{
  const u = new URL(location.href);
  if (!window.HiveTheme) {
    let again = false;
    try { again = sessionStorage.getItem("hive-fresh") === "1"; sessionStorage.setItem("hive-fresh", "1"); } catch {}
    if (!again) { u.searchParams.set("fresh", Date.now()); location.replace(u.href); }
    else document.body.textContent = "Hive was just updated. Please reload this page.";
    throw new Error("theme.js missing: an old cached page");
  }
  try { sessionStorage.removeItem("hive-fresh"); } catch {}
  if (u.searchParams.has("fresh")) { u.searchParams.delete("fresh"); history.replaceState(history.state, "", u.href); }
}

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
// Guest mode (see "guest mode and the setup wizard"): a throwaway person that lives in this tab's
// sessionStorage only, under GUEST_PRE, marked by GUEST_PRE + "on". Every per-user key goes there
// instead of localStorage, so a guest never reads or writes the device's own identity, servers or
// settings. The demo's shared "database" (hive-demo-*) stays in localStorage, like for everyone.
const GUEST_PRE = "hive-guest" + (DEMO_USER ? "-as-" + DEMO_USER : "") + ":";
const GUEST = (() => { try { return sessionStorage.getItem(GUEST_PRE + "on") === "1"; } catch { return false; } })();
const guestKey = (k) => GUEST && !k.startsWith("hive-demo-");
const store = {
  frozen: false, // true once a guest tab has been wiped or moved out: the page is reloading, write nothing more
  get(k) { try { return guestKey(k) ? sessionStorage.getItem(GUEST_PRE + k) : localStorage.getItem(userKey(k)); } catch { return null; } },
  set(k, v) { if (store.frozen) return; try { if (guestKey(k)) sessionStorage.setItem(GUEST_PRE + k, v); else localStorage.setItem(userKey(k), v); } catch {} },
  del(k) { if (store.frozen) return; try { if (guestKey(k)) sessionStorage.removeItem(GUEST_PRE + k); else localStorage.removeItem(userKey(k)); } catch {} },
  json(k, d) { try { return JSON.parse(store.get(k)) ?? d; } catch { return d; } },
  // this person's keys that start with pre (as store keys, without any prefix); never the demo's
  // shared "database", and in a plain ?demo / real tab never a ?demo=<name> person's or a guest's
  keys(pre) {
    const out = [];
    try {
      const st = GUEST ? sessionStorage : localStorage, base = GUEST ? GUEST_PRE : userKey("");
      for (let i = 0; i < st.length; i++) {
        const k = st.key(i);
        if (!k || !k.startsWith(base)) continue;
        const sk = k.slice(base.length);
        if (sk.startsWith(pre) && !sk.startsWith("hive-demo-") && !sk.startsWith("hive-as-") && !sk.startsWith("hive-guest")) out.push(sk);
      }
    } catch {}
    return out;
  },
};
function toast(text) {
  // kept by reference: a dialog that redraws (textContent = "") may have taken it out of the page
  const t = toast.el || (toast.el = $("toast"));
  // inside the top open dialog (the top layer), so it also shows over full-screen dialogs
  const host = [...document.querySelectorAll("dialog[open]")].pop() || document.body;
  if (t.parentNode !== host) host.append(t);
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

// ---------- feedback: busy → done / error on the button that started it ----------
// withFeedback(btn, fn, {busy, done, fail}) runs fn with the button disabled and saying `busy`. Then:
//   ok:     "✓ " + done on the button for a moment (fn may return a string to say instead)
//   failed: the button comes back and fail + ": " + why (fbText) shows in red next to it; the inputs stay
//           as they are. Returns true when it worked.
// btn null, or a button that is gone or in a closed dialog by the end (a menu, a dialog that closed): a toast.
// The state is kept by the button's data-fb key, so a dialog that redraws meanwhile shows it on the new
// button with the same key (the observer below). Give buttons of dialogs that redraw a stable data-fb.
const FB = new Map(); // key -> {st: "busy"|"done"|"error", busy, done, msg, at}
const FB_LABEL = new WeakMap(); // button -> its own label (nodes: emojify may have put images in it)
const FB_DONE_MS = 1500, FB_ERR_MS = 30000;
let fbSeq = 0;
const fbVisible = (el) => !!el && el.isConnected && (!el.closest("dialog") || el.closest("dialog").open);
const fbFind = (key, btn) => (btn && btn.isConnected && btn.dataset.fb === key ? btn : document.querySelector(`[data-fb="${CSS.escape(key)}"]`));
function fbStatus(btn, make) {
  const host = btn.parentNode, key = btn.dataset.fb;
  if (!host) return null;
  let el = [...host.children].find((n) => n.classList.contains("fb-status") && n.dataset.fbFor === key);
  if (!el && make) {
    el = document.createElement("span");
    el.className = "fb-status"; el.dataset.fbFor = key; el.setAttribute("role", "alert");
    if (host.classList.contains("row")) host.prepend(el); else btn.after(el);
  }
  return el;
}
function fbPaint(btn, key) {
  if (btn.dataset.fb !== key) return;
  let st = FB.get(key);
  if (st && st.st === "error" && Date.now() - st.at > FB_ERR_MS) { FB.delete(key); st = null; }
  if (btn.dataset.fbFor !== key) { btn.dataset.fbFor = key; FB_LABEL.set(btn, [...btn.childNodes].map((n) => n.cloneNode(true))); btn.dataset.fbDis = btn.disabled ? "1" : ""; }
  const busy = !!st && st.st === "busy", done = !!st && st.st === "done";
  if ((busy || done) && !btn.style.minWidth) btn.style.minWidth = btn.offsetWidth + "px"; // no jump when the label changes
  if (!busy && !done) btn.style.minWidth = "";
  btn.classList.toggle("fb-busy", busy);
  btn.classList.toggle("fb-done", done);
  if (busy) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
  btn.disabled = busy || btn.dataset.fbDis === "1";
  if (busy || done) { btn.textContent = busy ? st.busy : "✓ " + st.done; btn.dataset.fbShown = "1"; }
  else if (btn.dataset.fbShown) { btn.replaceChildren(...(FB_LABEL.get(btn) || []).map((n) => n.cloneNode(true))); delete btn.dataset.fbShown; }
  const msg = st && st.st === "error" ? st.msg : "";
  const el = fbStatus(btn, !!msg);
  if (el && el.textContent !== msg) {
    el.textContent = msg; el.hidden = !msg; el.classList.toggle("err", !!msg);
    if (msg && typeof motion !== "undefined") motion.in(el, "fade");
  }
}
// a redrawn dialog: its buttons pick up the state of their key. And a toast that was showing inside a
// dialog that redrew (textContent = "") comes back, so "Saved" doesn't vanish with the old content.
new MutationObserver((recs) => {
  const t = toast.el;
  if (t && !t.isConnected && t.classList.contains("show")) ([...document.querySelectorAll("dialog[open]")].pop() || document.body).append(t);
  if (!FB.size) return;
  for (const r of recs) for (const n of r.addedNodes) {
    if (n.nodeType !== 1) continue;
    for (const b of n.matches("[data-fb]") ? [n] : n.querySelectorAll("[data-fb]")) if (FB.has(b.dataset.fb)) fbPaint(b, b.dataset.fb);
  }
}).observe(document.body, { childList: true, subtree: true });
async function withFeedback(btn, fn, o = {}) {
  const key = btn ? btn.dataset.fb || (btn.dataset.fb = "fb" + ++fbSeq) : null;
  if (key && FB.has(key) && FB.get(key).st === "busy") return false;
  const set = (st) => { if (!key) return; if (st) FB.set(key, st); else FB.delete(key); const b = fbFind(key, btn); if (b) fbPaint(b, key); };
  set({ st: "busy", busy: o.busy || "Saving…" });
  try {
    const r = await fn();
    const done = typeof r === "string" ? r : o.done || "Saved";
    if (key && fbVisible(fbFind(key, btn))) {
      set({ st: "done", done });
      setTimeout(() => { const st = FB.get(key); if (st && st.st === "done") set(null); }, FB_DONE_MS);
    } else { set(null); toast(o.doneToast || done); }
    return true;
  } catch (e) {
    if (!e || !e.quiet) console.error(e);
    const msg = fbText(e, o.fail);
    if (key && fbVisible(fbFind(key, btn))) set({ st: "error", msg, at: Date.now() }); else { set(null); toast(msg); }
    return false;
  }
}
// clear a key's done / error (a form that starts over)
function fbReset(key) { FB.delete(key); const b = fbFind(key, null); if (b) fbPaint(b, key); }
// a readable reason: governance refusals (sendGov), rate limits, being signed out, the network
function fbText(e, fail = "Not saved") {
  if (e && e.pending) return e.message;
  let why;
  if (e && e.refusal) why = refusalText(e.refusal);
  else {
    const m = String((e && e.message) || e || "");
    if (/too many/i.test(m)) why = m;
    else if (/signed out|sign in again|28000/i.test(m) || (e && e.code === "28000")) why = "you're signed out. Sign in again, then try once more.";
    else if ((typeof navigator !== "undefined" && navigator.onLine === false) || /failed to fetch|fetch failed|network|load failed|reach the server|timed? ?out|offline/i.test(m))
      why = "couldn't reach the server. Check your connection and try again.";
    else if (/row-level security|permission denied|42501/i.test(m)) why = "the server refused it (no permission).";
    else why = m ? m.replace(/^Error:\s*/, "") : "something went wrong.";
  }
  why = why.charAt(0).toLowerCase() + why.slice(1);
  return fail ? `${fail}: ${why}` : why.charAt(0).toUpperCase() + why.slice(1);
}
// authorize()'s reasons (about "them", the actor) said to me
const REFUSALS = {
  "missing permission": "you don't have the permission for that",
  "can't grant permissions they don't have": "you can't give a permission you don't have",
  "can't set permissions they don't have": "you can't set a permission you don't have",
  "role isn't below theirs": "that role isn't below your own top role",
  "member isn't below them": "that member isn't below your own top role",
  "can't change the owner's roles": "you can't change the owner's roles",
  "needs a role to make roles": "you need a role of your own to create roles",
  "can't move roles at or above their own": "you can only move roles that are below your own top role",
  "can't delete that role": "you can't delete that role (it isn't below your top role)",
  "only the owner can transfer": "only the owner can transfer the server",
  "nobody owns the server yet": "nobody owns this server yet. Claim it first (Server settings → Overview)",
  "unsigned": "it wasn't signed",
  "banned": "you're banned from this server",
  "this key was replaced by a newer one": "this device's key was replaced. Reload the page",
  "a role can't be self-assignable": "a role with more than Send, React, Attach and Invite can't be self-assignable",
  "no self-assignable roles here": "this server has no self-assignable roles",
  "the server already has an owner": "the server already has an owner",
};
function refusalText(why) {
  why = String(why || "not allowed");
  return REFUSALS[why] || why.replace(/\bthemselves\b/g, "yourself").replace(/\btheirs\b/g, "yours").replace(/\btheir\b/g, "your").replace(/\bthem\b/g, "you").replace(/\bthey\b/g, "you")
    .replace(/^missing (.+)$/, "you need $1");
}
// A settings event only counts once the replay accepts it (authorize). sendGov sends it, then waits (up to
// 8 s) until its row shows up in the audit log (applied) or in the ignored list (refused: throws with
// e.refusal = authorize's reason). Demo test hook: localStorage "hive-demo-fail-meta-once" = "1" makes the
// next one fail like a network error (then it's removed).
async function sendGov(s, obj) {
  if (DEMO && store.get("hive-demo-fail-meta-once")) { store.del("hive-demo-fail-meta-once"); throw new Error("Simulated network failure (hive-demo-fail-meta-once)"); }
  const row = await sendMeta(s, obj);
  const why = await metaVerdict(s, row);
  if (why) throw Object.assign(new Error(why), { refusal: why, quiet: true });
  return row;
}
async function metaVerdict(s, row, ms = 8000) {
  const id = Number(row && row.id), end = Date.now() + ms;
  const has = (list, f) => { for (let i = list.length - 1; i >= 0; i--) if (f(list[i])) return list[i]; return null; };
  for (;;) {
    const g = s.g;
    const ign = g && has(g.ignoredList, (x) => x.id === id);
    if (ign) return ign.why;
    if (g && has(g.audit, (x) => x.id === id)) return null;
    if (s.gone || !S.servers.has(s.id)) throw quietError("the server is gone");
    if (Date.now() > end) throw Object.assign(quietError("Sent, but not confirmed yet. Check again in a moment."), { pending: true });
    await new Promise((r) => setTimeout(r, 100));
  }
}

// ---------- crypto ----------
async function deriveServer(secret) {
  const raw = unb64u(secret);
  if (raw.length !== 32) throw new Error("bad secret");
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey", "deriveBits"]);
  const hk = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) });
  const bits = async (info) => hex(await crypto.subtle.deriveBits(hk(info), ikm, 256));
  const aes = (info) => crypto.subtle.deriveKey(hk(info), ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  // protected servers (see "protected servers"): proof -> pid = sha256(proof) is the server's id in
  // the database once it is protected; kx seals the key events; wt0 is the write token while the
  // server key is still version 0; the knock room/token let an old member ask for the key
  const proof = await bits("hive/server-proof/v2");
  return {
    key: await aes("hive/aes-gcm/v1"),
    id: await bits("hive/server/v1"),
    metaRoom: await bits("hive/meta/v1"),
    roomFor: (channelId) => bits("hive/channel/v1/" + channelId),
    proof, pid: await sha256hex(proof),
    kx: await aes("hive/keys/v1"),
    wt0: await bits("hive/write/v2/e0"),
    knockRoom: await bits("hive/knock/room/v1"),
    knockToken: await bits("hive/knock/write/v1"),
  };
}
// sha256 of a text (a token, a proof) as 64 hex characters: what the database compares against
async function sha256hex(text) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(text))); }
// HKDF-SHA256 over 32 raw bytes (a key, an invite secret)
async function hkdfRaw(raw, info) {
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) }, ikm, 256));
}
const hkdfHex = async (raw, info) => hex(await hkdfRaw(raw, info));
const aesKey = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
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
    await loadEcdh();
    return ID;
  })();
  return ID.ready;
}
// The identity's second key pair: ECDH P-256, for protected servers. Others wrap server keys to its
// public half (ID.ek, published in my signed roster events and join requests). Kept next to the
// signing key in "hive-identity" (epriv/epub) and synced with it through the account vault.
// Older ECDH keys of this device stay in "hive-ecdh-prev" (keys may have been wrapped to them).
const ECDH = { name: "ECDH", namedCurve: "P-256" };
async function loadEcdh() {
  const saved = store.json("hive-identity", null) || {};
  let priv = null, pub = null;
  if (saved.epriv && saved.epub) {
    try {
      priv = await crypto.subtle.importKey("jwk", saved.epriv, ECDH, true, ["deriveBits"]);
      pub = await crypto.subtle.importKey("jwk", saved.epub, ECDH, true, []);
    } catch (e) { console.error("ECDH key unreadable, making a new one", e); priv = null; }
  }
  if (!priv) {
    const kp = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
    priv = kp.privateKey; pub = kp.publicKey;
    const now = store.json("hive-identity", null);
    if (now) store.set("hive-identity", JSON.stringify({ ...now, epriv: await crypto.subtle.exportKey("jwk", priv), epub: await crypto.subtle.exportKey("jwk", pub) }));
  }
  ID.epriv = priv;
  ID.ek = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", pub)));
  ID.eprev = [];
  for (const p of store.json("hive-ecdh-prev", [])) {
    try { ID.eprev.push(await crypto.subtle.importKey("jwk", p.priv, ECDH, false, ["deriveBits"])); } catch {}
  }
}
// the ECDH key pair from the account replaces this device's (which stays around for unwrapping)
async function adoptEcdh(epriv, epub) {
  const local = store.json("hive-identity", null);
  if (!local) return;
  if (local.epriv && local.epub) {
    const prev = store.json("hive-ecdh-prev", []).filter((p) => p && !sameJwk(p.pub, local.epub) && !sameJwk(p.pub, epub));
    prev.unshift({ at: Date.now(), priv: local.epriv, pub: local.epub });
    store.set("hive-ecdh-prev", JSON.stringify(prev.slice(0, 5)));
  }
  store.set("hive-identity", JSON.stringify({ ...local, epriv, epub }));
  await loadEcdh();
}
// canonical JSON: keys sorted at every level, undefined left out (what JSON.parse gives back)
function canon(v) {
  if (Array.isArray(v)) return "[" + v.map((x) => canon(x === undefined ? null : x)).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
const FX_KINDS = new Set(["edit", "del", "react"]);
// who: the key to sign with ({uid, pk, priv}); my identity unless given (a rekey signs with the old one)
async function signEvent(s, room, body, who = null) {
  await loadIdentity();
  who ||= ID;
  const o = JSON.parse(JSON.stringify({ ...body, s: who.uid, v: 2, nc: rand(12), ts: Math.round(Date.now() + CLOCK.off), pk: who.pk }));
  delete o.sig;
  // lme: my old random sender id, so my edits/deletes/reactions still reach messages I sent before signing
  if (FX_KINDS.has(o.k) && s.lme && s.lme !== who.uid) o.lme = s.lme;
  const sig = await crypto.subtle.sign(ECDSA_SIG, who.priv, enc.encode(canon(o) + "|" + s.id + "|" + room));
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
// pid: the server's id as a protected server (its rows there arrive too, see "protected servers").
// Rows carry their server column, so a protected server can tell its gated rows from anything
// added directly under another id into the same rooms.
const ROW_COLS = "id,server,room,iv,ct,created_at";
function supabaseConn(serverId, me, h, pid = null) {
  const sb = getSb();
  let tracked = null, live = false;
  const ch = sb.channel("hive:" + serverId.slice(0, 24), { config: { presence: { key: me }, broadcast: { self: false } } });
  ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "server=eq." + serverId },
      (p) => h.row(p.new));
  if (pid && pid !== serverId) ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "server=eq." + pid }, (p) => h.row(p.new));
  ch.on("presence", { event: "sync" }, () => {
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
      let q = sb.from("messages").select(ROW_COLS).eq("room", room);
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
    // exp: a disappearing row's expiry (epoch ms) for expires_at (setup-disappearing.sql), see withExpiry
    async send(room, iv, ct, exp = null) {
      return withExpiry(exp, async (x) => {
        const row = { server: serverId, room, iv, ct };
        if (x != null) row.expires_at = new Date(x).toISOString();
        const { data, error } = await sb.from("messages").insert(row).select(ROW_COLS).single();
        if (error) throw error;
        return data;
      });
    },
    track(iv, ct) { tracked = { iv, ct }; if (live) ch.track(tracked).catch(() => {}); },
    untrack() { const was = tracked; tracked = null; if (was && live) ch.untrack().catch(() => {}); },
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
// The demo "table": rows per server id ("hive-demo-rows-<id>"), ids from one counter for all servers
// (like the database's identity column), so rows under a server's two ids sort into one log.
function demoRows(serverId) {
  const rowsKey = "hive-demo-rows-" + serverId, seqKey = "hive-demo-seq-" + serverId;
  const all = store.json(rowsKey, []);
  if (all.some((r) => typeof r.id !== "number")) { // rows saved before demo ids were numbers
    all.forEach((r, i) => { r.id = i + 1; });
    store.set(rowsKey, JSON.stringify(all));
    store.set(seqKey, String(Math.max(Number(store.get(seqKey)) || 0, all.length)));
  }
  return all;
}
function demoNextId(serverId, all) {
  let top = Number(store.get("hive-demo-seq-all")) || 0;
  if (!top) { // first time: above every per-server counter from before
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith("hive-demo-seq-")) top = Math.max(top, Number(localStorage.getItem(k)) || 0); } } catch {}
  }
  const id = Math.max(top, Number(store.get("hive-demo-seq-" + serverId)) || 0, ...all.map((r) => r.id)) + 1;
  store.set("hive-demo-seq-all", String(id));
  store.set("hive-demo-seq-" + serverId, String(id));
  return id;
}
// one insert into the demo table, by the public key (direct: the insert policy applies) or by
// demoServerRpc's hive_post (as the table owner). Tells every tab's connection to that server id.
// exp: expires_at (epoch ms), like setup-disappearing.sql: refused when that file "isn't run" (demo flag
// hive-demo-nodis, see demoDisMissing) or when it isn't in the future / more than 30 days ahead
function demoInsert(serverId, room, iv, ct, direct = true, exp = null) {
  if (direct && demoDb().servers[serverId]) {
    const e = new Error("new row violates row-level security policy for table \"messages\"");
    e.code = "42501";
    throw e;
  }
  if (!/^[0-9a-f]{64}$/.test(room) || typeof iv !== "string" || iv.length < 8 || iv.length > 32 || typeof ct !== "string" || !ct.length || ct.length > 12000) {
    const e = new Error("new row for relation \"messages\" violates check constraint"); e.code = "23514"; throw e;
  }
  if (exp != null) {
    if (demoDisMissing()) { const e = new Error("Could not find the 'expires_at' column of 'messages' in the schema cache"); e.code = "PGRST204"; throw e; }
    if (!(exp > Date.now() && exp <= Date.now() + EXP_MAX)) { const e = new Error("A disappearing message must expire in the future and at most 30 days from now."); e.code = "P0001"; e.hint = "hive-expiry"; throw e; }
  }
  const all = demoRows(serverId);
  const row = { id: demoNextId(serverId, all), server: serverId, room, iv, ct, created_at: new Date().toISOString() };
  if (exp != null) row.expires_at = new Date(exp).toISOString();
  all.push(row);
  store.set("hive-demo-rows-" + serverId, JSON.stringify(all.slice(-3000)));
  const bc = new BroadcastChannel("hive-demo-" + serverId);
  bc.postMessage({ type: "row", row });
  bc.close();
  return row;
}
function demoConn(serverId, me, h, pid = null) {
  const bc = new BroadcastChannel("hive-demo-" + serverId);
  const bcP = pid && pid !== serverId ? new BroadcastChannel("hive-demo-" + pid) : null;
  const peers = new Map();
  let tracked = null;
  const load = () => {
    const all = demoRows(serverId).map((r) => (r.server ? r : { ...r, server: serverId }));
    return bcP ? all.concat(demoRows(pid).map((r) => (r.server ? r : { ...r, server: pid }))) : all;
  };
  const byId = (a, b) => a.id - b.id;
  if (bcP) bcP.onmessage = (e) => { const m = e.data || {}; if (m.type === "row") h.row(m.row); };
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
    async send(room, iv, ct, exp = null) { return withExpiry(exp, async (x) => demoInsert(serverId, room, iv, ct, true, x)); },
    track(iv, ct) { tracked = { iv, ct }; announce(); emitPresence(); },
    untrack() { if (!tracked) return; tracked = null; bc.postMessage({ type: "bye", key: me }); emitPresence(); },
    typing(iv, ct) { bc.postMessage({ type: "typing", payload: { iv, ct } }); },
    ack(iv, ct) { bc.postMessage({ type: "ack", payload: { iv, ct } }); },
    // small files (profile pictures, server icons) also go to localStorage, so every demo tab and
    // server finds them after a reload; bigger ones only live in the open tabs
    async upload(path, bytes) {
      files.set(path, bytes); bc.postMessage({ type: "file", path, bytes });
      if (bytes.length < 200000) try { store.set("hive-demo-file-" + path, b64u(bytes)); } catch {}
    },
    fileUrl() { return null; },
    async download(path) {
      if (files.has(path)) return files.get(path);
      const kept = store.get("hive-demo-file-" + path);
      if (kept) return unb64u(kept);
      throw new Error("not in this tab");
    },
    close() { clearInterval(timer); bc.postMessage({ type: "bye", key: me }); bc.close(); if (bcP) bcP.close(); },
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
// style and are emojified separately. wrap: the emoji left as text go in a <span class="emo"> too (message
// text: so hovering one can show its :name:, see emojiHover).
function emojify(root, pack = S.emoji, wrap = false) {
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
      } else if (wrap && EMOJI_TEST.test(segment) && !textStyle) {
        if (buf) { frag.append(buf); buf = ""; }
        const sp = document.createElement("span"); sp.className = "emo"; sp.textContent = segment;
        frag.append(sp);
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
// favorites, settings, and your identity and server list). Nothing to do with your chat name.
// The database side is setup-accounts.sql + setup-accounts-v2.sql: plain Postgres functions
// called with rpc. In demo mode a fake backend in localStorage stands in for it.
//
// Version 2 accounts (all new ones; old ones move over when they sign in) never send the password
// or the recovery code. The browser stretches each one (accountKeys) into "auth", which the
// database stores as a bcrypt hash like a password, and a "vault" AES key that never leaves the
// browser. The browser makes the recovery code itself. See "Your identity on every device" below.
const account = {
  token: store.get("hive-session") || "",
  user: store.get("hive-session-user") || "",
  booted: Promise.resolve(),
  set(token, user) {
    this.token = token; this.user = user;
    store.set("hive-session", token); store.set("hive-session-user", user);
    gifFavs.reset(); gifFavs.load();
    settingsSync.reset(); settingsSync.load();
  },
  clear() {
    this.token = ""; this.user = "";
    store.del("hive-session"); store.del("hive-session-user");
    gifFavs.reset();
    settingsSync.reset();
    serverSync.reset();
    idVault.close();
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
    if (error.code === "28000") { account.clear(); resetRecheck(30000); } // session ended on the server (or the Hive was reset)
    const offline = !error.code && /fetch|network/i.test(error.message || "");
    const e = new Error(offline ? "Couldn't reach the server. Check your connection and try again." : error.message || "Something went wrong.");
    e.code = error.code;
    throw e;
  }
  if (data && typeof data === "object" && typeof data.error === "string") throw new Error(data.error);
  return data;
}
// Demo stand-in for setup-accounts.sql + setup-accounts-v2.sql with the same functions, messages
// and lockout rules. SHA-256 instead of bcrypt: only for trying the app out, never for real accounts.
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
  const rcAuthHash = (n, x) => sha("rc2:" + n + ":" + String(x ?? "")); // v2: rc auth from the browser, as is
  const raise = (msg, code) => { const e = new Error(msg); if (code) e.code = code; throw e; };
  const checkPw = (p) => {
    if (typeof p !== "string" || [...p].length < 8) raise("The password needs at least 8 characters.");
    if (enc.encode(p).length > 72) raise("The password is too long (at most 72 bytes).");
  };
  const checkAuth = (x) => { if (typeof x !== "string" || !/^[0-9a-f]{64}$/.test(x)) raise("This needs the newest version of Hive. Please reload the page."); };
  const checkVault = (v) => { if (v != null && (typeof v !== "object" || Array.isArray(v) || JSON.stringify(v).length > 8192)) raise("Bad vault."); };
  const put = (n, k, v) => { if (v != null) (db.data[n] ||= {})[k] = v; };
  const kdfOf = (u) => u.kdf || 1;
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
  const checkName = (n) => { if (!/^[a-z0-9_.-]{3,24}$/.test(n)) raise("Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore."); };
  const name = String(a.p_username ?? "").trim().toLowerCase();
  switch (fn) {
    case "hive_signup": {
      checkName(name);
      checkPw(a.p_password);
      if (db.users[name]) raise("That username is taken.");
      const code = newCode();
      db.users[name] = { pass: await pwHash(name, a.p_password), rec: await codeHash(name, code), kdf: 1, failed: 0, locked_until: 0, at: Date.now() };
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
    // ---- setup-accounts-v2.sql
    case "hive_kdf": return db.users[name] ? kdfOf(db.users[name]) : 2;
    case "hive_signup_v2": {
      checkName(name);
      checkAuth(a.p_auth); checkAuth(a.p_rc_auth); checkVault(a.p_vault);
      if (db.users[name]) raise("That username is taken.");
      db.users[name] = { pass: await pwHash(name, a.p_auth), rec: await rcAuthHash(name, a.p_rc_auth), kdf: 2, failed: 0, locked_until: 0, at: Date.now() };
      put(name, "vault", a.p_vault);
      const token = await newToken(name); save();
      return { token, username: name };
    }
    case "hive_upgrade_kdf": {
      const n = await needUser(a.p_token);
      checkAuth(a.p_auth); checkAuth(a.p_rc_auth); checkVault(a.p_vault);
      const u = db.users[n];
      if (kdfOf(u) !== 1) raise("This account already uses the new sign-in.");
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.pass !== await pwHash(n, String(a.p_old_password ?? ""))) return fail(u, "The current password is wrong.");
      Object.assign(u, { pass: await pwHash(n, a.p_auth), rec: await rcAuthHash(n, a.p_rc_auth), kdf: 2, failed: 0, locked_until: 0 });
      put(n, "vault", a.p_vault);
      save(); return { ok: true };
    }
    case "hive_recover_vault": {
      const u = db.users[name];
      if (!u) return { error: "Wrong username or recovery code." };
      if (kdfOf(u) !== 2) raise("This account still uses the old sign-in. Please reload the page and try again.");
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.rec !== await rcAuthHash(name, a.p_rc_auth)) return fail(u, "Wrong username or recovery code.");
      u.failed = 0; u.locked_until = 0; save();
      return { vault: db.data[name]?.vault ?? null };
    }
    case "hive_recover_v2": {
      checkAuth(a.p_new_auth); checkAuth(a.p_new_rc_auth); checkVault(a.p_vault);
      const u = db.users[name];
      if (!u) return { error: "Wrong username or recovery code." };
      if (kdfOf(u) !== 2) raise("This account still uses the old sign-in. Please reload the page and try again.");
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.rec !== await rcAuthHash(name, a.p_rc_auth)) return fail(u, "Wrong username or recovery code.");
      Object.assign(u, { pass: await pwHash(name, a.p_new_auth), rec: await rcAuthHash(name, a.p_new_rc_auth), failed: 0, locked_until: 0 });
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === name) delete db.sessions[k];
      put(name, "vault", a.p_vault);
      const token = await newToken(name); save();
      return { token, username: name };
    }
    case "hive_change_auth": {
      const n = await needUser(a.p_token);
      checkAuth(a.p_new_auth); checkVault(a.p_vault);
      const u = db.users[n];
      if (kdfOf(u) !== 2) raise("This account still uses the old sign-in. Please sign in again first.");
      const l = lockedMsg(u); if (l) return { error: l };
      if (u.pass !== await pwHash(n, String(a.p_old_auth ?? ""))) return fail(u, "The current password is wrong.");
      Object.assign(u, { pass: await pwHash(n, a.p_new_auth), failed: 0, locked_until: 0 });
      const mine = await sha(a.p_token);
      for (const [k, s] of Object.entries(db.sessions)) if (s.u === n && k !== mine) delete db.sessions[k];
      put(n, "vault", a.p_vault);
      save(); return { ok: true };
    }
    // ----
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

// ---------- Your identity on every device: account keys and the vault ----------
// accountKeys(secret, salt): master = PBKDF2-SHA256(secret, salt, 600 000 rounds), then
//   auth  = HKDF(master, "hive/auth")  as 64 hex chars: what the database gets instead of the secret
//   vault = HKDF(master, "hive/vault") as an AES-GCM key: never leaves the browser
// password: salt "hive/v2/" + username; recovery code (normalized: no dashes or spaces, upper case):
// salt "hive/v2-rc/" + username. WebCrypto runs PBKDF2 off the main thread, so the page stays usable.
//
// The vault key VK (32 random bytes) encrypts what the account keeps for you. Account data:
//   vault    {v:1, id, pw:{iv,ct}, rc:{iv,ct}}  VK sealed with the password's and the recovery
//            code's vault key (AES-GCM, AAD "hive/vault/pw" / "hive/vault/rc", content {k: b64u(VK)});
//            id = b64u(sha256("hive/vault-id|" + VK))[:16], to notice a VK that was replaced
//   identity {v:1, vid, iv, ct}  {v:1, priv, pub} (my signing key as JWK), AAD "hive/identity/v1"
//   servers  {v:1, vid, iv, ct}  {v:1, list:[{id, secret, name, at}], gone:{id: ms}}, AAD "hive/servers/v1"
// vid = the vault id it was sealed under. VK is kept in this browser while signed in
// ("hive-vault-key", next to the identity and server secrets it protects), never in the account.
// Password change: VK sealed again under the new password (the code's wrap stays). Recovery: VK
// unsealed with the code, sealed again under the new password and a NEW code the browser makes.
const KDF_ROUNDS = 600000;
const CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 characters without 0/O/1/I: byte % 32 is unbiased
function newRecoveryCode() { // XXXX-XXXX-XXXX-XXXX, 80 bits
  return [...crypto.getRandomValues(new Uint8Array(16))].map((x, i) => (i && i % 4 === 0 ? "-" : "") + CODE_ABC[x % 32]).join("");
}
const normCode = (c) => String(c ?? "").replace(/[\s-]/g, "").toUpperCase();
async function accountKeys(secret, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const master = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: KDF_ROUNDS }, base, 256);
  const hk = await crypto.subtle.importKey("raw", master, "HKDF", false, ["deriveBits", "deriveKey"]);
  const info = (s) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(s) });
  return {
    auth: hex(await crypto.subtle.deriveBits(info("hive/auth"), hk, 256)),
    vault: await crypto.subtle.deriveKey(info("hive/vault"), hk, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
  };
}
const pwKeys = (user, pw) => accountKeys(String(pw).normalize("NFC"), "hive/v2/" + user);
const rcKeys = (user, code) => accountKeys(normCode(code), "hive/v2-rc/" + user);
async function vaultIdOf(raw) {
  const b = new Uint8Array([...enc.encode("hive/vault-id|"), ...raw]);
  return b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", b))).slice(0, 16);
}
// the vault record: VK sealed under the password's vault key and the code's (or a kept rc wrap)
async function wrapVault(raw, pwVault, rcVault, rcWrap = null) {
  return { v: 1, id: await vaultIdOf(raw), pw: await seal(pwVault, "hive/vault/pw", { k: b64u(raw) }), rc: rcWrap || await seal(rcVault, "hive/vault/rc", { k: b64u(raw) }) };
}
// VK from a vault record with the password's ("pw") or the code's ("rc") vault key, or null
async function unwrapVault(v, key, which) {
  if (!v || typeof v !== "object" || !v[which]) return null;
  try {
    const raw = unb64u((await unseal(key, "hive/vault/" + which, v[which].iv, v[which].ct)).k);
    return raw.length === 32 ? raw : null;
  } catch { return null; }
}
const idVault = {
  raw: null, key: null, id: "",
  async open(raw) {
    this.key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    this.raw = raw; this.id = await vaultIdOf(raw);
    store.set("hive-vault-key", b64u(raw));
  },
  async restore() {
    const r = store.get("hive-vault-key");
    if (!r || !account.token) return this.close();
    try { await this.open(unb64u(r)); } catch (e) { console.error(e); this.close(); }
  },
  close() { this.raw = this.key = null; this.id = ""; store.del("hive-vault-key"); },
  async seal(name, obj) { return { v: 1, vid: this.id, ...(await seal(this.key, "hive/" + name + "/v1", obj)) }; },
  // undefined: nothing there (or sealed under an older vault key); throws when it doesn't open
  async unseal(name, blob) {
    if (!blob || typeof blob !== "object" || blob.vid !== this.id || !this.key) return undefined;
    return unseal(this.key, "hive/" + name + "/v1", blob.iv, blob.ct);
  },
};

// keys this device used before it took over my account's identity (newest first, "hive-identity-prev"):
// rekeySync moves my roles from them to my current key, server by server
let prevIdsP = null;
function prevIdentities() {
  if (!prevIdsP) prevIdsP = (async () => {
    const out = [];
    for (const p of store.json("hive-identity-prev", [])) {
      try {
        const priv = await crypto.subtle.importKey("jwk", p.priv, ECDSA, false, ["sign"]);
        const pub = await crypto.subtle.importKey("jwk", p.pub, ECDSA, true, ["verify"]);
        const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pub));
        out.push({ uid: await uidOf(raw), pk: b64u(raw), priv });
      } catch (e) { console.error(e); }
    }
    return out;
  })();
  return prevIdsP;
}
const sameJwk = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y;
// After signing in (and on every start while signed in): the account's identity becomes this
// device's. None in the account yet: this device's is uploaded. A different one here: it's kept in
// hive-identity-prev (so its roles can move over with a rekey), the account's takes its place, the
// account's servers go into the saved list, and the page reloads. Resolves true when reloading.
async function identitySync() {
  const token = account.token;
  if (!token || !idVault.key) return false;
  await loadIdentity();
  const local = store.json("hive-identity", null);
  const blob = await accountRpc("hive_get", { p_token: token, p_key: "identity" });
  const acc = await idVault.unseal("identity", blob);
  if (token !== account.token) return false;
  if (acc === undefined) {
    if (!local || !local.priv || !local.pub) return false;
    await accountRpc("hive_set", { p_token: token, p_key: "identity", p_value: await idVault.seal("identity", { v: 1, priv: local.priv, pub: local.pub, epriv: local.epriv, epub: local.epub }) });
    store.set("hive-identity", JSON.stringify({ ...local, acct: account.user })); // whose it is now, see below
    return false;
  }
  if (!acc || !acc.priv || !acc.pub) throw new Error("The identity saved in your account can't be read.");
  if (local && sameJwk(acc.pub, local.pub)) {
    if (local.acct !== account.user) store.set("hive-identity", JSON.stringify({ ...local, acct: account.user }));
    // the same identity: its ECDH key pair (protected servers) is the account's. An account identity
    // from before ECDH keys gets this device's; one that has a pair replaces this device's.
    if (!acc.epub && local.epub) await accountRpc("hive_set", { p_token: token, p_key: "identity", p_value: await idVault.seal("identity", { ...acc, epriv: local.epriv, epub: local.epub }) });
    else if (acc.epub && acc.epriv && !sameJwk(acc.epub, local.epub)) {
      await crypto.subtle.importKey("jwk", acc.epriv, ECDH, true, ["deriveBits"]); // throws on junk
      await adoptEcdh(acc.epriv, acc.epub);
      for (const s of S.servers.values()) { protRescan(s); rosterSync(s); } // keys wrapped to it, my roster entry
    }
    return false;
  }
  await crypto.subtle.importKey("jwk", acc.priv, ECDSA, true, ["sign"]); // throws on junk, before anything changes
  await crypto.subtle.importKey("jwk", acc.pub, ECDSA, true, ["verify"]);
  // a guest's automatic "Guest-1234" isn't a name the account's identity should take into its
  // servers (rosterSync posts nothing until a name is set)
  if (GUEST && /^Guest-\d{4}$/.test(store.get("hive-name") || "")) store.del("hive-name");
  // This device's identity becomes a previous one (its roles, and ownership, move to the account's
  // identity on the next start, see rekeySync) only when it was this device's own or this account's.
  // One that belongs to ANOTHER account (someone signed out here, then someone else signed in) is
  // just replaced: it stays in its own account, and nothing of theirs moves to the new person.
  // A guest that never joined anything has nothing to hand over: its throwaway identity is just dropped.
  if (local && local.priv && local.pub && (!local.acct || local.acct === account.user) && !(GUEST && !S.order.length)) {
    const prev = store.json("hive-identity-prev", []).filter((p) => p && !sameJwk(p.pub, local.pub) && !sameJwk(p.pub, acc.pub));
    prev.unshift({ at: Date.now(), priv: local.priv, pub: local.pub });
    store.set("hive-identity-prev", JSON.stringify(prev.slice(0, 5)));
  }
  // the account's ECDH pair comes along when it has one; otherwise the next start makes one, and the
  // sync after it puts it in the account
  const ecdh = acc.epriv && acc.epub ? { epriv: acc.epriv, epub: acc.epub } : {};
  store.set("hive-identity", JSON.stringify({ v: 1, at: Date.now(), priv: acc.priv, pub: acc.pub, ...ecdh, acct: account.user }));
  await serverSync.sync({ join: false }).catch((e) => console.error(e)); // the account's servers: joined after the reload
  await Promise.allSettled([gifFavs.flush(), settingsSync.flush()]);
  try { sessionStorage.setItem("hive-switched", "1"); } catch {}
  location.reload();
  return true;
}
// After a sign-in: identity first (it may reload the page), then the server list.
// afterSignIn.last: the latest run (a guest's "Keep it" waits for its upload before moving in)
async function afterSignIn() {
  if (!account.token || !idVault.key || !S.serversLoaded) return;
  const run = (async () => {
    try {
      if (await identitySync()) return;
      await serverSync.sync();
      if (DM.ready) { await socialSync.sync(); dirPublish().catch((e) => console.error(e)); } // friends and DMs, the username directory
    } catch (e) { console.error(e); toast("Couldn't sync your identity and servers: " + e.message); }
  })();
  afterSignIn.last = run;
  return run;
}

// ---- server list on the account (key "servers", sealed with VK)
// One entry per server {id, secret, name, at: when I joined}, and gone {id: when I left}. Merging is
// last-writer-wins per server: an entry counts while it is newer than its "gone" time. So joining
// (anywhere) adds a server, leaving (anywhere) removes it, and two devices never undo each other.
// A server I left elsewhere stays on a device that still has it, it just isn't re-added to the account.
// Each sync reads the account's list, joins what this device is missing, and writes the union back
// when it changed. saveServers() calls touch(): writes are 2 s apart at most once.
const SERVERS_GONE = "hive-servers-gone"; // this device's leaves {server id: ms}
function noteLeft(id) {
  const gone = store.json(SERVERS_GONE, {});
  gone[id] = Date.now();
  store.set(SERVERS_GONE, JSON.stringify(Object.fromEntries(Object.entries(gone).sort((a, b) => b[1] - a[1]).slice(0, 500))));
}
const serverSync = {
  timer: 0, gen: 0, busy: Promise.resolve(),
  touch() {
    if (!account.token || !idVault.key || !S.serversLoaded) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 2000);
  },
  reset() { clearTimeout(this.timer); this.timer = 0; this.gen++; },
  flush() { return this.timer ? this.sync() : this.busy; },
  sync(opts) {
    clearTimeout(this.timer); this.timer = 0;
    const g = this.gen;
    this.busy = this.busy.then(() => (g === this.gen ? this.run(opts) : null)).catch((e) => console.error(e));
    return this.busy;
  },
  async run({ join = true } = {}) {
    const token = account.token, g = this.gen;
    if (!token || !idVault.key) return;
    const blob = await accountRpc("hive_get", { p_token: token, p_key: "servers" });
    const acc = (await idVault.unseal("servers", blob)) || { list: [], gone: {} }; // throws (and writes nothing) when it doesn't open
    if (g !== this.gen) return;
    const entry = (e) => ({ id: e.id, secret: e.secret, name: clean(e.name, 60) || "Server", at: Number(e.at) || 1 });
    const accList = (Array.isArray(acc.list) ? acc.list : []).filter((e) => e && typeof e.id === "string" && secretFrom(e.secret)).map(entry);
    const accGone = acc.gone && typeof acc.gone === "object" ? acc.gone : {};
    const gone = { ...accGone };
    for (const [id, t] of Object.entries(store.json(SERVERS_GONE, {}))) if (!(gone[id] >= t)) gone[id] = t;
    const byId = new Map(accList.map((e) => [e.id, e]));
    for (const id of S.order) {
      const s = S.servers.get(id), old = byId.get(id);
      byId.set(id, entry({ id, secret: s.secret, name: s.name, at: Math.max(s.joinedAt || 1, old ? old.at : 0) }));
    }
    const live = [...byId.values()].filter((e) => !(gone[e.id] >= e.at));
    const missing = live.filter((e) => !S.servers.has(e.id));
    if (missing.length && !join) { // before a reload: into the saved list, the next start joins them
      const saved = store.json("hive-servers", []);
      store.set("hive-servers", JSON.stringify([...saved, ...missing.map((e) => ({ secret: e.secret, name: e.name, at: e.at }))]));
    } else if (missing.length) {
      let n = 0;
      for (const e of missing) {
        if (g !== this.gen) return;
        try { await addServer(e.secret, e.name, e.at); n++; } catch (err) { console.error(err); }
      }
      if (n) {
        toast(n === 1 ? "Joined 1 server from your account" : `Joined ${n} servers from your account`);
        if (!S.current && S.order.length) openServer(S.order[0]); else renderRail();
      }
    }
    if (g !== this.gen || token !== account.token) return;
    const goneOut = Object.fromEntries(Object.entries(gone).filter(([, t]) => Number.isFinite(t)).sort((a, b) => b[1] - a[1]).slice(0, 500));
    const value = { v: 1, list: live, gone: goneOut };
    if (blob && canon(value) === canon({ v: 1, list: accList, gone: accGone })) return; // nothing new
    await accountRpc("hive_set", { p_token: token, p_key: "servers", p_value: await idVault.seal("servers", value) });
  },
};

async function accountBoot() {
  await idVault.restore();
  if (!account.token) return;
  try {
    const me = await accountRpc("hive_whoami", { p_token: account.token });
    if (!me) { account.clear(); toast("You were signed out of your Hive account"); resetRecheck(30000); return; }
    if (me.username !== account.user) { account.user = me.username; store.set("hive-session-user", me.username); }
    gifFavs.load();
    settingsSync.load();
    if (idVault.key) { // the vault key may have been replaced on another device (recovery without a readable vault)
      const v = await accountRpc("hive_get", { p_token: account.token, p_key: "vault" });
      if (!v || v.id !== idVault.id) { idVault.close(); toast("Sign in again on this device to keep your identity and servers in sync"); }
    }
  } catch (e) { console.error(e); } // offline: keep the session, try again later
}
// boot hook, once the saved servers are loaded
async function accountAfterServers() {
  await account.booted;
  S.serversLoaded = true;
  let switched = false;
  try { switched = sessionStorage.getItem("hive-switched") === "1"; sessionStorage.removeItem("hive-switched"); } catch {}
  if (switched) toast(GUEST ? "This tab now uses the identity of your Hive account" : "This device now uses the identity of your Hive account");
  await afterSignIn();
}
async function signOut() {
  const t = account.token;
  await gifFavs.flush();
  await settingsSync.flush();
  await serverSync.flush();
  account.clear(); // keeps this device's identity and servers
  toast("Signed out");
  try { await accountRpc("hive_logout", { p_token: t }); } catch (e) { console.error(e); }
}
// for settingsMenu: spread into its items
function accountMenuItems() {
  if (GUEST && !account.token) return ["-", { title: "Guest: only in this tab" }, { label: "Keep it: make an account", icon: "👤", run: guestKeep }, { label: "Sign in (this tab only)", icon: "🔑", run: () => accountDialog("signin") }, { label: "Leave guest mode", icon: "⎋", run: guestLeave }];
  if (!account.token) return ["-", { label: "Sign in or create account", icon: "👤", run: () => accountDialog("signin") }];
  return [
    "-",
    { title: "Signed in as " + account.user },
    ...(idVault.key ? [] : [{ label: "Sync identity and servers…", icon: "🔐", run: () => accountDialog("signin", { reason: "Enter your password once on this device to keep your identity and server list in sync." }) }]),
    { label: "Change password", icon: "🔑", run: () => accountDialog("change") },
    { label: "Sign out", icon: "⎋", run: signOut },
  ];
}
// v1 account -> v2, right after a v1 sign-in or recovery with the real password: a new recovery
// code (made here), auth for both, and a new vault. Returns {code, raw} or null when it didn't work.
async function upgradeAccount(token, user, password) {
  try {
    const code = newRecoveryCode();
    const [pk, rk] = await Promise.all([pwKeys(user, password), rcKeys(user, code)]);
    const raw = crypto.getRandomValues(new Uint8Array(32));
    await accountRpc("hive_upgrade_kdf", { p_token: token, p_old_password: password, p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
    return { code, raw };
  } catch (e) { console.error(e); return null; }
}
// Sign in / create account / recovery code / change password, all in one dialog.
// Resolves true once signed in (after the recovery code has been saved, for new codes).
function accountDialog(mode = "signin", { reason = "" } = {}) {
  let dlg = $("dlgAccount");
  if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "dlgAccount"; dlg.className = "acc-dlg"; document.body.append(dlg); }
  if (dlg.open) dlg.close();
  return new Promise((resolve) => {
    let done = false, lockClose = false, sync = false; // sync: signed in with a vault key, sync the identity when done
    const finish = (v) => {
      if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v);
      if (v && sync) afterSignIn();
    };
    dlg.oncancel = (e) => { if (lockClose) e.preventDefault(); else finish(false); };
    const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
    const field = (label, props) => {
      const input = el("input", { spellcheck: false, ...props });
      input.setAttribute("autocapitalize", "none");
      if (props.type !== "password") return { row: el("label", { className: "acc-field" }, el("span", { textContent: label }), input), input };
      // password fields get an eye button that shows or hides what was typed
      const eye = el("button", { type: "button", className: "acc-eye" });
      const eyeSet = (shown) => {
        input.type = shown ? "text" : "password";
        eye.title = shown ? "Hide password" : "Show password";
        eye.setAttribute("aria-label", eye.title);
        eye.setAttribute("aria-pressed", String(shown));
        eye.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>' + (shown ? '<path d="M4 4l16 16"/>' : "") + "</svg>";
      };
      eyeSet(false);
      eye.onclick = () => {
        const at = [input.selectionStart, input.selectionEnd];
        eyeSet(input.type === "password");
        input.focus();
        try { input.setSelectionRange(at[0], at[1]); } catch {}
      };
      return { row: el("label", { className: "acc-field" }, el("span", { textContent: label }), el("div", { className: "acc-pw" }, input, eye)), input };
    };
    const link = (text, to) => { const b = el("button", { type: "button", className: "link-btn", textContent: text }); b.onclick = () => show(to); return b; };
    // signed in: the session, and the vault key when there is one
    const signedIn = async (token, user, raw) => {
      const old = account.token;
      account.set(token, user);
      if (old && old !== token) accountRpc("hive_logout", { p_token: old }).catch(() => {});
      if (raw) { await idVault.open(raw); sync = true; } else idVault.close();
    };
    // A guest tab may sign in: the account's identity replaces the throwaway guest one inside this
    // tab (sessionStorage), and this browser's own Hive is never touched. Sending the guest back to
    // the device's Hive to sign in would merge whoever's Hive that is into the account (identitySync
    // makes it a previous identity, rekeySync hands its roles over), on a shared computer someone else's.
    const show = (m) => {
      mode = m;
      dlg.textContent = "";
      const form = el("form", { noValidate: true });
      const err = el("p", { className: "acc-err" }); err.setAttribute("role", "alert"); err.hidden = true;
      const wait = el("p", { className: "acc-wait", textContent: "Securing your password on this device…" }); wait.hidden = true;
      const user = field("Username", { autocomplete: "username", maxLength: 24, value: account.user || "" });
      const pw = field(m === "change" ? "Current password" : "Password", { type: "password", autocomplete: m === "signin" || m === "change" ? "current-password" : "new-password", maxLength: 200 });
      const pwNew = field(m === "signup" ? "Password" : "New password", { type: "password", autocomplete: "new-password", maxLength: 200 });
      const pw2 = field(m === "signup" ? "Password again" : "New password again", { type: "password", autocomplete: "new-password", maxLength: 200 });
      const code = field("Recovery code", { autocomplete: "off", maxLength: 40, placeholder: "XXXX-XXXX-XXXX-XXXX" });
      const ok = el("button", { className: "primary", type: "submit" });
      const cancel = el("button", { type: "button", className: "ghost", textContent: "Cancel" }); cancel.onclick = () => finish(false);
      const T = {
        signin: ["Sign in", reason || "Your Hive account keeps your identity, servers, GIF favorites and settings on all your devices.", [user, pw], "Sign in"],
        signup: ["Create an account", (GUEST ? "Your guest identity, servers and settings move into it, so they outlive this tab. " : "") + "Just a username and a password, no email. You'll get a recovery code to keep. Your password never leaves this device.", [user, pwNew, pw2], "Create account"],
        recover: ["Reset your password", "Use the recovery code you saved when you made the account. You'll get a new code afterwards.", [user, code, pwNew, pw2], "Reset password"],
        change: ["Change password", "Signed in as " + account.user + ". Your other devices will be signed out.", [pw, pwNew, pw2], "Change password"],
      }[m];
      ok.textContent = T[3];
      form.append(el("h3", { textContent: T[0] }), el("p", { className: "muted", textContent: T[1] }), ...T[2].map((f) => f.row), err, wait);
      const links = el("div", { className: "acc-links" });
      if (m === "signin") links.append(link("Create an account", "signup"), link("Forgot password? Use your recovery code", "recover"));
      if (m === "signup" || m === "recover") links.append(link("I have an account, sign in", "signin"));
      if (links.childElementCount) form.append(links);
      form.append(el("div", { className: "row end" }, cancel, ok));
      const say = (msg) => { err.textContent = msg; err.hidden = !msg; };
      const upgraded = "Hive accounts got safer: your password and recovery code now never leave your devices. So your account has a NEW recovery code, and the old one no longer works.";
      form.onsubmit = async (e) => {
        e.preventDefault();
        say("");
        const u = m === "change" ? account.user : user.input.value.trim().toLowerCase();
        if (m !== "change" && !/^[a-z0-9_.-]{3,24}$/.test(u)) return say(m === "signup" ? "Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore." : "Enter your username.");
        if (m === "signin" && !pw.input.value) return say("Enter your password.");
        if (m === "change" && !pw.input.value) return say("Enter your current password.");
        if (m === "recover" && normCode(code.input.value).length !== 16) return say("The recovery code has 16 letters and numbers, like ABCD-EFGH-JKLM-NPQR.");
        if (m !== "signin") {
          if ([...pwNew.input.value].length < 8) return say("The password needs at least 8 characters.");
          if (pwNew.input.value !== pw2.input.value) return say("The two passwords don't match.");
        }
        ok.disabled = true; ok.classList.add("busy"); wait.hidden = false;
        try {
          if (m === "signin") {
            const password = pw.input.value;
            const kdf = await accountRpc("hive_kdf", { p_username: u });
            if (kdf === 1) { // an old account: this sign-in sends the password one last time, then it moves to v2
              const r = await accountRpc("hive_login", { p_username: u, p_password: password });
              const up = await upgradeAccount(r.token, r.username, password);
              await signedIn(r.token, r.username, up && up.raw);
              if (up) showCode(up.code, "Signed in", upgraded); else { toast("Signed in as " + r.username); finish(true); }
            } else {
              const pk = await pwKeys(u, password);
              const r = await accountRpc("hive_login", { p_username: u, p_password: pk.auth });
              const v = await accountRpc("hive_get", { p_token: r.token, p_key: "vault" });
              const raw = await unwrapVault(v, pk.vault, "pw");
              await signedIn(r.token, r.username, raw);
              if (!raw) toast("Signed in, but your identity vault couldn't be opened"); else toast("Signed in as " + r.username);
              finish(true);
            }
          } else if (m === "signup") {
            const rc = newRecoveryCode();
            const [pk, rk] = await Promise.all([pwKeys(u, pwNew.input.value), rcKeys(u, rc)]);
            const raw = crypto.getRandomValues(new Uint8Array(32));
            const r = await accountRpc("hive_signup_v2", { p_username: u, p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
            await signedIn(r.token, r.username, raw);
            showCode(rc, "Account created");
          } else if (m === "recover") {
            const kdf = await accountRpc("hive_kdf", { p_username: u });
            if (kdf === 1) { // an old account: recover the old way (code and password go to the database one last time), then v2
              const r = await accountRpc("hive_recover", { p_username: u, p_code: code.input.value, p_new_password: pwNew.input.value });
              const up = await upgradeAccount(r.token, r.username, pwNew.input.value);
              await signedIn(r.token, r.username, up && up.raw);
              showCode(up ? up.code : r.recovery_code, "Password changed", up ? upgraded : "");
            } else {
              const old = await rcKeys(u, code.input.value);
              const { vault: v } = await accountRpc("hive_recover_vault", { p_username: u, p_rc_auth: old.auth });
              // no readable vault: a new, empty one (this device's identity and servers fill it)
              const raw = (await unwrapVault(v, old.vault, "rc")) || crypto.getRandomValues(new Uint8Array(32));
              const rc = newRecoveryCode();
              const [pk, rk] = await Promise.all([pwKeys(u, pwNew.input.value), rcKeys(u, rc)]);
              const r = await accountRpc("hive_recover_v2", { p_username: u, p_rc_auth: old.auth, p_new_auth: pk.auth, p_new_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
              await signedIn(r.token, r.username, raw);
              showCode(rc, "Password changed", "Your old recovery code no longer works.");
            }
          } else {
            const token = account.token;
            const kdf = await accountRpc("hive_kdf", { p_username: u });
            if (kdf === 1) { // an old account: the new password moves it to v2 at the same time
              const rc = newRecoveryCode();
              const [pk, rk] = await Promise.all([pwKeys(u, pwNew.input.value), rcKeys(u, rc)]);
              const raw = crypto.getRandomValues(new Uint8Array(32));
              await accountRpc("hive_upgrade_kdf", { p_token: token, p_old_password: pw.input.value, p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) });
              await idVault.open(raw); sync = true;
              showCode(rc, "Password changed", upgraded);
            } else {
              const [ok0, nk] = await Promise.all([pwKeys(u, pw.input.value), pwKeys(u, pwNew.input.value)]);
              const v = await accountRpc("hive_get", { p_token: token, p_key: "vault" });
              let raw = await unwrapVault(v, ok0.vault, "pw");
              if (!raw && v && idVault.raw && v.id === idVault.id) raw = idVault.raw;
              const nv = raw && v && v.rc ? await wrapVault(raw, nk.vault, null, v.rc) : null; // the code's wrap stays
              await accountRpc("hive_change_auth", { p_token: token, p_old_auth: ok0.auth, p_new_auth: nk.auth, p_vault: nv });
              if (raw && !idVault.key) { await idVault.open(raw); sync = true; }
              toast("Password changed"); finish(true);
            }
          }
        } catch (e2) {
          say(e2.message);
          if (!account.token && m === "change") { finish(false); toast(e2.message); }
        } finally { ok.disabled = false; ok.classList.remove("busy"); wait.hidden = true; }
      };
      dlg.append(form);
      if (!dlg.open) dlg.showModal();
      (m === "change" ? pw.input : m === "signin" && user.input.value ? pw.input : user.input).focus();
    };
    // the new recovery code; can't be closed until "I saved it" is ticked
    const showCode = (codeText, title, note = "") => {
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
        ...(note ? [el("p", { className: "acc-note", textContent: note })] : []),
        el("p", { textContent: "This code is the ONLY way back into your account if you forget your password. Nobody can reset it for you, and without it your identity and synced server list are gone. Keep it somewhere safe, like a password manager. You won't see it again." }),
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
function closeGifs() { const p = $("gifPanel"); if (p) motion.out(p); }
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
    return { secret: s.secret, name: s.name, at: s.joinedAt };
  })));
  serverSync.touch(); // the server list on my account
}

// ---------- server lifecycle ----------
// at: when I joined (for the server list on my account); saved servers keep theirs
// opts.dm: a DM or group DM server (friends and direct messages): not on the rail, not in the server list
async function addServer(secret, cachedName, at = Date.now(), opts = {}) {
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
    joinedAt: at,
  };
  govInit(s); // s.me becomes my signing uid; the old random id stays as s.lme
  protInit(s); // my keys for it, if it is (or becomes) a protected server
  if (opts.dm) dmInit(s, opts.dm);
  S.servers.set(s.id, s);
  if (!opts.dm) { S.order.push(s.id); saveServers(); }
  else await dmChannel(s); // a 1-on-1 DM's channel, before its rows arrive

  const handlers = {
    row: (row) => enqueue(s, () => handleRow(s, row, true)),
    presence: (list) => onPresence(s, list),
    typing: (p) => onTyping(s, p),
    ack: (p) => onAck(s, p),
    status: (st) => { s.status = st; if (st === "SUBSCRIBED") { catchUp(s); catchUpThreads(s); if (s.ready) askAcks(s); } renderStatus(); }, // askAcks: what I missed while the socket was down
  };
  s.conn = DEMO ? demoConn(s.id, me, handlers, s.pid) : supabaseConn(s.id, me, handlers, s.pid);
  // every post goes through postRow: straight in for a legacy server, through hive_post once protected
  s.rawSend = s.conn.send.bind(s.conn);
  s.conn.send = (room, iv, ct, exp = null) => postRow(s, room, iv, ct, null, exp);

  // the WHOLE settings log, oldest id first: a window of the newest rows could be pushed out by junk
  try { await readMeta(s, false); }
  catch (e) { console.error(e); toast("Couldn't load server " + s.name); }
  if (!s.metaLastId && Date.now() - at > 60000) resetRecheck(30000); // a server I had for a while, now empty: maybe the Hive was reset
  s.ready = true;
  trackMe(s); // after the settings log: a protected server's presence is sealed with its current key
  await govAfterLoad(s);
  renderRail();
  return s;
}

function enqueue(s, fn) {
  s.queue = s.queue.then(fn).catch((e) => console.error(e));
  return s.queue;
}

// prot: a protected server (setup-servers.sql): registered first, its rows only go through the gate
// from the very first one, and invites instead of the secret link
async function createServer(name, prot = false) {
  const secret = rand(32);
  let keys = null, id = null;
  if (prot) {
    const d = await deriveServer(secret);
    id = d.id;
    keys = { k: {}, m: { 0: rand(32) }, o: rand(32) };
    await serverRpc("hive_server_register", {
      p_proof: d.proof, p_epoch: 0, p_write_hash: await sha256hex(d.wt0), p_manage_hash: await sha256hex(keys.m[0]),
      p_owner_hash: await sha256hex(keys.o), p_knock_room: d.knockRoom, p_knock_hash: await sha256hex(d.knockToken),
    });
    store.set("hive-keys-" + d.id, JSON.stringify(keys));
    PROT.creating.add(d.id); // addServer marks it: posts go through hive_post before the protect event is in
  }
  let s;
  try {
    s = await addServer(secret, name);
    await sendMeta(s, { k: "genesis", name }); // the very first row: I own it, unsigned changes never count
    if (prot) await postKeyRows(s, 0, [{ u: s.me, ek: ID.ek, x: { e: 0, m: keys.m[0], o: keys.o } }], { k: "protect", pid: s.pid });
  } finally { if (id) { PROT.creating.delete(id); if (s) s.preProt = false; } }
  await sendMeta(s, { k: "server", name });
  await sendMeta(s, { k: "channel", id: rand(12), name: "general" });
  await rosterSync(s);
  await openServer(s.id);
  if (prot) {
    try { copy(await createInvite(s, 604800, 0), "Server made. An invite link (7 days) is copied: send it to your friends"); }
    catch (e) { console.error(e); toast("Server made. Make an invite in Server settings → Invites"); }
  } else copy(inviteUrl(s.secret), "Server made. Invite link copied, send it to your friends");
}

function leaveServer(s) {
  if (T.s === s) closeThread();
  store.del(rememberKey(s));
  store.del(seenKey(s)); SEEN.mem.delete(s.id); SEEN.loose.delete(s.id);
  s.conn.close();
  S.servers.delete(s.id);
  S.order = S.order.filter((id) => id !== s.id);
  if (s.dm) dmLeft(s); else noteLeft(s.id); // off my account's server list too (DMs: off the DM list)
  saveServers();
  store.del("hive-chan-" + s.id);
  store.del(closedKey(s));
  if (S.current === s.id) {
    S.current = null;
    clearHash();
    if (s.dm) openHome(); else if (S.order.length) openServer(S.order[0]); else renderAll();
  } else renderRail();
}

async function sendMeta(s, obj, who = null) {
  const payload = await signEvent(s, s.metaRoom, { ...obj, by: s.lme, n: S.name }, who);
  // key events are sealed with kx (layer "x"), everything else with the current server key
  const row = await sendSealed(s, s.metaRoom, payload, KEY_KINDS.has(obj.k) ? "x" : null);
  await enqueue(s, () => handleRow(s, row, false));
  return row;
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
    if (m.ann === true && s.g) setChan(s.g, m.id, { ann: true }); // announcement channel
    if ((m.type === "forum" || m.type === "media") && s.g) setChan(s.g, m.id, { type: m.type }); // forum / media channel (channel features)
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
    applyServerSetting(s, m.key, m.value, m); // who may: authorize()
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
// all: channels I can't see too (reordering must keep their places)
function sideGroups(s, all = false) {
  const groups = [{ cat: null, chs: [] }], byCat = new Map();
  for (const id of s.catOrder) { const g = { cat: id, chs: [] }; groups.push(g); byCat.set(id, g); }
  for (const chId of s.chOrder) if (all || canSee(s, chId)) (byCat.get(catOf(s, chId)) || groups[0]).chs.push(chId);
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
// Roster, self-signed: {k:"member", name} (join), {k:"profile", name}, {k:"leave"} (+ profile fields, see profiles)
// Moderation (honest clients; the invite link still works): {k:"kick", uid, reason}, {k:"ban", uid, reason},
//   {k:"unban", uid}, {k:"timeout", uid, until: ms (in the past = lifted), reason}. Need KICK / BAN / TIMEOUT
//   and the target below the actor's top role (never the owner). Banned: everything they send after the
//   ban row is dropped and their joins are refused. Timed out (until > the row's time): no permissions.
// Nicknames: {k:"nick", uid, nick}
// Welcome screen (Manage server): {k:"welcome", on, rules (2000 chars), roles: [self-assignable rid]}; a role
//   only qualifies when it's below the actor and carries nothing beyond Send/React/Attach/Create invite.
//   {k:"self-roles", roles} (signed by the member): their self-assignable roles become exactly these.
//   Members who joined after it was turned on must accept the rules before their composer unlocks
//   (honest clients, accepted per browser).
// Channels (Manage channels): {k:"channel-settings", id, slow: seconds (SLOW_STEPS), ann: bool} (fields left out
//   stay), and {k:"channel", ..., ann: true} at creation. Kept in g.chans (id -> {slow, ann, ow}), so the
//   permission history (authAt) has them too.
// Channel permission overrides (Manage channels): {k:"channel-perms", id, t: "r" (role, "everyone" too) | "m"
//   (member), tid, a: allowed bits, d: denied bits} (both 0 removes it). Only OW_BITS; nobody but the owner
//   sets bits they don't have themselves, or touches roles/members at or above their own top role.
//   Applied in permsIn (chanPerms) in Discord's order: @everyone's override, then all of the member's
//   role overrides together (deny, then allow), then the member's own override.
// New key for the same person (signed in to their Hive account on a device that had its own key):
//   {k:"rekey", newPk, nsig}  signed by the OLD key; nsig = the NEW key's ECDSA signature over
//   "hive-rekey|" + server id + "|" + old uid + "|" + newPk (the new key agrees). Moves the old uid's
//   roster entry, roles, ownership and ban to the new uid and retires the old uid (no permissions
//   from then on, no second rekey). Ignored when the new uid already exists in the server (roster,
//   roles, owner, ban, or any earlier rekey), so nobody can push roles onto someone else or merge
//   two identities' roles.
// Server profile: {k:"server-profile", desc, icon, banner} (Manage server; fields left out stay as they were,
//   older clients only send desc). icon/banner: image refs encrypted with the server key, see profiles.
// Messages in channels and threads are checked against the state as of their row id (authAt).
const P = {
  ADMIN: 1 << 0, MANAGE_SERVER: 1 << 1, MANAGE_ROLES: 1 << 2, MANAGE_CHANNELS: 1 << 3, KICK: 1 << 4, BAN: 1 << 5,
  MANAGE_MESSAGES: 1 << 6, MENTION_EVERYONE: 1 << 7, CREATE_INVITE: 1 << 8, VIEW_AUDIT_LOG: 1 << 9,
  MANAGE_NICKNAMES: 1 << 10, MANAGE_THREADS: 1 << 11, SEND: 1 << 12, REACT: 1 << 13, ATTACH: 1 << 14, TIMEOUT: 1 << 15,
  VIEW_CHANNEL: 1 << 16, // see channels (private channels: see "channel features"); on for @everyone by default
};
const P_ALL = (1 << 17) - 1;
const P_DEFAULT = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL;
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
  ["VIEW_CHANNEL", "View channels", "See channels and read them, unless a channel's own permissions say otherwise. Off for @everyone: every channel is opt-in."],
  ["SEND", "Send messages", "Post in channels and start threads."],
  ["REACT", "Add reactions", "React to messages."],
  ["ATTACH", "Attach files", "Send images and files."],
  ["KICK", "Kick members", "Remove members below their own top role (they can come back with the invite link)."],
  ["BAN", "Ban members", "Ban and unban members below their own top role: what they send afterwards is hidden, and they can't rejoin."],
  ["TIMEOUT", "Timeout members", "Stop members below their own top role from chatting, reacting and starting threads for a while."],
  ["MANAGE_NICKNAMES", "Manage nicknames", "Change other members' nicknames (below their own top role). Everyone can set their own."],
];
// which permission each settings event needs (unknown kinds: MANAGE_SERVER)
const META_NEED = {
  server: P.MANAGE_SERVER, "rename-server": P.MANAGE_SERVER, "server-profile": P.MANAGE_SERVER, "server-setting": P.MANAGE_SERVER,
  channel: P.MANAGE_CHANNELS, "rename-channel": P.MANAGE_CHANNELS, topic: P.MANAGE_CHANNELS, "delete-channel": P.MANAGE_CHANNELS,
  order: P.MANAGE_CHANNELS, category: P.MANAGE_CHANNELS, "rename-category": P.MANAGE_CHANNELS, "delete-category": P.MANAGE_CHANNELS,
  "category-order": P.MANAGE_CHANNELS, "channel-category": P.MANAGE_CHANNELS, "channel-mode": P.MANAGE_CHANNELS,
};
const SELF_KINDS = new Set(["member", "profile", "leave"]);
const MOD_KINDS = new Set(["kick", "ban", "unban", "timeout", "welcome", "self-roles"]);
const CHAN_KINDS = new Set(["channel-settings", "channel-perms"]);
const LOCKED_KINDS = new Set(["owner", "delete-server", "role", "role-delete", "role-order", "member-roles", ...MOD_KINDS, ...CHAN_KINDS,
  "protect", "keys", "invite", "invite-revoke", "join-deny", "chan-keys"]); // need an owner first (protected servers: PROT_KINDS, chan-keys)
const GOV_KINDS = new Set(["genesis", "claim", "server-profile", "nick", "rekey", "channel-clear", ...SELF_KINDS, ...LOCKED_KINDS]); // applyGov; the rest applyMeta
const AUTH_KINDS = new Set(["genesis", "claim", "owner", "role", "role-delete", "role-order", "member-roles", "rekey", "ban", "unban", "timeout", "self-roles", "channel", ...CHAN_KINDS]); // change who may do what
const CLAIM_WAIT = 14 * 86400e3; // others than the creator may claim a legacy server after this long
const RID_RE = /^[A-Za-z0-9_-]{6,24}$/;
const LEGACY_AUTH = { secured: false };

function govDefaults() {
  return {
    seen: 0, v2: false, secured: false, securedAt: 0, owner: null, deleted: false,
    roles: new Map([["everyone", { id: "everyone", name: "@everyone", color: null, perms: P_DEFAULT, hoist: false, mentionable: false }]]),
    roleOrder: [], memberRoles: new Map(), bans: new Map(), roster: new Map(), profile: { desc: "" }, welcome: { on: false, rules: "", roles: [], since: 0 }, nicks: new Map(), timeouts: new Map(), chans: new Map(),
    audit: [], ignored: 0, ignoredList: [], creatorBy: null, createdAt: null,
    moved: new Map(), // old uid -> new uid, from rekeys
    // protected servers: prot {pid, at: row id of the protect event}, the key version in force and
    // since which row (epochs), the highest version wrapped to each uid (access) and with the manage
    // token (maccess), invites, who each invite let in (admits), answered join requests (reqDone)
    prot: null, epoch: 0, epochs: [], access: new Map(), maccess: new Map(), invites: new Map(), admits: new Map(), reqDone: new Set(), approval: "auto",
    ckeys: new Map(), // private channels' own keys (protected servers): channel id -> {vers: [{v, at, kid, prev}], access: uid -> v}
    ttlLog: [], // disappearing-messages timer changes {ch, id, at, by, n, ttl, was}: the lines in the channel's log
    clears: new Map(), clearLog: [], // cleared channels: channel id -> cut (a row id); their lines {ch, id, at, by, n, clr} (clearing a channel)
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
  s.joining = joiningNow.has(s.secret); // came in through an invite link just now
  const rf = s.roomFor, rooms = new Map(); // rebuilds re-derive every channel's room: remember them
  s.roomFor = (id) => { if (!rooms.has(id)) rooms.set(id, rf(id)); return rooms.get(id); };
}
// addServer's hook, once the whole settings log is in
async function govAfterLoad(s) {
  const send = s.conn.send.bind(s.conn);
  s.conn.send = async (...a) => { const t0 = Date.now(); const row = await send(...a); noteClock(row, t0); return row; };
  for (const r of s.metaHeld.splice(0)) await enqueue(s, () => handleRow(s, r, true));
  if (s.g.deleted) return serverGone(s);
  if (selfRemoved(s)) return;
  rekeySync(s).finally(() => rosterSync(s)); // my old key's rekey first: a roster entry for my new uid would block it
  protAfterLoad(s); // protected servers: deleted in the database? lobbies, knocks, keys for others
  chanSeeChanged(s); // private channels: what I can see, their keys (channel features)
}
// every row goes through here: s.evalAt is the row being handled, so permission checks made while
// handling it (threads, messages) use the server's state as of that row
async function handleRow(s, row, live) {
  const prev = s.evalAt, prevTs = s.evalTs;
  s.evalAt = Number(row.id); s.evalTs = Date.parse(row.created_at) || Date.now();
  try { return await handleRowInner(s, row, live); } finally { s.evalAt = prev; s.evalTs = prevTs; }
}

// --- permissions
// ch: a channel id (its overrides apply), at: the time to judge timeouts by (ms; default: the
// settings event being applied, else now)
function permsIn(a, uid, ch = null, at = a.now ?? Date.now()) {
  if (!a.secured) return P_ALL; // legacy server nobody owns: old rules
  if (!uid) return 0;
  if (a.moved && a.moved.has(uid)) return 0; // a key replaced by a rekey
  if (uid === a.owner) return P_ALL;
  if (a.bans && a.bans.has(uid)) return 0;
  let p = a.roles.get("everyone").perms;
  for (const rid of a.memberRoles.get(uid) || []) { const r = a.roles.get(rid); if (r) p |= r.perms; }
  if (p & P.ADMIN) return P_ALL;
  if (ch) p = chanPerms(a, uid, ch, p);
  const to = a.timeouts && a.timeouts.get(uid);
  if (to && at < to.until) return p & P.VIEW_CHANNEL; // timed out: read only
  return p;
}
// a channel's type and overrides on top of the server-wide permissions (see channel-perms)
function chanPerms(a, uid, ch, p) {
  const c = a.chans && a.chans.get(ch);
  if (!c) return p;
  if (c.ann && !(p & (P.MANAGE_SERVER | P.MANAGE_CHANNELS))) p &= ~P.SEND; // announcement: only managers post (unless an override allows)
  const ev = c.ow.r.get("everyone");
  if (ev) p = (p & ~ev[1]) | ev[0];
  let A = 0, D = 0;
  for (const rid of a.memberRoles.get(uid) || []) { const o = c.ow.r.get(rid); if (o) { A |= o[0]; D |= o[1]; } }
  p = (p & ~D) | A;
  const mo = c.ow.m.get(uid);
  if (mo) p = (p & ~mo[1]) | mo[0];
  if (c.minRole && topPos(a, uid) < (a.roles.has(c.minRole) ? rolePos(a, c.minRole) : Infinity)) p &= ~P.VIEW_CHANNEL; // minimum role (deleted role: nobody)
  return p & P.VIEW_CHANNEL ? p : 0; // can't see it: nothing else in it either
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
function can(s, uid, perm, ch = null) { return !s || !s.g ? true : (permsIn(authAt(s, s.evalAt), uid, ch, s.evalTs ?? Date.now()) & perm) === perm; }
const iCan = (s, perm, ch = null) => !!s && !!s.g && (permsIn(s.g, s.me, ch, Date.now()) & perm) === perm; // me, now (for the UI)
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
// ep: the layer it was sealed in ("x", or a key version), srv: the row's server column
async function metaArrived(s, row, m, ep = 0) {
  if (!m || typeof m !== "object" || typeof m.k !== "string") return;
  const e = { id: Number(row.id), at: row.created_at, m, ver: await verifyRow(s, row, m), ep, srv: row.server || null };
  if (m.k === "rekey") e.rk = await rekeyTarget(s, m, e.ver); // async check once, the replay stays sync
  if (e.id > s.metaApplied && !s.metaDefer) { s.metaLog.push(e); await applyEntry(s, e); return; }
  let i = s.metaLog.length;
  while (i > 0 && s.metaLog[i - 1].id > e.id) i--;
  s.metaLog.splice(i, 0, e);
  if (s.metaDefer) { s.metaDirty = true; return; } // unlockRows rebuilds once at the end
  await rebuildMeta(s);
}
async function rebuildMeta(s) {
  Object.assign(s, { channels: new Map(), chOrder: [], created: [], orderPref: null, rooms: new Map(), cats: new Map(), catOrder: [], catCreated: [], catPref: null, chCat: new Map() });
  delete s.receipts;
  s.vo = null; s.voLog = []; // view-once mode, replayed with the rest
  s.g = govDefaults(); s.authHist = []; s.metaApplied = 0;
  if (s.dm) await dmChannel(s);
  for (const e of s.metaLog) await applyEntry(s, e);
}
async function applyEntry(s, e) {
  const g = s.g, m = e.m;
  s.metaApplied = e.id;
  g.seen++;
  if (g.createdAt == null) g.createdAt = e.at;
  if (m.k === "server" && g.creatorBy == null) g.creatorBy = typeof m.by === "string" ? m.by : "";
  const actor = e.ver.ok ? e.ver.uid : null;
  g.now = Date.parse(e.at) || 0; // timeouts are judged by the row's time, so a replay gives the same state
  const why = authorize(s, e, actor);
  if (why) {
    g.ignored++;
    g.ignoredList.push({ id: e.id, at: e.at, k: clean(m.k, 30), actor, n: clean(m.n, 30) || "someone", why });
    if (g.ignoredList.length > 200) g.ignoredList.shift();
    delete g.now;
    return;
  }
  const desc = describeMeta(s, m);
  if (GOV_KINDS.has(m.k)) applyGov(s, e, actor); else await applyMeta(s, m);
  delete g.now;
  g.audit.push({ id: e.id, at: e.at, actor, n: clean(m.n, 30) || "someone", k: m.k, desc, target: typeof m.uid === "string" ? m.uid : null });
  if (AUTH_KINDS.has(m.k)) s.authHist.push(authSnap(g, e.id));
}
function authSnap(g, id) {
  return { id, secured: g.secured, owner: g.owner, roles: new Map(g.roles), roleOrder: g.roleOrder.slice(), memberRoles: new Map(g.memberRoles), bans: new Map(g.bans), timeouts: new Map(g.timeouts), chans: new Map(g.chans), moved: new Map(g.moved) };
}
// null when the event may happen, else why not
function authorize(s, e, actor) {
  const g = s.g, m = e.m, k = m.k;
  if (g.deleted) return "server deleted";
  if (e.ver.why && e.ver.why !== "unsigned") return "signature " + e.ver.why; // forged, replayed or stale: never
  const lw = protLayerWhy(g, e); // protected servers: the right key layer, through the gate, no old keys
  if (lw) return lw;
  if (k === "genesis") return actor && g.seen === 1 ? null : "genesis that isn't the first event";
  if (actor && g.moved.has(actor)) return "this key was replaced by a newer one";
  if (k === "rekey") return rekeyWhy(g, e, actor);
  if (k === "nick") return checkNick(g, actor, m);
  if (k === "channel-clear") return clearWhy(s, g, m, actor); // also in a server nobody owns (clearing a channel)
  if (!g.secured) {
    if (k === "claim" || SELF_KINDS.has(k)) return actor ? null : "unsigned";
    // the disappearing-messages timer alone: anyone (signed), like the other channel settings of a server nobody owns
    if (k === "channel-settings" && ttlOnly(m)) return !actor ? "unsigned" : typeof m.id !== "string" || !s.channels.has(m.id) ? "no such channel" : ttlOk(m.ttl) ? null : "bad disappearing-messages timer";
    if (LOCKED_KINDS.has(k)) return "nobody owns the server yet";
    return null; // old rules: anyone may change anything
  }
  if (!actor) return "unsigned";
  if (g.bans.has(actor)) return "banned";
  if (k === "claim") return "the server already has an owner";
  if (k === "member" && g.prot) { // protected: someone kicked comes back only after being let in again
    const r = g.roster.get(actor);
    if (r && r.left && r.kicked && (g.access.get(actor) ?? -1) <= (r.kicked.e ?? -1)) return "kicked, not let in again";
  }
  if (SELF_KINDS.has(k)) return null;
  if (k === "owner") return actor !== g.owner ? "only the owner can transfer" : typeof m.uid === "string" && UID_RE.test(m.uid) && m.uid !== g.owner ? null : "bad user id";
  if (k === "delete-server") return actor === g.owner ? null : "only the owner can delete the server";
  if (k === "welcome") return checkWelcome(g, actor, m);
  if (k === "self-roles") return Array.isArray(m.roles) && g.welcome.on && g.roster.has(actor) && !g.roster.get(actor).left ? null : "no self-assignable roles here";
  if (PROT_KINDS.has(k)) return protWhy(s, g, e, actor);
  if (k === "chan-keys") return chanKeyWhy(s, g, e, actor); // private channels' keys (channel features)
  if (MOD_KINDS.has(k)) return checkMod(g, actor, m, Date.parse(e.at) || 0);
  if (CHAN_KINDS.has(k)) return checkChan(s, g, actor, m);
  if (LOCKED_KINDS.has(k)) return checkRoles(g, actor, m);
  return (permsIn(g, actor) & (META_NEED[k] ?? P.MANAGE_SERVER)) ? null : "missing permission";
}
// kick / ban / unban / timeout: the permission, and (but unban) a target below the actor
const MOD_NEED = { kick: P.KICK, ban: P.BAN, unban: P.BAN, timeout: P.TIMEOUT };
const TIMEOUT_MAX = 8 * 86400e3;
function checkMod(g, actor, m, at) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid)) return "bad member";
  if (!(permsIn(g, actor) & MOD_NEED[m.k])) return "missing permission";
  if (m.k === "unban") return g.bans.has(m.uid) ? null : "not banned";
  if (m.uid === actor) return "can't do that to themselves";
  if (m.uid === g.owner) return "can't do that to the owner";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  if (m.k === "timeout" && (typeof m.until !== "number" || !(m.until <= at + TIMEOUT_MAX))) return "bad timeout";
  return null;
}
const modReason = (m) => clean(m.reason, 200);
const SELF_SAFE = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL; // what a self-assignable role may carry
const selfable = (g, rid) => g.welcome.roles.includes(rid) && g.roles.has(rid) && !(g.roles.get(rid).perms & ~SELF_SAFE);
function checkWelcome(g, actor, m) {
  if (!(permsIn(g, actor) & P.MANAGE_SERVER)) return "missing Manage server";
  if (typeof m.on !== "boolean" || (m.rules != null && typeof m.rules !== "string") || !Array.isArray(m.roles) || m.roles.length > 25) return "bad welcome screen";
  for (const rid of m.roles) {
    const r = g.roles.get(rid);
    if (!r || rid === "everyone" || (r.perms & ~SELF_SAFE)) return "a role can't be self-assignable";
    if (actor !== g.owner && rolePos(g, rid) >= topPos(g, actor)) return "role isn't below theirs";
  }
  return null;
}
const SLOW_STEPS = [0, 5, 10, 30, 60, 300, 900, 3600];
function checkChan(s, g, actor, m) {
  if (typeof m.id !== "string" || !s.channels.has(m.id)) return "no such channel";
  if (!(permsIn(g, actor, m.id) & P.MANAGE_CHANNELS)) return "missing Manage channels"; // (and View channel there)
  if (m.k === "channel-settings") {
    if ("slow" in m && !SLOW_STEPS.includes(m.slow)) return "bad slowmode";
    if ("ann" in m && typeof m.ann !== "boolean") return "bad channel type";
    if ("ttl" in m && !ttlOk(m.ttl)) return "bad disappearing-messages timer";
    return chanExtraWhy(s, g, actor, m); // private channels, forum/media, options (channel features)
  }
  return checkOverride(g, actor, m);
}
const OW_BITS = P.VIEW_CHANNEL | P.SEND | P.REACT | P.ATTACH | P.MANAGE_MESSAGES | P.MANAGE_THREADS;
const OW_INFO = [[P.VIEW_CHANNEL, "View channel", "See the channel and its threads. Deny it for @everyone to make the channel private."], [P.SEND, "Send messages", "Post in the channel and start threads."], [P.REACT, "Add reactions", ""], [P.ATTACH, "Attach files", ""],
  [P.MANAGE_MESSAGES, "Manage messages", "Delete others' messages, pin."], [P.MANAGE_THREADS, "Manage threads", "Rename, close and reopen threads."]];
function checkOverride(g, actor, m) {
  if (m.t !== "r" && m.t !== "m") return "bad target";
  if (m.t === "r" ? m.tid !== "everyone" && !g.roles.has(m.tid) : typeof m.tid !== "string" || !UID_RE.test(m.tid)) return "bad target";
  if (!Number.isInteger(m.a) || !Number.isInteger(m.d) || ((m.a | m.d) & ~OW_BITS) || (m.a & m.d)) return "bad permissions";
  if (actor === g.owner) return null;
  if ((m.a | m.d) & ~permsIn(g, actor)) return "can't set permissions they don't have";
  const top = topPos(g, actor);
  if (m.t === "r" && m.tid !== "everyone" && rolePos(g, m.tid) >= top) return "role isn't below theirs";
  if (m.t === "m" && m.tid !== actor && (m.tid === g.owner || topPos(g, m.tid) >= top)) return "member isn't below them";
  return null;
}
// g.chans entries are replaced, never changed in place (snapshots in authHist share them)
function setChan(g, id, patch) { g.chans.set(id, { slow: 0, ann: false, ttl: 0, ow: { r: new Map(), m: new Map() }, ...g.chans.get(id), ...patch }); }
const chanOf = (a, id) => (a && a.chans && a.chans.get(id)) || null;
// {k:"nick", uid, nick}: your own any time (signed); someone else's with Manage nicknames, below you
function checkNick(g, actor, m) {
  if (!actor) return "unsigned";
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid) || (m.nick != null && typeof m.nick !== "string")) return "bad nickname";
  if (m.uid === actor) return null;
  if (!g.secured) return "nobody owns the server yet";
  if (actor === g.owner) return null;
  if (!(permsIn(g, actor) & P.MANAGE_NICKNAMES)) return "missing Manage nicknames";
  return m.uid !== g.owner && topPos(g, m.uid) < topPos(g, actor) ? null : "member isn't below them";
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
  // View channels (bit 16) is newer than roles: an event without pv: 1 (older apps) keeps what the role had
  // (@everyone: on), so an older app saving a role can neither hide nor show channels
  const keepView = (old ? old.perms : rid === "everyone" ? P_DEFAULT : 0) & P.VIEW_CHANNEL;
  const viewed = m.pv === 1 && Number.isInteger(m.perms);
  const perms = ((Number.isInteger(m.perms) ? m.perms : old ? old.perms : 0) & P_ALL & ~(viewed ? 0 : P.VIEW_CHANNEL)) | (viewed ? 0 : keepView);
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
    case "server-profile": {
      const old = g.profile, has = (k) => Object.prototype.hasOwnProperty.call(m, k);
      g.profile = { desc: has("desc") ? String(m.desc ?? "").slice(0, 1000) : old.desc || "", icon: has("icon") ? normImg(m.icon) : old.icon || null, banner: has("banner") ? normImg(m.banner) : old.banner || null };
      break;
    }
    case "nick": { const n = clean(m.nick, NICK_MAX); if (n) g.nicks.set(m.uid, n); else g.nicks.delete(m.uid); break; }
    case "kick": case "ban": {
      const old = g.roster.get(m.uid) || { uid: m.uid, name: nameOf(s, m.uid), joined: null };
      const why = { id: e.id, at: e.at, by: actor, reason: modReason(m), e: g.epoch }; // e: the key version they had
      g.roster.set(m.uid, { ...old, left: true, kicked: m.k === "kick" ? why : old.kicked || null });
      if (m.k === "ban") g.bans.set(m.uid, { ...why, name: old.name });
      break;
    }
    case "unban": g.bans.delete(m.uid); break;
    case "welcome":
      g.welcome = { on: m.on, rules: String(m.rules ?? "").replace(/\r/g, "").trim().slice(0, 2000), roles: [...new Set(m.roles)], since: m.on ? (g.welcome.on ? g.welcome.since : e.id) : 0 };
      break;
    case "self-roles": {
      const want = new Set(m.roles.filter((rid) => typeof rid === "string" && selfable(g, rid)));
      const keep = (g.memberRoles.get(actor) || []).filter((rid) => !g.welcome.roles.includes(rid));
      g.memberRoles.set(actor, normRoleList(g, [...keep, ...want]));
      break;
    }
    case "channel-perms": {
      const old = chanOf(g, m.id), ow = { r: new Map(old ? old.ow.r : []), m: new Map(old ? old.ow.m : []) }, map = m.t === "r" ? ow.r : ow.m;
      if (m.a || m.d) map.set(m.tid, [m.a, m.d]); else map.delete(m.tid);
      setChan(g, m.id, { ow });
      break;
    }
    case "channel-settings": {
      const patch = {};
      if ("slow" in m) patch.slow = m.slow;
      if ("ann" in m) patch.ann = m.ann;
      chanExtraPatch(m, patch); // channel features
      if ("ttl" in m) {
        patch.ttl = m.ttl;
        const was = (chanOf(g, m.id) || {}).ttl || 0;
        if (was !== m.ttl) g.ttlLog.push({ ch: m.id, id: e.id, at: e.at, by: actor, n: clean(m.n, 30) || "someone", ttl: m.ttl, was });
      }
      setChan(g, m.id, patch);
      break;
    }
    case "timeout":
      if (m.until > Date.parse(e.at)) g.timeouts.set(m.uid, { until: m.until, by: actor, reason: modReason(m), at: e.at });
      else g.timeouts.delete(m.uid);
      break;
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
      // (a rejoin after a kick clears the kick: kicked isn't carried over)
      // profile fields (av, bn, ac, about, pr, sav) a row leaves out stay as they were: older clients
      // only send the name. joinedId: the row of the latest (re)join (welcome screen, kicks)
      const old = g.roster.get(actor), back = !old || old.left;
      g.roster.set(actor, { uid: actor, name: clean(m.name, 30) || clean(m.n, 30) || "someone", joined: old && old.joined ? old.joined : e.at,
        joinedId: back ? e.id : old.joinedId, left: false, kicked: null, ...normProf(m, old || {}) });
      break;
    }
    case "leave": { const old = g.roster.get(actor); if (old) g.roster.set(actor, { ...old, left: true }); break; }
    case "rekey": rekeyState(g, actor, e.rk); break;
    case "protect": case "keys": case "invite": case "invite-revoke": case "join-deny": applyProt(g, e, actor); break;
    case "chan-keys": applyChanKeys(g, e, actor); break;
    case "channel-clear": clearApply(g, e, actor); break; // (clearing a channel)
  }
}
// --- rekey: the same person under a new key (see the comment at the top of this section)
// {uid, ok}: the new key's uid, and whether its signature (nsig) agrees to this move; null when bad
async function rekeyTarget(s, m, ver) {
  if (!ver.ok || typeof m.newPk !== "string" || typeof m.nsig !== "string") return null;
  const k = await importPk(m.newPk);
  if (!k) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify(ECDSA_SIG, k.key, unb64u(m.nsig), enc.encode(rekeyText(s, ver.uid, m.newPk))); } catch {}
  return { uid: k.uid, ok };
}
const rekeyText = (s, oldUid, newPk) => "hive-rekey|" + s.id + "|" + oldUid + "|" + newPk;
// is uid already somebody in this server? (then a rekey may not take it over)
function uidKnown(g, uid) {
  if (g.roster.has(uid) || g.memberRoles.has(uid) || g.owner === uid || g.moved.has(uid) || (g.bans && g.bans.has(uid)) || g.nicks.has(uid) || g.timeouts.has(uid)) return true;
  for (const to of g.moved.values()) if (to === uid) return true;
  return false;
}
function rekeyWhy(g, e, actor) {
  if (!actor) return "unsigned";
  const rk = e.rk;
  if (!rk || !rk.ok) return "the new key didn't sign it";
  if (rk.uid === actor) return "same key";
  if (uidKnown(g, rk.uid)) return "the new key is already in this server";
  return null;
}
// moves everything the server knows per uid; per-uid state added later (timeouts, member
// overrides, ...) belongs here too
function rekeyState(g, from, rk) {
  const to = rk.uid;
  g.moved.set(from, to);
  const r = g.roster.get(from);
  if (r) { g.roster.delete(from); g.roster.set(to, { ...r, uid: to }); }
  const roles = g.memberRoles.get(from);
  if (roles) { g.memberRoles.delete(from); g.memberRoles.set(to, roles); }
  if (g.owner === from) g.owner = to;
  if (g.bans && g.bans.has(from)) g.bans.set(to, g.bans.get(from)); // the old uid stays banned too
  // profile fields ride on the roster entry (moved above); nickname, timeout, member overrides:
  if (g.nicks.has(from)) { g.nicks.set(to, g.nicks.get(from)); g.nicks.delete(from); }
  if (g.timeouts.has(from)) g.timeouts.set(to, g.timeouts.get(from)); // the old uid has no permissions anyway
  for (const [id, c] of g.chans) if (c.ow.m.has(from)) {
    const m = new Map(c.ow.m);
    m.set(to, m.get(from)); m.delete(from);
    setChan(g, id, { ow: { r: c.ow.r, m } });
  }
  for (const ck of g.ckeys.values()) if (ck.access.has(from)) { ck.access.set(to, Math.max(ck.access.get(to) ?? -1, ck.access.get(from))); ck.access.delete(from); } // private channels' keys
}
// boot hook (govAfterLoad): keys this device used before it took over my account's identity
// (hive-identity-prev) post a rekey to my current key in every server where they are somebody.
async function rekeySync(s) {
  const prev = await prevIdentities();
  if (!prev.length || !s.ready || s.gone || !S.servers.has(s.id) || !s.g.seen || s.g.deleted || s.rekeyBusy) return;
  s.rekeyBusy = true;
  try {
    for (const p of prev) {
      const g = s.g;
      if (p.uid === ID.uid || g.moved.has(p.uid)) continue;
      const there = g.roster.has(p.uid) || g.memberRoles.has(p.uid) || g.owner === p.uid;
      if (!there) continue; // nothing to move
      if (uidKnown(g, ID.uid)) {
        // my current key is already somebody here, so the old key's place can't move over with a rekey.
        // If the old key owns the server, it hands ownership to my current key instead (signed by the
        // old key, like any transfer), as long as my current key is a member in good standing.
        const me = g.roster.get(ID.uid);
        if (g.secured && g.owner === p.uid && me && !me.left && !(g.bans && (g.bans.has(ID.uid) || g.bans.has(p.uid))) && !g.moved.has(ID.uid)) {
          await sendMeta(s, { k: "owner", uid: ID.uid }, p);
          break;
        }
        continue;
      }
      const nsig = b64u(new Uint8Array(await crypto.subtle.sign(ECDSA_SIG, ID.priv, enc.encode(rekeyText(s, p.uid, ID.pk)))));
      await sendMeta(s, { k: "rekey", newPk: ID.pk, nsig }, p);
      break; // one old key per server: after that my new uid exists here
    }
  } catch (e) { console.error(e); } finally { s.rekeyBusy = false; }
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
    case "server-profile": {
      const what = ["desc", "icon", "banner"].filter((k) => Object.prototype.hasOwnProperty.call(m, k)).map((k) => ({ desc: "description", icon: "icon", banner: "banner" })[k]);
      return `changed the server ${what.join(", ") || "profile"}`;
    }
    case "server-setting":
      if (m.key === "viewonce" && (m.value === "on" || m.value === "off")) { const v = voNorm(m); return m.value === "on" ? `turned on view-once mode (gone ${fmtTtl(v.grace)} after everyone saw it, at the latest after ${fmtTtl(v.max)})` : "turned off view-once mode"; }
      return `set ${clean(m.key, 30)} to ${clean(String(m.value), 30)}`;
    case "channel": return `created ${m.plain ? "the not-encrypted channel" : "channel"} #${channelSlug(m.name)}`;
    case "rename-channel": return `renamed ${ch(m.id)} to #${channelSlug(m.name)}`;
    case "topic": return `changed the topic of ${ch(m.id)}`;
    case "delete-channel": return `deleted ${ch(m.id)}`;
    case "channel-clear": return `cleared ${ch(m.id)} (every message before this)`;
    case "order": return "reordered the channels";
    case "category": return `created the category ${catName(m.name)}`;
    case "rename-category": return `renamed the category ${cat(m.id)} to ${catName(m.name)}`;
    case "delete-category": return `deleted the category ${cat(m.id)}`;
    case "category-order": return "reordered the categories";
    case "channel-category": return `moved ${ch(m.id)} ${typeof m.cat === "string" ? "to " + cat(m.cat) : "out of its category"}`;
    case "channel-mode": return `made ${ch(m.id)} ${(MODE_INFO[m.mode] || MODE_INFO.normal).label.toLowerCase()}`;
    case "claim": return "claimed ownership of the server";
    case "channel-perms": {
      const who = m.t === "r" ? (m.tid === "everyone" ? "@everyone" : role(m.tid)) : nameOf(s, m.tid);
      const bits = (x) => OW_INFO.filter(([b]) => x & b).map(([, l]) => l.toLowerCase()).join(", ");
      return `changed ${who}'s permissions in ${ch(m.id)}` + (m.a ? `: allowed ${bits(m.a)}` : "") + (m.d ? `${m.a ? "," : ":"} denied ${bits(m.d)}` : "") + (!m.a && !m.d ? " back to the default" : "");
    }
    case "channel-settings": {
      const parts = [];
      if ("slow" in m) parts.push(m.slow ? `slowmode ${fmtSlow(m.slow)}` : "slowmode off");
      if ("ann" in m) parts.push(m.ann ? "an announcement channel" : "a normal text channel");
      parts.push(...chanExtraDesc(s, m)); // channel features
      if ("ttl" in m) parts.push(m.ttl ? `disappearing messages ${fmtTtl(m.ttl)}` : "disappearing messages off");
      return `set ${ch(m.id)}: ${parts.join(", ") || "no change"}`;
    }
    case "welcome": return m.on ? "updated the welcome screen and rules" : "turned the welcome screen off";
    case "self-roles": { const l = (Array.isArray(m.roles) ? m.roles : []).filter((rid) => selfable(g, rid)).map(role); return l.length ? `picked their roles: ${l.join(", ")}` : "cleared their self-assigned roles"; }
    case "kick": return `kicked ${nameOf(s, m.uid)}` + (modReason(m) ? `: ${modReason(m)}` : "");
    case "ban": return `banned ${nameOf(s, m.uid)}` + (modReason(m) ? `: ${modReason(m)}` : "");
    case "unban": return `unbanned ${nameOf(s, m.uid)}`;
    case "timeout": return typeof m.until === "number" && m.until > (m.ts || 0)
      ? `timed out ${nameOf(s, m.uid)} until ${new Date(m.until).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` + (modReason(m) ? `: ${modReason(m)}` : "")
      : `removed ${nameOf(s, m.uid)}'s timeout`;
    case "nick": { const n = clean(m.nick, NICK_MAX), self = m.uid === m.s; return n ? (self ? `set their nickname to ${n}` : `set ${nameOf(s, m.uid)}'s nickname to ${n}`) : self ? "removed their nickname" : `removed ${nameOf(s, m.uid)}'s nickname`; }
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
    case "profile": { const r = g.roster.get(m.s); return r && r.name === clean(m.name, 30) ? "updated their profile" : `changed their name to ${clean(m.name, 30)}`; }
    case "leave": return "left the server";
    case "rekey": return "moved to a new key (signed in to their Hive account)";
    case "protect": return "protected the server: real kicks and bans, invites that expire";
    case "keys": {
      const n = Array.isArray(m.w) ? m.w.length : 0;
      if (m.rot) return `changed the server key (version ${m.e})`;
      if (m.admit && UID_RE.test(m.admit.u || "")) return `let ${nameOf(s, m.admit.u)} in with an invite`;
      return `shared the server key with ${n === 1 && Array.isArray(m.w) ? nameOf(s, m.w[0].u) : n + " members"}`;
    }
    case "invite": return "created an invite" + (m.exp ? ` (expires ${new Date(m.exp).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })})` : "") + (m.max ? `, ${m.max} use${m.max === 1 ? "" : "s"}` : "");
    case "invite-revoke": return "revoked an invite";
    case "join-deny": return `turned down ${UID_RE.test(m.u || "") ? nameOf(s, m.u) + "'s" : "a"} join request`;
    case "chan-keys": return m.rot ? `changed the key of ${ch(m.id)} (version ${m.cv})` : `shared the key of ${ch(m.id)} with ${Array.isArray(m.w) && m.w.length === 1 ? nameOf(s, m.w[0].u) : (Array.isArray(m.w) ? m.w.length : 0) + " members"}`;
    default: return `${clean(m.k, 30)}`;
  }
}
// after a settings event while the server is up: redraw what depends on it
function govChanged(s) {
  if (s.g.deleted) return serverGone(s);
  if (selfRemoved(s)) return;
  if (S.current === s.id) { renderMembers(); renderGovHead(s, curChannel()); scheduleRender(); renderMe(); }
  if (SD.s === s) refreshServerSettings();
  if (CS.s === s) refreshChannelSettings();
  rosterSync(s); // e.g. a server that got an owner before I had a roster entry
  protChanged(s); // protected: join requests, knocks, keys for members who miss them
  chanSeeChanged(s); // private channels: shown / hidden, their keys (channel features)
  voRecheck(s); // view-once: who still has to see a message may have changed (left, kicked, access)
  clearPurge(s); // cleared channels: what was loaded before the clear was known goes
  if (s.dm) dmGovChanged(s); // DMs and groups: names in the list, a new key after someone left a group
  refreshSubMenu(); // an open Roles ▸ submenu follows (member roles, hierarchy)
}
function serverGone(s) {
  if (s.gone || !S.servers.has(s.id)) return;
  s.gone = true;
  if (SD.s === s) closeServerSettings();
  leaveServer(s);
  toast(`"${s.name}" was deleted by its owner`);
}
// my own roster entry: join once, then post a profile event when my name or profile changed ON THIS
// DEVICE since it last posted here (see myProfile). Several devices share one identity (account sync),
// each with its own name and maybe its own local profile: answering every other device's profile
// event with mine would ping-pong forever, so the last one posted wins. The same unchanged profile
// isn't re-sent within a minute either (a refused one would otherwise go out on every settings event).
async function rosterSync(s) {
  if (!s.ready || s.gone || !S.servers.has(s.id) || !s.g.seen || s.g.deleted || s.rosterBusy || s.rekeyBusy || !S.name) return;
  if (selfRemoved(s)) return; // kicked or banned: leaves instead
  if (locked(s)) return; // protected, and I don't have its key (yet): nothing I post would count
  const r = s.g.roster.get(s.me), want = myProfile(s), mine = canon(want);
  const nameKey = "hive-roster-name-" + s.id + "-" + s.me, profKey = "hive-roster-prof-" + s.id + "-" + s.me;
  const k = !r || r.left ? "member"
    : (r.name !== S.name && store.get(nameKey) !== S.name) || (!sameProf(r, want) && store.get(profKey) !== mine)
      || (ID.ek && r.ek !== ID.ek) ? "profile" : null; // my ECDH key isn't a per-device choice: it must be the one there
  if (!k) return;
  const sig = k + canon(want);
  if (s.rosterTry && s.rosterTry.sig === sig && Date.now() - s.rosterTry.at < 60000) return;
  s.rosterTry = { sig, at: Date.now() };
  s.rosterBusy = true;
  try { await sendMeta(s, { k, name: S.name, ...want }); store.set(nameKey, S.name); store.set(profKey, mine); } catch (e) { console.error(e); } finally { s.rosterBusy = false; }
}
// kicked or banned: an honest client leaves the server here (a kick only counts if it came after my
// latest join: joining again with the invite link is allowed after a kick, not after a ban)
const joiningNow = new Set(); // secrets being joined right now from an invite link
function selfRemoved(s) {
  const g = s.g;
  if (!g || !g.secured || s.gone || !s.ready) return false;
  const ban = g.bans.get(s.me), r = g.roster.get(s.me);
  if (r && !r.left) s.joining = false;
  const kick = r && r.left && r.kicked;
  if (!ban && (!kick || s.joining)) return false;
  const why = (ban || kick).reason;
  s.gone = true;
  if (SD.s === s) closeServerSettings();
  leaveServer(s);
  toast(`You were ${ban ? "banned" : "kicked"} from "${s.name}"` + (why ? `: ${why}` : ""));
  return true;
}

// --- channel and thread rows: one gate before anything is applied.
// null: drop it. Else {ok: signed and valid, sec: the server had an owner at that row, ev: may ping
// everyone, mm: may manage messages}. Unsigned messages after an owner exists still show (marked).
async function gateEvent(s, row, p, chId = null) {
  const ver = await verifyRow(s, row, p);
  if (ver.why && ver.why !== "unsigned") return null; // forged, replayed or stale
  const a = authAt(s, Number(row.id)), kind = p.k || "msg";
  if (!a.secured) return { ok: ver.ok, sec: false, ev: true, mm: false };
  if (!ver.ok) return kind === "msg" ? { ok: false, sec: true, ev: false, mm: false } : null;
  if (a.bans && a.bans.has(ver.uid)) return null; // banned: nothing they send after the ban counts
  const perms = permsIn(a, ver.uid, chId, Date.parse(row.created_at) || Date.now());
  if (chId && !(perms & P.VIEW_CHANNEL)) return null; // can't see the channel: nothing they send there counts
  const need = kind === "msg" ? P.SEND | (Array.isArray(p.f) && p.f.length ? P.ATTACH : 0)
    : kind === "react" || kind === "vote" ? P.REACT : kind === "pin" ? P.MANAGE_MESSAGES : kind === "thread" ? P.SEND : 0;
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
  // msg.ls = the message's original sender id: govMsg swaps my own old messages over to my new uid,
  // so edits/deletes I made before signing (f.s = that old id) must still match it
  return f.s === msg.s || (!!msg.ls && f.s === msg.ls) || (!!f.lme && f.lme === (msg.ls || msg.s));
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
  const ok = await confirmBox({ title: `Claim ${s.name}?`, text: "You become its owner: from then on only signed changes count, and only people you give roles to can change channels, roles and settings. People on an old version of Hive can still read and chat, but their messages show as unverified.", ok: "Claim ownership",
    run: () => sendGov(s, { k: "claim" }), fb: { busy: "Claiming…", done: "Claimed", fail: "Not claimed" } });
  if (ok) toast(`You own ${s.name} now`);
}
// renderHead's hook: the claim banner, and the message box when I may not send
function renderGovHead(s, c) {
  const b = $("claimBanner");
  if (b) b.hidden = !(s && s.ready && claimable(s) && isCreator(s) && !store.get("hive-claim-later-" + s.id));
  // protected server whose current key I don't have
  let pb = $("protBanner");
  if (!pb && b) { pb = mkEl("div", { id: "protBanner", class: "banner prot", hidden: true }); b.after(pb); }
  const st = s && s.ready && locked(s) ? (inRoster(s) ? "waiting" : "outside") : null;
  if (pb) {
    pb.hidden = !st;
    pb.textContent = st === "waiting" ? "🔒 This server's key changed while your Hive couldn't get it. Someone in the server lets you back in automatically as soon as they're online."
      : st ? "🔒 You don't have this protected server's key: you were removed, or you came in with an old link. Ask someone in it for an invite." : "";
  }
  const ta = $("text");
  const why = composerBlock(s, c);
  if (ta.disabled !== !!why) ta.disabled = !!why;
  if (why) ta.placeholder = why;
  composerExtras(s, c);
}
const fmtUntilShort = (ms) => new Date(ms).toLocaleString([], new Date(ms).toDateString() === new Date().toDateString() ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" });
function myTimeout(s) { const t = s && s.g && s.g.secured && s.g.timeouts.get(s.me); return t && t.until > Date.now() ? t : null; }
// why I can't post in channel c right now (the placeholder), or null
function composerBlock(s, c) {
  if (s && c && s.dm) { const b = dmBlockNote(s); if (b) return b; } // a DM where one of us blocks the other
  if (!s || !c || !s.g || !s.g.secured) return null;
  if (locked(s)) return "🔒 You don't have this server's current key";
  const to = myTimeout(s);
  if (to) {
    clearTimeout(composerBlock.timer); // unlocks by itself when it runs out
    composerBlock.timer = setTimeout(() => { if (cur() === s) renderHead(); }, Math.min(2 ** 31 - 1, to.until - Date.now() + 300));
    return `You're timed out until ${fmtUntilShort(to.until)}`;
  }
  if (needsWelcome(s)) return "Accept the server rules to start chatting";
  if (!iCan(s, P.SEND, c.id)) return (chanOf(s.g, c.id) || {}).ann ? "📢 Only moderators can post in this announcement channel" : "You don't have permission to send messages in this channel";
  return null;
}
// slowmode: one message per N seconds per person in the channel (Manage messages / Manage channels
// are exempt). Kept by honest clients only: the composer counts down and won't send before.
const fmtSlow = (sec) => (sec >= 3600 ? sec / 3600 + "h" : sec >= 60 ? sec / 60 + "m" : sec + "s");
const slowExempt = (s, chId) => slowExemptAt(s.g, s.me, chId); // (exempt roles too: channel features)
const lastSent = new Map(); // channel id -> when I last sent there (this tab)
function slowLeft(s, chId) {
  const c = chanOf(s.g, chId);
  if (!c || !c.slow || slowExempt(s, chId)) return 0;
  let last = lastSent.get(chId) || 0;
  const box = s.msgs.get(chId);
  if (box) for (let i = box.rows.length - 1; i >= 0; i--) { const m = box.rows[i]; if (m.s === s.me) { last = Math.max(last, m.local ? Date.parse(m.at) : Date.parse(m.at) - CLOCK.off); break; } }
  return Math.max(0, last + c.slow * 1000 - Date.now());
}
function composerExtras(s, c) {
  let el = $("slowInfo");
  if (!el) { el = mkEl("div", { id: "slowInfo", class: "slow-info", hidden: true }); $("composer").before(el); }
  clearInterval(composerExtras.timer);
  el.classList.remove("waiting");
  if (c && needsWelcome(s)) { // the rules first: a button here, and the screen opens by itself once per visit
    el.hidden = false; el.textContent = "";
    el.append("📜 This server has rules. ", mkEl("button", { type: "button", class: "link-btn", text: "Read and accept them", onclick: () => openWelcome(s) }));
    if (!s.welcomeShown) { s.welcomeShown = true; setTimeout(() => { if (cur() === s && needsWelcome(s)) openWelcome(s); }, 50); }
    return;
  }
  const ch = c && s && s.g ? chanOf(s.g, c.id) : null;
  if (!ch || !ch.slow || !s.g.secured) { el.hidden = true; return; }
  const draw = () => {
    if (cur() !== s || !curChannel() || curChannel().id !== c.id) { clearInterval(composerExtras.timer); return; }
    const left = slowLeft(s, c.id);
    el.hidden = false;
    el.classList.toggle("waiting", left > 0);
    el.textContent = slowExempt(s, c.id) ? `🐢 Slowmode ${fmtSlow(ch.slow)} · you're exempt`
      : left > 0 ? `🐢 Slowmode: you can send again in ${fmtLeft(left)}` : `🐢 Slowmode is on: one message every ${fmtSlow(ch.slow)}`;
    if (!left) clearInterval(composerExtras.timer);
  };
  draw();
  if (slowLeft(s, c.id)) composerExtras.timer = setInterval(draw, 1000);
}
// ---------- protected servers: versioned server keys, a write gate, invites ----------
// A legacy server's invite link IS its key, forever. A protected server (setup-servers.sql) has:
//
// Keys. K_0 is the old key from the secret. Each "key change" (kick, ban, Reset server key) makes a
//   random K_e (e = key version). Rows sealed with K_e carry "e<n>:" in front of their iv (rows with
//   a plain iv are version 0). Nobody who was removed before version e gets K_e.
// Key events, in the settings log but sealed with kx (from the secret: anyone with the secret can
//   read them, iv prefix "x:"), so a member's other devices and newcomers can find their keys:
//   {k:"protect", pid, e, epk, w}  owner only, once: from here on the server is protected (e: 0 for a
//                                  server made protected, 1 for an existing one: its K_0 is in old links)
//   {k:"keys", e, epk, w, rot?, prev?, admit?}
//       rot: true  a new version e = current + 1 (needs Kick, Ban or Manage server); prev = K_{e-1}
//                  sealed with K_e (AAD "hive/prev|<id>|<e>"), so members walk back to older history
//       else       a grant: version e (the current one) wrapped to more people (anyone who has it);
//                  admit {u, inv, req} when it let someone in through an invite
//   w: [{u: uid, iv, ct, m?: 1, o?: 1}]: one wrap per person: AES-GCM with HKDF(ECDH(epk, their ECDH
//   key), "hive/wrap/v1|<pid>|<uid>"), content {e, k?: K_e, m?: manage token, o?: owner token, s?: secret}.
//   Wraps are split over several rows (WRAPS_PER_ROW) for big servers.
// The database (pid = sha256(proof) is the server's id there) only takes rows for pid through hive_post
//   with the write token (from K_e, so only people who have K_e can post), the knock token (the knock
//   room only) or an invite's lobby token (its lobby only). After a key change the old token stops
//   working at once (no grace window: an honest client whose post is refused catches up and sends
//   again with the new key; a grace window would let the removed person post for that long too).
//   Rows of a protected server after its protect event only count when they came through pid and are
//   sealed with the version in force at their row id (or newer): anything a removed member adds under
//   another server id, or with an old key, is dropped by every client.
// Moderators (Kick, Ban, Manage server, Manage messages) get a manage token in their wraps (a new one
//   with every key version): key changes and real message deletes. The owner's wrap carries the owner
//   token: delete the server, hand ownership over.
// Invites: <page>#i.<I>. From I: the open token (sha256 = invite id), the blob key and the revoke
//   token. The database returns the blob {pid, g, n, o} only while the invite is valid (and counts a
//   use). g (random, one per invite) gives the invite's lobby: room, key and lobby token. The newcomer
//   posts a signed {k:"join", inv, ek, name} there; any member's app checks it (invite known, not
//   revoked, not expired at that row, uses left, not banned; manual approval: a moderator decides) and
//   lets them in: a keys event with admit, and {k:"grant", req, u, epk, w} in the lobby carrying the
//   secret. Nobody online: the request waits until someone opens Hive.
// Knocks: an old member without the current key (an older app at the time of the key change) posts a
//   signed {k:"knock", ek} in the knock room (sealed with kx). Anyone with the key wraps it to them if
//   they are in the roster, haven't left and aren't banned.
// Old secret links still open the server, but new people can't read anything after the protect event
//   or post anything at all: the app tells them to ask for an invite.
const PROT = { sql: null, probe: null, creating: new Set() }; // sql: setup-servers.sql there? (null: not asked yet)
const MOD_PERMS = P.KICK | P.BAN | P.MANAGE_SERVER;  // may change the server key
const MSG_MOD = MOD_PERMS | P.MANAGE_MESSAGES;       // gets the manage token
const KEY_KINDS = new Set(["protect", "keys"]);
const PROT_KINDS = new Set(["protect", "keys", "invite", "invite-revoke", "join-deny"]);
const WRAPS_PER_ROW = 25;
const EK_RE = /^[A-Za-z0-9_-]{87}$/;   // a raw P-256 public key (65 bytes)
const HEX64 = /^[0-9a-f]{64}$/;
const B64K = /^[A-Za-z0-9_-]{43}$/;    // 32 bytes
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// the database functions of setup-servers.sql (demo mode: demoServerRpc)
async function serverRpc(fn, args) {
  let data, error;
  if (DEMO) {
    try { data = await demoServerRpc(fn, args); } catch (e) { error = { message: e.message, code: e.code, hint: e.hint }; }
  } else {
    try { ({ data, error } = await getSb().rpc(fn, args)); } catch (e) { error = { message: String(e && e.message || e) }; }
  }
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message || "");
    if (missing) PROT.sql = false;
    else if (/isn.t protected \(or doesn.t exist\)/.test(error.message || "")) resetRecheck(30000); // gone: maybe the Hive was reset
    const offline = !error.code && /fetch|network/i.test(error.message || "");
    const e = new Error(missing ? "Server setup needed: setup-servers.sql hasn't been run on this Hive's database yet."
      : offline ? "Couldn't reach the server. Check your connection and try again." : error.message || "Something went wrong.");
    e.code = missing ? "setup" : error.code; e.hint = error.hint || "";
    throw e;
  }
  PROT.sql = true;
  return data;
}
const isStale = (e) => !!e && (e.hint === "hive-stale" || /key changed/i.test(e.message || ""));
// is setup-servers.sql there? (asked once)
function protAvailable() {
  if (PROT.sql != null) return Promise.resolve(PROT.sql);
  if (!PROT.probe) PROT.probe = serverRpc("hive_server_info", { p_server: "0".repeat(64) })
    .then(() => true, (e) => (e.code === "setup" ? false : null))
    .then((v) => { PROT.probe = null; if (v != null) PROT.sql = v; return !!v; });
  return PROT.probe;
}

// --- my key material for a server: s.ks = {k: {e: b64 K_e}, m: {e: manage token}, o: owner token}
// ("hive-keys-<id>", in this browser like the server secret). s.ek: e -> AES key (0: the secret's key).
function protInit(s) {
  const saved = store.json("hive-keys-" + s.id, null) || {};
  s.ks = { k: saved.k || {}, m: saved.m || {}, o: saved.o || null, c: saved.c && typeof saved.c === "object" ? saved.c : {} }; // c: private channels' keys {chId: {kid: b64}}
  s.ckc = new Map();
  s.ek = new Map([[0, s.key]]);
  s.prevs = new Map(); s.locked = []; s.wtc = new Map();
  s.lobbies = new Map(); s.lobbyRooms = new Map(); s.lobbySeen = new Set(); s.lobbyLast = new Map();
  s.joinReqs = new Map(); s.knocks = new Map(); s.granting = new Set(); s.grantTry = new Map();
  s.lobCtx = { id: s.pid, nonces: new Map(), lme: null };
  if (PROT.creating.has(s.id)) s.preProt = true;
}
const saveKeys = (s) => store.set("hive-keys-" + s.id, JSON.stringify(s.ks));
const hasKey = (s, e) => e === 0 || !!s.ks.k[e];
async function epochKey(s, e) {
  if (s.ek.has(e)) return s.ek.get(e);
  const raw = s.ks.k[e];
  if (!raw) return null;
  const key = await aesKey(unb64u(raw));
  s.ek.set(e, key);
  return key;
}
async function learnKey(s, e, b64) {
  if (!(e >= 1) || s.ks.k[e] || !B64K.test(String(b64))) return false;
  s.ks.k[e] = b64; saveKeys(s);
  return true;
}
const gated = (s) => !!((s.g && s.g.prot) || s.preProt);
// the version I seal and post with: the server's current one (or the one I just made)
function curEpoch(s) { return Math.max(s.g && s.g.prot ? s.g.epoch : 0, s.wEpoch || 0); }
// protected, but I don't have the current key (removed, or waiting to be let back in)
const locked = (s) => !!(s && s.g && s.g.prot && !hasKey(s, s.g.epoch));
async function writeToken(s, e) {
  if (e === 0) return s.wt0;
  if (!s.wtc.has(e)) s.wtc.set(e, await hkdfHex(unb64u(s.ks.k[e]), "hive/write/v2"));
  return s.wtc.get(e);
}
function layerOf(iv) {
  const t = String(iv || "");
  if (t.startsWith("x:")) return { L: "x", iv: t.slice(2) };
  const c = /^c(\d{1,6})(?:\.([A-Za-z0-9_-]{4,40}))?:(.+)$/.exec(t); // a private channel's own key, version cv (files: and the channel)
  if (c) return { L: "c", cv: Number(c[1]), ch: c[2] || null, iv: c[3] };
  const m = /^e(\d{1,6}):(.+)$/.exec(t);
  return m ? { L: Number(m[1]), iv: m[2] } : { L: 0, iv: t };
}
// seal obj for a row: layer "x" (key events), or a key version (default: the current one)
async function sealRow(s, room, obj, layer = null) {
  if (layer === "x") { const r = await seal(s.kx, room, obj); return { iv: "x:" + r.iv, ct: r.ct }; }
  if (layer && layer.c) { // a private channel's key (chanLayer)
    const key = await ckKey(s, layer.c, layer.kid);
    if (!key) throw quietError("You don't have this private channel's key yet. Someone who has it shares it with you automatically when they're online.");
    const r = await seal(key, room, obj);
    return { iv: "c" + layer.v + ":" + r.iv, ct: r.ct };
  }
  const e = layer ?? curEpoch(s);
  const key = await epochKey(s, e);
  if (!key) throw quietError("You don't have this server's current key. Someone in it has to let you in again.");
  const r = await seal(key, room, obj);
  return { iv: (e ? "e" + e + ":" : "") + r.iv, ct: r.ct };
}
// presence, typing and acks (broadcast, not rows): the current key too; nothing older than the
// version in force counts in a protected server (a removed member still has the old one)
async function sealLive(s, aad, obj) {
  const e = gated(s) ? curEpoch(s) : 0, key = await epochKey(s, e);
  if (!key) return null;
  const r = await seal(key, aad, obj);
  return { iv: (e ? "e" + e + ":" : "") + r.iv, ct: r.ct };
}
async function unsealLive(s, aad, iv, ct) {
  const l = layerOf(iv);
  if (l.L === "x" || (s.g && s.g.prot && l.L < s.g.epoch)) throw new Error("old key");
  const key = await epochKey(s, l.L);
  if (!key) throw new Error("no key");
  return unseal(key, aad, l.iv, ct);
}
// {p, L, cv} | {locked: version | "c"} | null (junk). chId: the channel a channel/thread row belongs to
async function openRow(s, room, row, chId = null) {
  const l = layerOf(row.iv);
  const key = l.L === "c" ? await ckVerKey(s, chId, l.cv) : l.L === "x" ? s.kx : await epochKey(s, l.L);
  if (!key) return { locked: l.L };
  try { return { p: await unseal(key, room, l.iv, row.ct), L: l.L, cv: l.cv || 0 }; } catch { return null; }
}
// the key version in force at a row id
function epochAt(g, id) { let e = 0; for (const x of g.epochs) { if (x.at < id) e = x.e; else break; } return e; }
// may this channel/thread row count? (L: its layer, "plain" for a plain channel's row; cv: the channel
// key version of an L "c" row). A private channel's rows after its first channel key must be sealed with
// the channel key version in force at their row id (or newer): nothing with the server key, nothing old.
function rowAllowed(s, row, L, chId = null, cv = 0) {
  const g = s.g;
  if (L === "x") return false;
  if (!g || !g.prot || Number(row.id) <= g.prot.at) return L !== "c";
  if (row.server !== g.prot.pid) return false;
  const need = chId ? ckAt(g, chId, Number(row.id)) : 0;
  if (need || L === "c") return L === "c" && cv >= need && need > 0;
  return L === "plain" || L >= epochAt(g, Number(row.id));
}
// the settings log's own rule (authorize): key events only in layer x, nothing else there; after the
// protect event only rows through pid, never sealed with an older version than the one in force
function protLayerWhy(g, e) {
  const x = e.ep === "x";
  if (KEY_KINDS.has(e.m.k) !== x) return "sealed with the wrong key";
  if (g.prot && e.id > g.prot.at) {
    if (e.srv !== g.prot.pid) return "not posted through the protected server";
    if (!x && e.ep < g.epoch) return "sealed with an old server key";
  }
  return null;
}
// authorize's part for PROT_KINDS (after: signed, not banned, the server has an owner)
function protWhy(s, g, e, actor) {
  const m = e.m, k = m.k;
  if (k === "protect") {
    if (actor !== g.owner) return "only the owner can protect the server";
    if (g.prot) return "already protected";
    if (m.pid !== s.pid || e.srv !== s.pid) return "not this server";
    return (m.e === 0 || m.e === 1) && Array.isArray(m.w) ? null : "bad key version";
  }
  if (!g.prot) return "the server isn't protected";
  if (k === "keys") {
    if (!Number.isInteger(m.e) || !Array.isArray(m.w) || typeof m.epk !== "string") return "bad key event";
    if (m.rot) {
      if (m.e !== g.epoch + 1) return "not the next key version";
      return actor === g.owner || (permsIn(g, actor) & MOD_PERMS) ? null : "missing Kick, Ban or Manage server";
    }
    if (m.e !== g.epoch) return "not the current key version";
    const r = g.roster.get(actor);
    return actor === g.owner || ((g.access.get(actor) ?? -1) >= g.epoch && r && !r.left) ? null : "doesn't have the server key";
  }
  if (k === "invite") {
    if (!(permsIn(g, actor) & P.CREATE_INVITE)) return "missing Create invite";
    const okExp = m.exp === null || Number.isFinite(m.exp), okMax = m.max === null || (Number.isInteger(m.max) && m.max > 0);
    return HEX64.test(m.id || "") && B64K.test(m.i || "") && B64K.test(m.g || "") && okExp && okMax && !g.invites.has(m.id) ? null : "bad invite";
  }
  if (k === "invite-revoke") {
    const inv = g.invites.get(m.id);
    return inv && (inv.by === actor || (permsIn(g, actor) & P.MANAGE_SERVER)) ? null : "can't revoke that invite";
  }
  if (k === "join-deny") return permsIn(g, actor) & MOD_PERMS ? null : "missing Kick, Ban or Manage server";
  return "unknown";
}
// applyGov's part for PROT_KINDS
function applyProt(g, e, actor) {
  const m = e.m;
  const noteWraps = () => {
    for (const w of m.w.slice(0, 5000)) {
      if (!w || !UID_RE.test(w.u)) continue;
      g.access.set(w.u, Math.max(g.access.get(w.u) ?? -1, m.e));
      if (w.m) g.maccess.set(w.u, Math.max(g.maccess.get(w.u) ?? -1, m.e));
    }
  };
  switch (m.k) {
    case "protect": g.prot = { pid: m.pid, at: e.id }; g.epoch = m.e; g.epochs = [{ e: m.e, at: e.id }]; noteWraps(); break;
    case "keys": {
      if (m.rot) { g.epoch = m.e; g.epochs = [...g.epochs, { e: m.e, at: e.id }]; }
      noteWraps();
      const a = m.admit;
      if (a && typeof a === "object" && typeof a.inv === "string" && UID_RE.test(a.u || "")) {
        g.admits.set(a.inv, new Set([...(g.admits.get(a.inv) || []), a.u]));
        if (a.req != null) g.reqDone.add(String(a.req));
      }
      break;
    }
    case "invite": g.invites.set(m.id, { id: m.id, i: m.i, g: m.g, exp: m.exp, max: m.max, by: actor, at: e.at, row: e.id, revoked: false }); break;
    case "invite-revoke": g.invites.set(m.id, { ...g.invites.get(m.id), revoked: true }); break;
    case "join-deny": g.reqDone.add(String(m.req)); break;
  }
}
// a row through the gate when the server is protected (directly under s.id when it isn't)
// exp: expires_at of a disappearing row (protected: through hive_post2 of setup-disappearing.sql)
async function postRow(s, room, iv, ct, token = null, exp = null) {
  if (!gated(s) && !token) return s.rawSend(room, iv, ct, exp);
  const p_token = token || await writeToken(s, curEpoch(s));
  const args = { p_server: s.pid, p_room: room, p_iv: iv, p_ct: ct, p_token };
  const r = await withExpiry(exp, (x) => (x == null ? serverRpc("hive_post", args) : disRpc("hive_post2", { ...args, p_expires_at: new Date(x).toISOString() })));
  return { id: Number(r.id), server: s.pid, room, iv, ct, created_at: r.created_at };
}
// seal + post one event, again with the newest key when the database says the key changed
async function sendSealed(s, room, payload, layer = null) {
  const exp = layer !== "x" && Number.isFinite(payload.exp) ? payload.exp : null; // a disappearing event: the row's expires_at
  for (let i = 0; ; i++) {
    // layer {c: channel id}: that channel's own key when it has one (private channel in a protected server)
    const { iv, ct } = layer === "plain" ? { iv: PLAIN_IV, ct: JSON.stringify(payload) } : await sealRow(s, room, payload, layer === "x" ? "x" : layer && layer.c ? chanLayer(s, layer.c) : null);
    try { return await s.conn.send(room, iv, ct, exp); }
    catch (e) {
      if (!isStale(e) || i >= 3 || !gated(s)) throw e;
      await sleep(700 * (i + 1));
      await readMeta(s, true).catch(() => {}); // the new key, if it's for me
    }
  }
}
// a database call that needs the write token, again after catching up when the key just changed
async function withWrite(s, fn) {
  for (let i = 0; ; i++) {
    try { return await fn(await writeToken(s, curEpoch(s))); }
    catch (e) { if (!isStale(e) || i >= 2) throw e; await sleep(700 * (i + 1)); await readMeta(s, true).catch(() => {}); }
  }
}

// --- wrapping keys to people (ECDH P-256 + HKDF + AES-GCM)
async function wrapKeyFor(priv, pubB64, u, ctx) {
  const pub = await crypto.subtle.importKey("raw", unb64u(pubB64), ECDH, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
  return aesKey(await hkdfRaw(shared, "hive/wrap/v1|" + ctx + "|" + u));
}
// list: [{u, ek, x: what they get}] -> {epk, w}
async function makeWraps(ctx, list) {
  const eph = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  const epk = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey)));
  const w = [];
  for (const r of list) {
    try {
      const key = await wrapKeyFor(eph.privateKey, r.ek, r.u, ctx);
      const b = await seal(key, "hive/wrap|" + ctx + "|" + r.u, r.x);
      w.push({ u: r.u, iv: b.iv, ct: b.ct, ...(r.x.m ? { m: 1 } : {}), ...(r.x.o ? { o: 1 } : {}) });
    } catch (e) { console.error("couldn't wrap for", r.u, e); }
  }
  return { epk, w };
}
async function unwrapFrom(ctx, epk, w) {
  if (typeof epk !== "string" || !w || typeof w.iv !== "string" || typeof w.ct !== "string") return null;
  for (const priv of [ID.epriv, ...(ID.eprev || [])]) {
    if (!priv) continue;
    try { return await unseal(await wrapKeyFor(priv, epk, w.u, ctx), "hive/wrap|" + ctx + "|" + w.u, w.iv, w.ct); } catch {}
  }
  return null;
}
// what a key event gives me (whoever sent it: keys only decrypt; who may change what is the replay's
// business). True when I learned a server key I didn't have.
async function absorbKeys(s, m, walk = true) {
  let got = false;
  if (Number.isInteger(m.e) && m.e >= 0 && Array.isArray(m.w)) {
    for (const w of m.w.slice(0, 5000)) {
      if (!w || w.u !== s.me) continue;
      const x = await unwrapFrom(s.pid, m.epk, w);
      if (!x || typeof x !== "object") continue;
      if (x.k && await learnKey(s, m.e, x.k)) got = true;
      if (typeof x.m === "string" && x.m.length >= 32 && s.ks.m[m.e] !== x.m) { s.ks.m[m.e] = x.m; saveKeys(s); }
      if (typeof x.o === "string" && x.o.length >= 32 && s.ks.o !== x.o) { s.ks.o = x.o; saveKeys(s); }
    }
  }
  if (m.rot && m.prev && Number.isInteger(m.e) && m.e >= 2) {
    const list = s.prevs.get(m.e) || [];
    if (list.length < 5) list.push(m.prev);
    s.prevs.set(m.e, list);
  }
  if (walk && await walkPrev(s)) got = true;
  return got;
}
// older keys from newer ones (a fake prev can't open under the real K_e, so every candidate is tried)
async function walkPrev(s) {
  let got = false, more = true;
  while (more) {
    more = false;
    for (const [e, list] of s.prevs) {
      if (hasKey(s, e - 1) || !hasKey(s, e)) continue;
      for (const pv of list) {
        try {
          const x = await unseal(await epochKey(s, e), "hive/prev|" + s.id + "|" + e, pv.iv, pv.ct);
          if (x && await learnKey(s, e - 1, x.k)) { got = more = true; break; }
        } catch {}
      }
    }
  }
  return got;
}
// the first load of the settings log: find my keys before the replay needs them
async function keyPrepass(s, rows) {
  for (const r of rows) {
    if (typeof r.iv !== "string" || !r.iv.startsWith("x:")) continue;
    let m;
    try { m = await unseal(s.kx, s.metaRoom, r.iv.slice(2), r.ct); } catch { continue; }
    if (m && KEY_KINDS.has(m.k)) await absorbKeys(s, m, false);
  }
  await walkPrev(s);
}
// rows that came before their key: again, now that I may have it (the settings log rebuilt once)
function holdRow(s, row) { if (s.locked.length < 3000) s.locked.push(row); }
async function unlockRows(s) {
  const rows = s.locked.splice(0).sort((a, b) => Number(a.id) - Number(b.id));
  if (!rows.length) return;
  s.metaDefer = true;
  try {
    for (const r of rows) {
      const id = String(r.id);
      if (r.room === s.metaRoom) s.metaSeen.delete(id);
      else {
        const chId = s.rooms.get(r.room), b = chId && s.msgs.get(chId);
        if (b) b.seen.delete(id);
        const tid = s.thr && s.thr.rooms.get(r.room), t = tid && s.thr.byId.get(tid);
        if (t) t.box.seen.delete(id);
      }
      await handleRow(s, r, false);
    }
  } finally { s.metaDefer = false; }
  if (s.metaDirty) { s.metaDirty = false; await rebuildMeta(s); }
  if (s.ready && S.current === s.id) { renderSide(); renderHead(); scheduleRender(); }
  if (s.ready) govChanged(s); // e.g. my roster entry (with my ECDH key) now that I can post again
}
// my ECDH key changed (account sync): look for wraps to the new one
function protRescan(s) {
  if (!s.metaLog) return;
  enqueue(s, async () => {
    let got = false;
    for (const e of s.metaLog) if (e.ep === "x" && KEY_KINDS.has(e.m.k) && await absorbKeys(s, e.m, false)) got = true;
    for (const e of s.metaLog) if (e.m.k === "chan-keys" && await absorbChanKeys(s, e.m)) got = true;
    if (await walkChanPrev(s)) got = true;
    if (await walkPrev(s) || got) await unlockRows(s);
  });
}

// --- who gets keys
// everyone in the roster who hasn't left, isn't banned and has published an ECDH key; and me
function keyMembers(s) {
  const g = s.g, out = new Map();
  if (ID.ek) out.set(s.me, ID.ek); // first: the first row of a key change carries my own wrap, so my next rows count
  for (const r of g.roster.values()) if (!r.left && !g.bans.has(r.uid) && !g.moved.has(r.uid) && EK_RE.test(r.ek || "") && r.uid !== s.me) out.set(r.uid, r.ek);
  return out;
}
// in the roster without an ECDH key (an older app): left out of key changes until they open a new one
function keyless(s) { const g = s.g; return [...g.roster.values()].filter((r) => !r.left && !g.bans.has(r.uid) && !g.moved.has(r.uid) && r.uid !== s.me && !EK_RE.test(r.ek || "")); }
const isModIn = (g, uid) => uid === g.owner || !!(permsIn(g, uid) & MSG_MOD);
const inRoster = (s, uid = s.me) => { const r = s.g && s.g.roster.get(uid); return !!r && !r.left; };
// wraps of version e for these people, split over rows; the first row is `first` (protect / rot)
async function postKeyRows(s, e, list, first) {
  for (let i = 0; i === 0 || i < list.length; i += WRAPS_PER_ROW) {
    const { epk, w } = await makeWraps(s.pid, list.slice(i, i + WRAPS_PER_ROW));
    await sendMeta(s, i === 0 ? { ...first, e, epk, w } : { k: "keys", e, epk, w });
  }
}
const tokenHash = (t) => sha256hex(t);

// A new server key: kick, ban, "Reset server key". The database first (only one change per version
// wins), then the key event with a wrap for everyone who stays.
function rotateKey(s) {
  if (!s.g.prot) return Promise.resolve(0);
  if (s.rotating) return s.rotating;
  s.rotating = (async () => {
    const g = s.g, cur0 = g.epoch, e = cur0 + 1;
    const auth = s.ks.m[cur0] || s.ks.o;
    if (!auth) throw new Error("This device doesn't have the server's moderator key (yet). Try again in a moment.");
    if (e >= 2 && !hasKey(s, cur0)) throw new Error("You don't have the current server key.");
    const K = b64u(crypto.getRandomValues(new Uint8Array(32))), M = rand(32);
    s.ks.k[e] = K; s.ks.m[e] = M; saveKeys(s); // first, so a crash can't lose the key the database already wants
    try {
      await serverRpc("hive_server_rotate", { p_server: s.pid, p_auth: auth, p_epoch: e, p_write_hash: await tokenHash(await writeToken(s, e)), p_manage_hash: await tokenHash(M) });
    } catch (err) { delete s.ks.k[e]; delete s.ks.m[e]; s.wtc.delete(e); s.ek.delete(e); saveKeys(s); throw err; }
    s.wEpoch = e;
    const list = [...keyMembers(s)].map(([u, ek]) => ({ u, ek, x: { e, k: K, ...(isModIn(g, u) ? { m: M } : {}) } }));
    const prev = e >= 2 ? await seal(await epochKey(s, e), "hive/prev|" + s.id + "|" + e, { k: s.ks.k[cur0] }) : null;
    await postKeyRows(s, e, list, { k: "keys", rot: true, ...(prev ? { prev } : {}) });
    return list.length;
  })().finally(() => { s.rotating = null; });
  return s.rotating;
}

// Turns an owned server into a protected one (the owner): registers it, version 1 for everyone in
// the roster with an ECDH key. Keys are kept first, so a retry after a failure uses the same ones.
async function protectServer(s) {
  const g = s.g;
  if (!isOwner(s) || g.prot) return;
  if (!(await protAvailable())) return toast("Server setup needed: run setup-servers.sql in Supabase first");
  const without = keyless(s);
  const ok = await confirmBox({
    title: `Protect ${s.name}?`,
    text: "Kicks and bans become real: a new server key goes to everyone else, and the database refuses posts without it. Instead of the one secret link you get invites that expire, can be revoked and have a use limit. The old invite link stops working for new people (anyone who already had it can still read what was posted before now)."
      + (without.length ? `\n\n⚠ ${without.length} member${without.length === 1 ? " uses" : "s use"} an older Hive and won't get the new key until they open the new version: ${without.map((r) => r.name).slice(0, 20).join(", ")}${without.length > 20 ? ", …" : ""}. Anyone in the server lets them in then, automatically.` : ""),
    ok: "Protect server",
    // the dialog stays open (busy) until it's done or says why not
    run: async () => {
      if (!s.ks.k[1] || !s.ks.m[1] || !s.ks.o) { s.ks.k[1] = b64u(crypto.getRandomValues(new Uint8Array(32))); s.ks.m[1] = rand(32); s.ks.o = rand(32); saveKeys(s); }
      await serverRpc("hive_server_register", {
        p_proof: s.proof, p_epoch: 1, p_write_hash: await tokenHash(await writeToken(s, 1)), p_manage_hash: await tokenHash(s.ks.m[1]),
        p_owner_hash: await tokenHash(s.ks.o), p_knock_room: s.knockRoom, p_knock_hash: await tokenHash(s.knockToken),
      });
      s.preProt = true; s.wEpoch = 1;
      try {
        const list = [...keyMembers(s)].map(([u, ek]) => ({ u, ek, x: { e: 1, k: s.ks.k[1], ...(isModIn(g, u) ? { m: s.ks.m[1] } : {}), ...(u === s.me ? { o: s.ks.o } : {}) } }));
        await postKeyRows(s, 1, list, { k: "protect", pid: s.pid });
      } finally { s.preProt = false; }
      if (!s.g.prot) throw quietError("the protect event wasn't accepted");
    },
    fb: { busy: "Protecting…", done: "Protected", fail: "Not protected" },
  });
  if (ok) toast(`${s.name} is protected now. Make invites in Server settings → Invites`);
  if (SD.s === s) renderServerSettings();
}

// --- invites
const INV_EXP = [[1800, "30 minutes"], [3600, "1 hour"], [21600, "6 hours"], [43200, "12 hours"], [86400, "1 day"], [604800, "7 days"], [0, "Never"]];
const INV_MAX = [[0, "No limit"], [1, "1 use"], [5, "5 uses"], [10, "10 uses"], [25, "25 uses"], [50, "50 uses"], [100, "100 uses"]];
async function inviteKeys(raw) {
  const open = await hkdfHex(raw, "hive/invite/open/v1");
  return { open, id: await sha256hex(open), key: await aesKey(await hkdfRaw(raw, "hive/invite/key/v1")), revoke: await hkdfHex(raw, "hive/invite/revoke/v1") };
}
async function lobbyKeys(raw) {
  return { room: await hkdfHex(raw, "hive/lobby/room/v1"), key: await aesKey(await hkdfRaw(raw, "hive/lobby/key/v1")), token: await hkdfHex(raw, "hive/lobby/write/v1") };
}
const inviteLink = (I) => location.origin + location.pathname + "#i." + I;
function inviteFrom(text) {
  const t = String(text || "").trim(), at = t.lastIndexOf("#i.");
  const I = at >= 0 ? t.slice(at + 3) : t.startsWith("i.") ? t.slice(2) : "";
  try { return unb64u(I).length === 32 ? I : null; } catch { return null; }
}
// exp: seconds (0 = never), max: uses (0 = no limit). Returns the link.
async function createInvite(s, exp, max, chId = null) {
  if (locked(s)) throw new Error("You don't have this server's current key");
  const I = crypto.getRandomValues(new Uint8Array(32)), G = crypto.getRandomValues(new Uint8Array(32));
  const ik = await inviteKeys(I), lob = await lobbyKeys(G);
  // ch: a channel invite, opens that channel once in (channel features; older apps ignore it)
  const blob = await seal(ik.key, "hive/invite/" + ik.id, { v: 1, pid: s.pid, g: b64u(G), n: s.name, o: s.g.owner, ...(chId ? { ch: chId } : {}) });
  await withWrite(s, async (wt) => serverRpc("hive_invite_create", {
    p_server: s.pid, p_token: wt, p_id: ik.id, p_iv: blob.iv, p_ct: blob.ct, p_lobby_room: lob.room, p_lobby_hash: await tokenHash(lob.token),
    p_revoke_hash: await tokenHash(ik.revoke), p_expires_in: exp || null, p_max_uses: max || null,
  }));
  await sendGov(s, { k: "invite", id: ik.id, i: b64u(I), g: b64u(G), exp: exp ? Math.round(Date.now() + CLOCK.off + exp * 1000) : null, max: max || null });
  return inviteLink(b64u(I));
}
async function revokeInvite(s, inv) {
  const ik = await inviteKeys(unb64u(inv.i));
  await serverRpc("hive_invite_revoke", { p_id: inv.id, p_auth: ik.revoke });
  await sendGov(s, { k: "invite-revoke", id: inv.id });
}
// the copy-invite buttons: a legacy server's secret link, or a new 7-day invite
async function copyInvite(s) {
  if (!gated(s)) return copy(inviteUrl(s.secret), "Invite link copied. Anyone with it can join, share it privately");
  try { copy(await createInvite(s, 604800, 0), "Invite link copied: it works for 7 days (more options in Server settings → Invites)"); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "No invite made")); }
}
// the same, as a QR code to scan
async function showInviteQr(s) {
  if (!gated(s)) return qrDialog(s, inviteUrl(s.secret), "Anyone who scans this can join and read everything in the server. Only show it to people you trust.");
  try { qrDialog(s, await createInvite(s, 604800, 0), "Anyone who scans this can ask to join. This invite works for 7 days (more options in Server settings → Invites)."); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "No invite made")); }
}
// an invite link as a QR code. qr.js draws it in the page: the link is the key, so no QR service ever sees it
function qrDialog(s, link, note) {
  let m;
  try { m = window.HiveQR.matrix(link); } catch (e) { console.error(e); toast("Couldn't make a QR code of that link"); return; }
  let dlg = $("dlgQr");
  if (!dlg) { dlg = mkEl("dialog", { id: "dlgQr", class: "qr-dlg", "aria-labelledby": "qrTitle" }); document.body.append(dlg); }
  const name = s.name || "Hive server";
  dlg.textContent = "";
  dlg.append(mkEl("h3", { id: "qrTitle", text: name }),
    mkEl("div", { class: "qr-box" }, window.HiveQR.toSvg(m, { label: "QR code of an invite to " + name })),
    mkEl("p", { class: "muted", text: note }),
    mkEl("div", { class: "row end" },
      mkEl("button", { type: "button", text: "Download PNG", onclick: () => saveQr(m, name) }),
      mkEl("button", { type: "button", text: "Copy link", onclick: () => copy(link, "Invite link copied") }),
      mkEl("button", { type: "button", class: "primary", text: "Done", onclick: () => dlg.close() })));
  if (!dlg.open) dlg.showModal();
}
// whole pixels per module and about 1000px across: sharp when printed or shown on another screen
function saveQr(m, name) {
  const c = window.HiveQR.toCanvas(m, { scale: Math.max(4, Math.floor(1000 / (m.length + 8))) });
  c.toBlob((b) => {
    if (!b) { toast("Couldn't make the picture"); return; }
    const url = URL.createObjectURL(b), a = document.createElement("a");
    a.href = url; a.download = "hive-invite-" + (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "server") + ".png";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }, "image/png");
}
// what the QR dialog says about one invite from Server settings → Invites
function invQrNote(inv) {
  const until = inv.exp ? `It works until ${new Date(inv.exp).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : "It doesn't expire";
  return `Anyone who scans this can ask to join. ${until}${inv.max ? `, for up to ${inv.max} ${inv.max === 1 ? "person" : "people"}` : ""}, unless it's revoked.`;
}
// a lobby per invite: rows there are join requests and grants
async function deriveLobbies(s) {
  for (const inv of s.g.invites.values()) {
    if (s.lobbies.has(inv.id) || !B64K.test(inv.g)) continue;
    const lob = await lobbyKeys(unb64u(inv.g));
    s.lobbies.set(inv.id, lob); s.lobbyRooms.set(lob.room, inv.id);
  }
}
// lobby and knock rooms: every row since the last look (requests wait there while nobody is online)
async function lobbyCatchUp(s) {
  if (!s.g.prot || s.lobbyBusy || !S.servers.has(s.id)) return;
  s.lobbyBusy = true;
  try {
    await deriveLobbies(s);
    const rooms = [s.knockRoom];
    for (const inv of s.g.invites.values()) if (!inv.revoked && (!inv.exp || inv.exp > Date.now() - 7 * 864e5) && s.lobbies.has(inv.id)) rooms.push(s.lobbies.get(inv.id).room);
    for (const room of rooms) s.lobbyLast.set(room, (await readForward(s, room, s.lobbyLast.get(room) || 0, false)).last);
  } catch (e) { console.error(e); } finally { s.lobbyBusy = false; }
}
// handleRow's hook for knock and lobby rooms
async function lobbyRow(s, row) {
  const id = String(row.id);
  if (s.lobbySeen.has(id)) return;
  s.lobbySeen.add(id);
  if (!s.g.prot || row.server !== s.pid) return;
  let p;
  if (row.room === s.knockRoom) {
    const l = layerOf(row.iv);
    if (l.L !== "x") return;
    try { p = await unseal(s.kx, s.knockRoom, l.iv, row.ct); } catch { return; }
    const ver = await verifyEvent(s.lobCtx, row, p);
    if (!ver.ok || p.k !== "knock" || !EK_RE.test(p.ek || "")) return;
    s.knocks.set(ver.uid, { uid: ver.uid, ek: p.ek, row: Number(row.id), at: row.created_at });
  } else {
    const invId = s.lobbyRooms.get(row.room), lob = invId && s.lobbies.get(invId);
    if (!lob) return;
    try { p = await unseal(lob.key, row.room, row.iv, row.ct); } catch { return; }
    const ver = await verifyEvent(s.lobCtx, row, p);
    if (!ver.ok || p.k !== "join" || p.inv !== invId || !EK_RE.test(p.ek || "")) return;
    s.joinReqs.set(id, { req: id, uid: ver.uid, ek: p.ek, n: clean(p.name, 30) || "someone", inv: invId, at: row.created_at });
  }
  protSoon(s);
}
// may this join request get in? null, or why not
function joinWhy(s, r) {
  const g = s.g, inv = g.invites.get(r.inv), admitted = g.admits.get(r.inv);
  if (!inv) return "unknown invite";
  if (inv.revoked) return "the invite was revoked";
  if (inv.exp && Date.parse(r.at) > inv.exp) return "the invite had expired";
  if (inv.max && admitted && admitted.size >= inv.max && !admitted.has(r.uid)) return "the invite was used up";
  if (g.bans.has(r.uid)) return "banned";
  if (g.moved.has(r.uid)) return "an old key of someone";
  return null;
}
// join requests nobody has answered yet
function openJoins(s) { return [...s.joinReqs.values()].filter((r) => !s.g.reqDone.has(r.req) && !(inRoster(s, r.uid) && (s.g.access.get(r.uid) ?? -1) >= s.g.epoch)); }
// let a newcomer in: version e for them in the settings log, the secret for them in the lobby
async function grantJoin(s, r) {
  if (s.granting.has(r.req)) return;
  s.granting.add(r.req);
  try {
    const e = s.g.epoch;
    const { epk, w } = await makeWraps(s.pid, [{ u: r.uid, ek: r.ek, x: { e, ...(e ? { k: s.ks.k[e] } : {}) } }]);
    await sendMeta(s, { k: "keys", e, epk, w, admit: { u: r.uid, inv: r.inv, req: r.req } });
    const lob = s.lobbies.get(r.inv);
    const gw = await makeWraps(s.pid, [{ u: r.uid, ek: r.ek, x: { s: s.secret } }]);
    const body = await signEvent(s.lobCtx, lob.room, { k: "grant", req: r.req, u: r.uid, epk: gw.epk, w: gw.w, n: S.name });
    const sealed = await seal(lob.key, lob.room, body);
    await postRow(s, lob.room, sealed.iv, sealed.ct);
  } finally { s.granting.delete(r.req); }
}
// a version-e wrap for someone already in (knock, missed by a key change, new moderator)
async function grantMember(s, uid, ek, withManage) {
  const e = s.g.epoch, M = withManage ? s.ks.m[e] : null;
  const { epk, w } = await makeWraps(s.pid, [{ u: uid, ek, x: { e, ...(e ? { k: s.ks.k[e] } : {}), ...(M ? { m: M } : {}) } }]);
  await sendMeta(s, { k: "keys", e, epk, w });
}
// who answers: the online key holder with the lowest uid goes first; everyone else waits a while
// (so two apps rarely answer the same request, and a request still gets answered if that one is gone)
function firstHelper(s) {
  const g = s.g;
  const here = s.members.map((m) => m.s).filter((u) => UID_RE.test(u) && inRoster(s, u) && (g.access.get(u) ?? -1) >= g.epoch);
  return here.sort()[0] || null;
}
function protSoon(s, ms = null) {
  clearTimeout(s.protTimer);
  s.protTimer = setTimeout(() => protTick(s).catch((e) => console.error(e)), ms ?? (firstHelper(s) === s.me ? 400 : 5000 + Math.random() * 4000));
}
async function protTick(s) {
  if (!s.ready || s.gone || !S.servers.has(s.id) || !s.g.prot) return;
  if (locked(s)) return knockMaybe(s);
  const g = s.g, tried = (k) => { const t = s.grantTry.get(k); if (t && Date.now() - t < 60000) return true; s.grantTry.set(k, Date.now()); return false; };
  await deriveLobbies(s);
  for (const r of openJoins(s)) {
    if (joinWhy(s, r) || g.approval === "manual" || tried("j" + r.req)) continue;
    await grantJoin(s, r).catch((e) => console.error(e));
  }
  const members = keyMembers(s);
  for (const k of s.knocks.values()) if (inRoster(s, k.uid) && !g.bans.has(k.uid) && !g.moved.has(k.uid) && (g.access.get(k.uid) ?? -1) < g.epoch && !members.has(k.uid)) members.set(k.uid, k.ek);
  for (const [uid, ek] of members) {
    if (uid === s.me || g.bans.has(uid)) continue;
    const knock = s.knocks.get(uid);
    const needKey = (g.access.get(uid) ?? -1) < g.epoch, needM = isModIn(g, uid) && (g.maccess.get(uid) ?? -1) < g.epoch && !!s.ks.m[g.epoch];
    if ((!needKey && !needM) || tried("m" + uid + "." + g.epoch + "." + needM)) continue;
    await grantMember(s, uid, knock && needKey ? knock.ek : ek, needM).catch((e) => console.error(e));
  }
  if (SD.s === s && SD.tab === "invites") refreshServerSettings();
}
// I'm in the roster but without the current key: ask in the knock room (again after 10 minutes)
async function knockMaybe(s) {
  if (!locked(s) || !inRoster(s) || s.g.bans.has(s.me) || !ID.ek) return;
  const k = "hive-knock-" + s.id + "-" + s.g.epoch;
  if (Date.now() - (Number(store.get(k)) || 0) < 600000) return;
  store.set(k, String(Date.now()));
  try {
    const body = await signEvent(s.lobCtx, s.knockRoom, { k: "knock", ek: ID.ek, n: S.name });
    const { iv, ct } = await seal(s.kx, s.knockRoom, body);
    await postRow(s, s.knockRoom, "x:" + iv, ct, s.knockToken);
  } catch (e) { console.error(e); store.del(k); }
}
// govAfterLoad's hook: is it deleted in the database? then the lobbies and my keys
async function protAfterLoad(s) {
  if (await protAvailable()) {
    try {
      s.dbInfo = await serverRpc("hive_server_info", { p_server: s.pid });
      if (s.dbInfo.registered && s.dbInfo.deleted) { serverGone(s); return; }
    } catch (e) { console.error(e); }
  }
  if (s.g.prot) lobbyCatchUp(s).then(() => protSoon(s));
}
// govChanged's hook
function protChanged(s) {
  if (!s.g.prot) return;
  if (s.trackedE !== curEpoch(s)) { s.trackedE = curEpoch(s); trackMe(s); } // presence under the new key
  if (s.g.invites.size > s.lobbies.size) setTimeout(() => lobbyCatchUp(s), 0);
  protSoon(s);
}

// --- the newcomer's side: pending joins ("hive-joins": [{pid, g, inv, n, at}]) and their lobbies
const JOINS = new Map(); // pid -> {j, lob, conn, timer}
const pendingJoins = () => store.json("hive-joins", []).filter((j) => j && HEX64.test(j.pid) && B64K.test(j.g));
function savePendingJoins(list) { store.set("hive-joins", JSON.stringify(list.slice(-20))); renderRail(); }
async function joinInvite(I) {
  clearHash();
  if (!(await ensureName())) return;
  const ik = await inviteKeys(unb64u(I));
  let res, b;
  try { res = await serverRpc("hive_invite_open", { p_token: ik.open }); }
  catch (e) { return confirmBox({ title: "Can't join", text: e.code === "setup" ? "This Hive isn't set up for invites yet (setup-servers.sql)." : e.message, ok: "OK" }); }
  try { b = await unseal(ik.key, "hive/invite/" + ik.id, res.iv, res.ct); } catch { return toast("This invite is damaged"); }
  if (!b || b.pid !== res.server || !B64K.test(b.g || "")) return toast("This invite is damaged");
  const known = [...S.servers.values()].find((x) => x.pid === b.pid);
  if (known && !locked(known)) { toast(`You're already in ${known.name}`); return openServer(known.id); }
  const j = { pid: b.pid, g: b.g, inv: ik.id, n: clean(b.n, 60) || "Server", at: Date.now(), ...(typeof b.ch === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(b.ch) ? { ch: b.ch } : {}) };
  savePendingJoins([...pendingJoins().filter((x) => x.pid !== j.pid), j]);
  await startJoin(j, true);
}
async function startJoin(j, show = false) {
  if (JOINS.has(j.pid)) { if (show) joinDialog(j); return; }
  const lob = await lobbyKeys(unb64u(j.g));
  const st = { j, lob, sent: false, done: false };
  JOINS.set(j.pid, st);
  const h = { row: (row) => joinRow(st, row), presence() {}, typing() {}, ack() {}, status(x) { if (x === "SUBSCRIBED") joinPoll(st); } };
  st.conn = DEMO ? demoConn(j.pid, rand(9), h) : supabaseConn(j.pid, rand(9), h);
  st.timer = setInterval(() => joinPoll(st), 15000);
  renderRail();
  if (show) joinDialog(j);
  await joinPoll(st);
  if (!st.sent && !st.done) {
    try {
      const body = await signEvent({ id: j.pid, lme: null }, lob.room, { k: "join", inv: j.inv, ek: ID.ek, name: S.name });
      const { iv, ct } = await seal(lob.key, lob.room, body);
      await serverRpc("hive_post", { p_server: j.pid, p_room: lob.room, p_iv: iv, p_ct: ct, p_token: lob.token });
      st.sent = true;
    } catch (e) { console.error(e); toast("Couldn't ask to join: " + e.message); }
  }
}
async function joinPoll(st) {
  if (st.done || st.polling) return;
  st.polling = true;
  try { for (const row of await st.conn.history(st.lob.room, {})) await joinRow(st, row); }
  catch (e) { console.error(e); } finally { st.polling = false; }
}
async function joinRow(st, row) {
  if (st.done || row.room !== st.lob.room) return;
  let p;
  try { p = await unseal(st.lob.key, row.room, row.iv, row.ct); } catch { return; }
  if (!p || typeof p !== "object") return;
  if (p.k === "join" && p.s === ID.uid) { st.sent = true; return; }
  if (p.k !== "grant" || p.u !== ID.uid || !Array.isArray(p.w)) return;
  for (const w of p.w) {
    if (!w || w.u !== ID.uid) continue;
    const x = await unwrapFrom(st.j.pid, p.epk, w);
    const secret = x && typeof x.s === "string" ? secretFrom(x.s) : null;
    if (!secret || (await deriveServer(secret)).pid !== st.j.pid) continue; // only the real server's secret
    return finishJoin(st, secret);
  }
}
async function finishJoin(st, secret) {
  if (st.done) return;
  st.done = true;
  stopJoin(st.j.pid);
  const dlg = $("dlgJoinWait");
  if (dlg && dlg.open) dlg.close();
  await joinSecret(secret, true);
  toast(`You're in ${st.j.n}!`);
  if (st.j.ch) { const sv = [...S.servers.values()].find((x) => x.secret === secret); if (sv && sv.channels.has(st.j.ch)) openServer(sv.id, st.j.ch); } // a channel invite
}
function stopJoin(pid) {
  const st = JOINS.get(pid);
  if (st) { st.done = true; clearInterval(st.timer); try { st.conn.close(); } catch {} JOINS.delete(pid); }
  savePendingJoins(pendingJoins().filter((x) => x.pid !== pid));
}
function joinDialog(j) {
  let dlg = $("dlgJoinWait");
  if (!dlg) { dlg = mkEl("dialog", { id: "dlgJoinWait", class: "join-wait" }); document.body.append(dlg); }
  dlg.textContent = "";
  dlg.append(mkEl("h3", { text: `Joining ${j.n}` }),
    mkEl("p", { class: "join-spin", text: "⏳ Waiting for someone in the server to let you in." }),
    mkEl("p", { class: "muted", text: "Any member's Hive does it automatically while it's open (unless the server approves joins by hand). You can close this: Hive keeps asking in the background, and the server shows up as soon as you're in." }),
    mkEl("div", { class: "row end" },
      mkEl("button", { type: "button", class: "ghost", text: "Cancel request", onclick: () => { stopJoin(j.pid); dlg.close(); toast("Join request cancelled"); } }),
      mkEl("button", { type: "button", class: "primary", text: "OK", onclick: () => dlg.close() })));
  if (!dlg.open) dlg.showModal();
}

// --- real deletes and ownership with the database's tokens
async function realDelete(s, m) {
  const auth = s.ks.m[s.g.epoch] || s.ks.o;
  if (!s.g.prot || !auth || !iCan(s, P.MANAGE_MESSAGES, m.th ? null : s.current)) return 0;
  const ids = [m.id, ...(m.fxRows || [])].filter((x) => /^\d+$/.test(String(x))).map(Number).slice(0, 500);
  if (!ids.length) return 0;
  const r = await serverRpc("hive_messages_delete", { p_server: s.pid, p_auth: auth, p_ids: ids });
  return r.deleted || 0;
}
// ownership in a protected server: a new owner token, wrapped to the new owner before the transfer
async function protTransfer(s, uid) {
  const r = s.g.roster.get(uid);
  if (!s.ks.o) throw new Error("This device doesn't have the owner key of this server.");
  if (!r || !EK_RE.test(r.ek || "")) throw new Error(`${nameOf(s, uid)} needs to open the new version of Hive first.`);
  const O = rand(32), e = s.g.epoch;
  await serverRpc("hive_server_set_owner", { p_server: s.pid, p_owner: s.ks.o, p_owner_hash: await tokenHash(O) });
  const { epk, w } = await makeWraps(s.pid, [{ u: uid, ek: r.ek, x: { e, ...(e ? { k: s.ks.k[e] } : {}), o: O, ...(s.ks.m[e] ? { m: s.ks.m[e] } : {}) } }]);
  await sendMeta(s, { k: "keys", e, epk, w });
  s.ks.o = null; saveKeys(s);
}

// Demo stand-in for setup-servers.sql: the same functions, checks and messages, over localStorage
// ("hive-demo-srv", shared by every demo tab, like the database). Not secure, only for trying it out.
function demoDb() { const d = store.json("hive-demo-srv", null) || {}; d.servers ||= {}; d.invites ||= {}; return d; }
async function demoServerRpc(fn, a) {
  await sleep(40);
  const db = demoDb(), save = () => store.set("hive-demo-srv", JSON.stringify(db));
  const raise = (msg, hint) => { const e = new Error(msg); e.code = "P0001"; if (hint) e.hint = hint; throw e; };
  const hex64 = (x, what) => { if (typeof x !== "string" || !HEX64.test(x)) raise(`Bad ${what}. This needs the newest version of Hive, please reload the page.`); };
  const H = (t) => sha256hex(String(t ?? ""));
  const srv = (id) => { const v = db.servers[id]; if (!v) raise("This server isn't protected (or doesn't exist)."); if (v.deleted_at) raise("This server was deleted by its owner."); return v; };
  const mayManage = async (v, t) => { const h = await H(t); return h === v.manage_hash || h === v.owner_hash; };
  const now = Date.now(), iso = (ms) => (ms ? new Date(ms).toISOString() : null);
  switch (fn) {
    case "hive_server_info": { const v = db.servers[a.p_server]; return v ? { registered: true, epoch: v.epoch, deleted: !!v.deleted_at } : { registered: false }; }
    // setup-block.sql (missing while localStorage "hive-demo-noblock" is set): every token at once, invites revoked
    case "hive_server_set_tokens": {
      if (localStorage.getItem("hive-demo-noblock")) break;
      const v = srv(a.p_server);
      for (const k of ["p_write_hash", "p_manage_hash", "p_owner_hash", "p_knock_hash"]) hex64(a[k], k.slice(2).replace("_", " "));
      if ((await H(a.p_owner)) !== v.owner_hash) raise("Only the owner can do that.");
      Object.assign(v, { write_hash: a.p_write_hash, manage_hash: a.p_manage_hash, owner_hash: a.p_owner_hash, knock_hash: a.p_knock_hash, epoch: v.epoch + 1, rotated_at: now });
      for (const i of Object.values(db.invites)) if (i.server === a.p_server) i.revoked = true;
      save(); return { epoch: v.epoch };
    }
    case "hive_server_register": {
      hex64(a.p_proof, "proof");
      for (const k of ["p_write_hash", "p_manage_hash", "p_owner_hash", "p_knock_room", "p_knock_hash"]) hex64(a[k], k.slice(2).replace("_", " "));
      if (a.p_epoch !== 0 && a.p_epoch !== 1) raise("Bad key version.");
      const id = await H(a.p_proof), v = db.servers[id];
      if (v) { if (!v.deleted_at && v.owner_hash === a.p_owner_hash && v.write_hash === a.p_write_hash) return { id, epoch: v.epoch }; raise("This server is already protected."); }
      db.servers[id] = { epoch: a.p_epoch, write_hash: a.p_write_hash, manage_hash: a.p_manage_hash, owner_hash: a.p_owner_hash, knock_room: a.p_knock_room, knock_hash: a.p_knock_hash, created_at: now, deleted_at: null };
      save(); return { id, epoch: a.p_epoch };
    }
    // setup-disappearing.sql's two functions (missing while the demo flag hive-demo-nodis is set)
    case "hive_sweep": {
      if (demoDisMissing()) break;
      return demoSweep();
    }
    case "hive_post2":
      if (demoDisMissing()) break;
      if (a.p_expires_at != null && !(Date.parse(a.p_expires_at) > now && Date.parse(a.p_expires_at) <= now + EXP_MAX)) raise("A disappearing message must expire in the future and at most 30 days from now.", "hive-expiry");
      // falls through: hive_post, with the expiry
    case "hive_post": {
      hex64(a.p_server, "server id"); hex64(a.p_room, "room id");
      const v = db.servers[a.p_server];
      if (!v) raise("This server isn't protected (or doesn't exist).");
      if (v.deleted_at) raise("This server was deleted by its owner.");
      const h = await H(a.p_token);
      const ok = h === v.write_hash || (a.p_room === v.knock_room && h === v.knock_hash)
        || Object.values(db.invites).some((i) => i.server === a.p_server && i.lobby_room === a.p_room && i.lobby_hash === h && !i.revoked && (!i.expires_at || i.expires_at > now));
      if (!ok) raise("The server key changed, or you are no longer in this server.", "hive-stale");
      const row = demoInsert(a.p_server, a.p_room, a.p_iv, a.p_ct, false, fn === "hive_post2" && a.p_expires_at ? Date.parse(a.p_expires_at) : null);
      return { id: row.id, created_at: row.created_at };
    }
    // setup-viewonce.sql: move expires_at EARLIER (never later, never onto a row without one), at most 200
    // ids, the time at least a second from now; unprotected servers' rows only, or (…_p) one protected
    // server's rows with its write token. Missing while the demo flag hive-demo-novo is set.
    case "hive_expire_early": case "hive_expire_early_p": {
      if (demoVoMissing()) break;
      if (!Array.isArray(a.p_ids) || a.p_ids.length > 200 || !a.p_ids.every((x) => Number.isSafeInteger(x))) raise("At most 200 message ids per call.");
      if (!Number.isFinite(Date.parse(a.p_until))) raise("Bad time.");
      const until = Math.max(Date.parse(a.p_until), now + 1000), want = new Set(a.p_ids);
      let keys = [];
      if (fn === "hive_expire_early_p") {
        hex64(a.p_server, "server id");
        const v = srv(a.p_server);
        if ((await H(a.p_token)) !== v.write_hash) raise("The server key changed, or you are no longer in this server.", "hive-stale");
        keys = ["hive-demo-rows-" + a.p_server];
      } else {
        try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith("hive-demo-rows-") && !db.servers[k.slice(15)]) keys.push(k); } } catch {}
      }
      let n = 0;
      for (const k of keys) {
        const all = store.json(k, []);
        let hit = false;
        for (const r of all) if (want.has(r.id) && r.expires_at && Date.parse(r.expires_at) > until) { r.expires_at = iso(until); n++; hit = true; }
        if (hit) store.set(k, JSON.stringify(all));
      }
      return { updated: n };
    }
    case "hive_server_rotate": {
      const v = srv(a.p_server); hex64(a.p_write_hash, "write hash"); hex64(a.p_manage_hash, "manage hash");
      if (!(await mayManage(v, a.p_auth))) raise("You don't have the moderator key of this server.");
      if (a.p_epoch !== v.epoch + 1) raise("Someone else changed the server key just now. Please try again.", "hive-epoch");
      Object.assign(v, { epoch: a.p_epoch, write_hash: a.p_write_hash, manage_hash: a.p_manage_hash, rotated_at: now });
      save(); return { epoch: a.p_epoch };
    }
    case "hive_server_set_manage": {
      const v = srv(a.p_server); hex64(a.p_manage_hash, "manage hash");
      if (!(await mayManage(v, a.p_auth))) raise("You don't have the moderator key of this server.");
      v.manage_hash = a.p_manage_hash; save(); return { ok: true };
    }
    case "hive_server_set_owner": {
      const v = srv(a.p_server); hex64(a.p_owner_hash, "owner hash");
      if ((await H(a.p_owner)) !== v.owner_hash) raise("Only the owner can do that.");
      v.owner_hash = a.p_owner_hash; save(); return { ok: true };
    }
    case "hive_server_delete": {
      const v = srv(a.p_server);
      if ((await H(a.p_owner)) !== v.owner_hash) raise("Only the owner can delete the server.");
      const n = demoRows(a.p_server).length;
      store.set("hive-demo-rows-" + a.p_server, "[]");
      for (const [id, i] of Object.entries(db.invites)) if (i.server === a.p_server) delete db.invites[id];
      v.deleted_at = now; save(); return { deleted: n };
    }
    case "hive_channel_clear": return demoChannelClear(db, a, srv, mayManage); // setup-clear.sql (clearing a channel)
    case "hive_messages_delete": {
      const v = srv(a.p_server);
      if (!(await mayManage(v, a.p_auth))) raise("You don't have the moderator key of this server.");
      const ids = new Set((a.p_ids || []).map(Number));
      if (ids.size > 500) raise("Too many messages at once (500 at most).");
      const all = demoRows(a.p_server), keep = all.filter((r) => !ids.has(r.id));
      store.set("hive-demo-rows-" + a.p_server, JSON.stringify(keep));
      return { deleted: all.length - keep.length };
    }
    case "hive_invite_create": {
      const v = srv(a.p_server);
      if ((await H(a.p_token)) !== v.write_hash) raise("The server key changed, or you are no longer in this server.", "hive-stale");
      for (const k of ["p_id", "p_lobby_room", "p_lobby_hash", "p_revoke_hash"]) hex64(a[k], k.slice(2).replace("_", " "));
      if (typeof a.p_iv !== "string" || a.p_iv.length < 8 || a.p_iv.length > 32 || typeof a.p_ct !== "string" || !a.p_ct.length || a.p_ct.length > 4000) raise("Bad invite.");
      if (a.p_expires_in != null && !(a.p_expires_in >= 60 && a.p_expires_in <= 30 * 86400)) raise("Invites expire after 1 minute to 30 days, or never.");
      if (a.p_max_uses != null && !(a.p_max_uses >= 1 && a.p_max_uses <= 1000)) raise("Invites can be used 1 to 1000 times, or without a limit.");
      if (db.invites[a.p_id]) raise("That invite exists already.");
      const exp = a.p_expires_in ? now + a.p_expires_in * 1000 : null;
      db.invites[a.p_id] = { server: a.p_server, blob_iv: a.p_iv, blob_ct: a.p_ct, lobby_room: a.p_lobby_room, lobby_hash: a.p_lobby_hash, revoke_hash: a.p_revoke_hash, expires_at: exp, max_uses: a.p_max_uses ?? null, uses: 0, revoked: false, created_at: now };
      save(); return { id: a.p_id, expires_at: iso(exp) };
    }
    case "hive_invite_open": {
      const id = await H(a.p_token), i = db.invites[id];
      if (!i) raise("This invite link doesn't work. It may be mistyped, or it was deleted with its server.");
      if ((db.servers[i.server] || {}).deleted_at) raise("This server was deleted by its owner.");
      if (i.revoked) raise("This invite was revoked.");
      if (i.expires_at && i.expires_at <= now) raise("This invite has expired.");
      if (i.max_uses && i.uses >= i.max_uses) raise("This invite has been used up.");
      i.uses++; save();
      return { server: i.server, iv: i.blob_iv, ct: i.blob_ct };
    }
    case "hive_invite_revoke": {
      const i = db.invites[a.p_id];
      if (!i) raise("Unknown invite.");
      if ((await H(a.p_auth)) !== i.revoke_hash && !(await mayManage(db.servers[i.server], a.p_auth))) raise("You can't revoke this invite.");
      i.revoked = true; save(); return { ok: true };
    }
    case "hive_invite_list": {
      const v = db.servers[a.p_server];
      if (!v || v.deleted_at) raise("This server isn't protected (or doesn't exist).");
      if ((await H(a.p_token)) !== v.write_hash) raise("The server key changed, or you are no longer in this server.", "hive-stale");
      return Object.entries(db.invites).filter(([, i]) => i.server === a.p_server).sort((x, y) => y[1].created_at - x[1].created_at)
        .map(([id, i]) => ({ id, uses: i.uses, max_uses: i.max_uses, expires_at: iso(i.expires_at), revoked: i.revoked, created_at: iso(i.created_at) }));
    }
  }
  const e = new Error("Could not find the function public." + fn); e.code = "PGRST202"; throw e;
}

// ---------- welcome screen, rules, self-assignable roles ----------
const rulesOkKey = (s) => "hive-rules-ok-" + s.id;
function needsWelcome(s) {
  const g = s && s.g;
  if (!g || !g.secured || !g.welcome.on || isOwner(s) || iCan(s, P.MANAGE_SERVER) || store.get(rulesOkKey(s))) return false;
  const r = g.roster.get(s.me);
  return !r || r.left || !(r.joinedId < g.welcome.since); // joined after it was turned on (or not yet)
}
function openWelcome(s) {
  if (!s || !s.g) return;
  const g = s.g, w = g.welcome, gated = needsWelcome(s);
  const dlg = cfDialog("dlgWelcome");
  dlg.classList.add("welcome-dlg");
  const mine = new Set(g.memberRoles.get(s.me) || []), pick = new Set([...mine].filter((rid) => selfable(g, rid)));
  const head = mkEl("div", { class: "wel-head" });
  if (g.profile.banner) { const b = mkEl("div", { class: "wel-banner" }); paintImg(b, s, g.profile.banner); head.append(b); }
  const ic = mkEl("div", { class: "inv-icon", text: initials(s.name) }); paintImg(ic, s, g.profile.icon);
  head.append(mkEl("div", { class: "inv-row" }, ic, mkEl("span", { class: "inv-text" }, mkEl("small", { text: "Welcome to" }), mkEl("b", { text: s.name }), g.profile.desc ? mkEl("small", { class: "muted", text: clean(g.profile.desc, 200) }) : null)));
  const roles = w.roles.filter((rid) => selfable(g, rid));
  const chips = mkEl("div", { class: "chips wel-roles" });
  const drawChips = () => {
    chips.textContent = "";
    for (const rid of roles) {
      const r = g.roles.get(rid), on = pick.has(rid);
      chips.append(mkEl("button", { type: "button", class: "role-chip pick" + (on ? " on" : ""), "aria-pressed": String(on), onclick: () => { if (on) pick.delete(rid); else pick.add(rid); drawChips(); } },
        mkEl("i", { style: `background:${r.color || "var(--muted)"}` }), (on ? "✓ " : "") + r.name));
    }
  };
  drawChips();
  const agree = mkEl("input", { type: "checkbox", checked: !gated });
  const go = mkEl("button", { type: "submit", class: "primary", text: gated ? "Accept and start chatting" : "Save" });
  const sync = () => { go.disabled = !agree.checked; };
  agree.onchange = sync; sync();
  const form = mkEl("form", { noValidate: true },
    head,
    w.rules ? mkEl("section", { class: "pc-sec" }, mkEl("h4", { text: "Rules" }), mkEl("div", { class: "wel-rules", text: w.rules })) : null,
    roles.length ? mkEl("section", { class: "pc-sec" }, mkEl("h4", { text: "Pick your roles" }), mkEl("p", { class: "muted small", text: "Optional. You can change them later from the server menu." }), chips) : null,
    w.rules ? mkEl("label", { class: "check" }, agree, mkEl("span", { text: "I've read the rules and agree to them" })) : null,
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: gated ? "Later" : "Cancel", onclick: () => dlg.close() }), go));
  if (!w.rules) agree.checked = true, sync();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!agree.checked) return;
    store.set(rulesOkKey(s), "1");
    const before = [...mine].filter((rid) => selfable(g, rid)).sort().join(), after = [...pick].sort().join();
    if (before !== after) {
      if (cur() === s) renderHead(); // the rules count as accepted either way
      if (!(await withFeedback(go, () => sendGov(s, { k: "self-roles", roles: [...pick] }), { done: "Saved", fail: "Roles not changed" }))) return;
      await new Promise((r) => setTimeout(r, 600));
    }
    dlg.close();
    if (cur() === s) renderHead();
    if (gated) toast("Welcome! You can chat now");
  };
  dlg.append(form);
  emojify(dlg);
  dlg.showModal();
  go.focus();
}
// Settings → Welcome: on/off, the rules, which roles people can pick themselves
function srvWelcome(s, el) {
  const g = s.g, w = g.welcome, manage = iCan(s, P.MANAGE_SERVER), owner = isOwner(s), top = topPos(g, s.me);
  const on = mkEl("input", { type: "checkbox", checked: w.on, disabled: !manage });
  const rules = mkEl("textarea", { rows: 8, maxLength: 2000, disabled: !manage, placeholder: "1. Be kind.\n2. No spam.", "aria-label": "Rules" });
  rules.value = w.rules;
  const picked = new Set(w.roles);
  const list = mkEl("div", { class: "perm-list" });
  for (const rid of g.roleOrder) {
    const r = g.roles.get(rid), safe = !(r.perms & ~SELF_SAFE), mayPick = manage && safe && (owner || rolePos(g, rid) < top);
    const cb = mkEl("input", { type: "checkbox", checked: picked.has(rid), disabled: !mayPick, onchange: () => { if (cb.checked) picked.add(rid); else picked.delete(rid); } });
    list.append(mkEl("label", { class: "perm" }, mkEl("span", {}, mkEl("b", {}, mkEl("i", { class: "dot", style: `display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;background:${r.color || "var(--muted)"}` }), r.name),
      mkEl("small", { class: "muted", text: safe ? "" : "Has permissions beyond sending, reacting, attaching and inviting, so it can't be self-assignable." })), cb));
  }
  if (!g.roleOrder.length) list.append(mkEl("p", { class: "muted", text: "No roles yet. Make some in Roles first." }));
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", disabled: !manage, "data-fb": "welcome-save", onclick: async () => {
    const ev = { k: "welcome", on: on.checked, rules: rules.value.trim().slice(0, 2000), roles: g.roleOrder.filter((rid) => picked.has(rid)) };
    if (await withFeedback(save, () => sendGov(s, ev), { done: "Saved", fail: "Not saved" })) renderServerSettings();
  } });
  el.append(
    srvCard("Welcome screen", mkEl("label", { class: "check" }, on, mkEl("span", { text: "Show new members a welcome screen with the rules. They accept the rules before they can chat." })),
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Rules" }), rules),
      mkEl("p", { class: "muted small", text: "Kept by up-to-date Hive apps: someone on an old version, or a modified one, can still post without accepting." })),
    srvCard("Self-assignable roles", mkEl("p", { class: "muted", text: "Members can pick these on the welcome screen and later from the server menu." }), list),
    manage ? mkEl("div", { class: "row end sticky" }, mkEl("button", { type: "button", class: "ghost", text: "Preview", onclick: () => openWelcome(s) }), save) : mkEl("p", { class: "muted", text: "You need Manage server to change these." }));
}
// an expected refusal (slowmode, no permission): a toast, not a console error
const quietError = (msg) => Object.assign(new Error(msg), { quiet: true });
function fmtLeft(ms) { const t = Math.ceil(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`; }

// ---------- server settings dialog, member list, profiles ----------
// A full-screen dialog with tabs. Tabs are a list, so later ones (bans, channels, welcome screen)
// only need an entry here and a render function.
const SD = { s: null, tab: "overview", role: null, draft: null, auditUser: "", auditKind: "", memberQ: "", dirty: false };
const SRV_TABS = [
  { id: "overview", label: "Overview", render: srvOverview },
  { id: "roles", label: "Roles", render: srvRoles },
  { id: "members", label: "Members", render: srvMembers },
  { id: "welcome", label: "Welcome", render: srvWelcome, show: (s) => s.g.secured && iCan(s, P.MANAGE_SERVER) },
  { id: "bans", label: "Bans", render: srvBans, show: (s) => s.g.secured && iCan(s, P.BAN) },
  { id: "audit", label: "Audit log", render: srvAudit, show: (s) => iCan(s, P.VIEW_AUDIT_LOG) },
  { id: "invites", label: "Invites", render: srvInvites },
  { id: "viewonce", label: "View-once mode", render: (s, el) => srvViewOnce(s, el) }, // everyone sees the rules; Manage server changes them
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
// initials on the uid's color, then the member's picture in that server once it's decrypted
function memberAvatar(name, uid, cls = "avatar sm", s = SD.s || cur()) {
  const av = mkEl("div", { class: cls, text: initials(name) });
  av.style.background = colorFor(uid);
  if (s && UID_RE.test(uid || "")) paintImg(av, s, avatarRef(s, uid));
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
  Object.assign(SD, { s, tab, role: null, draft: null, auditUser: "", auditKind: "", memberQ: "", dirty: false, pic: null });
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
  stickyWatch(content);
}
// a sticky Save bar only casts its "more below" shadow while there really is more to scroll to
function stickyWatch(content) {
  const upd = () => {
    const more = content.scrollTop + content.clientHeight < content.scrollHeight - 2;
    for (const b of content.querySelectorAll(".sticky")) b.classList.toggle("floating", more && b.getBoundingClientRect().bottom >= content.getBoundingClientRect().bottom - 2);
  };
  content.addEventListener("scroll", upd, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(upd).observe(content);
  requestAnimationFrame(upd);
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
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", disabled: !manage, "data-fb": "srv-overview-save", onclick: async () => {
    const n = clean(name.value, 60), dsc = desc.value.trim().slice(0, 1000);
    const ok = await withFeedback(save, async () => {
      if (n && n !== s.name) await sendGov(s, { k: "rename-server", name: n });
      const ev = {};
      if (dsc !== (g.profile.desc || "")) ev.desc = dsc;
      for (const k of ["icon", "banner"]) {
        let v = pic[k];
        if (typeof v === "string") v = await uploadImage(s, new Uint8Array(await pic[k + "Blob"].arrayBuffer()), false);
        if (canon(v || null) !== canon(g.profile[k] || null)) ev[k] = v || null;
      }
      if (Object.keys(ev).length) await sendGov(s, { k: "server-profile", ...ev });
    }, { done: "Saved", fail: "Not saved" });
    if (ok) { SD.pic = null; renderServerSettings(); }
  } });
  // icon / banner: picked and cropped right away, uploaded (encrypted with the server key) on Save
  const pic = SD.pic && SD.pic.s === s ? SD.pic : (SD.pic = { s, icon: g.profile.icon || null, banner: g.profile.banner || null });
  // what was typed survives redraws (and a refused Save) until it's saved
  if (pic.name != null) name.value = pic.name;
  if (pic.desc != null) desc.value = pic.desc;
  name.oninput = () => { pic.name = name.value; };
  desc.oninput = () => { pic.desc = desc.value; };
  const look = mkEl("div", { class: "srv-look" });
  const drawLook = () => {
    look.textContent = "";
    const ban = mkEl("div", { class: "srv-look-banner" }); paintImg(ban, s, pic.banner);
    const ic = mkEl("div", { class: "srv-look-icon", text: initials(name.value || s.name) }); paintImg(ic, s, pic.icon);
    look.append(ban, ic);
  };
  drawLook();
  const pickers = manage ? mkEl("div", { class: "row" }, imgPicker(pic, "icon", "Icon", { w: 256, h: 256, title: "Crop the server icon" }, drawLook), imgPicker(pic, "banner", "Banner", { w: 600, h: 240, title: "Crop the server banner" }, drawLook)) : null;
  el.append(srvCard("Server", look, pickers, mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), name),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Description" }), desc),
    manage ? mkEl("div", { class: "row end sticky" }, save) : mkEl("p", { class: "muted", text: "You need Manage server to change these." })));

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
  el.append(protCard(s));
  el.append(srvCard("Your identity", mkEl("p", { class: "muted", text: "Everything you send is signed with a key that lives in this browser. Others see you as:" }),
    mkEl("div", { class: "srv-owner" }, memberAvatar(S.name || "?", s.me), mkEl("b", { text: S.name || "you" }), mkEl("span", { class: "uid", text: uidTag(s.me) })),
    mkEl("p", { class: "muted", text: "Safety number: " + safetyNumber(s.me) })));
}

// the server's banner over the channel list (Discord-style), when it has one
function renderServerBanner(s) {
  let el = $("serverBanner");
  if (!el) { el = mkEl("div", { id: "serverBanner", class: "server-banner", hidden: true }); document.querySelector(".side-head").before(el); }
  const ref = s && s.g && s.g.profile.banner;
  if (!ref) { el.hidden = true; el.textContent = ""; el.dataset.p = ""; return; }
  el.hidden = false;
  if (el.dataset.p === ref.p) return;
  el.dataset.p = ref.p; el.textContent = "";
  paintImg(el, s, ref);
}
// an invite link to this Hive in a message: a card with the server's icon, name and description when
// I'm in it (Open), else a Join button (what's inside a server can only be read after joining)
function inviteCard(href) {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (u.origin + u.pathname !== pageBase()) return null;
  const inv = inviteFrom(u.hash); // a protected server's invite: what's behind it shows after joining
  if (inv) {
    return mkEl("span", { class: "invite-card", title: "An invite to a protected Hive server" },
      mkEl("span", { class: "inv-row" }, mkEl("div", { class: "inv-icon", text: "🛡" }), mkEl("span", { class: "inv-text" },
        mkEl("small", { text: "You've been invited to a Hive server" }), mkEl("b", { text: "Protected server" }),
        mkEl("small", { class: "muted", text: "Someone in it lets you in once you ask." })),
        mkEl("button", { type: "button", class: "primary", text: "Join", onclick: (e) => { e.preventDefault(); e.stopPropagation(); joinInvite(inv); } })));
  }
  const secret = u.hash.length > 1 ? secretFrom(u.hash) : null;
  if (!secret) return null;
  const s = [...S.servers.values()].find((x) => x.secret === secret);
  const ic = mkEl("div", { class: "inv-icon", text: s ? initials(s.name) : "🐝" });
  if (s && s.g.profile.icon) paintImg(ic, s, s.g.profile.icon);
  const n = s ? rosterAll(s).length : 0;
  const card = mkEl("span", { class: "invite-card", title: s ? "" : "An invite to a Hive server" },
    s && s.g.profile.banner ? (() => { const b = mkEl("span", { class: "inv-banner" }); paintImg(b, s, s.g.profile.banner); return b; })() : null,
    mkEl("span", { class: "inv-row" }, ic, mkEl("span", { class: "inv-text" },
      mkEl("small", { text: s ? "Hive server" : "You've been invited to a Hive server" }),
      mkEl("b", { text: s ? s.name : "Encrypted server" }),
      mkEl("small", { class: "muted", text: s ? (s.g.profile.desc ? clean(s.g.profile.desc, 100) + " · " : "") + `${n} member${n === 1 ? "" : "s"}` : "Its name and members show once you join." })),
      mkEl("button", { type: "button", class: s ? "" : "primary", text: s ? (S.current === s.id ? "Joined" : "Open") : "Join",
        onclick: (e) => { e.preventDefault(); e.stopPropagation(); if (s) openServer(s.id); else joinSecret(secret); } })));
  return card;
}

// ---------- channel settings: overview (name, topic, slowmode, type) and permissions ----------
const CS = { s: null, chId: null, tab: "overview", target: null, draft: null };
const CH_TABS = [
  { id: "overview", label: "Overview", render: chOverview },
  { id: "perms", label: "Permissions", render: (s, el, c) => chPermsTab(s, el, c), show: (s) => s.g.secured },
];
function openChannelSettings(s, chId, tab = "overview") {
  if (!s || !s.g || !s.channels.has(chId)) return;
  closeMenu();
  let dlg = $("dlgChannel");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgChannel", class: "srv-dlg", "aria-label": "Channel settings" });
    dlg.addEventListener("close", () => { CS.s = null; });
    document.body.append(dlg);
  }
  Object.assign(CS, { s, chId, tab, target: null, draft: null, ov: null, acc: null, opt: null });
  renderChannelSettings();
  if (!dlg.open) dlg.showModal();
}
function closeChannelSettings() { const d = $("dlgChannel"); CS.s = null; if (d && d.open) d.close(); }
function renderChannelSettings() {
  const d = $("dlgChannel"), s = CS.s;
  if (!d || !s) return;
  const c = s.channels.get(CS.chId);
  if (!c) return closeChannelSettings();
  const tabs = CH_TABS.filter((t) => !t.show || t.show(s));
  if (!tabs.some((t) => t.id === CS.tab)) CS.tab = "overview";
  const tab = tabs.find((t) => t.id === CS.tab);
  const keep = d.querySelector(".srv-content"), scroll = keep ? keep.scrollTop : 0;
  d.textContent = "";
  const nav = mkEl("nav", { class: "srv-nav" }, mkEl("div", { class: "srv-nav-title", text: chanIcon(s, c) + " " + c.name }),
    tabs.map((t) => mkEl("button", { type: "button", class: t.id === CS.tab ? "on" : "", text: t.label, onclick: () => { CS.tab = t.id; renderChannelSettings(); } })));
  const content = mkEl("div", { class: "srv-content" });
  tab.render(s, content, c);
  d.append(mkEl("div", { class: "srv-wrap" }, nav, mkEl("section", { class: "srv-body" },
    mkEl("header", {}, mkEl("h2", { text: tab.label }), mkEl("button", { type: "button", class: "icon-btn", title: "Close (Esc)", "aria-label": "Close", text: "✕", onclick: closeChannelSettings })), content)));
  emojify(d);
  content.scrollTop = scroll;
  stickyWatch(content);
}
function refreshChannelSettings() {
  const d = $("dlgChannel");
  if (!d || !CS.s || !d.open) return;
  const a = document.activeElement;
  if (a && d.contains(a) && a.matches("input:not([type=checkbox]), textarea, select")) return;
  renderChannelSettings();
}
// (channel features: an icon emoji of its own, forum 💬 and media 🖼 channels)
const chanIcon = (s, c) => { const x = chanOf(s.g, c.id) || {}; return c.plain ? "🔓" : x.icon || (x.ann ? "📢" : (CH_TYPES[x.type] || CH_TYPES.text).icon); };
function chOverview(s, el, c) {
  const g = s.g, manage = g.secured ? iCan(s, P.MANAGE_CHANNELS) : true, cs = chanOf(g, c.id) || { slow: 0, ann: false };
  const name = mkEl("input", { value: c.name, maxLength: 40, disabled: !manage, "aria-label": "Channel name" });
  const topic = mkEl("input", { value: c.topic || "", maxLength: 200, disabled: !manage, placeholder: manage ? "What's this channel for?" : "", "aria-label": "Topic" });
  const slow = mkEl("select", { disabled: !manage || !g.secured, "aria-label": "Slowmode" }, SLOW_STEPS.map((v) => mkEl("option", { value: String(v), text: v ? fmtSlow(v) : "Off" })));
  slow.value = String(cs.slow || 0);
  const ann = mkEl("input", { type: "checkbox", checked: !!cs.ann, disabled: !manage || !g.secured });
  // disappearing messages: also in a server nobody owns (anyone may set it there, like the rest)
  const ttl = mkEl("select", { disabled: !manage, "aria-label": "Disappearing messages" }, ttlMenuSteps(cs.ttl).map((v) => mkEl("option", { value: String(v), text: v ? fmtTtl(v) : "Off" })));
  ttl.value = String(cs.ttl || 0);
  // what was typed comes back after the redraws a refused Save causes
  const ov = CS.ov && CS.ov.id === c.id ? CS.ov : null;
  if (ov) { name.value = ov.name; topic.value = ov.topic; slow.value = ov.slow; ann.checked = ov.ann; if ([...ttl.options].some((o) => o.value === ov.ttl)) ttl.value = ov.ttl; }
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-overview-save:" + c.id, onclick: async () => {
    CS.ov = { id: c.id, name: name.value, topic: topic.value, slow: slow.value, ann: ann.checked, ttl: ttl.value };
    const ok = await withFeedback(save, async () => {
      const n = channelSlug(name.value), t = clean(topic.value, 200);
      if (n !== c.name) await sendGov(s, { k: "rename-channel", id: c.id, name: n });
      if (t !== (c.topic || "")) await sendGov(s, { k: "topic", id: c.id, topic: t });
      const patch = {};
      if (Number(slow.value) !== (cs.slow || 0)) patch.slow = Number(slow.value);
      if (ann.checked !== !!cs.ann) patch.ann = ann.checked;
      if (Number(ttl.value) !== (cs.ttl || 0)) patch.ttl = Number(ttl.value);
      if (Object.keys(patch).length) await sendGov(s, { k: "channel-settings", id: c.id, ...patch });
    }, { done: "Saved", fail: "Not saved" });
    if (ok) CS.ov = null;
    renderChannelSettings();
  } });
  el.append(srvCard("Channel",
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), name),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Topic" }), topic),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Slowmode" }), slow),
    mkEl("p", { class: "muted small", text: "How long people wait between their messages. People with Manage messages or Manage channels are exempt." }),
    chOverviewType(s, c, ann),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "⏱ Disappearing messages" }), ttl),
    mkEl("p", { class: "muted small", text: "New messages in this channel disappear for everyone after this time, and are deleted from the database. Messages sent before you turn it on stay." }),
    manage && DIS.sql === false ? mkEl("p", { class: "muted small warn-text", text: "Run setup-disappearing.sql so expired messages are also deleted from the database. Until then they are only hidden." }) : null,
    !g.secured ? mkEl("p", { class: "muted", text: "Slowmode, announcement channels and permissions need a server owner: claim the server first." }) : null,
    manage ? mkEl("div", { class: "row end sticky" }, save) : mkEl("p", { class: "muted", text: "You need Manage channels to change these." })));
  if (mayClear(s, c.id)) el.append(srvCard("Clear channel", // (clearing a channel)
    mkEl("p", { class: "muted small", text: `Removes every message in #${c.name} for everyone, with its threads, pins, reactions and files. New messages show as usual. It can't be undone.` }),
    mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "danger-fill", text: "Clear channel…", onclick: () => clearChannelFlow(s, c.id) }))));
}
function chOverviewType(s, c, ann) {
  if (c.plain) return null;
  return mkEl("label", { class: "check" }, ann, mkEl("span", {}, mkEl("b", { text: "📢 Announcement channel" }), mkEl("br"),
    mkEl("small", { class: "muted", text: "Only people with Manage server or Manage channels (or a channel override that allows Send messages) can post. Everyone can still read and react." })));
}
function chPermsTab(s, el, c) {
  const g = s.g, cs = chanOf(g, c.id), ow = cs ? cs.ow : { r: new Map(), m: new Map() };
  const manage = iCan(s, P.MANAGE_CHANNELS), owner = isOwner(s), mine = permsIn(g, s.me), top = topPos(g, s.me);
  const canTarget = (t, tid) => manage && (owner || (t === "r" ? tid === "everyone" || rolePos(g, tid) < top : tid === s.me || (tid !== g.owner && topPos(g, tid) < top)));
  if (!CS.target) CS.target = { t: "r", tid: "everyone" };
  const T = CS.target;
  const label = (t, tid) => (t === "r" ? (tid === "everyone" ? "@everyone" : (g.roles.get(tid) || {}).name || "role") : dispName(s, tid, nameOf(s, tid)));
  // left: @everyone, then roles and members that have an override
  const list = mkEl("ul", { class: "role-list" });
  const item = (t, tid) => {
    const on = T.t === t && T.tid === tid, r = t === "r" ? g.roles.get(tid) : null;
    list.append(mkEl("li", { class: on ? "on" : "", tabindex: 0, onclick: () => { CS.target = { t, tid }; CS.draft = null; renderChannelSettings(); }, onkeydown: (e) => { if (e.key === "Enter") e.currentTarget.click(); } },
      t === "r" ? mkEl("i", { class: "dot", style: `background:${(r && r.color) || "var(--muted)"}` }) : memberAvatar(label(t, tid), tid, "avatar xs", s), mkEl("span", { class: "nm", text: label(t, tid) })));
  };
  item("r", "everyone");
  for (const rid of g.roleOrder) if (ow.r.has(rid) || (T.t === "r" && T.tid === rid)) item("r", rid);
  for (const uid of new Set([...ow.m.keys(), ...(T.t === "m" ? [T.tid] : [])])) item("m", uid);
  const add = mkEl("select", { "aria-label": "Add a role or member", disabled: !manage },
    mkEl("option", { value: "", text: "+ Add a role or member…" }),
    mkEl("optgroup", { label: "Roles" }, g.roleOrder.filter((rid) => !ow.r.has(rid) && canTarget("r", rid)).map((rid) => mkEl("option", { value: "r:" + rid, text: g.roles.get(rid).name }))),
    mkEl("optgroup", { label: "Members" }, rosterAll(s).filter((m) => !ow.m.has(m.uid) && canTarget("m", m.uid)).map((m) => mkEl("option", { value: "m:" + m.uid, text: `${dispName(s, m.uid, m.name)} ${uidTag(m.uid)}` }))));
  add.onchange = () => { if (!add.value) return; const [t, tid] = [add.value.slice(0, 1), add.value.slice(2)]; CS.target = { t, tid }; CS.draft = null; renderChannelSettings(); };
  const left = mkEl("div", { class: "role-col" }, list, add,
    mkEl("button", { type: "button", text: "🔒 Make read-only", disabled: !manage, title: "@everyone: deny Send messages", "data-fb": "ch-readonly:" + c.id,
      onclick: (e) => setOverride(s, c, "r", "everyone", ((ow.r.get("everyone") || [0, 0])[0]) & ~P.SEND, ((ow.r.get("everyone") || [0, 0])[1]) | P.SEND, e.currentTarget, "Read-only now") }));
  // right: the target's override, three states per permission
  const cur0 = (T.t === "r" ? ow.r : ow.m).get(T.tid) || [0, 0];
  if (!CS.draft || CS.draft.key !== T.t + T.tid) CS.draft = { key: T.t + T.tid, a: cur0[0], d: cur0[1] };
  const d = CS.draft, editable = canTarget(T.t, T.tid);
  const rows = mkEl("div", { class: "perm-list" });
  for (const [bit, name, hint] of OW_INFO) {
    const state = d.a & bit ? "allow" : d.d & bit ? "deny" : "inherit";
    const settable = editable && (owner || (mine & bit));
    const btn = (st, txt, title) => mkEl("button", { type: "button", class: "tri " + st + (state === st ? " on" : ""), text: txt, title, "aria-label": title + ": " + name, "aria-pressed": String(state === st), disabled: !settable,
      onclick: () => { d.a &= ~bit; d.d &= ~bit; if (st === "allow") d.a |= bit; if (st === "deny") d.d |= bit; renderChannelSettings(); } });
    rows.append(mkEl("div", { class: "perm" }, mkEl("span", {}, mkEl("b", { text: name }), hint ? mkEl("small", { class: "muted", text: hint }) : null),
      mkEl("span", { class: "tri-group", role: "group" }, btn("deny", "✕", "Deny"), btn("inherit", "/", "Default"), btn("allow", "✓", "Allow"))));
  }
  const box = mkEl("div", { class: "role-edit" },
    mkEl("h3", { text: label(T.t, T.tid) + " in #" + c.name }),
    mkEl("p", { class: "muted", text: T.t === "r" && T.tid === "everyone" ? "Changes everybody's permissions in this channel. Role and member overrides below win over this." : "Wins over @everyone here. A member's own override wins over their roles'." }),
    !editable ? mkEl("p", { class: "muted", text: manage ? "That role or member isn't below your top role." : "You need Manage channels to change permissions." }) : null,
    rows,
    editable && mkEl("div", { class: "row end sticky" },
      !(T.t === "r" && T.tid === "everyone") && (cur0[0] || cur0[1]) && mkEl("button", { type: "button", class: "ghost danger-text", text: "Remove override", "data-fb": "ch-perm-rm:" + c.id + T.t + T.tid, onclick: (e) => setOverride(s, c, T.t, T.tid, 0, 0, e.currentTarget, "Removed") }),
      mkEl("button", { type: "button", class: "ghost", text: "Reset", onclick: () => { CS.draft = null; fbReset("ch-perm-save:" + c.id + T.t + T.tid); renderChannelSettings(); } }),
      mkEl("button", { type: "button", class: "primary", text: "Save changes", "data-fb": "ch-perm-save:" + c.id + T.t + T.tid, onclick: (e) => setOverride(s, c, T.t, T.tid, d.a, d.d, e.currentTarget) })));
  el.append(mkEl("p", { class: "muted", text: "Per-channel exceptions to the server's roles. Owners and Administrators aren't affected." }), mkEl("div", { class: "roles-grid" }, left, box));
}
// a refused change keeps the draft (CS.draft) and says why next to the button
async function setOverride(s, c, t, tid, a, d, btn = null, done = "Saved") {
  if (await withFeedback(btn, () => sendGov(s, { k: "channel-perms", id: c.id, t, tid, a, d }), { done, fail: "Not saved" })) CS.draft = null;
  renderChannelSettings();
}

// ---------- channel features: private channels and their keys ----------
// Private channels. VIEW_CHANNEL (P) is a permission like the others: on for @everyone by default (an
// older app's role events can't turn it off, see normRole), and overridable per role and member in a
// channel (channel-perms, Discord's order). On top of that, {k:"channel-settings", id, minRole: rid|null}:
// only members whose top role is at or above that role see the channel (the owner and Administrators
// always do; a deleted role hides it from everybody else). Not seeing a channel means no permissions in
// it at all (chanPerms), so its rows from such a person are dropped like any other unpermitted row.
// Whoever can't see a channel doesn't get it in the sidebar, quick switcher, search, inbox, unread
// counts or notifications, and links to it say "you don't have access" (canSee).
//
// Unprotected server: that is all it can be, hiding by honest apps (everyone with the link has the key).
// Protected server: a channel that some member can't see gets its own key (random, versioned), wrapped
// (ECDH, like the server key) to exactly the members who can see it:
//   {k:"chan-keys", id: channel, cv: version, kid, epk, w: [{u, iv, ct}], rot?: true, prev?: {iv, ct}}
//     sealed with the server key (never layer x), in the settings log. kid = first 16 hex of
//     sha256("hive/chankey|" + key): which key version cv is (two people changing it at once: the first
//     event wins, the other key is never used). Wrap context "<pid>|ch|<channel>", content {v, k}.
//     rot: version v = current + 1, by someone who can see the channel and has Manage channels there, or
//       by anyone who can see it when it's due: version 1 when somebody in the roster can't see the
//       channel, a new version when somebody who had the current one can't see it anymore (role taken,
//       override changed, minimum role, kicked, banned, left). prev = the previous key sealed with the
//       new one (AAD "hive/chprev|<server id>|<channel>|<v>"): history for people let in later.
//     else (a grant): the current version for more people, by someone who has it.
//   Rows of the channel and its threads after version 1 carry "c<v>:" in front of their iv and only count
//   when sealed with the version in force at their row id (rowAllowed); its files "c<v>.<channel>:".
//   Members who can't see the channel get no wrap: they can't read it, moderators included, unless they
//   are allowed in (or are the owner or an Administrator, who see every channel).
// The database can't tell channels apart: anyone with the server's write token can still add rows to a
// private channel's room (every app drops them: no permission, wrong key), and everyone in the server
// sees how many rows it gets, when, and how big. Messages from before the channel's first key stay
// sealed with the server key.
const KID_RE = /^[0-9a-f]{16}$/;
// may uid (default: me) see this channel? Legacy servers nobody owns: everything is visible.
function canSee(s, chId, uid = s && s.me) {
  if (!s || !s.g || !s.g.secured) return true;
  return !!(permsIn(s.g, uid, chId, Date.now()) & P.VIEW_CHANNEL);
}
// does a member with no roles (and no own override) miss it? (the sidebar's lock)
function chanPrivate(g, chId) {
  const c = chanOf(g, chId);
  if (!g || !g.secured) return false;
  let p = g.roles.get("everyone").perms;
  const ev = c && c.ow.r.get("everyone");
  if (ev) p = (p & ~ev[1]) | ev[0];
  return !(p & P.VIEW_CHANNEL) || !!(c && c.minRole);
}
// channel-settings fields of the channel features: what's wrong with them (null: fine)
//   minRole: rid | null     private channels, above
//   tslow: seconds          slowmode of the channel's threads (SLOW_STEPS)
//   sx: [rid]               roles exempt from the channel's slowmodes (besides Manage messages / channels)
function chanExtraWhy(s, g, actor, m) {
  if ("minRole" in m) {
    if (m.minRole !== null && (typeof m.minRole !== "string" || m.minRole === "everyone" || !g.roles.has(m.minRole))) return "bad minimum role";
    if (m.minRole && actor !== g.owner && rolePos(g, m.minRole) > topPos(g, actor)) return "minimum role is above theirs";
  }
  if ("tslow" in m && !SLOW_STEPS.includes(m.tslow)) return "bad thread slowmode";
  if ("sx" in m && (!Array.isArray(m.sx) || m.sx.length > 25 || m.sx.some((r) => typeof r !== "string" || r === "everyone" || !g.roles.has(r)))) return "bad exempt roles";
  if ("type" in m && !CH_TYPES[m.type]) return "bad channel type";
  if ("tags" in m && !normTags(m.tags)) return "bad tags";
  if ("fsort" in m && m.fsort !== "latest" && m.fsort !== "created") return "bad sort order";
  if ("nsfw" in m && typeof m.nsfw !== "boolean") return "bad age restriction";
  if ("icon" in m && m.icon !== null && (typeof m.icon !== "string" || oneEmoji(m.icon) !== m.icon)) return "bad icon";
  if ("arch" in m && !ARCH_STEPS.includes(m.arch)) return "bad auto-archive";
  if ("notif" in m && m.notif !== null && !["all", "mentions", "none"].includes(m.notif)) return "bad notification level";
  if ("desc" in m && (typeof m.desc !== "string" || m.desc.length > 1000)) return "bad description";
  if ("guide" in m && (typeof m.guide !== "string" || m.guide.length > 2000)) return "bad guidelines";
  return null;
}
// ...and how they change the channel (g.chans entry)
function chanExtraPatch(m, patch) {
  if ("minRole" in m) patch.minRole = m.minRole || null;
  if ("tslow" in m) patch.tslow = m.tslow;
  if ("sx" in m) patch.sx = [...new Set(m.sx)];
  if ("type" in m) patch.type = m.type;
  if ("tags" in m) patch.tags = normTags(m.tags);
  if ("fsort" in m) patch.fsort = m.fsort;
  if ("nsfw" in m) patch.nsfw = m.nsfw;
  if ("icon" in m) patch.icon = m.icon || null;
  if ("arch" in m) patch.arch = m.arch;
  if ("notif" in m) patch.notif = m.notif || null;
  if ("desc" in m) patch.desc = m.desc.replace(/\r/g, "").trim();
  if ("guide" in m) patch.guide = m.guide.replace(/\r/g, "").trim();
}
// ...and the audit log's words for them
function chanExtraDesc(s, m) {
  const out = [], role = (rid) => (s.g.roles.get(rid) || {}).name || "a role";
  if ("minRole" in m) out.push(m.minRole ? `only ${role(m.minRole)} and above can see it` : "no minimum role");
  if ("tslow" in m) out.push(m.tslow ? `thread slowmode ${fmtSlow(m.tslow)}` : "thread slowmode off");
  if ("sx" in m) out.push(Array.isArray(m.sx) && m.sx.length ? `slowmode exempt: ${m.sx.map(role).join(", ")}` : "no roles exempt from slowmode");
  if ("type" in m && CH_TYPES[m.type]) out.push(`a ${CH_TYPES[m.type].label.toLowerCase()} channel`);
  if ("tags" in m) { const t = normTags(m.tags) || []; out.push(t.length ? `tags ${t.map((x) => x.n).join(", ")}` : "no tags"); }
  if ("fsort" in m) out.push(m.fsort === "created" ? "posts sorted by creation" : "posts sorted by latest activity");
  if ("nsfw" in m) out.push(m.nsfw ? "age-restricted" : "not age-restricted");
  if ("icon" in m) out.push(m.icon ? `icon ${m.icon}` : "no icon");
  if ("arch" in m) out.push(m.arch ? `threads archived after ${archLabel(m.arch)} without messages` : "threads never archived");
  if ("notif" in m) out.push(m.notif ? `default notifications: ${m.notif === "all" ? "all messages" : m.notif === "mentions" ? "only @mentions" : "nothing"}` : "default notifications: the server's");
  if ("desc" in m) out.push(m.desc ? "a new description" : "no description");
  if ("guide" in m) out.push(m.guide ? "new guidelines" : "no guidelines");
  return out;
}

// --- slowmode: who's exempt, threads, and the receivers' side
// exempt: no owner yet, the owner, Manage messages or Manage channels there, or one of the channel's exempt roles
function slowExemptAt(a, uid, chId) {
  if (!a.secured || uid === a.owner) return true;
  if (permsIn(a, uid, chId) & (P.MANAGE_MESSAGES | P.MANAGE_CHANNELS)) return true;
  const c = chanOf(a, chId), sx = c && c.sx;
  return !!(sx && sx.length && (a.memberRoles.get(uid) || []).some((r) => sx.includes(r)));
}
const SLOW_GRACE = 2000; // ms: clocks and the trip to the database
// a message (row) that came sooner after the same sender's previous one in this box than the slowmode
// as of that row allows (row times): every app drops it. thread: the channel's thread slowmode
function slowDrop(s, box, row, uid, chId, thread) {
  const a = authAt(s, Number(row.id)), c = chanOf(a, chId), sl = c ? (thread ? c.tslow : c.slow) || 0 : 0;
  if (!sl || !uid || !a.secured || slowExemptAt(a, uid, chId)) return false;
  const at = Date.parse(row.created_at);
  for (let i = box.rows.length - 1; i >= 0; i--) {
    const m = box.rows[i];
    if (m.local || m.s !== uid || m.id === String(row.id)) continue;
    const t = Date.parse(m.at);
    if (t > at) continue;
    return at - t < sl * 1000 - SLOW_GRACE;
  }
  return false;
}
// the thread composer's wait (like slowLeft)
const lastSentThread = new Map(); // thread id -> when I last sent there (this tab)
function threadSlowLeft(s, t) {
  const c = chanOf(s.g, t.chId);
  if (!c || !c.tslow || slowExemptAt(s.g, s.me, t.chId)) return 0;
  let last = lastSentThread.get(t.id) || 0;
  const r = t.box.rows;
  for (let i = r.length - 1; i >= 0; i--) if (r[i].s === s.me) { last = Math.max(last, r[i].local ? Date.parse(r[i].at) : Date.parse(r[i].at) - CLOCK.off); break; }
  return Math.max(0, last + c.tslow * 1000 - Date.now());
}

// --- the channel keys (protected servers)
const ckOf = (g, ch) => (g && g.ckeys && g.ckeys.get(ch)) || null;
const ckCur = (g, ch) => { const c = ckOf(g, ch); return c && c.vers.length ? c.vers[c.vers.length - 1] : null; };
// the channel key version in force at a row id (0: none, the server key)
function ckAt(g, ch, id) { const c = ckOf(g, ch); let v = 0; if (c) for (const x of c.vers) { if (x.at < id) v = x.v; else break; } return v; }
// may uid have the channel's key? (in the roster, not banned or replaced, sees the channel)
function ckAllowed(g, uid, ch) {
  if (!uid || g.bans.has(uid) || g.moved.has(uid)) return false;
  if (uid === g.owner) return true;
  const r = g.roster.get(uid);
  return !!r && !r.left && !!(permsIn(g, uid, ch) & P.VIEW_CHANNEL);
}
const ckMembers = (g) => [...g.roster.values()].filter((r) => !r.left && !g.bans.has(r.uid) && !g.moved.has(r.uid));
// is a new version due? (version 1: someone can't see it; later: someone who has it can't anymore)
function ckDue(g, ch) {
  const cur = ckCur(g, ch);
  if (!cur) return ckMembers(g).some((r) => !ckAllowed(g, r.uid, ch));
  for (const [u, v] of ckOf(g, ch).access) if (v >= cur.v && !ckAllowed(g, u, ch)) return true;
  return false;
}
function chanKeyWhy(s, g, e, actor) {
  const m = e.m;
  if (!g.prot) return "the server isn't protected";
  const c = s.channels.get(m.id);
  if (typeof m.id !== "string" || !c || c.plain) return "no such channel";
  if (!Number.isInteger(m.cv) || m.cv < 1 || !Array.isArray(m.w) || typeof m.epk !== "string" || !KID_RE.test(m.kid || "")) return "bad channel key event";
  if (!ckAllowed(g, actor, m.id)) return "can't see the channel";
  const cur = ckCur(g, m.id), v0 = cur ? cur.v : 0;
  if (m.rot) {
    if (m.cv !== v0 + 1) return "not the next channel key version";
    return (permsIn(g, actor, m.id) & P.MANAGE_CHANNELS) || ckDue(g, m.id) ? null : "no reason to change the channel key";
  }
  if (!cur || m.cv !== v0 || m.kid !== cur.kid) return "not the current channel key";
  return actor === g.owner || (ckOf(g, m.id).access.get(actor) ?? -1) >= v0 ? null : "doesn't have the channel key";
}
function applyChanKeys(g, e, actor) {
  const m = e.m, old = ckOf(g, m.id) || { vers: [], access: new Map() };
  const prev = m.prev && typeof m.prev.iv === "string" && typeof m.prev.ct === "string" ? { iv: m.prev.iv, ct: m.prev.ct } : null;
  const ck = { vers: m.rot ? [...old.vers, { v: m.cv, at: e.id, kid: m.kid, prev, by: actor }] : old.vers, access: new Map(old.access) };
  for (const w of m.w.slice(0, 5000)) if (w && UID_RE.test(w.u)) ck.access.set(w.u, Math.max(ck.access.get(w.u) ?? -1, m.cv));
  g.ckeys.set(m.id, ck);
}
const ckCtx = (s, ch) => s.pid + "|ch|" + ch;
const kidOf = async (b64) => (await sha256hex("hive/chankey|" + b64)).slice(0, 16);
async function ckKey(s, ch, kid) {
  const raw = ch && kid && s.ks && s.ks.c[ch] && s.ks.c[ch][kid];
  if (!raw) return null;
  const k = ch + "|" + kid;
  if (!s.ckc.has(k)) s.ckc.set(k, await aesKey(unb64u(raw)));
  return s.ckc.get(k);
}
async function ckVerKey(s, ch, v) {
  const x = ch && s.g ? (ckOf(s.g, ch) || { vers: [] }).vers.find((y) => y.v === v) : null;
  return x ? ckKey(s, ch, x.kid) : null;
}
const ckHave = (s, ch, kid) => !!(s.ks.c[ch] && s.ks.c[ch][kid]);
// how to seal a row of this channel: its current key, or null (the server key)
function chanLayer(s, chId) {
  const cur = s.g && s.g.prot ? ckCur(s.g, chId) : null;
  return cur ? { c: chId, v: cur.v, kid: cur.kid } : null;
}
// a row sealed with a channel key I don't have: wait for it if I may see the channel, else drop it
// (and load the channel again if I'm let in later, see chanSeeChanged)
function ckHold(s, row, chId, box) {
  if (layerOf(row.iv).L !== "c" || canSee(s, chId)) holdRow(s, row);
  else box.ckDropped = true;
}
// wraps to me in a chan-keys event (whatever the replay makes of it: keys only decrypt)
async function absorbChanKeys(s, m) {
  if (typeof m.id !== "string" || !Array.isArray(m.w) || !KID_RE.test(m.kid || "") || ckHave(s, m.id, m.kid)) return false;
  for (const w of m.w.slice(0, 5000)) {
    if (!w || w.u !== s.me) continue;
    const x = await unwrapFrom(ckCtx(s, m.id), m.epk, w);
    if (x && B64K.test(String(x.k)) && (await kidOf(x.k)) === m.kid) { (s.ks.c[m.id] ||= {})[m.kid] = x.k; saveKeys(s); return true; }
  }
  return false;
}
// older channel keys from newer ones (the prev of each accepted version)
async function walkChanPrev(s) {
  let got = false;
  for (const [ch, ck] of s.g.ckeys) {
    for (let i = ck.vers.length - 1; i > 0; i--) {
      const x = ck.vers[i], y = ck.vers[i - 1];
      if (!x.prev || !ckHave(s, ch, x.kid) || ckHave(s, ch, y.kid)) continue;
      try {
        const p = await unseal(await ckKey(s, ch, x.kid), "hive/chprev|" + s.id + "|" + ch + "|" + x.v, x.prev.iv, x.prev.ct);
        if (p && B64K.test(String(p.k)) && (await kidOf(p.k)) === y.kid) { s.ks.c[ch][y.kid] = p.k; got = true; }
      } catch {}
    }
  }
  if (got) saveKeys(s);
  return got;
}
// before I post in a private channel: a key version that's due comes first, so nothing new goes out
// under a key someone who lost access still has
async function ckBeforeSend(s, chId) {
  const g = s.g, c = s.channels.get(chId);
  if (!g || !g.prot || !c || c.plain || !ckAllowed(g, s.me, chId) || !ckDue(g, chId)) return;
  const cur = ckCur(g, chId);
  if (!cur || ckHave(s, chId, cur.kid)) await ckRotate(s, chId);
}
// a new version of a channel's key, for everyone who may see it (and its prev, when I have the old one).
// One at a time per channel.
function ckRotate(s, ch) {
  s.ckRot ||= new Map();
  if (!s.ckRot.has(ch)) s.ckRot.set(ch, ckRotate1(s, ch).finally(() => s.ckRot.delete(ch)));
  return s.ckRot.get(ch);
}
async function ckRotate1(s, ch) {
  const g = s.g, cur = ckCur(g, ch), v = (cur ? cur.v : 0) + 1;
  const list = [...keyMembers(s)].filter(([u]) => ckAllowed(g, u, ch));
  if (!list.some(([u]) => u === s.me)) return false; // my ECDH key isn't out yet
  const K = b64u(crypto.getRandomValues(new Uint8Array(32))), kid = await kidOf(K);
  (s.ks.c[ch] ||= {})[kid] = K; saveKeys(s);
  const old = cur && ckHave(s, ch, cur.kid) ? s.ks.c[ch][cur.kid] : null;
  const prev = old ? await seal(await aesKey(unb64u(K)), "hive/chprev|" + s.id + "|" + ch + "|" + v, { k: old }) : null;
  const wraps = list.map(([u, ek]) => ({ u, ek, x: { v, k: K } }));
  for (let i = 0; i < wraps.length; i += WRAPS_PER_ROW) {
    const { epk, w } = await makeWraps(ckCtx(s, ch), wraps.slice(i, i + WRAPS_PER_ROW));
    await sendMeta(s, { k: "chan-keys", id: ch, cv: v, kid, epk, w, ...(i === 0 ? { rot: true, ...(prev ? { prev } : {}) } : {}) });
    const now = ckCur(s.g, ch);
    if (!now || now.kid !== kid) return false; // someone else's new version won
  }
  return true;
}
async function ckGrant(s, ch, cur, need) {
  const K = s.ks.c[ch][cur.kid];
  for (let i = 0; i < need.length; i += WRAPS_PER_ROW) {
    const { epk, w } = await makeWraps(ckCtx(s, ch), need.slice(i, i + WRAPS_PER_ROW).map(([u, ek]) => ({ u, ek, x: { v: cur.v, k: K } })));
    await sendMeta(s, { k: "chan-keys", id: ch, cv: cur.v, kid: cur.kid, epk, w });
  }
}
function ckSoon(s, ms = null) {
  clearTimeout(s.ckTimer);
  s.ckTimer = setTimeout(() => ckTick(s).catch((e) => console.error(e)), ms ?? (firstHelper(s) === s.me ? 700 : 5000 + Math.random() * 4000));
}
// keys for private channels: version 1 when one is due, a new version when someone lost access, and
// the current one for people who can see the channel but don't have it yet
async function ckTick(s) {
  if (!s.ready || s.gone || !S.servers.has(s.id) || !s.g || !s.g.prot || locked(s) || !inRoster(s) || !ID.ek || s.ckBusy) return;
  s.ckBusy = true;
  const tried = (k) => { s.ckTry ||= new Map(); const t = s.ckTry.get(k); if (t && Date.now() - t < 60000) return true; s.ckTry.set(k, Date.now()); return false; };
  try {
    for (const c of [...s.channels.values()]) {
      const g = s.g;
      if (c.plain || !ckAllowed(g, s.me, c.id)) continue;
      const cur = ckCur(g, c.id);
      if (cur && !ckHave(s, c.id, cur.kid)) continue; // I'm waiting for it myself
      if (ckDue(g, c.id)) { if (!tried("r" + c.id + "." + (cur ? cur.v : 0))) await ckRotate(s, c.id).catch((e) => console.error(e)); continue; }
      if (!cur) continue;
      const acc = ckOf(g, c.id).access;
      const need = [...keyMembers(s)].filter(([u]) => u !== s.me && ckAllowed(g, u, c.id) && (acc.get(u) ?? -1) < cur.v && !tried("g" + c.id + u + cur.v));
      if (need.length) await ckGrant(s, c.id, cur, need).catch((e) => console.error(e));
    }
  } finally { s.ckBusy = false; }
}
// govChanged's hook: channels I just lost or got (the open one closes; rows I couldn't read load again),
// then the channel keys
function chanSeeChanged(s) {
  if (!s.channels) return;
  const was = s.seeWas || (s.seeWas = new Map());
  let hidCur = false, changed = false;
  for (const chId of s.channels.keys()) {
    const now = canSee(s, chId), before = was.get(chId);
    was.set(chId, now);
    if (before === undefined || before === now) continue;
    changed = true;
    if (now) {
      const b = s.msgs.get(chId);
      if (b && b.ckDropped) s.msgs.delete(chId);
      if (s.thr) for (const t of s.thr.byId.values()) if (t.chId === chId && t.box.ckDropped) t.box = { rows: [], byId: new Map(), seen: new Set(), pendingFx: new Map(), pins: new Map(), last: null, first: null, loaded: false, more: false, batch: false };
    } else {
      s.unread.delete(chId);
      if (s.mentions) s.mentions.delete(chId);
      if (s.current === chId) hidCur = true;
      const t = curThread();
      if (t && T.s === s && t.chId === chId) closeThread();
    }
  }
  if (S.current === s.id && hidCur) {
    s.current = null; pickChannel(s);
    renderSide();
    if (s.current) openChannel(s, s.current); else { renderHead(); renderLog(); }
  } else if (changed) { renderRail(); if (S.current === s.id) renderSide(); updateTitle(); }
  if (s.g && s.g.prot) ckSoon(s);
}

// --- Channel settings → Access: who can see the channel (and, in a protected server, its key)
CH_TABS.push({ id: "access", label: "Access", render: (s, el, c) => chAccessTab(s, el, c), show: (s) => s.g.secured });
function chAccessTab(s, el, c) {
  const g = s.g, cs = chanOf(g, c.id), ow = cs ? cs.ow : { r: new Map(), m: new Map() }, V = P.VIEW_CHANNEL;
  const manage = iCan(s, P.MANAGE_CHANNELS, c.id), owner = isOwner(s), top = topPos(g, s.me);
  const below = (rid) => owner || rolePos(g, rid) < top;
  const priv = chanPrivate(g, c.id), ev = ow.r.get("everyone") || [0, 0];
  const privBox = mkEl("input", { type: "checkbox", checked: !!(ev[1] & V) || !(g.roles.get("everyone").perms & V), disabled: !manage });
  const roleBoxes = new Map();
  const roles = mkEl("div", { class: "perm-list" });
  for (const rid of g.roleOrder) {
    const r = g.roles.get(rid), o = ow.r.get(rid) || [0, 0];
    const cb = mkEl("input", { type: "checkbox", checked: !!(o[0] & V), disabled: !manage || !below(rid), "aria-label": r.name });
    roleBoxes.set(rid, cb);
    roles.append(mkEl("label", { class: "perm" }, mkEl("span", { class: "role-line" }, mkEl("i", { class: "dot", style: `background:${r.color || "var(--muted)"}` }), " ", mkEl("b", { text: r.name })), cb));
  }
  if (!g.roleOrder.length) roles.append(mkEl("p", { class: "muted", text: "No roles yet: make some in Server settings → Roles, or add members in the Permissions tab." }));
  const min = mkEl("select", { disabled: !manage, "aria-label": "Minimum role" }, mkEl("option", { value: "", text: "No minimum" }),
    g.roleOrder.map((rid) => mkEl("option", { value: rid, text: g.roles.get(rid).name + " and above", disabled: !(owner || rolePos(g, rid) <= top) })));
  min.value = cs && cs.minRole && g.roles.has(cs.minRole) ? cs.minRole : "";
  // a refused Save keeps what was ticked (the redraws after it would reset it)
  const acc = CS.acc && CS.acc.id === c.id ? CS.acc : null;
  if (acc) {
    privBox.checked = acc.priv;
    for (const [rid, cb] of roleBoxes) if (!cb.disabled) cb.checked = acc.roles.includes(rid);
    if ([...min.options].some((o) => o.value === acc.min && !o.disabled)) min.value = acc.min;
  }
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-access-save:" + c.id, onclick: () => {
    const roleSet = new Set([...roleBoxes].filter(([, cb]) => cb.checked).map(([rid]) => rid));
    CS.acc = { id: c.id, priv: privBox.checked, roles: [...roleSet], min: min.value };
    return saveAccess(s, c, privBox.checked, roleSet, min.value || null, save);
  } });
  const seeing = rosterAll(s).filter((m) => canSee(s, c.id, m.uid));
  const note = !g.prot
    ? mkEl("p", { class: "warn-note", text: "⚠ Hidden, not secret: anyone with the server link could still read it. Protect the server to make private channels truly private." })
    : c.plain ? mkEl("p", { class: "warn-note", text: "⚠ This channel isn't encrypted, so hiding it only works in honest apps." })
      : ckNote(s, c);
  el.append(srvCard("Who can see #" + c.name,
    mkEl("p", { text: priv ? "🔒 Private: only the roles and members allowed below (and the owner and Administrators) see it." : "🌐 Everyone in the server can see it." }),
    note,
    mkEl("label", { class: "check" }, privBox, mkEl("span", {}, mkEl("b", { text: "Private channel" }), mkEl("br"), mkEl("small", { class: "muted", text: "@everyone can't see it; the roles you tick can. Single members: Permissions tab → View channel." }))),
    mkEl("h4", { text: "Roles that can see it" }), roles,
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Minimum role" }), min),
    mkEl("p", { class: "muted small", text: "Only members whose highest role is this one or above can see the channel, whatever else they're allowed." }),
    manage ? mkEl("div", { class: "row end sticky" }, save) : mkEl("p", { class: "muted", text: "You need Manage channels to change this." }),
    mkEl("details", {}, mkEl("summary", { text: `Can see it now: ${seeing.length} member${seeing.length === 1 ? "" : "s"}` }),
      mkEl("p", { class: "muted", text: seeing.map((m) => dispName(s, m.uid, m.name)).join(", ") || "nobody" }))),
    postRoleCard(s, c));
}
// what the Access tab says about a protected server's channel key
function ckNote(s, c) {
  const g = s.g, cur = ckCur(g, c.id), box = mkEl("div", { class: "ck-note" });
  if (!cur) {
    box.append(mkEl("p", { class: "muted", text: chanPrivate(g, c.id) || ckDue(g, c.id)
      ? "🛡 This channel gets its own key as soon as someone who can see it is online: from then on only people who can see it can read it, moderators included."
      : "🛡 Protected server: make the channel private and it gets its own key. Only people who can see it can read it then, moderators included." }));
    return box;
  }
  const acc = ckOf(g, c.id).access, waiting = ckMembers(g).filter((r) => ckAllowed(g, r.uid, c.id) && (acc.get(r.uid) ?? -1) < cur.v);
  const first = ckOf(g, c.id).vers[0], since = (g.audit.find((a) => a.id === first.at) || {}).at;
  box.append(mkEl("p", { text: `🛡 Truly private: new messages here are sealed with the channel's own key (version ${cur.v}). Only people who can see the channel get it, and it changes when someone loses access.` }),
    mkEl("p", { class: "muted small", text: `Messages from before ${since ? fmtWhen(since) : "its first key"} stay readable with the server key. What someone already read, they keep. The database still sees when and how much is posted here.` }));
  if (waiting.length) box.append(mkEl("p", { class: "muted small", text: "Waiting for the key: " + waiting.map((r) => dispName(s, r.uid, r.name)).join(", ") + " (anyone who has it gives it to them when online)." }));
  if (!ckHave(s, c.id, cur.kid)) box.append(mkEl("p", { class: "muted small", text: "🔒 This device doesn't have the channel's current key yet." }));
  else if (iCan(s, P.MANAGE_CHANNELS, c.id)) box.append(mkEl("div", { class: "row" }, mkEl("button", { type: "button", text: "Reset channel key…", onclick: async () => {
    let did = false;
    if (!(await confirmBox({ title: "Reset this channel's key?", text: "Everyone who can see the channel gets a new key; anyone who still has the old one can't read anything new here.", ok: "Reset key",
      run: async () => { did = await ckRotate(s, c.id); }, fb: { busy: "Changing the key…", done: "Done", fail: "Key not changed" } }))) return;
    toast(did ? "New channel key" : "Someone else changed it just now");
    renderChannelSettings();
  } })));
  return box;
}
if (DEMO) window.hiveChan = { canSee, chanPrivate, ckCur, ckOf, ckAt, ckDue, ckAllowed, ckRotate, ckTick, chanLayer, layerOf, openRow, saveAccess: (...a) => saveAccess(...a), createInvite, setMemberRole: (...a) => setMemberRole(...a), openChannel, sendEvent, boxFor, P, sendThreadEvent: (...a) => sendThreadEvent(...a), openThread: (...a) => openThread(...a), slowExemptAt };
// Save in the Access tab: roles first (and me, when none of my roles can see it), then @everyone, so
// whoever makes a channel private doesn't lock themselves out; then the minimum role
async function saveAccess(s, c, priv, roleSet, minRole, btn = null) {
  const g = s.g, V = P.VIEW_CHANNEL, ow = (chanOf(g, c.id) || { ow: { r: new Map(), m: new Map() } }).ow, evs = [];
  for (const rid of g.roleOrder) {
    const o = ow.r.get(rid) || [0, 0], want = roleSet.has(rid);
    if (want !== !!(o[0] & V)) evs.push({ t: "r", tid: rid, a: want ? o[0] | V : o[0] & ~V, d: o[1] & ~V });
  }
  const strong = isOwner(s) || !!(permsIn(g, s.me) & P.ADMIN);
  if (priv && !strong && !(g.memberRoles.get(s.me) || []).some((rid) => roleSet.has(rid))) {
    const o = ow.m.get(s.me) || [0, 0];
    if (!(o[0] & V)) evs.push({ t: "m", tid: s.me, a: o[0] | V, d: o[1] & ~V });
  }
  const e0 = ow.r.get("everyone") || [0, 0];
  if (priv !== !!(e0[1] & V)) evs.push({ t: "r", tid: "everyone", a: e0[0] & ~V, d: priv ? e0[1] | V : e0[1] & ~V });
  // "✓ Saved" once every part was accepted; the first refusal stops it and says why (the draft stays, CS.acc)
  const ok = await withFeedback(btn, async () => {
    for (const x of evs) await sendGov(s, { k: "channel-perms", id: c.id, ...x });
    const cs = chanOf(s.g, c.id);
    if (((cs && cs.minRole) || null) !== minRole) await sendGov(s, { k: "channel-settings", id: c.id, minRole });
  }, { done: "Saved", fail: "Not saved" });
  if (ok) CS.acc = null;
  renderChannelSettings();
  return ok;
}

// --- Channel settings → Options: the channel features' channel-settings fields, one Save for all
CH_TABS.push({ id: "options", label: "Options", render: (s, el, c) => chOptionsTab(s, el, c), show: (s) => s.g.secured });
// what an Options field is when the channel doesn't set it (to compare a kept draft with)
const OPT_DEF = { tslow: 0, sx: [], type: "text", fsort: "latest", tags: [], icon: null, nsfw: false, arch: 0, notif: null, desc: "", guide: "" };
function chOptionsTab(s, el, c) {
  const g = s.g, real = chanOf(g, c.id) || {}, manage = iCan(s, P.MANAGE_CHANNELS, c.id);
  // a refused Save keeps the draft (CS.opt): the cards show it, Save still compares with the real settings
  const draft = CS.opt && CS.opt.id === c.id ? CS.opt.patch : null;
  const cs = draft ? { ...real, ...draft } : real;
  const fields = []; // {key, cur, get}: what Save compares and sends
  const field = (key, cur, get) => fields.push({ key, cur: draft && key in draft ? (key === "sx" ? (real.sx || []).filter((r) => g.roles.has(r)).sort() : real[key] ?? OPT_DEF[key] ?? null) : cur, get });
  const sel = (label, opts, value) => { const x = mkEl("select", { disabled: !manage, "aria-label": label }, opts.map(([v, t]) => mkEl("option", { value: String(v), text: t }))); x.value = String(value); return x; };
  const cards = [];
  // slowmode extras
  const slowOpts = SLOW_STEPS.map((v) => [v, v ? fmtSlow(v) : "Off"]);
  const tslow = sel("Thread slowmode", slowOpts, cs.tslow || 0);
  field("tslow", cs.tslow || 0, () => Number(tslow.value));
  const sxBoxes = mkEl("div", { class: "perm-list" });
  const sxNow = new Set(cs.sx || []);
  for (const rid of g.roleOrder) {
    const r = g.roles.get(rid), cb = mkEl("input", { type: "checkbox", checked: sxNow.has(rid), disabled: !manage, "data-rid": rid, "aria-label": r.name });
    sxBoxes.append(mkEl("label", { class: "perm" }, mkEl("span", { class: "role-line" }, mkEl("i", { class: "dot", style: `background:${r.color || "var(--muted)"}` }), mkEl("b", { text: r.name })), cb));
  }
  field("sx", [...sxNow].filter((r) => g.roles.has(r)).sort(), () => [...sxBoxes.querySelectorAll("input:checked")].map((x) => x.dataset.rid).sort());
  cards.push(srvCard("🐢 Slowmode",
    mkEl("p", { class: "muted small", text: `This channel: ${cs.slow ? fmtSlow(cs.slow) : "off"} (Overview). Every Hive drops messages sent faster than the slowmode from people who aren't exempt.` }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Slowmode in its threads" }), tslow),
    mkEl("h4", { text: "Roles that are exempt" }), g.roleOrder.length ? sxBoxes : mkEl("p", { class: "muted small", text: "No roles yet." }),
    mkEl("p", { class: "muted small", text: "People with Manage messages or Manage channels are always exempt." })));
  chOptionCards(s, c, cs, manage, field, sel, cards); // the other options (types, NSFW, archive, …)
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-options-save:" + c.id, onclick: async () => {
    const patch = {};
    for (const f of fields) { const v = f.get(); if (canon(v) !== canon(f.cur)) patch[f.key] = v; }
    if (!Object.keys(patch).length) { CS.opt = null; return toast("Nothing changed"); }
    CS.opt = { id: c.id, patch };
    if (await withFeedback(save, () => sendGov(s, { k: "channel-settings", id: c.id, ...patch }), { done: "Saved", fail: "Not saved" })) CS.opt = null;
    renderChannelSettings();
  } });
  el.append(...cards, manage ? mkEl("div", { class: "row end sticky" }, save) : mkEl("p", { class: "muted", text: "You need Manage channels to change these." }));
}
// more Options cards: the channel's type and tags
function chOptionCards(s, c, cs, manage, field, sel, cards) {
  const type = sel("Channel type", Object.entries(CH_TYPES).map(([k, x]) => [k, `${x.icon} ${x.label}`]), CH_TYPES[cs.type] ? cs.type : "text");
  field("type", CH_TYPES[cs.type] ? cs.type : "text", () => type.value);
  const fsort = sel("Default sort", [["latest", "Latest activity"], ["created", "Newest posts"]], cs.fsort || "latest");
  field("fsort", cs.fsort || "latest", () => fsort.value);
  const rows = mkEl("div", { class: "tag-rows" });
  const tagRow = (x = { id: "", n: "", e: null }) => {
    const e = mkEl("input", { value: x.e || "", maxLength: 16, placeholder: "🏷", disabled: !manage, class: "tag-emoji", "aria-label": "Tag emoji" });
    const n = mkEl("input", { value: x.n, maxLength: 24, placeholder: "Tag name", disabled: !manage, class: "tag-name", "aria-label": "Tag name" });
    const row = mkEl("div", { class: "tag-row", "data-id": x.id || rand(6) }, e, n, manage && mkEl("button", { type: "button", class: "icon-btn", text: "✕", title: "Remove tag", onclick: () => row.remove() }));
    rows.append(row);
  };
  for (const x of cs.tags || []) tagRow(x);
  field("tags", cs.tags || [], () => [...rows.querySelectorAll(".tag-row")].map((r) => ({ id: r.dataset.id, n: clean(r.querySelector(".tag-name").value, 24), e: oneEmoji(r.querySelector(".tag-emoji").value.trim()) || null })).filter((x) => x.n).slice(0, 20));
  cards.push(srvCard("💬 Type: text, forum or media",
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Channel type" }), type),
    mkEl("p", { class: "muted small", text: "Forum: every post is a thread with a title and tags, shown as a list. Media: every post needs a picture or video, shown as a gallery. Messages already here stay; older Hives show a normal channel." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Posts sorted by (default)" }), fsort),
    mkEl("h4", { text: "Tags for posts" }), rows,
    manage && mkEl("button", { type: "button", text: "+ Add tag", onclick: () => { if (rows.children.length < 20) tagRow(); } })));
  chOptionCards2(s, c, cs, manage, field, sel, cards);
}
// (and the channel options)
function chOptionCards2(s, c, cs, manage, field, sel, cards) {
  const icon = mkEl("input", { value: cs.icon || "", maxLength: 16, placeholder: "#", disabled: !manage, class: "tag-emoji", "aria-label": "Channel icon" });
  field("icon", cs.icon || null, () => oneEmoji(icon.value.trim()) || null);
  const nsfw = mkEl("input", { type: "checkbox", checked: !!cs.nsfw, disabled: !manage });
  field("nsfw", !!cs.nsfw, () => nsfw.checked);
  const arch = sel("Auto-archive", ARCH_STEPS.map((v) => [v, v ? archLabel(v) : "Never"]), cs.arch || 0);
  field("arch", cs.arch || 0, () => Number(arch.value));
  const notif = sel("Default notifications", [["", "The server's default"], ["all", "All messages"], ["mentions", "Only @mentions"], ["none", "Nothing"]], cs.notif || "");
  field("notif", cs.notif || null, () => notif.value || null);
  const desc = mkEl("textarea", { value: cs.desc || "", maxLength: 1000, rows: 3, disabled: !manage, placeholder: "Longer than the topic: what goes here, links, who to ask (Channel info: click the channel's name)", "aria-label": "Description" });
  desc.value = cs.desc || "";
  field("desc", cs.desc || "", () => desc.value.replace(/\r/g, "").trim());
  const guide = mkEl("textarea", { value: cs.guide || "", maxLength: 2000, rows: 4, disabled: !manage, placeholder: "Pinned above the messages (and the new-post form). Formatting works.", "aria-label": "Guidelines" });
  guide.value = cs.guide || "";
  field("guide", cs.guide || "", () => guide.value.replace(/\r/g, "").trim());
  cards.push(srvCard("⚙ Channel options",
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Icon (an emoji instead of #)" }), icon),
    mkEl("label", { class: "check" }, nsfw, mkEl("span", {}, mkEl("b", { text: "🔞 Age-restricted channel" }), mkEl("br"), mkEl("small", { class: "muted", text: "Everyone clicks through a warning the first time they open it." }))),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Archive threads after no messages for" }), arch),
    mkEl("p", { class: "muted small", text: "Archived threads are closed (Manage threads or whoever started one can reopen it) and listed at the bottom." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Default notifications" }), notif),
    mkEl("p", { class: "muted small", text: "For people who haven't picked a level for this channel themselves." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Description" }), desc),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Guidelines" }), guide)));
}

// --- forum and media channels
// channel-settings {type: "text"|"forum"|"media", tags: [{id, n, e}], fsort: "latest"|"created"} (and
// {k:"channel", ..., type} at creation; older apps see a text channel). In a forum or media channel every
// post is a thread: its first message in the channel (the post's text and files), then
// {k:"thread", id, ref, name: title, tags: [tag ids]} on it. {k:"thread-tags", id, tags} changes a
// post's tags (whoever may rename it). The channel shows a list of posts (media: a gallery) instead of
// the message log. A media channel's messages need a picture or video: every Hive drops the others
// (judged by the channel's type as of the row).
const CH_TYPES = {
  text: { icon: "#", label: "Text", hint: "" },
  forum: { icon: "💬", label: "Forum", hint: "Every post is a thread with a title and tags; the channel shows a list of posts." },
  media: { icon: "🖼", label: "Media", hint: "Every post needs a picture or video; the channel shows them as a gallery, each with its own thread." },
};
const TAG_ID = /^[A-Za-z0-9_-]{1,16}$/;
const chanType = (s, chId) => { const c = s && s.g ? chanOf(s.g, chId) : null; return c && CH_TYPES[c.type] ? c.type : "text"; };
const isPostChan = (s, chId) => chanType(s, chId) !== "text";
// a channel's tags, or null when they're bad
function normTags(list) {
  if (!Array.isArray(list) || list.length > 20) return null;
  const out = [], ids = new Set();
  for (const x of list) {
    if (!x || typeof x !== "object" || !TAG_ID.test(x.id || "") || ids.has(x.id)) return null;
    const n = clean(x.n, 24);
    if (!n) return null;
    ids.add(x.id);
    out.push({ id: x.id, n, e: x.e ? oneEmoji(x.e) : null });
  }
  return out;
}
const postTags = (x) => (Array.isArray(x) ? [...new Set(x.filter((v) => typeof v === "string" && TAG_ID.test(v)))].slice(0, 5) : []);
const tagsOf = (s, chId) => (chanOf(s.g, chId) || {}).tags || [];
function postTagChips(s, t) {
  const all = tagsOf(s, t.chId), box = mkEl("span", { class: "post-tags" });
  for (const id of t.tags || []) { const x = all.find((y) => y.id === id); if (x) box.append(mkEl("span", { class: "post-tag", text: (x.e ? x.e + " " : "") + x.n })); }
  return box;
}
const mediaOf = (m) => (m && !m.deleted ? (m.files || []).find((f) => isImage(f) || isVideo(f)) || null : null);
const PV = new Map(); // forum view per channel (this tab): {sort, tag}
function renderPosts(s, c, log, box, top) {
  const type = chanType(s, c.id), cs = chanOf(s.g, c.id) || {}, tags = cs.tags || [];
  const v = PV.get(s.id + c.id) || { sort: cs.fsort || "latest", tag: null };
  PV.set(s.id + c.id, v);
  const may = !s.g.secured || iCan(s, P.SEND, c.id);
  const head = mkEl("div", { class: "intro post-intro" },
    mkEl("h2", { text: `${chanIcon(s, c)} ${c.name}` }),
    mkEl("p", { class: "muted", text: c.topic || CH_TYPES[type].hint }));
  const sort = mkEl("select", { "aria-label": "Sort posts", onchange: () => { v.sort = sort.value; renderLog({ keep: true }); } },
    mkEl("option", { value: "latest", text: "Latest activity" }), mkEl("option", { value: "created", text: "Newest posts" }));
  sort.value = v.sort;
  const bar = mkEl("div", { class: "post-bar" },
    mkEl("button", { type: "button", class: "primary", text: type === "media" ? "+ New media post" : "+ New post", disabled: !may || !!composerBlock(s, c), title: composerBlock(s, c) || "", onclick: () => newPostDialog(s, c) }),
    sort);
  const chips = mkEl("div", { class: "post-filter" });
  if (tags.length) {
    const chip = (id, label) => mkEl("button", { type: "button", class: "post-tag" + (v.tag === id ? " on" : ""), "aria-pressed": String(v.tag === id), text: label, onclick: () => { v.tag = v.tag === id ? null : id; renderLog({ keep: true }); } });
    chips.append(chip(null, "All"), ...tags.map((x) => chip(x.id, (x.e ? x.e + " " : "") + x.n)));
  }
  log.append(head, bar, chips);
  let posts = threadsIn(s, c.id).filter((t) => !v.tag || (t.tags || []).includes(v.tag));
  if (type === "media") posts = posts.filter((t) => mediaOf(box.byId.get(t.ref)));
  const when = (t) => (v.sort === "created" ? t.at : threadLastAt(t));
  posts.sort((a, b) => postRank(s, a) - postRank(s, b) || (when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0));
  const list = mkEl("div", { class: type === "media" ? "post-grid" : "post-list" });
  posts.forEach((t, i) => list.append(type === "media" ? mediaTile(s, t, box) : postCard(s, t, box, i < 40)));
  if (!posts.length) list.append(mkEl("p", { class: "muted post-empty", text: box.loaded ? (v.tag ? "No posts with that tag." : "No posts yet.") : "Loading…" }));
  log.append(list);
  if (box.more) log.append(mkEl("button", { type: "button", class: "older", text: "Load older posts", onclick: (e) => { e.target.disabled = true; loadOlder(s, c.id); } }));
  emojify(log);
  log.scrollTop = top || 0;
}
// archived and closed posts go below the open ones (see auto-archive)
const postRank = (s, t) => (t.closed || threadArchived(s, t) ? 1 : 0);
function postCard(s, t, box, load) {
  if (load && !t.box.loaded) loadThread(s, t); // for the count and the last activity
  const op = box.byId.get(t.ref), n = Math.max(0, threadCount(t));
  const arch = threadArchived(s, t);
  const card = mkEl("button", { type: "button", class: "post-card" + (t.unread ? " unread" : "") + (t.closed || arch ? " closed" : ""), onclick: () => openThread(s, t.id) },
    mkEl("div", { class: "post-title" }, mkEl("b", { text: t.name }), t.closed ? mkEl("span", { class: "muted small", text: " 🔒 closed" }) : arch ? mkEl("span", { class: "muted small", text: " 🗄 archived" }) : null),
    postTagChips(s, t),
    op && !op.deleted ? mkEl("div", { class: "post-snip", text: snippet(op, 180) }) : null,
    mkEl("div", { class: "post-meta muted small", text: [dispName(s, t.starter, t.starterN), t.box.loaded ? `${n}${t.box.more ? "+" : ""} repl${n === 1 ? "y" : "ies"}` : "", "active " + fmtAgo(threadLastAt(t)), t.unread ? `${t.unread} new` : ""].filter(Boolean).join(" · ") }));
  const img = mediaOf(op);
  if (img && isImage(img)) { const th = mkEl("img", { class: "post-thumb", alt: "" }); fileUrl(s, img).then((u) => { th.src = u; }).catch(() => th.remove()); card.prepend(th); }
  return card;
}
function mediaTile(s, t, box) {
  if (!t.box.loaded) loadThread(s, t);
  const op = box.byId.get(t.ref), f = mediaOf(op);
  const tile = mkEl("button", { type: "button", class: "media-tile" + (t.unread ? " unread" : ""), title: t.name, onclick: () => openThread(s, t.id) });
  if (isImage(f)) { const im = mkEl("img", { alt: t.name }); fileUrl(s, f).then((u) => { im.src = u; }).catch(() => {}); tile.append(im); }
  else tile.append(mkEl("div", { class: "media-video", text: "▶ " + f.name }));
  tile.append(mkEl("div", { class: "media-cap" }, mkEl("b", { text: t.name }), mkEl("small", { text: `${threadCount(t)} · ${fmtAgo(threadLastAt(t))}` })));
  return tile;
}
// New post: title, text, tags, files (media: at least one picture or video). The first message, then the thread on it.
function newPostDialog(s, c) {
  const type = chanType(s, c.id), tags = tagsOf(s, c.id), pick = new Set();
  const dlg = mkEl("dialog", { class: "srv-dlg post-dlg", "aria-label": "New post" });
  const title = mkEl("input", { maxLength: THREAD_NAME_MAX, placeholder: "Title", "aria-label": "Title" });
  const text = mkEl("textarea", { maxLength: MAX_LEN, rows: 5, placeholder: type === "media" ? "Say something about it (optional)" : "What's it about?", "aria-label": "Text" });
  const file = mkEl("input", { type: "file", multiple: true, accept: type === "media" ? "image/*,video/*" : "", "aria-label": "Files" });
  const chips = mkEl("div", { class: "post-filter" }, tags.map((x) => {
    const b = mkEl("button", { type: "button", class: "post-tag", text: (x.e ? x.e + " " : "") + x.n, "aria-pressed": "false",
      onclick: () => { if (pick.has(x.id)) pick.delete(x.id); else if (pick.size < 5) pick.add(x.id); b.classList.toggle("on", pick.has(x.id)); b.setAttribute("aria-pressed", String(pick.has(x.id))); } });
    return b;
  }));
  const err = mkEl("p", { class: "warn-note", hidden: true });
  const go = mkEl("button", { type: "button", class: "primary", text: "Post", "data-fb": "post-new:" + rand(6) });
  const close = () => { dlg.close(); dlg.remove(); };
  go.onclick = async () => {
    const name = clean(title.value, THREAD_NAME_MAX), body = text.value.trim().slice(0, MAX_LEN), files = [...file.files];
    const fail = (t) => { err.hidden = false; err.textContent = t; };
    if (!name) return fail("Give the post a title.");
    if (type === "media" && !files.some((f) => IMG_TYPES.has(f.type) || VIDEO_TYPES.has(f.type))) return fail("A media post needs a picture or video.");
    if (files.some((f) => f.size > MAX_FILE)) return fail("Files can be 10 MB at most.");
    if (files.length && s.g.secured && !iCan(s, P.ATTACH, c.id)) return fail("You can't attach files in this channel.");
    const wait = slowLeft(s, c.id);
    if (wait) return fail(`Slowmode: you can post again in ${fmtLeft(wait)}.`);
    err.hidden = true;
    const id = rand(12);
    // busy on the button; "✓ Posted" only once the post's thread is there, else why not next to it
    const ok = await withFeedback(go, async () => {
      lastSent.set(c.id, Date.now());
      const list = [];
      for (const f of files.slice(0, MAX_FILES)) {
        const a = { file: f, name: clean(f.name, 120) || "file", type: f.type || "application/octet-stream", size: f.size, w: 0, h: 0 };
        if (IMG_TYPES.has(a.type)) { try { const bmp = await createImageBitmap(f); a.w = bmp.width; a.h = bmp.height; bmp.close(); } catch {} }
        list.push(a);
      }
      await ckBeforeSend(s, c.id);
      const f = list.length ? await uploadAttachments(s, c, list) : [];
      const row = await sendEvent(s, c.id, { k: "msg", t: body || (f.length ? "" : name), ...(f.length ? { f } : {}) });
      await sendEvent(s, c.id, { k: "thread", id, ref: String(row.id), name, ...(pick.size ? { tags: [...pick] } : {}) });
      if (!(s.thr && s.thr.byId.get(id))) throw quietError("you can't start posts here");
    }, { busy: "Posting…", done: "Posted", fail: "Not posted" });
    if (!ok) return;
    setTimeout(() => {
      close();
      if (s.thr && s.thr.byId.get(id) && !s.thr.byId.get(id).stub) openThread(s, id);
    }, 600);
  };
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dlg.append(mkEl("div", { class: "post-form" },
    mkEl("h3", { text: `New post in ${chanIcon(s, c)} ${c.name}` }),
    chanGuideEl(s, c),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Title" }), title),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: type === "media" ? "Text (optional)" : "Text" }), text),
    tags.length ? mkEl("div", { class: "srv-field" }, mkEl("span", { text: "Tags (up to 5)" }), chips) : null,
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: type === "media" ? "Pictures or videos" : "Files (optional)" }), file),
    err,
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: close }), go)));
  document.body.append(dlg);
  emojify(dlg);
  dlg.showModal();
  title.focus();
}
// the thread panel: archived threads say so (and reopen); a forum post's 🏷 button changes its tags
// (whoever may rename it)
function postThreadHead(s, t) {
  const arch = threadArchived(s, t), c = chanOf(s.g, t.chId) || {};
  const sp = $("tClosed").querySelector("span");
  if (sp) sp.textContent = arch ? `🗄 Archived: no messages for ${archLabel(c.arch)}` : "🔒 This thread is closed";
  if (arch) { $("threadClosedTag").hidden = false; $("threadClosedTag").textContent = "archived"; $("tReopen").hidden = !canCloseThread(s, t, s.me); $("threadCloseBtn").hidden = true; }
  else $("threadClosedTag").textContent = "closed";
  emojify($("tClosed"));
  let b = $("threadTags");
  if (!b) { b = mkEl("button", { type: "button", id: "threadTags", class: "icon-btn", title: "Tags", "aria-label": "Change the tags" , text: "🏷" }); $("threadRename").after(b); }
  const tags = tagsOf(s, t.chId);
  b.hidden = !isPostChan(s, t.chId) || !tags.length || !canRenameThread(s, t, s.me);
  b.onclick = () => {
    const r = b.getBoundingClientRect(), now = new Set(t.tags || []);
    openMenu(r.left, r.bottom + 4, [{ title: "Tags" }, ...tags.map((x) => ({ label: (x.e ? x.e + " " : "") + x.n, icon: now.has(x.id) ? "✓" : "", run: () => {
      if (now.has(x.id)) now.delete(x.id); else if (now.size < 5) now.add(x.id);
      withFeedback(null, async () => {
        await sendEvent(s, t.chId, { k: "thread-tags", id: t.id, tags: [...now] });
        if (canon([...(t.tags || [])].sort()) !== canon([...now].sort())) throw quietError("you can't change this post's tags");
      }, { done: "Tags saved", fail: "Tags not changed" }).then(() => { if (curThread() === t) renderThread({ keep: true }); });
    } }))]);
  };
}
// --- channel options: NSFW, icon, auto-archive, default notifications, description, guidelines
// channel-settings {nsfw: bool, icon: one emoji | null, arch: seconds (ARCH_STEPS, 0 = never),
//   notif: "all"|"mentions"|"none"|null, desc: text (1000), guide: text (2000)}
const ARCH_STEPS = [0, 3600, 86400, 259200, 604800];
const archLabel = (sec) => ({ 3600: "1 hour", 86400: "24 hours", 259200: "3 days", 604800: "1 week" })[sec] || "never";
// a thread with no message (or reopen) for longer than its channel's auto-archive: archived, i.e. closed
// (Manage threads or its starter reopen it; reopening counts as activity)
function threadArchived(s, t) {
  const c = s && s.g ? chanOf(s.g, t.chId) : null;
  if (!c || !c.arch || t.closed) return false;
  const last = [threadLastAt(t), t.reopenAt || ""].sort().pop();
  return !!last && Date.now() + CLOCK.off - Date.parse(last) > c.arch * 1000;
}
// age-restricted: a click-through once per channel (this browser)
const nsfwKey = (s, chId) => "hive-nsfw-ok-" + s.id + "-" + chId;
const nsfwBlocked = (s, c) => !!(s && s.g && c && (chanOf(s.g, c.id) || {}).nsfw && !store.get(nsfwKey(s, c.id)));
function renderNsfwGate(s, c, log) {
  log.append(mkEl("div", { class: "nsfw-gate" },
    mkEl("div", { class: "nsfw-ico", text: "🔞" }),
    mkEl("h2", { text: "Age-restricted channel" }),
    mkEl("p", { text: `#${c.name} may contain content that isn't suitable for everyone. You must be 18 or older to continue.` }),
    mkEl("div", { class: "row" },
      mkEl("button", { type: "button", class: "ghost", text: "Go back", onclick: () => { const o = sideGroups(s).flatMap((g) => g.chs).find((x) => x !== c.id && !nsfwBlocked(s, s.channels.get(x))); if (o) openChannel(s, o); } }),
      mkEl("button", { type: "button", class: "primary", text: "Continue", onclick: () => { store.set(nsfwKey(s, c.id), "1"); renderHead(); renderLog(); loadChannel(s, c.id).then(() => { if (curChannel() === c) renderLog(); }); } }))));
  emojify(log);
}
// a channel's default notification level (the person's own choice for the channel wins; a muted server stays muted)
function chanDefaultLevel(s, chId) {
  const n = s && s.g ? (chanOf(s.g, chId) || {}).notif : null;
  return n && !muted.server(s.id) ? n : null;
}
// the guidelines, pinned above the channel's messages (folded away per channel until they change)
function chanGuideEl(s, c, banner = false) {
  const t = s && s.g ? (chanOf(s.g, c.id) || {}).guide : "";
  if (!t) return null;
  const k = "hive-guide-closed-" + c.id, sig = String(t.length) + t.slice(0, 40);
  const d = mkEl("details", { class: "chan-guide" + (banner ? " banner" : "") }, mkEl("summary", { text: "📜 Channel guidelines" }));
  const body = mkEl("div", { class: "guide-body" });
  fillText(body, t);
  d.append(body);
  d.open = !banner || store.get(k) !== sig;
  if (banner) d.ontoggle = () => { if (d.open) store.del(k); else store.set(k, sig); };
  emojify(d);
  return d;
}
// renderHeadExtras' hook: the guidelines banner, the ℹ button
function chanHeadExtras(s, c) {
  let g = $("chanGuide");
  const wrap = $("log").parentElement;
  const el = c && s && !nsfwBlocked(s, c) ? chanGuideEl(s, c, true) : null;
  if (g && (!el || g.dataset.key !== c.id + "|" + el.textContent)) { g.remove(); g = null; }
  if (el && !g) { el.id = "chanGuide"; el.dataset.key = c.id + "|" + el.textContent; wrap.before(el); }
  for (const id of ["chanName", "chanTopic", "chanIcon"]) { // click the channel's name or topic: Channel info (the header has no room for one more button)
    const x = $(id);
    x.classList.toggle("info-link", !!c);
    x.onclick = c ? () => openChanInfo() : null;
    if (c) x.title = id === "chanTopic" && c.topic ? c.topic + " · click for channel info" : "Channel info";
  }
  const p = $("mfPanel");
  if (p && p.dataset.kind === "info") drawChanInfo(p);
}
// the ℹ panel: everything about the channel in one place
function openChanInfo() {
  const p = openPanel("info", "Channel info", $("chanName"));
  if (p) drawChanInfo(p);
}
function drawChanInfo(p) {
  const s = cur(), c = curChannel(), body = p._body;
  body.textContent = "";
  if (!s || !c) return;
  const g = s.g, x = chanOf(g, c.id) || {}, made = (s.metaLog || []).find((e) => e.m.k === "channel" && e.m.id === c.id);
  const line = (k, v) => v ? mkEl("div", { class: "info-line" }, mkEl("span", { class: "muted", text: k }), mkEl("span", { text: v })) : null;
  const priv = g.secured && chanPrivate(g, c.id), cur0 = g.prot ? ckCur(g, c.id) : null;
  const seeing = g.secured ? rosterAll(s).filter((m) => canSee(s, c.id, m.uid)).length : null;
  const desc = mkEl("div", { class: "info-desc" });
  if (x.desc) fillText(desc, x.desc);
  body.append(mkEl("div", { class: "info-box" },
    mkEl("h3", { class: "info-name", text: `${chanIcon(s, c)} ${c.name}` }),
    c.topic ? mkEl("p", { class: "info-topic", text: c.topic }) : null,
    x.desc ? desc : null,
    mkEl("div", { class: "info-lines" },
      line("Type", c.plain ? "🔓 Not encrypted (Claude can read it)" : x.ann ? "📢 Announcement" : `${(CH_TYPES[x.type] || CH_TYPES.text).icon} ${(CH_TYPES[x.type] || CH_TYPES.text).label}`),
      line("Who can see it", priv ? `🔒 Private · ${seeing} member${seeing === 1 ? "" : "s"}${g.prot && !c.plain ? (cur0 ? " · own key" : "") : " · hidden, not secret"}` : "Everyone"),
      line("Slowmode", x.slow ? fmtSlow(x.slow) + (x.tslow ? ` · threads ${fmtSlow(x.tslow)}` : "") : x.tslow ? `threads ${fmtSlow(x.tslow)}` : ""),
      line("Age-restricted", x.nsfw ? "🔞 Yes" : ""),
      line("Threads archived after", x.arch ? archLabel(x.arch) : ""),
      line("Default notifications", x.notif ? { all: "All messages", mentions: "Only @mentions", none: "Nothing" }[x.notif] : ""),
      line("Pinned", boxFor(s, c.id).pins.size ? String(boxFor(s, c.id).pins.size) : ""),
      line("Threads", threadsIn(s, c.id).length ? String(threadsIn(s, c.id).length) : ""),
      line("Created", made ? `${fmtWhen(made.at)}${made.ver && made.ver.ok ? " by " + nameOf(s, made.ver.uid) : ""}` : "")),
    chanGuideEl(s, c),
    mkEl("div", { class: "row" }, mkEl("button", { type: "button", text: "⚙ Channel settings", onclick: () => openChannelSettings(s, c.id) }))));
  emojify(body);
}
// Clone channel (Manage channels): a new channel with the same type, category, settings and
// permission overrides; no messages, threads, pins or keys. Overrides first (roles and members, then
// @everyone), so whoever clones a private channel keeps seeing the clone.
async function cloneChannelFlow(s, chId) {
  const c = s.channels.get(chId);
  if (!c || !iCan(s, P.MANAGE_CHANNELS, chId)) return;
  const id = rand(12), x = chanOf(s.g, chId) || { ow: { r: new Map(), m: new Map() } };
  let skipped = 0;
  // the dialog stays open (busy) until the clone is made with everything it may have; a refused
  // channel says why there, a refused override or setting is counted and said afterwards
  const name = await ask({ title: `Clone #${c.name}`, hint: "Same settings and permissions, no messages.", value: (c.name + "-copy").slice(0, 40), ok: "Clone", max: 40,
    run: async (name) => {
      if (!clean(name, 40)) throw quietError("give it a name");
      const soft = (p) => p.catch((e) => { if (!e.refusal) throw e; skipped++; });
      if (!s.channels.has(id)) {
        const meta = { k: "channel", id, name: channelSlug(name) };
        if (c.plain) meta.plain = true;
        if (x.ann) meta.ann = true;
        if (x.type && x.type !== "text") meta.type = x.type;
        if (c.mode && c.mode !== "normal") meta.mode = c.mode;
        if (catOf(s, chId)) meta.cat = catOf(s, chId);
        await sendGov(s, meta);
      }
      skipped = 0;
      if (c.topic) await soft(sendGov(s, { k: "topic", id, topic: c.topic }));
      const ows = [...[...x.ow.m].map(([tid, o]) => ["m", tid, o]), ...[...x.ow.r].filter(([tid]) => tid !== "everyone").map(([tid, o]) => ["r", tid, o]), ...(x.ow.r.has("everyone") ? [["r", "everyone", x.ow.r.get("everyone")]] : [])];
      for (const [t, tid, o] of ows) await soft(sendGov(s, { k: "channel-perms", id, t, tid, a: o[0], d: o[1] }));
      const patch = {}; // every setting the channel has (also ones added later), minus the overrides
      for (const [k, v] of Object.entries(x)) if (k !== "ow" && v != null && v !== false && !(Array.isArray(v) && !v.length) && v !== 0) patch[k] = v;
      delete patch.ann; delete patch.type; // came with the channel
      if (Object.keys(patch).length) await soft(sendGov(s, { k: "channel-settings", id, ...patch }));
    }, fb: { busy: "Cloning…", done: "Cloned", fail: "Not cloned" } });
  if (name === null || !s.channels.has(id)) return;
  toast(skipped ? `#${channelSlug(name)} made, but some settings weren't allowed` : `#${channelSlug(name)} made`);
  if (S.current === s.id) openChannel(s, id);
}
// Access tab: "posting requires a role", a shortcut for two overrides (@everyone: no Send messages;
// that role: Send messages)
function postRoleCard(s, c) {
  const g = s.g, manage = iCan(s, P.MANAGE_CHANNELS, c.id), owner = isOwner(s), top = topPos(g, s.me), SEND = P.SEND;
  const ow = (chanOf(g, c.id) || { ow: { r: new Map() } }).ow, ev = ow.r.get("everyone") || [0, 0];
  const locked0 = !!(ev[1] & SEND), allowed = g.roleOrder.filter((rid) => ((ow.r.get(rid) || [0, 0])[0] & SEND));
  const pick = mkEl("select", { disabled: !manage, "aria-label": "Role that can post" }, g.roleOrder.filter((rid) => owner || rolePos(g, rid) < top).map((rid) => mkEl("option", { value: rid, text: g.roles.get(rid).name })));
  const set = async (rid, btn) => {
    const ok = await withFeedback(btn, async () => {
      if (rid) { const o = ow.r.get(rid) || [0, 0]; await sendGov(s, { k: "channel-perms", id: c.id, t: "r", tid: rid, a: o[0] | SEND, d: o[1] & ~SEND }); }
      await sendGov(s, { k: "channel-perms", id: c.id, t: "r", tid: "everyone", a: ev[0] & ~SEND, d: rid ? ev[1] | SEND : ev[1] & ~SEND });
    }, { done: "Saved", fail: "Not saved" });
    if (ok) toast(rid ? `Only ${g.roles.get(rid).name} (and whoever else is allowed) can post now` : "Everyone can post again");
    renderChannelSettings();
  };
  return srvCard("✍ Who can post",
    mkEl("p", { class: "muted small", text: locked0 ? `Posting needs a role here${allowed.length ? ": " + allowed.map((r) => g.roles.get(r).name).join(", ") : ""}.` : "Everyone who can see the channel can post (unless their roles say otherwise)." }),
    g.roleOrder.length ? mkEl("div", { class: "row" }, pick, mkEl("button", { type: "button", disabled: !manage, text: "Posting requires this role", "data-fb": "ch-postrole:" + c.id, onclick: (e) => set(pick.value, e.currentTarget) })) : mkEl("p", { class: "muted small", text: "Make a role first (Server settings → Roles)." }),
    locked0 && mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "ghost", disabled: !manage, text: "Let everyone post again", "data-fb": "ch-postall:" + c.id, onclick: (e) => set(null, e.currentTarget) })));
}
// channel invites (protected servers): an invite whose link opens that channel after joining
async function channelInvite(s, chId) {
  try { copy(await createInvite(s, 604800, 0, chId), `Invite link to #${s.channels.get(chId).name} copied: it works for 7 days`); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "No invite made")); }
}

// Overview: protected or not, and the way there
function protCard(s) {
  const g = s.g, card = srvCard("Protection");
  if (g.prot) {
    const mod = isOwner(s) || iCan(s, P.KICK) || iCan(s, P.BAN) || iCan(s, P.MANAGE_SERVER);
    const waiting = [...keyMembers(s).keys()].filter((u) => u !== s.me && (g.access.get(u) ?? -1) < g.epoch);
    const without = keyless(s);
    card.append(mkEl("p", { text: `🛡 Protected server · key version ${g.epoch}` }),
      mkEl("p", { class: "muted", text: "Kicks and bans are real here: the server key changes, the removed person can't read anything new, and the database refuses their posts. People join with invites that expire or can be revoked. What someone already read before they were removed, they keep." }));
    if (waiting.length || without.length) card.append(mkEl("p", { class: "muted", text: [waiting.length && `Waiting for the current key: ${waiting.map((u) => nameOf(s, u)).join(", ")} (anyone online gives it to them).`, without.length && `On an older Hive, no key until they update: ${without.map((r) => r.name).join(", ")}.`].filter(Boolean).join(" ") }));
    if (locked(s)) card.append(mkEl("p", { class: "muted", text: "🔒 This device doesn't have the current key." }));
    else if (mod) card.append(mkEl("div", { class: "row" }, mkEl("button", { type: "button", text: "Reset server key…", onclick: async () => {
      let n = 0;
      if (await confirmBox({ title: "Reset the server key?", text: "Everyone in the server gets a new key; anyone who still has the old one (someone you removed, a device you lost) can't read or post anything new. Useful after taking moderator roles away, too.", ok: "Reset key",
        run: async () => { n = await rotateKey(s); }, fb: { busy: "Changing the key…", done: "Done", fail: "Key not changed" } }))
        toast(`New server key (version ${s.g.epoch}) for ${n} ${n === 1 ? "person" : "people"}`);
      if (SD.s === s) renderServerSettings();
    } })));
    return card;
  }
  if (PROT.sql === false) {
    card.append(mkEl("p", { class: "muted", text: "Server setup needed: protected servers (invites that expire, real kicks and bans) need setup-servers.sql in this Hive's database." }));
    return card;
  }
  if (PROT.sql == null) protAvailable().then(() => { if (SD.s === s) refreshServerSettings(); });
  card.append(mkEl("p", { class: "muted", text: "Not protected: the invite link is the key. Anyone who ever had it can read everything, kicks and bans only work on honest apps, and links can't expire or be revoked." }));
  if (!g.secured) card.append(mkEl("p", { class: "muted", text: "Nobody owns this server yet. Claim it first (above); then the owner can protect it." }));
  else if (!isOwner(s)) card.append(mkEl("p", { class: "muted", text: "Only the owner can protect this server." }));
  else {
    const without = keyless(s);
    card.append(mkEl("p", { text: "Protecting it gives the server a new key that only current members get, invites instead of the secret link, and kicks and bans that lock people out for real. Old links stop letting new people in." }),
      without.length ? mkEl("p", { class: "muted", text: `⚠ On an older Hive (they get the key once they update): ${without.map((r) => r.name).join(", ")}` }) : null,
      mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Protect this server…", disabled: PROT.sql !== true, onclick: () => protectServer(s) })));
  }
  return card;
}

const invJustMade = new Map(); // server id -> {link, exp, max, at}: the invite this tab made last (srvInvites)
function srvInvites(s, el) {
  const g = s.g;
  if (!g.prot) {
    el.append(srvCard("Invite link",
      mkEl("p", { text: "This server has one invite link. Anyone who has it can read everything and join, and that can't be taken back: there's no way to revoke it or to remove someone for real." }),
      mkEl("p", { class: "muted", text: isOwner(s) ? "Protect the server (Overview) to get invites that expire or can be revoked, and kicks and bans that lock people out for real." : "Once the server is protected (by its owner, in Overview) there are invites that expire, and kicks and bans that lock people out for real. Until then, only share the link with people you trust." }),
      iCan(s, P.CREATE_INVITE) ? mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Copy invite link", onclick: () => copyInvite(s) }),
        mkEl("button", { type: "button", text: "Show QR code", onclick: () => showInviteQr(s) }))
        : mkEl("p", { class: "muted", text: "You don't have Create invite." })));
    return;
  }
  if (locked(s)) { el.append(srvCard("Invites", mkEl("p", { class: "muted", text: "🔒 This device doesn't have the server's current key." }))); return; }
  const mod = isOwner(s) || iCan(s, P.KICK) || iCan(s, P.BAN) || iCan(s, P.MANAGE_SERVER);
  // a new invite
  if (iCan(s, P.CREATE_INVITE)) {
    const opt = (list, v) => list.map(([x, l]) => mkEl("option", { value: String(x), text: l, selected: x === v }));
    const exp = mkEl("select", { "aria-label": "Expire after" }, opt(INV_EXP, 604800));
    const max = mkEl("select", { "aria-label": "Max uses" }, opt(INV_MAX, 0));
    const outEl = mkEl("div", { class: "inv-out", hidden: true });
    // the link just made, shown under the button. createInvite's settings event redraws this page
    // (maybe a moment later), so it's remembered per server and every redraw shows it again.
    const fill = (out, f) => {
      out.hidden = false; out.textContent = "";
      const box = mkEl("input", { readOnly: true, value: f.link, "aria-label": "Invite link", onclick: () => box.select() });
      out.append(box, mkEl("button", { type: "button", text: "Copy", onclick: () => copy(f.link, "Invite link copied") }),
        mkEl("button", { type: "button", text: "QR code", title: "Show a QR code of this invite", onclick: () => qrDialog(s, f.link, invQrNote({ exp: f.exp, max: f.max })) }));
    };
    const fresh = invJustMade.get(s.id);
    if (fresh && Date.now() - fresh.at < 10 * 60 * 1000) fill(outEl, fresh);
    const make = mkEl("button", { type: "button", class: "primary", text: "Create invite link", "data-fb": "inv-make", onclick: async () => {
      let link = null;
      const e = Number(exp.value), n = Number(max.value);
      await withFeedback(make, async () => { link = await createInvite(s, e, n); }, { busy: "Creating…", done: "Created and copied", fail: "No invite made" });
      if (!link) return;
      const f = { link, exp: e ? Date.now() + e * 1000 : null, max: n, at: Date.now() };
      invJustMade.set(s.id, f);
      const out = document.querySelector(".inv-out") || outEl; // this page's box, or the redrawn one
      fill(out, f);
      copy(link, "Invite link copied");
    } });
    el.append(srvCard("Create an invite", mkEl("p", { class: "muted", text: "Whoever opens the link asks to join; a member's Hive lets them in (or a moderator, with manual approval). The link only works until it expires, is used up or revoked." }),
      mkEl("div", { class: "inv-opts" }, mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Expire after" }), exp), mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Max uses" }), max)),
      mkEl("div", { class: "row" }, make), outEl));
  }
  // join requests
  const manual = g.approval === "manual", reqs = openJoins(s);
  const appr = mkEl("div", { class: "inv-appr" });
  for (const [v, l] of [["auto", "Let people in automatically: any member's Hive checks the invite"], ["manual", "A moderator approves every join request"]]) {
    appr.append(mkEl("label", { class: "check" }, mkEl("input", { type: "radio", name: "invAppr", value: v, checked: g.approval === v, disabled: !iCan(s, P.MANAGE_SERVER),
      onchange: async () => {
        await withFeedback(null, () => sendGov(s, { k: "server-setting", key: "approval", value: v }), { done: v === "manual" ? "Join requests now wait for a moderator" : "People with a valid invite get in automatically", fail: "Not changed" });
        if (SD.s === s) renderServerSettings(); // a refused one goes back to what it is
      } }), mkEl("span", { text: l })));
  }
  const list = mkEl("div", { class: "mem-table" });
  for (const r of reqs) {
    const why = joinWhy(s, r), inv = g.invites.get(r.inv);
    list.append(mkEl("div", { class: "mem-row inv-req" }, memberAvatar(r.n, r.uid, "avatar sm", s),
      mkEl("div", { class: "who-col" }, mkEl("div", {}, mkEl("span", { class: "nm", text: r.n }), " ", mkEl("span", { class: "uid", text: uidTag(r.uid) })),
        mkEl("div", { class: "muted small", text: `asked ${fmtDate(r.at)} ${new Date(r.at).toLocaleTimeString([], { timeStyle: "short" })}` + (inv ? ` · invite by ${nameOf(s, inv.by)}` : "") + (why ? ` · can't get in: ${why}` : manual ? " · waiting for a moderator" : " · being let in…") })),
      mkEl("div", {}),
      mod ? mkEl("div", { class: "row" },
        !why && mkEl("button", { type: "button", class: "primary", text: "Let in", "data-fb": "join-in:" + r.req, onclick: async (e) => {
          if (await withFeedback(e.currentTarget, () => grantJoin(s, r), { busy: "Letting in…", done: "Let in", fail: "Not let in" })) toast(`${r.n} is in`);
          renderServerSettings();
        } }),
        mkEl("button", { type: "button", text: "Turn down", "data-fb": "join-deny:" + r.req, onclick: async (e) => {
          await withFeedback(e.currentTarget, () => sendGov(s, { k: "join-deny", req: r.req, u: r.uid }), { busy: "Turning down…", done: "Turned down", fail: "Not turned down" });
          renderServerSettings();
        } })) : mkEl("div", {})));
  }
  if (!reqs.length) list.append(mkEl("p", { class: "muted", text: "No join requests waiting." }));
  el.append(srvCard("Join requests", appr, list));
  // the invites
  const st = SD.invStats && SD.invStats.s === s ? SD.invStats : null;
  if (!st || Date.now() - st.at > 15000) {
    SD.invStats = { s, at: Date.now(), map: st ? st.map : new Map() };
    withWrite(s, (wt) => serverRpc("hive_invite_list", { p_server: s.pid, p_token: wt }))
      .then((rows) => { SD.invStats = { s, at: Date.now(), map: new Map(rows.map((x) => [x.id, x])) }; if (SD.s === s && SD.tab === "invites") refreshServerSettings(); })
      .catch((e) => console.error(e));
  }
  const stats = (SD.invStats && SD.invStats.map) || new Map();
  const tbl = mkEl("div", { class: "mem-table" });
  for (const inv of [...g.invites.values()].reverse()) {
    const db = stats.get(inv.id), joined = (g.admits.get(inv.id) || new Set()).size;
    const expired = (inv.exp && inv.exp <= Date.now()) || (db && db.expires_at && Date.parse(db.expires_at) <= Date.now()), usedUp = inv.max && joined >= inv.max;
    const state = inv.revoked || (db && db.revoked) ? "revoked" : expired ? "expired" : usedUp ? "used up" : "";
    const exp = inv.exp ? (expired ? "expired " : "expires ") + new Date(inv.exp).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "never expires";
    const uses = `${joined} joined` + (inv.max ? ` of ${inv.max}` : "") + (db ? ` · opened ${db.uses}×` : "");
    const mayRevoke = !state && (inv.by === s.me || iCan(s, P.MANAGE_SERVER));
    tbl.append(mkEl("div", { class: "mem-row inv-row" + (state ? " dead" : "") }, memberAvatar(nameOf(s, inv.by), inv.by, "avatar sm", s),
      mkEl("div", { class: "who-col" }, mkEl("div", {}, mkEl("span", { class: "nm", text: nameOf(s, inv.by) }), " · ", mkEl("span", { class: "muted", text: fmtDate(inv.at) })),
        mkEl("div", { class: "muted small", text: [state, exp, uses].filter(Boolean).join(" · ") })),
      mkEl("div", {}),
      mkEl("div", { class: "row" },
        !state && mkEl("button", { type: "button", text: "Copy", onclick: () => copy(inviteLink(inv.i), "Invite link copied") }),
        !state && mkEl("button", { type: "button", text: "QR", title: "Show a QR code of this invite", "aria-label": "Show a QR code of this invite", onclick: () => qrDialog(s, inviteLink(inv.i), invQrNote(inv)) }),
        mayRevoke && mkEl("button", { type: "button", class: "danger", text: "Revoke", onclick: async () => {
          if (!(await confirmBox({ title: "Revoke this invite?", text: "The link stops working right away. People it already let in stay.", ok: "Revoke",
            run: () => revokeInvite(s, inv), fb: { busy: "Revoking…", done: "Revoked", fail: "Not revoked" } }))) return;
          SD.invStats = null; toast("Invite revoked");
          renderServerSettings();
        } }))));
  }
  if (!g.invites.size) tbl.append(mkEl("p", { class: "muted", text: "No invites yet." }));
  el.append(srvCard("Invites", tbl));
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
  // the action bar goes last: sticky at the bottom of the page while scrolling (style.css .srv-content .sticky),
  // below everything once scrolled to the end
  if (editable) {
    box.append(mkEl("div", { class: "row end sticky" },
      !every && mkEl("button", { type: "button", class: "ghost danger-text", text: "Delete role", onclick: () => deleteRoleFlow(s, rid) }),
      mkEl("button", { type: "button", class: "ghost", text: "Reset", onclick: () => { SD.draft = null; fbReset("role-save:" + rid); renderServerSettings(); } }),
      mkEl("button", { type: "button", class: "primary", text: "Save changes", "data-fb": "role-save:" + rid, onclick: (e) => saveRole(s, e.currentTarget) })));
  }
  return box;
}
async function createRoleFlow(s) {
  const rid = rand(9);
  const n = await ask({ title: "Create role", placeholder: "Role name", value: "new role", ok: "Create", max: 40,
    run: async (v) => {
      if (!clean(v, 40)) throw quietError("give it a name");
      await sendGov(s, { k: "role", rid, name: clean(v, 40), color: null, perms: 0, pv: 1, hoist: false, mentionable: false });
    }, fb: { busy: "Creating…", done: "Created", fail: "Not created" } });
  if (n === null) return;
  if (s.g.roles.has(rid)) { SD.role = rid; SD.draft = null; }
  renderServerSettings();
}
// Save changes: "✓ Saved" only once the replay accepted it; refused (hierarchy, a permission I don't
// have): the reason next to the button, and the draft stays
async function saveRole(s, btn) {
  const d = SD.draft;
  if (!d) return;
  const ev = d.id === "everyone" ? { k: "role", rid: "everyone", perms: d.perms, pv: 1 }
    : { k: "role", rid: d.id, name: clean(d.name, 40) || "new role", color: d.color, perms: d.perms, pv: 1, hoist: !!d.hoist, mentionable: !!d.mentionable };
  if (await withFeedback(btn, () => sendGov(s, ev), { done: "Saved", fail: "Not saved" }) && SD.draft === d) { SD.draft = null; renderServerSettings(); }
}
async function deleteRoleFlow(s, rid) {
  const r = s.g.roles.get(rid);
  if (!r || !(await confirmBox({ title: `Delete the role ${r.name}?`, text: "Everyone who has it loses it.", ok: "Delete",
    run: () => sendGov(s, { k: "role-delete", rid }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } }))) return;
  SD.role = null; SD.draft = null;
  renderServerSettings();
}
// from a menu or the role editor's member list: the outcome as a toast
async function setMemberRole(s, uid, rid, on) {
  const now = s.g.memberRoles.get(uid) || [];
  const roles = on ? [...new Set([...now, rid])] : now.filter((x) => x !== rid);
  const rn = (s.g.roles.get(rid) || {}).name || "role", who = nameOf(s, uid);
  await withFeedback(null, () => sendGov(s, { k: "member-roles", uid, roles }),
    { done: on ? `${who} has ${rn} now` : `${rn} taken away from ${who}`, fail: on ? `${rn} not given` : `${rn} not taken away` });
  if (SD.s === s) renderServerSettings();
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
    await withFeedback(null, () => sendGov(s, { k: "role-order", ids }), { done: "Role order saved", fail: "Order not saved" });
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
  const owner = isOwner(s);
  openMenu(x, y, [
    { title: m.name },
    { label: "View profile", icon: "👤", run: () => openProfile(s, m.uid, m.name) },
    mayNick(s, m.uid) && { label: m.uid === s.me ? "Change my nickname…" : "Change nickname…", icon: "✎", run: () => nickFlow(s, m.uid) },
    ...memberRoleItems(s, m.uid, { edit: false }), // Roles ▸ (a tick box per role)
    "-",
    { label: "Copy user id", icon: "⧉", run: () => copy(m.uid, "User id copied") },
    ...modItems(s, m.uid, m.name),
    owner && m.uid !== s.me && { label: "Transfer ownership to " + m.name, icon: "👑", danger: true, run: () => transferTo(s, m.uid) },
  ]);
}
// --- roles from a member's menu: right-click a member (member list, a name, picture or @mention in a message,
// the profile card's ⋯) → Roles ▸, a tick box per role. A toggle sends the member's new role list
// (member-roles) through sendGov, says how it went in a toast, and the tick boxes follow what's accepted
// (also changes made elsewhere: govChanged refreshes an open submenu).
// Why I can't give or take this role (null: I can). The same rules as checkRoles, from my side.
function memberRoleWhy(s, uid, rid) {
  const g = s.g;
  if (!g || !g.secured) return "Roles need a server owner";
  if (!iCan(s, P.MANAGE_ROLES)) return "You need Manage roles to change roles";
  if (isOwner(s)) return null;
  if (uid === g.owner) return "You can't change the owner's roles";
  const top = topPos(g, s.me);
  if (uid !== s.me && topPos(g, uid) >= top) return `${nameOf(s, uid)}'s top role isn't below yours`;
  if (rolePos(g, rid) >= top) return "This role isn't below your own top role";
  if (!(g.memberRoles.get(uid) || []).includes(rid) && (g.roles.get(rid).perms & ~permsIn(g, s.me))) return "This role has permissions you don't have";
  return null;
}
const rolePending = new Map(); // "uid|rid" -> on: toggles on their way (shown ticked or not, busy)
const roleQueue = new Map(); // uid -> the last toggle's promise: one member's toggles go one after the other
function toggleMemberRole(s, uid, rid, on) {
  const k = uid + "|" + rid;
  if (rolePending.has(k)) return;
  rolePending.set(k, on);
  refreshSubMenu();
  // setMemberRole sends the full list, so it waits for the toggle before (else that one would be undone)
  const p = (roleQueue.get(uid) || Promise.resolve()).then(() => setMemberRole(s, uid, rid, on)).catch((e) => console.error(e))
    .finally(() => { rolePending.delete(k); if (roleQueue.get(uid) === p) roleQueue.delete(uid); refreshSubMenu(); });
  roleQueue.set(uid, p);
}
// the submenu: one tick box per role (highest first), disabled with the reason as its tooltip
function roleSubItems(s, uid) {
  const g = s.g;
  if (!g || !g.roles) return [];
  const has = new Set(g.memberRoles.get(uid) || []);
  const list = g.roleOrder.filter((rid) => g.roles.has(rid)).map((rid) => {
    const r = g.roles.get(rid), k = uid + "|" + rid, busy = rolePending.has(k), why = memberRoleWhy(s, uid, rid);
    return { label: r.name, dot: r.color || "var(--muted)", check: busy ? rolePending.get(k) : has.has(rid), busy, disabled: !!why, title: why || "", keep: true,
      run: () => toggleMemberRole(s, uid, rid, !has.has(rid)) };
  });
  return list.length ? list : [{ title: "No roles yet" }];
}
// the items for a member menu: Roles ▸ and Edit roles… (edit: false where the Members tab is already open)
function memberRoleItems(s, uid, { edit = true } = {}) {
  const g = s && s.g;
  if (!g || !g.secured || !UID_RE.test(uid || "") || !g.roleOrder.length) return [];
  const manage = iCan(s, P.MANAGE_ROLES);
  if (!manage && !(g.memberRoles.get(uid) || []).length) return [];
  return [
    { label: "Roles", icon: "🏷", sub: () => roleSubItems(s, uid) },
    edit && manage && { label: "Edit roles…", icon: "⚙", run: () => openMemberRoles(s, uid) },
  ];
}
// Edit roles…: Server settings → Members, filtered to that person, with their menu and its Roles open
function openMemberRoles(s, uid) {
  const pc = $("dlgProfile");
  if (pc && pc.open) pc.close();
  openServerSettings(s, "members");
  SD.memberQ = uidTag(uid);
  renderServerSettings();
  const row = [...document.querySelectorAll("#dlgServer .mem-row")].find((r) => r.querySelector(".uid") && r.querySelector(".uid").textContent === uidTag(uid));
  const b = row && row.querySelector(".icon-btn");
  if (!b) return;
  row.classList.add("focus");
  b.focus({ preventScroll: true });
  const r = b.getBoundingClientRect(), m = rosterAll(s).find((x) => x.uid === uid);
  if (!m) return;
  memberActions(s, m, r.left, r.bottom + 4);
  const it = menuEl && menuEl.querySelector("button.has-sub");
  if (it) it.click();
}
async function transferFlow(s) {
  const people = rosterAll(s).filter((m) => m.uid !== s.me);
  if (!people.length) return toast("Nobody else has joined with this version of Hive yet");
  const r = document.querySelector(".srv-content").getBoundingClientRect();
  openMenu(r.left + 16, r.top + 16, [{ title: "Transfer ownership to" }, ...people.map((m) => ({ label: `${m.name} ${uidTag(m.uid)}`, icon: "👑", run: () => transferTo(s, m.uid) }))]);
}
async function transferTo(s, uid) {
  const n = nameOf(s, uid);
  if (!(await confirmBox({ title: `Make ${n} the owner?`, text: `${n} (${uidTag(uid)}) gets full control, including deleting the server. You can't take it back yourself.`, ok: "Transfer ownership",
    run: async () => {
      if (s.g.prot) await protTransfer(s, uid); // the owner token goes to them first
      await sendGov(s, { k: "owner", uid });
    }, fb: { busy: "Transferring…", done: "Transferred", fail: "Not transferred" } }))) return;
  toast(`${n} owns ${s.name} now`);
  if (SD.s === s) renderServerSettings();
}
async function deleteServerFlow(s) {
  await ask({ title: `Delete ${s.name}?`, hint: `It disappears for everyone on an up-to-date Hive. Type the server's name to confirm.`, placeholder: s.name, ok: "Delete server", max: 60,
    run: async (typed) => {
      if (clean(typed, 60) !== s.name) throw quietError("the name didn't match");
      if (s.g.prot && !s.ks.o) throw quietError("this device doesn't have the owner key of this server");
      const prot = s.g.prot, pid = s.pid, owner = s.ks.o;
      await sendGov(s, { k: "delete-server" }); // members who are online leave right away
      // protected: everything under its protected id goes from the database for real
      if (prot) await serverRpc("hive_server_delete", { p_server: pid, p_owner: owner });
    }, fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } });
}

// --- bans
function srvBans(s, el) {
  const g = s.g, list = mkEl("div", { class: "mem-table" });
  for (const [uid, b] of [...g.bans].reverse()) {
    list.append(mkEl("div", { class: "mem-row ban-row" }, memberAvatar(b.name || nameOf(s, uid), uid, "avatar sm", s),
      mkEl("div", { class: "who-col" }, mkEl("div", {}, mkEl("span", { class: "nm", text: b.name || nameOf(s, uid) }), " ", mkEl("span", { class: "uid", text: uidTag(uid) })),
        mkEl("div", { class: "muted small", text: `banned ${fmtDate(b.at)} by ${nameOf(s, b.by)}` + (b.reason ? ` · ${b.reason}` : "") })),
      mkEl("button", { type: "button", text: "Unban", onclick: async () => {
        if (!(await confirmBox({ title: `Unban ${b.name || nameOf(s, uid)}?`, text: "They can join again with the invite link, and what they send counts again.", ok: "Unban",
          run: () => sendGov(s, { k: "unban", uid }), fb: { busy: "Unbanning…", done: "Unbanned", fail: "Not unbanned" } }))) return;
        renderServerSettings();
      } })));
  }
  if (!g.bans.size) list.append(mkEl("p", { class: "muted", text: "Nobody is banned." }));
  el.append(mkEl("p", { class: "muted", text: "Banned people can't rejoin, and everything they send after the ban is hidden on up-to-date Hive apps. Someone who still has the invite link can technically read along: real, cryptographic bans come with protected servers." }), list);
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
  for (const m of s.members) if (!online.has(m.s) && !(g && g.bans.has(m.s))) online.set(m.s, m);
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
  const li = mkEl("li", {});
  li.dataset.member = m.s;
  const shown = UID_RE.test(m.s) ? dispName(s, m.s, m.n) : m.n;
  li.dataset.name = shown;
  if (m.offline) { li.className = "offline"; li.title = "Offline"; } else memberStatusClass(li, m); // online / idle / dnd / invisible
  const n = mkEl("span", { class: "name", text: shown });
  const c = s.g && roleColor(s.g, m.s);
  if (c) n.style.color = c;
  li.append(memberAvatar(shown, m.s, "avatar sm", s), m.offline ? n : memberText(m, n));
  if (s.g && s.g.secured && m.s === s.g.owner) li.append(mkEl("span", { class: "crown", title: "Server owner", text: "👑" }));
  const to = s.g && s.g.secured && s.g.timeouts.get(m.s);
  if (to && to.until > Date.now()) li.append(mkEl("span", { class: "crown", title: "Timed out until " + fmtUntilShort(to.until), text: "⏱" }));
  if (m.s === s.me) li.append(mkEl("span", { class: "you", text: "(you)" }));
  li.onclick = () => { if (UID_RE.test(m.s)) openProfile(s, m.s, m.n, li); };
  return li;
}

// --- the profile card: click a name or picture anywhere. A <dialog> (Esc and a click outside close
// it), next to what was clicked on wide screens, a bottom sheet on phones.
function openProfile(s, uid, name, anchor) {
  if (!s || !s.g || !UID_RE.test(uid || "")) return;
  closeMenu();
  let dlg = $("dlgProfile");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgProfile", class: "pcard-dlg", "aria-label": "Profile" });
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
  }
  const g = s.g, r = g.roster.get(uid) || null, n = (r && r.name) || name || nameOf(s, uid);
  const nick = nickOf(s, uid), shown = nick || n;
  const pres = s.members.find((x) => x.s === uid);
  const mod = profileModItems(s, uid, shown);
  const info = {
    uid, name: n, nick: nick && nick !== n ? nick : "", pr: r ? r.pr : "", about: r ? r.about : "", av: avatarRef(s, uid), bn: r ? r.bn : null, ac: r ? r.ac : null,
    cs: pres ? pres.cs : uid === s.me ? prefs.custom : null, st: pres ? pres.st : "offline",
    roles: g.secured ? rolesOf(g, uid).map((rid) => g.roles.get(rid)) : [], joined: r && r.joined, owner: g.secured && uid === g.owner, you: uid === s.me,
  };
  const card = profileCardEl(s, info);
  const body = card.querySelector(".pc-body");
  body.append(
    mkEl("details", { class: "pc-sec pc-safety" }, mkEl("summary", { text: "Safety number" }),
      mkEl("div", { class: "safety", text: safetyNumber(uid) }),
      mkEl("p", { class: "muted small", text: uid === s.me ? "Others see this number for you. If it matches on their screen, they're talking to this browser." : `Compare this with what ${shown} sees on their own profile (in person or on a call). If it matches, their messages really come from them.` })),
    mkEl("div", { class: "row pc-actions" },
      uid === s.me ? mkEl("button", { type: "button", class: "primary", text: "Edit profile", onclick: () => { dlg.close(); editProfileDialog(); } })
        : mkEl("button", { type: "button", class: "primary", text: "Mention", onclick: () => { dlg.close(); insertMention(shown, !!(anchor && anchor.closest && anchor.closest("#threadPane"))); } }),
      uid !== s.me && mkEl("button", { type: "button", text: "Message", onclick: () => { dlg.close(); dmOpenFrom(s, uid); } }),
      uid !== s.me && friendCardBtn(s, uid, () => dlg.close()),
      mod.length && mkEl("button", { type: "button", class: "icon-btn", text: "⋯", title: "More", "aria-label": "More options", onclick: (e) => { const b = e.currentTarget.getBoundingClientRect(); openMenu(b.left, b.bottom + 4, [{ title: shown }, ...mod]); } })));
  card.querySelector(".pc-banner").append(mkEl("button", { type: "button", class: "pc-x", text: "✕", title: "Close (Esc)", "aria-label": "Close", onclick: () => dlg.close() }));
  dlg.textContent = "";
  dlg.append(card);
  dlg.style.left = dlg.style.top = "";
  dlg.classList.remove("anchored");
  if (!dlg.open) dlg.showModal();
  if (anchor && anchor.getBoundingClientRect && !phoneLayout()) {
    const a = anchor.getBoundingClientRect(), w = dlg.offsetWidth, h = dlg.offsetHeight;
    let x = a.right + 10;
    if (x + w > innerWidth - 8) x = a.left - w - 10;
    if (x < 8) x = Math.max(8, Math.min(innerWidth - w - 8, a.left));
    dlg.classList.add("anchored");
    dlg.style.left = x + "px";
    dlg.style.top = Math.max(8, Math.min(innerHeight - h - 8, a.top - 20)) + "px";
  }
  const first = dlg.querySelector(".pc-actions button:not([disabled])");
  if (first) first.focus({ preventScroll: true });
}
function wireProfiles() {
  for (const id of ["log", "threadLog"]) $(id).addEventListener("click", (e) => {
    const at = e.target.closest && e.target.closest(".text .at");
    if (!at) return;
    const s = id === "threadLog" ? T.s : cur(), uid = memberByName(s, at.textContent.slice(1));
    if (uid) { e.stopPropagation(); openProfile(s, uid, at.textContent.slice(1), at); }
  });
}
// the card's ⋯ menu: what I may do to this member (moderation slots in here)
function profileModItems(s, uid, shown) {
  return [
    mayNick(s, uid) && { label: uid === s.me ? "Change my nickname…" : "Change nickname…", icon: "✎", run: () => nickFlow(s, uid) },
    ...memberRoleItems(s, uid), // Roles ▸ and Edit roles…
    { label: "Copy user id", icon: "⧉", run: () => copy(uid, "User id copied") },
    ...modItems(s, uid, shown),
  ].filter(Boolean);
}
// timeout / kick / ban for a member, when I may (the same rules as checkMod)
function mayMod(s, uid, perm) {
  const g = s.g;
  return !!g && g.secured && uid !== s.me && uid !== g.owner && iCan(s, perm) && (isOwner(s) || topPos(g, uid) < topPos(g, s.me));
}
function modItems(s, uid, name) {
  const to = s.g && s.g.timeouts.get(uid), timedOut = to && to.until > Date.now();
  const items = [
    mayMod(s, uid, P.TIMEOUT) && (timedOut ? { label: "Remove timeout", icon: "⏱", run: () => modFlow(s, uid, name, "untimeout") } : { label: `Timeout ${name}…`, icon: "⏱", danger: true, run: () => modFlow(s, uid, name, "timeout") }),
    mayMod(s, uid, P.KICK) && { label: `Kick ${name}…`, icon: "👢", danger: true, run: () => modFlow(s, uid, name, "kick") },
    mayMod(s, uid, P.BAN) && { label: `Ban ${name}…`, icon: "🔨", danger: true, run: () => modFlow(s, uid, name, "ban") },
  ].filter(Boolean);
  return items.length ? ["-", ...items] : [];
}
const TIMEOUTS = [["60s", "60 seconds", 6e4], ["5m", "5 minutes", 3e5], ["10m", "10 minutes", 6e5], ["1h", "1 hour", 36e5], ["1d", "1 day", 864e5], ["1w", "1 week", 6048e5]];
async function modFlow(s, uid, name, kind) {
  const pc = $("dlgProfile");
  if (pc && pc.open) pc.close();
  const did = kind === "untimeout" ? `${name}'s timeout is lifted` : kind === "timeout" ? `${name} is timed out` : kind === "kick" ? `${name} was kicked` : `${name} was banned`;
  if (kind === "untimeout") await withFeedback(null, () => sendGov(s, { k: "timeout", uid, until: 0 }), { done: did, fail: "Timeout not lifted" });
  else {
    const res = await ask({
      title: kind === "timeout" ? `Timeout ${name}` : kind === "kick" ? `Kick ${name}` : `Ban ${name}`,
      hint: kind === "timeout" ? "They can still read, but can't send, react or start threads until it runs out."
        : kind === "kick" ? "They leave the server. They can come back with the invite link."
        : "They leave the server, can't come back, and whatever they send from now on is hidden. Their earlier messages stay.",
      placeholder: "Reason (optional, shows in the audit log)", ok: kind === "timeout" ? "Timeout" : kind === "kick" ? "Kick" : "Ban", max: 200,
      select: kind === "timeout" ? { label: "Duration", value: "10m", options: TIMEOUTS.map(([v, l]) => [v, l]) } : null,
      run: (res) => {
        const reason = clean(typeof res === "string" ? res : res.value, 200);
        const ev = { k: kind, uid };
        if (reason) ev.reason = reason;
        if (kind === "timeout") ev.until = Date.now() + (TIMEOUTS.find((t) => t[0] === res.choice) || TIMEOUTS[2])[2];
        return sendGov(s, ev);
      },
      fb: kind === "timeout" ? { busy: "Timing out…", done: "Timed out", fail: "Not timed out" } : kind === "kick" ? { busy: "Kicking…", done: "Kicked", fail: "Not kicked" } : { busy: "Banning…", done: "Banned", fail: "Not banned" },
    });
    if (res === null) return;
    toast(did);
    // protected: a new server key for everyone else, and the database stops taking their posts
    if (s.g.prot && (kind === "kick" || kind === "ban")) {
      try { await rotateKey(s); toast(`${name} was ${kind === "kick" ? "kicked" : "banned"}. The server key changed: they can't read or post anything new`); }
      catch (e) { console.error(e); toast(`${name} is out, but the server key didn't change: ${e.message} (Server settings → Overview → Reset server key)`); }
    }
  }
  if (SD.s === s) renderServerSettings();
}
const mayNick = (s, uid) => !!s.g && (uid === s.me || (s.g.secured && (isOwner(s) || (iCan(s, P.MANAGE_NICKNAMES) && uid !== s.g.owner && topPos(s.g, uid) < topPos(s.g, s.me)))));
async function nickFlow(s, uid) {
  const now = nickOf(s, uid), who = uid === s.me ? "your" : nameOf(s, uid) + "'s";
  await ask({ title: `Change ${who} nickname`, hint: `Only in ${s.name}. Leave it empty to remove it.`, value: now, placeholder: nameOf(s, uid), ok: "Save", max: NICK_MAX,
    run: async (n) => { if (clean(n, NICK_MAX) !== now) await sendGov(s, { k: "nick", uid, nick: clean(n, NICK_MAX) }); },
    fb: { done: "Saved", fail: "Nickname not changed" } });
}
// @name in a message opens that member's card (nickname or name, as typed)
function memberByName(s, name) {
  const want = String(name || "").toLowerCase();
  if (!s || !s.g || !want) return null;
  for (const r of s.g.roster.values()) if (!r.left && (dispName(s, r.uid, r.name).toLowerCase() === want || r.name.toLowerCase() === want)) return r.uid;
  const p = s.members.find((m) => UID_RE.test(m.s) && (dispName(s, m.s, m.n).toLowerCase() === want || m.n.toLowerCase() === want));
  return p ? p.s : null;
}

// ---------- profiles: picture, banner, about me, pronouns ----------
// Your profile rides on your signed roster event, one per server you're in:
//   {k:"member"|"profile", name, about, pr, av, bn, ac, sav}
//     about: "About me" (190 chars)   pr: pronouns (40)   ac: accent color "#rrggbb" (shown without a banner)
//     av: profile picture   bn: banner image   sav: picture for this server only (wins over av there)
//   A field the row leaves out stays as it was (older clients only send the name); null clears it.
// Pictures are cropped and resized in the browser (256×256 webp, banners 600×240), encrypted with a
// random AES-GCM key made for that one file and uploaded ONCE to the bucket under a random folder:
//   image ref {p: "<64 hex>/<random>", iv, k: the file's key}
// The ref (key included) only travels inside profile events, which are encrypted with each server's
// key, so only people who share a server with you can open the picture, and one upload serves every
// server (a copy per server would cost an upload per server per change and hide nothing: the same uid
// already links you across servers). Server icons and banners use the server key instead (ref without k).
const IMG_PATH = /^[0-9a-f]{64}\/[A-Za-z0-9_-]{8,64}$/;
const ABOUT_MAX = 190, PRONOUNS_MAX = 40;
function normImg(x) {
  if (!x || typeof x !== "object" || typeof x.p !== "string" || !IMG_PATH.test(x.p) || typeof x.iv !== "string" || !/^(ed{1,6}:)?[A-Za-z0-9_-]{8,32}$/.test(x.iv)) return null; // e<n>: a protected server's key version
  const o = { p: x.p, iv: x.iv };
  if (typeof x.k === "string" && /^[A-Za-z0-9_-]{43}$/.test(x.k)) o.k = x.k;
  return o;
}
// About me: at most ABOUT_LINES lines (the rest is joined with spaces), no runs of blank lines,
// no lines of only dots/spaces padding the card out. Applied to what others send too.
const ABOUT_LINES = 6;
const normAbout = (t) => {
  if (typeof t !== "string") return "";
  const lines = t.replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/, ""))
    .filter((l, i, a) => !(/^[\s.·•\-_~*]*$/.test(l) && (i === 0 || /^[\s.·•\-_~*]*$/.test(a[i - 1]))));
  const keep = lines.slice(0, ABOUT_LINES - 1), rest = lines.slice(ABOUT_LINES - 1).filter((l) => l.trim());
  if (rest.length) keep.push(rest.map((l) => l.trim()).join(" "));
  return keep.join("\n").trim().slice(0, ABOUT_MAX);
};
const normColor = (c) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null);
function normProf(m, old) {
  const has = (k) => Object.prototype.hasOwnProperty.call(m, k);
  return {
    about: has("about") ? normAbout(m.about) : old.about || "",
    pr: has("pr") ? clean(m.pr, PRONOUNS_MAX) : old.pr || "",
    av: has("av") ? normImg(m.av) : old.av || null,
    bn: has("bn") ? normImg(m.bn) : old.bn || null,
    ac: has("ac") ? normColor(m.ac) : old.ac || null,
    sav: has("sav") ? normImg(m.sav) : old.sav || null,
    bot: has("bot") ? m.bot === true : !!old.bot, // self-declared (e.g. the Claude MCP server): a label, not proof
    // the identity's ECDH public key: protected servers wrap their key to it (signed with the event)
    ek: has("ek") ? (typeof m.ek === "string" && EK_RE.test(m.ek) ? m.ek : null) : old.ek || null,
  };
}
const PROF_KEYS = ["about", "pr", "av", "bn", "ac", "sav", "ek"];
const sameProf = (r, want) => PROF_KEYS.every((k) => canon(r[k] ?? null) === canon(want[k] ?? null));
// what I want my servers to show: hive-profile (every server) + hive-sav-<server id> (that one only)
const PROFILE_KEY = "hive-profile";
function profileLocal() { const p = store.json(PROFILE_KEY, {}); return normProf(p && typeof p === "object" ? p : {}, {}); }
function myProfile(s) { const p = profileLocal(); return { ...p, sav: normImg(store.json("hive-sav-" + s.id, null)), ek: ID.ek || null }; }
const rosterOf = (s, uid) => (s && s.g && uid ? s.g.roster.get(uid) || null : null);
function avatarRef(s, uid) { const r = rosterOf(s, uid); return r ? r.sav || r.av || null : null; }
// nickname > display name (roster) > what the presence or the message said
function dispName(s, uid, fb) {
  const r = rosterOf(s, uid);
  return nickOf(s, uid) || (r && r.name) || fb || (s && s.members && (s.members.find((x) => x.s === uid) || {}).n) || "#" + String(uid || "").slice(0, 6);
}
const NICK_MAX = 32;
function nickOf(s, uid) { return (s && s.g && s.g.nicks && s.g.nicks.get(uid)) || ""; }

// --- encrypted pictures
const imgJobs = new Map(), imgReady = new Map(); // "path|key" -> Promise<blob url> / the blob url once there
const imgKey = (s, ref) => ref.p + "|" + (ref.k || (s ? s.id : ""));
function sniffType(b) { return b[0] === 0x89 ? "image/png" : b[0] === 0xff ? "image/jpeg" : b[0] === 0x47 ? "image/gif" : "image/webp"; }
const anyConn = (s) => (s && s.conn) || ([...S.servers.values()][0] || {}).conn || null;
function imgUrl(s, ref) {
  const key = imgKey(s, ref);
  let job = imgJobs.get(key);
  if (!job && (!anyConn(s) || (!ref.k && !s))) return Promise.reject(new Error("no server yet")); // not cached: try again later
  if (!job) {
    job = (async () => {
      const conn = anyConn(s);
      if (!conn || (!ref.k && !s)) throw new Error("no server");
      const bytes = await conn.download(ref.p);
      const plain = ref.k
        ? new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(ref.iv), additionalData: enc.encode("file:" + ref.p) }, await crypto.subtle.importKey("raw", unb64u(ref.k), "AES-GCM", false, ["decrypt"]), bytes))
        : await decryptFile(s, ref.p, ref.iv, bytes); // a server icon/banner: the server key (of its version)
      const url = URL.createObjectURL(new Blob([plain], { type: sniffType(plain) }));
      imgReady.set(key, url);
      return url;
    })();
    job.catch(() => setTimeout(() => { if (imgJobs.get(key) === job) imgJobs.delete(key); }, 20000)); // try again later
    imgJobs.set(key, job);
  }
  return job;
}
// el: an avatar, banner or icon box. src: an image ref, or a blob: url (previews). Keeps the
// initials/color when there's nothing or it can't be loaded.
function paintImg(el, s, src) {
  if (!src) return;
  // only the initials (text) and an older picture go; buttons inside (the card's ✕) stay
  const put = (u) => { for (const c of [...el.childNodes]) if (c.nodeType === 3 || c.tagName === "IMG") c.remove(); el.classList.add("has-img"); el.prepend(mkEl("img", { src: u, alt: "", draggable: "false" })); };
  if (typeof src === "string") return put(src);
  const ready = imgReady.get(imgKey(s, src));
  if (ready) return put(ready);
  imgUrl(s, src).then(put).catch(() => {});
}
// own: a random key for this one file (profile pictures), else the server's key (server icon/banner)
async function uploadImage(s, bytes, own) {
  const conn = anyConn(s);
  if (!conn) throw new Error("Join a server first");
  let ref, data;
  if (own) {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
    const p = hex(crypto.getRandomValues(new Uint8Array(32))) + "/" + rand(18);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("file:" + p) }, key, bytes));
    ref = { p, iv: b64u(iv), k: b64u(raw) };
  } else {
    const p = `${s.id}/${rand(18)}`;
    const r = await encryptFile(s, p, bytes);
    data = r.data; ref = { p, iv: r.iv };
  }
  try { await conn.upload(ref.p, data, "application/octet-stream"); }
  catch (e) { const m = String(e && (e.message || e.error) || e); throw new Error(/bucket/i.test(m) ? "Image uploads aren't set up yet: run setup-storage.sql in Supabase" : "Upload failed: " + m); }
  const url = URL.createObjectURL(new Blob([bytes], { type: sniffType(bytes) })); // shows right away, no download
  imgReady.set(imgKey(s, ref), url); imgJobs.set(imgKey(s, ref), Promise.resolve(url));
  return ref;
}

// --- cropping: pan (drag, arrow keys) and zoom (wheel, slider, +/-) inside a w:h frame, then w×h webp
function cropImage(file, { w, h, round = false, title = "Crop the picture" }) {
  return new Promise((resolve) => {
    createImageBitmap(file).then((bmp) => {
      const dlg = cfDialog("dlgCrop");
      dlg.classList.add("crop-dlg");
      const VW = Math.max(200, Math.min(360, innerWidth - 72)), VH = Math.round(VW * h / w), dpr = Math.min(2, devicePixelRatio || 1);
      const cv = mkEl("canvas", { class: "crop-cv", width: Math.round(VW * dpr), height: Math.round(VH * dpr), tabindex: 0, "aria-label": "Picture: drag or use the arrow keys to move it, + and - to zoom" });
      cv.style.width = VW + "px"; cv.style.height = VH + "px";
      const base = Math.max(VW / bmp.width, VH / bmp.height);
      let zoom = 1, ox = (VW - bmp.width * base) / 2, oy = (VH - bmp.height * base) / 2;
      const sc = () => base * zoom;
      const draw = () => {
        ox = Math.min(0, Math.max(VW - bmp.width * sc(), ox)); oy = Math.min(0, Math.max(VH - bmp.height * sc(), oy));
        const c = cv.getContext("2d");
        c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, VW, VH);
        c.drawImage(bmp, ox, oy, bmp.width * sc(), bmp.height * sc());
      };
      const slider = mkEl("input", { type: "range", min: "1", max: "5", step: "0.01", value: "1", "aria-label": "Zoom" });
      const zoomTo = (z, cx = VW / 2, cy = VH / 2) => { z = Math.min(5, Math.max(1, z)); const k = z / zoom; ox = cx - (cx - ox) * k; oy = cy - (cy - oy) * k; zoom = z; slider.value = String(z); draw(); };
      slider.oninput = () => zoomTo(Number(slider.value));
      let drag = null;
      cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, ox, oy }; };
      cv.onpointermove = (e) => { if (!drag) return; ox = drag.ox + e.clientX - drag.x; oy = drag.oy + e.clientY - drag.y; draw(); };
      cv.onpointerup = cv.onpointercancel = () => { drag = null; };
      cv.onwheel = (e) => { e.preventDefault(); zoomTo(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.offsetX, e.offsetY); };
      cv.onkeydown = (e) => {
        const step = e.shiftKey ? 40 : 10, mv = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
        if (mv) { e.preventDefault(); ox += mv[0]; oy += mv[1]; draw(); }
        else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomTo(zoom * 1.1); }
        else if (e.key === "-") { e.preventDefault(); zoomTo(zoom / 1.1); }
      };
      let done = false;
      const finish = (v) => { if (done) return; done = true; bmp.close(); if (dlg.open) dlg.close(); resolve(v); };
      const ok = mkEl("button", { type: "button", class: "primary", text: "Apply", onclick: () => {
        const out = mkEl("canvas", { width: w, height: h }), f = w / VW;
        const c = out.getContext("2d");
        c.imageSmoothingQuality = "high";
        c.drawImage(bmp, ox * f, oy * f, bmp.width * sc() * f, bmp.height * sc() * f);
        out.toBlob((b) => finish(b), "image/webp", 0.86);
      } });
      dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
      dlg.append(mkEl("h3", { text: title }),
        mkEl("div", { class: "crop-frame" + (round ? " round" : "") }, cv),
        mkEl("label", { class: "crop-zoom" }, mkEl("span", { text: "Zoom" }), slider),
        mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => finish(null) }), ok));
      dlg.showModal();
      draw();
      cv.focus();
    }).catch(() => { toast("That picture can't be read"); resolve(null); });
  });
}
function pickImage() {
  return new Promise((resolve) => {
    const inp = mkEl("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp" });
    inp.onchange = () => resolve(inp.files[0] || null);
    inp.click();
  });
}

// --- the profile card (the popup, and the live preview in Edit profile)
// info: {uid, name, nick, pr, about, av, bn, ac, cs, roles: [role], joined, owner, you}; av/bn: ref or blob: url
function profileCardEl(s, info) {
  const banner = mkEl("div", { class: "pc-banner" + (info.bn ? " has-banner" : "") });
  banner.style.background = info.ac || colorFor(info.uid || info.name || "?");
  paintImg(banner, s, info.bn);
  const av = mkEl("div", { class: "avatar pc-av", text: initials(info.nick || info.name || "?") });
  av.style.background = colorFor(info.uid || info.name || "?");
  paintImg(av, s, info.av);
  if (info.st) av.dataset.st = info.st;
  const sec = (title, ...kids) => mkEl("section", { class: "pc-sec" }, mkEl("h4", { text: title }), ...kids);
  const about = info.about ? mkEl("div", { class: "pc-about", text: info.about }) : null;
  const body = mkEl("div", { class: "pc-body" },
    mkEl("div", { class: "pc-names" },
      mkEl("h3", { class: "pc-name", text: info.nick || info.name || "someone" }),
      mkEl("div", { class: "pc-sub" }, info.nick ? mkEl("span", { text: info.name + " " }) : null, info.uid ? mkEl("span", { class: "uid", text: uidTag(info.uid) }) : null,
        info.pr ? mkEl("span", { class: "pc-pr", text: " · " + info.pr }) : null,
        info.owner ? mkEl("span", { text: " · 👑 owner" }) : null, info.you ? mkEl("span", { class: "muted", text: " · you" }) : null)),
    info.cs ? mkEl("div", { class: "pc-cs" }, customLine(info.cs)) : null,
    about && sec("About me", about),
    info.joined ? sec("Member since", mkEl("div", { text: fmtDate(info.joined) })) : null,
    info.roles && info.roles.length ? sec("Roles", mkEl("div", { class: "chips" }, info.roles.map((r) => roleChip(r)))) : null);
  const card = mkEl("div", { class: "pcard" }, banner, mkEl("div", { class: "pc-head" }, av), body);
  emojify(card);
  return card;
}

// --- Edit profile: name, pronouns, about me, picture, banner or accent color, with a live preview.
// Saving posts a profile event to every server you're in (rosterSync).
// The form itself is profileEditor, shared by this dialog and Settings → Profile (inline).
function editProfileDialog() {
  closeMenu();
  const dlg = cfDialog("dlgProfileEdit");
  dlg.classList.add("pe-dlg");
  const ed = profileEditor({ onCancel: () => dlg.close(), onSaved: () => dlg.close() });
  dlg.append(mkEl("h3", { text: "Edit profile" }), mkEl("p", { class: "muted", text: "Everyone in your servers sees this (encrypted like your messages)." }), ed.el);
  dlg.showModal();
  ed.focus();
}
// opts: srv (the server for the "only in this server" part; default the open one), pickServer (a
// drop-down to switch that server, for the settings page), onSaved, onCancel, cancelText.
// Returns {el, focus}.
function profileEditor({ srv, pickServer = false, onSaved = null, onCancel = null, cancelText = "Cancel" } = {}) {
  // start from what the server shows (another device of mine may have changed it), else this device's copy
  // ...but right after I saved, the server's copy lags until my profile event comes back: use what I just saved
  const s0 = srv !== undefined ? srv : cur(), r0 = s0 && rosterOf(s0, s0.me);
  const p = justSavedProfile && Date.now() - justSavedProfile.at < 5 * 60e3 ? profileLocal() : r0 && !r0.left ? normProf(r0, {}) : profileLocal();
  const d = { name: S.name, pr: p.pr, about: p.about, av: p.av, bn: p.bn, ac: p.ac };
  const preview = mkEl("div", { class: "pe-preview" });
  const draw = () => {
    const sv = d.srv || s0;
    preview.textContent = "";
    preview.append(mkEl("div", { class: "pe-label", text: "Preview" }), profileCardEl(sv, { uid: sv ? sv.me : ID.uid, name: d.name || "you", nick: d.nick && d.nick !== d.name ? d.nick : "", pr: d.pr, about: d.about, av: d.sav || d.av, bn: d.bn, ac: d.ac, cs: prefs.custom, you: true, st: myStatus() }));
  };
  const name = mkEl("input", { value: d.name, maxLength: 30, placeholder: "Your name", "aria-label": "Display name", oninput: () => { d.name = clean(name.value, 30); draw(); } });
  const pr = mkEl("input", { value: d.pr, maxLength: PRONOUNS_MAX, placeholder: "they/them", "aria-label": "Pronouns", oninput: () => { d.pr = clean(pr.value, PRONOUNS_MAX); draw(); } });
  const count = mkEl("span", { class: "pe-count" });
  const about = mkEl("textarea", { rows: 4, maxLength: ABOUT_MAX, placeholder: "A little about you", "aria-label": "About me", oninput: () => { d.about = normAbout(about.value); count.textContent = `${about.value.length}/${ABOUT_MAX}`; draw(); } });
  about.value = d.about; count.textContent = `${d.about.length}/${ABOUT_MAX}`;
  const imgRow = (label, key, crop) => imgPicker(d, key, label, crop, draw);
  const col = mkEl("input", { type: "color", value: d.ac || "#b7791f", disabled: !d.ac, "aria-label": "Accent color", oninput: () => { d.ac = col.value; draw(); } });
  const noCol = mkEl("input", { type: "checkbox", checked: !d.ac, onchange: () => { d.ac = noCol.checked ? null : col.value; col.disabled = noCol.checked; draw(); } });
  const err = mkEl("p", { class: "acc-err", hidden: true });
  const save = mkEl("button", { type: "submit", class: "primary", text: "Save", "data-fb": "profile-save" });
  // the "only in this server" part; the settings page can switch the server it is for
  const extrasBox = mkEl("div", { class: "pe-extras" });
  const fillExtras = (s) => {
    for (const k of ["srv", "sav", "savBlob"]) delete d[k];
    d.nick = "";
    extrasBox.textContent = "";
    const x = editProfileExtras(s, d, draw);
    if (x) extrasBox.append(x);
  };
  fillExtras(s0);
  let pickRow = null;
  if (pickServer && s0 && S.servers.size > 1) {
    const sel = mkEl("select", { onchange: () => { fillExtras(S.servers.get(sel.value)); draw(); } });
    for (const id of railOrder()) { const sv = S.servers.get(id); if (sv && sv.g) sel.append(mkEl("option", { value: id, text: sv.name })); }
    sel.value = s0.id;
    pickRow = mkEl("label", { class: "srv-field pe-pick" }, mkEl("span", { text: "Server nickname and picture: which server" }), sel);
  }
  const form = mkEl("form", { class: "pe-form", noValidate: true },
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Display name" }), name),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Pronouns" }), pr),
    imgRow("Profile picture", "av", { w: 256, h: 256, round: true, title: "Crop your profile picture" }),
    imgRow("Banner", "bn", { w: 600, h: 240, title: "Crop your banner" }),
    mkEl("div", { class: "srv-field" }, mkEl("span", { text: "Banner color (without a banner image)" }), mkEl("div", { class: "row" }, col, mkEl("label", { class: "check" }, noCol, " Default"))),
    mkEl("label", { class: "srv-field" }, mkEl("span", {}, "About me ", count), about),
    pickRow,
    extrasBox,
    err,
    mkEl("div", { class: "row end" }, onCancel && mkEl("button", { type: "button", class: "ghost", text: cancelText, onclick: onCancel }), save));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!d.name) { err.textContent = "Your name can't be empty."; err.hidden = false; return; }
    err.hidden = true;
    if (!(await withFeedback(save, () => saveProfile(d), { done: S.servers.size > 1 ? "Saved in all your servers" : "Saved", fail: "Not saved" }))) return;
    if (onSaved) setTimeout(onSaved, 700); // the check shows first (the settings page redraws, the dialog closes)
  };
  draw();
  return { el: mkEl("div", { class: "pe-grid" }, form, preview), focus: () => name.focus() };
}
// Upload… / Remove for one picture of a draft: d[key] becomes a blob: url (new), null (removed) or stays a ref
function imgPicker(d, key, label, crop, draw) {
  const rm = mkEl("button", { type: "button", class: "ghost", text: "Remove", hidden: !d[key], onclick: () => { d[key] = null; rm.hidden = true; draw(); } });
  const up = mkEl("button", { type: "button", text: "Upload…", onclick: async () => {
    const f = await pickImage();
    if (!f) return;
    up.disabled = true;
    const blob = await cropImage(f, crop);
    up.disabled = false;
    if (!blob) return;
    d[key] = URL.createObjectURL(blob); d[key + "Blob"] = blob; rm.hidden = false; draw();
  } });
  return mkEl("div", { class: "srv-field" }, mkEl("span", { text: label }), mkEl("div", { class: "row" }, up, rm));
}
// the "only in this server" part of Edit profile: a picture of its own and a nickname
function editProfileExtras(s, d, draw) {
  if (!s || !s.g) return null;
  d.srv = s; d.sav = normImg(store.json("hive-sav-" + s.id, null)); d.nick = nickOf(s, s.me);
  const nick = mkEl("input", { value: d.nick, maxLength: NICK_MAX, placeholder: d.name || "nickname", "aria-label": "Nickname in " + s.name, oninput: () => { d.nick = clean(nick.value, NICK_MAX); draw(); } });
  return mkEl("div", { class: "pe-server" },
    mkEl("h4", { text: "Only in " + s.name }),
    mkEl("p", { class: "muted small", text: "Shown instead of your name and picture in this server." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Nickname" }), nick),
    imgPicker(d, "sav", "Server picture", { w: 256, h: 256, round: true, title: "Crop your picture for " + s.name }, draw));
}
let justSavedProfile = null; // {at}: the editor shows this device's saved copy for a while after Save
// uploads new pictures (a blob: url in d means "new"), stores the profile and syncs every server
async function saveProfile(d) {
  const s = cur() || [...S.servers.values()][0] || null;
  const up = async (key) => {
    if (typeof d[key] !== "string") return d[key] || null;
    if (!s) throw new Error("Join or create a server first: pictures are stored with your servers.");
    return uploadImage(s, new Uint8Array(await d[key + "Blob"].arrayBuffer()), true);
  };
  const av = await up("av"), bn = await up("bn");
  store.set(PROFILE_KEY, JSON.stringify({ about: normAbout(d.about), pr: clean(d.pr, PRONOUNS_MAX), av, bn, ac: normColor(d.ac) }));
  justSavedProfile = { at: Date.now() };
  await saveProfileExtras(d);
  if (d.name && d.name !== S.name) setName(d.name); // re-syncs every server too
  else for (const sv of S.servers.values()) { sv.rosterTry = null; rosterSync(sv); }
  renderMe();
}
async function saveProfileExtras(d) {
  const s = d.srv;
  if (!s || !S.servers.has(s.id)) return;
  let sav = d.sav || null;
  if (typeof sav === "string") sav = await uploadImage(s, new Uint8Array(await d.savBlob.arrayBuffer()), true);
  if (sav) store.set("hive-sav-" + s.id, JSON.stringify(sav)); else store.del("hive-sav-" + s.id);
  if ((d.nick || "") !== nickOf(s, s.me)) await sendGov(s, { k: "nick", uid: s.me, nick: d.nick || "" });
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
  if (f.rid && (msg.fxRows ||= []).length < 400) msg.fxRows.push(f.rid); // its edit/reaction rows: a real delete takes them too
  if (f.k === "edit") {
    if (f.t == null || !mayEdit(msg, f)) return;
    if (!msg.editAt || f.at >= msg.editAt) { msg.t = f.t; msg.edited = true; msg.editAt = f.at; }
  } else if (f.k === "del") {
    if (mayDelete(msg, f)) msg.deleted = true;
  } else if (f.k === "react") {
    if (!f.e) return;
    // a signed reaction: they've seen this message (kept after they take it back; receipts and seen heads)
    if (f.v && f.on && f.s) { const at = Date.parse(f.at) || 0, o = (msg.rxBy ||= new Map()).get(f.s); if (!o || o.at < at) msg.rxBy.set(f.s, { at, n: f.n }); }
    if (!msg.reacts) msg.reacts = new Map();
    const who = msg.reacts.get(f.e) || new Map();
    if (f.on) who.set(f.s, f.n); else { who.delete(f.s); if (f.lme && !f.sec) who.delete(f.lme); }
    if (who.size) msg.reacts.set(f.e, who); else msg.reacts.delete(f.e);
  }
}

async function handleRowInner(s, row, live) {
  if (s.dm && !dmGateRow(s, row)) return; // a gated DM: rows that didn't come through hive_post (blocking in the database)
  if (row.room === s.metaRoom) {
    const id = String(row.id);
    if (s.metaSeen.has(id)) return;
    if (live && !s.ready) { s.metaHeld.push(row); return; } // live rows wait until the whole log is in
    s.metaSeen.add(id);
    const o = await openRow(s, s.metaRoom, row); // the layer from the iv: kx, or a server key version
    if (!o) return;
    if (o.locked != null) { if (o.locked !== "c") holdRow(s, row); return; } // a key I don't have (yet); channel keys never seal settings
    const m = o.p;
    // a key event may bring me a key: rows that were waiting for it go after this one
    let got = o.L === "x" && m && KEY_KINDS.has(m.k) ? await absorbKeys(s, m) : false;
    const ck = !!m && m.k === "chan-keys" && o.L !== "x"; // a private channel's key (channel features)
    if (ck && await absorbChanKeys(s, m)) got = true;
    await metaArrived(s, row, m, o.L);
    if (ck && await walkChanPrev(s)) got = true;
    if (got) await unlockRows(s);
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

  // protected servers: the knock room and the invites' lobbies
  if (row.room === s.knockRoom || s.lobbyRooms.has(row.room)) return lobbyRow(s, row);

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
  if (clearedId(s, chId, id)) { box.more = false; return; } // the channel was cleared after this row: nothing older to load either

  // plain channels only accept plain rows and encrypted channels only encrypted ones,
  // so nobody can slip readable junk into an encrypted channel with just the public key
  let p, L = "plain", cv = 0;
  if (c.plain) {
    if (row.iv !== PLAIN_IV) return;
    try { p = JSON.parse(row.ct); } catch { return; }
  } else {
    if (row.iv === PLAIN_IV) return;
    const o = await openRow(s, row.room, row, chId);
    if (!o) return;
    if (o.locked != null) { ckHold(s, row, chId, box); return; } // sealed with a key I don't have (yet)
    p = o.p; L = o.L; cv = o.cv;
  }
  if (!p || typeof p !== "object") return;
  if (!rowAllowed(s, row, L, chId, cv)) return; // protected: not through the gate, or sealed with an old key
  const gate = await gateEvent(s, row, p, chId); // signature + permission as of this row; null: ignore it
  if (!gate) return;
  const kind = p.k || "msg";
  if (s.dm && !dmRowOk(s, p, live, kind)) return; // DMs: blocked people, only the two of us
  const viewing = S.current === s.id && s.current === chId;
  // disappearing: gone already (or about a message that is) → as if it never came
  const exp = rowExp(s, row, p, chId, null);
  if (expGoneOnArrival(s, id, kind, p, exp)) return;
  if (kind !== "msg" && clearedId(s, chId, p.ref)) return; // a pin, reaction, edit or thread of a cleared message

  if (kind === "msg") {
    const files = cleanFiles(p.f, c.plain, s.id);
    const t = typeof p.t === "string" ? p.t.slice(0, MAX_LEN) : "";
    if (!t.trim() && !files.length) return;
    if (chanOf(authAt(s, Number(row.id)), chId)?.type === "media" && !files.some((f) => isImage(f) || isVideo(f))) return; // media channel: a picture or video, or nothing
    const msg = {
      id, at: row.created_at, s: String(p.s || ""), n: clean(p.n, 30) || "someone",
      t, files, re: p.re ? String(p.re) : null, edited: false, deleted: false, reacts: null,
      es: PACK_KEYS.has(p.es) ? p.es : null, // sender's emoji style; edits keep it
      sl: p.sl === true, // sent with /silent: no notification or sound for anyone
      im: p.im === true && p.sl !== true, // sent with /important: the only thing that gets through mute
      exp, rex: expField(p.rex), // when it disappears (0: never); when the message it replies to does
      exp0: exp, vo: voAt(s, Number(row.id)), vch: chId, // view-once mode as of its row (exp0: before "seen" shortened it)
    };
    expTrack(msg.exp); expTrack(msg.rex);
    govMsg(s, msg, gate);
    if (gate.ok && gate.sec && slowDrop(s, box, row, msg.s, chId, false)) { if (box.local && box.local.has(p.cn)) dropLocal(s, box.local.get(p.cn)); return; } // too soon for the slowmode
    msgExtras(s, msg, p, live); // poll, forwarded-from
    if (adoptLocal(s, box, msg, p.cn)) { voArrived(s, box, id, null, viewing && !box.batch); return; } // my own message that was already showing as "sending"
    insertSorted(box.rows, msg);
    box.byId.set(id, msg);
    const fx = box.pendingFx.get(id);
    if (fx) { box.pendingFx.delete(id); for (const f of fx) applyFx(msg, f); }
    voArrived(s, box, id, null, false); // view-once: seen rows that came first (an older page loaded later)

    const mine = msg.s === s.me;
    if (viewing && !box.batch) renderMessage(s, chId, msg);
    if (live && !mine && canSee(s, chId)) { // a channel I can't see: no unread, mention or notification
      queueAck(s, msg.id, "delivered");
      s.typing.delete(msg.s);
      renderTyping();
      if (!viewing || away()) {
        s.unread.set(chId, (s.unread.get(chId) || 0) + 1);
        renderRail(); if (S.current === s.id) renderSide();
        updateTitle();
        if (mentionsMe(msg.t, msg.ev, s) || keywordHit(msg.t)) countMention(s, chId); // for the quick switcher's @ marker
        // /silent or a silent channel: never; /important or an important channel: always; else unless muted
        if (shouldNotify(s, chId, msg)) alertFor(s, chId, msg);
      } else if (viewing) markSeen(s, chId);
      if (viewing && !box.batch) bumpJump();
    }
    return;
  }

  if (kind === "thread" || kind === "thread-name" || kind === "thread-state" || kind === "thread-tags") {
    await threadEvent(s, chId, p, row, viewing && !box.batch);
    return;
  }

  if (kind === "vote") { if (gate.ok) fxNote(box, p.s, id, p.n); if (onVote(box, row, p) && viewing && !box.batch) scheduleRender(); return; } // poll votes

  if (kind === "seen") { if (gate.ok) voSeenRow(s, box, row, p, null); return; } // view-once: signed only

  if (kind === "pin") {
    const ref = String(p.ref || "");
    if (!ref) return;
    if (p.on === false) box.pins.delete(ref);
    else { box.pins.set(ref, { id: ref, n: clean(p.pn, 30) || "someone", t: typeof p.pt === "string" ? p.pt.slice(0, 300) : "", at: typeof p.pat === "string" ? p.pat : row.created_at, by: clean(p.n, 30), exp, rid: id }); expTrack(exp); }
    if (viewing && !box.batch) { scheduleRender(); renderHead(); }
    return;
  }

  if (kind === "edit" || kind === "del" || kind === "react") {
    const f = {
      k: kind, s: String(p.s || ""), n: clean(p.n, 30) || "someone", at: row.created_at, rid: id,
      t: typeof p.t === "string" && p.t.trim() ? p.t.slice(0, MAX_LEN) : null,
      e: oneEmoji(p.e), on: p.on !== false,
    };
    govFx(f, gate, p);
    if (f.v) fxNote(box, f.s, id, f.n); // receipts: their app had this channel/thread up to this row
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
  const nick = nickOf(s, s && s.me);
  return [S.name, nick].some((n) => n && new RegExp("(^|[^\\w@])@" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", "iu").test(t));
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
    ackLoaded(s, box, chId); // receipts: live rows are acked as they come, these came from the history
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
// The first read (addServer) takes every row first and finds my keys in them (protected servers), so
// the replay doesn't have to wait for a key that sits in a later row.
async function readMeta(s, live) {
  let last = s.metaLastId || 0, capped = false;
  if (!live && !s.ready) {
    const all = [];
    capped = true;
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await s.conn.history(s.metaRoom, { afterId: last });
      for (const r of rows) { last = Math.max(last, Number(r.id)); all.push(r); }
      if (rows.length < PAGE) { capped = false; break; }
    }
    await keyPrepass(s, all);
    await enqueue(s, async () => { for (const r of all) { try { await handleRow(s, r, false); } catch (e) { console.error(e); } } });
  } else ({ last, capped } = await readForward(s, s.metaRoom, s.metaLastId, live));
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
  if (s.g.prot) lobbyCatchUp(s).then(() => protSoon(s)); // join requests and knocks from while I was away
}

// ---------- presence + typing ----------
async function trackMe(s) {
  if (myStatus() === "invisible") { if (s.conn.untrack) s.conn.untrack(); return; } // not in presence at all
  const sl = await sealLive(s, "presence:" + s.id, { n: S.name || "someone", s: s.me, ...presenceExtra() });
  if (!sl) { if (s.conn.untrack) s.conn.untrack(); return; } // protected and I don't have its key
  s.conn.track(sl.iv, sl.ct);
}
async function onPresence(s, list) {
  s.lastPresence = list; // to redraw after my own status changes
  const out = [], seen = new Set();
  const invisible = myStatus() === "invisible";
  for (const p of list) {
    try {
      const m = await unsealLive(s, "presence:" + s.id, p.iv, p.ct);
      if (seen.has(m.s) || (invisible && m.s === s.me)) continue;
      seen.add(m.s);
      out.push({ s: m.s, n: clean(m.n, 30) || "someone", ...presenceOf(m) });
    } catch {}
  }
  out.sort((a, b) => (a.idle - b.idle) || a.n.localeCompare(b.n));
  if (invisible) out.push({ s: s.me, n: S.name || "someone", st: "invisible", idle: false, cs: prefs.custom }); // only I see me
  const had = new Set((s.members || []).map((x) => x.s));
  if (out.some((x) => x.s !== s.me && !had.has(x.s))) seenReack(s); // someone came online: how far I've read (seen heads)
  s.members = out;
  if (S.current === s.id) renderMembers();
  if (s.dm) homeSoon(); // friends' online dots
}
async function onTyping(s, p) {
  let m;
  try { m = await unsealLive(s, "typing:" + s.id, p.iv, p.ct); } catch { return; }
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
  const sl = await sealLive(s, "typing:" + s.id, { n: S.name, s: s.me, c: s.current });
  if (sl) s.conn.typing(sl.iv, sl.ct);
}

// ---------- notifications ----------
function away() { return document.hidden || !document.hasFocus(); }
function totalUnread() {
  let n = 0;
  for (const s of S.servers.values()) { if (s.dm && !dmShown(s)) continue; for (const v of s.unread.values()) n += v; }
  return n;
}
function updateTitle() {
  const n = totalUnread();
  const s = cur();
  const base = s && s.dm ? (s.dm.kind === "dm" ? "@" : "") + dmTitle(s) : s && s.current && s.channels.get(s.current) ? `#${s.channels.get(s.current).name} · ${s.name}` : S.home ? "Friends" : "Hive";
  document.title = (n ? `(${n}) ` : "") + base;
}
// t: the thread the message is in (null for a channel message)
// One alert (popup + sound) per channel/thread per 15 s: a burst of messages from someone typing
// in pieces gives one ding, not five. Later messages in the burst still update the popup quietly.
const ALERT_COOLDOWN = 15000;
const lastAlert = new Map(); // tag -> time of the last loud alert
const alertTag = (chId, t) => (t ? "hive-t-" + t.id : "hive-" + chId);
function alertDue(tag) {
  const now = Date.now();
  if (now - (lastAlert.get(tag) || 0) < ALERT_COOLDOWN) return false;
  lastAlert.set(tag, now);
  return true;
}
// shouldNotify said yes: show the popup and play our own sound (never the system one)
function alertFor(s, chId, msg, t = null) {
  const loud = alertDue(alertTag(chId, t));
  notify(s, chId, msg, t, loud);
  if (loud) ding();
}
async function notify(s, chId, msg, t = null, loud = true) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const c = s.channels.get(chId);
  const title = s.dm ? dmNotifyTitle(s, msg, t) : t ? `${msg.n} · 🧵 ${t.name} in #${c ? c.name : "?"} (${s.name})` : `${msg.n} · #${c ? c.name : "?"} (${s.name})`;
  const opts = {
    body: snippet(msg, 180),
    // silent: Windows/macOS don't play their own sound; Hive plays its chosen one (ding)
    tag: alertTag(chId, t), renotify: loud, silent: true, icon: "icon-192.png",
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
    if (!plain && (typeof f.iv !== "string" || f.iv.length > 40)) continue; // (e<n>: in front in protected servers)
    out.push({
      p: f.p, iv: plain ? null : f.iv, name: clean(f.name, 120) || "file",
      type: typeof f.type === "string" ? f.type.slice(0, 100).toLowerCase() : "application/octet-stream",
      size: Number.isFinite(f.size) ? f.size : 0,
      w: Number.isFinite(f.w) && f.w > 0 ? Math.min(f.w, 20000) : 0, h: Number.isFinite(f.h) && f.h > 0 ? Math.min(f.h, 20000) : 0,
    });
  }
  return out;
}

// a protected server's files: sealed with the server key of the moment, its version in front of the iv
// (in a private channel with its own key: that key, "c<version>.<channel id>:" in front)
async function encryptFile(s, path, bytes, chId = null) {
  const cl = chId ? chanLayer(s, chId) : null;
  const e = gated(s) ? curEpoch(s) : 0, key = cl ? await ckKey(s, cl.c, cl.kid) : await epochKey(s, e);
  if (!key) throw new Error(cl ? "You don't have this private channel's key yet" : "You don't have this server's current key");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("file:" + path) }, key, bytes);
  return { iv: (cl ? "c" + cl.v + "." + cl.c + ":" : e ? "e" + e + ":" : "") + b64u(iv), data: new Uint8Array(ct) };
}
async function decryptFile(s, path, ivStr, bytes) {
  const l = layerOf(ivStr), key = l.L === "x" ? null : l.L === "c" ? await ckVerKey(s, l.ch, l.cv) : await epochKey(s, l.L);
  if (!key) throw new Error("no key for this file");
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(l.iv), additionalData: enc.encode("file:" + path) }, key, bytes));
}
const fileCache = new Map(); // path -> Promise<blob url>
function fileUrl(s, f) {
  if (!fileCache.has(f.p)) {
    const job = (async () => {
      const bytes = await s.conn.download(f.p);
      const plain = f.iv
        ? await decryptFile(s, f.p, f.iv, bytes)
        : bytes;
      return URL.createObjectURL(new Blob([plain], { type: isImage(f) || isVideo(f) ? f.type : "application/octet-stream" }));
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
    } else if (isVideo(f)) {
      wrap.append(videoFile(s, f)); // click to decrypt and play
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
function closeViewer() { const v = $("viewer"); if (v) motion.out(v); }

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
      const { iv, data } = await encryptFile(s, path, bytes, c.id);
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
  const chId = s.current;
  await withFeedback(null, async () => {
    await sendEvent(s, chId, { k: "pin", ref: m.id, on, pn: m.n, pt: snippet(m, 300), pat: m.at });
    if (boxFor(s, chId).pins.has(m.id) !== on) throw quietError("you need Manage messages here");
  }, { done: on ? "Pinned" : "Unpinned", fail: on ? "Not pinned" : "Not unpinned" });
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

// the 🔎 button: server-wide search with filters (openSearchPanel, messaging extras)
async function searchFlow() {
  openSearchPanel();
}

// ---------- sound, theme, settings ----------
let audio = null;
// Notification sounds: a few built-in ones drawn with WebAudio, or your own file (kept in this browser).
// note = [frequency Hz, start s, length s]; wave = oscillator type
const SOUNDS = {
  chime:  { label: "Hive chime", wave: "sine", notes: [[880, 0, 0.09], [1320, 0.08, 0.18]] },
  pop:    { label: "Pop", wave: "triangle", notes: [[620, 0, 0.06], [940, 0.03, 0.07]] },
  drop:   { label: "Honey drop", wave: "sine", notes: [[1400, 0, 0.05], [700, 0.04, 0.22]] },
  bell:   { label: "Soft bell", wave: "sine", notes: [[660, 0, 0.5], [990, 0, 0.35], [1320, 0, 0.2]] },
  buzz:   { label: "Bee buzz", wave: "sawtooth", notes: [[220, 0, 0.12], [233, 0.13, 0.12]] },
  custom: { label: "My own sound…" },
};
const soundPref = {
  get name() { const n = store.get("hive-sound-name"); return SOUNDS[n] ? n : "chime"; },
  get vol() { const v = Number(store.get("hive-sound-vol")); return Number.isFinite(v) && v >= 0 && v <= 1 && store.get("hive-sound-vol") !== null ? v : 0.6; },
};
let customBuf = null, customBufSrc = null;
async function customBuffer() {
  const src = store.get("hive-sound-custom");
  if (!src || !audio) return null;
  if (customBufSrc === src && customBuf) return customBuf;
  const bytes = Uint8Array.from(atob(src.slice(src.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  customBuf = await audio.decodeAudioData(bytes.buffer);
  customBufSrc = src;
  return customBuf;
}
// which: play this sound instead of the chosen one (the ▶ previews in settings)
async function ding(force, which) {
  if ((!S.sound && !force) || !audio || audio.state !== "running") return;
  const name = SOUNDS[which] ? which : soundPref.name, vol = soundPref.vol;
  try {
    const out = audio.createGain();
    out.gain.value = vol;
    out.connect(audio.destination);
    if (name === "custom") {
      const buf = await customBuffer();
      if (!buf) return;
      const src = audio.createBufferSource();
      src.buffer = buf;
      src.connect(out);
      src.start();
      src.stop(audio.currentTime + Math.min(buf.duration, 3)); // a notification, not a song
      return;
    }
    const def = SOUNDS[name], t0 = audio.currentTime;
    for (const [f, at, len] of def.notes) {
      const o = audio.createOscillator(), g = audio.createGain(), t = t0 + at;
      o.type = def.wave;
      o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(def.wave === "sawtooth" ? 0.05 : 0.2, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g).connect(out);
      o.start(t); o.stop(t + len + 0.02);
    }
  } catch (e) { console.error(e); }
}
// the setters behind the sound menu and Settings → Sounds
function previewSound(k) { unlockAudio(); setTimeout(() => ding(true, k), 50); }
function setSoundOn(on) {
  S.sound = on; store.set("hive-sound", on ? "1" : "0"); unlockAudio();
  if (on) setTimeout(() => ding(), 50);
  toast(on ? "Sound on" : "Sound off");
}
// false when it's "custom" without an uploaded sound (then upload one first)
function setSoundName(k) {
  if (!SOUNDS[k] || (k === "custom" && !store.get("hive-sound-custom"))) return false;
  store.set("hive-sound-name", k); previewSound(k);
  toast("Notification sound: " + SOUNDS[k].label.replace("…", ""));
  return true;
}
function setSoundVol(v) { store.set("hive-sound-vol", String(Math.min(1, Math.max(0, v)))); previewSound(); }
function soundMenu(x, y) {
  const name = soundPref.name, vol = Math.round(soundPref.vol * 100);
  const pick = (k) => () => { if (!setSoundName(k)) uploadSound(); };
  openMenu(x, y, [
    { title: "Notification sound" },
    { label: S.sound ? "Sounds on" : "Sounds off", icon: S.sound ? "🔊" : "🔈", run: () => setSoundOn(!S.sound) },
    "-",
    ...Object.entries(SOUNDS).map(([k, d]) => ({ label: (name === k ? "✓ " : "   ") + d.label, icon: k === "custom" ? "📁" : "♪", run: pick(k) })),
    store.get("hive-sound-custom") && { label: "Upload a different sound…", icon: "⤒", run: uploadSound },
    "-",
    { title: `Volume ${vol}%` },
    ...[25, 50, 75, 100].map((v) => ({ label: (vol === v ? "✓ " : "   ") + v + "%", icon: "", run: () => setSoundVol(v / 100) })),
    { label: "Play it", icon: "▶", run: () => previewSound() },
  ]);
}
// your own sound: a short audio file (mp3/ogg/wav, max 400 KB), kept in this browser only.
// after: called once it is set
function uploadSound(after) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "audio/*";
  inp.onchange = () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    if (f.size > 400 * 1024) return toast("Pick a sound under 400 KB (a short clip)");
    const rd = new FileReader();
    rd.onload = async () => {
      unlockAudio();
      try {
        const bytes = Uint8Array.from(atob(String(rd.result).split(",")[1]), (c) => c.charCodeAt(0));
        await audio.decodeAudioData(bytes.buffer.slice(0)); // make sure the browser can play it
      } catch { return toast("That file isn't a sound this browser can play"); }
      store.set("hive-sound-custom", String(rd.result));
      if (store.get("hive-sound-custom") !== String(rd.result)) return toast("Not saved: this browser's storage is full. Try a shorter sound");
      store.set("hive-sound-name", "custom");
      customBuf = null;
      toast("Your sound is set (kept in this browser only)");
      setTimeout(() => ding(true), 50);
      if (after) after();
    };
    rd.readAsDataURL(f);
  };
  inp.click();
}
// browsers only allow sound after the first click, so set it up then
function unlockAudio() {
  try { if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === "suspended") audio.resume(); } catch {}
}
// themes and backgrounds live in theme.js (HiveTheme), which already applied them before first paint
function applyTheme() { HiveTheme.apply(S.theme, prefs.themes, prefs.bg); }
// v: "system", a preset key or "c:" + a custom theme's id
function setTheme(v) {
  if (!HiveTheme.known(v, prefs.themes)) return;
  S.theme = v; store.set("hive-theme", v); applyTheme();
}
const themeName = (id) => HiveTheme.resolve(id, prefs.themes).name;
function setEmojiStyle(k) {
  if (!PACK_KEYS.has(k)) return;
  S.emoji = k; store.set("hive-emoji", k); renderLog({ keep: true });
}
function setEmojiMine(on) {
  S.emojiMine = on;
  store.set("hive-emoji-mode", on ? "mine" : "sender");
  renderLog({ keep: true });
  toast(on ? "Showing all emoji in your style" : "Showing emoji as each sender chose");
}
function settingsMenu(x, y) {
  const notif = "Notification" in window ? Notification.permission : "none";
  const th = (v, label) => ({ label: (S.theme === v ? "✓ " : "   ") + label, icon: v === "dark" ? "🌙" : v === "light" ? "☀️" : "🖥", run: () => setTheme(v) });
  openMenu(x, y, [
    { title: S.name || "You" },
    { label: "All settings… (Ctrl+,)", icon: "⚙", run: () => openUserSettings() },
    { label: "Edit profile…", icon: "👤", run: editProfileDialog },
    { label: "Change my name", icon: "✎", run: editName },
    "-",
    { title: "Theme" },
    th("system", "Match my system"), th("dark", "Dark"), th("light", "Light"),
    !["system", "dark", "light"].includes(S.theme) && { label: "✓ " + themeName(S.theme), icon: "🎨", run: () => openUserSettings("appearance") },
    { label: "   More themes and backgrounds…", icon: "🖼", run: () => openUserSettings("appearance") },
    "-",
    { title: "Emoji style" },
    ...Object.entries(EMOJI_PACKS).map(([k, p]) => ({
      label: (S.emoji === k ? "✓ " : "   ") + p.label, icon: k === "apple" ? "🍏" : k === "twitter" ? "🎮" : "🙂",
      run: () => { setEmojiStyle(k); toast("Emoji style: " + p.label); },
    })),
    { title: "Other people's emoji" },
    { label: (S.emojiMine ? "   " : "✓ ") + "Show emoji as each sender chose", icon: "👥", run: () => setEmojiMine(false) },
    { label: (S.emojiMine ? "✓ " : "   ") + "Always use my emoji style", icon: "🙋", run: () => setEmojiMine(true) },
    "-",
    { label: `Notification sound: ${S.sound ? SOUNDS[soundPref.name].label.replace("…", "") : "off"}…`, icon: S.sound ? "🔊" : "🔈", run: () => setTimeout(() => soundMenu(x, y), 0) },
    { label: notif === "granted" ? "Notifications: on" : notif === "denied" ? "Notifications: blocked" : "Turn on notifications", icon: notif === "granted" ? "🔔" : "🔕", run: askNotify },
    ...comfortMenuItems(),
    S.installPrompt && { label: "Install as an app", icon: "⤓", run: () => $("install").click() },
    ...accountMenuItems(),
  ]);
}

// ---------- @mention autocomplete ----------
const mention = { list: [], sel: 0, start: -1 };
function mentionCandidates(q) {
  const s = cur();
  if (!s) return [];
  // {n: what gets typed (nickname, else name), uid} from who's online, the roster and recent authors
  const names = new Map();
  const add = (n, uid) => { if (n && !names.has(n.toLowerCase()) && uid !== s.me) names.set(n.toLowerCase(), { n, uid: UID_RE.test(uid || "") ? uid : null }); };
  for (const m of s.members) add(dispName(s, m.s, m.n), m.s);
  for (const r of s.g ? s.g.roster.values() : []) if (!r.left) add(dispName(s, r.uid, r.name), r.uid);
  const box = s.current ? boxFor(s, s.current) : null;
  if (box) for (let i = box.rows.length - 1; i >= 0 && names.size < 80; i--) { const m = box.rows[i]; add(m.v ? dispName(s, m.s, m.n) : m.n, m.v ? m.s : null); }
  names.delete((S.name || "").toLowerCase());
  const ql = q.toLowerCase();
  return [...names.values()].filter((x) => x.n.toLowerCase().startsWith(ql)).slice(0, 8);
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
  mention.list.forEach(({ n, uid }, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mention-item" + (i === mention.sel ? " sel" : "");
    b.append(memberAvatar(n, uid || n, "avatar xs", cur()), mkEl("span", { text: "@" + n }));
    b.onmousedown = (e) => { e.preventDefault(); mention.sel = i; acceptMention(); };
    pop.append(b);
  });
  pop.hidden = false;
}
function acceptMention() {
  const ta = $("text");
  const n = (mention.list[mention.sel] || {}).n;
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
  homeRailBtn(); // the Home button (friends and direct messages)
  // servers in folders are drawn by folderEl (comfort section); railLayout keeps S.order's order
  const button = (id) => {
    const s = S.servers.get(id);
    const b = document.createElement("button");
    b.className = "rail-btn" + (id === S.current ? " active" : "") + (muted.server(id) ? " muted-srv" : "");
    b.title = s.name;
    b.dataset.server = id;
    b.setAttribute("aria-label", s.name);
    b.textContent = initials(s.name);
    if (s.g && s.g.profile.icon) paintImg(b, s, s.g.profile.icon);
    const unread = unreadOf(s);
    if (id === S.current || unread) { const pip = document.createElement("span"); pip.className = "pip"; b.prepend(pip); }
    if (unread) { const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = unread > 99 ? "99+" : unread; b.append(bd); }
    b.onclick = () => { if (Date.now() - railDragEndedAt > 300) openServer(id); };
    return b;
  };
  for (const it of railLayout()) list.append(it.f ? folderEl(it.f, it.ids, button) : button(it.id));
  // protected servers I asked to join, waiting for someone to let me in
  for (const j of pendingJoins()) {
    const b = mkEl("button", { class: "rail-btn pending-join", title: `Waiting to join ${j.n}`, "aria-label": `Waiting to join ${j.n}`, text: initials(j.n), onclick: () => joinDialog(j) });
    b.append(mkEl("span", { class: "badge wait", text: "⏳" }));
    list.append(b);
  }
}

function renderSide() {
  if (homeSide()) return; // Home: the DM list (friends and direct messages)
  const s = cur();
  $("serverName").textContent = s ? s.name : "No server";
  renderServerBanner(s);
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
  const h = document.createElement("span"); h.className = "hash"; h.textContent = chanIcon(s, c);
  const n = document.createElement("span"); n.className = "name"; n.textContent = c.name;
  li.append(h, n);
  if (s.g && chanPrivate(s.g, chId)) li.append(mkEl("span", { class: "ch-lock", text: "🔒", title: s.g.prot && !c.plain ? "Private channel" : "Private channel (hidden, not secret: protect the server to make it truly private)" }));
  if (s.g && (chanOf(s.g, chId) || {}).nsfw) li.append(mkEl("span", { class: "ch-lock", text: "🔞", title: "Age-restricted" }));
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
  const groups = sideGroups(s, true);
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
    if (from !== to) await sendGov(s, { k: "channel-category", id: chId, cat: to });
    if (orderChanged) await sendGov(s, { k: "order", ids });
  } catch (e) {
    if (!e.quiet) console.error(e);
    toast(fbText(e, "Not moved"));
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
  try { await sendGov(s, { k: "category-order", ids }); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Not moved")); s.catPref = prev; sortCats(s); if (S.current === s.id) renderSide(); }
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
  $("chanIcon").textContent = c ? chanIcon(s, c) : "#";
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
  if (c) $("text").placeholder = `Message ${chanIcon(s, c)}${c.name}${c.plain ? " (not encrypted)" : ""}`;
  renderHeadExtras(s, c);
  renderGovHead(s, c);
  homeHead(s, c); // Home: the friends page, a DM's name (friends and direct messages)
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
  if (c && nsfwBlocked(s, c)) return renderNsfwGate(s, c, log); // age-restricted, not clicked through yet (channel features)
  if (c && isPostChan(s, c.id)) return renderPosts(s, c, log, box, keep ? prevTop : 0); // forum / media channel (channel features)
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
    if (c && s.dm) dmIntro(s, h, p);
    else if (c) {
      h.textContent = `Welcome to ${chanIcon(s, c)}${c.name}`;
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
  // "Alice turned on disappearing messages: 1 day" lines go between the messages, by time
  const notes = ttlNotes(s, s.current, box);
  let ni = 0;
  for (const m of box.rows) {
    while (ni < notes.length && Date.parse(notes[ni].at) <= Date.parse(m.at)) appendTtlNote(s, log, notes[ni++]);
    appendMessage(s, box, m);
  }
  while (ni < notes.length) appendTtlNote(s, log, notes[ni++]);
  seenDraw(s, box, log, false); // who has read how far
  if (!keep || atBottom) log.scrollTop = log.scrollHeight;
  else log.scrollTop = prevTop;
}

// --- tiny safe formatter: **bold** *italic* ~~strike~~ ||spoiler|| `code` ```blocks``` > quotes, links, @mentions,
// [masked links](https://…); line blocks (fillLines): # / ## / ### headers, -# subtext, - * 1. lists
const INLINE_RE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\|\|[^|\n]+\|\|)|(\*[^*\s][^*\n]*\*)|(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|(@[^\s@]{1,30})|(\[([^\[\]\n]{1,200})\]\((https?:\/\/[^\s<>"'()]{1,2000})\))/g;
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
    else if (m[6]) {
      node = msgChip(tok) || inviteCard(tok); // a Hive message link: "jump to message" chip; an invite: a card
      if (!node) { node = document.createElement("a"); node.href = tok; node.textContent = tok; node.target = "_blank"; node.rel = "noopener noreferrer"; }
    }
    else if (m[7]) { node = document.createElement("span"); node.className = "at"; node.textContent = tok; }
    else node = maskedLink(m[9], m[10]) || tok;
    el.append(node);
    i = m.index + tok.length;
  }
  if (i < text.length) el.append(text.slice(i));
}
// [label](https://…): only http(s); the real address shows on hover, and a label that looks like a
// different address gets the real host next to it, so "[bank.com](https://evil.example)" can't fool anyone
function maskedLink(label, href) {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const a = document.createElement("a");
  a.href = u.href; a.target = "_blank"; a.rel = "noopener noreferrer"; a.className = "masked";
  a.textContent = label; a.title = u.href;
  const looks = label.match(/(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[\/:?#]|$)/i);
  if (looks && looks[1].toLowerCase().replace(/^www\./, "") !== u.hostname.toLowerCase().replace(/^www\./, "")) {
    const h = document.createElement("span"); h.className = "masked-host"; h.textContent = " (" + u.hostname + ")";
    a.append(h);
  }
  return a;
}
const MD_HEAD = /^(#{1,3})\s+(\S.*)$/;
const MD_SUB = /^-#\s+(\S.*)$/;
const MD_UL = /^(\s*)[-*]\s+(\S.*)$/;
const MD_OL = /^(\s*)(\d{1,9})[.)]\s+(\S.*)$/;
function fillLines(el, text) {
  const lines = text.split("\n");
  let buf = "", list = null; // list: {el, ordered} while consecutive list lines come in
  const flush = () => { if (buf) { fillInline(el, buf); buf = ""; } };
  const block = (tag, cls, content) => { flush(); list = null; const d = document.createElement(tag); d.className = cls; fillInline(d, content); el.append(d); };
  lines.forEach((line, i) => {
    let m;
    if (/^>\s?/.test(line)) block("div", "quote", line.replace(/^>\s?/, ""));
    else if ((m = line.match(MD_SUB))) block("div", "md-sub", m[1]);
    else if ((m = line.match(MD_HEAD))) block("div", "md-h md-h" + m[1].length, m[2]);
    else if ((m = line.match(MD_UL) || line.match(MD_OL))) {
      flush();
      const ordered = m.length === 4;
      if (!list || list.ordered !== ordered) {
        list = { el: document.createElement(ordered ? "ol" : "ul"), ordered };
        list.el.className = "md-list";
        if (ordered && Number(m[2]) !== 1) list.el.start = Math.min(Number(m[2]), 1e9);
        el.append(list.el);
      }
      const li = document.createElement("li");
      if (m[1].replace(/\t/g, "  ").length >= 2) li.className = "md-in"; // indented: one level deeper
      fillInline(li, ordered ? m[3] : m[2]);
      list.el.append(li);
    } else { list = null; buf += line + (i < lines.length - 1 ? "\n" : ""); }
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

// prefs.clock: "auto" (the browser's own format), "24" or "12"
const fmtTime = (d) => d.toLocaleTimeString([], prefs.clock === "12" ? { hour: "numeric", minute: "2-digit", hour12: true }
  : { hour: "2-digit", minute: "2-digit", ...(prefs.clock === "24" ? { hour12: false } : {}) });
// the narrow one next to grouped messages: no AM/PM (the group's first message has it)
const fmtShort = (d) => (prefs.clock === "12" ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true }).replace(/\s*[ap]\.?\s?m\.?$/i, "")
  : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }));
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
  // signed sender whose roster entry says bot:true (the MCP server and claude-channel post that):
  // tagged in any channel; the signature proves it's the same identity, the flag itself is self-declared
  const r = m.v && s.g && s.g.roster ? s.g.roster.get(m.s) : null;
  if (r && r.bot) return true;
  // old unsigned bot posts in plaintext Claude channels
  const c = s.channels.get(s.current);
  return !!(c && c.plain) && !m.v && (m.s === "claude" || m.s.startsWith("claude-"));
}

// logEl: the thread panel's log for thread messages (m.th set), else the channel log
function appendMessage(s, box, m, logEl) {
  if (m.deleted) return;
  if (m.exp && m.exp <= nowSrv() && !m.local) return; // disappeared a moment ago (expPurge takes it out right after)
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
    // signed: the sender's picture and nickname/name in this server; unsigned: only what the row says
    const signed = m.v || m.local;
    const av = signed ? memberAvatar(dispName(s, m.s, m.n), m.s, "avatar", s) : mkEl("div", { class: "avatar", text: initials(m.n) });
    if (!signed) av.style.background = colorFor(m.s);
    if (m.v) { av.classList.add("clickable"); av.onclick = (e) => { e.stopPropagation(); openProfile(s, m.s, m.n, av); }; }
    gutter.append(av);
  }
  if (m.re) {
    const orig = box.byId.get(m.re);
    const rl = document.createElement("div"); rl.className = "reply-line";
    const b = document.createElement("b"); b.textContent = orig && !orig.deleted ? orig.n : "";
    const sp = document.createElement("span");
    sp.textContent = !orig ? (replyGone(s, { id: m.re, x: m.rex }) ? "⏱ message disappeared" : clearedId(s, m.vch, m.re) ? "cleared message" : "an older message") : orig.deleted ? "deleted message" : snippet(orig, 120);
    if (orig && !orig.deleted) { sp.dataset.es = msgPack(orig); emojify(sp, sp.dataset.es); }
    rl.append(b, sp);
    rl.onclick = () => jumpTo(m.re, log);
    body.append(rl);
  }
  if (!cont) {
    const meta = document.createElement("div"); meta.className = "meta";
    const who = document.createElement("span"); who.className = "who"; who.textContent = m.v || m.local ? dispName(s, m.s, m.n) : m.n;
    who.onclick = (e) => { if (m.v && UID_RE.test(m.s)) openProfile(s, m.s, m.n, who); else insertMention(m.n, !!m.th); e.stopPropagation(); };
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
    if (!mine && highlightKeywords(text)) row.classList.add("keyword");
    text.dataset.es = msgPack(m);   // the message itself: sender's emoji style
    emojify(text, text.dataset.es, true);
    if (m.t && m.t.length <= 60 && ONLY_EMOJI.test(m.t) && EMOJI_TEST.test(m.t)) text.classList.add("jumbo");
    if (m.edited) { const e = document.createElement("span"); e.className = "edited"; e.textContent = "(edited)"; text.append(e); }
    if (pinned) { const e = document.createElement("span"); e.className = "edited"; e.textContent = "📌"; e.title = "Pinned"; e.dataset.es = S.emoji; emojify(e); text.append(e); }
    if (m.sl) { const e = document.createElement("span"); e.className = "edited silent-tag"; e.textContent = "🔕 silent"; e.title = "Sent silently: nobody got a notification"; e.dataset.es = S.emoji; emojify(e); text.append(e); }
    if (m.im) { const e = document.createElement("span"); e.className = "edited important-tag"; e.textContent = "❗ important"; e.title = "Important: notifies everyone, even if they muted this"; e.dataset.es = S.emoji; emojify(e); text.append(e); }
    body.append(text);
  }
  if (m.exp) (text || body).append(expTag(m.exp)); // ⏱ and how long it has left
  if (m.t) renderGifs(m, body, text);
  if (m.files && m.files.length) renderFiles(s, m, body);
  renderMsgExtras(s, box, m, body, text, log); // forwarded header, poll, video embeds

  if (m.reacts && m.reacts.size) {
    const rx = document.createElement("div"); rx.className = "reacts";
    for (const [e, who] of m.reacts) {
      const b = document.createElement("button");
      b.className = "react" + (who.has(s.me) ? " on" : "");
      b.title = [...who.values()].join(", ");
      b.dataset.e = e; b.dataset.who = b.title; // the hover adds :name: (emojiHover)
      const em = document.createElement("span"); em.textContent = e;
      const n = document.createElement("span"); n.className = "n"; n.textContent = who.size;
      b.append(em, n);
      b.onclick = () => react(s, m, e);
      rx.append(b);
    }
    body.append(rx);
  }
  if (m.vo && !m.local && m.vch) body.append(voLine(s, box, m)); // view-once: who has seen it, when it goes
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
  if (isPostChan(s, chId)) { scheduleRender(); return; } // forum / media: the post list (channel features)
  const rows = boxFor(s, chId).rows;
  if (rows[rows.length - 1] !== m || m.re) { scheduleRender(); return; }
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 150;
  appendMessage(s, boxFor(s, chId), m);
  if (near || m.s === s.me) log.scrollTop = log.scrollHeight;
  seenSoon();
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
  const online = list.filter((m) => m.st !== "invisible").length;
  $("onlineCount").textContent = online;
  $("onlineCount2").textContent = online;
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
  av.classList.remove("has-img");
  const s = cur();
  paintImg(av, s || [...S.servers.values()][0] || null, (s && avatarRef(s, s.me)) || profileLocal().av);
  renderBell();
  renderMyStatus();
}

// ---------- navigation ----------
function pickChannel(s) {
  if (s.current && s.channels.has(s.current) && canSee(s, s.current)) return;
  s.current = sideGroups(s).flatMap((g) => g.chs)[0] || null; // the top one in the sidebar
}

async function openServer(id, chId) {
  const s = S.servers.get(id);
  if (!s) return;
  stashDraft("main");
  if (S.current !== id) setCompose(null);
  S.current = id;
  S.home = !!s.dm; // a DM: Home (friends and direct messages)
  store.set("hive-last", id); // reload reopens it from here, not from the address bar
  clearHash();
  if (chId && s.channels.has(chId)) { if (canSee(s, chId)) s.current = chId; else toast("You don't have access to that channel"); }
  pickChannel(s);
  renderAll();
  if (s.current) await openChannel(s, s.current);
}

async function openChannel(s, chId) {
  if (!canSee(s, chId)) return toast("You don't have access to that channel");
  stashDraft("main");
  const t = curThread();
  if (t && (T.s !== s || t.chId !== chId)) closeThread(); // the thread panel belongs to its channel
  if (s.current !== chId) setCompose(null);
  s.current = chId;
  restoreDraft("main"); // this channel's unsent text and reply
  store.set("hive-chan-" + s.id, chId);
  s.unread.delete(chId);
  S.marker = { chId, at: store.get("hive-read-" + chId) };
  S.jumpNew = 0;
  renderRail(); renderSide(); renderHead(); renderTyping();
  renderLog();
  if (!nsfwBlocked(s, s.channels.get(chId))) await loadChannel(s, chId); // (age-restricted: after the click-through)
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
// run(answer): optional async work done while the dialog stays open (busy → done on OK, see withFeedback;
// fb: its options). It only closes once run worked; a failure shows next to OK and keeps what was typed.
function fbDialog(okBtn, run, fb, close) {
  okBtn.dataset.fb = "dlg" + ++fbSeq; // a new key: the last answer's state doesn't carry over
  okBtn.classList.remove("fb-busy", "fb-done"); okBtn.removeAttribute("aria-busy"); okBtn.style.minWidth = ""; okBtn.disabled = false; delete okBtn.dataset.fbShown;
  for (const n of okBtn.closest("form").querySelectorAll(".fb-status")) n.remove();
  let running = false;
  return (v, answer) => {
    if (!run || v === null || v === false) return close(v);
    if (running) return;
    running = true;
    withFeedback(okBtn, () => run(answer), fb).then((ok) => { if (ok) setTimeout(() => close(v), 600); else running = false; });
  };
}
function ask({ title, hint = "", value = "", placeholder = "", ok = "OK", max = 60, check = null, checked = false, select = null, run = null, fb = {}, danger = false }) {
  return new Promise((resolve) => {
    const dlg = $("dlgInput"), f = $("dlgInputField");
    $("dlgInputTitle").textContent = title;
    $("dlgInputHint").textContent = hint;
    $("dlgInputHint").hidden = !hint;
    $("dlgInputOk").textContent = ok;
    $("dlgInputOk").classList.toggle("danger-fill", !!danger);
    $("dlgInputCheckRow").hidden = !check;
    $("dlgInputCheck").checked = !!checked;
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
    const shape = (v) => (v === null ? null : check || select ? { value: v, checked: $("dlgInputCheck").checked, choice: select ? sel.value : null } : v);
    const close = (v) => {
      if (done) return; done = true; if (dlg.open) dlg.close();
      resolve(shape(v));
    };
    const go = fbDialog($("dlgInputOk"), run, fb, close);
    const finish = (v) => (done ? null : go(v, shape(v)));
    $("dlgInputCancel").onclick = () => close(null);
    $("dlgInputForm").onsubmit = (e) => { e.preventDefault(); finish(f.value.trim()); };
    dlg.oncancel = () => close(null);
    dlg.showModal();
    f.focus(); f.select();
  });
}
function confirmBox({ title, text = "", ok = "OK", run = null, fb = {} }) {
  return new Promise((resolve) => {
    const dlg = $("dlgConfirm");
    $("dlgConfirmTitle").textContent = title;
    $("dlgConfirmText").textContent = text;
    $("dlgConfirmText").hidden = !text;
    $("dlgConfirmOk").textContent = ok;
    let done = false;
    const close = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v); };
    const go = fbDialog($("dlgConfirmOk"), run, fb, close);
    $("dlgConfirmCancel").onclick = () => close(false);
    $("dlgConfirmForm").onsubmit = (e) => { e.preventDefault(); if (!done) go(true, true); };
    dlg.oncancel = () => close(false);
    dlg.showModal();
    $("dlgConfirmOk").focus();
  });
}

// ---------- right-click menus ----------
let menuEl = null, menuOpenedAt = 0, menuOwner = null;
// Submenus: an item {label, icon, sub: () => items} opens a second .ctx (.ctx-sub) beside it. Its items:
//   {title} | "-" | {label, run, check: true|false (a tick box), dot: a colour, disabled, title: tooltip
//   (why it's disabled), busy, keep: stays open after run (it redraws from sub(): refreshSubMenu)}
let menuSub = null;
function closeSub() {
  if (!menuSub) return;
  const it = menuSub._item;
  menuSub.remove(); menuSub = null;
  if (it) { it.classList.remove("sub-open"); it.setAttribute("aria-expanded", "false"); }
}
function refreshSubMenu() { if (menuSub && menuSub._fill) menuSub._fill(); }
function openSub(item, it, focus) {
  if (menuSub && menuSub._item === item) {
    if (focus) { const f = menuSub.querySelector("button:not([aria-disabled=true])") || menuSub.querySelector("button"); if (f) f.focus(); }
    return;
  }
  closeSub();
  if (!menuEl || !menuEl.contains(item)) return;
  const m = mkEl("div", { class: "ctx ctx-sub", role: "menu", "aria-label": it.label });
  m._item = item;
  m._fill = () => {
    const keep = m.contains(document.activeElement) ? [...m.querySelectorAll("button")].indexOf(document.activeElement) : -1;
    m.textContent = "";
    for (const x of it.sub() || []) {
      if (!x) continue;
      if (x === "-") { m.append(mkEl("div", { class: "sep" })); continue; }
      if (x.title && !x.label) { m.append(mkEl("div", { class: "label", text: x.title })); continue; }
      const b = mkEl("button", { type: "button", role: x.check != null ? "menuitemcheckbox" : "menuitem", class: (x.disabled ? "dis" : "") + (x.busy ? " busy-item" : "") });
      if (x.check != null) { b.setAttribute("aria-checked", String(!!x.check)); b.append(mkEl("span", { class: "chk" + (x.check ? " on" : ""), "aria-hidden": "true" })); }
      if (x.dot) b.append(mkEl("i", { class: "dot", style: `background:${x.dot}`, "aria-hidden": "true" }));
      else if (x.icon) b.append(mkEl("span", { class: "ico", text: x.icon }));
      b.append(mkEl("span", { text: x.label }));
      if (x.busy) b.setAttribute("aria-busy", "true");
      // disabled but still hoverable, so the tooltip says why
      if (x.disabled) b.setAttribute("aria-disabled", "true");
      if (x.title) b.title = x.title;
      b.onclick = () => {
        if (x.disabled || x.busy) return;
        if (x.keep) { x.run(); m._fill(); } else { closeMenu(); x.run(); }
      };
      m.append(b);
    }
    emojify(m);
    if (keep >= 0) { const b = m.querySelectorAll("button")[keep]; if (b) b.focus({ preventScroll: true }); }
  };
  m._fill();
  menuEl.parentNode.append(m);
  // beside the item: right, else left; no room for either (a phone): under it
  const a = item.getBoundingClientRect(), p = menuEl.getBoundingClientRect(), r = m.getBoundingClientRect();
  let left = p.right + 2, top = a.top - 7;
  if (left + r.width > innerWidth - 8) left = p.left - r.width - 2;
  if (left < 8) { left = Math.max(8, Math.min(a.left + 24, innerWidth - r.width - 8)); top = a.bottom + 2; }
  if (top + r.height > innerHeight - 8) top = Math.max(8, innerHeight - r.height - 8);
  m.style.left = left + "px"; m.style.top = top + "px";
  menuSub = m;
  item.classList.add("sub-open"); item.setAttribute("aria-expanded", "true");
  m.addEventListener("keydown", (e) => {
    const btns = [...m.querySelectorAll("button")], i = btns.indexOf(document.activeElement);
    if (e.key === "ArrowDown" && btns.length) { e.preventDefault(); btns[(i + 1) % btns.length].focus(); }
    else if (e.key === "ArrowUp" && btns.length) { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
    else if (e.key === "ArrowLeft" || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSub(); item.focus(); }
  });
  if (focus) { const f = m.querySelector("button:not([aria-disabled=true])") || m.querySelector("button"); if (f) f.focus({ preventScroll: true }); }
}
// A second click on the button that opened a menu only closes it. The outside-click close runs on pointerdown,
// before the button's click, so wireMenus remembers that button (menuShutBy) and eats its click.
// clickBtn: the button whose click is being handled right now (set in wireMenus, before its onclick runs)
let menuOpener = null, menuShutBy = null, clickBtn = null;
function closeMenu() {
  closeSub();
  if (menuEl) { motion.out(menuEl); menuEl = null; }
  if (menuOwner) { menuOwner.classList.remove("menu-open"); menuOwner = null; }
  menuOpener = null;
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
        if (e === "…") b.title = "More emoji"; else b.dataset.e = e; // :name: on hover (emojiHover)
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
    if (it.sub) { // a submenu (Roles ▸): opens beside it on hover, click, → or Enter
      b.classList.add("has-sub"); b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false");
      b.append(mkEl("span", { class: "sub-arrow", "aria-hidden": "true", text: "▸" }));
      b.onclick = () => openSub(b, it, true);
      if (!isTouch) b.onmouseenter = () => openSub(b, it, false);
      b.onkeydown = (e) => { if (e.key === "ArrowRight") { e.preventDefault(); openSub(b, it, true); } };
    } else {
      b.onclick = () => { closeMenu(); it.run(); };
      if (!isTouch) b.onmouseenter = () => { if (menuSub) closeSub(); };
    }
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
  menuOpener = clickBtn;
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
  const mod = !!s.g && s.g.secured && iCan(s, P.MANAGE_MESSAGES, m.th ? ((s.thr && s.thr.byId.get(m.th)) || {}).chId : s.current);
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
    ...msgMenuExtras(s, m), // copy message link, forward, save
    !m.th && (mod || !s.g.secured) && { label: boxFor(s, s.current).pins.has(m.id) ? "Unpin message" : "Pin message", icon: "📌", run: () => togglePin(s, m) },
    ...(m.files || []).map((f) => ({ label: `Save ${f.name}`, icon: "⤓", run: () => downloadFile(s, f) })),
    ...favItems,
    link &&{ label: "Copy link", icon: "🔗", run: () => copy(link, "Link copied") },
    link && { label: "Open link", icon: "↗", run: () => window.open(link, "_blank", "noopener,noreferrer") },
    !mine && { label: `Mention ${m.v ? dispName(s, m.s, m.n) : m.n}`, icon: "@", run: () => insertMention(m.v ? dispName(s, m.s, m.n) : m.n, !!m.th) },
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

// --- :name: on hover: emoji in messages, reaction chips, the picker and the menu's quick reactions.
// Reverse map emoji -> its first shortcode, built from the shortcode data on first use. Lookups ignore
// VS16 and skin tones (👍🏽 is :+1: too). The data loads on the first emoji hover; the title is set as
// the pointer comes in, so the browser's own tooltip shows it (and copy/paste and search see nothing new).
let emojiByKey = null;
const emojiKey = (u) => String(u).replace(/[️\u{1F3FB}-\u{1F3FF}]/gu, "");
function emojiCodeOf(u) {
  if (!shortcodes || !emojiGroups || !u) return null;
  if (!emojiByKey) {
    emojiByKey = new Map();
    for (const g of emojiGroups) for (const it of g.items) if (it.codes.length && !emojiByKey.has(emojiKey(it.u))) emojiByKey.set(emojiKey(it.u), it);
  }
  const it = emojiByKey.get(emojiKey(u));
  return it ? ":" + it.codes[0] + ":" : null;
}
// the hovered element that should get a :name: title, and the emoji it shows
function emojiHoverEl(t) {
  const r = t.closest(".react[data-e], .pk-e, .ctx .emojis button[data-e]");
  if (r) return { el: r, u: r.dataset.e };
  const e = t.closest("img.emoji, .emo");
  const text = e && e.closest(".text"); // message text (also big emoji-only messages)
  if (!text) return null;
  const titled = e.parentElement.closest("[title]"); // e.g. the 📌 "Pinned" tag: keep its own tooltip
  if (titled && text.contains(titled)) return null;
  return { el: e, u: e.tagName === "IMG" ? e.alt : e.textContent };
}
function emojiTitle(el, u) {
  const code = emojiCodeOf(u);
  if (el.classList.contains("react")) el.title = code ? `${code} — reacted by ${el.dataset.who || ""}` : el.dataset.who || "";
  else if (el.classList.contains("pk-e")) { el.title = code || el.dataset.n || ""; if (code) el.dataset.c = code; }
  else if (code) el.title = code;
}
function emojiHover(ev) {
  const t = ev.target;
  if (!(t instanceof Element)) return;
  const h = emojiHoverEl(t);
  if (!h || !h.u) return;
  if (shortcodes) return emojiTitle(h.el, h.u);
  if (shortcodesWanted()) loadShortcodes().then(() => { if (h.el.isConnected) emojiTitle(h.el, h.u); }).catch(() => {});
}
document.addEventListener("pointerover", emojiHover, true); // capture: before the picker's own footer update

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
  menuOpener = clickBtn;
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
  const steps = channelSteps(s, chId);
  const mc = iCan(s, P.MANAGE_CHANNELS);
  openMenu(x, y, [
    { title: chanIcon(s, c) + (chanIcon(s, c) === "#" ? "" : " ") + c.name },
    s.unread.get(chId) && { label: "Mark as read", icon: "✓", run: () => markRead(s, chId) },
    levelMenuItem("c", s, chId, x, y),
    canManageChannel(s, s.me) && { label: `Notification type: ${MODE_INFO[channelMode(s, chId)].label}…`, icon: MODE_INFO[channelMode(s, chId)].icon || "🔔", run: () => channelModeMenu(s, chId, x, y) },
    { label: "Copy channel name", icon: "⧉", run: () => copy("#" + c.name, "Copied") },
    c.plain && { label: "How Claude reads this", icon: "🤖", run: () => toast("Tell Claude to read the unencrypted Hive channel. It uses the public key from config.js") },
    mc && "-",
    mc && steps.up && { label: "Move up", icon: "↑", run: () => placeChannel(s, chId, steps.up) },
    mc && steps.down && { label: "Move down", icon: "↓", run: () => placeChannel(s, chId, steps.down) },
    mc && s.cats.size && { label: "Move to category…", icon: "▤", run: () => moveToCategoryMenu(s, chId, x, y) },
    { label: "Channel settings", icon: "⚙", run: () => openChannelSettings(s, chId) },
    { label: "Channel info", icon: "ℹ️", run: async () => { if (S.current !== s.id || s.current !== chId) await openServer(s.id, chId); if (curChannel() && curChannel().id === chId) openChanInfo(); } }, // (channel features)
    mc && { label: "Clone channel", icon: "⧉", run: () => cloneChannelFlow(s, chId) },
    s.g && s.g.prot && !locked(s) && (!s.g.secured || iCan(s, P.CREATE_INVITE)) && { label: "Invite to this channel", icon: "🔗", run: () => channelInvite(s, chId) },
    mc && { label: c.topic ? "Change topic" : "Set topic", icon: "💬", run: () => setTopic(s, chId) },
    mc && { label: "Rename channel", icon: "✎", run: () => renameChannel(s, chId) },
    mayClear(s, chId) && { label: "Clear channel…", icon: "🧹", danger: true, run: () => clearChannelFlow(s, chId) }, // (clearing a channel)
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
    mc && s.g.secured && { label: "New announcement channel here", icon: "📢", run: () => addChannelFlow(s, false, catId, true) },
    mc && s.g.secured && { label: "New forum channel here", icon: "💬", run: () => addChannelFlow(s, false, catId, false, "forum") },
    mc && s.g.secured && { label: "New media channel here", icon: "🖼", run: () => addChannelFlow(s, false, catId, false, "media") },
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
    s.g && s.g.secured && { label: "New announcement channel", icon: "📢", run: () => addChannelFlow(s, false, catId, true) },
    s.g && s.g.secured && { label: "New forum channel", icon: "💬", run: () => addChannelFlow(s, false, catId, false, "forum") },
    s.g && s.g.secured && { label: "New media channel", icon: "🖼", run: () => addChannelFlow(s, false, catId, false, "media") },
    !catId && { label: "New category", icon: "▤", run: () => addCategoryFlow(s) },
  ]);
}

function serverMenuAt(s, x, y) {
  openMenu(x, y, [
    { title: s.name },
    unreadOf(s) && { label: "Mark all as read", icon: "✓", run: () => markRead(s) },
    { label: "Server settings", icon: "⚙", run: () => openServerSettings(s) },
    mayClaim(s) && { label: "Claim ownership…", icon: "👑", run: () => claimFlow(s) },
    iCan(s, P.CREATE_INVITE) && !locked(s) && { label: gated(s) ? "Invite people (copy a 7-day link)" : "Copy invite link", icon: "🔗", run: () => copyInvite(s) },
    iCan(s, P.CREATE_INVITE) && !locked(s) && { label: "Show invite QR code", icon: "▦", run: () => showInviteQr(s) },
    iCan(s, P.MANAGE_CHANNELS) && { label: "New channel", icon: "+", run: () => { if (S.current !== s.id) openServer(s.id); addChannelFlow(s); } },
    iCan(s, P.MANAGE_CHANNELS) && { label: "New category", icon: "▤", run: () => { if (S.current !== s.id) openServer(s.id); addCategoryFlow(s); } },
    levelMenuItem("s", s, s.id, x, y),
    folderMenuItem(s, x, y),
    s.g && s.g.secured && s.g.welcome.on && (needsWelcome(s) || s.g.welcome.roles.some((rid) => selfable(s.g, rid))) && { label: needsWelcome(s) ? "Read the rules…" : "Pick your roles…", icon: "📜", run: () => openWelcome(s) },
    canManageServer(s, s.me) && { label: `Message receipts: ${RECEIPTS[receiptsMode(s)]}${s.vo ? " (view-once)" : ""}…`, icon: "✓", run: () => receiptsMenu(s, x, y) },
    s.vo && { label: "View-once mode is on", icon: "👁", run: () => openServerSettings(s, "viewonce") },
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
    UID_RE.test(member.s) && mayNick(s, member.s) && { label: member.s === s.me ? "Change my nickname…" : "Change nickname…", icon: "✎", run: () => nickFlow(s, member.s) },
    member.s === s.me && { label: "Edit profile…", icon: "👤", run: editProfileDialog },
    ...socialMemberItems(s, member.s, member.n), // Message, Add friend, Block (friends and direct messages)
    ...memberRoleItems(s, member.s), // Roles ▸ and Edit roles…
    ...(UID_RE.test(member.s) ? modItems(s, member.s, member.n) : []),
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
  // a name or picture in a message, or an @mention: that member's menu (a signed message only)
  const pm = msgEl && s && personAt(s, target, msgEl);
  if (pm) { memberMenu(msgEl.closest("#threadLog") ? T.s || s : s, pm, x, y); return true; }
  if (msgEl && s && s.current) {
    const m = msgEl.closest("#threadLog") ? threadMsg(msgEl.dataset.id) : boxFor(s, s.current).byId.get(msgEl.dataset.id);
    if (m) { const a = target.closest("a"); menuLink = a ? a.href : null; menuGif = target.closest(".files .gif img"); messageMenu(s, m, x, y); return true; }
  }
  if (homeContextAt(target, x, y)) return true; // Home: the DM list (friends and direct messages)
  const li = target.closest(".channel-list li");
  if (li && s && li.dataset.channel) { channelMenu(s, li.dataset.channel, x, y); return true; }
  if (li && s && li.dataset.cat) { categoryMenu(s, li.dataset.cat, x, y); return true; }
  if (target.closest(".channel-list") && s) { newChannelMenu(s, x, y); return true; }
  const fb = target.closest(".folder-btn");
  if (fb) { folderMenu(fb.dataset.folder, x, y); return true; }
  const rb = target.closest(".rail-btn");
  if (rb && rb.dataset.server) { serverMenuAt(S.servers.get(rb.dataset.server), x, y); return true; }
  if (rb && rb.id === "addServer") { addMenu(x, y); return true; }
  const mem = target.closest(".member-list li");
  if (mem && s) { memberMenu(s, { s: mem.dataset.member, n: mem.dataset.name }, x, y); return true; }
  if (target.closest(".server-title") && s) { serverMenuAt(s, x, y); return true; }
  return false;
}

// the member a right-click in a message is about: its author's name or picture, or an @mention
function personAt(s, target, msgEl) {
  const sv = msgEl.closest("#threadLog") ? T.s || s : s;
  const at = target.closest(".text .at");
  if (at) {
    // "@Carol," — the mention token can carry the punctuation after the name
    const raw = at.textContent.slice(1), bare = raw.replace(/[.,!?;:)\]}'"]+$/, "");
    const uid = memberByName(sv, raw) || memberByName(sv, bare);
    return uid ? { s: uid, n: memberByName(sv, raw) ? raw : bare } : null;
  }
  if (!target.closest(".meta .who, .gutter .avatar")) return null;
  const m = msgEl.closest("#threadLog") ? threadMsg(msgEl.dataset.id) : s.current ? boxFor(s, s.current).byId.get(msgEl.dataset.id) : null;
  return m && m.v && UID_RE.test(m.s || "") ? { s: m.s, n: dispName(sv, m.s, m.n) } : null;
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

  document.addEventListener("pointerdown", (e) => {
    menuShutBy = null;
    if (!menuEl || menuEl.contains(e.target) || (menuSub && menuSub.contains(e.target))) return;
    if (menuOpener && menuOpener.contains(e.target)) menuShutBy = menuOpener;
    closeMenu();
  }, true);
  // before any button's own onclick: a click (mouse, touch, Enter, Space) on the button that opened the menu
  // closes it and goes no further; any other button is noted so the menu it opens knows its opener
  document.addEventListener("click", (e) => {
    const b = e.target.closest ? e.target.closest("button, [role=button]") : null;
    const shut = b && (b === menuShutBy || (menuEl && b === menuOpener));
    menuShutBy = null;
    if (shut) { e.preventDefault(); e.stopPropagation(); closeMenu(); return; }
    clickBtn = b;
    setTimeout(() => { if (clickBtn === b) clickBtn = null; }); // only menus opened by this click itself
  }, true);
  document.addEventListener("keydown", (e) => { menuShutBy = null; if (e.key === "Escape" && menuEl) { e.preventDefault(); closeMenu(); } });
  addEventListener("resize", () => { if (menuEl && menuEl._place) menuEl._place(); else closeMenu(); }); // the picker survives the phone keyboard
  addEventListener("blur", closeMenu);
  document.addEventListener("scroll", (e) => { if (menuEl && !menuEl.contains(e.target) && !(menuSub && menuSub.contains(e.target))) closeMenu(); }, true);
}

// ---------- message actions ----------
async function sendEvent(s, chId, payload) {
  const c = s.channels.get(chId);
  if (!c) throw new Error("no channel");
  await ckBeforeSend(s, chId); // private channel: a new key first when one is due
  const body = { ...payload, n: S.name, s: s.me };
  // others draw this message's emoji in my style (unless they chose "always use my emoji style")
  if ((body.k || "msg") === "msg") body.es = PACK_KEYS.has(S.emoji) ? S.emoji : "native";
  // ch so tools can find the channel by name; never the server's name (srv), that one is secret
  if (c.plain && (body.k || "msg") === "msg") body.ch = c.name;
  outExp(s, chId, null, body); // disappearing: exp (the channel's timer, a per-message one, or the message it is about)
  // plain JSON, or sealed with the current server key (again with a newer one if the key changes right now),
  // or a private channel's own key
  const row = await sendSealed(s, c.room, await signEvent(s, c.room, body), c.plain ? "plain" : { c: chId });
  await enqueue(s, () => handleRow(s, row, false));
  return row; // (a forum post's thread points at it)
}

async function react(s, m, e) {
  if (myTimeout(s)) return toast(`You're timed out until ${fmtUntilShort(myTimeout(s).until)}`);
  const rch = m.th ? ((s.thr && s.thr.byId.get(m.th)) || {}).chId : s.current;
  if (s.g && s.g.secured && !iCan(s, P.REACT, rch)) return toast("You can't add reactions in this channel");
  const who = m.reacts && m.reacts.get(e);
  const on = !(who && (who.has(s.me) || who.has(s.lme)));
  try { await sendFor(s, m, { k: "react", ref: m.id, e, on }); }
  catch (err) { if (!err.quiet) console.error(err); toast(fbText(err, "Couldn't react")); }
}

async function deleteMessage(s, m) {
  if (!(await confirmBox({ title: "Delete message?", text: snippet(m, 140), ok: "Delete",
    run: () => sendFor(s, m, { k: "del", ref: m.id }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } }))) return;
  // protected server, moderator: gone from the database too (the message, its edits and reactions)
  if (s.g.prot) realDelete(s, m).then((n) => { if (n) toast("Deleted for good: removed from the database"); }).catch((e) => { console.error(e); toast("Hidden, but not removed from the database: " + e.message); });
  if (S.compose && S.compose.id === m.id) setCompose(null);
  if (T.compose && T.compose.id === m.id) setThreadCompose(null);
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
  setCompose({ mode: "reply", id: m.id, n: m.n, x: m.exp || 0 });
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
  // always protected when this Hive's database has setup-servers.sql. The choice is hidden: only
  // localStorage["hive-allow-unprotected"] = "1" (set by hand in the browser console) shows the tick box
  const prot = await protAvailable();
  const choose = prot && localStorage.getItem("hive-allow-unprotected") === "1";
  const r = await ask({ title: "Name your server", value: `${S.name}'s server`, ok: "Create",
    hint: prot ? "" : "Protected servers (invites that expire, real kicks and bans) need setup-servers.sql in the database first.",
    check: choose ? "Protected (recommended): invites that expire or can be revoked, real kicks and bans" : null, checked: true });
  if (r === null) return;
  const n = typeof r === "string" ? r : r.value;
  if (!n || !clean(n, 60)) return;
  try { await createServer(clean(n, 60), prot && (!choose || (typeof r === "object" && r.checked))); }
  catch (e) { console.error(e); toast(e.code === "setup" ? e.message : fbText(e, "Server not created")); }
}
async function joinFlow() {
  const link = await ask({ title: "Join a server", hint: "Paste the invite link you got.", placeholder: "https://…#…", ok: "Join", max: 500 });
  if (!link) return;
  const inv = inviteFrom(link); // a protected server's invite: <page>#i.<…>
  if (inv) return joinInvite(inv);
  const secret = secretFrom(link);
  if (!secret) return toast("That doesn't look like a full invite link");
  await joinSecret(secret);
}
// granted: the secret came from someone letting me in through an invite (not from an old link)
async function joinSecret(secret, granted = false) {
  if (!(await ensureName())) return;
  joiningNow.add(secret);
  try {
    const known = new Set(S.servers.keys());
    const s = await addServer(secret);
    joiningNow.delete(secret);
    if (s.gone) { clearHash(); return; }
    // an old secret link to a server that is protected now: it only opens for people who are in it
    if (!granted && !known.has(s.id) && locked(s) && !inRoster(s)) {
      clearHash();
      leaveServer(s);
      return confirmBox({ title: "This link doesn't work anymore", text: `${s.name} is a protected server now: old invite links don't let new people in. Ask someone in it for a new invite.`, ok: "OK" });
    }
    // a server new to me starts at my default level (Settings → Notifications)
    if (!known.has(s.id) && prefs.notif.d !== "all" && !prefs.notif.s[s.id]) setLevel("s", s.id, prefs.notif.d);
    await openServer(s.id);
    if (!s.chOrder.length && s.name === "Server") toast("Joined, but this server looks empty. Is the link right?");
  } catch (e) { console.error(e); toast(fbText(e, "Couldn't join that server")); }
  finally { joiningNow.delete(secret); }
}

async function renameServer(s) {
  await ask({ title: "Rename server", value: s.name, ok: "Save", run: async (n) => {
    if (clean(n, 60) && clean(n, 60) !== s.name) await sendGov(s, { k: "rename-server", name: clean(n, 60) });
  }, fb: { done: "Renamed", fail: "Not renamed" } });
}
async function leaveFlow(s) {
  if (!(await confirmBox({ title: `Leave ${s.name}?`, text: "You can only get back in with the invite link.", ok: "Leave" }))) return;
  await sendMeta(s, { k: "leave" }).catch((e) => console.error(e)); // off the member list
  leaveServer(s);
}
async function renameChannel(s, chId) {
  const ch = s.channels.get(chId);
  await ask({ title: "Rename channel", value: ch.name, ok: "Save", max: 40, run: async (n) => {
    if (n && channelSlug(n) !== ch.name) await sendGov(s, { k: "rename-channel", id: chId, name: channelSlug(n) });
  }, fb: { done: "Renamed", fail: "Not renamed" } });
}
async function setTopic(s, chId) {
  const ch = s.channels.get(chId);
  await ask({ title: `Topic for #${ch.name}`, hint: "Shows next to the channel name. Leave empty to clear it.", value: ch.topic || "", ok: "Save", max: 200, run: async (t) => {
    if (clean(t, 200) !== (ch.topic || "")) await sendGov(s, { k: "topic", id: chId, topic: clean(t, 200) });
  }, fb: { done: "Saved", fail: "Topic not set" } });
}
async function deleteChannel(s, chId) {
  const ch = s.channels.get(chId);
  await confirmBox({ title: `Delete #${ch.name}?`, text: `It disappears for everyone in ${s.name}.`, ok: "Delete",
    run: () => sendGov(s, { k: "delete-channel", id: chId }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } });
}

async function addCategoryFlow(s = cur(), chId = null) {
  if (!s) return;
  const id = rand(12);
  const n = await ask({ title: "New category", hint: chId ? "" : "Drag channels into it, or use Move to category on a channel.", placeholder: "Category name", ok: "Create", max: 40, run: async (v) => {
    if (!clean(v, 40)) throw quietError("give it a name");
    await sendGov(s, { k: "category", id, name: clean(v, 40) });
  }, fb: { busy: "Creating…", done: "Created", fail: "Not created" } });
  if (n && chId) await placeChannel(s, chId, { cat: id, end: true });
}
async function renameCategory(s, catId) {
  const c = s.cats.get(catId);
  await ask({ title: "Rename category", value: c.name, ok: "Save", max: 40, run: async (n) => {
    if (clean(n, 40) && clean(n, 40) !== c.name) await sendGov(s, { k: "rename-category", id: catId, name: clean(n, 40) });
  }, fb: { done: "Renamed", fail: "Not renamed" } });
}
async function deleteCategory(s, catId) {
  const c = s.cats.get(catId);
  await confirmBox({ title: `Delete category ${c.name}?`, text: "Only the category goes. Its channels stay, without a category.", ok: "Delete",
    run: () => sendGov(s, { k: "delete-category", id: catId }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } });
}

async function addChannelFlow(s = cur(), plain = false, cat = null, ann = false, type = "text") {
  if (!s) return;
  const kind = CH_TYPES[type] && type !== "text" ? type : null; // forum / media channel (channel features)
  const id = rand(12);
  const make = async (r) => {
    const name = typeof r === "string" ? r : r.value;
    const isPlain = plain || (typeof r === "object" && r.checked);
    if (!clean(name, 40)) throw quietError("give it a name");
    const meta = { k: "channel", id, name: channelSlug(name) };
    if (isPlain) meta.plain = true;
    if (ann && !isPlain) meta.ann = true; // announcement channel (older clients see a normal one)
    if (kind && !isPlain) meta.type = kind; // forum / media channel (older clients see a text channel)
    if (typeof r === "object" && r.choice && r.choice !== "normal" && CH_MODES.includes(r.choice)) meta.mode = r.choice;
    if (cat && s.cats.has(cat)) meta.cat = cat; // older clients ignore this and list it without a category
    await sendGov(s, meta);
  };
  const r = await ask({
    title: plain ? "New Claude channel" : ann ? "New announcement channel" : kind ? `New ${kind} channel` : "New channel",
    hint: plain ? "This channel is NOT encrypted, so Claude can read it with the site's public key. So can anyone else who digs that key out of the page."
      : ann ? "Only people with Manage server or Manage channels can post in it. Everyone else reads and reacts." : kind ? CH_TYPES[kind].hint : "",
    placeholder: plain ? "claude" : "new-channel", value: plain ? "claude" : "", ok: "Create", max: 40,
    check: plain || ann || kind ? null : "Not encrypted, so Claude can read it",
    select: { label: "Notifications", value: "normal", options: CH_MODES.map((k) => [k, MODE_INFO[k].choice]) },
    run: make, fb: { busy: "Creating…", done: "Created", fail: "Not created" },
  });
  if (r === null || !s.channels.has(id)) return;
  if (S.current !== s.id) await openServer(s.id, id); else await openChannel(s, id);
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
  const dis = disappearCmd(text); // "/disappear 1h hi": this one message disappears after an hour
  text = dis.text;
  const payload = { k: "msg", t: text };
  if (dis.sec) payload.exp = nowSrv() + dis.sec * 1000;
  if (SILENT_RE.test(text)) { payload.t = text.replace(SILENT_RE, "").trim(); payload.sl = true; }
  else if (IMPORTANT_RE.test(text)) { payload.t = text.replace(IMPORTANT_RE, "").trim(); payload.im = true; }
  if (!payload.t && !S.attach.length) return;
  if (S.attach.length && s.g.secured && !iCan(s, P.ATTACH, s.current)) throw quietError("You don't have permission to attach files in this channel");
  const wait = slowLeft(s, s.current);
  if (wait) throw quietError(`Slowmode: you can send again in ${fmtLeft(wait)}`);
  lastSent.set(s.current, Date.now());
  if (c && c.mode === "reply") { payload.re = c.id; replyExp(boxFor(s, s.current), payload); }
  // shows right away as "sending"; uploads and the insert carry on in the background (see sendOptimistic)
  const files = S.attach.splice(0);
  for (const a of files) if (a.url) { URL.revokeObjectURL(a.url); a.url = null; }
  renderTray();
  setCompose(null);
  S.marker = null;
  sendOptimistic(s, { chId: s.current }, payload, files);
  markSeen(s, s.current);
  composerExtras(s, curChannel());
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
//   /silent or a silent channel → never;
//   do not disturb → never, except /important or an important channel when "let /important
//     through DND" is on (off by default, like Discord's DND);
//   /important or an important channel → always, even when muted / level Nothing;
//   a thread message needs me in the thread (participant: started it, posted in it, @mentioned)
//     or a keyword alert;
//   else the notification level (channel override, else the server's; a mute flag = Nothing):
//     All → yes, Only @mentions → when it @mentions me or has one of my keywords, Nothing → no.
function shouldNotify(s, chId, msg, { participant = true } = {}) {
  const mode = channelMode(s, chId);
  if (msg.sl || mode === "silent") return false;
  const loud = msg.im || mode === "important";
  if (inDnd() && !(loud && prefs.dndImportant)) return false;
  if (loud) return true;
  const ping = mentionsMe(msg.t, msg.ev, s) || keywordHit(msg.t);
  if (!participant && !ping) return false;
  const level = notifLevel(s, chId);
  return level === "all" || (level === "mentions" && ping);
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
  withFeedback(null, () => sendGov(s, { k: "channel-mode", id: chId, mode }), { done: `#${c.name}: ${MODE_INFO[mode].choice}`, fail: "Notification type not changed" });
}
// bits of a sidebar channel row: the notification type icon, and a dot for new messages in its threads
function channelRowExtras(s, chId, li, unread) {
  const mode = channelMode(s, chId);
  if (mode !== "normal") {
    const i = document.createElement("span"); i.className = "chan-mode"; i.textContent = MODE_INFO[mode].icon; i.title = MODE_INFO[mode].hint;
    li.append(i);
  }
  const ttl = chanTtl(s, chId);
  if (ttl) li.append(mkEl("span", { class: "chan-mode chan-ttl", text: "⏱", title: `Disappearing messages: ${fmtTtl(ttl)}` }));
  if (!unread && threadUnreadIn(s, chId)) {
    const d = document.createElement("span"); d.className = "thread-dot"; d.title = "New messages in a thread";
    li.append(d);
  }
}
function renderHeadExtras(s, c) {
  if (c && (isPostChan(s, c.id) || nsfwBlocked(s, c))) $("composer").hidden = true; // forum / media: "New post" instead; age gate (channel features)
  chanHeadExtras(s, c); // guidelines, the ℹ button (channel features)
  const mode = c ? channelMode(s, c.id) : "normal";
  const el = $("chanMode");
  el.hidden = mode === "normal";
  el.textContent = MODE_INFO[mode].icon;
  el.title = MODE_INFO[mode].hint;
  renderTtlHead(s, c); // ⏱ while the channel has disappearing messages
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
function canStartThread(s, chId, senderId) { return can(s, senderId, P.SEND, chId); }
function canRenameThread(s, t, senderId) { return THREADS_OPEN_TO_ALL || (!!t && !!senderId && (t.starter === senderId || (securedAt(s) && can(s, senderId, P.MANAGE_THREADS)))); }
function canCloseThread(s, t, senderId) { return canRenameThread(s, t, senderId); }
// closed threads: only for Manage threads (blocked in the UI; not enforced on receive, a later close
// would hide messages written while it was open)
function canPostInThread(s, t, senderId) { return !!t && ((!t.closed && !threadArchived(s, t)) || (securedAt(s) && can(s, senderId, P.MANAGE_THREADS))) && can(s, senderId, P.SEND, t.chId); } // (archived: closed too, channel features)

function thr(s) {
  if (!s.thr) s.thr = { byId: new Map(), byRef: new Map(), rooms: new Map(), early: new Map(), init: null, catching: false };
  return s.thr;
}
function makeThread(s, id, room, chId) {
  const t = {
    id, room, chId, ref: null, name: "thread", nameAt: "", closed: false, stateAt: "", starter: null, starterN: "", at: "", tags: [], tagsAt: "",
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
const threadOf = (s, msgId) => { const t = s.thr && s.thr.byRef.get(msgId); return t && !t.lost && !t.stub && !t.gone ? t : null; };
const curThread = () => (T.s && T.id && T.s.thr ? T.s.thr.byId.get(T.id) || null : null);
const threadMsg = (id) => { const t = curThread(); return t ? t.box.byId.get(id) : null; };
function threadsIn(s, chId) { return s.thr ? [...s.thr.byId.values()].filter((t) => !t.stub && !t.lost && !t.gone && t.chId === chId) : []; }
function threadUnreadIn(s, chId) { if (s.thr) for (const t of s.thr.byId.values()) if (t.unread && !t.lost && !t.gone && t.chId === chId) return true; return false; }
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
  if (clearedId(s, t.chId, id) || threadCleared(s, t)) return; // cleared with its channel
  if (!box.last || row.created_at > box.last) box.last = row.created_at;
  if (!box.first || row.created_at < box.first) box.first = row.created_at;
  // same rule as channels: a plain channel's threads take plain rows only, an encrypted one's sealed ones only
  let p, L = "plain", cv = 0;
  if (c.plain) {
    if (row.iv !== PLAIN_IV) return;
    try { p = JSON.parse(row.ct); } catch { return; }
  } else {
    if (row.iv === PLAIN_IV) return;
    const o = await openRow(s, row.room, row, t.chId);
    if (!o) return;
    if (o.locked != null) { ckHold(s, row, t.chId, box); return; }
    p = o.p; L = o.L; cv = o.cv;
  }
  if (!p || typeof p !== "object") return;
  if (!rowAllowed(s, row, L, t.chId, cv)) return;
  const gate = await gateEvent(s, row, p, t.chId);
  if (!gate) return;
  const kind = p.k || "msg";
  const open = curThread() === t;
  const draw = open && !box.batch;
  const exp = rowExp(s, row, p, t.chId, t);
  if (expGoneOnArrival(s, id, kind, p, exp)) return;

  if (kind === "msg") {
    const files = cleanFiles(p.f, c.plain, s.id);
    const text = typeof p.t === "string" ? p.t.slice(0, MAX_LEN) : "";
    if (!text.trim() && !files.length) return;
    const msg = {
      id, at: row.created_at, s: String(p.s || ""), n: clean(p.n, 30) || "someone",
      t: text, files, re: p.re ? String(p.re) : null, edited: false, deleted: false, reacts: null,
      es: PACK_KEYS.has(p.es) ? p.es : null, sl: p.sl === true, im: p.im === true && p.sl !== true,
      th: t.id, // a thread message: reacting/editing/deleting it goes to the thread's room
      exp, rex: expField(p.rex),
      exp0: exp, vo: voAt(s, Number(row.id)), vch: t.chId, // view-once (see the channel's handleRowInner)
    };
    expTrack(msg.exp); expTrack(msg.rex);
    govMsg(s, msg, gate);
    if (gate.ok && gate.sec && slowDrop(s, box, row, msg.s, t.chId, true)) { if (box.local && box.local.has(p.cn)) dropLocal(s, box.local.get(p.cn)); return; } // too soon for the thread slowmode
    msgExtras(s, msg, p, live); // poll, forwarded-from
    if (msg.s === s.me) joinThread(s, t); // posting makes me a participant
    // my own optimistic copy gets swapped in place; the bar under the parent still needs the new count
    if (adoptLocal(s, box, msg, p.cn)) { voArrived(s, box, id, t, draw); if (!box.batch) refreshThreadBar(s, t); return; }
    insertSorted(box.rows, msg);
    box.byId.set(id, msg);
    const fx = box.pendingFx.get(id);
    if (fx) { box.pendingFx.delete(id); for (const f of fx) applyFx(msg, f); }
    voArrived(s, box, id, t, false);
    const mine = msg.s === s.me;
    if (mine) joinThread(s, t);
    if (draw) renderThreadMessage(s, t, msg);
    if (live && !mine) queueAck(s, msg.id, "delivered");
    if (live && !mine && (!open || away()) && canSee(s, t.chId)) {
      t.unread++; // on the thread bar; the channel's own badge doesn't count it (only a dot in the sidebar)
      if (shouldNotify(s, t.chId, msg, { participant: t.mine || mentionsMe(msg.t, msg.ev, s) })) alertFor(s, t.chId, msg, t);
      if (S.current === s.id) { renderSide(); renderThreadsBtn(s); }
    }
    if (!box.batch) refreshThreadBar(s, t);
    return;
  }

  if (kind === "vote") { if (gate.ok) fxNote(box, p.s, id, p.n); if (onVote(box, row, p) && draw) scheduleThreadRender(); return; } // poll votes
  if (kind === "seen") { if (gate.ok) voSeenRow(s, box, row, p, t); return; } // view-once: signed only

  if (kind === "edit" || kind === "del" || kind === "react") {
    const f = {
      k: kind, s: String(p.s || ""), n: clean(p.n, 30) || "someone", at: row.created_at, rid: id,
      t: typeof p.t === "string" && p.t.trim() ? p.t.slice(0, MAX_LEN) : null,
      e: oneEmoji(p.e), on: p.on !== false,
    };
    govFx(f, gate, p);
    if (f.v) fxNote(box, f.s, id, f.n); // receipts: their app had this channel/thread up to this row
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
    // a thread on a disappearing message disappears with it (exp: the start event's, or the parent's)
    const parent = boxFor(s, chId).byId.get(ref);
    const exp = Math.min(...[expField(p.exp), parent && parent.exp].filter((x) => x > 0), Infinity);
    Object.assign(t, {
      chId, ref, starter: sender, starterN: clean(p.n, 30) || "someone", at: row.created_at, stub: false,
      name: clean(p.name, THREAD_NAME_MAX) || "thread", nameAt: row.created_at, exp: exp < Infinity ? exp : 0, tags: postTags(p.tags), tagsAt: row.created_at,
      startRow: String(row.id), // view-once: its start row's expiry goes forward with the parent (voAsk)
    });
    expTrack(t.exp);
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
  const f = { k: p.k, s: sender, at: row.created_at, chId, name: clean(p.name, THREAD_NAME_MAX), closed: p.closed === true, tags: postTags(p.tags) };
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
    if (!f.closed) t.reopenAt = f.at; // reopening un-archives (channel features)
  } else if (f.k === "thread-tags") { // a forum post's tags (channel features): like a rename
    if (f.at < t.tagsAt || !canRenameThread(s, t, f.s)) return;
    t.tags = f.tags; t.tagsAt = f.at;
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
      ackLoaded(s, box, t.chId); // receipts, like loadChannel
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
  await ckBeforeSend(s, t.chId);
  const body = { ...payload, n: S.name, s: s.me };
  if ((body.k || "msg") === "msg") body.es = PACK_KEYS.has(S.emoji) ? S.emoji : "native";
  outExp(s, t.chId, t, body);
  const signed = await signEvent(s, t.room, body);
  const row = await sendSealed(s, t.room, signed, c.plain ? "plain" : { c: t.chId });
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
  const dis = disappearCmd(text);
  text = dis.text;
  const payload = { k: "msg", t: text };
  if (dis.sec) payload.exp = nowSrv() + dis.sec * 1000;
  if (SILENT_RE.test(text)) { payload.t = text.replace(SILENT_RE, "").trim(); payload.sl = true; }
  else if (IMPORTANT_RE.test(text)) { payload.t = text.replace(IMPORTANT_RE, "").trim(); payload.im = true; }
  if (!payload.t && !T.attach.length) return;
  const wait = threadSlowLeft(s, t); // the channel's thread slowmode
  if (wait) throw quietError(`Slowmode: you can send again in ${fmtLeft(wait)}`);
  lastSentThread.set(t.id, Date.now());
  if (st && st.mode === "reply") { payload.re = st.id; replyExp(t.box, payload); }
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
  const name = await ask({ title: "Start a thread", hint: `On ${m.n}'s message. Its replies go in a side panel.`, value: def, placeholder: "Thread name", ok: "Start thread", max: THREAD_NAME_MAX,
    run: async (n) => {
      if (threadOf(s, m.id)) return; // someone was quicker: open theirs
      await sendEvent(s, chId, { k: "thread", id: rand(12), ref: m.id, name: clean(n, THREAD_NAME_MAX) || def });
      if (!threadOf(s, m.id)) throw quietError("you can't start threads here");
    }, fb: { busy: "Starting…", done: "Started", fail: "Thread not started" } });
  if (name === null) return;
  const t = threadOf(s, m.id);
  if (t) await openThread(s, t.id);
}
async function renameThreadFlow(s, t) {
  if (!t || !canRenameThread(s, t, s.me)) return;
  await ask({ title: "Rename thread", value: t.name, ok: "Save", max: THREAD_NAME_MAX, run: async (n) => {
    const name = clean(n, THREAD_NAME_MAX);
    if (!name || name === t.name) return;
    await sendEvent(s, t.chId, { k: "thread-name", id: t.id, name });
    if (t.name !== name) throw quietError("you can't rename this thread");
  }, fb: { done: "Renamed", fail: "Not renamed" } });
}
function setThreadClosed(s, t, closed) {
  if (!t || !canCloseThread(s, t, s.me) || (t.closed === closed && (closed || !threadArchived(s, t)))) return; // (reopen an archived one: channel features)
  withFeedback(null, async () => {
    await sendEvent(s, t.chId, { k: "thread-state", id: t.id, closed });
    if (t.closed !== closed) throw quietError("you can't " + (closed ? "close" : "reopen") + " this thread");
  }, { done: closed ? "Thread closed. People can still read it" : "Thread reopened", fail: closed ? "Not closed" : "Not reopened" });
}

// ---- panel
async function openThread(s, id) {
  const t = s.thr && s.thr.byId.get(id);
  if (!t || t.stub || t.lost || !s.channels.has(t.chId)) return toast("That thread isn't loaded");
  if (t.gone) return toast("That thread disappeared");
  if (S.current !== s.id) await openServer(s.id, t.chId);
  else if (s.current !== t.chId) await openChannel(s, t.chId);
  if (curThread() !== t) { closeThread(); $("tText").value = ""; }
  T.s = s; T.id = id;
  restoreDraft("thread");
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
  stashDraft("thread"); draftCtx.thread = null;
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
  if (isPostChan(s, t.chId)) return scheduleRender(); // a forum / media channel's post list (channel features)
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
  const shut = (t) => t.closed || threadArchived(s, t); // archived ones go with the closed ones (channel features)
  const open = list.filter((t) => !shut(t)).sort(recent), closed = list.filter(shut).sort(recent);
  const item = (t) => {
    if (!t.box.loaded) loadThread(s, t);
    const n = threadCount(t);
    const bits = [t.name, t.box.loaded ? `${n}${t.box.more ? "+" : ""} msg` : "", fmtAgo(threadLastAt(t)), t.unread ? `${t.unread} new` : ""];
    return { label: bits.filter(Boolean).join(" · "), icon: t.closed ? "🔒" : threadArchived(s, t) ? "🗄" : "🧵", run: () => openThread(s, t.id) };
  };
  openMenu(r.left, r.bottom + 4, [
    { title: `Threads in #${c.name}` },
    ...open.map(item),
    closed.length && "-",
    closed.length && { title: "Closed and archived" },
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
  postThreadHead(s, t); // a forum post's tags, archived threads (channel features)
  const canPost = canPostInThread(s, t, s.me);
  if (!canPost) setThreadCompose(null);
  $("tComposer").hidden = !canPost;
  $("tTray").hidden = !canPost || !T.attach.length;
  $("tClosed").hidden = canPost;
  $("tReopen").hidden = !(t.closed && mayClose);
  $("threadPlain").hidden = !(c && c.plain);
  const ts = c && s.g && s.g.secured ? (chanOf(s.g, c.id) || {}).tslow : 0; // the channel's thread slowmode
  $("tText").placeholder = ts ? `Message this thread · 🐢 slowmode ${fmtSlow(ts)}${slowExemptAt(s.g, s.me, c.id) ? " (you're exempt)" : ""}` : "Message this thread";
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
  seenDraw(s, t.box, log, false);
  if (!keep || atBottom) log.scrollTop = log.scrollHeight; else log.scrollTop = prevTop;
}
function threadIntro(s, t, c) {
  const intro = document.createElement("div"); intro.className = "intro thread-intro";
  const h = document.createElement("h2"); h.textContent = "🧵 " + t.name;
  const p = document.createElement("p");
  p.textContent = `${t.starterN} started this thread in ${c.plain ? "🔓" : "#"}${c.name}.` + (t.box.loaded ? "" : " Loading…");
  intro.append(h, p);
  const parent = boxFor(s, t.chId).byId.get(t.ref);
  if (parent && !parent.deleted && isPostChan(s, t.chId)) { // a forum / media post: the whole first message (channel features)
    const op = mkEl("div", { class: "forum-op" });
    op._last = null; op._markerDone = true;
    appendMessage(s, boxFor(s, t.chId), parent, op);
    for (const x of op.querySelectorAll(".thread-bar, .day")) x.remove();
    intro.append(postTagChips(s, t), op);
  } else if (parent && !parent.deleted) {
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
  seenSoon();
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
  setThreadCompose({ mode: "reply", id: m.id, n: m.n, x: m.exp || 0 });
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
      if (!err.quiet) console.error(err);
      toast(err.message === "closed" ? "This thread is closed" : err.quiet || /upload|set up|disappear/i.test(err.message || "") ? err.message : "Couldn't send, check your connection");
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
//   {k:"read", s, n, ids, ts}                    only when the server's receipts setting is "read":
//                                                messages that were on screen in a focused tab; ts: when
//                                                (ms, sender's clock, same order as ids; older apps leave it out)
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
function applyServerSetting(s, key, value, m = null) {
  // protected servers: join requests through invites are let in automatically, or by a moderator
  if (key === "approval" && (value === "auto" || value === "manual")) s.g.approval = value;
  if (key === "receipts" && Object.prototype.hasOwnProperty.call(RECEIPTS, value)) {
    s.receipts = value;
    if (s.ready) refreshDelivery();
  }
  // view-once mode (see that section): {value: "on"|"off", grace, max}; it also forces receipts to "read"
  if (key === "viewonce" && (value === "on" || value === "off")) voSet(s, value, m || {});
}
// view-once mode forces "read" for the whole server, whatever the receipts setting says
const receiptsMode = (s) => (s.vo || s.receipts === "read" ? "read" : "delivered");
function receiptsMenu(s, x, y) {
  const now = receiptsMode(s);
  const pick = (k) => {
    if (s.vo) return toast("Locked while view-once mode is on: everyone's reads are shown");
    if (k === now || !canManageServer(s, s.me)) return;
    withFeedback(null, () => sendGov(s, { k: "server-setting", key: "receipts", value: k }), { done: "Message receipts: " + RECEIPTS[k], fail: "Setting not changed" });
  };
  openMenu(x, y, [
    { title: "Message receipts" + (s.vo ? " (locked by view-once mode)" : "") },
    { label: RECEIPTS.delivered + ": ✓✓ when it reached someone", icon: now === "delivered" ? "✓" : s.vo ? "🔒" : "", run: () => pick("delivered") },
    { label: RECEIPTS.read + ": also who read it", icon: now === "read" ? "✓" : "", run: () => pick("read") },
    s.vo && { label: "View-once mode is on: every member's Hive reports what they've seen. Turn it off in Server settings → View-once mode to change this.", icon: "👁", run: () => openServerSettings(s, "viewonce") },
  ]);
}

// ---- optimistic sending
// where: {chId} for a channel or {t: thread}; attach: files from the composer (uploaded here)
function sendOptimistic(s, where, payload, attach = []) {
  const t = where.t || null;
  const box = t ? t.box : boxFor(s, where.chId);
  // the composer's ⏱ (one message), then the channel's timer: shown on the "sending" copy too
  const k = t ? "thread" : "main";
  if (payload.exp == null && DIS.next[k]) payload.exp = nowSrv() + DIS.next[k] * 1000;
  if (DIS.next[k]) { DIS.next[k] = 0; disDraw(k); }
  outExp(s, t ? t.chId : where.chId, t, payload);
  const cn = rand(9);
  payload.cn = cn;
  const m = {
    id: "local:" + cn, local: true, cn, state: "sending", error: "", at: new Date().toISOString(),
    s: s.me, n: S.name || "someone", t: payload.t || "", files: [], re: payload.re || null,
    edited: false, deleted: false, reacts: null, es: PACK_KEYS.has(S.emoji) ? S.emoji : "native",
    sl: payload.sl === true, im: payload.im === true, th: t ? t.id : undefined,
    exp: payload.exp || 0, rex: payload.rex || 0,
    upNames: attach.map((a) => a.name), send: { where, payload, attach },
  };
  expTrack(m.exp);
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
      await ckBeforeSend(s, where.t ? where.t.chId : where.chId); // files go under the channel's newest key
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
// (who read it: their pictures under it or further down, see "seen heads"; markDelivery leaves it to them)
// It reached someone when: their app acked it or a later message here (acks are live only, and an app acks
// the newest message per person when it loads a channel); or, from the rows themselves (so also after a
// reload, from older apps, and when I was offline as the acks went out): they posted after it, reacted to
// it or a later message, or sent any other signed row here after it (edit, delete, vote).
function deliveryOf(s, box, m) {
  const by = new Map(), i = box.rows.indexOf(m), num = Number(m.id);
  const add = (uid, n) => { if (uid && uid !== s.me && !by.has(uid)) by.set(uid, n || ""); };
  for (let j = i; j >= 0 && j < box.rows.length; j++) {
    const r = box.rows[j];
    if (r.local) continue;
    const got = receipts.get(r.id);
    if (got) for (const [uid, x] of got) add(uid, x.n);
    if (j > i) add(r.s, r.n);
    if (r.rxBy) for (const [uid, x] of r.rxBy) add(uid, x.n);
  }
  if (box.fxBy) for (const [uid, x] of box.fxBy) if (x.id > num) add(uid, x.n);
  if (by.size) return { kind: "delivered", text: "✓✓ Delivered", title: "Received by " + [...by].map(([uid, n]) => dispName(s, uid, n)).join(", ") };
  return { kind: "sent", text: "✓ Sent", title: "Saved on the server. Nobody else's app has picked it up yet" };
}
// only: called from appendMessage for message `only`; does nothing unless that's my last one
function markDelivery(s, box, log, only) {
  const m = lastMine(s, box);
  if (only && only !== m) return;
  for (const el of log.querySelectorAll(".dstat")) el.remove();
  if (!m || m.vo) return; // a view-once message has its own "seen by" line (voLine)
  if (seenCovers(s, box, m)) return; // seen: the heads say it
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
  if (s.current) { const box = boxFor(s, s.current); seenDraw(s, box, $("log"), true); markDelivery(s, box, $("log")); }
  const t = curThread();
  if (t && T.s === s) { seenDraw(s, t.box, $("threadLog"), true); markDelivery(s, t.box, $("threadLog")); }
}

// ---- acks
// at: when I read it (a read ack carries the times in `ts`, next to `ids`; seen heads show them)
function queueAck(s, id, kind, at = Date.now()) {
  if (!s.conn || !s.conn.ack) return;
  if (kind === "read" && receiptsMode(s) !== "read") return; // privacy: no read acks unless the server is set to it
  let q = ackQ.get(s.id);
  if (!q) { q = { delivered: new Set(), read: new Set(), at: new Map(), timer: 0 }; ackQ.set(s.id, q); }
  q[kind].add(String(id));
  if (kind === "read") q.at.set(String(id), at);
  if (!q.timer) q.timer = setTimeout(() => flushAcks(s), 1500);
}
async function flushAcks(s) {
  const q = ackQ.get(s.id);
  ackQ.delete(s.id);
  if (!q || S.servers.get(s.id) !== s) return;
  for (const k of ["delivered", "read"]) {
    if (!q[k].size || (k === "read" && receiptsMode(s) !== "read")) continue;
    const all = [...q[k]].slice(-1000); // 200 per broadcast (what an app takes from one), the newest last
    for (let i = 0; i < all.length; i += 200) try {
      const ids = all.slice(i, i + 200);
      const sl = await sealLive(s, "ack:" + s.id, { k, s: s.me, n: S.name || "someone", ids, ...(k === "read" ? { ts: ids.map((id) => q.at.get(id) || 0) } : {}) });
      if (sl) s.conn.ack(sl.iv, sl.ct);
    } catch (e) { console.error(e); }
  }
}
// a signed edit/delete/reaction/vote row by uid (row id rid) in this channel or thread: their app had it up to
// there, so my messages before it reached them (deliveryOf)
function fxNote(box, uid, rid, n) {
  const id = Number(rid);
  if (typeof uid !== "string" || !uid || !(id > 0)) return;
  const o = (box.fxBy ||= new Map()).get(uid);
  if (!o || o.id < id) box.fxBy.set(uid, { id, n: clean(n, 30) });
}
// the newest message of each other person in a box: a delivered ack for these tells every sender's app that
// it reached me (also older apps, which only look for an ack of their own last message's id)
function dlvLatest(s, box) {
  const out = [], who = new Set();
  for (let i = box.rows.length - 1; i >= 0 && out.length < 100; i--) {
    const r = box.rows[i];
    if (r.local || r.deleted || r.s === s.me || who.has(r.s) || !/^\d{1,18}$/.test(r.id)) continue;
    who.add(r.s); out.push(r.id);
  }
  return out;
}
// delivered acks for what a box holds: after its history loaded (live rows are acked as they arrive), and
// again when someone comes online or asks (seenReack)
function ackLoaded(s, box, chId) {
  if (!chId || !canSee(s, chId)) return;
  for (const id of dlvLatest(s, box)) queueAck(s, id, "delivered");
}
// My app may have missed acks: the socket was down (a phone asleep, a network switch) while others' apps sent
// them, and a reconnect doesn't change presence, so nobody re-sends on their own. Ask: {k:"want", s} on the ack
// channel; newer apps answer with seenReack, older ones ignore it (no ids). At most every 15 s per server.
const ACKASK = new Map();
async function askAcks(s) {
  if (!s.conn || !s.conn.ack || Date.now() - (ACKASK.get(s.id) || 0) < 15000) return;
  try {
    const sl = await sealLive(s, "ack:" + s.id, { k: "want", s: s.me });
    if (sl) { ACKASK.set(s.id, Date.now()); s.conn.ack(sl.iv, sl.ct); }
  } catch (e) { console.error(e); }
}
// back to the tab (phones): ask again when my last message in what's on screen still waits for its receipt
function askAcksIfWaiting() {
  const s = cur();
  if (!s || !s.ready || document.hidden) return;
  const waiting = (box) => { const m = box && lastMine(s, box); return !!m && !m.vo && !seenCovers(s, box, m) && (receiptsMode(s) === "read" || deliveryOf(s, box, m).kind === "sent"); };
  const t = curThread();
  if ((s.current && waiting(boxFor(s, s.current))) || (t && T.s === s && waiting(t.box))) askAcks(s);
}
async function onAck(s, p) {
  let a;
  try { a = await unsealLive(s, "ack:" + s.id, p.iv, p.ct); } catch { return; }
  if (!a || typeof a.s !== "string" || a.s === s.me) return;
  if (a.k === "want") { seenReack(s, 3000); return; } // someone missed acks: how far I've got, again
  if (!Array.isArray(a.ids)) return;
  const read = a.k === "read";
  a.ids.slice(0, 200).forEach((raw, i) => {
    if (typeof raw !== "string" && typeof raw !== "number") return;
    const id = String(raw);
    let got = receipts.get(id);
    if (!got) { got = new Map(); receipts.set(id, got); }
    const prev = got.get(a.s);
    got.set(a.s, { n: clean(a.n, 30) || "someone", read: read || !!(prev && prev.read) });
    if (read) seenAck(s, a.s, id, seenTime(a.ts, i), clean(a.n, 30)); // seen heads (kept even while the server's settings are still loading; drawn only in "read" servers)
  });
  while (receipts.size > 5000) receipts.delete(receipts.keys().next().value);
  refreshDelivery();
}
// Read acks ("read" servers only): messages from others that are on screen in a visible, focused tab.
// The same scan marks view-once messages as seen (voSeenQueue: a durable, signed "seen" row per batch).
function scanReads() {
  if (document.hidden || !document.hasFocus()) return;
  const s = cur();
  if (!s) return;
  const rm = receiptsMode(s) === "read", vo = voEver(s); // vo: messages sent while the mode was on may be here
  if (!rm && !vo) return;
  const scan = (log, box, chId, t) => {
    const r = log.getBoundingClientRect();
    if (log.hidden || !r.height) return;
    for (const el of log.querySelectorAll(".msg")) {
      const e = el.getBoundingClientRect();
      if (e.bottom < r.top || e.top > r.bottom) continue;
      const m = box.byId.get(el.dataset.id);
      if (!m || m.local || m.s === s.me) continue;
      if (vo && m.vo && !voSeenBy(box, m.id, s.me)) voSeenQueue(s, box, m, chId, t);
      if (!rm || readSent.has(m.id)) continue;
      readSent.add(m.id);
      queueAck(s, m.id, "read");
      seenNote(s, t ? "t:" + t.id : chId, s.me, m.id, Date.now(), ""); // how far I've read: sent again when someone comes online
    }
  };
  const t = curThread();
  const paneOpen = t && T.s === s && !$("threadPane").hidden;
  if (s.current && !(paneOpen && phoneLayout())) scan($("log"), boxFor(s, s.current), s.current, null); // on a phone the panel covers the chat
  if (paneOpen) scan($("threadLog"), t.box, t.chId, t);
  if (readSent.size > 10000) readSent.clear();
}
function wireReceipts() {
  let timer = 0;
  const soon = () => { clearTimeout(timer); timer = setTimeout(scanReads, 400); };
  $("log").addEventListener("scroll", soon, { passive: true });
  $("threadLog").addEventListener("scroll", soon, { passive: true });
  window.addEventListener("focus", soon);
  document.addEventListener("visibilitychange", soon);
  document.addEventListener("visibilitychange", () => setTimeout(askAcksIfWaiting, 1000)); // after a phone's socket is back
  setInterval(scanReads, 2000); // picks up new messages and channel switches
}

// ---------- seen heads: how far each person has read, as little pictures (Messenger / Instagram style) ----------
// Servers (and DMs, groups) whose receipts are "read" (or view-once mode): every member's picture sits once per
// channel or thread, under the last message they've read, and slides down as they read on. Never my own;
// nobody who left or was banned; nothing at all while receipts are "Received only". Hover a head: "Seen by
// <name> · <time>". Click/tap a row of heads: everyone who has seen that message. More than SEEN_MAX
// people on one message: the latest ones and "+N". My last message keeps "✓ Sent" / "✓✓ Delivered" until
// someone has read it (markDelivery → seenCovers).
// Where positions come from, per channel or thread ("key": the channel id, or "t:" + thread id):
//   read acks (live only, see "acks") → seenAck; an ack for a message this tab hasn't loaded waits in
//   SEEN.loose until that channel is drawn;  view-once seen rows (box.seenBy);  someone's own later message
//   (they've seen everything up to it; only for people known to read here, so a reload doesn't scatter heads).
// Acks aren't stored in the database, so the positions are kept per server in localStorage ("hive-seen-<server
// id>": {key: {uid: [message id, seen at (ms, my clock), name]}}, my own too) and survive a reload. When someone
// comes online my app sends my latest read message per channel/thread again (seenReack), so people who were
// offline catch up. Nobody online when I read and I'm gone before they come back: they don't learn it.
const SEEN = { mem: new Map(), loose: new Map(), saveT: new Map(), reack: new Map(), timer: 0 };
const SEEN_MAX = 5;
const seenKey = (s) => "hive-seen-" + s.id;
function seenStore(s) {
  let st = SEEN.mem.get(s.id);
  if (!st) {
    st = store.json(seenKey(s), {});
    if (!st || typeof st !== "object" || Array.isArray(st)) st = {};
    SEEN.mem.set(s.id, st);
  }
  return st;
}
function seenSave(s) {
  if (SEEN.saveT.has(s.id)) return;
  SEEN.saveT.set(s.id, setTimeout(() => {
    SEEN.saveT.delete(s.id);
    if (S.servers.get(s.id) !== s) return; // left meanwhile
    const st = seenStore(s), newest = (b) => Math.max(0, ...Object.values(b).map((e) => e[1] || 0));
    const keys = Object.keys(st); // at most 80 channels/threads, 60 people each: the most recent
    if (keys.length > 80) for (const k of keys.sort((a, b) => newest(st[a]) - newest(st[b])).slice(0, keys.length - 80)) delete st[k];
    for (const b of Object.values(st)) {
      const us = Object.keys(b);
      if (us.length > 60) for (const u of us.sort((x, y) => b[x][1] - b[y][1]).slice(0, us.length - 60)) delete b[u];
    }
    store.set(seenKey(s), JSON.stringify(st));
  }, 1500));
}
// uid has read up to message id: true when that's further than known
function seenNote(s, key, uid, id, at, n) {
  if (!key || !UID_RE.test(uid || "") || !/^\d{1,18}$/.test(id)) return false;
  const st = seenStore(s), b = Object.prototype.hasOwnProperty.call(st, key) ? st[key] : (st[key] = {}), e = b[uid];
  if (Array.isArray(e) && Number(e[0]) >= Number(id)) return false;
  b[uid] = [id, at, n || (Array.isArray(e) ? e[2] : "")];
  seenSave(s);
  return true;
}
// a read ack's time for ids[i]: the sender's, if it's plausible
function seenTime(ts, i) {
  const t = Array.isArray(ts) ? Number(ts[i]) : 0, now = Date.now();
  return t > now - 90 * 86400000 && t < now + 60000 ? t : now;
}
// which channel or thread of this server a message is in (of what this tab has loaded)
function seenWhere(s, id) {
  for (const [chId, b] of s.msgs) if (b.byId.has(id)) return chId;
  if (s.thr) for (const t of s.thr.byId.values()) if (t.box && t.box.byId.has(id)) return "t:" + t.id;
  return null;
}
function seenAck(s, uid, id, at, n) {
  const key = seenWhere(s, id);
  if (key) return seenNote(s, key, uid, id, at, n);
  let l = SEEN.loose.get(s.id);
  if (!l) SEEN.loose.set(s.id, (l = new Map()));
  let by = l.get(id);
  if (!by) { l.set(id, (by = new Map())); if (l.size > 3000) l.delete(l.keys().next().value); }
  by.set(uid, { at, n });
}
function seenBoxKey(s, box) {
  if (box._sk) return box._sk;
  for (const [chId, b] of s.msgs) if (b === box) return (box._sk = chId);
  if (s.thr) for (const t of s.thr.byId.values()) if (t.box === box) return (box._sk = "t:" + t.id);
  return null;
}
// uid -> {num, at, n}: the furthest message each person is known to have read in this box
function seenKnown(s, box, key) {
  const out = new Map();
  const put = (uid, id, at, n) => {
    const num = Number(id), o = out.get(uid);
    if (num > 0 && (!o || num > o.num)) out.set(uid, { num, at: Number(at) || 0, n: typeof n === "string" ? n : "" });
  };
  const l = SEEN.loose.get(s.id);
  if (l && l.size) for (const [id, by] of l) {
    if (!box.byId.has(id)) continue;
    for (const [uid, e] of by) seenNote(s, key, uid, id, e.at, e.n);
    l.delete(id);
  }
  const st = seenStore(s), b = Object.prototype.hasOwnProperty.call(st, key) ? st[key] : null;
  if (b) for (const [uid, e] of Object.entries(b)) if (Array.isArray(e)) put(uid, e[0], e[1], e[2]);
  if (box.seenBy) for (const [id, by] of box.seenBy) for (const [uid, at] of by) put(uid, id, at - CLOCK.off, "");
  return out;
}
// where the heads go: rows: message id -> [{uid, n, at}] (oldest read first); deep: index in box.rows of the
// lowest message someone has read (also counting heads not drawn), -1 if none. One pass from the bottom.
// Besides the acks (seenKnown), the rows themselves say who has read what: a signed reaction means they saw that
// message, a signed reply that they read up to it; such people then count as readers here, so their own later
// messages place them too. That holds after a reload, from older apps, and when I was offline as they read.
function seenPlaces(s, box) {
  const res = { rows: new Map(), deep: -1 }, key = seenBoxKey(s, box);
  if (!key || receiptsMode(s) !== "read") return res;
  const known = seenKnown(s, box, key), g = s.g;
  const gone = (uid) => { const r = g && g.roster && g.roster.get(uid); return uid === s.me || !!(r && r.left) || !!(g && g.bans && g.bans.has(uid)); };
  const readers = new Set(known.keys());
  for (const r of box.rows) {
    if (r.local) continue;
    if (r.v && r.re) readers.add(r.s);
    if (r.rxBy) for (const uid of r.rxBy.keys()) readers.add(uid);
  }
  for (const uid of [...readers]) if (gone(uid)) { readers.delete(uid); known.delete(uid); }
  if (!readers.size) return res;
  const list = [...known].map(([uid, o]) => ({ uid, ...o })).sort((a, b) => b.num - a.num);
  const one = !!(s.dm && s.dm.kind === "dm"), now = nowSrv(), done = new Set();
  let p = 0, last = true;
  for (let i = box.rows.length - 1; i >= 0 && done.size < readers.size; i--) {
    const r = box.rows[i];
    if (r.deleted || (r.exp && r.exp <= now && !r.local)) continue; // not drawn: whoever read it goes on the one above
    const bottom = last;
    last = false;
    if (r.local || !/^\d{1,18}$/.test(r.id)) continue;
    const num = Number(r.id), here = [];
    let any = false;
    // their own message: they've seen everything up to it. No head on it when it's the last message, or in a 1-on-1 DM
    if (readers.has(r.s) && !done.has(r.s)) { done.add(r.s); any = true; if (!bottom && !one) here.push({ uid: r.s, n: r.n, at: Date.parse(r.at) || 0 }); }
    while (p < list.length && list[p].num >= num) { const e = list[p++]; if (!done.has(e.uid)) { done.add(e.uid); any = true; here.push(e); } }
    // they reacted to it: seen (the same rule for a reaction on their own message)
    if (r.rxBy) for (const [uid, x] of r.rxBy) if (readers.has(uid) && !done.has(uid)) { done.add(uid); any = true; if (!(uid === r.s && (bottom || one))) here.push({ uid, n: x.n, at: x.at }); }
    if (any && res.deep < 0) res.deep = i;
    if (here.length) res.rows.set(r.id, here.sort((a, b) => a.at - b.at));
  }
  return res;
}
// my message m has been read by someone (their head is on it or further down)
function seenCovers(s, box, m) {
  if (receiptsMode(s) !== "read") return false;
  const d = seenPlaces(s, box).deep;
  return d >= 0 && d >= box.rows.lastIndexOf(m);
}
const seenSig = (l) => l.map((e) => e.uid + ":" + e.at).join();
function seenFmt(at) {
  const d = new Date(at);
  return d.toDateString() === new Date().toDateString() ? fmtTime(d) : d.toLocaleDateString([], { day: "numeric", month: "short" }) + " " + fmtTime(d);
}
function seenHeads(s, box, id, list) {
  const nm = (e) => dispName(s, e.uid, e.n);
  const shown = list.length > SEEN_MAX ? list.slice(-(SEEN_MAX - 1)) : list; // the latest readers
  const more = list.length - shown.length;
  const el = mkEl("div", { class: "seen-heads", role: "button", tabindex: "0",
    "aria-label": "Seen by " + list.map(nm).join(", ") });
  el.dataset.sig = seenSig(list);
  for (const e of shown) {
    const h = memberAvatar(nm(e), e.uid, "avatar seen-head", s);
    h.dataset.uid = e.uid;
    h.title = "Seen by " + nm(e) + (e.at ? " · " + seenFmt(e.at) : "");
    el.append(h);
  }
  if (more) el.append(mkEl("span", { class: "seen-more", text: "+" + more, title: "Seen by " + list.slice(0, more).map(nm).join(", ") }));
  const open = (ev) => { ev.stopPropagation(); const r = el.getBoundingClientRect(); seenMenu(s, box, id, r.left, r.bottom + 4, el); };
  el.onclick = open;
  el.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(ev); } };
  return el;
}
// everyone who has seen message id (their head is on it or further down), latest first
function seenMenu(s, box, id, x, y, anchor) {
  const p = seenPlaces(s, box), i = box.rows.findIndex((r) => r.id === id), all = [];
  if (i >= 0) for (let j = box.rows.length - 1; j >= i; j--) all.push(...(p.rows.get(box.rows[j].id) || []));
  all.sort((a, b) => b.at - a.at);
  openMenu(x, y, [{ title: all.length === 1 ? "Seen by" : `Seen by ${all.length}` },
    ...all.map((e) => ({ label: dispName(s, e.uid, e.n) + (e.at ? " · " + seenFmt(e.at) : ""), icon: "👁", run: () => openProfile(s, e.uid, e.n, anchor) }))]);
}
// draw the heads in a log (the channel's or the thread panel's), changing only what moved.
// anim: heads slide from where they were (not with reduced motion); a full redraw passes false
function seenDraw(s, box, log, anim) {
  const want = seenPlaces(s, box).rows;
  const move = anim && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pin = anim && log.scrollHeight - log.scrollTop - log.clientHeight < 30;
  const LIVE = ":scope > .msg > .body > .seen-heads:not(.gone)";
  const was = new Map();
  if (move) for (const h of log.querySelectorAll(LIVE + " > .seen-head")) was.set(h.dataset.uid, h.getBoundingClientRect());
  let gone = false;
  for (const c of log.querySelectorAll(LIVE)) {
    const id = c.closest(".msg").dataset.id, l = want.get(id);
    if (l && c.dataset.sig === seenSig(l)) { want.delete(id); continue; } // as it was
    if (l) continue; // redrawn below, in its place
    if (move) { c.classList.add("gone"); gone = true; setTimeout(() => c.remove(), 260); } // folds away
    else c.remove();
  }
  const fresh = [];
  for (const [id, l] of want) {
    const body = log.querySelector(`:scope > .msg[data-id="${CSS.escape(id)}"] > .body`);
    if (!body) continue;
    const el = seenHeads(s, box, id, l), old = body.querySelector(":scope > .seen-heads:not(.gone)"), ds = body.querySelector(":scope > .dstat");
    if (old) old.replaceWith(el);
    else if (ds) ds.replaceWith(el); // "✓✓ Delivered" turns into the heads, same height
    else {
      body.append(el);
      // moved from another message: this one opens while that one folds, so nothing jumps
      if (gone) { el.classList.add("grow"); void el.offsetHeight; requestAnimationFrame(() => el.classList.remove("grow")); }
    }
    fresh.push(el);
  }
  if (move && fresh.length) {
    const lr = log.getBoundingClientRect();
    for (const el of fresh) for (const h of el.querySelectorAll(".seen-head")) {
      const o = was.get(h.dataset.uid), n = h.getBoundingClientRect();
      if (o && o.bottom > lr.top && o.top < lr.bottom) {
        if (o.left !== n.left || o.top !== n.top) h.animate([{ transform: `translate(${o.left - n.left}px, ${o.top - n.top}px)` }, { transform: "none" }], { duration: 360, easing: "cubic-bezier(.2,.8,.2,1)" });
      } else if (!o) h.animate([{ opacity: 0, transform: "scale(.4)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "ease-out" });
    }
  }
  if (pin) log.scrollTop = log.scrollHeight;
}
// after one message was added to a log: the heads may move (someone's own message, the last-message rule)
function seenSoon() {
  if (SEEN.timer) return;
  SEEN.timer = setTimeout(() => { SEEN.timer = 0; refreshDelivery(); }, 50);
}
// someone came online (or asked, see askAcks): send again what I've received (delivered acks for the newest
// message per person in each channel/thread I have) and, in "read" servers, my latest read message per
// channel/thread with when I read it, so their app knows how far I've got. At most every `gap` ms per server
// (10 s; 3 s when asked), after a short random wait.
function seenReack(s, gap = 10000) {
  if (Date.now() - (SEEN.reack.get(s.id) || 0) < gap) return;
  SEEN.reack.set(s.id, Date.now());
  setTimeout(() => {
    if (S.servers.get(s.id) !== s) return;
    for (const [chId, b] of s.msgs) if (b.rows.length) ackLoaded(s, b, chId);
    if (s.thr) for (const t of s.thr.byId.values()) if (t.box && t.box.rows.length) ackLoaded(s, t.box, t.chId);
    if (receiptsMode(s) !== "read") return;
    for (const b of Object.values(seenStore(s))) { const e = b[s.me]; if (Array.isArray(e)) queueAck(s, e[0], "read", Number(e[1]) || Date.now()); }
  }, 500 + Math.random() * 2500);
}

// demo mode only: a handle for poking at the state from the console / tests
if (DEMO) window.hiveGov = { S, ID, P, can, iCan, permsIn, authAt, signEvent, sendMeta, canon, openServerSettings, enqueue, handleRow, seal, rawMeta, legacyServer };
if (DEMO) Object.assign(window.hiveGov, { createServer, joinSecret, setName, openServer, openProfile, editProfileDialog, saveProfile, uploadImage, cropImage, profileLocal, SD, CS, openChannelSettings, dispName, sendEvent, inviteUrl });
if (DEMO) window.hiveTest = { S, T, thr, shouldNotify, channelMode, canCloseThread, canRenameThread, canManageChannel, receipts, receiptsMode, scanReads, SEEN, seenPlaces, seenStore, seenReack, deliveryOf, askAcks, ackLoaded };
// demo only: protected servers, for tests (demoInsert: a direct insert with the public key, past the gate)
if (DEMO) window.hiveProt = { PROT, protectServer, rotateKey, createInvite, revokeInvite, joinInvite, serverRpc, demoInsert, demoDb, locked, curEpoch, sealRow, postRow, writeToken, grantJoin, openJoins, joinWhy, pendingJoins, JOINS, realDelete, keyMembers, inviteFrom, copyInvite, catchUp, readMeta };

// demo only: what an old client sends (unsigned), to test legacy servers and claims
async function rawMeta(s, obj) {
  const { iv, ct } = await seal(s.key, s.metaRoom, { ...obj, by: s.lme, n: S.name });
  const row = await s.rawSend(s.metaRoom, iv, ct); // old clients post straight in, under the old id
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

// =====================================================================
// Comfort: your status, custom status, notification levels, keyword alerts, quick switcher,
// keyboard shortcuts, appearance, server folders, and settings synced to your account.
// =====================================================================

// ---------- prefs ----------
// Per-user settings in localStorage key hive-prefs (synced to the account, see settingsSync):
//   status: "online" | "idle" | "dnd" | "invisible"  (what you picked; "online" goes idle by itself)
//   dndImportant: bool          /important (and important channels) still notify during DND
//   custom: {t, e, until} | null custom status text, emoji, and when it clears (ms, 0 = never)
//   notif: {s: {serverId: level}, c: {channelId: level}, d: level for servers you join}
//                               level: "all" | "mentions" | "none"
//   clock: "auto" | "24" | "12" message times
//   keywords: [string]          words that notify you like a mention
//   look: {compact, font, spacing, motion}
//   folders: [{id, name, color, open, ids: [serverId]}]
//   themes: [{id, name, c: {bg, panel, text, accent, on}}]  custom themes, colours only (theme.js)
//   bg: {k, c, g, img, dim, blur, op, all}  the background; an image itself stays in this browser
//   dmFrom: "servers" | "friends" | "none"   who can start a DM with me (friends and direct messages)
//   frFrom: "everyone" | "fof" | "servers" | "none"   who can send me friend requests
// Theme, emoji style and sound keep their own older keys (hive-theme...). Mute data stays in
// hive-mute-s-/hive-mute-c- too: "none" and a mute flag are the same thing.
const PREFS_KEY = "hive-prefs";
const STATUSES = { online: "Online", idle: "Idle", dnd: "Do not disturb", invisible: "Invisible" };
const LEVELS = { all: "All messages", mentions: "Only @mentions", none: "Nothing" };
const clampNum = (v, lo, hi, d) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
function normCustom(c) {
  if (!c || typeof c !== "object") return null;
  const t = clean(c.t, 80), e = oneEmoji(c.e) || "";
  const until = Number(c.until) > 0 ? Number(c.until) : 0;
  if ((!t && !e) || (until && until <= Date.now())) return null;
  return { t, e, until };
}
function normFolders(l) {
  if (!Array.isArray(l)) return [];
  const seen = new Set();
  return l.filter((f) => f && typeof f.id === "string" && !seen.has(f.id) && seen.add(f.id)).slice(0, 100).map((f) => ({
    id: f.id.slice(0, 40), name: clean(f.name, 40), color: /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : "#5865f2", open: f.open === true,
    ids: [...new Set((Array.isArray(f.ids) ? f.ids : []).filter((x) => typeof x === "string" && x.length < 100))].slice(0, 200),
  })).filter((f) => f.ids.length);
}
function normPrefs(o) {
  o = o && typeof o === "object" ? o : {};
  const levels = (m) => {
    const r = {};
    if (m && typeof m === "object") for (const [k, v] of Object.entries(m)) if (LEVELS[v] && k.length < 100 && k !== "__proto__") r[k] = v;
    return r;
  };
  const look = o.look && typeof o.look === "object" ? o.look : {};
  return {
    status: STATUSES[o.status] ? o.status : "online",
    dndImportant: o.dndImportant === true,
    custom: normCustom(o.custom),
    notif: { s: levels(o.notif && o.notif.s), c: levels(o.notif && o.notif.c), d: o.notif && LEVELS[o.notif.d] ? o.notif.d : "all" },
    keywords: Array.isArray(o.keywords) ? [...new Set(o.keywords.map((k) => clean(k, 60)).filter(Boolean))].slice(0, 50) : [],
    look: {
      compact: look.compact === true, font: clampNum(look.font, 12, 20, 15), spacing: clampNum(look.spacing, 0, 24, 10),
      motion: ["system", "reduce", "full"].includes(look.motion) ? look.motion : "system",
    },
    folders: normFolders(o.folders),
    clock: o.clock === "24" || o.clock === "12" ? o.clock : "auto",
    themes: HiveTheme.normThemes(o.themes),
    bg: HiveTheme.normWall(o.bg),
    dmFrom: ["servers", "friends", "none"].includes(o.dmFrom) ? o.dmFrom : "servers", // friends and direct messages (DM_FROM)
    frFrom: ["everyone", "fof", "servers", "none"].includes(o.frFrom) ? o.frFrom : "everyone", // (FR_FROM)
  };
}
const prefs = normPrefs(store.json(PREFS_KEY, {}));
function savePrefs() { store.set(PREFS_KEY, JSON.stringify(prefs)); }
// the dialogs of this section: <dialog class="acc-dlg cf-dlg">, made on first use
function cfDialog(id) {
  let dlg = $(id);
  if (!dlg) { dlg = document.createElement("dialog"); dlg.id = id; dlg.className = "acc-dlg cf-dlg"; document.body.append(dlg); }
  if (dlg.open) dlg.close();
  dlg.textContent = "";
  return dlg;
}
const elt = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };

// ---------- your status: online / idle / do not disturb / invisible ----------
// "online" turns into idle by itself after IDLE_MS without input (also while the tab is hidden).
// Sent in the encrypted presence payload: {n, s, idle, st, cs: {t, e, until}}. idle stays for older
// clients; invisible means not tracking presence at all (you can still read and send).
const IDLE_MS = 10 * 60 * 1000;
const activity = { last: Date.now(), auto: false };
function myStatus() { return prefs.status !== "online" ? prefs.status : activity.auto ? "idle" : "online"; }
const inDnd = () => myStatus() === "dnd";
function presenceExtra() {
  const st = myStatus();
  const out = { idle: st === "idle", st };
  if (prefs.custom) out.cs = prefs.custom;
  return out;
}
function retrackAll() { for (const s of S.servers.values()) trackMe(s).catch((e) => console.error(e)); }
// rechecks auto-idle and the custom status expiry; republishes presence when something changed
function refreshStatus(force) {
  const auto = Date.now() - activity.last >= IDLE_MS;
  let changed = auto !== activity.auto;
  activity.auto = auto;
  if (prefs.custom && prefs.custom.until && prefs.custom.until <= Date.now()) { prefs.custom = null; savePrefs(); changed = true; }
  if (changed || force) { retrackAll(); renderMe(); }
}
function bumpActivity() {
  activity.last = Date.now();
  if (activity.auto) refreshStatus();
}
function setStatus(st) {
  if (!STATUSES[st]) return;
  prefs.status = st;
  savePrefs();
  refreshStatus(true);
  toast(st === "dnd" ? "Do not disturb: no notification popups or sounds" : st === "invisible" ? "Invisible: you show as offline, but can still read and send" : "Status: " + STATUSES[st]);
}
function statusMenu(x, y) {
  const it = (k, icon, hint) => ({ label: (prefs.status === k ? "✓ " : "   ") + STATUSES[k] + (hint ? " · " + hint : ""), icon, run: () => setStatus(k) });
  openMenu(x, y, [
    { label: "Edit profile…", icon: "👤", run: editProfileDialog },
    "-",
    { title: "Status" },
    it("online", "🟢", "idle when away 10 min"), it("idle", "🌙"), it("dnd", "⛔", "no popups or sounds"), it("invisible", "⚪", "appear offline"),
    "-",
    { label: prefs.custom ? "Edit custom status" : "Set a custom status", icon: "💬", run: customStatusDialog },
    prefs.custom && { label: "Clear custom status", icon: "✕", run: () => setCustom(null) },
  ]);
}
// for the user area (bottom left): a status dot on the avatar and the custom status under the name
function renderMyStatus() {
  const av = $("meAvatar"), st = myStatus();
  av.dataset.st = st;
  av.title = "Status: " + STATUSES[st] + " (click to change)";
  av.setAttribute("aria-label", av.title);
  const el = $("meCustom");
  if (!el) return;
  el.textContent = "";
  el.hidden = !prefs.custom;
  if (prefs.custom) { el.append(customLine(prefs.custom)); el.title = (prefs.custom.e ? prefs.custom.e + " " : "") + prefs.custom.t; }
}
function customLine(cs) {
  const sp = elt("span", { className: "cstatus" });
  if (cs.e) sp.append(elt("span", { className: "cs-emoji", textContent: cs.e }));
  if (cs.t) sp.append(elt("span", { className: "cs-text", textContent: cs.t }));
  emojify(sp);
  return sp;
}
// member list bits: status class + name with the custom status under it
function memberStatusClass(li, m) {
  const st = m.st || (m.idle ? "idle" : "online");
  if (st !== "online") li.classList.add(st === "invisible" ? "offline" : st);
  li.title = st === "invisible" ? "Invisible (only you see yourself)" : STATUSES[st];
}
function memberText(m, nameEl) {
  const box = elt("div", { className: "mtext" }, nameEl);
  if (m.cs) box.append(customLine(m.cs));
  return box;
}
// what onPresence makes of one decrypted payload (older clients only send idle)
function presenceOf(m) {
  const st = STATUSES[m.st] && m.st !== "invisible" ? m.st : m.idle === true ? "idle" : "online";
  return { st, idle: st === "idle", cs: normCustom(m.cs) };
}

// ---------- custom status ----------
const CS_EXPIRY = [["30m", "30 minutes", 30 * 6e4], ["1h", "1 hour", 36e5], ["4h", "4 hours", 4 * 36e5], ["today", "Today", 0], ["never", "Don't clear", 0]];
const CS_EMOJI = ["🙂", "💻", "🎮", "🍕", "☕", "😴", "🏖️", "🤒", "📚", "🎧", "🚗", "🐝"];
function setCustom(cs) {
  prefs.custom = normCustom(cs);
  savePrefs();
  refreshStatus(true);
}
// "Clear after" choice (CS_EXPIRY key) → until (ms, 0 = never)
function csUntil(key) {
  const opt = CS_EXPIRY.find((o) => o[0] === key) || CS_EXPIRY[0];
  if (opt[0] === "today") { const d = new Date(); d.setHours(24, 0, 0, 0); return d.getTime(); }
  return opt[2] ? Date.now() + opt[2] : 0;
}
function customStatusDialog() {
  const dlg = cfDialog("dlgStatus");
  const c = prefs.custom || { t: "", e: "", until: 0 };
  const emoji = elt("input", { className: "cs-emoji-in", value: c.e, maxLength: 16, placeholder: "🙂", autocomplete: "off" });
  emoji.setAttribute("aria-label", "Status emoji");
  const text = elt("input", { value: c.t, maxLength: 80, placeholder: "What's up?", autocomplete: "off" });
  text.setAttribute("aria-label", "Status text");
  const quick = elt("div", { className: "cs-quick" });
  for (const e of CS_EMOJI) { const b = elt("button", { type: "button", textContent: e, title: e }); b.onclick = () => { emoji.value = e; text.focus(); }; quick.append(b); }
  emojify(quick);
  const sel = elt("select", { className: "cf-select" });
  for (const [v, label] of CS_EXPIRY) sel.append(elt("option", { value: v, textContent: label }));
  sel.value = prefs.custom && !c.until ? "never" : "today";
  const err = elt("p", { className: "acc-err", hidden: true });
  const save = elt("button", { className: "primary", type: "submit", textContent: "Save" });
  const cancel = elt("button", { type: "button", className: "ghost", textContent: "Cancel" });
  const clear = elt("button", { type: "button", className: "ghost", textContent: "Clear status" });
  const form = elt("form", { noValidate: true },
    elt("h3", { textContent: "Set a custom status" }),
    elt("p", { className: "muted", textContent: "Shows under your name in the member list, for everyone in your servers (encrypted, like your name)." }),
    elt("div", { className: "cs-row" }, emoji, text), quick,
    elt("label", { className: "cf-field" }, elt("span", { textContent: "Clear after" }), sel),
    err,
    elt("div", { className: "row end" }, prefs.custom ? clear : null, cancel, save));
  cancel.onclick = () => dlg.close();
  clear.onclick = () => { setCustom(null); dlg.close(); toast("Custom status cleared"); };
  form.onsubmit = (e) => {
    e.preventDefault();
    const ev = emoji.value.trim();
    const em = ev ? oneEmoji(ev) : "";
    if (ev && !em) { err.textContent = "Use a single emoji (or leave it empty)."; err.hidden = false; return; }
    if (!em && !clean(text.value, 80)) { setCustom(null); dlg.close(); return; }
    setCustom({ t: text.value, e: em || "", until: csUntil(sel.value) });
    dlg.close();
    toast("Custom status set");
  };
  dlg.append(form);
  dlg.showModal();
  text.focus();
}

// ---------- notification levels: All messages / Only @mentions / Nothing ----------
// Server default + per-channel override. A mute flag (hive-mute-s-/c-, also what older versions
// wrote) means Nothing; choosing Nothing sets it, anything else clears it.
function serverLevel(sid) { return muted.server(sid) ? "none" : prefs.notif.s[sid] === "mentions" ? "mentions" : "all"; }
function channelOverride(chId) {
  if (muted.channel(chId)) return "none";
  const l = prefs.notif.c[chId];
  return l === "all" || l === "mentions" ? l : null; // a stored "none" without the flag was unmuted elsewhere
}
function notifLevel(s, chId) { return channelOverride(chId) || chanDefaultLevel(s, chId) || serverLevel(s.id); } // (the channel's default level: channel features)
// level null (channels only): follow the server's default
function setLevel(kind, id, level) {
  const map = kind === "s" ? prefs.notif.s : prefs.notif.c;
  if (!level || (kind === "s" && level === "all")) delete map[id]; else map[id] = level;
  const k = `hive-mute-${kind}-${id}`;
  if (level === "none") store.set(k, "1"); else store.del(k);
  savePrefs();
  renderRail(); if (cur()) renderSide();
}
// the level a server I join starts at (servers I already have keep theirs)
function setDefaultLevel(level) { if (!LEVELS[level]) return; prefs.notif.d = level; savePrefs(); }
function setClock(v) { prefs.clock = v === "24" || v === "12" ? v : "auto"; savePrefs(); renderLog({ keep: true }); }
const LEVEL_ICON = { all: "🔔", mentions: "@", none: "🔕" };
function levelMenuItem(kind, s, id, x, y) {
  const lvl = kind === "s" ? serverLevel(id) : notifLevel(s, id);
  const own = kind === "c" && !channelOverride(id) ? " (server default)" : "";
  return { label: `Notify me: ${LEVELS[lvl]}${own}…`, icon: LEVEL_ICON[lvl], run: () => levelMenu(kind, s, id, x, y) };
}
function levelMenu(kind, s, id, x, y) {
  const c = kind === "c" ? s.channels.get(id) : null;
  if (kind === "c" && !c) return;
  const now = kind === "s" ? serverLevel(id) : channelOverride(id);
  const where = c ? "#" + c.name : s.name;
  const pick = (l) => {
    setLevel(kind, id, l);
    toast(l ? `${where}: ${LEVELS[l]}` + (l === "none" ? " (only /important still gets through)" : "") : `${where}: follows the server (${LEVELS[serverLevel(s.id)]})`);
  };
  openMenu(x, y, [
    { title: `Notify me in ${where}` },
    c && { label: `${now === null ? "✓ " : "   "}Use server default (${LEVELS[serverLevel(s.id)]})`, icon: "↺", run: () => pick(null) },
    ...Object.keys(LEVELS).map((l) => ({ label: (now === l ? "✓ " : "   ") + LEVELS[l], icon: LEVEL_ICON[l], run: () => pick(l) })),
  ], c ? $("channelList").querySelector(`li[data-channel="${CSS.escape(id)}"]`) : null);
}
// mentions (and keyword alerts) since the channel was last read, for the quick switcher
function countMention(s, chId) {
  const m = s.mentions || (s.mentions = new Map());
  m.set(chId, (s.unread.get(chId) || 0) <= 1 ? 1 : (m.get(chId) || 0) + 1); // unread just started: start over
}
function mentionsOf(s, chId) { return s.unread.get(chId) && s.mentions ? s.mentions.get(chId) || 0 : 0; }

// ---------- keyword alerts ----------
// prefs.keywords: whole words or phrases, any case. A message with one notifies like a mention
// (see shouldNotify) and the word is highlighted.
let kwCache = { key: null, re: null };
function keywordRe() {
  const key = prefs.keywords.join("\n");
  if (kwCache.key !== key) {
    const alts = prefs.keywords.slice().sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    kwCache = { key, re: alts ? new RegExp("(?<![\\p{L}\\p{N}_])(?:" + alts + ")(?![\\p{L}\\p{N}_])", "giu") : null };
  }
  return kwCache.re;
}
function keywordHit(text) {
  const re = keywordRe();
  if (!re || !text) return false;
  re.lastIndex = 0;
  return re.test(text);
}
// wraps keywords in <mark class="kw"> (not in code or links); true when there was one
function highlightKeywords(el) {
  const re = keywordRe();
  if (!re) return false;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement && n.parentElement.closest("code, pre, a, mark") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walk.nextNode()) nodes.push(walk.currentNode);
  let hit = false;
  for (const n of nodes) {
    const t = n.nodeValue;
    re.lastIndex = 0;
    if (!re.test(t)) continue;
    const frag = document.createDocumentFragment();
    let i = 0;
    re.lastIndex = 0;
    for (const m of t.matchAll(re)) {
      if (m.index > i) frag.append(t.slice(i, m.index));
      frag.append(elt("mark", { className: "kw", textContent: m[0] }));
      i = m.index + m[0].length;
    }
    if (i < t.length) frag.append(t.slice(i));
    n.replaceWith(frag);
    hit = true;
  }
  return hit;
}
// text: words or phrases, one per line (or comma separated); saves prefs and redraws the highlights
function setKeywords(text) {
  prefs.keywords = normPrefs({ keywords: String(text).split(/\n|,/) }).keywords;
  savePrefs();
  renderLog({ keep: true });
  toast(prefs.keywords.length ? `${prefs.keywords.length} keyword alert${prefs.keywords.length > 1 ? "s" : ""} saved` : "Notification settings saved");
}
function notifDialog() {
  const dlg = cfDialog("dlgNotif");
  const kw = elt("textarea", { className: "cf-text", rows: 5, value: prefs.keywords.join("\n"), placeholder: "release\nbeekeeping\nmy nickname" });
  kw.setAttribute("aria-label", "Keyword alerts, one per line");
  const imp = elt("input", { type: "checkbox", checked: prefs.dndImportant });
  const save = elt("button", { className: "primary", type: "submit", textContent: "Save" });
  const cancel = elt("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = () => dlg.close();
  const form = elt("form", { noValidate: true },
    elt("h3", { textContent: "Notifications" }),
    elt("div", { className: "acc-field" }, elt("span", { textContent: "Keyword alerts" }),
      elt("p", { className: "muted", textContent: "One word or phrase per line. A message with one of them notifies you like an @mention (unless the channel is set to Nothing) and the word is highlighted." }), kw),
    elt("label", { className: "check" }, imp, elt("span", { textContent: "Let /important messages and important channels through Do not disturb" })),
    elt("p", { className: "muted", textContent: "Per server or channel: right-click it → Notifications (All messages, Only @mentions, Nothing)." }),
    elt("div", { className: "row end" }, cancel, save));
  form.onsubmit = (e) => {
    e.preventDefault();
    prefs.dndImportant = imp.checked;
    setKeywords(kw.value);
    dlg.close();
  };
  dlg.append(form);
  dlg.showModal();
  kw.focus();
}
// ---------- server folders ----------
// prefs.folders: [{id, name, color, open, ids}]. A folder sits in the rail where its first server
// is in S.order, and moving servers keeps S.order matching what the rail shows (railLayout).
// Drag a server onto the middle of another to make a folder, onto a folder to add it, onto the
// top/bottom edge of anything to put it before/after (outside a folder = out of the folder).
// Folders that only hold servers this browser doesn't know are kept for the other devices.
const FOLDER_COLORS = ["#5865f2", "#3ba55d", "#faa61a", "#ed4245", "#eb459e", "#9b59b6", "#1abc9c", "#b7791f"];
let railDrag = null, railDragEndedAt = 0;
const folderById = (fid) => prefs.folders.find((f) => f.id === fid) || null;
function folderOf(id) { return prefs.folders.find((f) => f.ids.includes(id)) || null; }
// [{id} | {f, ids}] in rail order
function railLayout() {
  const owner = new Map();
  for (const f of prefs.folders) for (const id of f.ids) if (S.servers.has(id) && !owner.has(id)) owner.set(id, f);
  const out = [], done = new Set();
  for (const id of S.order) {
    if (!S.servers.has(id)) continue;
    const f = owner.get(id);
    if (!f) { out.push({ id }); continue; }
    if (done.has(f)) continue;
    done.add(f);
    out.push({ f, ids: f.ids.filter((x) => owner.get(x) === f) });
  }
  return out;
}
function railOrder() { return railLayout().flatMap((it) => (it.f ? it.ids : [it.id])); }
function commitLayout(model) {
  const flat = [], keep = new Set();
  for (const it of model) {
    if (!it.f) { flat.push(it.id); continue; }
    it.f.ids = [...it.ids, ...it.f.ids.filter((x) => !S.servers.has(x))];
    if (it.f.ids.length) keep.add(it.f);
    flat.push(...it.ids);
  }
  prefs.folders = prefs.folders.filter((f) => keep.has(f) || (f.ids.length && f.ids.every((x) => !S.servers.has(x))));
  S.order = [...flat, ...S.order.filter((id) => !flat.includes(id))];
  saveServers();
  savePrefs();
  renderRail();
}
function newFolder(ids) {
  const f = { id: rand(8), name: "", color: FOLDER_COLORS[prefs.folders.length % FOLDER_COLORS.length], open: true, ids };
  prefs.folders.push(f);
  return f;
}
// target: {kind: "server", id, zone: before|after|merge} | {kind: "folder", fid, zone: before|after|into} | {kind: "end"}
function dropServer(id, tg) {
  if (!tg || tg.id === id) return;
  const model = railLayout().map((it) => (it.f ? { f: it.f, ids: it.ids.slice() } : { id: it.id }));
  let from = model.length; // where it was (after its folder, if it was in one)
  for (let i = 0; i < model.length; i++) {
    const it = model[i];
    if (it.id === id) { model.splice(i, 1); from = i; break; }
    if (it.f && it.ids.includes(id)) { it.ids.splice(it.ids.indexOf(id), 1); from = i + 1; break; }
  }
  let made = false;
  if (tg.kind === "end") model.push({ id });
  else if (tg.kind === "new") { model.splice(from, 0, { f: newFolder([]), ids: [id] }); made = true; }
  else if (tg.kind === "folder") {
    const i = model.findIndex((it) => it.f && it.f.id === tg.fid);
    if (i < 0) return;
    if (tg.zone === "into") model[i].ids.push(id);
    else model.splice(tg.zone === "after" ? i + 1 : i, 0, { id });
  } else {
    let i = model.findIndex((it) => it.id === tg.id), j = -1;
    if (i < 0) { i = model.findIndex((it) => it.f && (j = it.ids.indexOf(tg.id)) >= 0); }
    if (i < 0) return;
    if (j >= 0) model[i].ids.splice(j + (tg.zone === "before" ? 0 : 1), 0, id); // inside a folder: stays in it
    else if (tg.zone === "merge") { model[i] = { f: newFolder([]), ids: [tg.id, id] }; made = true; }
    else model.splice(i + (tg.zone === "after" ? 1 : 0), 0, { id });
  }
  commitLayout(model);
  if (made) toast("Folder made. Right-click it to name it or pick a color");
}
function folderEl(f, ids, button) {
  const servers = ids.map((id) => S.servers.get(id));
  const unread = servers.reduce((n, s) => n + unreadOf(s), 0);
  const hasCur = ids.includes(S.current);
  const label = f.name || servers.map((s) => s.name).join(", ");
  const wrap = elt("div", { className: "rail-folder" + (f.open ? " open" : "") });
  wrap.dataset.folder = f.id;
  wrap.style.setProperty("--fc", f.color);
  const b = elt("button", { className: "rail-btn folder-btn" + (hasCur && !f.open ? " active" : ""), title: label });
  b.dataset.folder = f.id;
  b.setAttribute("aria-label", "Folder " + label);
  b.setAttribute("aria-expanded", String(f.open));
  if (f.open) b.append(elt("span", { className: "folder-ico" }));
  else b.append(elt("span", { className: "folder-grid" }, ...servers.slice(0, 4).map((s) => elt("span", { textContent: initials(s.name) }))));
  if (!f.open && (unread || hasCur)) b.prepend(elt("span", { className: "pip" }));
  if (!f.open && unread) b.append(elt("span", { className: "badge", textContent: unread > 99 ? "99+" : unread }));
  b.onclick = () => { if (Date.now() - railDragEndedAt < 300) return; f.open = !f.open; savePrefs(); renderRail(); };
  wrap.append(b);
  if (f.open) for (const id of ids) wrap.append(button(id));
  return wrap;
}
function folderMenu(fid, x, y) {
  const f = folderById(fid);
  if (!f) return;
  const servers = f.ids.map((id) => S.servers.get(id)).filter(Boolean);
  openMenu(x, y, [
    { title: f.name || "Folder" },
    { label: f.open ? "Collapse folder" : "Expand folder", icon: f.open ? "▾" : "▸", run: () => { f.open = !f.open; savePrefs(); renderRail(); } },
    servers.some((s) => unreadOf(s)) && { label: "Mark all as read", icon: "✓", run: () => servers.forEach((s) => markRead(s)) },
    { label: "Folder name and color…", icon: "🎨", run: () => folderDialog(f) },
    "-",
    { label: "Ungroup folder", icon: "⇱", run: () => { prefs.folders = prefs.folders.filter((x) => x !== f); savePrefs(); renderRail(); } },
  ], $("serverList").querySelector(`.folder-btn[data-folder="${CSS.escape(fid)}"]`));
}
// in the server menu: folders without dragging (touch, keyboard)
function folderMenuItem(s, x, y) {
  const inF = folderOf(s.id);
  return { label: inF ? "Folder…" : "Add to folder…", icon: "🗂", run: () => openMenu(x, y, [
    { title: `Folder for ${s.name}` },
    inF && { label: "Remove from folder", icon: "⇱", run: () => dropServer(s.id, { kind: "folder", fid: inF.id, zone: "after" }) },
    ...prefs.folders.filter((f) => f !== inF && f.ids.some((id) => S.servers.has(id))).map((f) => ({
      label: f.name || f.ids.map((id) => (S.servers.get(id) || {}).name).filter(Boolean).join(", "), icon: "🗂",
      run: () => dropServer(s.id, { kind: "folder", fid: f.id, zone: "into" }),
    })),
    !inF && { label: "New folder", icon: "+", run: () => { dropServer(s.id, { kind: "new" }); const f = folderOf(s.id); if (f) folderDialog(f); } },
  ]) };
}
function folderDialog(f) {
  const dlg = cfDialog("dlgFolder");
  const name = elt("input", { value: f.name, maxLength: 40, placeholder: "Folder name", autocomplete: "off" });
  name.setAttribute("aria-label", "Folder name");
  let color = f.color;
  const sw = elt("div", { className: "swatches" });
  const custom = elt("input", { type: "color", value: color, title: "Any color", className: "sw-custom" });
  const mark = () => { [...sw.querySelectorAll("button")].forEach((b) => b.classList.toggle("on", b.dataset.c === color)); custom.value = color; };
  for (const c of FOLDER_COLORS) {
    const b = elt("button", { type: "button", className: "sw", title: c });
    b.dataset.c = c; b.style.background = c;
    b.onclick = () => { color = c; mark(); };
    sw.append(b);
  }
  custom.oninput = () => { color = custom.value; mark(); };
  sw.append(custom);
  mark();
  const save = elt("button", { className: "primary", type: "submit", textContent: "Save" });
  const cancel = elt("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = () => dlg.close();
  const form = elt("form", { noValidate: true }, elt("h3", { textContent: "Folder" }), name, sw, elt("div", { className: "row end" }, cancel, save));
  form.onsubmit = (e) => {
    e.preventDefault();
    f.name = clean(name.value, 40);
    if (/^#[0-9a-f]{6}$/i.test(color)) f.color = color;
    savePrefs(); renderRail(); dlg.close();
  };
  dlg.append(form);
  dlg.showModal();
  name.focus();
}
// what's under the pointer while dragging a server
function railTargetAt(x, y) {
  const rail = $("rail").getBoundingClientRect();
  if (x < rail.left - 60 || x > rail.right + 60) return null; // dragged far off the rail: cancel
  const el = document.elementFromPoint(Math.min(Math.max(x, rail.left + 2), rail.right - 2), y);
  if (!el || !el.closest("#rail")) return null;
  const b = el.closest(".rail-btn[data-server], .folder-btn");
  if (b) {
    const r = b.getBoundingClientRect(), rel = (y - r.top) / r.height;
    const zone = rel < 0.25 ? "before" : rel > 0.75 ? "after" : "mid";
    if (b.dataset.folder) {
      const f = folderById(b.dataset.folder);
      return { kind: "folder", fid: b.dataset.folder, zone: zone === "mid" || (zone === "after" && f && f.open) ? "into" : zone, el: b };
    }
    if (b.dataset.server === railDrag.id) return { kind: "none" };
    return { kind: "server", id: b.dataset.server, zone: zone === "mid" ? "merge" : zone, el: b };
  }
  const fold = el.closest(".rail-folder");
  if (fold) return { kind: "folder", fid: fold.dataset.folder, zone: "into", el: fold.querySelector(".folder-btn") };
  const last = $("serverList").lastElementChild;
  if (!last || y > last.getBoundingClientRect().bottom) return { kind: "end", zone: "end", el: $("serverList") };
  return null;
}
function clearDropMarks() {
  for (const n of document.querySelectorAll("#rail .drop-before, #rail .drop-after, #rail .drop-merge, #rail .drop-into, #rail .drop-end")) n.classList.remove("drop-before", "drop-after", "drop-merge", "drop-into", "drop-end");
}
function railDragMove(x, y) {
  const d = railDrag;
  d.ghost.style.left = x - 24 + "px";
  d.ghost.style.top = y - 24 + "px";
  clearDropMarks();
  d.target = railTargetAt(x, y);
  if (d.target && d.target.el) d.target.el.classList.add("drop-" + d.target.zone);
}
function railDragEnd(commit) {
  const d = railDrag;
  railDrag = null;
  d.ghost.remove();
  d.el.classList.remove("dragging");
  clearDropMarks();
  document.body.classList.remove("rail-dragging");
  railDragEndedAt = Date.now();
  if (commit && d.target && d.target.kind !== "none") dropServer(d.id, d.target);
}
function wireRailDrag() {
  const list = $("serverList");
  let pend = null;
  list.addEventListener("pointerdown", (e) => {
    pend = null;
    if (e.pointerType === "touch" || e.button !== 0 || railDrag) return;
    const b = e.target.closest(".rail-btn[data-server]");
    if (b) pend = { id: e.pointerId, x: e.clientX, y: e.clientY, b };
  });
  // move / up on the document: pointer capture doesn't always hold (and the drop can be off the list)
  document.addEventListener("pointermove", (e) => {
    if (railDrag && railDrag.pointer === e.pointerId) { railDragMove(e.clientX, e.clientY); return; }
    if (!pend || pend.id !== e.pointerId || Math.hypot(e.clientX - pend.x, e.clientY - pend.y) < 6) return;
    closeMenu();
    const b = pend.b;
    pend = null;
    const ghost = b.cloneNode(true);
    ghost.classList.add("rail-ghost");
    ghost.classList.remove("active");
    document.body.append(ghost);
    railDrag = { id: b.dataset.server, pointer: e.pointerId, ghost, el: b, target: null };
    b.classList.add("dragging");
    document.body.classList.add("rail-dragging");
    try { list.setPointerCapture(e.pointerId); } catch {}
    railDragMove(e.clientX, e.clientY);
  });
  const up = (commit) => (e) => {
    if (pend && pend.id === e.pointerId) pend = null;
    if (railDrag && railDrag.pointer === e.pointerId) railDragEnd(commit);
  };
  document.addEventListener("pointerup", up(true), true);
  document.addEventListener("pointercancel", up(false), true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && railDrag) { e.preventDefault(); railDragEnd(false); } });
  addEventListener("blur", () => { if (railDrag) railDragEnd(false); });
}

// ---------- quick switcher (Ctrl+K) ----------
// Servers in rail order (folders included), each followed by its channels (sidebar order) and their threads.
function quickItems() {
  const out = [];
  for (const id of railOrder()) {
    const s = S.servers.get(id);
    const chs = sideGroups(s).flatMap((g) => g.chs);
    out.push({ kind: "server", key: "s:" + id, name: s.name, sub: "server", icon: initials(s.name), unread: unreadOf(s), ment: chs.reduce((n, c) => n + mentionsOf(s, c), 0), go: () => openServer(s.id) });
    for (const chId of chs) {
      const c = s.channels.get(chId);
      out.push({ kind: "channel", key: "c:" + chId, name: c.name, sub: s.name, icon: chanIcon(s, c), unread: s.unread.get(chId) || 0, ment: mentionsOf(s, chId), here: S.current === s.id && s.current === chId, go: () => openServer(s.id, chId) });
      for (const t of threadsIn(s, chId)) {
        out.push({ kind: "thread", key: "t:" + t.id, name: t.name, sub: `#${c.name} · ${s.name}${t.closed ? " · closed" : ""}`, icon: "🧵", unread: t.unread || 0, ment: 0, go: () => openThread(s, t.id) });
      }
    }
  }
  return out.concat(dmQuickItems()); // Friends, DMs, group DMs, friends without a DM yet
}
// higher is better, -1 = no match: substring first (word starts best), else the letters in order
function fuzzyScore(q, text) {
  const t = text.toLowerCase();
  const i = t.indexOf(q);
  if (i >= 0) return 1000 - i * 5 - (t.length - q.length) + (i === 0 || /[\s\-_.]/.test(t[i - 1]) ? 300 : 0);
  let score = 0, from = 0, prev = -2;
  for (const ch of q) {
    const j = t.indexOf(ch, from);
    if (j < 0) return -1;
    score += j === prev + 1 ? 15 : 1;
    if (j === 0 || /[\s\-_.]/.test(t[j - 1])) score += 10;
    prev = j; from = j + 1;
  }
  return score - t.length * 0.5;
}
function quickResults(query) {
  let q = query.trim().toLowerCase(), only = null;
  if (q.startsWith("#")) { only = "channel"; q = q.slice(1).trim(); }
  else if (q.startsWith("*")) { only = "server"; q = q.slice(1).trim(); }
  else if (q.startsWith("~")) { only = "thread"; q = q.slice(1).trim(); }
  else if (q.startsWith("@")) { only = "dm"; q = q.slice(1).trim(); }
  let items = quickItems().filter((it) => !only || it.kind === only);
  if (!q) {
    // nothing typed: mentions, then unread, then the current server's channels, then everything else
    const rank = (it) => (it.ment ? 0 : it.unread && it.kind !== "server" ? 1 : it.kind === "channel" && S.current && it.sub === (cur() || {}).name ? 2 : 3);
    return items.map((it, i) => ({ it, r: rank(it), i })).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, 60).map((x) => x.it);
  }
  return items.map((it) => ({ it, sc: Math.max(fuzzyScore(q, it.name), fuzzyScore(q, it.name + " " + it.sub) - 200) + (it.unread ? 5 : 0) }))
    .filter((x) => x.sc >= 0).sort((a, b) => b.sc - a.sc).slice(0, 60).map((x) => x.it);
}
function quickSwitcher() {
  closeMenu();
  const dlg = cfDialog("dlgQuick");
  dlg.classList.add("qs-dlg");
  const input = elt("input", { className: "qs-input", placeholder: "Where to? Type a server, #channel, ~thread or @friend", autocomplete: "off", spellcheck: false });
  input.setAttribute("aria-label", "Quick switcher");
  const list = elt("ul", { className: "qs-list" });
  list.setAttribute("role", "listbox");
  const hint = elt("div", { className: "qs-hint", textContent: "↑↓ to choose · Enter to go · Esc to close · # channels · * servers · ~ threads · @ direct messages" });
  let results = [], sel = 0;
  const go = (it) => { if (!it) return; dlg.close(); it.go(); $("app").classList.remove("show-side"); };
  const draw = () => {
    results = quickResults(input.value);
    sel = Math.min(sel, Math.max(0, results.length - 1));
    list.textContent = "";
    if (!results.length) list.append(elt("li", { className: "qs-empty", textContent: "Nothing found" }));
    results.forEach((it, i) => {
      const li = elt("li", { className: "qs-item" + (i === sel ? " sel" : "") + (it.unread ? " unread" : "") + (it.here ? " here" : "") });
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === sel));
      const ico = elt("span", { className: "qs-ico qs-" + it.kind, textContent: it.icon });
      const name = elt("span", { className: "qs-name", textContent: it.name });
      const sub = elt("span", { className: "qs-sub", textContent: it.sub });
      li.append(ico, name, sub);
      if (it.ment) li.append(elt("span", { className: "badge qs-ment", textContent: "@" + (it.ment > 1 ? it.ment : ""), title: "Mentions you" }));
      else if (it.unread) li.append(elt("span", { className: "qs-dot", title: it.unread + " unread" }));
      li.onmousemove = () => { if (sel !== i) { sel = i; mark(); } };
      li.onclick = () => go(it);
      list.append(li);
    });
    emojify(list);
  };
  const mark = () => [...list.children].forEach((li, i) => { li.classList.toggle("sel", i === sel); li.setAttribute("aria-selected", String(i === sel)); });
  input.oninput = () => { sel = 0; draw(); };
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || (e.key === "Tab" && results.length)) {
      e.preventDefault();
      const d = e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1;
      sel = (sel + d + results.length) % Math.max(1, results.length);
      mark();
      const li = list.children[sel]; if (li) li.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") { e.preventDefault(); go(results[sel]); }
  };
  dlg.append(input, list, hint);
  draw();
  dlg.showModal();
  input.focus();
}

// ---------- keyboard shortcuts ----------
function stepChannel(dir) {
  const s = cur();
  if (!s) return;
  const list = sideGroups(s).flatMap((g) => g.chs);
  const j = list.indexOf(s.current) + dir;
  if (j >= 0 && j < list.length) openChannel(s, list[j]);
}
function stepServer(dir) {
  const order = railOrder();
  if (!order.length) return;
  const i = order.indexOf(S.current);
  openServer(order[i < 0 ? 0 : (i + dir + order.length) % order.length]);
}
// next/previous channel with unread messages, over all servers, wrapping around
function stepUnread(dir) {
  const all = [];
  for (const id of railOrder()) { const s = S.servers.get(id); for (const chId of sideGroups(s).flatMap((g) => g.chs)) all.push([s, chId]); }
  if (!all.length) return;
  const s0 = cur();
  const i = all.findIndex(([s, c]) => s === s0 && c === s0.current);
  for (let k = 1; k <= all.length; k++) {
    const [s, chId] = all[((i < 0 ? (dir > 0 ? -1 : 0) : i) + dir * k + all.length * k) % all.length];
    if (s.unread.get(chId)) { openServer(s.id, chId); return; }
  }
  toast("No unread channels");
}
// Esc in the chat with nothing else to close: mark the channel read
function escMarkRead(e) {
  const s = cur();
  if (!s || !s.current || menuEl || $("viewer") || $("gifPanel") || sideDrag) return;
  const t = e.target;
  if (t && t.closest && t.closest("input, select, [contenteditable], textarea:not(#text)")) return;
  if ($("text").value.trim() || S.compose || S.attach.length || !$("mentionPop").hidden || !$("emojiPop").hidden) return;
  const marker = !!(S.marker && S.marker.chId === s.current && $("log").querySelector(".new-line"));
  if (!s.unread.get(s.current) && !marker) return;
  markRead(s, s.current);
  markSeen(s, s.current);
  if (marker) { S.marker = null; renderLog({ keep: true }); }
}
const SHORTCUTS = [
  ["Ctrl + K", "Quick switcher: jump to a server, channel or thread"],
  ["Alt + ↑ / ↓", "Previous / next channel"],
  ["Alt + Shift + ↑ / ↓", "Previous / next unread channel"],
  ["Ctrl + Alt + ↑ / ↓", "Previous / next server"],
  ["Esc", "Mark the channel as read (empty message box), or cancel a reply / edit / popup"],
  ["Ctrl + \\", "Show / hide the channel list"],
  ["Enter / Shift + Enter", "Send / new line"],
  ["↑ (empty message box)", "Edit your last message"],
  ["Tab or Enter", "Pick the highlighted @mention or :emoji:"],
  ["Ctrl + ,", "User settings"],
  ["Ctrl + /", "This list"],
];
function shortcutTable() {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || "");
  const tbl = elt("table", { className: "keys" });
  for (const [k, what] of SHORTCUTS) {
    const kbd = elt("td", { className: "k" });
    const [, keys, note] = /^(.*?)(\s*\(.*\))?$/.exec(k);
    keys.split(/\s+([+/]|or)\s+/).forEach((part, i) => kbd.append(i % 2 ? " " + part + " " : elt("kbd", { textContent: mac ? part.replace(/^Ctrl$/, "⌘").replace(/^Alt$/, "⌥") : part })));
    if (note) kbd.append(elt("span", { className: "k-note", textContent: note }));
    tbl.append(elt("tr", {}, kbd, elt("td", { textContent: what })));
  }
  return tbl;
}
function shortcutSheet() {
  closeMenu();
  const dlg = cfDialog("dlgKeys");
  const tbl = shortcutTable();
  const ok = elt("button", { className: "primary", type: "button", textContent: "Close" });
  ok.onclick = () => dlg.close();
  dlg.append(elt("h3", { textContent: "Keyboard shortcuts" }), tbl, elt("div", { className: "row end" }, ok));
  dlg.showModal();
  ok.focus();
}
function wireShortcuts() {
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const open = document.querySelector("dialog[open]");
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
      if (open && open.id !== "dlgQuick") return;
      e.preventDefault();
      if (open) open.close(); else quickSwitcher();
      return;
    }
    if (mod && !e.altKey && (e.key === "/" || e.code === "Slash")) {
      if (open && open.id === "dlgUser") { e.preventDefault(); usGo("keybinds"); return; } // the list is a section there
      if (open) return;
      e.preventDefault();
      shortcutSheet();
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && (e.key === "," || e.code === "Comma")) {
      if (open && open.id !== "dlgUser") return;
      e.preventDefault();
      if (open) closeUserSettings(); else openUserSettings();
      return;
    }
    if (open) return;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      const dir = e.key === "ArrowUp" ? -1 : 1;
      if (e.ctrlKey && !e.shiftKey && !e.metaKey) { e.preventDefault(); stepServer(dir); }
      else if (e.shiftKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); stepUnread(dir); }
      else if (!e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); stepChannel(dir); }
      return;
    }
    if (e.key === "Escape" && !e.altKey && !mod && !e.shiftKey) escMarkRead(e);
  });
}

// ---------- appearance ----------
// prefs.look: compact (no avatars, tighter rows), font (chat text, 12-20 px), spacing (px between
// message groups, 0-24), motion: "system" (follow the OS reduced-motion setting) | "reduce" | "full"
const LOOK_DEFAULT = { compact: false, font: 15, spacing: 10, motion: "system" };
function applyLook() {
  const root = document.documentElement, L = prefs.look;
  root.style.setProperty("--chat-font", L.font + "px");
  root.style.setProperty("--group-gap", L.spacing + "px");
  root.classList.toggle("compact", L.compact);
  root.classList.toggle("reduce-motion", L.motion === "reduce");
  root.classList.toggle("full-motion", L.motion === "full");
}
function setLook(k, v) { prefs.look[k] = v; savePrefs(); applyLook(); }
function resetLook() { prefs.look = { ...LOOK_DEFAULT }; savePrefs(); applyLook(); }
function appearanceDialog() {
  const dlg = cfDialog("dlgLook");
  const field = (label, ctl, extra) => elt("label", { className: "cf-field" }, elt("span", { textContent: label }), elt("span", { className: "cf-ctl" }, ctl, extra));
  const select = (opts, value, onchange) => {
    const s = elt("select", { className: "cf-select" });
    for (const [v, label] of opts) s.append(elt("option", { value: v, textContent: label }));
    s.value = value;
    s.onchange = () => onchange(s.value);
    return s;
  };
  const check = (on, onchange) => { const c = elt("input", { type: "checkbox", checked: on }); c.onchange = () => onchange(c.checked); return c; };
  const range = (min, max, value, onchange) => {
    const out = elt("output", { className: "cf-out", textContent: value + "px" });
    const r = elt("input", { type: "range", min, max, step: 1, value, className: "cf-range" });
    r.oninput = () => { out.textContent = r.value + "px"; onchange(+r.value); };
    return [r, out];
  };
  const look = setLook;
  const theme = select(themeChoices(), HiveTheme.known(S.theme, prefs.themes) ? S.theme : "system", setTheme);
  const emoji = select(Object.entries(EMOJI_PACKS).map(([k, p]) => [k, p.label]), S.emoji, setEmojiStyle);
  const mine = check(S.emojiMine, (on) => setEmojiMine(on));
  const compact = check(prefs.look.compact, (on) => look("compact", on));
  const [font, fontOut] = range(12, 20, prefs.look.font, (v) => look("font", v));
  const [gap, gapOut] = range(0, 24, prefs.look.spacing, (v) => look("spacing", v));
  const motion = select([["system", "Match my system"], ["reduce", "Reduce motion"], ["full", "Allow animations"]], prefs.look.motion, (v) => look("motion", v));
  const done = elt("button", { className: "primary", type: "button", textContent: "Done" });
  const reset = elt("button", { className: "ghost", type: "button", textContent: "Reset layout" });
  done.onclick = () => dlg.close();
  reset.onclick = () => { resetLook(); appearanceDialog(); };
  const more = elt("button", { className: "link-btn", type: "button", textContent: "Custom themes and backgrounds…", onclick: () => { dlg.close(); openUserSettings("appearance"); } });
  dlg.append(
    elt("h3", { textContent: "Appearance" }),
    field("Theme", theme),
    more,
    field("Emoji style", emoji),
    field("Use my emoji style for everyone's messages", mine),
    elt("div", { className: "sep" }),
    field("Compact mode (no avatars, tighter rows)", compact),
    field("Chat font size", font, fontOut),
    field("Space between message groups", gap, gapOut),
    field("Animations", motion),
    elt("div", { className: "row end" }, reset, done),
  );
  dlg.showModal();
  done.focus();
}

// ---------- settings synced to your account ----------
// Account key "settings" (hive_set / hive_get, like gif_favs):
//   {v: 1, at, theme, emoji, emojiMine, sound, prefs}   prefs = hive-prefs above (status choice,
//   custom status, DND option, notification levels incl. mutes, keywords, appearance, folders).
// Never any server secret: levels and folders only hold the public server id (a hash) and channel ids.
// Signed out, localStorage is all there is. Signing in loads the account's settings over the local
// ones (or uploads the local ones when the account has none yet). Changes save 1.5 s later.
const SETTINGS_KEY = "settings";
const settingsSync = {
  timer: 0, dirty: false, gen: 0, quiet: 0, loading: null, saving: Promise.resolve(),
  touch() {
    if (this.quiet || !account.token) return;
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 1500);
  },
  reset() { clearTimeout(this.timer); this.timer = 0; this.dirty = false; this.loading = null; this.gen++; },
  snapshot() {
    this.quiet++;
    try { collectMutes(); } finally { this.quiet--; }
    return { v: 1, at: Date.now(), theme: S.theme, emoji: S.emoji, emojiMine: S.emojiMine, sound: S.sound, prefs: JSON.parse(JSON.stringify(prefs)) };
  },
  flush() {
    clearTimeout(this.timer); this.timer = 0;
    if (!this.dirty || !account.token) return this.saving;
    this.dirty = false;
    const g = this.gen, token = account.token, value = this.snapshot();
    this.saving = this.saving.then(async () => {
      try { await accountRpc("hive_set", { p_token: token, p_key: SETTINGS_KEY, p_value: value }); this.failed = false; }
      catch (e) {
        console.error(e);
        if (g === this.gen && account.token) this.dirty = true;
        // once per run of failures (it tries again with the next change): kept here, not on the account
        if (!this.failed) toast(fbText(e, "Settings not saved to your account") + (account.token ? " They're kept on this device." : ""));
        this.failed = true;
      }
    });
    return this.saving;
  },
  load() {
    if (!account.token) return Promise.resolve();
    if (this.dirty) return this.flush(); // local changes made meanwhile win
    if (this.loading) return this.loading;
    const g = this.gen, token = account.token;
    const p = this.loading = (async () => {
      try {
        await this.saving;
        const v = await accountRpc("hive_get", { p_token: token, p_key: SETTINGS_KEY });
        if (g !== this.gen || this.dirty) return;
        if (v && typeof v === "object" && v.v === 1) applySynced(v);
        else { this.dirty = true; await this.flush(); } // nothing saved yet: this device's settings become the account's
      } catch (e) { console.error(e); }
      finally { if (this.loading === p) this.loading = null; }
    })();
    return p;
  },
};
// any write to a synced key schedules a save (also the older code paths: theme, emoji, sound, mute flags)
// never "hive-identity" (the private signing key) or anything else per server: only these
const SYNCED_KEYS = new Set(["hive-theme", "hive-emoji", "hive-emoji-mode", "hive-sound", PREFS_KEY]);
for (const fn of ["set", "del"]) {
  const orig = store[fn];
  store[fn] = function (k, ...rest) {
    const r = orig.call(this, k, ...rest);
    if (SYNCED_KEYS.has(k) || String(k).startsWith("hive-mute-")) settingsSync.touch();
    return r;
  };
}
// "s-<id>" / "c-<id>" for every mute flag of this user
function muteKeys() { return store.keys("hive-mute-").map((k) => k.slice(10)); }
// mute flags written by anything else (older code) → level Nothing, and the other way round
function collectMutes() {
  const flags = new Set(muteKeys().filter((k) => /^[sc]-/.test(k) && store.get("hive-mute-" + k) === "1"));
  for (const kind of ["s", "c"]) {
    const map = prefs.notif[kind];
    for (const [id, l] of Object.entries(map)) if (l === "none" && !flags.has(kind + "-" + id)) delete map[id];
  }
  for (const k of flags) prefs.notif[k[0]][k.slice(2)] = "none";
}
function applySynced(v) {
  settingsSync.quiet++;
  try {
    // settings saved by an older Hive (an open tab, another device) have no themes/bg at all: keep
    // this device's, or one old tab would wipe everyone's custom themes and background
    const old = v.prefs && typeof v.prefs === "object" && !("themes" in v.prefs) && !("bg" in v.prefs);
    if (old) v = { ...v, prefs: { ...v.prefs, themes: prefs.themes, bg: prefs.bg } };
    if (HiveTheme.known(v.theme, HiveTheme.normThemes(v.prefs && v.prefs.themes))) { S.theme = v.theme; store.set("hive-theme", v.theme); }
    if (PACK_KEYS.has(v.emoji)) { S.emoji = v.emoji; store.set("hive-emoji", v.emoji); }
    if (typeof v.emojiMine === "boolean") { S.emojiMine = v.emojiMine; store.set("hive-emoji-mode", v.emojiMine ? "mine" : "sender"); }
    if (typeof v.sound === "boolean") { S.sound = v.sound; store.set("hive-sound", v.sound ? "1" : "0"); }
    if (v.prefs && typeof v.prefs === "object") {
      Object.assign(prefs, normPrefs(v.prefs));
      savePrefs();
      for (const k of muteKeys()) store.del("hive-mute-" + k); // the mute flags follow the synced levels
      for (const kind of ["s", "c"]) for (const [id, l] of Object.entries(prefs.notif[kind])) if (l === "none") store.set(`hive-mute-${kind}-${id}`, "1");
    }
  } finally { settingsSync.quiet--; }
  applyTheme();
  applyLook();
  refreshStatus(true);
  renderRail();
  if (cur()) { renderSide(); renderLog({ keep: true }); }
  usRefresh();
}

// extra items for the ⚙ settings menu
function comfortMenuItems() {
  return [
    { label: "Status: " + STATUSES[myStatus()] + "…", icon: "🟢", run: () => { const r = $("meAvatar").getBoundingClientRect(); statusMenu(r.left, r.top - 8); } },
    { label: "Notification settings & keyword alerts…", icon: "🔔", run: notifDialog },
    { label: "Appearance…", icon: "🎨", run: appearanceDialog },
    { label: "Quick switcher (Ctrl+K)", icon: "🔎", run: quickSwitcher },
    { label: "Keyboard shortcuts (Ctrl+/)", icon: "⌨", run: shortcutSheet },
  ];
}

// wires everything in this section; called once from main()
function wireComfort() {
  const av = $("meAvatar");
  av.tabIndex = 0;
  av.setAttribute("role", "button");
  const openStatus = () => { const r = av.getBoundingClientRect(); statusMenu(r.left, r.top - 8); };
  av.onclick = openStatus;
  av.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); av.click(); } }; // a click, so a second press closes the menu (wireMenus)
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) document.addEventListener(ev, bumpActivity, { capture: true, passive: true });
  let lastMove = 0;
  document.addEventListener("pointermove", () => { const n = Date.now(); if (n - lastMove > 5000) { lastMove = n; bumpActivity(); } }, { passive: true });
  window.addEventListener("focus", bumpActivity);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) bumpActivity(); });
  setInterval(() => refreshStatus(), 30000);
  renderMyStatus();
  wireShortcuts();
  applyLook();
  wireRailDrag();
  addEventListener("pagehide", () => settingsSync.flush());
  document.addEventListener("visibilitychange", () => { if (document.hidden) settingsSync.flush(); });
  // older mute flags become levels, quietly (not a change to upload over the account's settings)
  settingsSync.quiet++;
  try { collectMutes(); savePrefs(); } finally { settingsSync.quiet--; }
  if (DEMO && window.hiveTest) Object.assign(window.hiveTest, { prefs, activity, myStatus, setStatus, setCustom, refreshStatus, notifLevel, setLevel, keywordHit, mentionsOf, quickResults, dropServer, railLayout, settingsSync, account, accountRpc, idVault, serverSync, identitySync, prevIdentities, pwKeys, rcKeys, ID, accountDialog, createServer, joinSecret, leaveServer, sendMeta, permsIn, openUserSettings, closeUserSettings, US, settingsMenu });
}

// ---------- user settings page ----------
// Full screen like Server settings (a modal <dialog>: Esc closes it, focus stays inside), with a
// nav grouped like Discord's: User settings, App settings, then Log out and the version.
// Every control calls the same setters as the quick menus and the small dialogs (setName via the
// profile editor, setTheme, setEmojiStyle, setEmojiMine, setLook, setStatus, setCustom, setSound*,
// setKeywords, setLevel, setDefaultLevel, setClock, accountDialog, signOut...), so localStorage and
// the account's settings sync see exactly the same changes as before.
// Phones (≤ 680 px): the nav is the first screen and a section opens over it with a back button.
const US_TAB_KEY = "hive-us-tab"; // the last section, this browser only
const US = { tab: store.get(US_TAB_KEY) || "account", inSection: true, seq: 0, ver: null };
const US_TABS = [
  { group: "User settings" },
  { id: "account", label: "My Account", render: usAccount },
  { id: "profile", label: "Profile", render: usProfile },
  { id: "privacy", label: "Privacy & Safety", render: usPrivacy },
  { id: "data", label: "Devices & Data", render: usData },
  { group: "App settings" },
  { id: "appearance", label: "Appearance", render: usAppearance },
  { id: "notifications", label: "Notifications", render: usNotifications },
  { id: "sounds", label: "Sounds", render: usSounds },
  { id: "status", label: "Status", render: usStatus },
  { id: "keybinds", label: "Keybinds", render: usKeybinds },
  { id: "language", label: "Language & Time", render: usLanguage },
];
const usTabOf = (id) => US_TABS.find((t) => t.id && t.id === id);
const usNarrow = () => matchMedia("(max-width: 680px)").matches;
const usIsOpen = () => { const d = $("dlgUser"); return !!(d && d.open); };
// tab: open that section; without it the last one (on a phone: the section list)
function openUserSettings(tab) {
  closeMenu();
  let dlg = $("dlgUser");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgUser", class: "srv-dlg us-dlg", "aria-label": "User settings" });
    document.body.append(dlg);
  }
  if (usTabOf(tab)) US.tab = tab;
  if (!usTabOf(US.tab)) US.tab = "account";
  US.inSection = !!usTabOf(tab) || !usNarrow();
  renderUserSettings();
  if (!dlg.open) dlg.showModal();
  usFocus();
}
function closeUserSettings() { const d = $("dlgUser"); if (d && d.open) d.close(); }
function usGo(id) {
  if (!usTabOf(id)) return;
  US.tab = id; US.inSection = true;
  store.set(US_TAB_KEY, id);
  usRenderSection();
  if (usNarrow()) usFocus();
}
// focus: the open section's back button on a phone, else its nav entry
function usFocus() {
  const d = $("dlgUser");
  if (!d) return;
  const el = usNarrow() && US.inSection ? d.querySelector(".us-back") : d.querySelector(`.us-tab[data-tab="${US.tab}"]`);
  if (el) el.focus();
}
// redraw after a change made elsewhere (sign in, synced settings...), but not under someone's
// fingers (a focused text box) and not over a half-edited profile
function usRefresh({ nav = false } = {}) {
  const d = $("dlgUser");
  if (!d || !d.open) return;
  const a = document.activeElement;
  if (a && d.contains(a) && a.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select")) return;
  if (US.tab === "profile" && !nav) return;
  if (nav) { const t = a && d.contains(a) && a.dataset ? a.dataset.tab : null; renderUserSettings(); if (t) { const b = d.querySelector(`.us-tab[data-tab="${t}"]`); if (b) b.focus(); } }
  else usRenderSection({ keepScroll: true });
}
function usCloseBtn() {
  return mkEl("button", { type: "button", class: "icon-btn us-close", title: "Close (Esc)", "aria-label": "Close settings", onclick: closeUserSettings },
    mkEl("span", { class: "us-x", text: "✕" }), mkEl("span", { class: "us-esc", text: "ESC" }));
}
function renderUserSettings() {
  const d = $("dlgUser");
  if (!d) return;
  d.textContent = "";
  const navIn = mkEl("div", { class: "us-nav-in" },
    mkEl("div", { class: "us-nav-head" }, mkEl("h2", { text: "Settings" }), usCloseBtn()));
  for (const t of US_TABS) {
    if (t.group) navIn.append(mkEl("div", { class: "us-nav-title", text: t.group }));
    else navIn.append(mkEl("button", { type: "button", class: "us-tab", "data-tab": t.id, text: t.label, onclick: () => usGo(t.id) }));
  }
  navIn.append(mkEl("div", { class: "us-nav-sep", role: "separator" }));
  if (account.token) navIn.append(mkEl("button", { type: "button", class: "us-tab us-logout", text: "Log out", onclick: usLogout }));
  const ver = mkEl("div", { class: "us-ver" });
  usVersion(ver);
  navIn.append(ver);
  const nav = mkEl("nav", { class: "us-nav", "aria-label": "Settings sections" }, navIn);
  // ↑ ↓ Home End move between the entries
  nav.onkeydown = (e) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    const list = [...nav.querySelectorAll(".us-tab")];
    const i = list.indexOf(document.activeElement);
    if (i < 0 && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const j = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
    list[j].focus();
  };
  const body = mkEl("section", { class: "us-body", "aria-labelledby": "usTitle" });
  d.append(mkEl("div", { class: "us-wrap" }, nav, body));
  usRenderSection();
}
function usRenderSection({ keepScroll = false } = {}) {
  const d = $("dlgUser");
  if (!d || !d.querySelector(".us-body")) return;
  const t = usTabOf(US.tab) || usTabOf("account");
  for (const b of d.querySelectorAll(".us-tab[data-tab]")) {
    const on = b.dataset.tab === t.id;
    b.classList.toggle("on", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  d.querySelector(".us-wrap").classList.toggle("in-section", US.inSection);
  const body = d.querySelector(".us-body");
  const old = body.querySelector(".us-scroll");
  const scroll = keepScroll && old ? old.scrollTop : 0;
  body.textContent = "";
  const back = mkEl("button", { type: "button", class: "icon-btn us-back", title: "Back", "aria-label": "Back to all settings", text: "←", onclick: () => {
    US.inSection = false; usRenderSection();
    const b = d.querySelector(`.us-tab[data-tab="${US.tab}"]`); if (b) b.focus();
  } });
  const content = mkEl("div", { class: "us-content" });
  t.render(content);
  const scroller = mkEl("div", { class: "us-scroll" },
    mkEl("div", { class: "us-col" }, mkEl("header", { class: "us-head" }, back, mkEl("h2", { id: "usTitle", text: t.label })), content),
    mkEl("div", { class: "us-tools" }, usCloseBtn()));
  body.append(scroller);
  scroller.scrollTop = scroll;
}

// --- building blocks: a section heading, a divider, a setting row, switches, radios, sliders
const usId = () => "us" + ++US.seq;
const usH = (text) => mkEl("h3", { class: "us-h", text });
const usHr = () => mkEl("hr", { class: "us-hr" });
const usP = (text, cls = "us-desc") => mkEl("p", { class: cls, text });
// title + description on the left, the control on the right; id: the control's id (label + describedby)
function usRow({ title, desc = "", ctl = null, id = "", cls = "" }) {
  const did = id && desc ? id + "-d" : null;
  const text = mkEl("div", { class: "us-row-text" },
    id ? mkEl("label", { class: "us-row-title", for: id, text: title }) : mkEl("div", { class: "us-row-title", text: title }),
    desc && mkEl("p", { class: "us-desc", id: did, text: desc }));
  const row = mkEl("div", { class: "us-row" + (cls ? " " + cls : "") }, text, ctl && mkEl("div", { class: "us-row-ctl" }, ctl));
  if (did) { const c = row.querySelector("#" + id); if (c) c.setAttribute("aria-describedby", did); }
  return row;
}
function usSwitch(id, on, onchange) {
  const c = mkEl("input", { type: "checkbox", id, class: "us-switch", role: "switch" });
  c.checked = !!on;
  c.onchange = () => onchange(c.checked);
  return c;
}
// opts: [[value, label, desc?, extra?]]; extra: a node after the label (a ▶ button, a swatch...)
function usRadios(legend, opts, value, onpick, cls = "") {
  const name = usId();
  const fs = mkEl("fieldset", { class: "us-radios" + (cls ? " " + cls : "") }, mkEl("legend", { class: "us-h", text: legend }));
  for (const [v, label, desc, extra] of opts) {
    const id = usId();
    const r = mkEl("input", { type: "radio", name, id, value: v });
    r.checked = v === value;
    r.onchange = () => { if (r.checked) onpick(v); };
    fs.append(mkEl("div", { class: "us-radio" + (v === value ? " on" : "") }, r,
      mkEl("label", { for: id }, mkEl("span", { class: "us-radio-label", text: label }), desc && mkEl("span", { class: "us-desc", text: desc })), extra));
  }
  fs.addEventListener("change", () => { for (const el of fs.querySelectorAll(".us-radio")) el.classList.toggle("on", el.querySelector("input").checked); });
  return fs;
}
function usRange(id, min, max, value, unit, oninput, onchange) {
  const out = mkEl("output", { class: "us-out", for: id, text: value + unit });
  const r = mkEl("input", { type: "range", id, min, max, step: 1, class: "us-range" });
  r.value = value;
  r.setAttribute("aria-valuetext", value + unit);
  r.oninput = () => { out.textContent = r.value + unit; r.setAttribute("aria-valuetext", r.value + unit); if (oninput) oninput(+r.value); };
  if (onchange) r.onchange = () => onchange(+r.value);
  return mkEl("div", { class: "us-range-wrap" }, r, out);
}
function usSelect(id, opts, value, onchange) {
  const s = mkEl("select", { id, class: "us-select" });
  for (const [v, label] of opts) s.append(mkEl("option", { value: v, text: label }));
  s.value = value;
  s.onchange = () => onchange(s.value);
  return s;
}
const usBtn = (text, onclick, cls = "") => mkEl("button", { type: "button", class: cls, text, onclick });
function usCopyVal(value, msg, cls = "") {
  return mkEl("div", { class: "us-copy" }, mkEl("code", { class: cls, text: value || "…" }), usBtn("Copy", () => copy(value, msg)));
}
function usPill(text, kind = "") { return mkEl("span", { class: "us-pill" + (kind ? " " + kind : ""), text }); }

// --- My Account
// mode/opts: accountDialog's; the page redraws once the dialog is done (signed in or not)
function usAccountDialog(mode, opts) { return accountDialog(mode, opts).then(() => usRefresh({ nav: true })); }
async function usLogout() {
  if (!(await confirmBox({ title: "Log out?", text: "Your identity, servers and settings stay on this device. Sign in again to keep them in sync.", ok: "Log out" }))) return;
  await signOut();
  usRefresh({ nav: true });
}
function usMeCard(extra) {
  const av = mkEl("div", { class: "avatar lg", text: initials(S.name || "?") });
  av.style.background = colorFor(S.name || "?");
  const s = cur();
  paintImg(av, s || [...S.servers.values()][0] || null, (s && avatarRef(s, s.me)) || profileLocal().av); // like renderMe
  return mkEl("div", { class: "us-card us-me" }, av,
    mkEl("div", { class: "us-me-text" },
      mkEl("div", { class: "us-me-name", text: S.name || "No name yet" }),
      mkEl("div", { class: "us-desc", text: account.token ? "Hive account: " + account.user + (GUEST ? " (in a guest tab)" : "") : GUEST ? "Guest: everything is gone when you close this tab" : "Not signed in: everything stays in this browser" })),
    extra);
}
function usAccount(el) {
  el.append(usMeCard(usBtn("Edit profile", () => usGo("profile"), "primary")));
  el.append(usH("Hive account"));
  if (GUEST && !account.token) {
    el.append(usP("You're a guest: your identity, servers and settings live only in this browser tab, and are gone when you close it. Make an account to keep them, or sign in to one you have: it stays in this tab only too."),
      mkEl("div", { class: "us-btns" },
        usBtn("Keep it: make an account", () => guestKeep().then(() => usRefresh({ nav: true })), "primary"),
        usBtn("Sign in", () => usAccountDialog("signin")),
        usBtn("Leave guest mode", guestLeave)));
  } else if (!account.token) {
    el.append(usP("An account keeps your identity, server list, GIF favorites and settings on all your devices. Just a username and a password, no email. Your password never leaves this device."),
      mkEl("div", { class: "us-btns" },
        usBtn("Sign in", () => usAccountDialog("signin"), "primary"),
        usBtn("Create an account", () => usAccountDialog("signup"))),
      mkEl("div", { class: "us-btns" }, usBtn("Forgot your password? Use your recovery code", () => usAccountDialog("recover"), "link-btn")));
  } else {
    el.append(
      usRow({ title: "Username", desc: "For signing in. People in your servers see your display name, not this.", ctl: mkEl("span", { class: "us-value", text: account.user }) }),
      usRow({ title: "Password", desc: "Changing it signs your other devices out.", ctl: usBtn("Change password", () => usAccountDialog("change")) }),
      idVault.key
        ? usRow({ title: "Identity and server sync", desc: "This device uses your account's identity, and your server list follows you to every device you sign in on.", ctl: usPill("On", "ok") })
        : usRow({ title: "Identity and server sync", desc: "Off on this device. Enter your password once here to keep your identity and server list in sync.",
          ctl: usBtn("Sync identity and servers…", () => usAccountDialog("signin", { reason: "Enter your password once on this device to keep your identity and server list in sync." }), "primary") }),
      usRow({ title: "Recovery code", desc: "You saw it once: when you made the account or last reset your password. It's the only way back in if you forget your password, and nobody can reset it for you. Keep it in a password manager. Resetting your password with it gives you a new one." }),
      mkEl("div", { class: "us-btns" }, usBtn("Sign out", usLogout, "us-danger")));
  }
  el.append(usHr(), usH("Your identity"),
    usP("Messages, reactions and changes you make are signed with a key that lives in this browser" + (account.token && idVault.key ? " (and, encrypted, in your account)" : "") + "."),
    usRow({ title: "User ID", desc: "A hash of your public key: the same in every server.", ctl: usCopyVal(ID.uid, "User ID copied") }),
    usRow({ title: "Safety number", desc: "Compare it with what a friend sees on your profile, in person or on a call. When it matches, messages from you really are from you.", ctl: usCopyVal(safetyNumber(ID.uid), "Safety number copied", "us-safety") }));
  // the setup wizard again (its own spot, away from Appearance)
  el.append(usHr(), usH("Setup"),
    usRow({ title: "Setup wizard", desc: "The first-run steps again: account, name, light or dark, and joining a server.", ctl: usBtn("Run setup again", () => { closeUserSettings(); setupWizard({ again: true }); }) }));
}

// --- Profile: the Edit profile form itself, inline
function usProfile(el) {
  const s = cur() || railOrder().map((id) => S.servers.get(id)).find((x) => x && x.g) || null;
  el.append(usP("Everyone in your servers sees your profile, encrypted like your messages. Your name, pronouns, about me, picture and banner are the same everywhere; a nickname and picture can also be set for one server."));
  const ed = profileEditor({ srv: s, pickServer: true, cancelText: "Reset", onSaved: () => usRenderSection({ keepScroll: true }), onCancel: () => usRenderSection({ keepScroll: true }) });
  el.append(mkEl("div", { class: "us-profile" }, ed.el));
}

// --- Privacy & Safety
function usPrivacy(el) {
  usSocialPrivacy(el); // friends and direct messages
  el.append(usH("Who sees what"),
    mkEl("ul", { class: "us-list" },
      mkEl("li", { text: "Your name, profile, status and messages are encrypted in your browser. Only people with a server's invite link can read them; the database only stores ciphertext and hashes." }),
      mkEl("li", { text: "Your Hive account (if you make one) never sees your password or recovery code, only a stretched form of them." })));
  const inv = usId();
  el.append(usRow({ title: "Appear offline (Invisible)", id: inv,
    desc: "You show as offline to everyone, but can still read and send. Same as picking Invisible under Status.",
    ctl: usSwitch(inv, prefs.status === "invisible", (on) => { setStatus(on ? "invisible" : "online"); }) }));
  el.append(usHr(), usH("Read receipts"),
    usP(`Set per server by people who can manage it. "${RECEIPTS.delivered}": others only see that a message reached someone. "${RECEIPTS.read}": your app also tells the sender when you've read it. In a server with view-once mode on, your app always tells everyone what you've seen (that's how messages know when to disappear).`));
  const servers = railOrder().map((id) => S.servers.get(id)).filter(Boolean);
  if (!servers.length) el.append(usP("You're not in any servers yet.", "us-desc us-empty"));
  else el.append(mkEl("ul", { class: "us-kv" }, servers.map((s) => mkEl("li", {}, mkEl("span", { class: "us-kv-k", text: s.name }), usPill(RECEIPTS[receiptsMode(s)] + (s.vo ? " · view-once" : ""), receiptsMode(s) === "read" ? "warn" : "")))));
  const plain = [];
  for (const s of servers) for (const c of s.channels.values()) if (c.plain) plain.push(`🔓 #${c.name} in ${s.name}`);
  el.append(usHr(), usH("Channels that aren't encrypted"),
    usP("Channels marked 🔓 are stored as plain text so tools like Claude can read and post there with the site's public key. Anyone who has that key can read them, so don't put secrets there."),
    plain.length ? mkEl("ul", { class: "us-list" }, plain.slice(0, 30).map((t) => mkEl("li", { text: t }))) : usP("None in your servers.", "us-desc us-empty"));
  el.append(usHr(), usH("Danger zone"),
    usRow({ title: "Clear local data", cls: "us-danger-row",
      desc: "Removes everything Hive keeps in this browser for you: identity key, server list, settings, drafts, saved messages, your own sound and background pictures. Other people and your other devices are not affected.",
      ctl: usBtn("Clear local data…", usClearLocal, "us-danger") }));
}
// all of this person's hive-* keys (store keys; the demo's shared "database" excluded)
function usLocalKeys() { return store.keys("hive-"); }
async function usClearLocal() {
  const synced = !!(account.token && idVault.key);
  const ok = await confirmBox({
    title: "Clear local data?",
    text: (synced ? "You're signed in with sync on: sign in again afterwards to get your identity, servers and settings back. "
      : "You're not syncing with a Hive account, so your identity is gone for good and you'll need the invite links to get back into your servers. ")
      + (account.token ? "This signs you out and reloads the page." : "The page reloads afterwards."),
    ok: "Clear and reload",
  });
  if (!ok) return;
  if (account.token) { try { await signOut(); } catch (e) { console.error(e); } }
  if (GUEST) return guestWipe(); // a guest's data is all in this tab: same as leaving guest mode
  await HiveTheme.dropAllImgs(); // background images (IndexedDB)
  for (const k of usLocalKeys()) store.del(k);
  try { sessionStorage.clear(); } catch {}
  location.reload();
}

// --- Devices & Data
function usData(el) {
  const bytes = usLocalKeys().reduce((n, k) => n + k.length + (store.get(k) || "").length, 0);
  el.append(usH("This device"),
    usRow({ title: "Identity", desc: account.token && idVault.key ? "Kept in this browser and, encrypted, in your Hive account." : GUEST ? "Kept only in this tab: closing it ends this guest. A Hive account keeps it." : "Kept only in this browser. A Hive account keeps it safe on your other devices too.", ctl: usPill(account.token && idVault.key ? "Synced" : GUEST ? "This tab" : "This browser", account.token && idVault.key ? "ok" : "") }),
    usRow({ title: "Servers", desc: account.token && idVault.key ? "Your server list syncs with your account." : "Your server list is kept in this browser.", ctl: mkEl("span", { class: "us-value", text: String(S.servers.size) }) }),
    usRow({ title: "Storage used", desc: "What Hive keeps in this browser for you (messages are not stored here, they're read from the database).", ctl: mkEl("span", { class: "us-value", text: (bytes * 2 / 1024).toFixed(bytes > 5000 ? 0 : 1) + " KB" }) }));
  if (S.installPrompt) el.append(usRow({ title: "Install Hive as an app", desc: "Its own window and icon, and notifications on more phones.", ctl: usBtn("Install", () => { $("install").click(); setTimeout(() => usRefresh(), 1500); }, "primary") }));
  const file = mkEl("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: () => { const f = file.files && file.files[0]; file.value = ""; if (f) usImport(f); } });
  el.append(usHr(), usH("Export and import settings"),
    usP("A JSON file with your settings: theme, emoji, sounds, status, notification levels, keywords, appearance and folders. No keys, no invite links."),
    mkEl("div", { class: "us-btns" }, usBtn("Export settings", usExport), usBtn("Import settings…", () => file.click()), file));
}
function usSettingsFile() {
  return { kind: "hive-settings", ...settingsSync.snapshot(), sound: S.sound, soundName: soundPref.name === "custom" ? undefined : soundPref.name, soundVol: soundPref.vol };
}
function usExport() {
  const blob = new Blob([JSON.stringify(usSettingsFile(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = mkEl("a", { href: url, download: `hive-settings-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast("Settings exported");
}
async function usImport(f) {
  let v = null;
  try { if (f.size < 300000) v = JSON.parse(await f.text()); } catch {}
  if (!v || typeof v !== "object" || v.v !== 1 || (v.kind && v.kind !== "hive-settings")) return toast("That isn't a Hive settings file");
  applySynced(v); // the same path as settings loaded from the account
  if (SOUNDS[v.soundName] && v.soundName !== "custom") store.set("hive-sound-name", v.soundName);
  if (typeof v.soundVol === "number" && v.soundVol >= 0 && v.soundVol <= 1) store.set("hive-sound-vol", String(v.soundVol));
  settingsSync.touch(); // and on to the account, when signed in
  toast("Settings imported");
  usRenderSection({ keepScroll: true });
}

// --- Appearance
function usPreview() {
  const box = mkEl("div", { class: "log us-preview", "aria-label": "Preview of messages with these settings" });
  const other = S.emoji === "twitter" ? "apple" : "twitter"; // someone with another emoji style
  const t0 = new Date(Date.now() - 4 * 6e4);
  const msgs = [
    { n: "Maya", id: "maya", at: t0, t: "Has anyone checked the hives today? 🐝", es: other },
    { n: "Maya", id: "maya", at: new Date(t0.getTime() + 3e4), t: "The new frames came in 🎉", es: other, cont: true },
    { n: S.name || "You", id: S.name || "you", at: new Date(), t: "On my way, bringing the smoker 🍯🔥", mine: true },
  ];
  for (const m of msgs) {
    const gutter = mkEl("div", { class: "gutter" });
    const body = mkEl("div", { class: "body" });
    if (m.cont) gutter.append(mkEl("span", { class: "side-time", text: fmtShort(m.at) }));
    else {
      const av = mkEl("div", { class: "avatar", text: initials(m.n) }); av.style.background = colorFor(m.id); gutter.append(av);
      body.append(mkEl("div", { class: "meta" }, mkEl("span", { class: "who", text: m.n }), mkEl("span", { class: "time", text: fmtTime(m.at) })));
    }
    const text = mkEl("div", { class: "text", text: m.t });
    text.dataset.es = !S.emojiMine && m.es ? m.es : S.emoji;
    emojify(text, text.dataset.es);
    body.append(text);
    box.append(mkEl("div", { class: "msg" + (m.cont ? " cont" : " first") + (m.mine ? " mine" : "") }, gutter, body));
  }
  return box;
}
// A small Hive (rail, channels, chat, composer) in token set t (theme.js) over background w (a
// prefs.bg, or null), for the preview at the top and the theme editor. The messages are usPreview's.
function usMini(t, w) {
  const box = mkEl("div", { class: "us-mini", "aria-hidden": "true" });
  HiveTheme.setVars(box, t);
  const main = mkEl("div", { class: "us-mini-main" });
  const css = w ? HiveTheme.wallCss(w) : "";
  if (css) {
    const wall = mkEl("div", { class: "us-mini-wall" });
    wall.style.background = css;
    if (w.blur) wall.style.filter = `blur(${Math.ceil(w.blur / 2)}px)`; // the preview is about half size
    const shade = mkEl("div", { class: "us-mini-shade" });
    shade.style.opacity = Math.max(w.dim, HiveTheme.dimFloor(HiveTheme.wallSamples(w), t)) / 100;
    (w.all ? box : main).append(wall, shade);
    box.classList.add(w.all ? "wall-all" : "wall-chat");
    if (w.all) box.style.setProperty("--mini-op", w.op + "%");
  }
  main.append(mkEl("div", { class: "us-mini-head", text: "# hive-talk" }), usPreview(),
    mkEl("div", { class: "us-mini-cmp" }, mkEl("span", { text: "Message #hive-talk" }), mkEl("span", { class: "us-mini-send", text: "➤" })));
  box.append(mkEl("div", { class: "us-mini-rail" }, mkEl("i", { class: "on" }), mkEl("i"), mkEl("i")),
    mkEl("div", { class: "us-mini-side" }, mkEl("b", { text: "The Apiary" }), ["general", "hive-talk", "honey"].map((n) => mkEl("span", { class: n === "hive-talk" ? "on" : "", text: "# " + n }))),
    main);
  return box;
}
// a theme card's swatch: background, a panel, two lines of text, the accent
function usThemeSwatch(t) {
  const sw = mkEl("span", { class: "us-tsw", "aria-hidden": "true" }, mkEl("span", { class: "us-tsw-side" }),
    mkEl("span", { class: "us-tsw-body" }, mkEl("i", { class: "l1" }), mkEl("i", { class: "l2" }), mkEl("i", { class: "acc" })));
  HiveTheme.setVars(sw, t);
  return sw;
}
const usThemeId = () => [...crypto.getRandomValues(new Uint8Array(10))].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
// a name not already used by another of your themes ("Ocean", "Ocean 2"...)
function usThemeName(name, skipId = "") {
  const base = HiveTheme.cleanName(name) || "My theme", used = new Set(prefs.themes.filter((x) => x.id !== skipId).map((x) => x.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) { const n = HiveTheme.cleanName(base.slice(0, 26) + " " + i); if (!used.has(n.toLowerCase())) return n; }
}
// th: {id, name, c}; id "" adds a new one. Returns the saved id, or "" when the list is full.
function saveCustomTheme(th) {
  const list = prefs.themes.slice(), i = th.id ? list.findIndex((x) => x.id === th.id) : -1;
  if (i < 0 && list.length >= HiveTheme.MAX_THEMES) return "";
  const id = i < 0 ? usThemeId() : th.id;
  const item = { id, name: usThemeName(th.name, id), c: th.c };
  if (i < 0) list.push(item); else list[i] = item;
  prefs.themes = HiveTheme.normThemes(list);
  savePrefs();
  setTheme("c:" + id);
  return id;
}
function deleteCustomTheme(id) {
  prefs.themes = prefs.themes.filter((x) => x.id !== id);
  savePrefs();
  if (S.theme === "c:" + id) setTheme("system"); else applyTheme();
}
// prefs.bg + patch; save: false while a slider is still moving (the change event saves)
function setWall(patch, save = true) {
  prefs.bg = HiveTheme.normWall({ ...prefs.bg, ...patch });
  if (save) savePrefs();
  applyTheme();
}
// [value, label] for the theme pickers outside the settings page
function themeChoices() {
  return [...HiveTheme.PRESET_ORDER.map((k) => [k, k === "system" ? "Match my system" : HiveTheme.PRESETS[k].name]),
    ...prefs.themes.map((x) => ["c:" + x.id, x.name + " (yours)"])];
}
const WALL_ERRORS = {
  type: "That isn't a picture Hive can use: PNG, JPEG, WebP, GIF or AVIF.",
  read: "That picture couldn't be opened.",
  big: "That picture is too big, even made smaller.",
  full: `You have ${HiveTheme.MAX_IMGS} pictures already: remove one first.`,
  store: "This browser won't store pictures for Hive (a private window?).",
};
async function usAddWall(file) {
  try {
    const id = await HiveTheme.addImg(file);
    setWall({ k: "img", img: id });
    toast("Background set. The picture stays on this device.");
  } catch (e) { toast(WALL_ERRORS[e && e.message] || WALL_ERRORS.read); }
  if (US.tab === "appearance") usRenderSection({ keepScroll: true });
}
// Ctrl+V of a picture anywhere in Appearance makes it the background (and never reaches the composer)
function usWallPaste(e) {
  if (US.tab !== "appearance") return;
  const f = [...(e.clipboardData ? e.clipboardData.files : [])].find((x) => x.type.startsWith("image/"));
  if (!f) return;
  e.preventDefault(); e.stopPropagation();
  usAddWall(f);
}
async function usPasteWall() {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((x) => x.startsWith("image/"));
      if (type) return usAddWall(new File([await item.getType(type)], "pasted", { type }));
    }
    toast("There's no picture on the clipboard");
  } catch { toast("Press Ctrl+V (⌘V on a Mac) here to paste a picture"); }
}

function usAppearance(el) {
  const d = $("dlgUser");
  if (d && !d.dataset.wallPaste) { d.dataset.wallPaste = "1"; d.addEventListener("paste", usWallPaste); }
  const curT = () => HiveTheme.resolve(S.theme, prefs.themes).t;
  const pv = mkEl("div", { class: "us-preview-wrap" });
  const redraw = () => { pv.textContent = ""; pv.append(usMini(curT(), prefs.bg)); };
  redraw();
  if (prefs.bg.k === "img" && prefs.bg.img) HiveTheme.loadImg(prefs.bg.img).then(() => { if (pv.isConnected) redraw(); });
  el.append(pv);
  const wallBox = mkEl("div", { class: "us-wall" });
  const ed = mkEl("div", { class: "us-card us-ted", hidden: true });
  const pick = (id) => { setTheme(id); redraw(); usWallBlock(wallBox, redraw); };

  // theme cards: a radio group (arrow keys move between them)
  const cur = HiveTheme.known(S.theme, prefs.themes) ? S.theme : "system";
  const name = usId();
  const grid = mkEl("div", { class: "us-tgrid" });
  const card = (id, label, title, sw, extra) => {
    const rid = usId();
    const r = mkEl("input", { type: "radio", name, id: rid, value: id, class: "us-tcard-in" });
    r.checked = id === cur;
    r.onchange = () => { if (r.checked) pick(id); };
    grid.append(mkEl("div", { class: "us-tcard" + (id === cur ? " on" : "") + (extra ? " has-edit" : "") }, r,
      mkEl("label", { for: rid, title }, sw, mkEl("span", { class: "us-tcard-name", text: label })), extra));
  };
  for (const k of HiveTheme.PRESET_ORDER) {
    if (k === "system") card(k, "Match my system", "Light or dark, following your device", mkEl("span", { class: "us-tsw-split" }, usThemeSwatch(HiveTheme.presetTokens("light")), usThemeSwatch(HiveTheme.presetTokens("dark"))));
    else { const p = HiveTheme.PRESETS[k]; card(k, p.name, p.desc || p.name, usThemeSwatch(HiveTheme.presetTokens(k))); }
  }
  for (const th of prefs.themes) {
    card("c:" + th.id, th.name, "Your theme", usThemeSwatch(HiveTheme.derive(th.c)),
      mkEl("button", { type: "button", class: "icon-btn us-tcard-edit", title: "Edit " + th.name, "aria-label": "Edit " + th.name, text: "✎", onclick: () => usThemeEditor(ed, th) }));
  }
  grid.append(mkEl("button", { type: "button", class: "us-tcard us-tnew", onclick: () => {
    if (prefs.themes.length >= HiveTheme.MAX_THEMES) return toast(`You have ${HiveTheme.MAX_THEMES} themes: delete one first`);
    usThemeEditor(ed, { id: "", name: usThemeName("My theme"), c: HiveTheme.baseOf(S.theme, prefs.themes) });
  } }, mkEl("span", { class: "us-tnew-plus", "aria-hidden": "true", text: "+" }), mkEl("span", { class: "us-tcard-name", text: "New theme" })));
  const fs = mkEl("fieldset", { class: "us-radios" }, mkEl("legend", { class: "us-h", text: "Theme" }), grid);
  fs.addEventListener("change", () => { for (const c of grid.querySelectorAll(".us-tcard")) { const i = c.querySelector("input"); c.classList.toggle("on", !!(i && i.checked)); } });
  el.append(fs, ed);

  // import a shared theme
  const iid = usId();
  const code = mkEl("input", { id: iid, class: "us-input us-code-in", placeholder: "hive-theme:…", autocomplete: "off", spellcheck: false, maxLength: 200 });
  const err = mkEl("p", { class: "acc-err", hidden: true, role: "alert" });
  el.append(mkEl("form", { class: "us-form us-import", onsubmit: (e) => {
    e.preventDefault();
    const th = HiveTheme.decode(code.value);
    if (!th) { err.textContent = "That isn't a Hive theme code. Codes start with hive-theme: and hold only colours and a name."; err.hidden = false; return; }
    const id = saveCustomTheme({ id: "", name: th.name, c: th.c });
    if (!id) { err.textContent = `You have ${HiveTheme.MAX_THEMES} themes: delete one first.`; err.hidden = false; return; }
    toast(`Theme "${themeName("c:" + id)}" added`);
    usRenderSection({ keepScroll: true });
  } },
    mkEl("label", { class: "us-row-title", for: iid, text: "Add a theme someone shared" }),
    usP("Paste a theme code. Make your own with New theme, then Copy code to share it."),
    mkEl("div", { class: "us-cs-row" }, code, mkEl("button", { type: "submit", text: "Add" })), err));

  el.append(usHr(), wallBox);
  usWallBlock(wallBox, redraw);
  el.append(usHr(), usH("Message display"));
  const cid = usId(), fid = usId(), sid = usId(), mid = usId();
  el.append(
    usRow({ title: "Compact mode", id: cid, desc: "No avatars, tighter rows: more messages on screen.", ctl: usSwitch(cid, prefs.look.compact, (on) => { setLook("compact", on); redraw(); }) }),
    usRow({ title: "Chat font size", id: fid, desc: "The text of messages (the rest of Hive stays the same).", ctl: usRange(fid, 12, 20, prefs.look.font, "px", (v) => setLook("font", v)) }),
    usRow({ title: "Space between message groups", id: sid, desc: "Extra room above each new sender.", ctl: usRange(sid, 0, 24, prefs.look.spacing, "px", (v) => setLook("spacing", v)) }),
    usRow({ title: "Animations", id: mid, desc: "\"Match my system\" follows your device's reduced-motion setting.",
      ctl: usSelect(mid, [["system", "Match my system"], ["reduce", "Reduce motion"], ["full", "Allow animations"]], prefs.look.motion, (v) => setLook("motion", v)) }));
  el.append(usHr());
  el.append(usRadios("Emoji style", Object.entries(EMOJI_PACKS).map(([k, p]) => [k, p.label, k === "native" ? "Whatever your device draws" : "Loaded from a CDN, the same on every device"]),
    S.emoji, (k) => { setEmojiStyle(k); redraw(); }));
  const eid = usId();
  el.append(usRow({ title: "Use my emoji style for everyone's messages", id: eid, desc: "Off: each message shows emoji in the style its sender picked (like Maya's in the preview).",
    ctl: usSwitch(eid, S.emojiMine, (on) => { setEmojiMine(on); redraw(); }) }));
  el.append(usHr(), mkEl("div", { class: "us-btns" }, usBtn("Reset message display", () => { resetLook(); usRenderSection({ keepScroll: true }); toast("Message display reset"); })));
}

// The custom theme editor, in box: a few base colours, everything else derived (theme.js), with a
// live preview and the contrast checks. th: {id ("" = new), name, c: {bg, panel, text, accent, on}}
function usThemeEditor(box, th) {
  const st = { name: th.name, c: { ...th.c } };
  box.textContent = "";
  box.hidden = false;
  const nid = usId();
  const nameIn = mkEl("input", { id: nid, class: "us-input", maxLength: 30, autocomplete: "off", value: st.name });
  nameIn.oninput = () => { st.name = nameIn.value; };
  const pv = mkEl("div", { class: "us-ted-pv" });
  const report = mkEl("div", { class: "us-ted-checks" });
  const rows = mkEl("div", { class: "us-ted-cols" });
  const autoRows = []; // optional colours: while "automatic", their picker shows what's used instead
  const draw = () => {
    const t = HiveTheme.derive(st.c);
    pv.textContent = ""; pv.append(usMini(t, null));
    for (const r of autoRows) if (!st.c[r.k]) r.set(r.shown(t));
    report.textContent = "";
    const list = HiveTheme.checks(t);
    const low = list.filter(([, r, min]) => r < min);
    // WCAG AA for normal text: 4.5:1. Text on the background or panels is what the warning is about
    const hard = list.slice(0, 2).filter(([, r, min]) => r < min);
    if (hard.length) report.append(mkEl("p", { class: "us-warn", role: "alert", text: "⚠ " + hard.map(([l, r]) => `${l}: ${r.toFixed(1)}:1`).join(", ") + ". That's below 4.5:1 (WCAG AA), so messages will be hard to read. Make the text and background colours further apart." }));
    else if (low.length) report.append(mkEl("p", { class: "us-warn soft", text: "Readable, but: " + low.map(([l, r, min]) => `${l.toLowerCase()} ${r.toFixed(1)}:1 (aim for ${min}:1)`).join(", ") + "." }));
    report.append(mkEl("ul", { class: "us-kv us-ratios" }, list.map(([l, r, min]) => mkEl("li", {}, mkEl("span", { class: "us-kv-k", text: l }),
      usPill(r.toFixed(1) + ":1 " + (r >= min ? "✓" : "✗"), r >= min ? "ok" : "bad")))));
  };
  // one colour: the picker plus its #hex, kept in step
  // auto: [tick box text, (tokens) => the colour used while it's ticked] for an optional colour
  const colorRow = (k, label, auto) => {
    const id = usId();
    const pick = mkEl("input", { type: "color", id, class: "us-color", value: st.c[k] || "#000000" });
    const hex = mkEl("input", { class: "us-hex", maxLength: 7, value: st.c[k] || "", autocomplete: "off", spellcheck: false, "aria-label": label + " as a hex code" });
    const set = (v) => { pick.value = v; hex.value = v; hex.classList.remove("bad"); };
    pick.oninput = () => { st.c[k] = pick.value; hex.value = pick.value; hex.classList.remove("bad"); draw(); };
    hex.oninput = () => {
      const v = hex.value.trim().toLowerCase(), m = /^#?([0-9a-f]{6})$/.exec(v);
      hex.classList.toggle("bad", !m);
      if (m) { st.c[k] = "#" + m[1]; pick.value = st.c[k]; draw(); }
    };
    const kids = [mkEl("label", { class: "us-row-title", for: id, text: label }), mkEl("div", { class: "us-ted-ctl" }, pick, hex)];
    if (auto) {
      const aid = usId();
      const a = mkEl("input", { type: "checkbox", id: aid });
      a.checked = !st.c[k];
      const sync = () => { pick.disabled = hex.disabled = a.checked; };
      a.onchange = () => { st.c[k] = a.checked ? "" : pick.value; sync(); draw(); };
      sync();
      kids.push(mkEl("label", { class: "check us-ted-auto", for: aid }, a, mkEl("span", { text: auto[0] })));
      autoRows.push({ k, set, shown: auto[1] });
    }
    return mkEl("div", { class: "us-ted-row" }, ...kids);
  };
  rows.append(colorRow("bg", "Background"), colorRow("panel", "Panels"), colorRow("text", "Text"), colorRow("accent", "Accent"),
    colorRow("on", "Text on the accent", ["Pick automatically", (t) => t.onAccent]),
    colorRow("box", "Message box", ["Same as panels", (t) => t.box]),
    colorRow("boxLine", "Message box border", ["Same as the accent", (t) => t.boxFocus]));
  const close = () => { box.hidden = true; box.textContent = ""; };
  const btns = mkEl("div", { class: "us-btns" },
    usBtn(th.id ? "Save and use" : "Create and use", () => {
      const id = saveCustomTheme({ id: th.id, name: st.name, c: st.c });
      if (!id) return toast(`You have ${HiveTheme.MAX_THEMES} themes: delete one first`);
      // the page redraws right away, so the outcome is a toast: kept only if the browser really stored it
      if (store.get(PREFS_KEY) !== JSON.stringify(prefs)) return toast("Not saved: this browser's storage is full. It's in use until you reload");
      toast(`Theme "${themeName("c:" + id)}" saved` + (account.token ? " (syncs to your account)" : ""));
      usRenderSection({ keepScroll: true });
    }, "primary"),
    usBtn("Cancel", close, "ghost"),
    usBtn("Copy code", () => copy(HiveTheme.encode({ name: st.name, c: st.c }), "Theme code copied: paste it to a friend")),
    th.id && usBtn("Delete", async () => {
      if (!(await confirmBox({ title: `Delete "${th.name}"?`, text: "It goes on all your devices. Anyone you shared its code with keeps their copy.", ok: "Delete" }))) return;
      deleteCustomTheme(th.id);
      toast("Theme deleted");
      usRenderSection({ keepScroll: true });
    }, "us-danger"));
  box.append(mkEl("h3", { class: "us-h", text: th.id ? "Edit theme" : "New theme" }),
    mkEl("div", { class: "us-ted-grid" },
      mkEl("div", {}, mkEl("label", { class: "us-row-title", for: nid, text: "Name" }), nameIn, rows,
        usP("Muted text, lines, hover and the red and green are worked out from these, so they stay readable.")),
      mkEl("div", {}, pv, report)),
    btns);
  draw();
  nameIn.focus({ preventScroll: true }); // first: a focus() stops a smooth scroll that is under way
  box.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// Background: none, a colour, a gradient or one of your pictures (this device only), with dim,
// blur and (whole app) panel opacity. redraw: the preview at the top of Appearance.
function usWallBlock(box, redraw) {
  box.textContent = "";
  const w = prefs.bg, t = HiveTheme.resolve(S.theme, prefs.themes).t;
  const again = () => { redraw(); usWallBlock(box, redraw); };
  // redraws the block, keeping the focus on the same control (values are fixed keys or [a-z0-9] ids)
  const change = (patch) => {
    const a = document.activeElement;
    const sel = a && box.contains(a) ? (a.type === "radio" ? `input[type=radio][value="${a.value}"]` : a.classList.contains("us-switch") ? "input.us-switch" : a.type === "color" ? "input[type=color]" : "") : "";
    setWall(patch); again();
    const f = sel && box.querySelector(sel);
    if (f) f.focus({ preventScroll: true });
  };
  box.append(usH("Background"), usP("Behind your messages. A layer of the theme's background colour goes over it, so text stays readable."));
  const kind = mkEl("div", { class: "us-seg", role: "radiogroup", "aria-label": "Background" });
  const gname = usId();
  for (const [k, label] of [["none", "None"], ["solid", "Colour"], ["grad", "Gradient"], ["img", "Picture"]]) {
    const id = usId();
    const r = mkEl("input", { type: "radio", name: gname, id, value: k });
    r.checked = w.k === k;
    r.onchange = () => {
      if (!r.checked) return;
      if (k !== "img" || prefs.bg.img) return change({ k });
      HiveTheme.listImgs().then((l) => change({ k, img: l.length ? l[l.length - 1].id : "" })); // the newest picture
    };
    kind.append(r, mkEl("label", { for: id, text: label }));
  }
  box.append(kind);
  if (w.k === "solid") {
    const id = usId();
    const c = mkEl("input", { type: "color", id, class: "us-color", value: w.c });
    c.oninput = () => { setWall({ c: c.value }, false); redraw(); };
    c.onchange = () => change({ c: c.value });
    box.append(usRow({ title: "Colour", id, ctl: c }));
  }
  if (w.k === "grad") {
    const g = mkEl("div", { class: "us-wgrid", role: "radiogroup", "aria-label": "Gradient" });
    const gn = usId();
    for (const [k, v] of Object.entries(HiveTheme.GRADS)) {
      const id = usId();
      const r = mkEl("input", { type: "radio", name: gn, id, value: k, class: "us-tcard-in" });
      r.checked = w.g === k;
      r.onchange = () => { if (r.checked) change({ g: k }); };
      const sw = mkEl("span", { class: "us-wsw", "aria-hidden": "true" });
      sw.style.background = HiveTheme.gradCss(k);
      g.append(mkEl("div", { class: "us-wcard" + (w.g === k ? " on" : "") }, r, mkEl("label", { for: id }, sw, mkEl("span", { text: v.name }))));
    }
    box.append(g);
  }
  if (w.k === "img") {
    const g = mkEl("div", { class: "us-wgrid", role: "radiogroup", "aria-label": "Your pictures" });
    const file = mkEl("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/avif", hidden: true,
      onchange: () => { const f = file.files && file.files[0]; file.value = ""; if (f) usAddWall(f); } });
    box.append(g, mkEl("div", { class: "us-btns" }, usBtn("Add a picture…", () => file.click()), usBtn("Paste", usPasteWall), file),
      usP(HiveTheme.guest ? "Pictures stay in this tab only: they're gone when you close or reload it." : `Pictures stay on this device: never uploaded, never synced. Your other devices show no background for them. Up to ${HiveTheme.MAX_IMGS}; you can also paste one with Ctrl+V.`));
    HiveTheme.listImgs().then((list) => {
      if (!g.isConnected) return;
      if (!list.length) { g.append(usP("No pictures yet.", "us-desc us-empty")); return; }
      const gn = usId();
      for (const im of list) {
        const id = usId();
        const r = mkEl("input", { type: "radio", name: gn, id, value: im.id, class: "us-tcard-in" });
        r.checked = w.img === im.id;
        r.onchange = () => { if (r.checked) change({ img: im.id }); };
        const sw = mkEl("span", { class: "us-wsw", "aria-hidden": "true" });
        sw.style.background = `url("${im.url}") center / cover`; // an object URL from theme.js
        const del = mkEl("button", { type: "button", class: "us-wdel", title: "Remove this picture", "aria-label": "Remove this picture", text: "✕", onclick: async () => {
          await HiveTheme.delImg(im.id).catch(() => {});
          if (prefs.bg.img === im.id) setWall({ img: "" });
          again();
        } });
        g.append(mkEl("div", { class: "us-wcard" + (w.img === im.id ? " on" : "") }, r, mkEl("label", { for: id }, sw, mkEl("span", { text: im.w && im.h ? `${im.w}×${im.h}` : "Picture" })), del));
      }
    });
  }
  if (w.k === "none") return;
  const floor = HiveTheme.dimFloor(HiveTheme.wallSamples(w), t);
  const aid = usId(), did = usId(), bid = usId(), oid = usId();
  box.append(
    usRow({ title: "Behind the whole app", id: aid, desc: "Off: only behind the chat. On: the channel list and member list let it show through too.",
      ctl: usSwitch(aid, w.all, (on) => change({ all: on })) }),
    usRow({ title: "Dim", id: did, desc: floor ? `At least ${floor}% with this theme and background, so text stays readable.` : "How much of the theme's background colour goes over it.",
      ctl: usRange(did, floor, 95, Math.max(w.dim, floor), "%", (v) => { setWall({ dim: v }, false); redraw(); }, (v) => setWall({ dim: v })) }),
    usRow({ title: "Blur", id: bid, desc: "Softens a busy picture behind the text.",
      ctl: usRange(bid, 0, 24, w.blur, "px", (v) => { setWall({ blur: v }, false); redraw(); }, (v) => setWall({ blur: v })) }));
  if (w.all) box.append(usRow({ title: "Panel opacity", id: oid, desc: "100%: the channel and member lists stay solid.",
    ctl: usRange(oid, 60, 100, w.op, "%", (v) => { setWall({ op: v }, false); redraw(); }, (v) => setWall({ op: v })) }));
}

// --- Notifications
function usNotifications(el) {
  const p = "Notification" in window ? Notification.permission : "unsupported";
  const notifCtl = p === "granted" ? usPill("On", "ok") : p === "denied" ? usPill("Blocked", "bad") : p === "unsupported" ? usPill("Not available")
    : usBtn("Turn on", async () => { await askNotify(); usRenderSection({ keepScroll: true }); }, "primary");
  el.append(usH("Desktop notifications"),
    usRow({ title: "Popups for new messages", ctl: notifCtl,
      desc: p === "granted" ? "You get a popup for new messages while Hive isn't in front."
        : p === "denied" ? "Your browser blocks them for this site. Allow notifications in the site settings (the icon left of the address), then reload."
          : p === "unsupported" ? "This browser can't show notifications." : "Get a popup for new messages while Hive isn't in front. Your browser will ask first." }));
  const lid = usId(), did = usId();
  el.append(
    usRow({ title: "Default for servers you join", id: lid, desc: "Servers you're already in keep their own setting.",
      ctl: usSelect(lid, Object.entries(LEVELS), prefs.notif.d, (v) => { setDefaultLevel(v); toast("Servers you join: " + LEVELS[v]); }) }),
    usRow({ title: "Let /important through Do not disturb", id: did, desc: "Messages sent with /important (and important channels) still notify you while you're on Do not disturb.",
      ctl: usSwitch(did, prefs.dndImportant, (on) => { prefs.dndImportant = on; savePrefs(); }) }));
  // keywords
  const kid = usId();
  const kw = mkEl("textarea", { id: kid, class: "us-text", rows: 4, placeholder: "release\nbeekeeping\nmy nickname" });
  kw.value = prefs.keywords.join("\n");
  const save = mkEl("button", { type: "submit", class: "primary", text: "Save keywords", disabled: true });
  kw.oninput = () => { save.disabled = kw.value === prefs.keywords.join("\n"); };
  el.append(usHr(), usH("Keyword alerts"),
    mkEl("form", { class: "us-form", onsubmit: (e) => { e.preventDefault(); setKeywords(kw.value); kw.value = prefs.keywords.join("\n"); save.disabled = true; } },
      mkEl("label", { class: "us-row-title", for: kid, text: "Words that notify you like an @mention" }),
      usP("One word or phrase per line, any case. Matching words are highlighted, and notify you unless the channel is set to Nothing."),
      kw, mkEl("div", { class: "us-btns" }, save)));
  // per server
  const servers = railOrder().map((id) => S.servers.get(id)).filter(Boolean);
  el.append(usHr(), usH("Servers"),
    usP("Per channel: right-click it → Notify me. Nothing still lets /important messages through."));
  if (!servers.length) el.append(usP("You're not in any servers yet.", "us-desc us-empty"));
  for (const s of servers) {
    const id = usId();
    el.append(usRow({ title: s.name, id, cls: "us-row-tight", ctl: usSelect(id, Object.entries(LEVELS), serverLevel(s.id), (v) => { setLevel("s", s.id, v); toast(`${s.name}: ${LEVELS[v]}`); }) }));
  }
  el.append(usHr(), usP(`To keep it calm, Hive alerts you (popup and sound) at most once per channel or thread every ${ALERT_COOLDOWN / 1000} seconds: a burst of messages gives one ding.`, "us-desc us-note"));
}

// --- Sounds
function usSounds(el) {
  const oid = usId(), vid = usId();
  el.append(usRow({ title: "Notification sounds", id: oid, desc: "Hive plays its own sound (never the system one). Do not disturb silences it.",
    ctl: usSwitch(oid, S.sound, (on) => setSoundOn(on)) }));
  const hasCustom = !!store.get("hive-sound-custom");
  const play = (k, label) => mkEl("button", { type: "button", class: "icon-btn us-play", title: "Play " + label, "aria-label": "Play " + label, text: "▶", onclick: () => previewSound(k) });
  const opts = Object.entries(SOUNDS).filter(([k]) => k !== "custom" || hasCustom)
    .map(([k, d]) => { const label = k === "custom" ? "My own sound" : d.label; return [k, label, "", play(k, label)]; });
  el.append(usHr(), usRadios("Sound", opts, soundPref.name, (k) => setSoundName(k)));
  el.append(mkEl("div", { class: "us-btns" }, usBtn(hasCustom ? "Upload a different sound…" : "Upload my own sound…", () => uploadSound(() => usRenderSection({ keepScroll: true })))),
    usP("A short mp3, ogg or wav up to 400 KB. It stays in this browser."));
  el.append(usHr(), usRow({ title: "Volume", id: vid, desc: "Plays the sound when you let go.",
    ctl: usRange(vid, 0, 100, Math.round(soundPref.vol * 100), "%", null, (v) => setSoundVol(v / 100)) }));
  el.append(usP("On/off syncs with your Hive account; the chosen sound and the volume stay in this browser.", "us-desc us-note"));
}

// --- Status
function usStatus(el) {
  const dot = (k) => mkEl("span", { class: "us-st us-st-" + k, "aria-hidden": "true" });
  el.append(usRadios("Status", [
    ["online", STATUSES.online, "Turns Idle by itself after 10 minutes away.", dot("online")],
    ["idle", STATUSES.idle, "", dot("idle")],
    ["dnd", STATUSES.dnd, "No notification popups or sounds.", dot("dnd")],
    ["invisible", STATUSES.invisible, "You show as offline, but can still read and send.", dot("invisible")],
  ], prefs.status, (k) => setStatus(k), "us-status"));
  // custom status, inline
  const c = prefs.custom || { t: "", e: "", until: 0 };
  const eid = usId(), tid = usId(), xid = usId();
  const emoji = mkEl("input", { id: eid, class: "us-cs-emoji", maxLength: 16, placeholder: "🙂", autocomplete: "off", "aria-label": "Status emoji" });
  emoji.value = c.e;
  const text = mkEl("input", { id: tid, class: "us-cs-text", maxLength: 80, placeholder: "What's up?", autocomplete: "off" });
  text.value = c.t;
  const quick = mkEl("div", { class: "cs-quick us-cs-quick" });
  for (const e of CS_EMOJI) quick.append(mkEl("button", { type: "button", text: e, title: e, "aria-label": "Use " + e, onclick: () => { emoji.value = e; text.focus(); } }));
  emojify(quick);
  const sel = usSelect(xid, CS_EXPIRY.map(([v, label]) => [v, label]), prefs.custom && !c.until ? "never" : "today", () => {});
  const err = mkEl("p", { class: "acc-err", hidden: true, role: "alert" });
  const now = prefs.custom ? mkEl("div", { class: "us-card us-cs-now" }, mkEl("span", { class: "us-desc", text: "Now: " }), customLine(prefs.custom),
    prefs.custom.until ? mkEl("span", { class: "us-desc", text: " · clears " + (new Date(prefs.custom.until).toDateString() === new Date().toDateString() ? "at " + fmtTime(new Date(prefs.custom.until)) : fmtWhen(prefs.custom.until)) }) : null) : null;
  const form = mkEl("form", { class: "us-form", noValidate: true, onsubmit: (e) => {
    e.preventDefault();
    const ev = emoji.value.trim(), em = ev ? oneEmoji(ev) : "";
    if (ev && !em) { err.textContent = "Use a single emoji (or leave it empty)."; err.hidden = false; return; }
    err.hidden = true;
    if (!em && !clean(text.value, 80)) { setCustom(null); toast("Custom status cleared"); }
    else { setCustom({ t: text.value, e: em || "", until: csUntil(sel.value) }); toast("Custom status set"); }
    usRenderSection({ keepScroll: true });
  } },
    mkEl("label", { class: "us-row-title", for: tid, text: "Custom status" }),
    usP("Shows under your name in the member list, for everyone in your servers (encrypted, like your name)."),
    now,
    mkEl("div", { class: "us-cs-row" }, emoji, text), quick,
    mkEl("div", { class: "us-cs-row us-cs-after" }, mkEl("label", { for: xid, class: "us-row-title", text: "Clear after" }), sel),
    err,
    mkEl("div", { class: "us-btns" }, mkEl("button", { type: "submit", class: "primary", text: "Save status" }),
      prefs.custom && usBtn("Clear status", () => { setCustom(null); toast("Custom status cleared"); usRenderSection({ keepScroll: true }); }, "ghost")));
  el.append(usHr(), form);
}

// --- Keybinds (read-only) and Language & time
function usKeybinds(el) {
  el.append(usP("Keyboard shortcuts in Hive. They can't be changed (yet)."), shortcutTable());
}
function usLanguage(el) {
  el.append(usH("Language"), usP(`Hive is in English for now. Dates follow your browser's language (${navigator.language || "default"}).`));
  const d = new Date(); d.setHours(14, 5, 0, 0);
  const sample = (o) => d.toLocaleTimeString([], o);
  el.append(usHr(), usRadios("Time format", [
    ["auto", "Automatic", "Your browser's format: " + sample({ hour: "2-digit", minute: "2-digit" })],
    ["24", "24-hour", sample({ hour: "2-digit", minute: "2-digit", hour12: false })],
    ["12", "12-hour", sample({ hour: "numeric", minute: "2-digit", hour12: true })],
  ], prefs.clock, (v) => { setClock(v); toast("Time format saved"); }));
}

// --- bottom of the nav: which Hive this is (app.js's Last-Modified, when the server sends one)
function usVersion(box) {
  box.textContent = "";
  box.append(mkEl("div", { text: "Hive" + (DEMO ? " · demo mode" : "") }));
  if (!US.ver) US.ver = fetch("app.js", { method: "HEAD", cache: "no-cache" }).then((r) => r.headers.get("last-modified")).catch(() => null);
  US.ver.then((lm) => {
    const t = lm ? new Date(lm) : null;
    if (t && !isNaN(t) && box.isConnected) box.append(mkEl("div", { text: "Updated " + t.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) + " " + fmtTime(t) }));
  });
}

// ---------- disappearing messages ----------
// Two ways a message disappears:
//   channel timer   {k:"channel-settings", id, ttl: seconds} (0 = off; TTL_STEPS). Manage channels in an
//                   owned server; in a server nobody owns anyone may (signed), as long as the event
//                   carries only ttl. Every new message in the channel (and its threads) gets
//                   exp = send time + ttl. A "⏱" line in the channel's log says who changed it.
//   per message     the composer's ⏱ button (one message) or "/disappear 1h text": exp = now + that.
// exp (epoch ms, the database's clock) is part of the signed, sealed payload, so it can't be changed
// by anyone else, and every client enforces it: the message, its edits, reactions, pins and thread
// vanish from every view at exp, live (a timer) and after a reload (dropped on arrival). Receivers also
// apply the channel's timer as of the message's row (created_at + ttl), for messages from older apps.
// Events about a disappearing message (edit, del, react, pin, vote, thread start/rename/close) carry
// the same exp, never a later one: an edit can't extend it. A reply carries rex (when the message it
// answers disappears), so its "replying to" line can say "message disappeared" after a reload.
// The rows themselves: expires_at = exp (setup-disappearing.sql), deleted by hive_sweep(), which every
// open Hive calls on start and about every 10 minutes (once for all its tabs). Without that SQL the
// app sends without expires_at and only hides (DIS.sql = false; admins get a one-time note).
const TTL_STEPS = [0, 300, 3600, 28800, 86400, 604800]; // off, 5 min, 1 h, 8 h, 1 day, 7 days
const TTL_DEMO = 10;                                    // demo mode only: 10 seconds, for trying it out
const ttlOk = (v) => TTL_STEPS.includes(v) || (DEMO && v === TTL_DEMO);
const ttlOnly = (m) => "ttl" in m && !("slow" in m) && !("ann" in m);
const ttlChoices = () => [...(DEMO ? [TTL_DEMO] : []), ...TTL_STEPS.slice(1)]; // the composer's ⏱ menu
function ttlMenuSteps(cur) { const l = [...TTL_STEPS, ...(DEMO ? [TTL_DEMO] : [])]; if (cur && !l.includes(cur)) l.push(cur); return l.sort((a, b) => a - b); }
const EXP_MAX = 30 * 86400e3 + 5 * 60e3; // the database takes expiries up to 30 days ahead
const PER_MSG_MAX = 7 * 86400;          // /disappear: at most 7 days
const nowSrv = () => Date.now() + CLOCK.off;
const expField = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const chanTtl = (s, chId) => (((s && s.g && chanOf(s.g, chId)) || {}).ttl) || 0;
const goneSet = (s) => (s.goneIds ||= new Set()); // ids of messages that disappeared (this session)
function fmtTtl(sec) {
  for (const [n, w] of [[604800, "week"], [86400, "day"], [3600, "hour"], [60, "minute"], [1, "second"]]) {
    if (sec >= n && sec % n === 0 && !(n === 604800 && sec === 604800)) { const k = sec / n; return k + " " + w + (k === 1 ? "" : "s"); }
  }
  return Math.round(sec) + " seconds";
}
function fmtIn(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return sec + " s";
  const min = Math.ceil(sec / 60);
  if (min < 60) return min + " min";
  const h = Math.floor(min / 60), mm = min % 60;
  if (h < 24) return h + " h" + (mm ? " " + mm + " min" : "");
  const d = Math.floor(h / 24), hh = h % 24;
  return d + (d === 1 ? " day" : " days") + (hh ? " " + hh + " h" : "");
}
function fmtLeftShort(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return sec < 60 ? sec + "s" : sec < 3600 ? Math.ceil(sec / 60) + "m" : sec < 86400 ? Math.round(sec / 3600) + "h" : Math.round(sec / 86400) + "d";
}

// --- the database part (setup-disappearing.sql); DIS.sql: null not known yet, true there, false missing
const DIS = { sql: null, noted: false, next: { main: 0, thread: 0 } }; // next: the composers' ⏱ (seconds, one message)
const disMissing = (e) => !!e && (["PGRST202", "PGRST204", "42883", "42703"].includes(e.code)
  || /expires_at|hive_post2|hive_sweep|could not find the function|permission denied for (table|column)/i.test(e.message || ""));
const demoDisMissing = () => DEMO && !!store.get("hive-demo-nodis"); // demo: act as if setup-disappearing.sql wasn't run
function disNoSql() {
  if (DIS.sql !== false) console.warn("setup-disappearing.sql isn't run: disappearing messages are hidden, but not deleted from the database");
  DIS.sql = false;
  disNote();
}
// once per browser, to people who can do something about it (admins of the open server)
function disNote() {
  if (DIS.noted || DIS.sql !== false) return;
  const s = cur();
  if (!s || !s.g || (s.g.secured && !iCan(s, P.MANAGE_SERVER) && !iCan(s, P.MANAGE_CHANNELS))) return;
  DIS.noted = true;
  if (store.get("hive-dis-note")) return;
  store.set("hive-dis-note", "1");
  toast("Run setup-disappearing.sql so expired messages are also deleted from the database. Until then they are only hidden.");
}
// one insert with expires_at = exp, again without it when the database doesn't know the column (or
// refuses that time): the expiry is in the payload anyway, so every app still hides it on time
async function withExpiry(exp, insert) {
  if (exp == null || DIS.sql === false) return insert(null);
  try { const r = await insert(exp); DIS.sql = true; return r; }
  catch (e) {
    if (disMissing(e)) { disNoSql(); return insert(null); }
    if (e && e.hint === "hive-expiry") { console.warn("the database refused the expiry, sent without it:", e.message); return insert(null); }
    throw e;
  }
}
// setup-disappearing.sql's functions (demo: demoServerRpc); not serverRpc, which would take a missing
// function for a missing setup-servers.sql
async function disRpc(fn, args) {
  if (DEMO) return demoServerRpc(fn, args);
  let data, error;
  try { ({ data, error } = await getSb().rpc(fn, args)); } catch (e) { error = { message: String((e && e.message) || e) }; }
  if (error) throw Object.assign(new Error(error.message || "Something went wrong."), { code: error.code, hint: error.hint || "" });
  return data;
}
// demo stand-in for hive_sweep(): every demo row whose expires_at has passed
function demoSweep() {
  const now = Date.now(), keys = [];
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith("hive-demo-rows-")) keys.push(k); } } catch {}
  for (const k of keys) {
    const all = store.json(k, []);
    const keep = all.filter((r) => !(r.expires_at && Date.parse(r.expires_at) < now));
    if (keep.length !== all.length) { n += all.length - keep.length; store.set(k, JSON.stringify(keep)); }
  }
  return { deleted: n, more: false };
}
// deletes expired rows (any server's: the function only ever removes rows whose own time is up).
// At most once per SWEEP_EVERY for all tabs of this browser; force: now.
const SWEEP_EVERY = DEMO ? 30e3 : 10 * 60e3, SWEEP_KEY = "hive-sweep-at";
async function hiveSweep(force = false) {
  if (!force && DIS.sql === false) return 0; // not set up: don't ask again this session
  let last = 0;
  try { last = Number(localStorage.getItem(SWEEP_KEY)) || 0; } catch {}
  if (!force && Date.now() - last < SWEEP_EVERY - 2000) return 0;
  try { localStorage.setItem(SWEEP_KEY, String(Date.now())); } catch {}
  let total = 0;
  for (let i = 0; i < 10; i++) {
    let r;
    try { r = await disRpc("hive_sweep", {}); }
    catch (e) { if (disMissing(e)) disNoSql(); else console.warn("hive_sweep:", e.message || e); return total; }
    DIS.sql = true;
    total += (r && r.deleted) || 0;
    if (!r || !r.more) break;
  }
  return total;
}
setTimeout(() => { hiveSweep(); setInterval(hiveSweep, SWEEP_EVERY); }, 4000);

// --- outgoing: the exp an event gets (sets or removes body.exp). msg: the earliest of a per-message exp
// (body.exp), the channel's timer and its thread's; anything about a message (ref): that message's;
// thread rename/close: the thread's. Never later than what it is about.
function outExp(s, chId, t, body) {
  const k = body.k || "msg";
  let x = 0;
  const min = (v) => { if (v > 0 && (!x || v < x)) x = v; };
  const box = t ? t.box : boxFor(s, chId);
  if (k === "msg") {
    min(expField(body.exp));
    const ttl = chanTtl(s, chId);
    if (ttl) min(nowSrv() + ttl * 1000);
    if (s.vo) min(nowSrv() + s.vo.max * 1000); // view-once mode: gone at the latest after its fallback time
  } else if (k === "seen") {
    min(expField(body.exp)); // view-once: the latest expiry of the messages it names (voSeenFlush)
  } else if (k === "thread-name" || k === "thread-state") {
    const t2 = s.thr && s.thr.byId.get(body.id);
    if (t2) min(t2.exp);
  } else if (body.ref != null) {
    const ref = box.byId.get(String(body.ref));
    if (ref) min(ref.exp);
  }
  if (t) min(t.exp);
  delete body.exp;
  if (x) {
    if (x <= nowSrv() + 1000) throw quietError("That message has disappeared");
    body.exp = x;
  }
  return body;
}
// a reply to a disappearing message: rex = when that one goes
function replyExp(box, payload) { const o = box.byId.get(String(payload.re)); if (o && o.exp) payload.rex = o.exp; }
// re: {id, x}: has the message it points to disappeared?
const replyGone = (s, re) => (re.x > 0 && re.x <= nowSrv()) || (!!s && goneSet(s).has(String(re.id)));

// --- incoming: when this row's event disappears (0: never). A message: also its channel's timer as of
// its row (so older apps' messages in a timed channel go too), and its thread's.
function rowExp(s, row, p, chId, t) {
  let x = expField(p.exp);
  const min = (v) => { if (v > 0 && (!x || v < x)) x = v; };
  if ((p.k || "msg") === "msg") {
    const ttl = (chanOf(authAt(s, Number(row.id)), chId) || {}).ttl || 0, at = Date.parse(row.created_at);
    if (ttl && at) min(at + ttl * 1000);
    const vo = voAt(s, Number(row.id)); // view-once mode as of the row: its fallback, also for older apps' messages
    if (vo && at) min(at + vo.max * 1000);
  }
  if (t) min(t.exp);
  return x;
}
// expired already, or about a message that has disappeared: drop it (remember a message's id)
function expGoneOnArrival(s, id, kind, p, exp) {
  if (exp && exp <= nowSrv()) { if (kind === "msg") goneSet(s).add(id); return true; }
  return kind !== "msg" && p.ref != null && goneSet(s).has(String(p.ref));
}

// --- the timer: one setTimeout for the earliest exp anywhere; expPurge removes what is due
const EXPQ = { timer: 0, at: Infinity };
function expTrack(at) {
  if (!(at > 0) || at >= EXPQ.at) return;
  EXPQ.at = at;
  clearTimeout(EXPQ.timer);
  EXPQ.timer = setTimeout(expPurge, Math.min(2 ** 31 - 1, Math.max(0, at - nowSrv()) + 30));
}
function expPurge() {
  EXPQ.at = Infinity; EXPQ.timer = 0;
  const now = nowSrv(), gone = [], changed = new Set();
  let next = Infinity;
  const later = (x) => { if (x > now && x < next) next = x; };
  for (const s of S.servers.values()) {
    const ids = goneSet(s);
    const sweepBox = (box, chId, t) => {
      for (let i = box.rows.length - 1; i >= 0; i--) {
        const m = box.rows[i];
        if (m.rex) { if (m.rex > now) later(m.rex); else if (!m.rexDone) { m.rexDone = true; changed.add(box); } }
        if (!m.exp) continue;
        if (m.exp > now) { later(m.exp); continue; }
        box.rows.splice(i, 1);
        box.byId.delete(m.id); box.pendingFx.delete(m.id);
        if (box.local && m.cn) box.local.delete(m.cn);
        ids.add(m.id);
        gone.push({ s, chId, t, id: m.id });
        changed.add(box);
      }
      for (const [ref, p] of box.pins) {
        if (ids.has(ref) || (p.exp && p.exp <= now)) { box.pins.delete(ref); changed.add(box); } else if (p.exp) later(p.exp);
      }
    };
    for (const [chId, box] of s.msgs) sweepBox(box, chId, null);
    if (s.thr) for (const t of s.thr.byId.values()) {
      if (!t.gone && ((t.exp && t.exp <= now) || (t.ref && ids.has(t.ref)))) {
        t.gone = true; t.unread = 0;
        gone.push({ s, chId: t.chId, t, thread: true });
        changed.add(boxFor(s, t.chId)); // its bar under the parent
      } else if (t.exp && !t.gone) later(t.exp);
      sweepBox(t.box, t.chId, t);
    }
  }
  for (const x of savedMsgs.items) if (x.x) later(x.x);
  if (next < Infinity) expTrack(next);
  savedExpire(gone);
  if (gone.length || changed.size) expAfter(gone, changed);
}
// after expPurge: everything that showed or pointed to what just disappeared
function expAfter(gone, changed) {
  for (const g of gone) {
    if (g.thread) { if (curThread() === g.t) { closeThread(); toast("That thread disappeared"); } continue; }
    if (S.compose && S.compose.id === g.id) cancelCompose(); // replying to it, or editing it
    if (T.compose && T.compose.id === g.id) cancelThreadCompose();
  }
  const s = cur();
  if (s && s.current && changed.has(boxFor(s, s.current))) { scheduleRender(); renderHead(); }
  const t = curThread();
  if (t && changed.has(t.box)) scheduleThreadRender();
  if (gone.some((g) => g.thread) && s) { renderSide(); renderThreadsBtn(s); }
  if (gone.length) {
    renderInboxBadge(); // also redraws an open inbox
    const p = $("mfPanel");
    if (p && p.dataset.kind === "search" && p._run) p._run();
  }
}
// saved messages: entries of messages that disappeared (x: their expiry, kept with the entry)
function savedExpire(gone) {
  const now = nowSrv(), keys = new Set(gone.filter((g) => g.id).map((g) => g.s.id + "|" + g.id));
  const before = savedMsgs.items.length;
  savedMsgs.items = savedMsgs.items.filter((x) => !(x.x > 0 && x.x <= now) && !keys.has(x.sv + "|" + x.id));
  if (savedMsgs.items.length !== before) { savedMsgs.save(); savedChanged(); }
}

// --- drawing: ⏱ on a message with how long it has left (the minute ticker below keeps it current)
function expTag(exp) {
  const el = mkEl("span", { class: "edited exp-tag" }, mkEl("span", { class: "exp-ico", text: "⏱" }), mkEl("span", { class: "exp-left" }));
  el.dataset.es = S.emoji;
  emojify(el);
  el.dataset.exp = String(exp);
  expTagText(el);
  return el;
}
function expTagText(el, now = nowSrv()) {
  const exp = Number(el.dataset.exp), left = exp - now, l = el.querySelector(".exp-left");
  const txt = " " + fmtLeftShort(left);
  if (l && l.textContent !== txt) l.textContent = txt;
  const title = left > 0 ? `Disappears in ${fmtIn(left)} (${new Date(exp - CLOCK.off).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })})` : "Disappearing…";
  if (el.title !== title) el.title = title;
}
setInterval(() => { const now = nowSrv(); for (const el of document.querySelectorAll(".exp-tag[data-exp]")) expTagText(el, now); }, 1000);
// the channel's timer changes, as lines in its log (renderLog); only those within the loaded history
function ttlNotes(s, chId, box) {
  const all = s.g && s.g.ttlLog ? s.g.ttlLog.filter((n) => n.ch === chId) : [];
  if (s.g && s.g.clearLog) { for (const n of s.g.clearLog) if (n.ch === chId) all.push(n); all.sort((a, b) => a.id - b.id); } // "#general was cleared by Alice" (clearing a channel)
  if (!box.more || !box.rows.length) return all;
  const first = Date.parse(box.rows[0].at);
  return all.filter((n) => Date.parse(n.at) >= first);
}
function appendTtlNote(s, log, n) {
  const when = new Date(n.at), prev = log._last;
  if (!prev || new Date(prev.at).toDateString() !== when.toDateString()) log.append(mkEl("div", { class: "day", text: fmtDay(when) }));
  const who = n.by ? dispName(s, n.by, n.n) : n.n;
  const what = !n.ttl ? "turned off disappearing messages" : n.was ? `changed disappearing messages to ${fmtTtl(n.ttl)}` : `turned on disappearing messages: ${fmtTtl(n.ttl)}`;
  const c = n.clr ? s.channels.get(n.ch) : null; // a cleared channel (clearing a channel)
  const el = mkEl("div", { class: "sys-line" }, mkEl("span", { class: "sys-ico", text: n.clr ? "🧹" : "⏱" }),
    n.clr ? mkEl("span", { class: "sys-text" }, `#${c ? c.name : "channel"} was cleared by `, mkEl("b", { text: who }))
      : mkEl("span", { class: "sys-text" }, mkEl("b", { text: who }), " " + what),
    mkEl("span", { class: "time", text: fmtTime(when), title: when.toLocaleString() }));
  emojify(el);
  log.append(el);
  log._last = { at: n.at, s: "\u0000sys", n: "" }; // the next message starts a new group
}
// renderHeadExtras' hook: ⏱ next to the channel name, and the message box says so
function renderTtlHead(s, c) {
  let el = $("chanTtl");
  if (!el) {
    el = mkEl("span", { id: "chanTtl", class: "chan-mode chan-ttl", hidden: true, role: "button", tabindex: "0" });
    el.onclick = () => { const sv = cur(), ch = curChannel(); if (sv && ch) openChannelSettings(sv, ch.id); };
    el.onkeydown = (e) => { if (e.key === "Enter") el.onclick(); };
    $("chanMode").after(el);
  }
  const ttl = s && c ? chanTtl(s, c.id) : 0;
  el.hidden = !ttl;
  el.textContent = ttl ? "⏱" : "";
  el.title = ttl ? `Disappearing messages: new messages disappear after ${fmtTtl(ttl)}` : "";
  // view-once mode: 👁 next to it (opens the setting)
  let ve = $("chanVo");
  if (!ve) {
    ve = mkEl("span", { id: "chanVo", class: "chan-mode chan-ttl chan-vo", hidden: true, role: "button", tabindex: "0", text: "👁" });
    ve.onclick = () => { const sv = cur(); if (sv) openServerSettings(sv, "viewonce"); };
    ve.onkeydown = (e) => { if (e.key === "Enter") ve.onclick(); };
    el.after(ve);
  }
  const vo = s && c ? s.vo : null;
  ve.hidden = !vo;
  ve.title = vo ? `View-once mode: messages disappear ${fmtTtl(vo.grace)} after everyone who can see this channel has seen them (at the latest after ${fmtTtl(vo.max)})` : "";
  const ta = $("text"), base = ta.placeholder.replace(/ · (⏱|👁) .*$/, "");
  ta.placeholder = !ta.disabled ? base + (ttl ? " · ⏱ " + fmtLeftShort(ttl * 1000) : "") + (vo ? " · 👁 view-once" : "") : base;
  if (ttl) disNote();
  if (vo) voNote();
}

// --- the composers' ⏱: the next message disappears after the time picked (one message, like Signal's
// per-message timer); "/disappear 1h text" does the same from the keyboard
const DISAPPEAR_RE = /^\s*\/disappear(?:\s+(\S+))?(?:\s+([\s\S]*))?$/i;
const DIS_USAGE = "Usage: /disappear 5m|1h|8h|1d|7d your message (it disappears after that time)";
function parseDur(t) {
  const m = /^(\d{1,4}(?:\.\d+)?)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?)$/i.exec(String(t || "").trim());
  if (!m) return 0;
  const sec = Math.round(parseFloat(m[1]) * { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[m[2][0].toLowerCase()]);
  return sec >= (DEMO ? TTL_DEMO : 60) && sec <= PER_MSG_MAX ? sec : 0;
}
// "/disappear <time> <text>" → {text, sec}; anything else → {text, sec: 0}
function disappearCmd(text) {
  const m = DISAPPEAR_RE.exec(text);
  if (!m) return { text, sec: 0 };
  const sec = parseDur(m[1]);
  if (!sec) throw quietError(DIS_USAGE);
  return { text: (m[2] || "").trim(), sec };
}
const disBtn = (k) => $(k === "thread" ? "tDisappearBtn" : "disappearBtn");
function disDraw(k) {
  const ta = $(CMP[k].ta), b = disBtn(k), sec = DIS.next[k];
  const box = ta && ta.closest(".input-box");
  if (box) box.classList.toggle("disappear", !!sec || DISAPPEAR_RE.test(ta.value));
  if (!b) return;
  b.classList.toggle("on", !!sec);
  b.setAttribute("aria-pressed", String(!!sec));
  b.querySelector(".dis-left").textContent = sec ? fmtLeftShort(sec * 1000) : "";
  b.title = sec ? `Your next message disappears after ${fmtTtl(sec)}. Click to change` : "Send a disappearing message (or type /disappear 1h …)";
}
function disMenu(k, b) {
  const r = b.getBoundingClientRect(), now = DIS.next[k];
  const pick = (v) => { DIS.next[k] = v; disDraw(k); $(CMP[k].ta).focus(); };
  openMenu(r.left, r.top - 4, [
    { title: "Next message disappears after" },
    ...ttlChoices().map((v) => ({ label: fmtTtl(v), icon: now === v ? "✓" : "⏱", run: () => pick(v) })),
    now && "-",
    now && { label: "Don't disappear", icon: "✕", run: () => pick(0) },
  ]);
}
function wireDisappear() {
  for (const k of ["main", "thread"]) {
    if (disBtn(k)) continue;
    const b = mkEl("button", { type: "button", id: k === "thread" ? "tDisappearBtn" : "disappearBtn", class: "icon-btn disappear-btn", "aria-label": "Disappearing message", "aria-pressed": "false" },
      mkEl("span", { class: "dis-ico", text: "⏱" }), mkEl("span", { class: "dis-left" }));
    b.onclick = () => disMenu(k, b);
    $(CMP[k].btn).before(b);
    $(CMP[k].ta).addEventListener("input", () => disDraw(k));
    disDraw(k);
  }
}
// demo only: handles for the tests
if (DEMO) window.hiveDis = { DIS, hiveSweep, demoSweep, expPurge, EXPQ, nowSrv, goneSet, outExp, rowExp, fmtTtl, parseDur, get saved() { return savedMsgs; } };

// ---------- view-once mode ("disappear after seen") ----------
// A server setting (Manage server, signed, audit-logged; older apps ignore it):
//   {k:"server-setting", key:"viewonce", value:"on"|"off", grace: seconds (VO_GRACE), max: seconds (VO_MAX)}
// latest wins (s.vo); s.voLog keeps every change with its settings row id, so a message is view-once when
// the mode was on AS OF ITS ROW (voAt), whatever the sender's app knew. Turning it off changes new messages
// only: what was sent while it was on keeps its rules, and nothing that disappeared comes back.
// Who has to see a message (voNeed): every member in the roster (not left, kicked, banned or replaced by a
// rekey) who joined before the message and can see its channel (View channel, private channels), other
// than the sender, judged now. Needs at least one such member; otherwise only the fallback applies.
// Seen: a signed row {k:"seen", ids: [message row ids, at most 200], exp} in the channel's (or thread's) room,
// one per batch: scanReads queues messages from others that were on screen in a visible, focused tab, and
// voSeenFlush sends them 2.5 s after the first one (the MCP server sends one for what hive_read returns). Its
// time is the row's created_at (the database's clock); exp = the latest expiry of the messages it names, so
// the database sweeps it with them. Only signed seen rows count, only for messages with a lower row id.
// When it disappears (voCheck, m.exp; exp0 = the expiry it arrived with):
//   for everyone   `grace` after the last needed member saw it ("Seen by everyone · disappears in 30 s")
//   for a viewer   `grace` after I saw someone else's message, from my screens (all my devices: my seen row
//                  is in the database), even while others still haven't seen it
//   at the latest  `max` after it was sent: every message gets exp = send time + max (outExp; receivers also
//                  apply created_at + max, rowExp), the disappearing-messages path (expires_at, hive_sweep).
//                  Channel timers and the composer's ⏱ still apply: the earliest wins.
// Edits, reactions, pins, threads, saved entries, the inbox, search hits and reply lines go with it (expPurge).
// Saving and forwarding are off for view-once messages. Read receipts are forced to "read" (receiptsMode).
// The database (setup-viewonce.sql): once everyone has seen it, the sender's app and the last viewer's app ask
// hive_expire_early(ids, until) (protected servers: hive_expire_early_p with the write token) to move the
// expires_at of the message, its edit/reaction rows, the seen rows that only named finished messages and a
// thread under it EARLIER, to `until`; a sweep right after that deletes them. Without the SQL (VO.sql false)
// they are hidden on time and deleted at the fallback time; admins get a one-time note.
const VO_GRACE = [10, 30, 60, 300];   // disappear this long after everyone saw it
const VO_MAX = [86400, 604800];       // at the latest: 1 day, 7 days
const VO_MAX_DEMO = 60;               // demo mode only: 1 minute, for trying the fallback out
const VO_SEEN_WAIT = 2500;            // a seen row per channel/thread at most this often
const VO_DEF = { grace: 30, max: 86400 };
const voMaxOk = (v) => VO_MAX.includes(v) || (DEMO && v === VO_MAX_DEMO);
const voNorm = (m) => ({ grace: VO_GRACE.includes(m.grace) ? m.grace : VO_DEF.grace, max: voMaxOk(m.max) ? m.max : VO_DEF.max });
// sql: null not known yet, true there, false missing. asked: "server|message id" (or "server|r<seen row id>")
// already handed to hive_expire_early; due: their time. q: server id -> Map(until -> Set(row ids)).
// seenSent: "server|message id" I queued a seen row for; sq: box -> the batch being collected
const VO = { sql: null, noted: false, asked: new Set(), due: new Map(), q: new Map(), timer: 0, seenSent: new Set(), sq: new Map() };

// --- the setting
function voSet(s, value, m) {
  s.vo = value === "on" ? voNorm(m) : null;
  (s.voLog ||= []).push({ id: s.metaApplied || 0, cfg: s.vo });
  if (s.ready) refreshDelivery();
}
function voAt(s, rowId) {
  let cfg = null;
  for (const e of s.voLog || []) { if (e.id < rowId) cfg = e.cfg; else break; }
  return cfg;
}
const voEver = (s) => !!(s.voLog && s.voLog.some((e) => e.cfg)); // was it ever on (messages of that time may be loaded)

// --- who has to see it, who has, when it goes
function voNeed(s, m, chId) {
  const g = s.g, out = [];
  if (!g) return out;
  for (const r of g.roster.values()) {
    if (r.left || r.uid === m.s || (m.ls && r.uid === m.ls) || g.bans.has(r.uid) || g.moved.has(r.uid)) continue;
    if (r.joinedId && r.joinedId > Number(m.id)) continue; // joined after it was sent
    if (!canSee(s, chId, r.uid)) continue;                  // private channel: only who has access
    out.push(r.uid);
  }
  return out;
}
const voSeenBy = (box, id, uid) => !!(box.seenBy && box.seenBy.get(id) && box.seenBy.get(id).has(uid));
// {by: uid -> seen at (ms), need: [uid], all: when the last needed one saw it (0/null: not everyone), mine}
function voState(s, box, m) {
  const by = (box.seenBy && box.seenBy.get(m.id)) || new Map(), need = voNeed(s, m, m.vch);
  let all = need.length ? 0 : null;
  for (const u of need) { const at = by.get(u); if (!at) { all = null; break; } if (at > all) all = at; }
  return { by, need, all, mine: m.s !== s.me ? by.get(s.me) || 0 : 0 };
}
// m.exp from what is known now; true when its "seen" line changed (redraw). Asks the database once.
function voCheck(s, box, m) {
  if (!m.vo || m.local || !m.vch) return false;
  const st = voState(s, box, m), gr = m.vo.grace * 1000;
  let due = st.all ? st.all + gr : 0;
  if (st.mine && (!due || st.mine + gr < due)) due = st.mine + gr; // gone from my screens after I saw it
  const x = due && (!m.exp0 || due < m.exp0) ? due : m.exp0 || 0;
  if (x !== m.exp) { m.exp = x; expTrack(x); }
  // the sender's app and the app of whoever completed it bring the rows' expiry forward
  if (st.all && (m.s === s.me || st.all === st.by.get(s.me)) && !VO.asked.has(s.id + "|" + m.id)) voAsk(s, box, m, st.all + gr);
  const sig = [...st.by.keys()].sort().join() + "|" + st.need.length + "|" + x;
  if (sig === m.voSig) return false;
  m.voSig = sig;
  return true;
}
function voArrived(s, box, id, t, draw) {
  const m = box.byId.get(id);
  if (m && m.vo && voCheck(s, box, m) && draw) voRedraw(s, box, t);
}
function voRedraw(s, box, t) {
  if (t) { if (curThread() === t) scheduleThreadRender(); return; }
  if (S.current === s.id && s.current && s.msgs.get(s.current) === box) scheduleRender();
}
// roster or access changed: everything loaded again
function voRecheck(s) {
  if (!voEver(s)) return;
  const each = (box, t) => { let ch = false; for (const m of box.rows) if (m.vo && voCheck(s, box, m)) ch = true; if (ch) voRedraw(s, box, t); };
  for (const box of s.msgs.values()) each(box, null);
  if (s.thr) for (const t of s.thr.byId.values()) each(t.box, t);
}

// --- seen rows: in (any member's, signed) and out (mine, batched)
function voSeenRow(s, box, row, p, t) {
  const uid = String(p.s || ""), at = Date.parse(row.created_at), rid = Number(row.id);
  if (!UID_RE.test(uid) || !at || !Array.isArray(p.ids)) return;
  const ids = [];
  for (const x of p.ids.slice(0, 200)) { const id = String(x); if (/^\d{1,18}$/.test(id) && Number(id) < rid && !ids.includes(id)) ids.push(id); }
  if (!ids.length) return;
  box.seenBy ||= new Map(); box.seenRows ||= new Map();
  box.seenRows.set(String(rid), ids);
  let redraw = false;
  for (const id of ids) {
    let by = box.seenBy.get(id);
    if (!by) box.seenBy.set(id, (by = new Map()));
    if (!(by.get(uid) <= at)) by.set(uid, at); // the first time counts
    const m = box.byId.get(id);
    if (m && voCheck(s, box, m)) redraw = true;
  }
  if (redraw && !box.batch) voRedraw(s, box, t);
}
function voSeenQueue(s, box, m, chId, t) {
  const key = s.id + "|" + m.id;
  if (VO.seenSent.has(key)) return;
  VO.seenSent.add(key);
  let q = VO.sq.get(box);
  if (!q) { q = { s, chId, t, ms: [], timer: 0 }; VO.sq.set(box, q); }
  q.ms.push(m);
  if (!q.timer) q.timer = setTimeout(() => voSeenFlush(box), VO_SEEN_WAIT);
}
async function voSeenFlush(box) {
  const q = VO.sq.get(box);
  VO.sq.delete(box);
  if (!q || S.servers.get(q.s.id) !== q.s) return;
  const ms = q.ms.filter((m) => box.byId.get(m.id) === m && !voSeenBy(box, m.id, q.s.me)).slice(-200);
  const exp = Math.max(0, ...ms.map((m) => m.exp0 || 0));
  if (!ms.length || !(exp > nowSrv() + 5000)) return;
  const body = { k: "seen", ids: ms.map((m) => Number(m.id)), exp };
  try { if (q.t) await sendThreadEvent(q.s, q.t, body); else await sendEvent(q.s, q.chId, body); }
  catch (e) { console.warn("couldn't send the seen row:", (e && e.message) || e); for (const m of ms) VO.seenSent.delete(q.s.id + "|" + m.id); }
}

// --- the database: bring the expiry of finished messages forward (setup-viewonce.sql)
function voAsk(s, box, m, until) {
  const key = s.id + "|" + m.id;
  VO.asked.add(key); VO.due.set(key, until);
  if (VO.sql === false || !/^\d+$/.test(m.id)) return;
  const ids = [m.id, ...(m.fxRows || [])];
  const pin = box.pins && box.pins.get(m.id);
  if (pin && pin.rid) ids.push(pin.rid); // its pin row
  const t = !m.th && s.thr && s.thr.byRef ? s.thr.byRef.get(m.id) : null; // a thread under it goes with it
  if (t && t.startRow) ids.push(t.startRow);
  if (t && t.box) {
    for (const r of t.box.rows) if (!r.local) ids.push(r.id, ...(r.fxRows || []));
    if (t.box.seenRows) ids.push(...t.box.seenRows.keys());
  }
  voQueue(s, ids, until);
  // seen rows whose messages are all finished (or gone) go too, with the last of them
  const gone = goneSet(s);
  if (box.seenRows) for (const [rid, list] of box.seenRows) {
    if (VO.asked.has(s.id + "|r" + rid)) continue;
    let last = 0, ok = true;
    for (const id of list) { const d = VO.due.get(s.id + "|" + id); if (d) last = Math.max(last, d); else if (!gone.has(id)) { ok = false; break; } }
    if (ok) { VO.asked.add(s.id + "|r" + rid); voQueue(s, [rid], last || until); }
  }
}
function voQueue(s, ids, until) {
  let q = VO.q.get(s.id);
  if (!q) VO.q.set(s.id, (q = new Map()));
  const k = Math.ceil(Math.max(until, nowSrv() + 2000) / 1000) * 1000; // close times share a call
  if (!q.has(k)) q.set(k, new Set());
  for (const id of ids) if (/^\d{1,18}$/.test(String(id))) q.get(k).add(Number(id));
  clearTimeout(VO.timer);
  VO.timer = setTimeout(voFlush, 800);
}
async function voFlush() {
  const all = [...VO.q];
  VO.q.clear();
  const sweeps = new Set();
  for (const [sid, q] of all) {
    const s = S.servers.get(sid);
    if (!s) continue;
    for (const [until, set] of q) {
      const ids = [...set];
      for (let i = 0; i < ids.length; i += 200) {
        try { await voRpc(s, ids.slice(i, i + 200), Math.max(until, nowSrv() + 1500)); VO.sql = true; sweeps.add(until); }
        catch (e) { if (voMissing(e)) { voNoSql(); return; } console.warn("hive_expire_early:", (e && e.message) || e); }
      }
    }
  }
  // the rows are due now or soon: delete them then instead of at the next 10-minute sweep
  for (const at of sweeps) setTimeout(() => hiveSweep(true), Math.max(0, at - nowSrv()) + 2500);
}
function voRpc(s, ids, until) {
  const args = { p_ids: ids, p_until: new Date(until).toISOString() };
  if (gated(s)) return withWrite(s, (tok) => disRpc("hive_expire_early_p", { p_server: s.pid, p_token: tok, ...args }));
  return disRpc("hive_expire_early", args);
}
const voMissing = (e) => !!e && (["PGRST202", "42883"].includes(e.code) || /could not find the function|hive_expire_early/i.test(e.message || ""));
const demoVoMissing = () => DEMO && !!store.get("hive-demo-novo"); // demo: act as if setup-viewonce.sql wasn't run
function voNoSql() {
  if (VO.sql !== false) console.warn("setup-viewonce.sql isn't run: seen view-once messages are hidden, but only deleted from the database at their fallback time");
  VO.sql = false;
  voNote();
}
// once per browser, to people who can do something about it (managers of the open server)
function voNote() {
  if (VO.noted || VO.sql !== false) return;
  const s = cur();
  if (!s || !s.g || (s.g.secured && !iCan(s, P.MANAGE_SERVER))) return;
  VO.noted = true;
  if (store.get("hive-vo-note")) return;
  store.set("hive-vo-note", "1");
  toast("Run setup-viewonce.sql so seen view-once messages are deleted from the database right away. Until then they are hidden, and deleted at their fallback time.");
}

// --- drawing: "👁 Seen by …" under a view-once message, with a countdown (the ticker below)
function voLine(s, box, m) {
  const st = voState(s, box, m), mine = m.s === s.me, nm = (u) => (u === s.me ? "you" : nameOf(s, u));
  const seen = st.need.filter((u) => st.by.has(u)), wait = st.need.filter((u) => !st.by.has(u));
  const list = (l) => (l.length <= 3 ? l.map(nm).join(", ") : `${l.length} people`);
  let text;
  if (st.all) text = "Seen by everyone · disappears in ";
  else if (!mine && st.mine) text = "You saw it · disappears for you in ";
  else if (!st.need.length) text = "View-once · nobody else can see it yet · disappears in ";
  else if (seen.length) text = `Seen by ${list(seen)} · waiting for ${list(wait)} · gone at the latest in `;
  else text = mine ? "Not seen yet · gone at the latest in " : "View-once · disappears after it's seen · at the latest in ";
  const left = mkEl("span", { class: "vo-left" });
  left.dataset.exp = String(m.exp || 0);
  const el = mkEl("div", { class: "vostat" + (st.all || st.mine ? " due" : "") }, mkEl("span", { class: "vo-ico", text: "👁" }), mkEl("span", { text: " " + text }), left);
  const when = (u) => nm(u) + " " + fmtTime(new Date(st.by.get(u) - CLOCK.off));
  el.title = [`View-once: gone ${fmtTtl(m.vo.grace)} after everyone who can see this channel has seen it, at the latest ${fmtTtl(m.vo.max)} after it was sent.`,
    seen.length && "Seen by " + seen.map(when).join(", "), wait.length && "Not seen yet by " + wait.map(nm).join(", ")].filter(Boolean).join("\n");
  voLeftText(left);
  return el;
}
function voLeftText(el, now = nowSrv()) {
  const x = Number(el.dataset.exp), txt = x ? fmtIn(x - now) : "";
  if (el.textContent !== txt) el.textContent = txt;
  const msg = el.closest(".msg");
  if (msg) msg.classList.toggle("vo-fading", !!x && x - now < 3000 && el.closest(".vostat.due") != null); // fades out over its last seconds
}
setInterval(() => { const now = nowSrv(); for (const el of document.querySelectorAll(".vo-left[data-exp]")) voLeftText(el, now); }, 1000);

// --- Server settings → View-once mode
function srvViewOnce(s, el) {
  const vo = s.vo, manage = canManageServer(s, s.me), cfg = vo || VO_DEF;
  const opts = (list, v) => list.map((x) => mkEl("option", { value: String(x), text: fmtTtl(x), selected: x === v }));
  const tog = mkEl("input", { type: "checkbox", checked: !!vo, disabled: !manage, "aria-label": "View-once mode" });
  const grace = mkEl("select", { disabled: !manage, "aria-label": "Disappear after seen" }, opts(VO_GRACE, cfg.grace));
  const max = mkEl("select", { disabled: !manage, "aria-label": "At the latest after" }, opts([...(DEMO ? [VO_MAX_DEMO] : []), ...VO_MAX], cfg.max));
  // a toggle and two menus: the outcome as a toast; a refused change goes back to what it is
  const send = async (on) => {
    const ok = await withFeedback(null, () => sendGov(s, { k: "server-setting", key: "viewonce", value: on ? "on" : "off", ...(on ? { grace: Number(grace.value), max: Number(max.value) } : {}) }),
      { done: on ? `View-once mode: messages disappear ${fmtTtl(Number(grace.value))} after everyone saw them` : "View-once mode is off for new messages", fail: "Not changed" });
    if (!ok && SD.s === s) renderServerSettings();
  };
  tog.onchange = () => send(tog.checked);
  grace.onchange = max.onchange = () => { if (s.vo) send(true); };
  const p = (text) => mkEl("p", { class: "muted", text });
  el.append(srvCard("Disappear after seen",
    mkEl("label", { class: "check vo-toggle" }, tog, mkEl("span", { text: vo ? "On: new messages disappear once they've been seen" : "Off" })),
    mkEl("div", { class: "inv-opts" },
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Disappear after seen" }), grace),
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "At the latest after" }), max)),
    !manage && p("Only people who can manage the server can change this."),
    VO.sql === false && mkEl("p", { class: "warn-text", text: "setup-viewonce.sql isn't run in the database yet: seen messages are hidden on time, but their rows are only deleted at the fallback time." })));
  el.append(srvCard("How it works",
    p(`A message sent while this is on disappears for everyone ${fmtTtl(cfg.grace)} after every member who can see its channel has seen it (everyone in the server who isn't the sender, hasn't left or been removed, joined before it was sent and has access to that channel; in a private channel only the people with access). The sender sees "Seen by everyone · disappears in …" with a countdown.`),
    p(`Whoever has seen someone else's message also loses it from their own screens ${fmtTtl(cfg.grace)} after they saw it, on all their devices, even while others still haven't seen it. In a one-on-one server both happen at the same moment.`),
    p(`Seen means: the message was on the screen of a visible, focused Hive window (or Claude read it through the Hive MCP server). Messages that not everyone sees, for example because someone is away or uses an older Hive, still disappear ${fmtTtl(cfg.max)} after they were sent. Disappearing-message timers and the ⏱ button still apply; the earliest time wins.`),
    p("While this is on, read receipts are on for the whole server and can't be turned off: every member's Hive reports what they've seen, and every message shows who has seen it."),
    p("Edits, reactions, pins, threads and replies to it go with the message. Saving and forwarding are off for these messages. Nobody can prevent screenshots, photos of the screen or copied text."),
    p("Turning it off only changes new messages: what was sent while it was on still disappears after it's seen, and nothing that disappeared comes back."),
    p("In the database a disappeared message is deleted soon after (with setup-viewonce.sql and setup-disappearing.sql run), or at the latest at its fallback time.")));
}
if (DEMO) window.hiveVo = { VO, voAt, voNeed, voState, voCheck, voRecheck, voEver, voFlush, voSeenFlush, VO_GRACE, VO_MAX };

// ---------- messaging extras ----------
// Composer extras (formatting preview, slash commands, drafts), message links, forwarding, polls,
// video embeds, saved messages, the inbox and server-wide search. Hooks into the rest of the app:
//   handleRow / handleThreadRow  msgExtras(...) on every msg, onVote(...) for {k:"vote"}
//   appendMessage                renderMsgExtras(...)
//   messageMenu                  msgMenuExtras(...)
//   fillInline                   msgChip(...) for message links
//   openServer/openChannel/openThread/closeThread   stashDraft / restoreDraft
//   main                         wireMsgExtras() after the composers are wired, msgLinkFromHash() at boot
const mfEl = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null && k !== false) n.append(k);
  return n;
};
// the two composers: the channel's and the thread panel's
const CMP = {
  main: { ta: "text", form: "composer", pop: "slashPop", prev: "mdPreview", btn: "previewBtn", poll: "pollBtn" },
  thread: { ta: "tText", form: "tComposer", pop: "tSlashPop", prev: "tMdPreview", btn: "tPreviewBtn", poll: "tPollBtn" },
};
const composeOf = (k) => (k === "thread" ? T.compose : S.compose);
const editingIn = (k) => { const c = composeOf(k); return !!(c && c.mode === "edit"); };
function growTa(ta) { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 180) + "px"; }
// after the text changed without an input event (draft restored, sent): height, tags, preview, popups
function refreshComposer(k) {
  const ta = $(CMP[k].ta);
  growTa(ta);
  const box = ta.closest(".input-box");
  box.classList.toggle("silent", SILENT_RE.test(ta.value));
  box.classList.toggle("important", IMPORTANT_RE.test(ta.value));
  disDraw(k); // the ⏱ button and the input's disappearing look
  updatePreview(k);
  hideSlash(k);
}

// ---- 2. formatting preview: the same renderer as messages, under the typing line. Off by default.
const mdPreview = { on: store.get("hive-md-preview") === "1", raf: 0 };
function updatePreview(k) {
  const c = CMP[k], ta = $(c.ta), box = $(c.prev), btn = $(c.btn);
  btn.classList.toggle("on", mdPreview.on);
  btn.setAttribute("aria-pressed", String(mdPreview.on));
  btn.title = mdPreview.on ? "Hide the formatting preview" : "Show a formatting preview";
  let text = ta.value.trim();
  if (!editingIn(k)) { const r = slashCommand(text); if (r && r.text != null) text = r.text; else if (r) text = ""; }
  const dm = DISAPPEAR_RE.exec(text);
  if (dm) text = (dm[2] || "").trim();
  text = text.replace(SILENT_RE, "").replace(IMPORTANT_RE, "");
  if (!mdPreview.on || !text || $(c.form).hidden) { box.hidden = true; box.textContent = ""; return; }
  const t = mfEl("div", { className: "text" });
  fillText(t, replaceShortcodes(text));
  t.dataset.es = S.emoji;
  emojify(t);
  box.textContent = "";
  box.append(mfEl("div", { className: "md-preview-label", textContent: "Preview" }), t);
  box.hidden = false;
}
function togglePreview() {
  mdPreview.on = !mdPreview.on;
  store.set("hive-md-preview", mdPreview.on ? "1" : "0");
  updatePreview("main"); updatePreview("thread");
}

// ---- 7. slash commands: "/" at the start opens a list; Tab/Enter picks, the command runs on send
const SLASH = [
  { c: "poll", a: "[question]", d: "Create a poll", run: (k, arg) => openPollDialog(k, arg) },
  { c: "gif", a: "<search>", d: "Search for a GIF", run: (k, arg) => openGifSearch(k, arg) },
  { c: "giphy", a: "<search>", d: "Search for a GIF", run: (k, arg) => openGifSearch(k, arg) },
  { c: "me", a: "<action>", d: "Say what you're doing, in italics", tf: (x) => perLine(x, (l) => "*" + l.replace(/\*/g, "") + "*") },
  { c: "spoiler", a: "<text>", d: "Hide the message behind a spoiler", tf: (x) => perLine(x, (l) => "||" + l.replace(/\|/g, "") + "||") },
  { c: "shrug", a: "[text]", d: "Adds ¯\\_(ツ)_/¯", tf: (x) => (x ? x + " " : "") + "¯\\_(ツ)_/¯", empty: true },
  { c: "tableflip", a: "[text]", d: "Adds (╯°□°)╯︵ ┻━┻", tf: (x) => (x ? x + " " : "") + "(╯°□°)╯︵ ┻━┻", empty: true },
  { c: "unflip", a: "[text]", d: "Adds ┬─┬ノ( º _ ºノ)", tf: (x) => (x ? x + " " : "") + "┬─┬ノ( º _ ºノ)", empty: true },
  { c: "silent", a: "<message>", d: "Send without notifying anyone", keep: true },
  { c: "important", a: "<message>", d: "Notify everyone, even if they muted this", keep: true },
  { c: "disappear", a: "<5m|1h|8h|1d|7d> <message>", d: "Send a message that disappears after that time", keep: true },
  { c: "clear", a: "", d: "Clear every message in this channel, for everyone", run: (k) => slashClear(k), show: (k) => k === "main" && mayClear(cur(), cur() && cur().current) }, // (clearing a channel)
];
function slashClear(k) {
  const s = cur();
  if (k !== "main") return toast("/clear clears a whole channel: use it in the channel's own message box.");
  if (s && s.current) clearChannelFlow(s, s.current);
}
function perLine(x, f) { return x.split("\n").map((l) => (l.trim() ? f(l.trim()) : l)).join("\n"); }
// what a typed command does: {run} | {text, usage} | null (not a command: send as typed)
function slashCommand(text) {
  const m = String(text || "").trim().match(/^\/([a-z]+)(?:\s+([\s\S]*))?$/i);
  const cmd = m && SLASH.find((x) => x.c === m[1].toLowerCase());
  if (!cmd || cmd.keep) return null;
  const arg = (m[2] || "").trim();
  if (cmd.run) return { run: (k) => cmd.run(k, arg) };
  return { text: arg || cmd.empty ? cmd.tf(arg) : "", usage: `Usage: /${cmd.c} ${cmd.a}` };
}
const slash = { k: null, list: [], sel: 0, dismissed: "" };
function hideSlash(k) { const p = $(CMP[k].pop); if (p) p.hidden = true; if (slash.k === k) slash.list = []; }
function updateSlash(k) {
  const c = CMP[k], ta = $(c.ta), pop = $(c.pop);
  const before = ta.value.slice(0, ta.selectionStart);
  const m = ta.selectionStart === ta.selectionEnd && !editingIn(k) && ta.value.indexOf("\n") < 0 ? before.match(/^\/([a-z]{0,12})$/i) : null;
  if (!m) slash.dismissed = "";
  if (!m || slash.dismissed === k + ":" + ta.value) return hideSlash(k);
  const q = m[1].toLowerCase();
  const list = SLASH.filter((x) => x.c.startsWith(q) && (!x.show || x.show(k)));
  if (!list.length) return hideSlash(k);
  if (slash.k !== k || slash.list.map((x) => x.c).join() !== list.map((x) => x.c).join()) slash.sel = 0;
  slash.k = k; slash.list = list;
  pop.textContent = "";
  pop.append(mfEl("div", { className: "slash-title", textContent: "Commands" }));
  list.forEach((x, i) => {
    const b = mfEl("button", { type: "button", className: i === slash.sel ? "sel" : "" },
      mfEl("span", { className: "slash-cmd", textContent: "/" + x.c }), mfEl("span", { className: "slash-arg", textContent: x.a }),
      mfEl("span", { className: "slash-desc", textContent: x.d }));
    b.onmousedown = (e) => { e.preventDefault(); slash.sel = i; acceptSlash(k); };
    pop.append(b);
  });
  pop.hidden = false;
}
function acceptSlash(k) {
  const ta = $(CMP[k].ta), x = slash.list[slash.sel];
  if (!x) return;
  const rest = ta.value.slice(ta.selectionStart).replace(/^\s+/, "");
  ta.value = "/" + x.c + " " + rest;
  const pos = x.c.length + 2;
  ta.setSelectionRange(pos, pos);
  hideSlash(k);
  ta.dispatchEvent(new Event("input"));
}
function openGifSearch(k, q) {
  S.gifThread = k === "thread";
  closeGifs();
  openGifs();
  const inp = $("gifPanel") && $("gifPanel").querySelector("input");
  if (inp && q) { inp.value = q; inp.dispatchEvent(new Event("input")); }
}

// ---- 11. drafts: unsent text (and who you're replying to) per channel and per thread, kept in
// localStorage ("hive-draft-<server>-<channel>", "hive-draft-t-<server>-<thread>"), cleared on send
const draftCtx = { main: null, thread: null };
const draftKey = (k, ctx) => (k === "thread" ? "hive-draft-t-" : "hive-draft-") + ctx;
function draftHere(k) {
  if (k === "thread") { const t = curThread(); return t ? T.s.id + "-" + t.id : null; }
  const s = cur();
  return s && s.current ? s.id + "-" + s.current : null;
}
function stashDraft(k) {
  const ctx = draftCtx[k];
  if (!ctx) return;
  const st = composeOf(k), ta = $(CMP[k].ta);
  const t = st && st.mode === "edit" ? st.prev || "" : ta.value;
  const re = st && st.mode === "reply" ? { id: st.id, n: st.n, ...(st.x ? { x: st.x } : {}) } : null;
  if (!t.trim() && !re) store.del(draftKey(k, ctx));
  else store.set(draftKey(k, ctx), JSON.stringify({ t: t.slice(0, MAX_LEN), re, at: Date.now() }));
}
function restoreDraft(k) {
  const here = draftHere(k);
  if (here === draftCtx[k]) return;
  draftCtx[k] = here;
  if (!here) return;
  const d = store.json(draftKey(k, here), null);
  const ta = $(CMP[k].ta);
  ta.value = d && typeof d.t === "string" ? d.t.slice(0, MAX_LEN) : "";
  let re = d && d.re && typeof d.re.id === "string" && /^\d{1,18}$/.test(d.re.id) ? { mode: "reply", id: d.re.id, n: clean(d.re.n, 30) || "someone", x: Number(d.re.x) || 0 } : null;
  if (re && replyGone(k === "thread" ? T.s : cur(), re)) re = null; // replying to a message that has disappeared since
  if (re && re.x) expTrack(re.x);
  if (k === "thread") setThreadCompose(re); else setCompose(re);
  refreshComposer(k);
}

// wraps a composer's submit: slash commands first, then the normal send; afterwards preview/draft
function wrapComposer(k) {
  const c = CMP[k], form = $(c.form), ta = $(c.ta), orig = form.onsubmit;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!editingIn(k)) {
      const r = slashCommand(ta.value);
      if (r && r.run) { ta.value = ""; ta.dispatchEvent(new Event("input")); stashDraft(k); r.run(k); return; }
      if (r) { if (!r.text.trim()) return toast(r.usage); ta.value = r.text; }
    }
    await orig.call(form, e);
    refreshComposer(k);
    stashDraft(k);
  };
  let saveT = 0;
  ta.addEventListener("input", () => {
    updateSlash(k);
    cancelAnimationFrame(mdPreview.raf);
    mdPreview.raf = requestAnimationFrame(() => updatePreview(k));
    clearTimeout(saveT); saveT = setTimeout(() => stashDraft(k), 300);
  });
  ta.addEventListener("click", () => updateSlash(k));
  ta.addEventListener("blur", () => setTimeout(() => hideSlash(k), 150));
  // capture on the form: runs before the textarea's own Enter/Tab/Escape handling
  form.addEventListener("keydown", (e) => {
    if (e.target !== ta || $(c.pop).hidden || slash.k !== k || !slash.list.length) return;
    const n = slash.list.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { slash.sel = (slash.sel + (e.key === "ArrowDown" ? 1 : -1) + n) % n; updateSlash(k); }
    else if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.isComposing)) acceptSlash(k);
    else if (e.key === "Escape") { slash.dismissed = k + ":" + ta.value; hideSlash(k); }
    else return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  $(c.btn).onclick = togglePreview;
  $(c.poll).onclick = () => openPollDialog(k, "");
}

// ---- 3. message links: <page>#msg=<first 16 hex of the server id>.<channel id>.<message id>[.<thread id>]
// The server id is the public hash the database already sees; never the secret, so a link only works
// for people who are already in that server. "msg=" can't be read as an invite (those are 43 base64 chars).
const MSG_HASH = /^#msg=([0-9a-f]{16})\.([A-Za-z0-9_-]{8,40})\.(\d{1,18})(?:\.([A-Za-z0-9_-]{8,40}))?$/;
const pageBase = () => location.origin + location.pathname;
function msgLinkUrl(svId, ch, id, th) { return pageBase() + "#msg=" + svId.slice(0, 16) + "." + ch + "." + id + (th ? "." + th : ""); }
function parseMsgLink(href) {
  let u;
  try { u = new URL(href, location.href); } catch { return null; }
  if (u.origin + u.pathname !== pageBase()) return null;
  const m = u.hash.match(MSG_HASH);
  return m ? { sv: m[1], ch: m[2], id: m[3], th: m[4] || null } : null;
}
const serverByPrefix = (p) => [...S.servers.values()].find((s) => s.id.startsWith(p)) || null;
// where message m (from the channel on screen or the open thread) lives
function whereOf(s, m) {
  if (m.th) { const t = s.thr && s.thr.byId.get(m.th); return { ch: t ? t.chId : s.current, th: m.th, tn: t ? t.name : "" }; }
  return { ch: s.current, th: null, tn: "" };
}
// fillInline's hook: a message link becomes a "jump to message" chip (clicks: see wireMsgExtras)
function msgChip(href) {
  const l = parseMsgLink(href);
  if (!l) return null;
  const s = serverByPrefix(l.sv), c = s && s.channels.get(l.ch);
  const a = mfEl("a", { className: "msg-chip", href });
  let label;
  if (!s) label = "Message in a server you're not in";
  else {
    const t = l.th && s.thr && s.thr.byId.get(l.th);
    label = c && !canSee(s, c.id) ? "🔒 A channel you don't have access to"
      : (s !== cur() ? s.name + " › " : "") + (c ? (c.plain ? "🔓" : "#") + c.name : "#unknown") + (l.th ? " › 🧵 " + (t && !t.stub ? t.name : "thread") : "") + " › message";
  }
  a.title = s ? "Jump to this message" : "You can only open links to servers you're in";
  a.append(mfEl("span", { className: "msg-chip-ico", textContent: "💬" }), mfEl("span", { textContent: label }));
  return a;
}
// Opens the channel (or thread), loads older history until the message is there, then flashes it.
async function jumpToMessage(svId, ch, id, th) {
  const s = S.servers.get(svId) || serverByPrefix(svId);
  if (!s) return toast("You're not in that server");
  if (!s.channels.has(ch)) return toast("That channel doesn't exist anymore");
  if (!canSee(s, ch)) return toast("You don't have access to that channel");
  if (S.current !== s.id) await openServer(s.id, ch);
  else if (s.current !== ch) await openChannel(s, ch);
  else await loadChannel(s, ch);
  if (S.current !== s.id || s.current !== ch) return;
  const box = boxFor(s, ch);
  if (th) {
    await initThreads(s);
    const known = () => { const t = s.thr && s.thr.byId.get(th); return t && !t.stub && !t.lost ? t : null; };
    for (let i = 0; i < 10 && !known() && box.more; i++) await loadOlder(s, ch); // its start event is further back
    const t = known();
    if (!t) return toast("Couldn't find that thread");
    await openThread(s, th);
    for (let i = 0; i < 25 && !t.box.byId.has(id) && t.box.more && t.box.tFirstId != null && Number(id) < t.box.tFirstId; i++) await loadOlderThread(s, t);
    const m = t.box.byId.get(id);
    if (!m) return toast("Couldn't find that message");
    if (m.deleted) return toast("That message was deleted");
    setTimeout(() => flashTo(id, $("threadLog")), 60);
    return;
  }
  for (let i = 0; i < 25 && !box.byId.has(id) && box.more && box.firstId != null && Number(id) < box.firstId; i++) {
    await loadOlder(s, ch);
    if (S.current !== s.id || s.current !== ch) return;
  }
  const m = box.byId.get(id);
  if (!m) return toast("Couldn't find that message");
  if (m.deleted) return toast("That message was deleted");
  if (phoneLayout() && curThread()) closeThread();
  setTimeout(() => flashTo(id, $("log")), 60);
}
// like jumpTo, but scrolls at once: a link can point thousands of messages up
function flashTo(id, log) {
  const el = log.querySelector(`.msg[data-id="${CSS.escape(id)}"]`);
  if (!el) return toast("That message isn't loaded");
  el.scrollIntoView({ block: "center" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  jumpState();
}
function jumpToLink(l) { return jumpToMessage(l.sv, l.ch, l.id, l.th); }
// boot / hashchange: a message link opened in the address bar
function msgLinkFromHash() {
  const m = location.hash.match(MSG_HASH);
  return m ? { sv: m[1], ch: m[2], id: m[3], th: m[4] || null } : null;
}

// ---- handleRow / handleThreadRow hook: extra fields of a msg (poll, forwarded-from)
function msgExtras(s, msg, p, live) {
  const poll = cleanPoll(p.poll);
  if (poll) msg.poll = poll;
  const fw = cleanFw(p.fw);
  if (fw) msg.fw = fw;
  inboxSoon(); // debounced badge recount (history loads count too: older than "read" just isn't new)
}
const ID_RE = /^[A-Za-z0-9_-]{8,40}$/;
function cleanFw(f) {
  if (!f || typeof f !== "object") return null;
  return {
    ch: channelSlug(f.ch), n: clean(f.n, 30) || "someone", at: typeof f.at === "string" ? f.at.slice(0, 40) : "",
    tn: clean(f.tn, 100), cid: typeof f.cid === "string" && ID_RE.test(f.cid) ? f.cid : null,
    id: typeof f.id === "string" && /^\d{1,18}$/.test(f.id) ? f.id : null,
    tid: typeof f.tid === "string" && ID_RE.test(f.tid) ? f.tid : null,
    lost: Number.isInteger(f.lost) && f.lost > 0 ? Math.min(f.lost, MAX_FILES) : 0,
  };
}

// ---- appendMessage hook: forwarded header, poll card, video embeds
function renderMsgExtras(s, box, m, body, text, log) {
  if (m.fw) renderFwHead(s, m, body, text);
  const poll = m.poll || (m.local && m.send && cleanPoll(m.send.payload.poll));
  if (poll) renderPoll(s, box, m, poll, body, text, log);
  if (m.t) renderEmbeds(m, body);
}

// ---- 4. forwarding: {k:"msg", t, f, fw:{ch, n, at, tn?, cid?, id?, tid?, lost?}}. Attachments are
// downloaded, decrypted and uploaded again for the target (encrypted with its key, or plain for a
// not-encrypted channel); cid/id/tid (to jump to the original) only when it stays in the same server.
function renderFwHead(s, m, body, text) {
  const f = m.fw;
  const head = mfEl("div", { className: "fwd-head" }, mfEl("span", { className: "fwd-ico", textContent: "↪" }), "Forwarded from ",
    mfEl("b", { textContent: "#" + f.ch + (f.tn ? " › " + f.tn : "") }), " · " + f.n + (f.at && !isNaN(new Date(f.at)) ? " · " + new Date(f.at).toLocaleDateString() : ""));
  if (f.cid && f.id) { head.classList.add("link"); head.title = "Jump to the original"; head.onclick = (e) => { e.stopPropagation(); jumpToMessage(s.id, f.cid, f.id, f.tid); }; }
  if (f.lost) head.append(mfEl("span", { className: "fwd-lost", textContent: ` · ${f.lost} attachment${f.lost > 1 ? "s" : ""} couldn't be forwarded` }));
  const meta = body.querySelector(":scope > .meta");
  body.insertBefore(head, meta ? meta.nextSibling : body.firstChild);
  if (text) text.classList.add("fwd-text");
}
async function fileBytes(s, f) {
  const bytes = await s.conn.download(f.p);
  return f.iv ? decryptFile(s, f.p, f.iv, bytes) : bytes;
}
async function reuploadFiles(src, files, dst, dstChan) {
  const out = [];
  let lost = 0;
  for (const f of files.slice(0, MAX_FILES)) {
    try {
      const bytes = await fileBytes(src, f);
      if (bytes.length > MAX_FILE) throw new Error("too big");
      const path = `${dst.id}/${rand(18)}`;
      const meta = { p: path, name: f.name, type: f.type, size: bytes.length };
      if (f.w) { meta.w = f.w; meta.h = f.h; }
      if (dstChan.plain) await dst.conn.upload(path, bytes, f.type);
      else { const { iv, data } = await encryptFile(dst, path, bytes, dstChan.id); meta.iv = iv; await dst.conn.upload(path, data, "application/octet-stream"); }
      out.push(meta);
    } catch (e) { console.error(e); lost++; }
  }
  return { files: out, lost };
}
// a modal list of every channel in every server: resolves {s, chId} or null
function pickChannelDialog(title, hint) {
  return new Promise((resolve) => {
    const dlg = mfEl("dialog", { className: "mf-dlg pick-dlg" });
    let done = false;
    const finish = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); dlg.remove(); resolve(v); };
    dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
    const filter = mfEl("input", { type: "search", placeholder: "Find a channel or server", autocomplete: "off" });
    const list = mfEl("div", { className: "pick-list" });
    const draw = () => {
      const q = filter.value.trim().toLowerCase().replace(/^#/, "");
      list.textContent = "";
      for (const id of S.order) {
        const s = S.servers.get(id);
        const chs = s.chOrder.filter((ch) => canSee(s, ch) && (!q || s.channels.get(ch).name.includes(q) || s.name.toLowerCase().includes(q)));
        if (!chs.length) continue;
        list.append(mfEl("div", { className: "pick-server", textContent: s.name }));
        for (const ch of chs) {
          const c = s.channels.get(ch);
          const b = mfEl("button", { type: "button", className: "pick-ch" }, mfEl("span", { className: "hash", textContent: c.plain ? "🔓" : "#" }), mfEl("span", { textContent: c.name }));
          if (S.current === s.id && s.current === ch) b.append(mfEl("small", { textContent: " (here)" }));
          b.onclick = () => finish({ s, chId: ch });
          list.append(b);
        }
      }
      if (!list.childElementCount) list.append(mfEl("p", { className: "muted", textContent: "No channels match." }));
      emojify(list);
    };
    filter.oninput = draw;
    filter.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); const b = list.querySelector("button"); if (b) b.click(); } };
    const cancel = mfEl("button", { type: "button", className: "ghost", textContent: "Cancel" });
    cancel.onclick = () => finish(null);
    dlg.append(mfEl("h3", { textContent: title }), hint ? mfEl("p", { className: "muted", textContent: hint }) : null, filter, list, mfEl("div", { className: "row end" }, cancel));
    document.body.append(dlg);
    draw();
    dlg.showModal();
    filter.focus();
  });
}
async function forwardFlow(s, m) {
  if (m.local) return;
  const src = whereOf(s, m), srcChan = s.channels.get(src.ch);
  if (!srcChan) return;
  const pick = await pickChannelDialog("Forward message", `${m.n}: ${snippet(m, 80)}`);
  if (!pick) return;
  const dst = pick.s, dstChan = dst.channels.get(pick.chId);
  if (!dstChan) return;
  if (!srcChan.plain && dstChan.plain && !(await confirmBox({ title: `Forward into #${dstChan.name}?`, text: "That channel is NOT encrypted: anyone with the site's public key can read what you forward there.", ok: "Forward anyway" }))) return;
  if (!(await ensureName())) return;
  if (dst.g && !iCan(dst, P.SEND, pick.chId)) return toast(`Not forwarded: you can't post in #${dstChan.name}`);
  if (m.files.length) toast("Forwarding…");
  try {
    let files = [], lost = 0;
    if (m.files.length) ({ files, lost } = await reuploadFiles(s, m.files, dst, dstChan));
    const fw = { ch: srcChan.name, n: m.n, at: m.at };
    if (src.tn) fw.tn = src.tn;
    if (dst === s) { fw.cid = src.ch; fw.id = m.id; if (src.th) fw.tid = src.th; }
    if (lost) fw.lost = lost;
    let t = m.t || "";
    if (m.poll) t = "📊 " + m.poll.q + "\n" + m.poll.a.map((x) => "- " + x).join("\n"); // a poll goes as text, without the voting
    const payload = { k: "msg", t: t.slice(0, MAX_LEN), fw };
    if (m.exp) payload.exp = m.exp; // a disappearing message's copy disappears with it
    if (files.length) payload.f = files;
    if (!payload.t.trim() && !files.length) payload.t = "(the attachments couldn't be forwarded)";
    await sendEvent(dst, pick.chId, payload);
    toast(`Forwarded to ${dst !== s ? dst.name + " › " : ""}#${dstChan.name}` + (lost ? ` (${lost} attachment${lost > 1 ? "s" : ""} couldn't be copied)` : ""));
  } catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Not forwarded")); }
}

// ---- 5. polls: {k:"msg", t:"📊 <question>", poll:{q, a:[2-10 answers], multi, end: ms|null}}
// Votes: {k:"vote", ref: poll message id, answers:[answer indexes]} in the same room; per sender the
// latest vote (highest row id) from before the end counts; [] takes the vote back.
const POLL_MAX = 10, POLL_GRACE = 5000; // a vote clicked just before the end may get its row a moment later
function cleanPoll(p) {
  if (!p || typeof p !== "object" || !Array.isArray(p.a)) return null;
  const a = p.a.slice(0, POLL_MAX).map((x) => clean(x, 100));
  if (a.length < 2 || a.some((x) => !x)) return null;
  return { q: clean(p.q, 300) || "Poll", a, multi: p.multi === true, end: Number.isFinite(p.end) && p.end > 0 ? p.end : null };
}
// handleRow / handleThreadRow hook for {k:"vote"}: true when it changed something
function onVote(box, row, p) {
  const ref = String(p.ref || ""), sender = String(p.s || "");
  if (!/^\d{1,18}$/.test(ref) || !sender) return false;
  const answers = Array.isArray(p.answers) ? [...new Set(p.answers.filter((x) => Number.isInteger(x) && x >= 0 && x < POLL_MAX))] : [];
  if (!box.votes) box.votes = new Map();
  let per = box.votes.get(ref);
  if (!per) { if (box.votes.size > 5000) return false; per = new Map(); box.votes.set(ref, per); }
  const list = per.get(sender) || [];
  if (list.length >= 50) list.shift();
  list.push({ a: answers, rid: Number(row.id), at: row.created_at, n: clean(p.n, 30) || "someone" });
  list.sort((x, y) => x.rid - y.rid);
  per.set(sender, list);
  return true;
}
const pollEnded = (poll) => !!poll.end && Date.now() >= poll.end;
function pollTally(s, box, m, poll) {
  const counts = poll.a.map(() => 0), voters = poll.a.map(() => []);
  let total = 0, mine = [];
  const per = box.votes && box.votes.get(m.id);
  if (per) for (const [sender, list] of per) {
    let v = null;
    for (let i = list.length - 1; i >= 0 && !v; i--) if (!poll.end || new Date(list[i].at).getTime() <= poll.end + POLL_GRACE) v = list[i];
    if (!v) continue;
    let a = v.a.filter((i) => i < poll.a.length);
    if (!poll.multi) a = a.slice(0, 1);
    if (!a.length) continue;
    total++;
    for (const i of a) { counts[i]++; voters[i].push(v.n); }
    if (sender === s.me) mine = a;
  }
  return { counts, voters, total, mine };
}
function fmtUntil(ms) {
  const d = Math.max(0, ms - Date.now()), m = Math.ceil(d / 60000);
  if (m < 60) return m + "m";
  if (m < 48 * 60) return Math.floor(m / 60) + "h" + (m % 60 ? " " + (m % 60) + "m" : "");
  return Math.round(m / 1440) + "d";
}
const pollTimers = new Map();
function renderPoll(s, box, m, poll, body, text, log) {
  const ended = pollEnded(poll);
  const { counts, voters, total, mine } = pollTally(s, box, m, poll);
  const card = mfEl("div", { className: "poll" + (ended ? " ended" : "") + (poll.multi ? " multi" : "") });
  const q = mfEl("div", { className: "poll-q" });
  fillInline(q, poll.q);
  card.append(mfEl("div", { className: "poll-tag", textContent: "📊 Poll" }), q,
    mfEl("div", { className: "poll-sub", textContent: ended ? "Final results" : poll.multi ? "Select one or more answers" : "Select one answer" }));
  poll.a.forEach((ans, i) => {
    const pct = total ? Math.round((counts[i] * 100) / total) : 0;
    const chosen = mine.includes(i);
    const b = mfEl("button", { type: "button", className: "poll-opt" + (chosen ? " mine" : ""), disabled: ended });
    const bar = mfEl("span", { className: "poll-bar" });
    bar.style.width = pct + "%";
    const lab = mfEl("span", { className: "poll-label" });
    fillInline(lab, ans);
    b.append(bar, mfEl("span", { className: "poll-check", textContent: chosen ? "✓" : "" }), lab, mfEl("span", { className: "poll-num", textContent: `${counts[i]} · ${pct}%` }));
    b.title = voters[i].length ? voters[i].join(", ") : "No votes yet";
    b.onclick = (e) => {
      e.stopPropagation();
      if (m.local) return toast("The poll is still being sent"); // the local copy turns into the real one in place, same object
      const next = poll.multi ? (chosen ? mine.filter((x) => x !== i) : [...mine, i].sort((x, y) => x - y)) : chosen ? [] : [i];
      castVote(s, m, next);
    };
    card.append(b);
  });
  const foot = mfEl("div", { className: "poll-foot", textContent: `${total} vote${total === 1 ? "" : "s"}` + (ended ? " · Poll ended" : poll.end ? " · ends in " + fmtUntil(poll.end) : "") });
  if (mine.length && !ended) {
    const undo = mfEl("button", { type: "button", className: "link-btn", textContent: "Remove vote" });
    undo.onclick = (e) => { e.stopPropagation(); castVote(s, m, []); };
    foot.append(" · ", undo);
  }
  card.append(foot);
  if (text && text.parentNode) { for (const tag of text.querySelectorAll(":scope > .edited")) foot.append(tag); text.replaceWith(card); }
  else body.append(card);
  // redraw when it ends (timers past ~24 days would overflow)
  if (!ended && poll.end && poll.end - Date.now() < 2e9 && !pollTimers.has(m.id)) {
    pollTimers.set(m.id, setTimeout(() => { pollTimers.delete(m.id); if (m.th) scheduleThreadRender(); else scheduleRender(); }, poll.end - Date.now() + 500));
  }
}
async function castVote(s, m, answers) {
  try { await sendFor(s, m, { k: "vote", ref: m.id, answers }); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Vote not counted")); }
}
function openPollDialog(k, question) {
  const thread = k === "thread";
  const s = thread ? T.s : cur();
  const t = thread ? curThread() : null;
  if (!s || (thread ? !t : !s.current)) return;
  if (thread && !canPostInThread(s, t, s.me)) return toast("This thread is closed");
  const dlg = mfEl("dialog", { className: "mf-dlg poll-dlg" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  const form = mfEl("form", { noValidate: true });
  const qIn = mfEl("input", { placeholder: "Ask a question", maxLength: 300, value: question || "", autocomplete: "off" });
  const answers = mfEl("div", { className: "poll-answers" });
  const addBtn = mfEl("button", { type: "button", className: "link-btn", textContent: "+ Add an answer" });
  const err = mfEl("p", { className: "acc-err", hidden: true });
  const row = (v = "") => {
    const inp = mfEl("input", { placeholder: "Answer", maxLength: 100, value: v, autocomplete: "off" });
    const x = mfEl("button", { type: "button", className: "icon-btn", textContent: "✕", title: "Remove this answer" });
    x.onclick = () => { if (answers.children.length > 2) { x.parentElement.remove(); sync(); } };
    inp.onkeydown = (e) => { if (e.key === "Enter" && inp.value.trim() && inp.parentElement === answers.lastElementChild && answers.children.length < POLL_MAX) { e.preventDefault(); addBtn.click(); } };
    answers.append(mfEl("div", { className: "poll-answer" }, inp, x));
    return inp;
  };
  const sync = () => {
    addBtn.hidden = answers.children.length >= POLL_MAX;
    for (const b of answers.querySelectorAll(".icon-btn")) b.disabled = answers.children.length <= 2;
  };
  addBtn.onclick = () => { row().focus(); sync(); };
  row(); row(); sync();
  const dur = mfEl("select", { className: "mf-select" });
  for (const [v, label] of [[0, "Never ends"], [1, "1 hour"], [4, "4 hours"], [8, "8 hours"], [24, "24 hours"], [72, "3 days"], [168, "1 week"]]) dur.append(mfEl("option", { value: String(v), textContent: label }));
  dur.value = "24";
  const multi = mfEl("input", { type: "checkbox" });
  const cancel = mfEl("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = close;
  form.append(
    mfEl("h3", { textContent: "Create a poll" }),
    mfEl("label", { className: "acc-field" }, mfEl("span", { textContent: "Question" }), qIn),
    mfEl("div", { className: "acc-field" }, mfEl("span", { textContent: "Answers (2 to 10)" }), answers, addBtn),
    mfEl("label", { className: "acc-field poll-dur" }, mfEl("span", { textContent: "Ends after" }), dur),
    mfEl("label", { className: "check" }, multi, mfEl("span", { textContent: "Allow more than one answer" })),
    err,
    mfEl("div", { className: "row end" }, cancel, mfEl("button", { className: "primary", type: "submit", textContent: "Post poll" })),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    const q = clean(qIn.value, 300);
    const a = [...answers.querySelectorAll("input")].map((i) => clean(i.value, 100)).filter(Boolean);
    const say = (msg) => { err.textContent = msg; err.hidden = false; };
    if (!q) return say("Write a question.");
    if (a.length < 2) return say("A poll needs at least two answers.");
    if (new Set(a.map((x) => x.toLowerCase())).size !== a.length) return say("Two answers are the same.");
    if (!(await ensureName())) return;
    const hours = Number(dur.value);
    const poll = { q, a, multi: multi.checked, end: hours ? Date.now() + hours * 3600e3 : null };
    close();
    const t2 = thread ? curThread() : null;
    if (thread ? t2 !== t : (cur() !== s || !s.current)) return toast("The channel changed, poll not sent");
    sendOptimistic(s, thread ? { t } : { chId: s.current }, { k: "msg", t: "📊 " + q, poll });
  };
  dlg.append(form);
  document.body.append(dlg);
  dlg.showModal();
  (qIn.value ? answers.querySelector("input") : qIn).focus();
}

// ---- 6. YouTube and video embeds (click to play; nothing loads from YouTube or a video host before that)
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/ogg", "video/quicktime"]);
const isVideo = (f) => VIDEO_TYPES.has(f.type);
const YT_RE = /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i;
const VIDEO_URL = /\.(mp4|webm|m4v|mov|ogv)$/i;
const urlsIn = (t) => String(t || "").match(/https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g) || [];
function ytStart(url) {
  const m = url.match(/[?&#](?:t|start)=(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}
const ytPlaying = new Set();  // msg id + video: clicked; after a redraw it stays a player (paused at the start)
const videoEls = new Map();   // key -> wrapper with a <video>: re-used on redraw, so playback goes on
function keepVideo(key, el) {
  videoEls.set(key, el);
  if (videoEls.size > 40) for (const [k, v] of videoEls) { if (videoEls.size <= 40) break; if (!v.isConnected) videoEls.delete(k); }
}
function renderEmbeds(m, body) {
  const seen = new Set(), wrap = mfEl("div", { className: "embeds" }), key = m.cn || m.id; // cn: same key before and after the local copy turns real
  for (const u of urlsIn(m.t)) {
    if (seen.size >= 4 || seen.has(u)) continue;
    const yt = u.match(YT_RE);
    if (yt) { seen.add(u); wrap.append(ytEmbed(key + "|" + yt[1], yt[1], ytStart(u), u)); continue; }
    let p;
    try { p = new URL(u); } catch { continue; }
    if (VIDEO_URL.test(p.pathname)) { seen.add(u); wrap.append(linkVideo(key + "|" + u, u, p)); }
  }
  if (wrap.childElementCount) body.append(wrap);
}
function ytEmbed(key, vid, start, url) {
  const box = mfEl("div", { className: "yt" });
  const play = (auto) => {
    box.textContent = "";
    const f = mfEl("iframe", { title: "YouTube video", referrerPolicy: "strict-origin-when-cross-origin" });
    f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    f.src = `https://www.youtube-nocookie.com/embed/${vid}?rel=0${auto ? "&autoplay=1" : ""}${start ? "&start=" + start : ""}`;
    box.append(f);
  };
  if (ytPlaying.has(key)) { play(false); return box; }
  const b = mfEl("button", { type: "button", className: "yt-thumb", title: "Play here (loads the video from youtube-nocookie.com)" });
  const img = mfEl("img", { alt: "YouTube video", loading: "lazy", referrerPolicy: "no-referrer", src: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` });
  img.onerror = () => img.remove();
  b.append(img, mfEl("span", { className: "yt-play", textContent: "▶" }), mfEl("span", { className: "yt-label", textContent: "YouTube" }));
  b.onclick = (e) => { e.stopPropagation(); ytPlaying.add(key); play(true); };
  box.append(b);
  return box;
}
function videoBox(key, label, getSrc) {
  if (videoEls.has(key)) return videoEls.get(key);
  const box = mfEl("div", { className: "vid" });
  const b = mfEl("button", { type: "button", className: "vid-start" }, mfEl("span", { className: "yt-play", textContent: "▶" }), mfEl("span", { className: "vid-name", textContent: label }));
  b.onclick = async (e) => {
    e.stopPropagation();
    b.disabled = true; b.classList.add("busy");
    try {
      const v = mfEl("video", { controls: true, autoplay: true, playsInline: true, preload: "metadata" });
      v.src = await getSrc();
      box.textContent = "";
      box.append(v);
      keepVideo(key, box);
    } catch (err) { console.error(err); b.disabled = false; b.classList.remove("busy"); b.lastChild.textContent = "⚠ couldn't load " + label; }
  };
  box.append(b);
  return box;
}
function linkVideo(key, url, p) {
  const name = decodeURIComponent(p.pathname.split("/").pop() || "video");
  return videoBox("u:" + key, `${name} · ${p.hostname}`, async () => url);
}
// renderFiles hook: an uploaded video (decrypted to a blob: URL like images)
function videoFile(s, f) { return videoBox("f:" + f.p, `${f.name} · ${fmtSize(f.size)}`, () => fileUrl(s, f)); }

// ---- messageMenu hook
function msgMenuExtras(s, m) {
  if (m.local || /^local:/.test(m.id)) return [];
  const w = whereOf(s, m);
  const isSaved = savedMsgs.has(s.id, m.id);
  return [
    { label: "Copy message link", icon: "🔗", run: () => copy(msgLinkUrl(s.id, w.ch, m.id, w.th), "Message link copied. It only works for people in this server") },
    // view-once messages: no forwarding, no saving (a copy elsewhere would outlive it); removing still works
    !m.vo && { label: "Forward", icon: "↪", run: () => forwardFlow(s, m) },
    (!m.vo || isSaved) && { label: isSaved ? "Remove from saved" : "Save message", icon: "🔖", run: () => toggleSaved(s, m) },
  ];
}

// ---- side panels (saved, inbox, search) over the top right of the chat
function closePanel() { const p = $("mfPanel"); if (p) motion.out(p); }
function openPanel(kind, title, btn) {
  const old = $("mfPanel");
  if (old && old.dataset.kind === kind) { closePanel(); return null; }
  closePanel();
  const x = mfEl("button", { type: "button", className: "icon-btn", textContent: "✕", title: "Close" });
  x.setAttribute("aria-label", "Close");
  x.onclick = closePanel;
  const head = mfEl("div", { className: "mf-head" }, mfEl("b", { textContent: title }), mfEl("span", { className: "spacer" }));
  const body = mfEl("div", { className: "mf-body" });
  const p = mfEl("div", { className: "mf-panel", id: "mfPanel" }, head, body);
  p.dataset.kind = kind;
  p._btn = btn;
  p._head = head; p._body = body;
  $("log").parentElement.append(p);
  head.append(x);
  return p;
}
function fmtWhen(at) { const d = new Date(at); return isNaN(d) ? "" : d.toDateString() === new Date().toDateString() ? fmtTime(d) : d.toLocaleDateString() + " " + fmtTime(d); }
// one row in a panel: where · who · when, the snippet; click → jump
function panelItem({ where, who, when, text, tag, unread, onJump, onRemove }) {
  const it = mfEl("div", { className: "mf-item" + (unread ? " unread" : "") });
  const top = mfEl("div", { className: "mf-where" }, mfEl("span", { textContent: where }), tag ? mfEl("span", { className: "mf-tag", textContent: tag }) : null, mfEl("span", { className: "spacer" }), mfEl("span", { className: "mf-when", textContent: when }));
  const txt = mfEl("div", { className: "mf-text" }, who ? mfEl("b", { textContent: who + " " }) : null, text);
  it.append(top, txt);
  if (onJump) { it.classList.add("link"); it.tabIndex = 0; it.onclick = onJump; it.onkeydown = (e) => { if (e.key === "Enter") onJump(); }; }
  if (onRemove) {
    const x = mfEl("button", { type: "button", className: "icon-btn mf-x", textContent: "✕", title: "Remove" });
    x.onclick = (e) => { e.stopPropagation(); onRemove(); };
    it.append(x);
  }
  emojify(it);
  return it;
}

// ---- 8. saved messages: per account (hive_set 'saved'), or this browser while signed out.
// An entry is {sv: server id, ch, id, th?, at, ts, iv, ct}: ids in the clear (they mean nothing without
// the secret), and who/what/where sealed with that server's key, so the account database never sees
// the text. Signing in moves the browser's list into the account.
const SAVED_KEY = "saved", SAVED_LOCAL = "hive-saved", SAVED_MAX = 300;
const savedMsgs = {
  items: [], src: "", gen: 0, timer: 0, saving: Promise.resolve(), loading: null,
  clean(l) {
    if (!Array.isArray(l)) return [];
    const seen = new Set();
    return l.filter((x) => x && /^[0-9a-f]{64}$/.test(x.sv) && ID_RE.test(x.ch) && /^\d{1,18}$/.test(x.id) && (!x.th || ID_RE.test(x.th))
      && typeof x.iv === "string" && typeof x.ct === "string" && x.ct.length < 4000 && !seen.has(x.sv + x.id) && seen.add(x.sv + x.id)).slice(0, SAVED_MAX);
  },
  has(sv, id) { return this.items.some((x) => x.sv === sv && x.id === id); },
  load() {
    if (this.loading) return this.loading;
    const g = ++this.gen;
    const p = this.loading = (async () => {
      const local = this.clean(store.json(SAVED_LOCAL, []));
      if (!account.token) { this.items = local; this.src = "local"; return; }
      try {
        const v = await accountRpc("hive_get", { p_token: account.token, p_key: SAVED_KEY });
        if (g !== this.gen) return;
        const remote = this.clean(v);
        this.items = this.clean([...local, ...remote].sort((a, b) => b.ts - a.ts));
        this.src = "account";
        if (local.length) { store.del(SAVED_LOCAL); this.save(); }
      } catch (e) { console.error(e); if (g === this.gen) { this.items = local; this.src = "local"; } }
    })().finally(() => { if (this.loading === p) this.loading = null; savedExpire([]); savedChanged(); });
    return p;
  },
  reload() { clearTimeout(this.timer); this.loading = null; this.items = []; this.src = ""; this.load(); },
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const l = this.items.slice(0, SAVED_MAX);
      if (this.src !== "account" || !account.token) { store.set(SAVED_LOCAL, JSON.stringify(l)); return; }
      const token = account.token;
      this.saving = this.saving.then(() => accountRpc("hive_set", { p_token: token, p_key: SAVED_KEY, p_value: l })).catch((e) => {
        console.error(e);
        toast("Couldn't save to your account, kept in this browser: " + e.message);
        store.set(SAVED_LOCAL, JSON.stringify(l));
      });
    }, 300);
  },
};
function savedChanged() { const p = $("mfPanel"); if (p && p.dataset.kind === "saved") drawSaved(p); }
async function toggleSaved(s, m) {
  if (!savedMsgs.src) await savedMsgs.load();
  const i = savedMsgs.items.findIndex((x) => x.sv === s.id && x.id === m.id);
  if (i >= 0) { savedMsgs.items.splice(i, 1); toast("Removed from saved"); }
  else {
    const w = whereOf(s, m), c = s.channels.get(w.ch);
    const sealed = await seal(s.key, "hive/saved/" + s.id, { n: m.n, t: snippet(m, 200), cn: c ? c.name : "", tn: w.tn || "" });
    // x: a disappearing message's expiry, so the entry goes when the message does (even unloaded)
    savedMsgs.items.unshift({ sv: s.id, ch: w.ch, id: m.id, th: w.th || undefined, at: m.at, ts: Date.now(), ...(m.exp ? { x: m.exp } : {}), ...sealed });
    if (m.exp) expTrack(m.exp);
    if (savedMsgs.items.length > SAVED_MAX) savedMsgs.items.length = SAVED_MAX;
    toast(account.token ? "Saved. Find it under 🔖" : "Saved in this browser. Sign in to keep saved messages on all your devices");
  }
  savedMsgs.save();
  savedChanged();
}
function openSaved() {
  const p = openPanel("saved", "Saved messages", $("savedBtn"));
  if (!p) return;
  drawSaved(p);
  savedMsgs.load();
}
async function drawSaved(p) {
  const body = p._body, gen = (p._gen = (p._gen || 0) + 1);
  const items = savedMsgs.items.slice();
  const out = [];
  for (const x of items) {
    const s = S.servers.get(x.sv);
    let d = null;
    if (s) { try { d = await unseal(s.key, "hive/saved/" + x.sv, x.iv, x.ct); } catch {} }
    const remove = () => { const i = savedMsgs.items.indexOf(x); if (i >= 0) savedMsgs.items.splice(i, 1); savedMsgs.save(); savedChanged(); };
    if (!s || !d) { out.push(panelItem({ where: s ? s.name : "A server you're not in (any more)", text: "", when: fmtWhen(x.at), onRemove: remove })); continue; }
    const c = s.channels.get(x.ch);
    out.push(panelItem({
      where: `${s.name} › #${c ? c.name : clean(d.cn, 40) || "?"}${d.tn ? " › " + clean(d.tn, 100) : ""}`, who: clean(d.n, 30), text: clean(d.t, 200), when: fmtWhen(x.at),
      onJump: () => jumpToMessage(x.sv, x.ch, x.id, x.th), onRemove: remove,
    }));
  }
  if (gen !== p._gen) return;
  body.textContent = "";
  const note = !savedMsgs.src ? "Loading…" : !account.token ? "Saved in this browser only. Sign in (⚙ → Sign in) to keep them on all your devices." : "";
  if (note) body.append(mfEl("p", { className: "mf-note", textContent: note }));
  if (!out.length && savedMsgs.src) body.append(mfEl("p", { className: "mf-empty", textContent: "Nothing saved yet. Right-click a message → Save message." }));
  body.append(...out);
}

// ---- 9. inbox: @mentions of you, @everyone/@here and replies to your messages, from everything
// loaded in this session; opening it also loads the newest ~200 messages of every channel
const INBOX_READ = "hive-inbox-read";
if (!store.get(INBOX_READ)) store.set(INBOX_READ, new Date().toISOString()); // first run: start from now
function inboxItems() {
  const out = [];
  const scan = (s, chId, box, t) => {
    for (const m of box.rows) {
      if (m.deleted || m.local || m.s === s.me) continue;
      let kind = null;
      if (m.t && mentionsMe(m.t, m.ev, s)) { const ev = m.t.match(EVERYONE_RE); kind = ev && !mentionsMe(m.t.replace(EVERYONE_RE, "$1"), m.ev, s) ? "@" + ev[2].toLowerCase() : "mention"; }
      if (!kind && m.re) { const o = box.byId.get(m.re); if (o && o.s === s.me) kind = "reply"; }
      if (kind) out.push({ s, chId, m, kind, t });
    }
  };
  for (const s of S.servers.values()) {
    for (const [chId, box] of s.msgs) if (s.channels.has(chId) && canSee(s, chId)) scan(s, chId, box, null);
    if (s.thr) for (const t of s.thr.byId.values()) if (!t.stub && !t.lost && !t.gone && s.channels.has(t.chId) && canSee(s, t.chId)) scan(s, t.chId, t.box, t);
  }
  return out.sort((a, b) => (a.m.at < b.m.at ? 1 : -1)).slice(0, 150);
}
let inboxTimer = 0;
function inboxSoon() { clearTimeout(inboxTimer); inboxTimer = setTimeout(renderInboxBadge, 600); }
function renderInboxBadge() {
  const read = store.get(INBOX_READ) || "";
  const n = inboxItems().filter((x) => x.m.at > read).length;
  const b = $("inboxBadge");
  b.hidden = !n;
  b.textContent = n > 99 ? "99+" : String(n);
  $("inboxBtn").title = n ? `Inbox: ${n} new mention${n > 1 ? "s" : ""} or repl${n > 1 ? "ies" : "y"}` : "Inbox: mentions and replies";
  const p = $("mfPanel");
  if (p && p.dataset.kind === "inbox") drawInbox(p);
}
function openInbox() {
  const p = openPanel("inbox", "Inbox", $("inboxBtn"));
  if (!p) return;
  const mark = mfEl("button", { type: "button", className: "link-btn", textContent: "Mark all read" });
  mark.onclick = () => { store.set(INBOX_READ, new Date().toISOString()); renderInboxBadge(); };
  p._head.insertBefore(mark, p._head.lastChild);
  drawInbox(p);
  scanAllChannels(p);
}
async function scanAllChannels(p) {
  p._scanning = true;
  drawInbox(p);
  await Promise.all([...S.servers.values()].map(async (s) => {
    for (const ch of s.chOrder.slice()) {
      if (!$("mfPanel")) return;
      if (!boxFor(s, ch).loaded && s.channels.has(ch) && canSee(s, ch)) { await loadChannel(s, ch); inboxSoon(); }
    }
  }));
  p._scanning = false;
  renderInboxBadge();
}
function drawInbox(p) {
  const body = p._body, read = store.get(INBOX_READ) || "";
  body.textContent = "";
  if (p._scanning) body.append(mfEl("p", { className: "mf-note", textContent: "Checking all your channels…" }));
  const items = inboxItems();
  if (!items.length && !p._scanning) body.append(mfEl("p", { className: "mf-empty", textContent: "No mentions or replies yet." }));
  for (const x of items) {
    const c = x.s.channels.get(x.chId);
    body.append(panelItem({
      where: `${x.s.name} › #${c ? c.name : "?"}${x.t ? " › " + x.t.name : ""}`, who: x.m.n, text: snippet(x.m, 160), when: fmtWhen(x.m.at),
      tag: x.kind, unread: x.m.at > read, onJump: () => jumpToMessage(x.s.id, x.chId, x.m.id, x.t ? x.t.id : null),
    }));
  }
}

// ---- 10. search: the whole server (every channel, plus open threads), loaded + fetched history.
// Filters: from:<name> in:#channel has:image|file|link|gif|poll|video|embed before:/after:/during:YYYY-MM-DD
// mentions:<name>, and free text (every word must match). "quotes" keep spaces: from:"Ivo P"
const SEARCH_HAS = ["image", "file", "link", "gif", "poll", "video", "embed"];
function parseSearch(q) {
  const f = { from: [], in: [], has: [], mentions: [], before: null, after: null, words: [] };
  const day = (v) => { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v); if (!m) return null; const d = new Date(+m[1], +m[2] - 1, +m[3]); return isNaN(d) ? null : d; };
  for (const m of q.matchAll(/(\w+):(?:"([^"]*)"|(\S+))|"([^"]*)"|(\S+)/g)) {
    const key = (m[1] || "").toLowerCase(), val = (m[2] ?? m[3] ?? "").trim();
    if (key === "from" && val) f.from.push(val.replace(/^@/, "").toLowerCase());
    else if (key === "in" && val) f.in.push(val.replace(/^#/, "").toLowerCase());
    else if (key === "has" && SEARCH_HAS.includes(val.toLowerCase())) f.has.push(val.toLowerCase());
    else if (key === "mentions" && val) f.mentions.push(val.replace(/^@/, "").toLowerCase());
    else if ((key === "before" || key === "after" || key === "during" || key === "on") && day(val)) {
      const d = day(val), next = new Date(d); next.setDate(d.getDate() + 1);
      if (key === "before") f.before = d;
      else if (key === "after") f.after = next;
      else { f.after = d; f.before = next; }
    } else { const w = (m[4] ?? m[0]).trim().toLowerCase(); if (w) f.words.push(w); }
  }
  return f;
}
function msgHas(m, what) {
  const urls = urlsIn(m.t), files = m.files || [];
  if (what === "image") return files.some(isImage) || gifUrlsIn(m.t).length > 0;
  if (what === "file") return files.some((x) => !isImage(x));
  if (what === "link") return urls.length > 0;
  if (what === "gif") return gifUrlsIn(m.t).length > 0 || files.some((x) => x.type === "image/gif");
  if (what === "poll") return !!m.poll;
  if (what === "video") return files.some(isVideo) || urls.some((u) => YT_RE.test(u) || VIDEO_URL.test(u.split(/[?#]/)[0]));
  if (what === "embed") return urls.some((u) => YT_RE.test(u));
  return false;
}
function searchMatch(f, m, chName) {
  if (m.deleted || m.local) return false;
  const name = m.n.toLowerCase(), text = (m.t || "").toLowerCase();
  if (f.from.length && !f.from.some((x) => name.includes(x))) return false;
  if (f.in.length && !f.in.some((x) => chName === x || chName.startsWith(x))) return false;
  if (f.has.some((h) => !msgHas(m, h))) return false;
  if (f.mentions.length && !f.mentions.some((x) => text.includes("@" + x))) return false;
  const at = new Date(m.at);
  if (f.before && !(at < f.before)) return false;
  if (f.after && !(at >= f.after)) return false;
  const hay = text + " " + name + " " + (m.files || []).map((x) => x.name.toLowerCase()).join(" ") + (m.poll ? " " + m.poll.a.join(" ").toLowerCase() : "");
  return f.words.every((w) => hay.includes(w));
}
function openSearchPanel(prefill) {
  const s = cur();
  if (!s) return;
  const p = openPanel("search", "Search " + s.name, $("searchBtn"));
  if (!p) return;
  p._server = s.id;
  const input = mfEl("input", { type: "search", className: "mf-search", placeholder: "Search  (from: in:#channel has:image before:2026-01-31 …)", value: prefill ?? S.lastSearch ?? "", autocomplete: "off" });
  const help = mfEl("div", { className: "mf-help" });
  for (const tip of ["from:", "in:#", "has:image", "has:file", "has:link", "has:gif", "has:poll", "has:video", "mentions:", "before:", "after:", "during:"]) {
    const b = mfEl("button", { type: "button", className: "mf-chip", textContent: tip });
    b.onclick = () => {
      const v = input.value;
      input.value = v + (v && !/\s$/.test(v) ? " " : "") + (/^(before|after|during):$/.test(tip) ? tip + new Date().toISOString().slice(0, 10) + " " : tip);
      input.focus(); run();
    };
    help.append(b);
  }
  const status = mfEl("div", { className: "mf-note" });
  const results = mfEl("div", { className: "mf-results" });
  const more = mfEl("button", { type: "button", className: "link-btn", textContent: "Search older messages too" });
  p._body.append(input, help, status, results, more);
  let timer = 0;
  const run = () => {
    clearTimeout(timer);
    const q = input.value.trim();
    S.lastSearch = q;
    results.textContent = "";
    const seen = s.chOrder.filter((ch) => canSee(s, ch)); // channels I can't see aren't searched
    const pending = seen.some((ch) => !boxFor(s, ch).loaded);
    more.hidden = !seen.some((ch) => boxFor(s, ch).more);
    if (!q) { status.textContent = pending ? "Loading channels…" : "Type to search every channel in this server."; return; }
    const f = parseSearch(q), hits = [];
    for (const ch of seen) {
      const c = s.channels.get(ch), box = boxFor(s, ch);
      for (const m of box.rows) if (searchMatch(f, m, c.name)) hits.push({ m, ch, c, t: null });
    }
    if (s.thr) for (const t of s.thr.byId.values()) {
      const c = s.channels.get(t.chId);
      if (t.stub || t.lost || t.gone || !c || !canSee(s, t.chId)) continue;
      for (const m of t.box.rows) if (searchMatch(f, m, c.name)) hits.push({ m, ch: t.chId, c, t });
    }
    hits.sort((a, b) => (a.m.at < b.m.at ? 1 : -1));
    status.textContent = `${hits.length} result${hits.length === 1 ? "" : "s"}` + (hits.length > 100 ? " (newest 100 shown)" : "") + (pending ? " · still loading channels…" : "");
    for (const h of hits.slice(0, 100)) {
      results.append(panelItem({
        where: "#" + h.c.name + (h.t ? " › " + h.t.name : ""), who: h.m.n, text: snippet(h.m, 160), when: fmtWhen(h.m.at),
        onJump: () => jumpToMessage(s.id, h.ch, h.m.id, h.t ? h.t.id : null),
      }));
    }
  };
  p._run = run;
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 200); };
  input.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } };
  more.onclick = async () => {
    more.disabled = true; more.textContent = "Loading older messages…";
    for (const ch of s.chOrder) if (canSee(s, ch) && boxFor(s, ch).more) await loadOlder(s, ch);
    more.disabled = false; more.textContent = "Search older messages too";
    run();
  };
  run();
  input.focus();
  (async () => {
    for (const ch of s.chOrder.slice()) if (!boxFor(s, ch).loaded && s.channels.has(ch) && canSee(s, ch)) await loadChannel(s, ch);
    if ($("mfPanel") === p) run();
  })();
}

// ---- wiring (called from main once both composers are set up)
function wireMsgExtras() {
  wrapComposer("main");
  wrapComposer("thread");
  wireDisappear(); // ⏱ in both composers
  $("savedBtn").onclick = openSaved;
  $("inboxBtn").onclick = openInbox;
  // message links: jump inside the app instead of navigating
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[href]");
    const l = a && parseMsgLink(a.href);
    if (!l) return;
    e.preventDefault();
    jumpToLink(l);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !$("mfPanel") || menuEl || document.querySelector("dialog[open]")) return;
    if (e.target.closest && e.target.closest("textarea") && !e.target.closest("#mfPanel")) return;
    e.preventDefault(); closePanel();
  });
  document.addEventListener("pointerdown", (e) => {
    const p = $("mfPanel");
    if (!p || p.contains(e.target) || (p._btn && p._btn.contains(e.target)) || (e.target.closest && e.target.closest(".ctx, dialog"))) return;
    closePanel();
  }, true);
  // a search panel belongs to its server
  setInterval(() => { const p = $("mfPanel"); if (p && p.dataset.kind === "search" && p._server !== S.current) closePanel(); }, 1000);
  // sign in / out: the saved list follows the account
  const aSet = account.set, aClear = account.clear;
  account.set = function (...a) { aSet.apply(this, a); savedMsgs.reload(); };
  account.clear = function (...a) { aClear.apply(this, a); savedMsgs.reload(); };
  savedMsgs.load();
  const keep = () => { stashDraft("main"); stashDraft("thread"); };
  addEventListener("pagehide", keep);
  document.addEventListener("visibilitychange", () => { if (document.hidden) keep(); });
  updatePreview("main"); updatePreview("thread");
  renderInboxBadge();
  if (DEMO && window.hiveTest) Object.assign(window.hiveTest, { parseMsgLink, msgLinkUrl, jumpToMessage, savedMsgs, inboxItems, parseSearch, slashCommand, cleanPoll, pollTally, sendEvent, boxFor });
}
// ---------- end of messaging extras ----------

// ---------- friends and direct messages ----------
// Friends, 1-on-1 DMs and group DMs, built from what servers already have: a DM is a server object
// (s.dm) that never shows in the rail. It has the server's log, composer, reactions, edits, files,
// receipts, typing, presence, disappearing messages and view-once mode, all sealed with its own key.
//
// 1-on-1 DM with peer P: secret = HKDF(ECDH(my ECDH key, P's ECDH key), "hive/dm/v1|<lower uid>|<higher uid>"),
//   the same on both sides and on all my devices (the ECDH key syncs with the identity), so nothing
//   needs to be agreed first. deriveServer(secret) gives the ids and keys like for any server. Its one
//   channel has a fixed id from the secret (dmChanId), added by the app (dmInit / rebuildMeta), never
//   by a settings row. Nobody owns it (old rules: both of us may change its settings). With
//   setup-servers.sql it is registered as a protected server at key version 0 (dmRegister), with
//   tokens both of us derive from the secret: every row goes through hive_post with the write token,
//   so the database refuses rows from anyone who doesn't have the secret. Not rotated (a block is
//   client-side: blocked people's rows are ignored).
// Group DM (at most DM_GROUP_MAX people): a protected server made like createServer (genesis, protect at
//   version 0, one channel), owned by its creator, hidden from the rail. Adding someone: their key
//   (current version wrapped to them, grantMember) and the secret through their inbox. Removing
//   someone: a kick and a new server key (rotateKey), so they can't read or post anything new. When
//   someone leaves, the owner's app changes the key too (dmGovChanged).
// Inbox: every identity listens on a room derived from its ECDH public key (inboxIds): server
//   HKDF(ek, "hive/inbox/server/v1"), room HKDF(ek, "hive/inbox/room/v1"), in public.messages like
//   everything else. A row there is one signed event (signEvent, `to` = the recipient's uid) sealed
//   to the recipient's ECDH key with a fresh ephemeral key: iv, ct = "<ephemeral public key>.<ct>".
//   Events: {k:"freq", n, ek, note, via, mf}   friend request (mf: friends-of-friends hashes)
//           {k:"facc", n, ek}                  accepted
//           {k:"fdrop"}                        declined / cancelled / removed
//           {k:"dm", n, ek, rek}               I opened a DM with you (rek: your ECDH key I used)
//           {k:"gdm", n, ek, sec, gn}          you were added to group DM gn (sec: its secret)
//   Inbox rows expire after 30 days (setup-disappearing.sql); the state lives in hive-social.
// hive-social (this person, synced as the account key "social", sealed with the vault like the
//   server list): {v:1, p: {uid: peer}, g: {group server id: {sec, n, at, gone}}}, merged per field by
//   time (last writer wins). peer: {uid, n, ek, pk, seen, st: none|out|in|friend, at, note, via,
//   blk, bat, sec, dmo, dmc, hello}.
// Username directory (setup-friends.sql): an account publishes a card {v, u, uid, pk, ek, ts, sig}
//   signed with its identity key; a signed-in user may look one up by username (rate-limited). The
//   card is only handed out while the account takes friend requests from everyone or friends of
//   friends. Without the SQL file adding by username says "Server setup needed"; adding from a
//   server and DMs keep working.
const SOCIAL_KEY = "hive-social", INBOX_CUR = "hive-inbox-cur", DIR_PUB = "hive-dir-pub", DMREG = "hive-dmreg-";
const DM_GROUP_MAX = 10;
const INBOX_TTL = 30 * 86400e3 - 10 * 60e3;
const DM_FROM = { servers: "Friends and people in your servers", friends: "Friends only", none: "Nobody" };
const FR_FROM = { everyone: "Everyone", fof: "Friends of friends", servers: "People in your servers", none: "Nobody" };
const DM = {
  social: null, byUid: new Map(), loading: new Map(), applyQ: Promise.resolve(), ready: false,
  inbox: null, inboxQ: Promise.resolve(), inboxSeen: new Set(), tab: "online", addMsg: null, dirSql: null, timer: 0,
  blockSql: null, told: new Map(), // setup-block.sql there? (null: not known yet); whom I told I block them, when
};
const nowMs = () => Math.round(Date.now() + CLOCK.off);
const numOk = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const SOC_ST = new Set(["none", "out", "in", "friend"]);

// --- the state
function normPeer(uid, x) {
  if (!UID_RE.test(uid) || !x || typeof x !== "object") return null;
  return {
    uid, n: clean(x.n, 30), ek: EK_RE.test(x.ek || "") ? x.ek : "", pk: typeof x.pk === "string" && x.pk.length === 87 ? x.pk : "", seen: numOk(x.seen),
    st: SOC_ST.has(x.st) ? x.st : "none", at: numOk(x.at), note: clean(x.note, 200), via: x.via === "name" || x.via === "server" ? x.via : "",
    blk: x.blk === true, bat: numOk(x.bat), sec: secretFrom(x.sec) ? x.sec : "", dmo: numOk(x.dmo), dmc: numOk(x.dmc), hello: x.hello === true, lis: x.lis === true,
    bt: tokOk(x.bt) ? { o: x.bt.o, w: x.bt.w, m: x.bt.m, k: x.bt.k } : null, // my block's DM tokens (blocking in the database)
    bb: numOk(x.bb), ub: numOk(x.ub), bbE: Number.isInteger(x.bbE) ? x.bbE : null, // they blocked / unblocked me
  };
}
function normSocial(o) {
  o = o && typeof o === "object" ? o : {};
  const p = {}, g = {};
  for (const [uid, x] of Object.entries(o.p && typeof o.p === "object" ? o.p : {}).slice(0, 3000)) { const r = normPeer(uid, x); if (r) p[uid] = r; }
  for (const [id, x] of Object.entries(o.g && typeof o.g === "object" ? o.g : {}).slice(0, 500)) {
    if (HEX64.test(id) && x && secretFrom(x.sec)) g[id] = { sec: x.sec, n: clean(x.n, 60), at: numOk(x.at), gone: numOk(x.gone) };
  }
  return { v: 1, p, g };
}
function mergeSocial(a, b) {
  const out = { v: 1, p: {}, g: {} };
  for (const uid of new Set([...Object.keys(a.p), ...Object.keys(b.p)])) {
    const x = a.p[uid], y = b.p[uid];
    if (!x || !y) { out.p[uid] = { ...(x || y) }; continue; }
    const info = y.seen > x.seen ? y : x, st = y.at > x.at ? y : x, bl = y.bat > x.bat ? y : x;
    out.p[uid] = { ...info, n: info.n || x.n || y.n, ek: info.ek || x.ek || y.ek, pk: info.pk || x.pk || y.pk,
      st: st.st, at: st.at, note: st.note, via: st.via, blk: bl.blk, bat: bl.bat,
      sec: x.sec || y.sec, dmo: Math.max(x.dmo, y.dmo), dmc: Math.max(x.dmc, y.dmc), hello: x.hello || y.hello, lis: x.lis || y.lis,
      bt: bl.blk ? bl.bt || x.bt || y.bt : bl.bt, bb: Math.max(x.bb, y.bb), ub: Math.max(x.ub, y.ub), bbE: (x.bb >= y.bb ? x : y).bbE };
  }
  for (const id of new Set([...Object.keys(a.g), ...Object.keys(b.g)])) {
    const x = a.g[id], y = b.g[id];
    out.g[id] = !x || !y ? { ...(x || y) } : { sec: x.sec || y.sec, n: (y.at > x.at ? y : x).n, at: Math.max(x.at, y.at), gone: Math.max(x.gone, y.gone) };
  }
  return out;
}
function peerOf(uid, make = false) {
  if (!DM.social || !UID_RE.test(uid || "") || uid === ID.uid) return null;
  let r = DM.social.p[uid];
  if (!r && make) r = DM.social.p[uid] = normPeer(uid, {});
  return r || null;
}
function socialSave() {
  if (!DM.social) return;
  store.set(SOCIAL_KEY, JSON.stringify(DM.social));
  socialSync.touch();
  homeSoon();
}
const isBlocked = (uid) => !!(DM.social && DM.social.p[uid] && DM.social.p[uid].blk);
const isFriend = (uid) => !!(DM.social && DM.social.p[uid] && DM.social.p[uid].st === "friend" && !DM.social.p[uid].blk);
const dmOpen = (r) => !!r && r.dmo > r.dmc;
const friendsList = () => (DM.social ? Object.values(DM.social.p).filter((r) => r.st === "friend" && !r.blk) : []);
const pendingIn = () => (DM.social ? Object.values(DM.social.p).filter((r) => r.st === "in" && !r.blk) : []);
const groupOn = (g) => !!g && g.at > g.gone;

// the account key "social": like the server list (serverSync), merged both ways
const socialSync = {
  timer: 0, busy: Promise.resolve(),
  touch() {
    if (!account.token || !idVault.key || !DM.ready) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 2000);
  },
  sync() {
    clearTimeout(this.timer); this.timer = 0;
    this.busy = this.busy.then(() => this.run()).catch((e) => console.error(e));
    return this.busy;
  },
  async run() {
    const token = account.token;
    if (!token || !idVault.key || !DM.social) return;
    const id = store.json("hive-identity", null);
    if (!id || id.acct !== account.user) return; // only once this device uses the account's identity
    const blob = await accountRpc("hive_get", { p_token: token, p_key: "social" });
    const acc = blob ? normSocial(await idVault.unseal("social", blob)) : null; // throws (writes nothing) when it doesn't open
    if (token !== account.token) return;
    const merged = acc ? mergeSocial(DM.social, acc) : DM.social;
    if (canon(merged) !== canon(DM.social)) { DM.social = merged; store.set(SOCIAL_KEY, JSON.stringify(merged)); socialApply(); }
    if (acc && canon(acc) === canon(merged)) return;
    await accountRpc("hive_set", { p_token: token, p_key: "social", p_value: await idVault.seal("social", merged) });
  },
};

// --- which DM and group servers are open: friends, conversations I had (unless blocked), my groups
function socialApply() {
  DM.applyQ = DM.applyQ.then(socialApply1).catch((e) => console.error(e));
  return DM.applyQ;
}
async function socialApply1() {
  if (!DM.social || RESET.stopped || !ID.ek) return;
  const jobs = [];
  for (const r of Object.values(DM.social.p)) {
    const want = !r.blk && !!r.ek && (r.st === "friend" || r.dmo > 0 || r.lis);
    const sid = DM.byUid.get(r.uid), s = sid && S.servers.get(sid);
    if (want && !s) jobs.push(dmEnsure(r));
    else if (!want && s) dmUnload(s);
  }
  for (const [id, g] of Object.entries(DM.social.g)) {
    const s = S.servers.get(id);
    if (groupOn(g) && !s) jobs.push(groupEnsure(id, g));
    else if (!groupOn(g) && s && s.dm) dmUnload(s);
  }
  const res = await Promise.allSettled(jobs);
  for (const x of res) if (x.status === "rejected") console.error(x.reason);
  homeSoon();
}

// --- 1-on-1 DMs
// my ECDH private key that matches `mine` (the public key the other side used for me), else my current one
async function myEcdhFor(mine) {
  if (!mine || mine === ID.ek) return ID.epriv;
  for (const p of store.json("hive-ecdh-prev", [])) {
    try {
      const pub = await crypto.subtle.importKey("jwk", p.pub, ECDH, true, []);
      if (b64u(new Uint8Array(await crypto.subtle.exportKey("raw", pub))) === mine) return await crypto.subtle.importKey("jwk", p.priv, ECDH, false, ["deriveBits"]);
    } catch {}
  }
  return ID.epriv;
}
async function dmSecretFor(r, mine = null) {
  const priv = await myEcdhFor(mine);
  const pub = await crypto.subtle.importKey("raw", unb64u(r.ek), ECDH, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
  const [a, b] = [ID.uid, r.uid].sort();
  return b64u(await hkdfRaw(shared, "hive/dm/v1|" + a + "|" + b));
}
const dmChanId = async (sec) => b64u(await hkdfRaw(unb64u(sec), "hive/dm/channel/v1")).slice(0, 16);
// the DM's write gate: a protected server at version 0 whose tokens both people derive from the secret
// (the same hashes from either side, so registering twice is fine). false: no gate (setup-servers.sql
// missing or unreachable): rows go in directly, like a legacy server
async function dmRegister(d, sec) {
  if (store.get(DMREG + d.id)) return true;
  if (!(await protAvailable())) return false;
  try {
    const raw = unb64u(sec);
    await serverRpc("hive_server_register", {
      p_proof: d.proof, p_epoch: 0, p_write_hash: await sha256hex(d.wt0),
      p_manage_hash: await sha256hex(await hkdfHex(raw, "hive/dm/manage/v1")), p_owner_hash: await sha256hex(await hkdfHex(raw, "hive/dm/owner/v1")),
      p_knock_room: d.knockRoom, p_knock_hash: await sha256hex(d.knockToken),
    });
    store.set(DMREG + d.id, "1");
    return true;
  } catch (e) {
    if (/already protected/i.test(e.message || "")) { store.set(DMREG + d.id, "1"); return true; } // registered (and maybe locked by a block): gated
    console.error(e); return false;
  }
}
// --- blocking in the database (1-on-1 DMs). While I block someone, our DM's write, manage, owner and
// knock tokens in hive_servers are random ones only my devices know (peer.bt, synced in hive-social),
// and its invites are revoked: the database refuses every row from either of us, and they can't undo
// it (their derived owner token no longer counts, and registering the id again is refused). Unblocking
// puts the derived tokens back. My app also drops rows that didn't come through the gate (dmGateRow),
// so nothing they sent under the plain server id meanwhile shows up later.
// They are told: {k:"blk"} / {k:"unblk"} in their inbox (signed), and their app sees hive_post refuse
// them. peer.bb / peer.ub: when they blocked / unblocked me (blocked while bb > ub); bbE: the DM's key
// version (epoch) then; a newer one means something changed (my next post finds out for sure).
const blockedBy = (r) => !!r && r.bb > r.ub;
const tokOk = (t) => !!t && typeof t === "object" && ["o", "w", "m", "k"].every((k) => typeof t[k] === "string" && t[k].length >= 32 && t[k].length <= 64);
async function dmTokens(sec) {
  const d = await deriveServer(sec), raw = unb64u(sec);
  return { d, derived: { o: await hkdfHex(raw, "hive/dm/owner/v1"), w: d.wt0, m: await hkdfHex(raw, "hive/dm/manage/v1"), k: d.knockToken } };
}
// setup-block.sql's function (demo: demoServerRpc); not serverRpc, which takes a missing function for a
// missing setup-servers.sql
async function blockRpc(fn, args) {
  if (DEMO) return demoServerRpc(fn, args);
  let data, error;
  try { ({ data, error } = await getSb().rpc(fn, args)); } catch (e) { error = { message: String((e && e.message) || e) }; }
  if (error) throw Object.assign(new Error(error.message || "Something went wrong."), { code: error.code, hint: error.hint || "" });
  return data;
}
const blockMissing = (e) => !!e && (["PGRST202", "42883"].includes(e.code) || /could not find the function/i.test(e.message || ""));
// the DM's tokens become t (auth: the owner token in force). setup-block.sql does it in one step and also
// changes the knock token and revokes invites; without it: hive_server_set_owner + hive_server_rotate
async function dmSetTokens(pid, auth, t) {
  const h = { p_write_hash: await sha256hex(t.w), p_manage_hash: await sha256hex(t.m), p_owner_hash: await sha256hex(t.o), p_knock_hash: await sha256hex(t.k) };
  if (DM.blockSql !== false) {
    try { const r = await blockRpc("hive_server_set_tokens", { p_server: pid, p_owner: auth, ...h }); DM.blockSql = true; return r; }
    catch (e) { if (!blockMissing(e)) throw e; DM.blockSql = false; console.warn("setup-block.sql isn't run: blocking leaves the DM's knock room open"); }
  }
  await serverRpc("hive_server_set_owner", { p_server: pid, p_owner: auth, p_owner_hash: h.p_owner_hash });
  const info = await serverRpc("hive_server_info", { p_server: pid });
  return serverRpc("hive_server_rotate", { p_server: pid, p_auth: t.o, p_epoch: info.epoch + 1, p_write_hash: h.p_write_hash, p_manage_hash: h.p_manage_hash });
}
// lock (on) or unlock our DM in the database. false: it can only hide (no setup-servers.sql, or no DM key)
async function dmDbBlock(r, on) {
  if (!(await protAvailable())) return false;
  if (!r.sec) { if (!r.ek) return false; r.sec = await dmSecretFor(r); }
  const { d, derived } = await dmTokens(r.sec);
  const tryAuth = async (list, t) => {
    let err = null;
    for (const a of list) { try { await dmSetTokens(d.pid, a, t); return; } catch (e) { err = e; if (!/owner/i.test(e.message || "")) throw e; } }
    throw err;
  };
  if (on) {
    await dmRegister(d, r.sec); // the DM has to be registered (by anyone) before it can be locked
    try { await tryAuth([derived.o, r.bt.o], r.bt); } // a second try (another device, a retry) holds r.bt already
    catch (e) { if (blockedBy(r)) return true; throw e; } // they locked it first: it's locked
    return true;
  }
  if (!tokOk(r.bt)) return true;
  await tryAuth([r.bt.o, derived.o], derived);
  return true;
}
// tell someone I block them (again, at most every 10 minutes, when they try to reach me)
function blockTell(uid, r, live) {
  if (!live || !r.ek) return;
  const t = DM.told.get(uid) || 0;
  if (Date.now() - t < 600000) return;
  DM.told.set(uid, Date.now());
  inboxSend(uid, r.ek, { k: "blk", n: S.name }).catch((e) => console.error(e));
}
// what the DM shows me while they block me
function dmBlockNote(s) {
  if (!s || !s.dm || s.dm.kind !== "dm") return "";
  const r = peerOf(s.dm.uid);
  if (r && r.blk) return `You blocked ${peerName(s.dm.uid)}. Unblock them to send messages here.`;
  return blockedBy(r) ? `${peerName(s.dm.uid)} blocked you. You can't send messages here.` : "";
}
// hive_post refused me in a 1-on-1 DM: its tokens only change when one of us blocks the other
async function dmRefused(s) {
  const r = peerOf(s.dm.uid);
  if (!r || r.blk) return;
  const fresh = !blockedBy(r);
  if (fresh) { r.bb = nowMs(); r.bbE = null; socialSave(); }
  await dmBlockEpoch(s, r);
  if (fresh) toast(dmBlockNote(s));
  if (S.current === s.id) renderHead();
  // what I tried to send stays unsent: no Retry that would post it once they unblock me
  setTimeout(() => {
    const box = s.msgs.get(dmChan(s));
    for (const m of box && box.local ? [...box.local.values()] : []) if (m.state === "failed") dropLocal(s, m);
  }, 6000);
}
// the DM's key version while they block me; a newer one later: they changed something (unblocked)
async function dmBlockEpoch(s, r) {
  if (!blockedBy(r) || !s.dm.gate) return;
  let info;
  try { info = await serverRpc("hive_server_info", { p_server: s.pid }); } catch (e) { console.error(e); return; }
  if (!Number.isInteger(info && info.epoch)) return;
  if (r.bbE == null) { r.bbE = info.epoch; socialSave(); }
  else if (info.epoch > r.bbE) { r.ub = nowMs(); r.bbE = null; socialSave(); if (S.current === s.id) renderHead(); }
}
// handleRowInner's hook: a gated DM only takes rows that came through the gate
const dmGateRow = (s, row) => !(s.dm.kind === "dm" && s.dm.gate && row.server && row.server !== s.pid);
function dmBlockRedraw(uid) {
  const s = dmServerOf(uid);
  if (s && S.current === s.id) renderHead();
  homeSoon();
}

// addServer's hook for DM and group servers (before the settings log is read)
function dmInit(s, dm) {
  s.dm = dm;
  if (dm.gate) s.preProt = true; // every row through hive_post with the version-0 write token
}
// the 1-on-1 DM's channel: no settings row makes it (rebuildMeta adds it again before every replay)
async function dmChannel(s) {
  if (s.dm && s.dm.ch && !s.channels.has(s.dm.ch)) await applyMeta(s, { k: "channel", id: s.dm.ch, name: "dm" });
}
const dmChan = (s) => (s && s.dm ? s.dm.ch || s.chOrder[0] || null : null);
function dmEnsure(r) {
  if (DM.loading.has(r.uid)) return DM.loading.get(r.uid);
  const job = (async () => {
    if (!r.sec) { r.sec = await dmSecretFor(r); socialSave(); }
    const d = await deriveServer(r.sec);
    let s = S.servers.get(d.id);
    if (!s) {
      const gate = await dmRegister(d, r.sec);
      s = await addServer(r.sec, r.n || "Direct message", Date.now(), { dm: { kind: "dm", uid: r.uid, ch: await dmChanId(r.sec), gate } });
      await dmChannel(s);
      const send = s.conn.send; // refused by the gate: they blocked me (blocking in the database)
      s.conn.send = async (...a) => { try { return await send(...a); } catch (e) { if (isStale(e)) dmRefused(s).catch((x) => console.error(x)); throw e; } };
    }
    if (blockedBy(r)) dmBlockEpoch(s, r).catch((e) => console.error(e));
    DM.byUid.set(r.uid, s.id);
    await dmLoad(s);
    return s;
  })().finally(() => DM.loading.delete(r.uid));
  DM.loading.set(r.uid, job);
  return job;
}
// history, and the unread count since my read marker (live rows count by themselves)
async function dmLoad(s) {
  const ch = dmChan(s);
  if (!ch || !s.channels.has(ch)) return;
  await loadChannel(s, ch);
  const box = boxFor(s, ch), mark = store.get("hive-read-" + ch);
  const n = box.rows.filter((m) => m.s !== s.me && !m.deleted && !m.local && (!mark || m.at > mark)).length;
  if (n && !(S.current === s.id && !away())) { s.unread.set(ch, Math.max(n, s.unread.get(ch) || 0)); renderRail(); }
  homeSoon();
}
// closes a DM or group server here without leaving it (blocked, left elsewhere)
function dmUnload(s) {
  if (T.s === s) closeThread();
  try { s.conn.close(); } catch {}
  S.servers.delete(s.id);
  if (s.dm && s.dm.uid && DM.byUid.get(s.dm.uid) === s.id) DM.byUid.delete(s.dm.uid);
  if (S.current === s.id) openHome(); else homeSoon();
}
// leaveServer's hook for DM and group servers (instead of the account's server list)
function dmLeft(s) {
  if (s.dm && s.dm.kind === "group" && DM.social) {
    const g = DM.social.g[s.id];
    if (g && groupOn(g)) { g.gone = nowMs(); socialSave(); }
  }
  if (s.dm && s.dm.uid) DM.byUid.delete(s.dm.uid);
}
const dmServerOf = (uid) => { const id = DM.byUid.get(uid); return (id && S.servers.get(id)) || null; };
// handleRowInner's hook: blocked people's rows don't count; a 1-on-1 DM only takes the two of us;
// a new message (mine from another device too) puts the DM back in the list
function dmRowOk(s, p, live, kind) {
  const from = String(p.s || ""), liveMsg = live && kind === "msg";
  if (isBlocked(from)) return false;
  if (s.dm.kind === "dm" && from !== s.me && from !== s.dm.uid) return false;
  if (liveMsg && s.dm.kind === "dm") {
    const r = peerOf(s.dm.uid);
    if (r && !dmOpen(r)) { r.dmo = nowMs(); socialSave(); }
  }
  if (kind === "msg") homeSoon(); // the list's preview
  return true;
}
// open (or start) the DM with uid. info: what a server roster says about them {ek, n}
async function dmOpenWith(uid, info = {}) {
  if (!DM.social || uid === ID.uid || !UID_RE.test(uid || "")) return;
  const r = peerOf(uid, true);
  if (r.blk) return toast(`You blocked ${peerName(uid)}. Unblock them first (Home → Friends → Blocked)`);
  if (EK_RE.test(info.ek || "") && info.ek !== r.ek) { r.ek = info.ek; r.seen = nowMs(); }
  if (info.n && !r.n) r.n = clean(info.n, 30);
  if (!r.ek) return toast(`${peerName(uid)} needs to open a newer Hive before you can message them`);
  if (!(await ensureName())) return;
  r.dmo = nowMs();
  socialSave();
  let s;
  try { s = await dmEnsure(r); } catch (e) { console.error(e); return toast("Couldn't open the conversation: " + e.message); }
  await openServer(s.id, dmChan(s));
  if (!inRoster(s)) await sendMeta(s, { k: "member", name: S.name, ...myProfile(s) }).catch((e) => console.error(e)); // my name and picture there
  if (!r.hello && !blockedBy(r)) { // tells their Hive about it (they may not be my friend, so not listening yet)
    try { await inboxSend(uid, r.ek, { k: "dm", n: S.name, ek: ID.ek, rek: r.ek }); r.hello = true; socialSave(); }
    catch (e) { console.error(e); }
  }
}
function dmOpenFrom(s, uid) {
  if (s && s.dm && s.dm.uid === uid) return openServer(s.id, dmChan(s));
  const r = rosterOf(s, uid);
  return dmOpenWith(uid, { ek: r && r.ek, n: (r && r.name) || nameOf(s, uid) });
}
function dmClose(s) {
  const r = s.dm && s.dm.uid && peerOf(s.dm.uid);
  if (r) { r.dmc = nowMs(); socialSave(); }
  if (S.current === s.id) openHome(); else homeSoon();
}

// --- names, pictures, status
function peerName(uid) {
  const s = dmServerOf(uid), r = s && s.g && s.g.roster.get(uid);
  if (r && r.name) return r.name;
  const p = DM.social && DM.social.p[uid];
  if (p && p.n) return p.n;
  for (const sv of S.servers.values()) { const x = sv.g && sv.g.roster.get(uid); if (x && x.name) return x.name; }
  return "#" + String(uid || "").slice(0, 6);
}
// a server where uid has a picture (their DM first)
function serverWith(uid) {
  const s = dmServerOf(uid);
  if (s && avatarRef(s, uid)) return s;
  for (const sv of S.servers.values()) if (avatarRef(sv, uid)) return sv;
  return s;
}
function peerStatus(uid) {
  const s = dmServerOf(uid), m = s && s.members.find((x) => x.s === uid);
  if (!m || m.st === "invisible") return "offline";
  return m.st === "dnd" ? "dnd" : m.idle || m.st === "idle" ? "idle" : "online";
}
const ST_LABEL = { online: "Online", idle: "Idle", dnd: "Do not disturb", offline: "Offline" };
function peerAvatarEl(uid, cls = "avatar sm") {
  const st = peerStatus(uid);
  return mkEl("span", { class: "av-wrap" }, memberAvatar(peerName(uid), uid, cls, serverWith(uid)), mkEl("span", { class: "st-dot " + st, title: ST_LABEL[st] }));
}
function groupAvatarEl(s, cls = "avatar sm") {
  const av = mkEl("div", { class: cls, text: initials(s.name) });
  av.style.background = colorFor(s.id);
  return mkEl("span", { class: "av-wrap" }, av);
}
const groupMembers = (s) => (s.g ? [...s.g.roster.values()].filter((r) => !r.left && !s.g.bans.has(r.uid)) : []);
function dmTitle(s) { return s.dm.kind === "dm" ? peerName(s.dm.uid) : s.name; }
function dmIntro(s, h, p) {
  if (s.dm.kind === "dm") {
    h.textContent = "@" + peerName(s.dm.uid);
    p.textContent = `This is the beginning of your direct messages with ${peerName(s.dm.uid)}. Only the two of you have the key` + (s.dm.gate ? ", and the database takes posts here from nobody else." : ".");
  } else {
    h.textContent = s.name;
    p.textContent = `This is the beginning of the group ${s.name}. Only its members have the key.` + (s.g && s.g.prot ? " When someone is removed or leaves, the key changes." : "");
  }
}
const dmNotifyTitle = (s, msg, t) => (s.dm.kind === "dm" ? msg.n : `${msg.n} · ${s.name}`) + (t ? ` · 🧵 ${t.name}` : "");
function dmLast(s) {
  const ch = dmChan(s), rows = ch ? boxFor(s, ch).rows : [];
  for (let i = rows.length - 1; i >= 0; i--) if (!rows[i].deleted) return rows[i];
  return null;
}
function dmActivity(s) {
  const m = dmLast(s), r = s.dm.uid && peerOf(s.dm.uid), g = DM.social && DM.social.g[s.id];
  return Math.max(m ? Date.parse(m.at) || 0 : 0, r ? r.dmo : 0, g ? g.at : 0);
}
// the DM list: open 1-on-1 DMs (not blocked) and my groups, newest activity first
// a DM or group that shows in the DM list (not a blocked person, a closed DM or a left group)
function dmShown(s) {
  if (!s || !s.dm) return false;
  if (s.dm.kind === "dm") { const r = peerOf(s.dm.uid); return !!r && !r.blk && dmOpen(r); }
  return groupOn(DM.social && DM.social.g[s.id]);
}
function dmList() {
  const out = [];
  for (const s of S.servers.values()) if (dmShown(s)) out.push(s);
  return out.sort((a, b) => dmActivity(b) - dmActivity(a));
}

// --- the inbox
async function inboxIds(ek) {
  const raw = unb64u(ek);
  return { id: await hkdfHex(raw, "hive/inbox/server/v1"), room: await hkdfHex(raw, "hive/inbox/room/v1") };
}
// a row straight into public.messages (inboxes are never protected servers), expiring when the database can
async function inboxInsert(server, room, iv, ct) {
  const exp = nowMs() + INBOX_TTL;
  if (DEMO) return withExpiry(exp, async (x) => demoInsert(server, room, iv, ct, true, x));
  return withExpiry(exp, async (x) => {
    const row = { server, room, iv, ct };
    if (x != null) row.expires_at = new Date(x).toISOString();
    const { error } = await getSb().from("messages").insert(row);
    if (error) throw error;
  });
}
// one signed event to uid's inbox, sealed to their ECDH key ek
async function inboxSend(uid, ek, body) {
  if (!EK_RE.test(ek || "")) throw new Error("no key");
  const ids = await inboxIds(ek);
  const ev = await signEvent({ id: ids.id, lme: null }, ids.room, { ...body, to: uid });
  const eph = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  const epk = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey)));
  const sl = await seal(await wrapKeyFor(eph.privateKey, ek, uid, "inbox/" + ids.id), ids.room, ev);
  await inboxInsert(ids.id, ids.room, sl.iv, epk + "." + sl.ct);
}
async function inboxStart() {
  if (DM.inbox || !ID.ek) return;
  const ids = await inboxIds(ID.ek);
  const ctx = { id: ids.id, nonces: new Map(), verCache: new Map() };
  const h = {
    row: (row) => inboxQueue(row, true),
    presence() {}, typing() {}, ack() {},
    status: (st) => { if (st === "SUBSCRIBED") inboxCatchUp(); },
  };
  DM.inbox = { ...ids, ctx, conn: DEMO ? demoConn(ids.id, rand(9), h) : supabaseConn(ids.id, rand(9), h) };
}
function inboxQueue(row, live) {
  DM.inboxQ = DM.inboxQ.then(() => inboxRow(row, live)).catch((e) => console.error(e));
  return DM.inboxQ;
}
async function inboxCatchUp() {
  const ib = DM.inbox;
  if (!ib || ib.catching) return;
  ib.catching = true;
  try {
    let last = Number(store.get(INBOX_CUR)) || 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await ib.conn.history(ib.room, { afterId: last });
      for (const r of rows) { await inboxQueue(r, false); last = Math.max(last, Number(r.id)); }
      store.set(INBOX_CUR, String(last));
      if (rows.length < PAGE) break;
    }
  } catch (e) { console.error(e); }
  finally { ib.catching = false; }
}
async function inboxOpen(row) {
  const ib = DM.inbox;
  if (typeof row.ct !== "string" || typeof row.iv !== "string" || row.ct.indexOf(".") !== 87) return null;
  const epk = row.ct.slice(0, 87), ct = row.ct.slice(88);
  for (const priv of [ID.epriv, ...(ID.eprev || [])]) {
    if (!priv) continue;
    try { return await unseal(await wrapKeyFor(priv, epk, ID.uid, "inbox/" + ib.id), ib.room, row.iv, ct); } catch {}
  }
  return null;
}
async function inboxRow(row, live) {
  const ib = DM.inbox, id = String(row.id);
  if (!ib || row.room !== ib.room || DM.inboxSeen.has(id)) return;
  DM.inboxSeen.add(id);
  const p = await inboxOpen(row);
  if (!p || typeof p !== "object" || p.to !== ID.uid) return;
  const v = await verifyEvent(ib.ctx, row, p);
  if (!v.ok || v.uid === ID.uid) return;
  await socialEvent(v.uid, p, live);
}

// --- privacy (prefs.dmFrom, prefs.frFrom): checked here, on my side
function sharesServer(uid) {
  for (const s of S.servers.values()) {
    if (s.dm && s.dm.kind === "dm") continue;
    const r = s.g && s.g.roster.get(uid);
    if (r && !r.left && !s.g.bans.has(uid)) return true;
  }
  return false;
}
// friends of friends: the sender lists hashes of its friends' uids, salted with my uid (mfHashes); I
// compare with my own friends. I learn which of MY friends we share, nothing about the others.
const mfHash = async (to, uid) => b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("hive/mf|" + to + "|" + uid)))).slice(0, 16);
async function mfHashes(to) { return Promise.all(friendsList().slice(0, 200).map((r) => mfHash(to, r.uid))); }
async function mutualFriend(list) {
  if (!Array.isArray(list) || !list.length) return false;
  const have = new Set(list.slice(0, 200).map(String));
  for (const r of friendsList()) if (have.has(await mfHash(ID.uid, r.uid))) return true;
  return false;
}
function dmAllowed(uid) {
  const r = peerOf(uid);
  if (r && (r.st === "friend" || dmOpen(r))) return true;
  return prefs.dmFrom === "servers" && sharesServer(uid);
}
async function frAllowed(uid, p) {
  const f = prefs.frFrom;
  if (f === "everyone") return true;
  if (f === "servers") return sharesServer(uid);
  if (f === "fof") return await mutualFriend(p.mf);
  return false;
}

// --- what arrives in my inbox (live: just now, else history). at: the event's signed time
async function socialEvent(from, p, live) {
  if (!DM.social) return;
  const r = peerOf(from, true), at = Number(p.ts) || 0, name = clean(p.n, 30);
  if (EK_RE.test(p.ek || "") && at >= r.seen) { r.ek = p.ek; r.pk = String(p.pk || ""); r.seen = at; if (name) r.n = name; }
  else if (name && !r.n) r.n = name;
  const was = r.st;
  switch (p.k) {
    case "freq": {
      if (r.blk) { blockTell(from, r, live); break; }
      if (at <= r.at || !(await frAllowed(from, p))) break;
      r.at = at;
      if (was === "out" || was === "friend") { r.st = "friend"; inboxSend(from, r.ek, { k: "facc", n: S.name, ek: ID.ek }).catch((e) => console.error(e)); }
      else { r.st = "in"; r.note = clean(p.note, 200); r.via = p.via === "name" ? "name" : "server"; }
      if (live && r.st === "in") socialNotify(`${peerName(from)} sent you a friend request`, r.note || "Home → Friends → Pending", () => { openHome(); DM.tab = "pending"; homeDraw(); });
      if (live && r.st === "friend" && was !== "friend") toast(`You and ${peerName(from)} are friends now`);
      break;
    }
    case "facc": {
      if (r.blk || at <= r.at) break;
      if (was === "out") { r.st = "friend"; r.at = at; if (live) socialNotify(`${peerName(from)} accepted your friend request`, "", () => dmOpenWith(from)); }
      else if (was === "none" && r.at) { r.at = nowMs(); inboxSend(from, r.ek, { k: "fdrop" }).catch((e) => console.error(e)); } // crossed my cancel: tell them again
      break;
    }
    case "fdrop":
      if (at > r.at && was !== "none") { r.st = "none"; r.at = at; r.note = ""; }
      break;
    case "dm": {
      if (r.blk) { blockTell(from, r, live); break; }
      if (!EK_RE.test(p.ek || "") || !dmAllowed(from)) break;
      if (!r.sec) r.sec = await dmSecretFor(r, typeof p.rek === "string" ? p.rek : null);
      r.lis = true; // listening; it shows in the list with its first message (dmRowOk)
      break;
    }
    case "gdm": {
      if (r.blk) { blockTell(from, r, live); break; }
      if (!secretFrom(p.sec) || !(r.st === "friend" || dmAllowed(from))) break;
      const id = (await deriveServer(p.sec)).id, g = DM.social.g[id];
      if (g && g.at >= at) break;
      DM.social.g[id] = { sec: p.sec, n: clean(p.gn, 60), at, gone: g ? g.gone : 0 };
      if (groupOn(DM.social.g[id]) && !S.servers.has(id)) groupEnsure(id, DM.social.g[id], true).catch((e) => console.error(e));
      if (live) socialNotify(`${peerName(from)} added you to ${clean(p.gn, 60) || "a group"}`, "", () => openServer(id));
      break;
    }
    case "blk": { // they block me (blocking in the database): once per block, however often it arrives
      if (at <= r.bb) return;
      const was = blockedBy(r), asked = r.st === "out";
      r.bb = at; r.bbE = null;
      if (r.st !== "none") { r.st = "none"; r.at = Math.max(r.at, at); r.note = ""; }
      if (live && !was && blockedBy(r)) socialNotify(asked ? `${peerName(from)} blocked you: your friend request couldn't be sent` : `${peerName(from)} blocked you`, asked ? "" : "You can't send them messages or friend requests.");
      const s = dmServerOf(from);
      if (s) dmBlockEpoch(s, r).catch((e) => console.error(e));
      dmBlockRedraw(from);
      break;
    }
    case "unblk": {
      if (at <= r.ub) return;
      r.ub = at; r.bbE = null;
      if (r.blk && !tokOk(r.bt)) { r.bt = { o: rand(32), w: rand(32), m: rand(32), k: rand(32) }; dmDbBlock(r, true).catch((e) => console.error(e)); } // I block them too: my own lock now
      else if (r.blk) dmDbBlock(r, true).catch((e) => console.error(e));
      dmBlockRedraw(from);
      break;
    }
    default: return;
  }
  socialSave();
  socialApply();
}
function socialNotify(title, body, onclick) {
  toast(title);
  if (inDnd()) return;
  ding();
  if (!("Notification" in window) || Notification.permission !== "granted" || !away()) return;
  try {
    const n = new Notification(title, { body, tag: "hive-social", silent: true, icon: "icon-192.png" });
    n.onclick = () => { window.focus(); n.close(); if (onclick) onclick(); };
  } catch {}
}

// --- friend actions
// The friend actions resolve with what to say when it worked and throw (readable) when it didn't, for
// withFeedback (socialDo: a toast; a button: busy → done / the reason next to it)
async function friendAdd(uid, ek, name, via = "server") {
  if (!DM.social) throw new Error("not ready yet, try again in a moment");
  if (uid === ID.uid) throw new Error("that's you");
  const r = peerOf(uid, true);
  if (r.blk) throw new Error(`you blocked ${name || peerName(uid)}. Unblock them first`);
  if (blockedBy(r)) throw new Error(`${peerName(uid)} blocked you, so the request can't be sent`);
  if (r.st === "friend") return `You're already friends with ${peerName(uid)}`;
  if (r.st === "in") return friendAccept(uid);
  if (EK_RE.test(ek || "")) r.ek = ek;
  if (name && !r.n) r.n = clean(name, 30);
  if (!r.ek) throw new Error(`${peerName(uid)} needs to open a newer Hive first`);
  if (!(await ensureName())) throw quietError("set your name first");
  const was = { st: r.st, at: r.at, via: r.via };
  r.st = "out"; r.at = nowMs(); r.via = via;
  socialSave();
  try { await inboxSend(uid, r.ek, { k: "freq", n: S.name, ek: ID.ek, via, mf: await mfHashes(uid) }); }
  catch (e) { Object.assign(r, was); socialSave(); throw e; }
  return `Friend request sent to ${peerName(uid)}`;
}
const socialDo = (btn, fn, o = {}) => withFeedback(btn, fn, { busy: "Sending…", done: "Done", fail: "Didn't work", ...o });
async function friendAccept(uid) {
  const r = peerOf(uid);
  if (!r || r.st !== "in") return `You and ${peerName(uid)} are friends`;
  if (!(await ensureName())) throw quietError("set your name first");
  const was = r.at;
  r.st = "friend"; r.at = nowMs();
  socialSave();
  try { await inboxSend(uid, r.ek, { k: "facc", n: S.name, ek: ID.ek }); }
  catch (e) { r.st = "in"; r.at = was; socialSave(); throw e; }
  socialApply();
  return `You and ${peerName(uid)} are friends now`;
}
// decline an incoming request, cancel mine, or remove a friend (they hear about it, except a decline shows as nothing)
// decline an incoming request, cancel mine, or remove a friend. They hear about it (fdrop), so their side
// matches; a decline just makes my request disappear on their screen. Mine changes first: telling them is
// best effort (a request I cancelled while offline is answered with another fdrop if they accept it).
async function friendDrop(uid, why = "remove") {
  const r = peerOf(uid);
  if (!r || r.st === "none") return "";
  const go = async () => {
    r.st = "none"; r.at = nowMs(); r.note = "";
    socialSave(); socialApply();
    await inboxSend(uid, r.ek, { k: "fdrop" }).catch((e) => console.error(e));
    return why === "remove" ? `${peerName(uid)} is no longer your friend` : why === "cancel" ? "Request cancelled" : "Request ignored";
  };
  if (why !== "remove") return go();
  await confirmBox({ title: `Remove ${peerName(uid)}?`, text: "You stop being friends. Your direct messages stay.", ok: "Remove friend", run: go, fb: { busy: "Removing…", done: "Removed", fail: "Not removed" } });
  return "";
}
async function friendBlock(uid, name) {
  const r = peerOf(uid, true);
  if (!r || r.blk) return;
  await confirmBox({
    title: `Block ${name || peerName(uid)}?`, ok: "Block", fb: { busy: "Blocking…", done: "Blocked", fail: "Not blocked" },
    text: (await protAvailable())
      ? "They're told, and stop being your friend. The database stops taking anything in your direct messages, from them and from you, until you unblock them. Their friend requests and messages in groups are hidden, on all your devices (with a Hive account)."
      : "They're told, and stop being your friend. This Hive's database isn't set up for more (setup-servers.sql), so blocking only HIDES them: they could still add messages to your DM, you just never see them.",
    run: async () => {
      if (!r.n && name) r.n = clean(name, 30);
      const prev = { blk: r.blk, bat: r.bat, bt: r.bt };
      if (!tokOk(r.bt)) r.bt = { o: rand(32), w: rand(32), m: rand(32), k: rand(32) }; // kept first: a retry (or another device) uses the same
      r.blk = true; r.bat = nowMs();
      socialSave();
      let db;
      try { db = await dmDbBlock(r, true); } catch (e) { Object.assign(r, prev); socialSave(); throw e; }
      if (!db) r.bt = null; // only hidden
      if (r.st !== "none") { r.st = "none"; r.at = nowMs(); }
      socialSave(); socialApply();
      groupReload(uid);
      if (r.ek) inboxSend(uid, r.ek, { k: "blk", n: S.name }).catch((e) => console.error(e));
      return db ? "Blocked" : "Blocked (only hidden)";
    },
  });
}
async function friendUnblock(uid) {
  const r = peerOf(uid);
  if (!r || !r.blk) return "";
  await dmDbBlock(r, false); // our DM's own tokens again (throws: still blocked, try again)
  r.blk = false; r.bat = nowMs(); r.bt = null;
  socialSave(); socialApply();
  groupReload(uid);
  if (r.ek) inboxSend(uid, r.ek, { k: "unblk", n: S.name }).catch((e) => console.error(e));
  return `${peerName(uid)} is unblocked`;
}
// the friend part of a menu about someone (member menu, profile card, DM menu)
function friendItems(uid, name, ek) {
  const r = peerOf(uid), st = r ? r.st : "none", blk = !!(r && r.blk);
  return [
    !blk && st === "none" && { label: "Add friend", icon: "➕", run: () => socialDo(null, () => friendAdd(uid, ek || (r && r.ek), name, "server"), { done: "Friend request sent", fail: "Request not sent" }) },
    !blk && st === "out" && { label: "Cancel friend request", icon: "✕", run: () => socialDo(null, () => friendDrop(uid, "cancel"), { fail: "Not cancelled" }) },
    !blk && st === "in" && { label: "Accept friend request", icon: "✓", run: () => socialDo(null, () => friendAccept(uid), { fail: "Not accepted" }) },
    !blk && st === "in" && { label: "Ignore friend request", icon: "✕", run: () => socialDo(null, () => friendDrop(uid, "decline")) },
    !blk && st === "friend" && { label: "Remove friend", icon: "➖", danger: true, run: () => friendDrop(uid, "remove") },
    blk ? { label: "Unblock", icon: "↺", run: () => socialDo(null, () => friendUnblock(uid)) } : { label: "Block", icon: "⛔", danger: true, run: () => friendBlock(uid, name) },
  ].filter(Boolean);
}
// memberMenu's hook
function socialMemberItems(s, uid, name) {
  if (!DM.social || !UID_RE.test(uid || "") || uid === s.me) return [];
  const r = rosterOf(s, uid);
  return ["-", { label: "Message", icon: "💬", run: () => dmOpenFrom(s, uid) }, ...friendItems(uid, name, r && r.ek)];
}
// the profile card's friend button
function friendCardBtn(s, uid, close) {
  const r = peerOf(uid), st = r ? r.st : "none";
  if (!DM.social || uid === s.me) return null;
  const btn = (text, fn, o) => mkEl("button", { type: "button", text, onclick: (e) => socialDo(e.currentTarget, fn, o) });
  if (r && r.blk) return btn("Unblock", () => friendUnblock(uid), { busy: "Unblocking…", done: "Unblocked" });
  if (st === "friend") return mkEl("button", { type: "button", class: "ghost", text: "✓ Friends", disabled: true, title: "You're friends" });
  if (st === "out") return mkEl("button", { type: "button", text: "Request sent", disabled: true });
  if (st === "in") return btn("Accept friend", () => friendAccept(uid), { busy: "Accepting…", done: "Friends", fail: "Not accepted" });
  const ro = rosterOf(s, uid);
  return btn("Add friend", () => friendAdd(uid, ro && ro.ek, (ro && ro.name) || nameOf(s, uid), "server"), { done: "Request sent", fail: "Not sent" });
}

// --- the username directory (setup-friends.sql)
const dirMissing = (e) => !!e && (["PGRST202", "42883", "42P01"].includes(e.code) || /could not find the function|hive_dir_/i.test(e.message || ""));
async function friendRpc(fn, args) {
  try {
    const r = DEMO ? await demoFriendRpc(fn, args) : await accountRpc(fn, args);
    DM.dirSql = true;
    return r;
  } catch (e) {
    if (dirMissing(e)) { DM.dirSql = false; throw Object.assign(new Error("Server setup needed: setup-friends.sql hasn't been run on this Hive's database yet. You can still add people from a server you share."), { code: "setup" }); }
    throw e;
  }
}
// my card, while this device uses my account's identity. Only when something in it changed.
async function dirPublish(force = false) {
  if (!account.token || !idVault.key || !ID.ek || DM.dirSql === false) return;
  const id = store.json("hive-identity", null);
  if (!id || id.acct !== account.user) return;
  const open = prefs.frFrom === "everyone" || prefs.frFrom === "fof";
  const want = [account.user, ID.uid, ID.ek, open].join("|");
  if (!force && store.get(DIR_PUB) === want) return;
  const body = { v: 1, u: account.user, uid: ID.uid, pk: ID.pk, ek: ID.ek, ts: nowMs() };
  const sig = await crypto.subtle.sign(ECDSA_SIG, ID.priv, enc.encode(canon(body) + "|hive/dir/v1"));
  await friendRpc("hive_dir_publish", { p_token: account.token, p_card: { ...body, sig: b64u(new Uint8Array(sig)) }, p_open: open });
  store.set(DIR_PUB, want);
}
// a card from the directory: signed by the key it names, for the username asked about
async function dirCheck(card, user) {
  if (!card || typeof card !== "object" || card.v !== 1 || card.u !== user || !UID_RE.test(card.uid || "") || !EK_RE.test(card.ek || "") || typeof card.sig !== "string") throw new Error("The directory gave back something odd. Try again later.");
  const k = await importPk(card.pk);
  if (!k || k.uid !== card.uid) throw new Error("The directory entry doesn't match its key.");
  const { sig, ...body } = card;
  let ok = false;
  try { ok = await crypto.subtle.verify(ECDSA_SIG, k.key, unb64u(sig), enc.encode(canon(body) + "|hive/dir/v1")); } catch {}
  if (!ok) throw new Error("The directory entry's signature doesn't check out.");
  return card;
}
async function friendByName(raw) {
  const user = String(raw || "").trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_.-]{3,24}$/.test(user)) throw new Error("Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore.");
  if (!account.token) throw Object.assign(new Error("Adding friends by username needs a Hive account: sign in first. You can always add people from a server you share (click their name)."), { code: "signin" });
  if (user === account.user) throw new Error("That's your own username.");
  await dirPublish().catch(() => {}); // so they can find me back
  const found = await friendRpc("hive_dir_lookup", { p_token: account.token, p_username: user });
  if (found == null) throw new Error("Nobody with that username takes friend requests by username. Check the spelling, or add them from a server you share.");
  const card = await dirCheck(found, user);
  if (card.uid === ID.uid) throw new Error("That's you (this device uses that account's identity).");
  const r = peerOf(card.uid, true);
  if (!r.n) r.n = user;
  await friendAdd(card.uid, card.ek, user, "name");
  return peerOf(card.uid);
}
// demo stand-in for setup-friends.sql (localStorage "hive-demo-dir", the demo accounts for sessions);
// localStorage["hive-demo-nofriends"] = "1" acts as if the file wasn't run
async function demoFriendRpc(fn, a) {
  await sleep(60);
  if (localStorage.getItem("hive-demo-nofriends")) { const e = new Error("Could not find the function public." + fn); e.code = "PGRST202"; throw e; }
  const acc = store.json("hive-demo-accounts", null) || {}, users = acc.users || {}, sessions = acc.sessions || {};
  const db = store.json("hive-demo-dir", null) || {};
  db.dir ||= {}; db.look ||= {};
  const raise = (m, code) => { const e = new Error(m); e.code = code || "P0001"; throw e; };
  const need = async () => {
    const t = a.p_token;
    const s = typeof t === "string" && /^[0-9a-f]{64}$/.test(t) ? sessions[hex(await crypto.subtle.digest("SHA-256", enc.encode(t)))] : null;
    if (!s || s.exp < Date.now() || !users[s.u]) raise("You are signed out. Please sign in again.", "28000");
    return s.u;
  };
  const save = () => store.set("hive-demo-dir", JSON.stringify(db));
  switch (fn) {
    case "hive_dir_publish": {
      const n = await need(), c = a.p_card;
      if (!c || typeof c !== "object" || Array.isArray(c) || JSON.stringify(c).length > 2048) raise("Bad directory card.");
      if (c.u !== n || !UID_RE.test(c.uid || "") || !EK_RE.test(c.ek || "") || typeof c.pk !== "string" || c.pk.length !== 87 || typeof c.sig !== "string") raise("Bad directory card.");
      db.dir[n] = { card: c, open: a.p_open === true, at: Date.now() }; save();
      return { ok: true };
    }
    case "hive_dir_unpublish": { const n = await need(); delete db.dir[n]; save(); return { ok: true }; }
    case "hive_dir_lookup": {
      const n = await need(), now = Date.now();
      const l = (db.look[n] || []).filter((t) => t > now - 86400e3);
      if (l.filter((t) => t > now - 600000).length >= 30 || l.length >= 200) raise("Too many username lookups. Wait a few minutes and try again.");
      l.push(now); db.look[n] = l; save();
      const want = String(a.p_username || "").trim().toLowerCase(), d = db.dir[want];
      if (!d || !d.open || !users[want]) return null;
      return d.card;
    }
  }
  raise("Could not find the function public." + fn, "PGRST202");
}

// --- group DMs
async function groupCreate(uids, name) {
  if (!(await ensureName())) throw quietError("set your name first");
  const people = uids.map((u) => peerOf(u)).filter((r) => r && r.st === "friend" && !r.blk && r.ek).slice(0, DM_GROUP_MAX - 1);
  if (!people.length) throw new Error("pick at least one friend");
  const label = clean(name, 60) || clean([S.name, ...people.map((r) => peerName(r.uid))].join(", "), 60);
  const secret = rand(32), d = await deriveServer(secret), prot = await protAvailable();
  let keys = null, s = null;
  try {
    if (prot) {
      keys = { k: {}, m: { 0: rand(32) }, o: rand(32) };
      await serverRpc("hive_server_register", {
        p_proof: d.proof, p_epoch: 0, p_write_hash: await sha256hex(d.wt0), p_manage_hash: await sha256hex(keys.m[0]),
        p_owner_hash: await sha256hex(keys.o), p_knock_room: d.knockRoom, p_knock_hash: await sha256hex(d.knockToken),
      });
      store.set("hive-keys-" + d.id, JSON.stringify(keys));
      PROT.creating.add(d.id);
    }
    DM.social.g[d.id] = { sec: secret, n: label, at: nowMs(), gone: 0 };
    socialSave();
    s = await addServer(secret, label, Date.now(), { dm: { kind: "group" } });
    await sendMeta(s, { k: "genesis", name: label });
    if (prot) await postKeyRows(s, 0, [{ u: s.me, ek: ID.ek, x: { e: 0, m: keys.m[0], o: keys.o } }], { k: "protect", pid: s.pid });
  } finally { PROT.creating.delete(d.id); if (s) s.preProt = false; }
  await sendMeta(s, { k: "channel", id: rand(12), name: "chat" });
  await rosterSync(s);
  const missed = [];
  for (const r of people) await groupInvite(s, r).catch((e) => { console.error(e); missed.push(peerName(r.uid)); });
  await openServer(s.id);
  return missed.length ? `Group made, but ${missed.join(", ")} couldn't be added yet`
    : prot ? "Group made" : "Group made (setup-servers.sql isn't run: removing someone can't lock them out)";
}
// the current key for them (after a key change), then the secret through their inbox
async function groupInvite(s, r) {
  if (s.g.prot && s.g.epoch > 0) await grantMember(s, r.uid, r.ek, false);
  await inboxSend(r.uid, r.ek, { k: "gdm", n: S.name, ek: ID.ek, sec: s.secret, gn: s.name });
}
function groupEnsure(id, g, fresh = false) {
  if (S.servers.has(id)) return Promise.resolve(S.servers.get(id));
  if (DM.loading.has(id)) return DM.loading.get(id);
  const job = (async () => {
    if (fresh) joiningNow.add(g.sec); // let in again after a kick: selfRemoved waits for my new roster entry
    let s;
    try { s = await addServer(g.sec, g.n || "Group", Date.now(), { dm: { kind: "group" } }); }
    finally { if (fresh) joiningNow.delete(g.sec); }
    await dmLoad(s);
    return s;
  })().finally(() => DM.loading.delete(id));
  DM.loading.set(id, job);
  return job;
}
// a group's history again (after a block or unblock: rows are filtered as they come in)
function groupReload(uid) {
  for (const s of S.servers.values()) {
    if (!s.dm || s.dm.kind !== "group" || !s.g || !s.g.roster.has(uid)) continue;
    const ch = dmChan(s);
    if (!ch) continue;
    s.msgs.delete(ch);
    dmLoad(s).then(() => { if (S.current === s.id) renderLog(); }).catch((e) => console.error(e));
  }
}
async function groupAddFlow(s) {
  if (!isOwner(s)) return toast("Only the group's owner can add people");
  const inside = new Set(groupMembers(s).map((r) => r.uid));
  const room = DM_GROUP_MAX - inside.size;
  if (room <= 0) return toast(`A group has at most ${DM_GROUP_MAX} people`);
  await pickFriendsDialog({ title: `Add people to ${s.name}`, ok: "Add", max: room, exclude: inside, fb: { busy: "Adding…", done: "Added", fail: "Not added" }, run: async (res) => {
    for (const uid of res.uids) { const r = peerOf(uid); if (r && r.ek) await groupInvite(s, r); }
    return res.uids.length === 1 ? `${peerName(res.uids[0])} was added` : `${res.uids.length} people were added`;
  } });
}
async function groupRemove(s, uid) {
  const n = nameOf(s, uid);
  await confirmBox({
    title: `Remove ${n} from ${s.name}?`, ok: "Remove", fb: { busy: "Removing…", done: "Removed", fail: "Not removed" },
    text: s.g.prot ? "The group gets a new key: they can't read or post anything new." : "setup-servers.sql isn't run here, so they keep the key: only honest apps stop showing them.",
    run: async () => { await sendGov(s, { k: "kick", uid }); if (s.g.prot) await rotateKey(s); },
  });
}
async function groupLeave(s) {
  await confirmBox({
    title: `Leave ${s.name}?`, text: "You only get back in when its owner adds you again.", ok: "Leave group", fb: { busy: "Leaving…", done: "Left", fail: "Not left" },
    run: async () => {
      const others = groupMembers(s).filter((r) => r.uid !== s.me);
      if (isOwner(s) && others.length) { // the group goes on: the member who joined first owns it
        const to = others.sort((a, b) => String(a.joined).localeCompare(String(b.joined)))[0].uid;
        if (s.g.prot) await protTransfer(s, to);
        await sendGov(s, { k: "owner", uid: to });
      }
      s.rosterBusy = true; // rosterSync must not join me again before I'm gone
      try { await sendMeta(s, { k: "leave" }); } catch (e) { s.rosterBusy = false; throw e; }
      setTimeout(() => leaveServer(s), 650); // after the dialog showed it worked
    },
  });
}
async function groupRename(s) {
  await ask({ title: "Rename group", value: s.name, ok: "Save", max: 60, fb: { busy: "Saving…", done: "Renamed", fail: "Not renamed" },
    run: async (v) => { const n = clean(v, 60); if (n && n !== s.name) await sendGov(s, { k: "rename-server", name: n }); } });
}
// govChanged's hook: the list and the header follow names; the owner changes the key after someone left
function dmGovChanged(s) {
  if (s.dm.kind === "dm") { const n = peerName(s.dm.uid); if (s.name !== n) s.name = n; }
  else if (groupLeftWithKey(s) && !s.leaveRot) {
    // a moment later and only if still needed: the owner's other devices see the same leave (one wins
    // in the database, the others are refused and pick up its key event)
    s.leaveRot = setTimeout(() => {
      s.leaveRot = 0;
      if (groupLeftWithKey(s)) rotateKey(s).catch((e) => console.warn("group key change after a leave:", e.message));
    }, 400 + Math.random() * 3000);
  }
  homeSoon();
}
// a group I own where someone left on their own but still has the current key
function groupLeftWithKey(s) {
  const g = s.g;
  if (!g || !g.prot || !isOwner(s) || s.rotating || !s.ready || s.gone || !hasKey(s, g.epoch)) return false;
  return [...g.roster.values()].some((r) => r.left && !r.kicked && r.uid !== s.me && !g.moved.has(r.uid) && (g.access.get(r.uid) ?? -1) >= g.epoch);
}
// pick friends (at most max, not the excluded); run(res) does the work with the OK button's feedback
function pickFriendsDialog({ title, ok, max, exclude = new Set(), name = false, run, fb = {} }) {
  return new Promise((done) => {
    const dlg = cfDialog("dlgPickFriends");
    dlg.classList.add("pf-dlg");
    const list = friendsList().filter((r) => !exclude.has(r.uid)).sort((a, b) => peerName(a.uid).localeCompare(peerName(b.uid)));
    const chosen = new Set();
    const nameIn = name ? mkEl("input", { class: "pf-name", placeholder: "Group name (optional)", maxlength: "60", "aria-label": "Group name" }) : null;
    const okBtn = mkEl("button", { type: "button", class: "primary", text: ok, disabled: true });
    const count = mkEl("span", { class: "muted pf-count", text: `0 / ${max}` });
    const ul = mkEl("ul", { class: "pf-list" });
    for (const r of list) {
      const cb = mkEl("input", { type: "checkbox" });
      cb.onchange = () => {
        if (cb.checked && chosen.size >= max) { cb.checked = false; return toast(`At most ${max}`); }
        if (cb.checked) chosen.add(r.uid); else chosen.delete(r.uid);
        okBtn.disabled = !chosen.size; count.textContent = `${chosen.size} / ${max}`;
      };
      ul.append(mkEl("li", {}, mkEl("label", { class: "pf-row" }, cb, peerAvatarEl(r.uid), mkEl("span", { class: "pf-n", text: peerName(r.uid) }))));
    }
    let res = null;
    okBtn.onclick = async () => {
      const want = { uids: [...chosen], name: nameIn ? clean(nameIn.value, 60) : "" };
      if (await withFeedback(okBtn, () => run(want), fb)) { res = want; setTimeout(() => { if (dlg.open) dlg.close(); }, 600); }
    };
    dlg.onclose = () => done(res);
    dlg.append(mkEl("h3", { text: title }), nameIn,
      list.length ? ul : mkEl("p", { class: "muted", text: "No friends to pick yet. Add friends first (Home → Friends → Add friend)." }),
      mkEl("div", { class: "row end" }, count, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => dlg.close() }), okBtn));
    dlg.showModal();
    emojify(dlg);
  });
}
async function groupCreateFlow() {
  await pickFriendsDialog({ title: "New group DM", ok: "Create group", max: DM_GROUP_MAX - 1, name: true, run: (res) => groupCreate(res.uids, res.name), fb: { busy: "Creating…", done: "Created", fail: "Not created" } });
}

// --- Home: the button on the rail, the DM list, the friends page, the DM header
function openHome() {
  stashDraft("main");
  setCompose(null);
  if (curThread()) closeThread();
  S.home = true; S.current = null;
  store.set("hive-last", "home");
  clearHash();
  renderAll();
}
function homeSoon() {
  clearTimeout(DM.timer);
  DM.timer = setTimeout(() => {
    homeRailBtn();
    if (!S.home) return;
    renderSide();
    const s = cur();
    if (!s) homeDraw(); else if (s.dm) dmHeadText(s);
  }, 60);
}
const dmUnreadTotal = () => { let n = 0; for (const s of S.servers.values()) if (dmShown(s)) n += unreadOf(s); return n; };
// renderRail's hook
function homeRailBtn() {
  const b = $("homeBtn");
  if (!b) return;
  b.classList.toggle("active", !!S.home);
  for (const x of b.querySelectorAll(".pip, .badge")) x.remove();
  const n = dmUnreadTotal() + pendingIn().length;
  if (S.home || n) b.prepend(mkEl("span", { class: "pip" }));
  if (n) b.append(mkEl("span", { class: "badge", text: n > 99 ? "99+" : String(n) }));
  b.title = "Direct messages and friends" + (n ? ` (${n} new)` : "");
  dmBubbles();
}
// --- unread DMs as bubbles under the Home button (like Discord): one click opens the conversation.
// Only DMs in the DM list (so never a blocked person or a closed DM) with unread messages, newest first.
// Muted ones only with an @mention. At most DMB_MAX, then a "+N" bubble that opens Home.
const DMB_MAX = 5;
function dmBubbleList() {
  return dmList().filter((s) => {
    if (!unreadOf(s)) return false;
    const ch = dmChan(s);
    const quiet = muted.server(s.id) || (ch && muted.channel(ch));
    return !quiet || (ch && mentionsOf(s, ch) > 0);
  });
}
const groupIcon = (s) => (s.g && s.g.profile && s.g.profile.icon) || null;
function dmBubbleAvatar(s) {
  if (s.dm.kind === "dm") return memberAvatar(peerName(s.dm.uid), s.dm.uid, "avatar dmb-av", serverWith(s.dm.uid));
  const av = mkEl("div", { class: "avatar dmb-av", text: initials(s.name) });
  av.style.background = colorFor(s.id);
  if (groupIcon(s)) paintImg(av, s, groupIcon(s));
  return av;
}
// what the bubble's picture is drawn from: a new one when the name or picture changes
function dmBubbleKey(s) {
  if (s.dm.kind !== "dm") return s.name + "|" + JSON.stringify(groupIcon(s) || "");
  const sv = serverWith(s.dm.uid);
  return peerName(s.dm.uid) + "|" + JSON.stringify((sv && avatarRef(sv, s.dm.uid)) || "");
}
// renderRail's hook (through homeRailBtn): redraws the bubbles in place. Bubbles that stay keep their
// element (no flicker, no picture reload); gone ones shrink away (dmBubbleOut).
function dmBubbles() {
  const home = $("homeBtn");
  if (!home) return;
  let box = $("dmBubbles");
  if (!box) { box = mkEl("div", { id: "dmBubbles", class: "dm-bubbles", role: "group", "aria-label": "Unread direct messages" }); home.after(box); }
  const all = dmBubbleList(), show = all.slice(0, DMB_MAX), more = all.length - show.length;
  const old = new Map([...box.children].filter((el) => !el.classList.contains("dmb-out")).map((el) => [el.dataset.dm || "+", el]));
  const want = [];
  for (const s of show) {
    const n = unreadOf(s), name = dmTitle(s), key = dmBubbleKey(s);
    let b = old.get(s.id);
    old.delete(s.id);
    if (!b) {
      b = mkEl("button", { type: "button", class: "rail-btn dm-bubble dmb-in", "data-dm": s.id });
      b.onclick = () => { openServer(s.id, dmChan(s)); $("app").classList.remove("show-side"); };
      b.addEventListener("animationend", () => b.classList.remove("dmb-in"), { once: true });
    }
    if (b.dataset.k !== key) {
      b.dataset.k = key;
      for (const x of b.querySelectorAll(".dmb-av")) x.remove();
      b.prepend(dmBubbleAvatar(s));
    }
    b.title = name;
    b.setAttribute("aria-label", `${name}, ${n} unread message${n === 1 ? "" : "s"}`);
    let bd = b.querySelector(".badge");
    if (!bd) { bd = mkEl("span", { class: "badge" }); b.append(bd); }
    bd.textContent = n > 99 ? "99+" : String(n);
    want.push(b);
  }
  if (more > 0) {
    let b = old.get("+");
    old.delete("+");
    if (!b) {
      b = mkEl("button", { type: "button", class: "rail-btn dm-bubble dmb-more dmb-in", onclick: () => { openHome(); $("app").classList.remove("show-side"); } });
      b.addEventListener("animationend", () => b.classList.remove("dmb-in"), { once: true });
    }
    b.textContent = "+" + more;
    b.title = `${more} more conversation${more === 1 ? "" : "s"} with new messages`;
    b.setAttribute("aria-label", b.title);
    want.push(b);
  }
  for (const b of old.values()) dmBubbleOut(b);
  // in order; bubbles on their way out stay where they were until they're gone
  let at = box.firstElementChild;
  for (const b of want) {
    while (at && at !== b && at.classList.contains("dmb-out")) at = at.nextElementSibling;
    if (at === b) at = at.nextElementSibling; else box.insertBefore(b, at);
  }
  box.hidden = !box.children.length;
}
function dmBubbleOut(b) {
  b.classList.remove("dmb-in");
  b.classList.add("dmb-out");
  b.disabled = true; b.removeAttribute("data-dm"); b.tabIndex = -1;
  let done = false;
  const gone = () => { if (done) return; done = true; b.remove(); const box = $("dmBubbles"); if (box) box.hidden = !box.children.length; };
  b.addEventListener("animationend", (e) => { if (e.target === b) gone(); });
  setTimeout(gone, 600); // no animation ran (hidden tab, animations off)
}
function dmMarkRead(s) {
  const ch = dmChan(s);
  if (ch) markSeen(s, ch); // the read marker: a reload doesn't count them again (dmLoad)
  markRead(s);
  homeSoon();
}
// right-click / long-press on a bubble (homeContextAt)
function dmBubbleMenu(s, x, y) {
  const one = s.dm.kind === "dm", quiet = muted.server(s.id);
  openMenu(x, y, [
    { title: dmTitle(s) },
    { label: "Mark as read", icon: "✓", run: () => dmMarkRead(s) },
    { label: quiet ? "Unmute" : "Mute", icon: quiet ? "🔔" : "🔕", run: () => { setLevel("s", s.id, quiet ? "all" : "none"); toast(`${dmTitle(s)}: ${quiet ? "unmuted" : "muted"}`); } },
    "-",
    one ? { label: "Close conversation", icon: "✕", run: () => dmClose(s) } : { label: "Leave group", icon: "⎋", danger: true, run: () => groupLeave(s) },
    { label: "More…", icon: "⋯", run: () => dmMenu(s, x, y) },
  ]);
}
// renderSide's hook: the DM list instead of channels while Home is open
function homeSide() {
  const lbl = $("sideLabel");
  if (!S.home) {
    if (lbl && lbl.textContent !== "Channels") { lbl.textContent = "Channels"; $("addChannel").title = "New channel"; $("addChannel").setAttribute("aria-label", "New channel"); }
    return false;
  }
  $("serverName").textContent = "Direct messages";
  $("serverMenu").disabled = false;
  renderServerBanner(null);
  if (lbl) lbl.textContent = "Direct messages";
  const add = $("addChannel");
  add.hidden = false; add.title = "New group DM"; add.setAttribute("aria-label", "New group DM");
  const ul = $("channelList");
  if (sideDrag) return true;
  ul.textContent = "";
  const inN = pendingIn().length;
  ul.append(mkEl("li", { class: "home-fr" + (!S.current ? " active" : ""), "data-home": "friends", onclick: () => { openHome(); $("app").classList.remove("show-side"); } },
    mkEl("span", { class: "hash", text: "👥" }), mkEl("span", { class: "name", text: "Friends" }), inN ? mkEl("span", { class: "badge", text: String(inN), title: `${inN} friend request${inN === 1 ? "" : "s"}` }) : null));
  const list = dmList();
  for (const s of list) ul.append(dmRow(s));
  if (!list.length) ul.append(mkEl("li", { class: "dm-empty", text: "No conversations yet. Message a friend, or anyone in your servers: click their name." }));
  emojify(ul);
  return true;
}
function dmRow(s) {
  const unread = unreadOf(s), last = dmLast(s);
  const li = mkEl("li", { class: ["dm-row", S.current === s.id ? "active" : "", unread ? "unread" : "", muted.server(s.id) ? "muted-ch" : ""].join(" ").trim(), "data-dm": s.id });
  const prev = last ? (last.s === s.me ? "You: " : s.dm.kind === "group" ? dispName(s, last.s, last.n) + ": " : "") + snippet(last, 60) : s.dm.kind === "group" ? `${groupMembers(s).length} members` : "";
  li.append(s.dm.kind === "dm" ? peerAvatarEl(s.dm.uid) : groupAvatarEl(s),
    mkEl("div", { class: "dm-text" }, mkEl("div", { class: "dm-name", text: dmTitle(s) }), prev ? mkEl("div", { class: "dm-prev", text: prev }) : null));
  if (unread) li.append(mkEl("span", { class: "badge", text: unread > 99 ? "99+" : String(unread) }));
  if (s.dm.kind === "dm") li.append(mkEl("button", { type: "button", class: "icon-btn dm-x", text: "✕", title: "Close this conversation", "aria-label": "Close conversation", onclick: (e) => { e.stopPropagation(); dmClose(s); } }));
  li.onclick = () => { openServer(s.id); $("app").classList.remove("show-side"); };
  return li;
}
// contextAt's hook (right-click on the DM list, the side head while Home is open)
function homeContextAt(target, x, y) {
  const bub = target.closest(".dm-bubble[data-dm]"); // an unread-DM bubble on the rail
  if (bub) { const s = S.servers.get(bub.dataset.dm); if (s && s.dm) dmBubbleMenu(s, x, y); return true; }
  if (!S.home) return false;
  const li = target.closest(".channel-list li");
  if (li && li.dataset.dm) { const s = S.servers.get(li.dataset.dm); if (s) dmMenu(s, x, y); return true; }
  if (target.closest(".channel-list") || target.closest(".server-title")) { homeMenu(x, y); return true; }
  return false;
}
function homeMenu(x, y) {
  openMenu(x, y, [
    { title: "Direct messages" },
    { label: "Add friend", icon: "➕", run: () => { openHome(); DM.tab = "add"; homeDraw(); } },
    { label: "New group DM…", icon: "👥", run: groupCreateFlow },
    { label: "Privacy: who can message you…", icon: "🔒", run: () => openUserSettings("privacy") },
  ]);
}
function dmMenu(s, x, y) {
  const ch = dmChan(s), one = s.dm.kind === "dm", ttl = ch ? chanTtl(s, ch) : 0;
  const items = [{ title: dmTitle(s) }];
  if (one) {
    const r = peerOf(s.dm.uid), ro = rosterOf(s, s.dm.uid);
    items.push({ label: "View profile", icon: "👤", run: () => openProfile(s, s.dm.uid, peerName(s.dm.uid)) });
    items.push(...friendItems(s.dm.uid, peerName(s.dm.uid), (ro && ro.ek) || (r && r.ek)));
  } else {
    if (isOwner(s)) items.push({ label: "Rename group…", icon: "✎", run: () => groupRename(s) }, { label: "Add people…", icon: "➕", run: () => groupAddFlow(s) });
    const others = groupMembers(s).filter((r) => r.uid !== s.me);
    if (isOwner(s) && others.length) items.push({ label: "Remove someone…", icon: "👢", run: () => openMenu(x, y, [{ title: "Remove from " + s.name }, ...others.map((r) => ({ label: r.name, icon: "👢", danger: true, run: () => groupRemove(s, r.uid) }))]) });
  }
  items.push("-", levelMenuItem("s", s, s.id, x, y));
  if (ch && (one || iCan(s, P.MANAGE_CHANNELS, ch))) items.push({ label: `Disappearing messages: ${ttl ? fmtTtl(ttl) : "off"}…`, icon: "⏱", run: () => dmTtlMenu(s, x, y) });
  if (canManageServer(s, s.me)) {
    items.push({ label: `Message receipts: ${RECEIPTS[receiptsMode(s)]}${s.vo ? " (view-once)" : ""}…`, icon: "✓", run: () => receiptsMenu(s, x, y) });
    items.push({ label: s.vo ? "Turn off view-once mode" : "Turn on view-once mode", icon: "👁", run: () => dmViewOnce(s, !s.vo) });
  }
  items.push("-", one ? { label: "Close conversation", icon: "✕", run: () => dmClose(s) } : { label: "Leave group", icon: "⎋", danger: true, run: () => groupLeave(s) });
  openMenu(x, y, items.filter(Boolean));
}
function dmTtlMenu(s, x, y) {
  const ch = dmChan(s), now = chanTtl(s, ch);
  openMenu(x, y, [{ title: "Disappearing messages" }, ...ttlMenuSteps(now).map((v) => ({ label: (v === now ? "✓ " : "   ") + (v ? fmtTtl(v) : "Off"), icon: "⏱", run: () => {
    if (v === now) return;
    withFeedback(null, () => sendGov(s, { k: "channel-settings", id: ch, ttl: v }), { done: v ? `New messages disappear after ${fmtTtl(v)}` : "Disappearing messages are off", fail: "Not changed" });
  } }))]);
}
function dmViewOnce(s, on) {
  return withFeedback(null, () => sendGov(s, on ? { k: "server-setting", key: "viewonce", value: "on", grace: VO_DEF.grace, max: VO_DEF.max } : { k: "server-setting", key: "viewonce", value: "off" }),
    { done: on ? "View-once mode is on: messages disappear once they're seen" : "View-once mode is off for new messages", fail: "Not changed" });
}
// renderHead's hook: Home's header, the friends page or a DM's name; restores the server look outside Home
function homeHead(s, c) {
  const page = $("homePage"), app = $("app"), btn = $("dmMenuBtn");
  if ($("dmBlockBanner") && !(s && s.dm)) $("dmBlockBanner").hidden = true;
  const friends = !!S.home && !s;
  if (page) page.hidden = !friends;
  const one = !!(s && s.dm && s.dm.kind === "dm"); // a 1-on-1 DM: no member list (the ⋯ menu has the profile)
  const noMem = friends || one || store.get("hive-members") === "0";
  if (app.classList.contains("no-members") !== noMem) { app.classList.toggle("no-members", noMem); applyPaneWidths(); }
  if (btn) btn.hidden = !(s && s.dm);
  if (!S.home) return;
  $("invite").hidden = true;
  if (friends) {
    $("chanIcon").textContent = "👥"; $("chanName").textContent = "Friends";
    $("chanTopic").textContent = ""; $("chanTopic").title = "";
    for (const id of ["welcome", "log", "composer", "toggleMembers", "threadsBtn", "searchBtn", "pinsBtn", "plainBanner", "claimBanner", "jump"]) { const el = $(id); if (el) el.hidden = true; }
    homeDraw();
    return;
  }
  if (!s.dm) return;
  dmHeadText(s);
  const note = dmBlockNote(s); // blocking in the database
  let nb = $("dmBlockBanner");
  if (!nb) { nb = mkEl("div", { id: "dmBlockBanner", class: "banner prot", hidden: true, role: "status" }); $("claimBanner").after(nb); }
  nb.hidden = !note; nb.textContent = note ? "⛔ " + note : "";
  $("toggleMembers").hidden = one;
  if (one) $("threadsBtn").hidden = true; // room for the name on phones (threads still open from a message)
  const ta = $("text");
  if (c && !ta.disabled) ta.placeholder = s.dm.kind === "dm" ? `Message @${dmTitle(s)}` : `Message ${s.name}`;
}
function dmHeadText(s) {
  $("chanIcon").textContent = s.dm.kind === "dm" ? "@" : "👥";
  $("chanName").textContent = dmTitle(s);
  const st = s.dm.kind === "dm" ? peerStatus(s.dm.uid) : null;
  $("chanTopic").textContent = st ? ST_LABEL[st] : `${groupMembers(s).length} members`;
  $("chanTopic").title = "";
}
// the friends page: Online / All / Pending / Blocked / Add friend
function homeDraw() {
  const page = $("homePage");
  if (!page || page.hidden || !DM.social) return;
  const a = document.activeElement, typing = a && page.contains(a) && a.tagName === "INPUT";
  if (typing && DM.tab === "add") return; // not under someone's fingers
  page.textContent = "";
  const all = Object.values(DM.social.p);
  const friends = all.filter((r) => r.st === "friend" && !r.blk).sort((x, y) => peerName(x.uid).localeCompare(peerName(y.uid)));
  const online = friends.filter((r) => peerStatus(r.uid) !== "offline");
  const pend = all.filter((r) => (r.st === "in" || r.st === "out") && !r.blk).sort((x, y) => y.at - x.at);
  const blocked = all.filter((r) => r.blk).sort((x, y) => y.bat - x.bat);
  const inN = pend.filter((r) => r.st === "in").length;
  const tab = (id, label, extra = null, cls = "") => mkEl("button", { type: "button", class: "home-tab" + (DM.tab === id ? " on" : "") + (cls ? " " + cls : ""), role: "tab", "aria-selected": String(DM.tab === id), onclick: () => { DM.tab = id; DM.addMsg = null; homeDraw(); } }, label, extra);
  page.append(mkEl("div", { class: "home-tabs", role: "tablist", "aria-label": "Friends" },
    tab("online", "Online"), tab("all", "All"), tab("pending", "Pending", inN ? mkEl("span", { class: "badge", text: String(inN) }) : null), tab("blocked", "Blocked"),
    tab("add", "Add friend", null, "add"), mkEl("span", { class: "spacer" }),
    mkEl("button", { type: "button", class: "icon-btn", text: "👥+", title: "New group DM", "aria-label": "New group DM", onclick: groupCreateFlow })));
  const body = mkEl("div", { class: "home-body" });
  page.append(body);
  if (DM.tab === "add") { homeAdd(body); emojify(page); return; }
  const sets = { online: [online, "Online"], all: [friends, "All friends"], pending: [pend, "Pending"], blocked: [blocked, "Blocked"] };
  const [list, title] = sets[DM.tab] || sets.online;
  if (!list.length) {
    body.append(mkEl("p", { class: "fr-empty", text: DM.tab === "online" ? (friends.length ? "No friends are online right now." : "No friends yet. Add someone by their username, or click a name in a server → Add friend.")
      : DM.tab === "pending" ? "No pending friend requests." : DM.tab === "blocked" ? "You haven't blocked anyone." : "No friends yet." }));
    if (!friends.length && DM.tab !== "blocked" && DM.tab !== "pending") body.append(mkEl("div", { class: "fr-empty" }, mkEl("button", { type: "button", class: "primary", text: "Add friend", onclick: () => { DM.tab = "add"; homeDraw(); } })));
  } else {
    body.append(mkEl("div", { class: "fr-title", text: `${title} — ${list.length}` }));
    const ul = mkEl("ul", { class: "fr-list" });
    for (const r of list) ul.append(friendRow(r));
    body.append(ul);
  }
  emojify(page);
}
function friendRow(r) {
  const uid = r.uid, name = peerName(uid);
  const st = r.blk ? (r.bt ? "Blocked" : "Blocked (only hidden: this Hive's database can't lock your DM)") : blockedBy(r) ? "Blocked you" : r.st === "in" ? "Incoming friend request" + (r.note ? `: ${r.note}` : "") : r.st === "out" ? "Outgoing friend request" : ST_LABEL[peerStatus(uid)];
  const s = dmServerOf(uid), pres = s && s.members.find((x) => x.s === uid);
  const act = (icon, title, fn, cls = "") => mkEl("button", { type: "button", class: "fr-act" + (cls ? " " + cls : ""), text: icon, title, "aria-label": title, onclick: (e) => { e.stopPropagation(); fn(e); } });
  const acts = mkEl("div", { class: "fr-acts" });
  if (r.blk) acts.append(act("↺", "Unblock", () => socialDo(null, () => friendUnblock(uid))));
  else if (r.st === "in") acts.append(act("✓", "Accept", () => socialDo(null, () => friendAccept(uid), { fail: "Not accepted" }), "ok"), act("✕", "Ignore", () => socialDo(null, () => friendDrop(uid, "decline")), "no"));
  else if (r.st === "out") acts.append(act("✕", "Cancel request", () => socialDo(null, () => friendDrop(uid, "cancel"), { fail: "Not cancelled" }), "no"));
  else acts.append(act("💬", "Message", () => dmOpenWith(uid)), act("⋯", "More", (e) => { const b = e.currentTarget.getBoundingClientRect(); openMenu(b.left, b.bottom + 4, [{ title: name }, ...friendItems(uid, name, r.ek)]); }));
  const text = mkEl("div", { class: "fr-text" }, mkEl("div", { class: "fr-name" }, name, mkEl("span", { class: "fr-tag", text: uidTag(uid) })), mkEl("div", { class: "fr-sub", text: st }));
  if (pres && pres.cs && !r.blk && r.st === "friend") text.append(customLine(pres.cs));
  const li = mkEl("li", { class: "fr-row", "data-uid": uid }, peerAvatarEl(uid, "avatar"), text, acts);
  if (r.st === "friend" && !r.blk) { li.onclick = () => dmOpenWith(uid); li.tabIndex = 0; li.onkeydown = (e) => { if (e.key === "Enter") dmOpenWith(uid); }; }
  li.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY, [{ title: name }, r.st === "friend" && !r.blk && { label: "Message", icon: "💬", run: () => dmOpenWith(uid) }, ...friendItems(uid, name, r.ek)].filter(Boolean)); };
  return li;
}
function homeAdd(body) {
  const input = mkEl("input", { class: "fr-input", placeholder: "Their Hive username", autocomplete: "off", spellcheck: "false", maxlength: "25", "aria-label": "Username" });
  const go = mkEl("button", { type: "submit", class: "primary", text: "Send friend request", disabled: true });
  const msg = mkEl("p", { class: "fr-msg" + (DM.addMsg ? " " + DM.addMsg.cls : ""), text: DM.addMsg ? DM.addMsg.text : "", role: "status" });
  input.oninput = () => { go.disabled = !input.value.trim(); };
  const form = mkEl("form", { class: "fr-form" }, input, go);
  form.onsubmit = async (e) => {
    e.preventDefault();
    DM.addMsg = null; msg.textContent = ""; msg.className = "fr-msg";
    const name = input.value.trim().replace(/^@/, "");
    await withFeedback(go, async () => {
      let r;
      try { r = await friendByName(name); } catch (err) { if (err.code === "signin") setTimeout(() => accountDialog("signin"), 400); throw err; }
      DM.addMsg = { cls: "ok", text: r && r.st === "friend" ? `You and ${peerName(r.uid)} are friends now.` : `Friend request sent to ${name}. They see it under Pending.` };
      msg.className = "fr-msg ok"; msg.textContent = DM.addMsg.text;
      input.value = "";
      return "Sent";
    }, { busy: "Sending…", fail: "Not sent" });
    go.disabled = !input.value.trim();
  };
  body.append(mkEl("div", { class: "fr-add" },
    mkEl("h2", { text: "Add friend" }),
    mkEl("p", { class: "muted", text: "Add someone by their Hive account username (not their display name). You need a Hive account for this, and so do they." }),
    form, msg,
    mkEl("p", { class: "muted small", text: "Or add anyone you share a server with: click their name → Add friend. That works without an account." }),
    mkEl("p", { class: "muted small", text: `Who can add you: ${FR_FROM[prefs.frFrom]}. Who can message you: ${DM_FROM[prefs.dmFrom]}. ` }, mkEl("button", { type: "button", class: "link-btn", text: "Change", onclick: () => openUserSettings("privacy") }))));
  setTimeout(() => { if (DM.tab === "add" && !isTouch) input.focus(); }, 0);
}
// the quick switcher's DMs (and Friends)
function dmQuickItems() {
  if (!DM.social) return [];
  const out = [{ kind: "dm", key: "home", name: "Friends", sub: "Home", icon: "👥", unread: pendingIn().length, ment: 0, here: S.home && !S.current, go: openHome }];
  const seen = new Set();
  for (const s of dmList()) {
    if (s.dm.uid) seen.add(s.dm.uid);
    out.push({ kind: "dm", key: "d:" + s.id, name: dmTitle(s), sub: s.dm.kind === "dm" ? "Direct message" : "Group DM", icon: s.dm.kind === "dm" ? "@" : "👥", unread: unreadOf(s), ment: 0, here: S.current === s.id, go: () => openServer(s.id) });
  }
  for (const r of friendsList()) if (!seen.has(r.uid)) out.push({ kind: "dm", key: "f:" + r.uid, name: peerName(r.uid), sub: "Friend", icon: "@", unread: 0, ment: 0, go: () => dmOpenWith(r.uid) });
  return out;
}

// --- User settings → Privacy & Safety: who can message me, who can add me
function usSocialPrivacy(el) {
  const blocked = DM.social ? Object.values(DM.social.p).filter((r) => r.blk).length : 0;
  el.append(usH("Direct messages and friends"),
    usRadios("Who can send you direct messages", [
      ["servers", DM_FROM.servers, "Anyone you share a server or group with, and your friends."],
      ["friends", DM_FROM.friends, "Conversations you already have stay open."],
      ["none", DM_FROM.none, "New conversations from anyone but your friends are ignored. Friends can still message you."],
    ], prefs.dmFrom, (v) => { prefs.dmFrom = v; savePrefs(); toast("Saved: " + DM_FROM[v]); }),
    usRadios("Who can send you friend requests", [
      ["everyone", FR_FROM.everyone, "Also anyone who knows your Hive username (it's findable in the friend directory)."],
      ["fof", FR_FROM.fof, "Only people who are friends with one of your friends. Your username stays findable."],
      ["servers", FR_FROM.servers, "Only people you share a server with. Your username isn't findable."],
      ["none", FR_FROM.none, "Your username isn't findable, and requests are ignored."],
    ], prefs.frFrom, (v) => { prefs.frFrom = v; savePrefs(); withFeedback(null, async () => { await dirPublish(); return "Saved: " + FR_FROM[v]; }, { fail: "Saved on this device, but the friend directory wasn't updated" }); }),
    usP("Your own Hive checks these: what's refused is ignored without telling the sender. The friend directory (with a Hive account) only gives out your public keys, never your name or servers, and only while your username is findable."),
    usRow({ title: "Blocked people", desc: blocked ? `${blocked} blocked. Their messages, direct messages and friend requests are hidden.` : "Nobody. Block someone from their profile, a message or Home → Friends.",
      ctl: usBtn("Show", () => { closeUserSettings(); openHome(); DM.tab = "blocked"; homeDraw(); }) }),
    usHr());
}

// --- boot: after the saved servers. The DMs and groups, my inbox, the account's copy, the directory
async function socialBoot() {
  if (!ID.ek) return;
  DM.social = normSocial(store.json(SOCIAL_KEY, {}));
  DM.ready = true;
  const home = $("homeBtn");
  if (home) home.onclick = () => openHome();
  await socialApply();
  inboxStart().catch((e) => console.error(e));
  setTimeout(() => { socialSync.sync(); dirPublish().catch((e) => console.error(e)); }, 3000);
  setInterval(() => { if (!document.hidden) socialSync.sync(); }, 5 * 60000);
}
if (DEMO) window.hiveDm = { DM, S, ID, account, blockedBy, dmDbBlock, dmTokens, dmBlockNote, socialApply, friendAdd, friendAccept, friendDrop, friendBlock, friendUnblock, friendByName, dmOpenWith, dmOpenFrom, dmClose, dmList, friendsList,
  peerStatus, peerName, dmServerOf, dmChan, groupCreate, groupInvite, groupRemove, groupLeave, groupRename, inboxSend, dirPublish, socialSync, peerOf, openHome, homeDraw, quickResults: (q) => quickResults(q),
  createServer: (...a) => createServer(...a), openServer: (...a) => openServer(...a), submitComposer: (...a) => submitComposer(...a), boxFor, cur: () => cur(), rotateKey, dmViewOnce, sendMeta };

// ---------- guest mode and the setup wizard ----------
// Guest mode (storage: GUEST_PRE near the top). Entering it marks this tab and reloads, so S, the
// account and the identity all start again from the guest's empty storage: a fresh identity and a
// "Guest-1234" name. A reload keeps the guest; closing the tab ends it.
// "Keep it" makes an account: signing up uploads the guest's identity, servers and settings (the
// usual identitySync / serverSync / settingsSync path, which reads the guest's storage). Then:
// - this browser has no Hive of its own (no identity, session or servers): the guest's keys move
//   into localStorage and the tab stops being a guest. This browser now is that account.
// - it has one: it's left exactly as it is. It may be someone else's (a guest on a shared computer),
//   so it neither becomes the guest's previous identity (rekeySync would hand its roles over) nor
//   gets replaced. The guest lives on in the account; signing in outside guest mode brings it here.
const SETUP_DONE = "hive-setup-done"; // the wizard ran (or was skipped) for this person
const SETUP_STEP = "hive-setup-step"; // a new guest tab picks the wizard up at this step after its reload
const THEN_KEY = "hive-then" + (DEMO_USER ? "-as-" + DEMO_USER : ""); // sessionStorage: what a guest's last reload was for
let bootDone = null;
const booted = new Promise((r) => { bootDone = r; });
function guestEnter() {
  try {
    sessionStorage.setItem(GUEST_PRE + "on", "1");
    sessionStorage.setItem(GUEST_PRE + "hive-name", "Guest-" + (1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000)));
    sessionStorage.setItem(GUEST_PRE + SETUP_STEP, "name");
  } catch { toast("This browser doesn't allow guest mode here"); return; }
  store.frozen = true;
  location.reload(); // keeps an invite link in the address: the guest tab gets it
}
// then: "signin" opens Sign in after the reload
async function guestWipe(then = "") {
  if (account.token) {
    await Promise.allSettled([settingsSync.flush(), serverSync.flush(), gifFavs.flush()]);
    try { await accountRpc("hive_logout", { p_token: account.token }); } catch (e) { console.error(e); }
  }
  store.frozen = true; // nothing (drafts on pagehide...) writes guest keys back
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) { const k = sessionStorage.key(i); if (k && k.startsWith(GUEST_PRE)) sessionStorage.removeItem(k); }
    if (then) sessionStorage.setItem(THEN_KEY, then);
  } catch {}
  location.reload();
}
async function guestLeave() {
  const kept = account.token && idVault.key;
  const ok = await confirmBox({ title: "Leave guest mode?",
    text: (kept ? `This guest is saved in your account ${account.user}: sign in to it to get its identity and servers back. `
      : "This guest's identity, servers and settings are deleted for good. To keep them, make an account first. ")
      + "The tab goes back to this browser's own Hive.",
    ok: "Leave guest mode" });
  if (ok) await guestWipe();
}
// this browser's own Hive (outside guest mode): only whether there is one, nothing of it is used
function deviceHasHive() {
  try {
    const get = (k) => localStorage.getItem(userKey(k));
    let list = [];
    try { list = JSON.parse(get("hive-servers")) || []; } catch {}
    return !!(get("hive-identity") || get("hive-session") || (Array.isArray(list) && list.length));
  } catch { return true; } // can't tell: leave it alone
}
// resolves true when the guest is saved in an account (the page may be reloading into it)
async function guestKeep() {
  if (!GUEST) return false;
  if (!account.token && !(await accountDialog("signup"))) return false;
  if (!account.token || !idVault.key) { toast("Couldn't open your account's vault. Sign in again in this tab."); return false; }
  // the upload after signing up; on a retry (that one failed, e.g. offline) run it again
  await (store.json("hive-identity", {}).acct === account.user ? afterSignIn.last : afterSignIn());
  await Promise.allSettled([settingsSync.flush(), serverSync.flush(), gifFavs.flush()]);
  const me = store.json("hive-identity", null);
  if (!me || me.acct !== account.user) { toast("Couldn't save the guest to your account yet. Try again in a moment."); return false; }
  if (deviceHasHive()) {
    renderGuestBar();
    await confirmBox({ title: "Saved to " + account.user, ok: "OK",
      text: `Your guest identity, servers and settings are in the account ${account.user} now. This browser already has its own Hive, so that was left as it is. On another device (or a guest tab), just sign in. Only on your own device: leave guest mode and sign in to make ${account.user} this browser's Hive.` });
    return true;
  }
  // move in: every guest key to localStorage, then out of guest mode
  const keys = store.keys("hive-").filter((k) => k !== SETUP_STEP), wrote = [];
  try {
    for (const k of keys) { localStorage.setItem(userKey(k), sessionStorage.getItem(GUEST_PRE + k)); wrote.push(k); }
    localStorage.setItem(userKey(SETUP_DONE), "1");
  } catch (e) { // storage full: undo, stay a guest (the account has it all anyway)
    console.error(e);
    for (const k of wrote) { try { localStorage.removeItem(userKey(k)); } catch {} }
    toast("Saved to your account, but this browser's storage is full. It stays a guest tab: sign in on your other devices.");
    renderGuestBar();
    return true;
  }
  store.frozen = true;
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) { const k = sessionStorage.key(i); if (k && k.startsWith(GUEST_PRE)) sessionStorage.removeItem(k); }
    sessionStorage.setItem(THEN_KEY, "kept");
  } catch {}
  location.reload();
  return true;
}
// the strip under the header in a guest tab
function renderGuestBar() {
  let bar = $("guestBar");
  if (!GUEST) { if (bar) bar.hidden = true; return; }
  if (!bar) {
    bar = mkEl("div", { id: "guestBar", class: "banner guest", role: "status" });
    $("demo").after(bar);
  }
  const kept = !!(account.token && idVault.key);
  bar.textContent = "";
  bar.append(...[mkEl("span", { text: kept ? `Guest tab, signed in as ${account.user}. Gone from this browser when you close the tab.` : "Guest: everything here is gone when you close this tab" }),
    kept ? null : mkEl("button", { type: "button", class: "primary", text: "Keep it: make an account", onclick: () => guestKeep() }),
    // signed in, and this browser has no Hive of its own: it can become this account's for good
    kept && !deviceHasHive() ? mkEl("button", { type: "button", class: "primary", text: "Keep in this browser", onclick: () => guestKeep() }) : null,
    mkEl("button", { type: "button", class: "ghost", text: "Leave guest mode", onclick: guestLeave })].filter(Boolean));
  bar.hidden = false;
}

// The setup wizard, for new people: how to use Hive (account, sign in, this device, guest), a name,
// light or dark, then a first server. main() opens it on a true first visit BEFORE the identity
// exists, and waits only for step 1 (setup.chosen): picking Guest reloads into a guest tab before
// anything lands in localStorage. The rest of the boot runs under steps 2 to 4.
// An invite link opened on a first visit becomes step 4's "Join this server" (main hands it over).
const SETUP = { dlg: null, invite: "" };
function firstVisit() {
  return !GUEST && !store.get("hive-identity") && !store.json("hive-servers", []).length && !account.token && !store.get(SETUP_DONE);
}
const setupOpen = () => !!(SETUP.dlg && SETUP.dlg.open);
function setupInvite(text) { SETUP.invite = text; if (setupOpen() && SETUP.redraw) SETUP.redraw(); }
// again: from Settings (an existing person); step: "how" | "name" | "look" | "start"
// signin: open Sign in straight away (they left guest mode to sign in)
// signup: open Create account straight away (the reset notice's "Create a new account")
function setupWizard({ again = false, step = "how", signin = false, signup = false } = {}) {
  let chose = null;
  const chosen = new Promise((r) => { chose = r; });
  let dlg = $("dlgSetup");
  if (!dlg) { dlg = mkEl("dialog", { id: "dlgSetup", class: "setup-dlg", "aria-labelledby": "setupTitle" }); document.body.append(dlg); }
  SETUP.dlg = dlg;
  const STEPS = ["how", "name", "look", "start"];
  const first = !again && step === "how"; // nothing exists yet: boot is waiting on step 1
  let at = STEPS.includes(step) ? step : "how";
  if (at !== "how") chose("resume");
  const finish = async (then = null) => {
    store.set(SETUP_DONE, "1");
    store.del(SETUP_STEP);
    chose("device");
    SETUP.redraw = null;
    if (dlg.open) dlg.close();
    const inv = SETUP.invite; SETUP.invite = "";
    if (!then) return;
    await booted; // step 4's actions need the saved servers loaded
    if (then === "join" || then === "skip-join") return joinFromText(inv);
    if (then === "create") return createFlow();
  };
  const joinFromText = (t) => {
    const inv = inviteFrom(t);
    if (inv) return joinInvite(inv);
    const sec = secretFrom(t);
    if (!sec) return toast("That doesn't look like a full invite link");
    const known = [...S.servers.values()].find((x) => x.secret === sec);
    return known ? openServer(known.id) : joinSecret(sec);
  };
  // Skip setup / Esc: done; an invite link that brought them here still opens
  const skip = () => finish(SETUP.invite ? "skip-join" : null);
  dlg.oncancel = (e) => { e.preventDefault(); skip(); };
  // past step 1 the boot can go on; the step is kept so a reload (a new guest tab) picks it up again
  // the step is kept for a reload only on a first run: "Run setup again" doesn't come back on every start
  const go = (s) => { at = s; if (s !== "how") chose("device"); if (!again) store.set(SETUP_STEP, s); draw(); };
  const btn = (text, onclick, cls = "") => mkEl("button", { type: "button", class: cls, text, onclick });
  // signed in: the account brings the rest (name, settings, servers), so setup ends here
  const signIn = async () => {
    if (!(await accountDialog("signin"))) return;
    finish(SETUP.invite ? "skip-join" : null);
    toast("Signed in. Your servers and settings come from your account");
  };
  const signUp = async () => {
    if (GUEST) { if (await guestKeep()) { if (!store.frozen) go("name"); } return; }
    if (await accountDialog("signup")) go("name");
  };
  const draw = () => {
    const i = STEPS.indexOf(at);
    dlg.textContent = "";
    const head = mkEl("div", { class: "setup-top" },
      mkEl("span", { class: "setup-count", text: `Step ${i + 1} of ${STEPS.length}` }),
      mkEl("div", { class: "setup-dots", "aria-hidden": "true" }, STEPS.map((s, j) => mkEl("span", { class: j <= i ? "on" : "" }))),
      btn("Skip setup", skip, "link-btn setup-skip"));
    const body = mkEl("div", { class: "setup-body" });
    const foot = mkEl("div", { class: "setup-foot" });
    const back = i > 0 ? btn("Back", () => go(STEPS[i - 1]), "ghost") : null;
    let focus = null;
    if (at === "how") {
      body.append(mkEl("h2", { id: "setupTitle", text: "Welcome to Hive" }),
        mkEl("p", { class: "setup-lead", text: "Chat that's end-to-end encrypted in your browser. A server is just an invite link: whoever has the link can join." }));
      const choice = (title, desc, run, tag = "") => mkEl("button", { type: "button", class: "setup-choice", onclick: run },
        mkEl("span", { class: "setup-choice-title" }, title, tag && mkEl("span", { class: "us-pill ok", text: tag })), mkEl("span", { class: "setup-choice-desc", text: desc }));
      const list = mkEl("div", { class: "setup-choices", role: "group", "aria-label": "How do you want to use Hive?" });
      if (account.token) {
        body.append(mkEl("p", { class: "setup-note", text: `You're signed in as ${account.user}${GUEST ? " in this guest tab" : ""}. Your identity, servers and settings sync with your account.` }));
        const next = btn("Next", () => go("name"), "primary");
        foot.append(mkEl("span"), next);
        focus = next;
      } else if (GUEST) {
        list.append(choice("Keep it: make an account", "Your guest identity, servers and settings move into the account and sync across devices.", signUp, "Recommended"),
          choice("Stay a guest", "Only this tab: it's all gone when you close it. Links opened in another tab don't share this guest.", () => go("name")));
      } else {
        list.append(choice("Create an account", "Your identity, servers and settings sync across your devices. Just a username and a password.", signUp, "Recommended"),
          choice("Sign in", "You already have a Hive account.", signIn),
          choice(first ? "Use on this device only" : "Keep using this device only", "No account. Everything stays in this browser, the way Hive always worked.", () => { chose("device"); go("name"); }),
          choice("Continue as guest", "Only this tab: it's all gone when you close it. Links opened in another tab start their own setup.", async () => {
            // back on step 1 of a first visit: the boot already made an identity here. Nothing uses it
            // yet, so it goes, and this browser stays a first visit (as if Guest was picked at once).
            const unused = first && !account.token && !S.servers.size && !store.json("hive-servers", []).length;
            if (!unused && !(await confirmBox({ title: "Switch this tab to a guest?", text: "This tab gets a new, empty guest identity. Your own Hive in this browser stays as it is: leave guest mode to get back to it.", ok: "Continue as guest" }))) return;
            if (unused) { store.del("hive-identity"); store.del("hive-name"); store.del(SETUP_STEP); }
            guestEnter();
          }));
      }
      if (list.childElementCount) {
        body.append(list);
        // ↑ ↓ move between the choices
        list.onkeydown = (e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          const all = [...list.children], j = all.indexOf(document.activeElement);
          if (j < 0) return;
          e.preventDefault();
          all[(j + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length].focus();
        };
        focus = list.firstChild;
      }
    } else if (at === "name") {
      const input = mkEl("input", { id: "setupName", value: S.name, maxLength: 30, placeholder: "Your name", autocomplete: "nickname" });
      const form = mkEl("form", { class: "setup-form", noValidate: true },
        mkEl("h2", { id: "setupTitle", text: "What should people call you?" }),
        mkEl("p", { class: "setup-lead", text: "Your name is encrypted too: only people in your servers see it. You can change it any time." }),
        mkEl("label", { class: "acc-field", for: "setupName" }, mkEl("span", { text: "Display name" })), input,
        // the profile editor needs a server to store a picture with, so the picture waits until then
        mkEl("p", { class: "setup-note", text: "A profile picture, pronouns and an about me can wait: Settings → Profile, once you're in a server." }));
      form.onsubmit = (e) => {
        e.preventDefault();
        const n = clean(input.value, 30);
        if (n && n !== S.name) setName(n);
        // a full or blocked storage keeps it for this page only: say so (setup goes on either way)
        if (n && store.get("hive-name") !== n) toast("Not saved: this browser couldn't store your name, it's used until you reload");
        go("look");
      };
      body.append(form);
      foot.append(back, mkEl("button", { type: "button", class: "primary", text: "Next", onclick: () => form.requestSubmit() }));
      focus = input;
    } else if (at === "look") {
      body.append(mkEl("h2", { id: "setupTitle", text: "Light or dark?" }),
        mkEl("p", { class: "setup-lead", text: "More looks are in Settings → Appearance." }));
      // wizard: theme picker goes here (swap this fieldset for the themes feature's picker; it only needs to call setTheme)
      const fs = mkEl("fieldset", { class: "setup-theme", "aria-label": "Theme" });
      for (const [v, label] of [["system", "Same as my device"], ["light", "Light"], ["dark", "Dark"]]) {
        const r = mkEl("input", { type: "radio", name: "setupTheme", value: v, id: "setupTheme-" + v });
        r.checked = S.theme === v;
        r.onchange = () => { if (r.checked) setTheme(v); };
        fs.append(mkEl("label", { class: "setup-radio", for: "setupTheme-" + v }, r, mkEl("span", { text: label })));
      }
      body.append(fs);
      foot.append(back, btn("Next", () => go("start"), "primary"));
      focus = fs.querySelector("input:checked") || fs.querySelector("input");
    } else {
      body.append(mkEl("h2", { id: "setupTitle", text: "Get started" }));
      if (SETUP.invite) {
        body.append(mkEl("p", { class: "setup-lead", text: "You opened an invite link. Join that server now?" }));
        const join = btn("Join this server", () => finish("join"), "primary");
        foot.append(back, mkEl("div", { class: "row" }, btn("Not now", () => finish(null), "ghost"), join));
        focus = join;
      } else {
        body.append(mkEl("p", { class: "setup-lead", text: "Got an invite link from a friend? Paste it here. Or make a server of your own and invite people to it." }));
        const link = mkEl("input", { id: "setupLink", placeholder: "https://…#…", maxLength: 500, autocomplete: "off", spellcheck: "false" });
        const err = mkEl("p", { class: "acc-err", role: "alert", hidden: true });
        const form = mkEl("form", { class: "setup-form", noValidate: true },
          mkEl("label", { class: "acc-field", for: "setupLink" }, mkEl("span", { text: "Invite link" })),
          mkEl("div", { class: "setup-join" }, link, mkEl("button", { type: "submit", class: "primary", text: "Join" })), err);
        form.onsubmit = (e) => {
          e.preventDefault();
          const t = link.value.trim();
          if (!inviteFrom(t) && !secretFrom(t)) { err.textContent = t ? "That doesn't look like a full invite link." : "Paste an invite link first."; err.hidden = false; link.focus(); return; }
          SETUP.invite = t;
          finish("join");
        };
        body.append(form, mkEl("div", { class: "setup-or", text: "or" }), btn("Create a server", () => finish("create")));
        foot.append(back, btn("Skip for now", () => finish(null), "ghost"));
        focus = link;
      }
    }
    dlg.append(mkEl("div", { class: "setup-card" }, head, body, foot.childElementCount ? foot : null));
    if (!dlg.open) dlg.showModal();
    if (focus) focus.focus();
  };
  SETUP.redraw = () => { if (at === "start") draw(); };
  draw();
  if (signin && at === "how" && !account.token && !GUEST) signIn();
  else if (signup && at === "how" && !account.token) signUp();
  return { chosen };
}

// ---------- clearing a channel ----------
// A moderator removes every message of a channel at once: Channel settings / the channel's right-click
// menu → "Clear channel…", or /clear in the message box. Both ask first (naming the channel; a big
// channel wants its name typed).
//   {k:"channel-clear", id: channel id, upto: row id}   in the settings log, signed. Allowed for the owner and
//                       anyone with Manage messages in that channel (permsIn with the channel: overrides,
//                       View channel, timeouts count); in a server nobody owns anyone may (signed), like the
//                       disappearing-messages timer there. Never in DMs. Checked in authorize at its row, so a
//                       forged or unauthorized one is ignored by every app, and a reload or a late joiner
//                       replays the same result.
// The cut is min(upto, the event's own row id): upto is the newest row the moderator's Hive had seen, so
// a message that came in meanwhile isn't taken along, and nobody can clear what comes after the event.
// Every row of the channel's room and of its threads' rooms with an id up to the cut is dropped on arrival
// (messages, edits, reactions, pins, votes, thread starts), so are later events about a cleared message
// (p.ref up to the cut), and a thread whose start (or parent message) was cleared goes as a whole, with
// whatever was posted in it later. What was already loaded goes when the event arrives (clearPurge): pins,
// search, the inbox, saved messages, replies ("cleared message"), unread counts. The channel shows
// "#name was cleared by Alice" where the messages were. Messages after the cut show as usual.
// The settings log is sealed with the server key (like every other channel setting), also for a private
// channel: it carries only the channel id and a row id, which every member can see anyway.
// The database: in a protected server the moderator's Hive then deletes the rows for real with its manage
// token (hive_channel_clear, setup-clear.sql; it first pages through the channel's history to learn every
// thread room). Without that SQL, without the manage token on this device, or in a server that isn't
// protected the rows stay as ciphertext and are only hidden; the dialog / a toast says so. Files stay in
// the bucket either way.
const clearCut = (s, chId) => (s && s.g && s.g.clears && s.g.clears.get(chId)) || 0;
const clearedId = (s, chId, id) => /^\d{1,18}$/.test(String(id ?? "")) && Number(id) <= clearCut(s, chId);
const threadCleared = (s, t) => clearedId(s, t.chId, t.startRow) || clearedId(s, t.chId, t.ref);
const CLR = { sql: null }; // setup-clear.sql: null not known yet, true there, false missing (this session)
const CLEAR_TYPE_AT = 50;  // messages: from here on the dialog wants the channel's name typed
// authorize's part
function clearWhy(s, g, m, actor) {
  if (!actor) return "unsigned";
  if (s.dm) return "not in direct messages";
  if (typeof m.id !== "string" || !s.channels.has(m.id)) return "no such channel";
  if (!Number.isSafeInteger(m.upto) || m.upto < 1) return "bad clear";
  if (!g.secured) return null; // nobody owns the server: anyone (signed), like the other channel settings there
  if (g.bans.has(actor)) return "banned";
  return permsIn(g, actor, m.id) & P.MANAGE_MESSAGES ? null : "missing Manage messages";
}
// applyGov's part: the cut only ever moves forward
function clearApply(g, e, actor) {
  const m = e.m, cut = Math.min(m.upto, e.id);
  if (cut > (g.clears.get(m.id) || 0)) g.clears.set(m.id, cut);
  g.clearLog.push({ ch: m.id, id: e.id, at: e.at, by: actor, n: clean(m.n, 30) || "someone", clr: true });
}
// may I clear this channel (the UI)? Same rule as clearWhy, as of now
const mayClear = (s, chId) => !!s && !!s.g && !s.dm && !s.g.deleted && s.channels.has(chId) && (!s.g.secured || iCan(s, P.MANAGE_MESSAGES, chId));
// what loaded rows the clear takes (after it arrived, or when it was replayed while rows were already in)
function clearPurge(s) {
  const g = s.g;
  if (!g || !g.clears || !g.clears.size) return;
  const ids = new Set(), boxes = [], threads = [];
  const sweep = (box, chId) => {
    const cut = clearCut(s, chId);
    if (!cut) return false;
    let hit = false;
    for (let i = box.rows.length - 1; i >= 0; i--) {
      const m = box.rows[i];
      if (m.local || !(Number(m.id) <= cut)) continue;
      box.rows.splice(i, 1);
      box.byId.delete(m.id); box.pendingFx.delete(m.id);
      ids.add(m.id); hit = true;
    }
    for (const ref of [...box.pins.keys()]) if (clearedId(s, chId, ref)) { box.pins.delete(ref); hit = true; }
    const lo = box.tFirstId ?? box.firstId;
    if (lo != null && lo <= cut) box.more = false;
    return hit;
  };
  for (const [chId, box] of s.msgs) if (sweep(box, chId)) boxes.push([chId, box]);
  if (s.thr) for (const t of s.thr.byId.values()) {
    if (!clearCut(s, t.chId)) continue;
    if (!t.gone && !t.stub && threadCleared(s, t)) { t.gone = true; t.unread = 0; threads.push(t); }
    if (sweep(t.box, t.chId) || threads.includes(t)) boxes.push([t.chId, t.box]);
  }
  if (!boxes.length) return;
  // unread: never more than what is left
  for (const [chId, box] of boxes) {
    if (!s.msgs.has(chId) || s.msgs.get(chId) !== box) continue;
    const left = box.rows.filter((m) => !m.local && m.s !== s.me).length;
    if ((s.unread.get(chId) || 0) > left) { if (left) s.unread.set(chId, left); else s.unread.delete(chId); }
  }
  // saved messages of this server that were cleared
  const before = savedMsgs.items.length;
  savedMsgs.items = savedMsgs.items.filter((x) => !(x.sv === s.id && clearedId(s, x.ch, x.id)));
  if (savedMsgs.items.length !== before) { savedMsgs.save(); savedChanged(); }
  // what showed or pointed to them
  if (S.compose && ids.has(S.compose.id)) cancelCompose();
  if (T.compose && ids.has(T.compose.id)) cancelThreadCompose();
  const t = curThread();
  if (t && threads.includes(t)) { closeThread(); toast("That thread was cleared"); }
  else if (t && boxes.some(([, b]) => b === t.box)) scheduleThreadRender();
  if (S.current === s.id) {
    if (s.current && boxes.some(([chId]) => chId === s.current)) { scheduleRender(); renderHead(); }
    renderSide(); renderRail(); renderThreadsBtn(s);
  }
  updateTitle();
  renderInboxBadge(); // also redraws an open inbox
  const p = $("mfPanel");
  if (p && p.dataset.kind === "search" && p._run) p._run();
}
// the newest row id I know of in the channel and its threads (the cut I ask for)
function clearUpto(s, chId) {
  let top = 0;
  const box = boxFor(s, chId);
  for (const id of box.seen) top = Math.max(top, Number(id) || 0);
  top = Math.max(top, box.lastId || 0);
  if (s.thr) for (const t of s.thr.byId.values()) if (t.chId === chId) for (const id of t.box.seen) top = Math.max(top, Number(id) || 0);
  return top;
}
// right-click / settings / "/clear": the confirm dialog, then clearChannel
async function clearChannelFlow(s, chId) {
  closeMenu();
  const c = s && s.channels.get(chId);
  if (!c) return;
  if (s.dm) return toast("Direct messages can't be cleared.");
  if (!mayClear(s, chId)) return toast("Only people with Manage messages in #" + c.name + " can clear it.");
  const box = boxFor(s, chId);
  if (!box.loaded) await loadChannel(s, chId);
  const n = box.rows.filter((m) => !m.local).length, nt = threadsIn(s, chId).length;
  if (!n && !nt && !box.more) return toast(`#${c.name} has no messages to clear.`);
  const where = s.name, auth = s.g.prot && (s.ks.m[s.g.epoch] || s.ks.o);
  const db = !s.g.prot ? "In a server that isn't protected they are hidden in every Hive, but their encrypted rows stay in the database."
    : !auth ? "They are hidden in every Hive; this device doesn't have the moderator key, so their encrypted rows stay in the database."
    : CLR.sql === false ? "They are hidden in every Hive; their rows are only deleted from the database once setup-clear.sql is run."
    : "They are also deleted from the database.";
  const text = `This removes every message in #${c.name} for everyone in ${where}: ${box.more ? "all of them" : n === 1 ? "1 message" : n + " messages"}${nt ? `, ${nt} thread${nt === 1 ? "" : "s"}` : ""}, pins, reactions and files. It can't be undone. ${db}`;
  const fb = { busy: "Clearing…", done: "Cleared", fail: "Not cleared" };
  const run = () => clearChannel(s, chId);
  if (box.more || n >= CLEAR_TYPE_AT) {
    await ask({ title: `Clear #${c.name}?`, hint: text + ` Type ${c.name} to confirm.`, placeholder: c.name, ok: "Clear channel", max: 40, danger: true, fb,
      run: async (v) => { if (channelSlug(String(v || "").replace(/^#/, "")) !== c.name) throw quietError(`type ${c.name} to confirm`); return run(); } });
  } else await confirmBox({ title: `Clear #${c.name}?`, text, ok: "Clear channel", run, fb });
}
// the event, then the real delete where the database can do it
async function clearChannel(s, chId) {
  const c = s.channels.get(chId);
  if (!c) throw quietError("the channel is gone");
  if (!mayClear(s, chId)) throw quietError("you need Manage messages in this channel");
  const auth = s.g.prot ? s.ks.m[s.g.epoch] || s.ks.o : null;
  const tryDb = !!auth && CLR.sql !== false;
  // to delete every thread's rows too, learn every thread of the channel first (the start events are in its history)
  for (let i = 0, box = boxFor(s, chId); tryDb && box.more && i < 30; i++) {
    const was = box.firstId;
    await loadOlder(s, chId);
    if (box.firstId === was) break; // couldn't load (it said so): the threads it knows are all it can delete
  }
  const upto = clearUpto(s, chId);
  if (!(upto > clearCut(s, chId))) throw quietError("there's nothing new to clear");
  const row = await sendGov(s, { k: "channel-clear", id: chId, upto });
  const cut = Math.min(upto, Number(row.id));
  if (!s.g.prot) return "Cleared";
  if (!auth) { toast(`#${c.name} is cleared for everyone. This device doesn't have the moderator key, so the rows stay in the database.`); return "Cleared"; }
  if (CLR.sql === false) { clearNoSql(c); return "Cleared"; }
  try {
    const rooms = [c.room, ...(s.thr ? [...s.thr.byId.values()].filter((t) => t.chId === chId).map((t) => t.room) : [])];
    let total = 0;
    for (let i = 0; i < rooms.length; i += 200) {
      for (let k = 0; k < 40; k++) { // 5000 rows per call
        const r = await disRpc("hive_channel_clear", { p_server: s.pid, p_auth: auth, p_rooms: rooms.slice(i, i + 200), p_upto: cut });
        CLR.sql = true;
        total += (r && r.deleted) || 0;
        if (!r || !r.more) break;
      }
    }
    console.info(`clear #${c.name}: ${total} rows deleted from the database`);
  } catch (e) {
    if (["PGRST202", "42883"].includes(e.code) || /could not find the function/i.test(e.message || "")) { CLR.sql = false; clearNoSql(c); }
    else { console.error(e); toast(`#${c.name} is cleared for everyone, but deleting it from the database failed: ${fbText(e, "")}`); }
  }
  return "Cleared";
}
function clearNoSql(c) {
  toast(`#${c.name} is cleared for everyone, but only hidden: run setup-clear.sql so cleared messages are deleted from the database too.`);
}
// demo stand-in for setup-clear.sql (demoServerRpc's case); localStorage "hive-demo-noclear" = "1" acts as if it wasn't run
async function demoChannelClear(db, a, srv, mayManage) {
  if (store.get("hive-demo-noclear")) throw Object.assign(new Error("Could not find the function public.hive_channel_clear in the schema cache"), { code: "PGRST202" });
  const v = srv(a.p_server);
  if (!(await mayManage(v, a.p_auth))) { const e = new Error("You don't have the moderator key of this server."); e.code = "P0001"; throw e; }
  const rooms = new Set(a.p_rooms || []), upto = Number(a.p_upto);
  if (!rooms.size || rooms.size > 200 || !(upto >= 1)) { const e = new Error("Bad call."); e.code = "P0001"; throw e; }
  const all = demoRows(a.p_server), keep = all.filter((r) => !(rooms.has(r.room) && Number(r.id) <= upto));
  store.set("hive-demo-rows-" + a.p_server, JSON.stringify(keep));
  return { deleted: all.length - keep.length, more: false };
}

if (DEMO) window.hiveClear = { CLR, clearCut, clearedId, clearPurge, clearChannelFlow, clearChannel, mayClear, createServer, joinSecret }; // test handle

// ---------- Hive resets ----------
// Whoever runs the database can start the whole Hive over (reset-everything.sql): every account,
// server and message is deleted, and the reset count ("epoch") in hive_meta goes up by one.
// hive_reset_info() (setup-reset.sql) gives {epoch, at, note, scope}; every start asks for it.
// This person (the device, a ?demo=<name> person or a guest tab: all through store) remembers the
// last epoch it dealt with (RESET_SEEN). When the database's is higher:
// - this person has Hive data (an identity, saved servers, a sign-in or a remembered account name):
//   the account and server parts of it are wiped (resetWipe), the look and feel stays, and a notice
//   says so (RESET_NOTICE: kept until it's answered, so a reload can't skip it), then the setup wizard;
// - nothing here yet (a true first visit): the epoch is just noted.
// No hive_reset_info (setup-reset.sql not run), offline or slow: nothing happens, the boot goes on.
// A tab that stays open through a reset finds out on coming back to it, every 15 minutes, or when
// something looks gone (signed out, a protected server unknown, a saved server with no rows):
// resetRecheck. It then stops (no more writes, no connections), shows the notice and starts again.
// Every later reset works the same: epoch 2, 3, ... (only reset-everything.sql again).
const RESET_SEEN = "hive-reset-seen";     // the last reset epoch dealt with here
const RESET_NOTICE = "hive-reset-notice"; // {epoch, at, note, scope, user, servers}: still to show
const RESET_THEN = "hive-reset-then" + (DEMO_USER ? "-as-" + DEMO_USER : ""); // sessionStorage: the notice's answer, over a reload
// known: the epoch this tab runs under (null: unknown, the check failed); tried: when it last asked
const RESET = { info: null, known: null, tried: 0, checking: null, stopped: false };
// What a reset takes away, by group. Everything else stays: theme, custom themes and backgrounds
// (also the pictures in IndexedDB "hive-walls"), emoji style, recent emoji and skin tone, sounds,
// appearance, the default notification level, keywords, status, clock, GIF panel and pane sizes,
// the display name and the profile's text. A NEW key that belongs to an account or a server goes here.
const RESET_WIPE = {
  account: { keys: ["hive-session", "hive-session-user", "hive-vault-key", "hive-saved"] },
  identity: { keys: ["hive-identity", "hive-identity-prev", "hive-ecdh-prev"] },
  servers: {
    keys: ["hive-servers", "hive-servers-gone", "hive-last", "hive-joins", "hive-inbox-read", "hive-saved", "hive-vo-note",
      "hive-social", "hive-inbox-cur", "hive-dir-pub"], // friends and direct messages: friends, DMs, groups, blocks; the inbox cursor; the directory card
    // per server, channel or thread: <prefix><id>... (hive-draft- also covers hive-draft-t-, and
    // hive-mute- the server and channel mute flags)
    prefixes: ["hive-me-", "hive-chan-", "hive-keys-", "hive-knock-", "hive-roster-name-", "hive-roster-prof-", "hive-claim-later-",
      "hive-rules-ok-", "hive-sav-", "hive-cats-closed-", "hive-threads-", "hive-read-", "hive-draft-", "hive-mute-",
      "hive-nsfw-ok-", "hive-guide-closed-", // (channel features: age-restriction click-through, folded guidelines; private channels' keys are in hive-keys-)
      "hive-seen-", // how far people have read (seen heads)
      "hive-dmreg-"], // a DM's write gate registered (friends and direct messages; DMs' own keys are in hive-keys-, hive-me-, hive-read-...)
    // and inside hive-prefs / hive-profile: see resetWipe
  },
  setup: { keys: [SETUP_DONE, SETUP_STEP] }, // the setup wizard runs again
};
// the groups a reset of this scope wipes. Only "all" exists so far (reset-everything.sql); a scope this
// version doesn't know counts as "all". Partial resets would branch here, for example
//   case "accounts": return ["account", "identity", "setup"];   (servers stay, the vault and sign-in go)
//   case "servers":  return ["servers"];                        (the account stays, its server list empties)
function resetGroups(scope) {
  switch (scope) {
    default: return ["account", "identity", "servers", "setup"];
  }
}
const resetSeen = () => Number(store.get(RESET_SEEN)) || 0;
// {epoch, at: ms, note, scope} from the database (the demo: localStorage "hive-demo-reset"), or null
async function resetFetch() {
  RESET.tried = Date.now();
  try {
    let d;
    if (DEMO) {
      await sleep(30);
      const raw = store.get("hive-demo-reset");
      if (raw === "missing") return null; // plays a database without setup-reset.sql
      d = raw ? JSON.parse(raw) : { epoch: 0 };
    } else {
      const r = await Promise.race([getSb().rpc("hive_reset_info"), sleep(5000).then(() => ({ error: { message: "timeout" } }))]);
      if (!r || r.error) return null; // not set up (PGRST202), offline or slow: carry on
      d = r.data;
    }
    const epoch = Number(d && d.epoch);
    if (!Number.isInteger(epoch) || epoch < 0) return null;
    const at = d.at ? Date.parse(d.at) : 0;
    RESET.info = { epoch, at: Number.isFinite(at) ? at : 0, note: clean(d.note, 500), scope: typeof d.scope === "string" ? d.scope : "all" };
    return RESET.info;
  } catch { return null; }
}
// anything of a Hive person here (in a guest tab: the guest's)
function resetHasData() {
  const list = store.json("hive-servers", []);
  return !!(store.get("hive-identity") || store.get("hive-session") || store.get("hive-session-user") || (Array.isArray(list) && list.length));
}
// an identity made after the reset (this device missed the epoch, say the check failed back then):
// everything here is newer than the reset and stays
function resetMadeAfter(info) {
  const id = store.json("hive-identity", null);
  return !!(info.at && id && Number(id.at) > info.at);
}
function resetNoticeFor(info) {
  const id = store.json("hive-identity", null) || {}, list = store.json("hive-servers", []);
  return { epoch: info.epoch, at: info.at, note: info.note, scope: info.scope,
    user: store.get("hive-session-user") || account.user || (typeof id.acct === "string" ? id.acct : ""),
    servers: Array.isArray(list) ? list.length : 0 };
}
function resetWipe(scope) {
  const groups = resetGroups(scope);
  const keys = new Set(groups.flatMap((g) => RESET_WIPE[g].keys || []));
  const pre = groups.flatMap((g) => RESET_WIPE[g].prefixes || []);
  if (groups.includes("account")) { account.token = ""; account.user = ""; } // read at load; nothing is synced any more
  for (const k of store.keys("hive-")) if (keys.has(k) || pre.some((p) => k.startsWith(p))) store.del(k);
  if (groups.includes("servers")) {
    // server and channel ids in the settings (notification levels, folders), and the profile's
    // pictures (files in a server's folder of the bucket, which the reset empties)
    // (the stored ones, edited as they are: another tab may have changed them since this one loaded prefs)
    prefs.notif.s = {}; prefs.notif.c = {}; prefs.folders = [];
    const sp = store.json(PREFS_KEY, null);
    if (sp && typeof sp === "object") {
      if (sp.notif && typeof sp.notif === "object") { sp.notif.s = {}; sp.notif.c = {}; }
      sp.folders = [];
      store.set(PREFS_KEY, JSON.stringify(sp));
    }
    const p = store.json(PROFILE_KEY, null);
    if (p && typeof p === "object" && ("av" in p || "bn" in p)) { delete p.av; delete p.bn; store.set(PROFILE_KEY, JSON.stringify(p)); }
  }
  try { sessionStorage.removeItem("hive-switched"); } catch {}
}
// main(), before anything looks at the saved servers or decides on a first visit. Resolves with the
// notice's answer: "signup" (make an account) | "device" (go on without one) | "" (nothing to tell)
async function resetBoot() {
  const info = await resetFetch();
  if (info && info.epoch > resetSeen()) {
    if (resetHasData() && !resetMadeAfter(info)) store.set(RESET_NOTICE, JSON.stringify(resetNoticeFor(info)));
    store.set(RESET_SEEN, String(info.epoch));
  }
  RESET.known = info ? info.epoch : null;
  const notice = store.json(RESET_NOTICE, null);
  let then = "";
  try { then = sessionStorage.getItem(RESET_THEN) || ""; sessionStorage.removeItem(RESET_THEN); } catch {}
  if (!notice || typeof notice !== "object") return "";
  // again on every start until it's answered: whatever an old tab wrote back meanwhile goes too
  resetWipe(notice.scope);
  if (!then) { applyTheme(); then = await resetNotice(notice); } // answered before a reload: not again
  store.del(RESET_NOTICE);
  return then === "signup" ? "signup" : "device";
}
// the full-screen notice; resolves "signup" | "device"
function resetNotice(n) {
  return new Promise((done) => {
    let dlg = $("dlgReset");
    if (!dlg) { dlg = mkEl("dialog", { id: "dlgReset", class: "setup-dlg reset-dlg", "aria-labelledby": "resetTitle", "aria-describedby": "resetLead" }); document.body.append(dlg); }
    const pick = (v) => { if (dlg.open) dlg.close(); done(v); };
    dlg.oncancel = (e) => { e.preventDefault(); pick("device"); };
    const d = n.at ? new Date(n.at) : null;
    const when = d && !isNaN(d) ? d.toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }) : "";
    const user = clean(n.user, 40);
    const go = mkEl("button", { type: "button", class: "primary", text: GUEST ? "Make an account" : user ? "Create a new account" : "Create an account", onclick: () => pick("signup") });
    dlg.textContent = "";
    dlg.append(mkEl("div", { class: "setup-card" },
      mkEl("div", { class: "setup-body" },
        mkEl("h2", { id: "resetTitle", text: "Hive was reset" }),
        mkEl("p", { class: "reset-when", text: when ? `This Hive started over on ${when}.` : "This Hive started over." }),
        n.note ? mkEl("blockquote", { class: "reset-note", text: clean(n.note, 500) }) : null,
        mkEl("p", { id: "resetLead", class: "setup-lead", text: user
          ? `Your account ${user} no longer exists, and your servers and messages were removed.`
          : "Your servers and messages were removed." }),
        user ? mkEl("p", { class: "setup-lead", text: "Make a new account to keep your servers and settings on all your devices. The same name is fine." }) : null,
        mkEl("p", { class: "setup-note", text: "Your look and feel (theme, background, emoji and sounds) is kept." })),
      mkEl("div", { class: "setup-foot" },
        mkEl("button", { type: "button", class: "ghost", text: GUEST ? "Stay a guest" : "Continue without an account", onclick: () => pick("device") }), go)));
    if (!dlg.open) dlg.showModal();
    go.focus();
  });
}
// a reset while this tab was open: stop everything, wipe (unless another tab did), tell, start again
async function resetStop(info) {
  if (RESET.stopped) return;
  let notice = null;
  if (info.epoch > resetSeen()) { // the first tab here to notice
    if (resetHasData() && !resetMadeAfter(info)) notice = resetNoticeFor(info);
    if (notice) store.set(RESET_NOTICE, JSON.stringify(notice));
    store.set(RESET_SEEN, String(info.epoch));
    if (!notice) { RESET.known = info.epoch; return; } // nothing of ours was in it
  } else notice = store.json(RESET_NOTICE, null); // another tab got there first (and wiped)
  RESET.stopped = true;
  if (notice) resetWipe(notice.scope);
  store.frozen = true; // nothing this tab still has in memory is written back
  for (const s of S.servers.values()) { try { s.conn.close(); } catch {} } // and nothing more goes out to the old servers
  if (!notice) { location.reload(); return; } // already answered in another tab
  const then = await resetNotice(notice);
  try { sessionStorage.setItem(RESET_THEN, then); } catch {}
  location.reload();
}
// ask again: something looks gone, or the tab came back. At most once per minGap ms.
function resetRecheck(minGap = 60000) {
  if (RESET.stopped || RESET.checking || Date.now() - RESET.tried < minGap) return RESET.checking;
  RESET.checking = (async () => {
    try {
      const info = await resetFetch();
      if (!info) return;
      if (RESET.known == null) { // the boot's check failed: this one counts as it
        if (info.epoch <= resetSeen()) { RESET.known = info.epoch; return; }
      } else if (info.epoch <= RESET.known) return;
      await resetStop(info);
    } catch (e) { console.error(e); }
    finally { RESET.checking = null; }
  })();
  return RESET.checking;
}
// another tab of this person noticed a reset (and wiped): this one stops too
addEventListener("storage", (e) => {
  if (GUEST || e.storageArea !== localStorage || e.key !== userKey(RESET_SEEN) || RESET.known == null) return;
  const ep = Number(e.newValue) || 0;
  if (ep > RESET.known && store.json(RESET_NOTICE, null)) resetStop({ ...(RESET.info || {}), epoch: ep });
});
// demo: what reset-everything.sql does, for the demo "database" every demo tab shares
function demoReset(note = "Hive was reset to start fresh.") {
  let cur = {};
  try { cur = JSON.parse(localStorage.getItem("hive-demo-reset")) || {}; } catch {}
  const info = { epoch: (Number(cur.epoch) || 0) + 1, at: new Date().toISOString(), note, scope: "all" };
  const drop = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && /^hive-demo-(rows-|file-|srv$|accounts$|dir$)/.test(k)) drop.push(k); } // (dir: setup-friends.sql's directory goes with the accounts)
  for (const k of drop) localStorage.removeItem(k); // the id counters (hive-demo-seq-*) keep counting, like the database's
  localStorage.setItem("hive-demo-reset", JSON.stringify(info));
  return info;
}
if (DEMO) window.hiveReset = { RESET, RESET_WIPE, fetch: resetFetch, recheck: resetRecheck, demoReset,
  demoMissing: () => localStorage.setItem("hive-demo-reset", "missing"), demoUnset: () => localStorage.removeItem("hive-demo-reset") };

// ---------- boot ----------
async function main() {
  renderMe();
  if (!window.crypto || !crypto.subtle) {
    $("welcome").hidden = false;
    $("welcome").querySelector("p").textContent = "This browser can't do the encryption. Open the page over https in a recent browser.";
    $("welcome").querySelector(".row").hidden = true;
    return;
  }
  // was this Hive reset since the last visit? wipes the old account and servers here, tells the person
  // and says how to go on: before anything below reads the saved servers or decides on a first visit
  const resetThen = await resetBoot();
  renderGuestBar();
  // a true first visit (or a setup that a reload interrupted, like entering guest mode): the setup
  // wizard, and its step 1 before the identity exists (picking Guest must leave nothing behind here)
  // what the last reload was for: a guest moved in ("kept"), or left guest mode to sign in ("signin")
  let then = "";
  try { then = sessionStorage.getItem(THEN_KEY) || ""; sessionStorage.removeItem(THEN_KEY); } catch {}
  const setupAt = store.get(SETUP_STEP);
  // after a reset notice: "Create a new account" opens it at once, "Continue without" starts at the name
  if (resetThen || firstVisit() || (setupAt && !store.get(SETUP_DONE))) {
    applyTheme();
    const wiz = setupWizard({ step: setupAt || (resetThen === "device" ? "name" : "how"), signin: then === "signin", signup: resetThen === "signup" });
    if (then === "signin") then = "";
    await wiz.chosen;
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
  wireComfort();
  $("addServer").onclick = () => { const r = $("addServer").getBoundingClientRect(); addMenu(r.right + 8, r.top); };
  $("welcomeCreate").onclick = createFlow;
  $("welcomeJoin").onclick = joinFlow;
  $("serverMenu").onclick = () => { const s = cur(), r = $("serverMenu").getBoundingClientRect(); if (S.home) return homeMenu(r.left + 8, r.bottom); if (!s) return; serverMenuAt(s, r.left + 8, r.bottom); };
  $("addChannel").onclick = () => { if (S.home) return groupCreateFlow(); const s = cur(); if (!s) return; const r = $("addChannel").getBoundingClientRect(); newChannelMenu(s, r.left, r.bottom + 4); };
  $("dmMenuBtn").onclick = () => { const s = cur(); if (!s || !s.dm) return; const r = $("dmMenuBtn").getBoundingClientRect(); dmMenu(s, r.left, r.bottom + 4); };
  wireSideDrag();
  $("invite").onclick = () => { const s = cur(); if (s) copyInvite(s); };
  // right-click (a long press on phones): copy or show it as a QR code
  $("invite").oncontextmenu = (e) => {
    e.preventDefault();
    const s = cur(); if (!s) return;
    const r = $("invite").getBoundingClientRect();
    openMenu(r.left, r.bottom + 4, [{ label: "Copy invite link", icon: "🔗", run: () => copyInvite(s) }, { label: "Show QR code", icon: "▦", run: () => showInviteQr(s) }]);
  };
  $("bell").onclick = askNotify;
  // ⚙ and your name open Settings; right-click ⚙ for the quick menu (the avatar keeps the status menu)
  $("editMe").onclick = () => openUserSettings();
  $("editMe").oncontextmenu = (e) => { e.preventDefault(); const r = $("editMe").getBoundingClientRect(); settingsMenu(r.left, r.top - 8); };
  $("meText").onclick = () => openUserSettings();
  $("meText").tabIndex = 0;
  $("meText").setAttribute("role", "button");
  $("meText").setAttribute("aria-label", "User settings");
  $("meText").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openUserSettings(); } };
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
  wireProfiles();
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
    catch (err) { if (!err.quiet) console.error(err); toast(/upload|set up|too many messages|slowmode|permission|disappear/i.test(err.message || "") ? err.message : "Couldn't send, check your connection"); }
    finally { sending = false; btn.disabled = false; btn.classList.remove("busy"); ta.focus(); }
  };
  wireMsgExtras(); // after both composers: slash commands, preview, drafts, saved, inbox, message links

  const back = () => {
    if (document.hidden) return;
    const s = cur();
    if (!away() && s && s.current) {
      if (s.unread.has(s.current)) { s.unread.delete(s.current); renderRail(); renderSide(); }
      markSeen(s, s.current);
    }
    updateTitle();
    for (const sv of S.servers.values()) catchUp(sv);
    resetRecheck(5 * 60000); // a Hive reset while this tab was away
  };
  setInterval(() => { if (!document.hidden) resetRecheck(5 * 60000); }, 15 * 60000);
  document.addEventListener("visibilitychange", () => { for (const sv of S.servers.values()) trackMe(sv); });
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  window.addEventListener("online", back);
  window.addEventListener("hashchange", () => {
    const ml = msgLinkFromHash();
    if (ml) { clearHash(); jumpToLink(ml); return; }
    const inv = inviteFrom(location.hash); // a protected server's invite
    if (inv) { joinInvite(inv); return; }
    const sec = secretFrom(location.hash);
    const s = cur();
    if (!sec) return;
    if (s && s.secret === sec) clearHash();
    else { const known = [...S.servers.values()].find((x) => x.secret === sec); if (known) openServer(known.id); else joinSecret(sec); }
  });

  account.booted = accountBoot(); // checks the saved sign-in and loads GIF favorites, in the background
  if (GUEST) account.booted.then(renderGuestBar); // "saved to your account" needs the vault key, restored just now

  // load saved servers
  const saved = store.json("hive-servers", []);
  renderAll();
  await Promise.all(saved.map((x) => addServer(x.secret, x.name, x.at || 1).catch((e) => console.error(e))));
  const want = saved.map((x) => x.secret);
  S.order.sort((a, b) => want.indexOf(S.servers.get(a).secret) - want.indexOf(S.servers.get(b).secret));
  saveServers();
  await socialBoot().catch((e) => console.error(e)); // friends, DMs and groups, my inbox

  const hashSecret = location.hash.length > 1 ? secretFrom(location.hash) : null;
  const hashMsg = msgLinkFromHash(); // a message link (#msg=…), not an invite
  const hashInvite = inviteFrom(location.hash); // a protected server's invite (#i.…)
  if (location.hash.length > 1 && !hashSecret && !hashMsg && !hashInvite) toast("That invite link is incomplete");
  for (const j of pendingJoins()) startJoin(j).catch((e) => console.error(e)); // still waiting to be let in
  // the setup wizard is still open: the invite link becomes its last step ("Join this server")
  if ((hashInvite || hashSecret) && setupOpen()) { setupInvite(location.hash); clearHash(); renderAll(); }
  else if (hashInvite) {
    const last = store.get("hive-last");
    if (last && S.servers.has(last)) await openServer(last); else if (S.order.length) await openServer(S.order[0]); else renderAll();
    joinInvite(hashInvite);
  } else if (hashSecret) {
    const known = [...S.servers.values()].find((s) => s.secret === hashSecret);
    if (known) await openServer(known.id);
    else await joinSecret(hashSecret);
  } else {
    const last = store.get("hive-last");
    if (last && S.servers.has(last)) await openServer(last);
    else if (last === "home" || (!S.order.length && DM.social && (dmList().length || friendsList().length))) openHome();
    else if (S.order.length) await openServer(S.order[0]);
    else renderAll();
  }
  if (hashMsg) { clearHash(); jumpToLink(hashMsg); }
  accountAfterServers(); // identity and server list from my account (may switch identity and reload)
  bootDone();
  if (then === "kept") toast(account.user ? "This browser now uses your account " + account.user : "Your guest is now this browser's own");
  else if (then === "signin" && !setupOpen() && !account.token) accountDialog("signin");
}

// ---------- motion: small enter / exit animations ----------
// One layer over the rest of the UI (Web Animations + CSS, no library). Timings and the reduced-motion
// switch are CSS custom properties (--m-in, --m-out, --m-move... in the "motion" block of style.css), so
// Appearance > Animations (and the system setting) change everything in one place.
// - Dialogs: showModal / show / close are wrapped. Opening scales up from 0.96 toward what was clicked (a
//   bottom sheet slides up instead; the backdrop fades). close() still closes at once (open, returnValue, the
//   close event and focus are exactly as before); an inert, click-through "ghost" of it then fades out where
//   it was. Escape goes through close() too. remove() right after close() waits for the ghost.
// - Popups the code appends (.ctx menus and the emoji picker, the GIF panel, the side panels, the image
//   viewer, anything with a data-motion attribute) come in from where they were opened: the last click, or
//   the button that had focus. motion.out(el) plays that backwards, then removes the element (it loses its id
//   and stops taking input right away, so the next one can open while it fades).
// - New messages at the bottom, new reactions, rising badges, the typing line, the toast and settings
//   sections: see handle() and the toast observer below.
// - Things that toggle `hidden` (composer pop-ups, jump button, thread pane, side panels) are CSS only.
// data-motion values: pop | reveal | fade | from-bottom | from-top | from-left | from-right | none;
// data-motion-origin="x y" (fractions of the box) is where it grows from when nothing was clicked.
const motion = (() => {
  const root = document.documentElement;
  const now = () => performance.now();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const safe = (fn) => { try { return fn(); } catch (e) { console.error(e); } };
  const msOf = (v) => { v = String(v || "").trim(); const n = parseFloat(v); return !isFinite(n) ? 0 : /ms$/.test(v) ? n : /s$/.test(v) ? n * 1000 : n; };
  // the current timings; all 0 in a hidden tab (no frames run there, so nothing animates at all)
  function timing() {
    const cs = getComputedStyle(root), v = (k) => cs.getPropertyValue(k).trim();
    const off = document.hidden || typeof root.animate !== "function";
    const d = (k) => (off ? 0 : msOf(v(k)));
    return {
      in: d("--m-in"), big: d("--m-in-big"), out: d("--m-out"), outBig: d("--m-out-big"), quick: d("--m-quick"),
      move: v("--m-move") !== "0", ease: v("--m-ease") || "cubic-bezier(.2,.8,.2,1)", easeIn: v("--m-ease-in") || "cubic-bezier(.4,0,1,1)",
    };
  }

  // --- where things open from: the last click (or long press, right click), else the focused button
  let trig = null; // {x, y, el, t}
  const setTrig = (x, y, el) => { trig = { x, y, el, t: now() }; };
  addEventListener("pointerdown", (e) => setTrig(e.clientX, e.clientY, e.target), true);
  addEventListener("contextmenu", (e) => { if (e.clientX || e.clientY) setTrig(e.clientX, e.clientY, e.target); }, true);
  addEventListener("keydown", (e) => {
    const a = document.activeElement;
    const act = e.key === "Enter" || e.key === " " || e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
    if (act && a && a !== document.body && a.matches && !a.matches("textarea, input, select, [contenteditable]")) {
      const r = a.getBoundingClientRect();
      setTrig(r.left + r.width / 2, r.top + r.height / 2, a);
    } else if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) trig = null; // a shortcut: no origin
  }, true);
  const recent = () => (trig && now() - trig.t < 2000 ? trig : null);
  // the point inside box r to grow from (px from its top left): the trigger, else fb (fractions of the box)
  function originOf(r, fb = [0.5, 0.5]) {
    const p = recent();
    if (p) return [clamp(p.x, r.left, r.right) - r.left, clamp(p.y, r.top, r.bottom) - r.top];
    return [r.width * fb[0], r.height * fb[1]];
  }

  // --- keyframes: kind "pop" (scale from a point), "reveal" (a circle growing from a point into the box),
  // "slide" (a few px from an edge), "fade". Reduced motion: opacity only.
  function frames(kind, el, t, o) {
    if (!t.move || kind === "fade") return [{ opacity: 0 }, { opacity: 1 }];
    const x = o.ox || 0, y = o.oy || 0, at = `${x}px ${y}px`;
    if (kind === "pop") return [{ opacity: 0, scale: String(o.s || 0.94), transformOrigin: at }, { opacity: 1, scale: "1", transformOrigin: at }];
    if (kind === "slide") return [{ opacity: 0, translate: `${o.dx || 0}px ${o.dy || 0}px` }, { opacity: 1, translate: "0px 0px" }];
    if (kind === "reveal") {
      const w = el.offsetWidth, h = el.offsetHeight;
      const R = Math.ceil(Math.max(Math.hypot(x, y), Math.hypot(w - x, y), Math.hypot(x, h - y), Math.hypot(w - x, h - y))) + 2;
      return [{ opacity: 0, clipPath: `circle(0px at ${at})` }, { opacity: 1, offset: 0.3 }, { opacity: 1, clipPath: `circle(${R}px at ${at})` }];
    }
    return [{ opacity: 0 }, { opacity: 1 }];
  }
  const backwards = (kf) => kf.slice().reverse().map((k) => (k.offset == null ? k : { ...k, offset: 1 - k.offset }));
  // the image viewer: from the thumbnail's box (cropped like the thumbnail) to the full picture
  function flipFrames(F, R, radius) {
    const k = Math.max(R.width / F.width, R.height / F.height);
    const dx = R.left + R.width / 2 - (F.left + F.width / 2), dy = R.top + R.height / 2 - (F.top + F.height / 2);
    const ix = Math.max(0, (F.width - R.width / k) / 2), iy = Math.max(0, (F.height - R.height / k) / 2);
    return [
      { transformOrigin: "50% 50%", transform: `translate(${dx}px, ${dy}px) scale(${k})`, clipPath: `inset(${iy}px ${ix}px round ${radius / k}px)` },
      { transformOrigin: "50% 50%", transform: "translate(0px, 0px) scale(1)", clipPath: "inset(0px 0px round 6px)" },
    ];
  }

  const live = new WeakMap(); // el -> its running Animation
  const how = new WeakMap(); // el -> {kind, o}: how it came in (out plays it backwards)
  const leaving = new WeakSet();
  const seen = new WeakSet(); // already animated in
  // fn once: when the animation ends, is cancelled, or ms + 50 later (hidden tabs run no animation frames)
  function whenDone(a, ms, fn) {
    let done = false;
    const go = () => { if (done) return; done = true; clearTimeout(timer); safe(fn); };
    const timer = setTimeout(go, ms + 50);
    a.addEventListener("finish", go);
    a.addEventListener("cancel", go);
  }
  function play(el, kf, dur, easing, fill = "none") {
    const prev = live.get(el);
    if (prev) prev.cancel();
    const a = el.animate(kf, { duration: dur, easing, fill });
    live.set(el, a);
    return a;
  }
  const progress = (a) => (a && a.playState === "running" ? clamp((a.currentTime || 0) / (a.effect.getTiming().duration || 1), 0, 1) : 1);
  function animIn(el, kind, o = {}, dur) {
    const t = timing();
    dur = dur || t.in;
    how.set(el, { kind, o });
    if (!dur) return null;
    const a = play(el, frames(kind, el, t, o), dur, t.ease);
    whenDone(a, dur, () => { if (a.playState === "running") a.finish(); }); // never left half-way in
    return a;
  }

  // --- out: play it backwards, then remove it. For the app it is gone at once.
  function leave(el) {
    if (!el || leaving.has(el)) return;
    const t = timing(), rec = how.get(el), prev = live.get(el), p = progress(prev);
    if (prev) prev.cancel();
    if (!el.isConnected || !t.out) { el.remove(); return; }
    leaving.add(el);
    if (el.id) el.removeAttribute("id"); // $(id) now finds the next one, or nothing
    if (el.contains(document.activeElement)) document.activeElement.blur();
    el.inert = true;
    el.setAttribute("aria-hidden", "true");
    el.style.pointerEvents = "none";
    if (rec && rec.kind === "viewer") return viewerOut(el, t);
    const a = play(el, backwards(frames(rec ? rec.kind : "fade", el, t, rec ? rec.o : {})), t.out, t.easeIn, "forwards");
    if (p < 1) a.currentTime = t.out * (1 - p); // closed while still coming in: go back from where it is
    whenDone(a, t.out, () => el.remove());
  }

  // --- popups added to the page
  const AUTO = [[".ctx.picker", "reveal", [0, 1]], [".ctx", "pop", [0, 0]], [".gif-panel", "reveal", [1, 1]], [".mf-panel", "reveal", [1, 0]]];
  const EDGE = { "from-bottom": [0, 12], "from-top": [0, -12], "from-left": [-12, 0], "from-right": [12, 0] };
  const POPUPS = ".ctx, .gif-panel, .mf-panel, .viewer, [data-motion]";
  function enter(el, force) {
    if ((seen.has(el) && !force) || leaving.has(el) || !el.isConnected) return;
    seen.add(el);
    if (el.matches(".viewer")) return viewerIn(el);
    let kind = null, fb = [0.5, 0.5];
    const o = {};
    const dm = el.getAttribute("data-motion");
    if (dm != null) {
      if (dm === "none") return;
      kind = EDGE[dm] ? "slide" : ["reveal", "fade"].includes(dm) ? dm : "pop";
      if (EDGE[dm]) [o.dx, o.dy] = EDGE[dm];
      const f = (el.getAttribute("data-motion-origin") || "").trim().split(/[\s,]+/).map(Number);
      if (f.length === 2 && f.every((n) => isFinite(n))) fb = f;
    } else {
      const hit = AUTO.find(([sel]) => el.matches(sel));
      if (!hit) return;
      [, kind, fb] = hit;
    }
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return; // not displayed
    [o.ox, o.oy] = originOf(r, fb);
    animIn(el, kind, o, kind === "reveal" ? timing().big : 0);
  }

  // --- the image viewer: zooms from the clicked thumbnail and back into it
  const viewerFrom = new WeakMap(), viewerBg = new WeakMap();
  function thumbOf() {
    const p = recent(), el = p && p.el;
    if (!el || !el.isConnected || !el.closest) return null;
    const img = el.tagName === "IMG" ? el : el.querySelector ? el.querySelector("img") : null;
    return img && img.isConnected && img.getBoundingClientRect().width ? img : null;
  }
  const radiusOf = (el) => Math.max(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, el.parentElement ? parseFloat(getComputedStyle(el.parentElement).borderTopLeftRadius) || 0 : 0);
  function viewerIn(v) {
    const t = timing(), img = v.querySelector("img"), bar = v.querySelector(".viewer-bar"), from = thumbOf();
    how.set(v, { kind: "viewer" });
    viewerFrom.set(v, from);
    if (!t.in) return;
    const bg = v.animate([{ opacity: 0 }, { opacity: 1 }], { duration: t.big, easing: t.ease, pseudoElement: "::before" });
    viewerBg.set(v, bg);
    whenDone(bg, t.big, () => { if (bg.playState === "running") bg.finish(); });
    if (bar) animIn(bar, "slide", { dx: 0, dy: 8 });
    if (!img) return;
    // the picture loads after the viewer opens: keep it invisible until it has a size, then zoom it in
    const t0 = now(), WAIT = 800;
    const hold = play(img, [{ opacity: 0 }, { opacity: 0 }], WAIT, "linear");
    const stop = setTimeout(() => hold.cancel(), WAIT + 50);
    const go = () => {
      clearTimeout(stop);
      if (live.get(img) !== hold) return;
      hold.cancel();
      if (!v.isConnected || leaving.has(v) || now() - t0 > WAIT) return;
      const F = img.getBoundingClientRect();
      if (!F.width || !F.height) return;
      const R = from && from.isConnected ? from.getBoundingClientRect() : null;
      if (t.move && R && R.width && R.height) {
        const a = play(img, flipFrames(F, R, radiusOf(from)), t.big, t.ease);
        whenDone(a, t.big, () => { if (a.playState === "running") a.finish(); });
      } else animIn(img, t.move ? "pop" : "fade", { ox: F.width / 2, oy: F.height / 2, s: 0.96 });
    };
    if (img.complete && img.naturalWidth) go();
    else {
      img.addEventListener("load", go, { once: true });
      img.addEventListener("error", () => { clearTimeout(stop); hold.cancel(); }, { once: true });
    }
  }
  function viewerOut(v, t) {
    const img = v.querySelector("img"), bar = v.querySelector(".viewer-bar"), from = viewerFrom.get(v), dur = t.outBig;
    const bg0 = viewerBg.get(v);
    const p = progress(bg0);
    if (bg0) bg0.cancel();
    const bg = v.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, easing: t.easeIn, fill: "forwards", pseudoElement: "::before" });
    if (p < 1) bg.currentTime = dur * (1 - p);
    if (bar) { const b = live.get(bar); if (b) b.cancel(); play(bar, backwards(frames("slide", bar, t, { dx: 0, dy: 8 })), dur, t.easeIn, "forwards"); }
    if (img) {
      const i = live.get(img);
      if (i) i.cancel();
      const F = img.getBoundingClientRect();
      const R = from && from.isConnected ? from.getBoundingClientRect() : null;
      const onScreen = R && R.width && R.height && R.bottom > 0 && R.top < innerHeight && R.right > 0 && R.left < innerWidth;
      if (F.width && F.height) {
        const kf = t.move && onScreen ? flipFrames(F, R, radiusOf(from)) : frames(t.move ? "pop" : "fade", img, t, { ox: F.width / 2, oy: F.height / 2, s: 0.96 });
        play(img, backwards(kf), dur, t.easeIn, "forwards");
      }
    }
    whenDone(bg, dur, () => v.remove());
  }

  // --- dialogs
  const DP = window.HTMLDialogElement && HTMLDialogElement.prototype;
  const realRemove = Element.prototype.remove;
  const ghosts = new Map(); // closed dialog -> its fading ghost
  const opened = new WeakMap(); // dialog -> {kind, o} of its last opening
  const tabState = new WeakMap(); // dialog -> settings section state (see sections())
  const GHOST_VARS = ["--mg-l", "--mg-t", "--mg-w", "--mg-h", "--mg-d", "--mg-ox", "--mg-oy"];
  function dialogIn(dlg, modal) {
    const t = timing();
    if (!t.in) return;
    if (modal) dlg.setAttribute("data-m-in", ""); // fades the ::backdrop (CSS)
    // after the caller's own code: it may still move the dialog (the profile card sits next to the click)
    queueMicrotask(() => safe(() => {
      if (!dlg.open) { dlg.removeAttribute("data-m-in"); return; }
      const r = dlg.getBoundingClientRect(), W = innerWidth, H = innerHeight;
      const full = r.width >= W - 2 && r.height >= H - 2;
      let kind = "pop";
      const o = {};
      if (!full && r.width >= W - 2 && r.bottom >= H - 2) { kind = "slide"; o.dx = 0; o.dy = 12; } // a bottom sheet
      else {
        [o.ox, o.oy] = originOf(r);
        const cs = getComputedStyle(dlg);
        // placed by the code next to something (a popover, like the profile card): a bit more scale
        o.s = !full && parseFloat(cs.marginTop) === 0 && parseFloat(cs.marginLeft) === 0 ? 0.92 : 0.96;
      }
      opened.set(dlg, { kind, o });
      sections(dlg, t); // a settings page: remember its section, so the next switch can animate
      const dur = full ? t.big : t.in;
      const a = play(dlg, frames(kind, dlg, t, o), dur, t.ease);
      whenDone(a, dur, () => { dlg.removeAttribute("data-m-in"); if (a.playState === "running") a.finish(); });
    }));
  }
  function ghostOut(dlg, look, t, p) {
    const r = look.r;
    if (!r.width || !r.height) return;
    const g = { at: now(), anims: [], timer: 0, bd: null, id: null, removeLater: false, inert: dlg.inert };
    ghosts.set(dlg, g);
    const vals = [r.left + "px", r.top + "px", r.width + "px", r.height + "px", look.display === "none" ? "block" : look.display, look.ovx, look.ovy];
    GHOST_VARS.forEach((k, i) => dlg.style.setProperty(k, vals[i]));
    dlg.setAttribute("data-m-ghost", "");
    dlg.inert = true;
    const full = r.width >= innerWidth - 2 && r.height >= innerHeight - 2, dur = full ? t.outBig : t.out;
    if (look.bd && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(look.bd)) {
      const b = document.createElement("div");
      b.className = "m-bd-ghost";
      b.style.background = look.bd;
      document.body.append(b);
      g.bd = b;
      const ba = b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, easing: "linear", fill: "forwards" });
      if (p < 1) ba.currentTime = dur * (1 - p);
      g.anims.push(ba);
    }
    const w = opened.get(dlg) || { kind: "pop", o: { ox: r.width / 2, oy: r.height / 2, s: 0.96 } };
    const a = dlg.animate(backwards(frames(w.kind, dlg, t, w.o)), { duration: dur, easing: t.easeIn, fill: "forwards" });
    if (p < 1) a.currentTime = dur * (1 - p);
    g.anims.push(a);
    a.addEventListener("finish", () => endGhost(dlg));
    g.timer = setTimeout(() => endGhost(dlg), dur + 50);
  }
  // keep: it is being shown again (do not remove it, even if remove() was called meanwhile)
  function endGhost(dlg, keep) {
    const g = ghosts.get(dlg);
    if (!g) return;
    ghosts.delete(dlg);
    clearTimeout(g.timer);
    for (const a of g.anims) safe(() => a.cancel());
    if (g.bd) g.bd.remove();
    dlg.removeAttribute("data-m-ghost");
    for (const k of GHOST_VARS) dlg.style.removeProperty(k);
    if (dlg.getAttribute("style") === "") dlg.removeAttribute("style");
    dlg.inert = g.inert;
    if (g.id && !dlg.id) dlg.id = g.id;
    if (g.removeLater && !keep) realRemove.call(dlg);
  }
  if (DP && DP.showModal && DP.close && !DP.close.motion) {
    const realShowModal = DP.showModal, realShow = DP.show, realClose = DP.close;
    const wrapOpen = (real, modal) => function (...args) {
      const was = this.open, g = ghosts.get(this), again = g && now() - g.at < 32; // closed and reopened in one go
      if (g) safe(() => endGhost(this, true));
      const res = real.apply(this, args);
      if (!was && this.open && !again) safe(() => dialogIn(this, modal));
      return res;
    };
    DP.showModal = wrapOpen(realShowModal, true);
    if (realShow) DP.show = wrapOpen(realShow, false);
    DP.close = function (...args) {
      if (!this.open || !this.isConnected) return realClose.apply(this, args);
      const t = timing();
      let look = null, p = 1;
      if (t.out) safe(() => {
        handle(mo.takeRecords()); // changes made before closing are not "the content changed while fading"
        const cs = getComputedStyle(this);
        let modal = true;
        try { modal = this.matches(":modal"); } catch {}
        let bd = null;
        if (modal) { try { bd = getComputedStyle(this, "::backdrop").backgroundColor; } catch {} }
        look = { r: this.getBoundingClientRect(), display: cs.display, ovx: cs.overflowX, ovy: cs.overflowY, bd: modal ? bd || "rgba(0, 0, 0, 0.5)" : null };
        const a = live.get(this);
        p = progress(a);
        if (a) a.cancel();
      });
      this.removeAttribute("data-m-in");
      tabState.delete(this);
      const res = realClose.apply(this, args);
      if (look && !this.open) safe(() => ghostOut(this, look, t, p));
      return res;
    };
    DP.close.motion = true;
    // dialog.remove() right after close(): it goes once the ghost has faded (it loses its id at once)
    DP.remove = function (...args) {
      const g = ghosts.get(this);
      if (g && !this.open) {
        if (!g.removeLater) { g.removeLater = true; if (this.id) { g.id = this.id; this.removeAttribute("id"); } }
        return;
      }
      return realRemove.apply(this, args);
    };
    // Escape: when nothing stops it, close through close() above so it fades too
    document.addEventListener("cancel", (e) => {
      const d = e.target;
      if (!(d instanceof HTMLDialogElement)) return;
      d.addEventListener("cancel", (ev) => { if (ev === e && !ev.defaultPrevented && d.open) d.close(); }, { once: true });
    }, true);
  }

  // --- settings pages (server, channel, user settings): a section switch crossfades; on a phone, opening a
  // section from the list slides it in from the right and going back slides the list in from the left
  const shown = (el) => !!el && el.getClientRects().length > 0;
  function sections(d, t) {
    const nav = d.querySelector("nav"), pane = d.querySelector(".us-scroll, .srv-content, [role=tabpanel]");
    if (!nav || !pane) return;
    const on = nav.querySelector(".on, [aria-current=page], [role=tab][aria-selected=true]");
    const st = { label: on ? on.textContent : "", nav: shown(nav), pane: shown(pane) };
    const was = tabState.get(d);
    tabState.set(d, st);
    if (!was || !t.in) return;
    if (st.nav && st.pane) { // side by side: a quick crossfade of the section
      if (st.label !== was.label && t.quick) play(pane, [{ opacity: 0.35 }, { opacity: 1 }], t.quick, t.ease);
    } else if (st.pane && !was.pane) animIn(pane, "slide", { dx: 12, dy: 0 });
    else if (st.nav && !was.nav) animIn(nav, "slide", { dx: -12, dy: 0 });
  }

  // --- everything else that appears: one observer for the page
  const logCtx = new Map(); // log id -> what it shows (server:channel, or the thread)
  function ctxOf(id) {
    return safe(() => {
      if (id === "log") { const s = cur(); return s ? s.id + ":" + s.current : ""; }
      return T.id ? "t:" + T.id : "";
    }) || "";
  }
  const reactSeen = new Map(); // log|message id -> the reactions it had
  const chipKey = (c) => { const f = c.firstElementChild; return (f && (f.textContent || (f.querySelector("img") || {}).alt)) || c.textContent; };
  function reactions(log, rows, pop, t) {
    if (reactSeen.size > 4000) reactSeen.clear();
    for (const row of rows) {
      if (!row.dataset || !row.dataset.id) continue;
      const key = log.id + "|" + row.dataset.id, chips = [...row.querySelectorAll(".react")];
      const now_ = new Set(chips.map(chipKey)), before = reactSeen.get(key);
      reactSeen.set(key, now_);
      if (!pop || !before || !t.in) continue;
      for (const c of chips) {
        if (before.has(chipKey(c))) continue;
        if (t.move) play(c, [{ opacity: 0, scale: "0.6" }, { opacity: 1, scale: "1.08", offset: 0.6 }, { opacity: 1, scale: "1" }], t.big, t.ease);
        else play(c, [{ opacity: 0 }, { opacity: 1 }], t.in, t.ease);
      }
    }
  }
  // badges: pop when the number goes up (keyed by what they count, since lists are redrawn)
  const badgeSeen = new Map(); // scope id -> Map(key -> n)
  const HOLDERS = "[data-server], [data-channel], [data-thread], [data-folder]";
  function badges(scope, t) {
    const prev = badgeSeen.get(scope.id), next = new Map();
    const list = scope.matches(".badge, .mf-badge") ? [scope] : scope.querySelectorAll(HOLDERS);
    for (const h of list) {
      const b = h === scope ? h : h.querySelector(":scope > .badge, :scope > .mf-badge");
      const n = !b || b.hidden ? 0 : parseInt(b.textContent, 10) || 0;
      const a = h.dataset || {};
      const key = h.tagName + ":" + (a.server || "") + ":" + (a.channel || "") + ":" + (a.thread || "") + ":" + (a.folder || "");
      const before = prev ? prev.get(key) : undefined;
      next.set(key, n);
      if (b && before !== undefined && n > before && t.move && t.big && shown(b))
        play(b, [{ scale: "1" }, { scale: "1.25", offset: 0.35 }, { scale: "1" }], t.big, "ease-out");
    }
    badgeSeen.set(scope.id, next);
  }
  const BADGE_SCOPES = "#serverList, #channelList, #log, #threadLog, #inboxBadge";
  const isOurs = (n) => leaving.has(n) || (n.nodeType === 1 && (n.classList.contains("m-bd-ghost") || n.id === "toast"));
  let typingWas = "";
  function handle(recs) {
    if (!recs || !recs.length) return;
    const t = timing();
    const logs = new Map(), scopes = new Set(), dialogs = new Set(), added = [];
    let typing = false;
    for (const r of recs) {
      const tg = r.target;
      if (tg.nodeType !== 1) continue;
      // a dialog that is fading out but whose content changed: stop the ghost (it would show the change)
      if (ghosts.size) {
        const d = tg.closest("dialog");
        if (d && ghosts.has(d) && !d.open && (r.type === "attributes" || ![...r.addedNodes, ...r.removedNodes].every(isOurs))) endGhost(d);
      }
      const sc = tg.closest(BADGE_SCOPES);
      if (sc) scopes.add(sc);
      if (r.type === "attributes") { // hidden
        if (!tg.hidden && tg.hasAttribute("data-motion")) added.push([tg, true]);
        // hidden, but still fading out (CSS): it must not keep the focus, as it would not have before
        else if (tg.hidden && tg.contains(document.activeElement)) document.activeElement.blur();
        continue;
      }
      if (tg.id === "typing") typing = true;
      if (r.removedNodes.length) { const d = tg.closest("dialog[open]"); if (d) dialogs.add(d); }
      if (tg.id === "log" || tg.id === "threadLog") {
        let L = logs.get(tg);
        if (!L) logs.set(tg, (L = { full: false, rows: [], inner: new Set() }));
        if (r.removedNodes.length) L.full = true;
        for (const n of r.addedNodes) if (n.nodeType === 1) L.rows.push(n);
      } else {
        const lg = tg.closest("#log, #threadLog");
        if (lg) {
          let L = logs.get(lg);
          if (!L) logs.set(lg, (L = { full: false, rows: [], inner: new Set() }));
          const row = tg.closest(".msg[data-id]");
          if (row) L.inner.add(row);
        }
      }
      for (const n of r.addedNodes) if (n.nodeType === 1) added.push([n, false]);
    }
    for (const [n, force] of added) {
      if (!n.isConnected) continue;
      if (n.matches(POPUPS)) enter(n, force);
      else if (n.firstElementChild && !n.closest("#log, #threadLog")) for (const m of n.querySelectorAll("[data-motion]")) enter(m);
    }
    for (const [log, L] of logs) {
      const ctx = ctxOf(log.id), was = logCtx.get(log.id);
      const full = L.full || L.rows.includes(log.firstElementChild);
      if (full) {
        logCtx.set(log.id, ctx);
        const switched = ctx !== was;
        // another channel or thread: a quick fade of the log
        if (switched && was && ctx && t.quick && t.move) play(log, [{ opacity: 0.4 }, { opacity: 1 }], t.quick, t.ease);
        reactions(log, log.querySelectorAll(".msg[data-id]"), !switched, t);
        continue;
      }
      // a few new messages at the bottom, while the bottom is in view: slide up into place
      const rows = L.rows.filter((n) => n.isConnected && n.parentNode === log);
      const atEnd = rows.length && rows.length <= 4 && rows.every((n) => !n.nextElementSibling || rows.includes(n.nextElementSibling));
      if (atEnd && t.in && log.scrollHeight - log.scrollTop - log.clientHeight < 150 && shown(log))
        for (const n of rows) if (n.matches(".msg, .day")) animIn(n, "slide", { dx: 0, dy: 8 });
      reactions(log, [...rows.filter((n) => n.matches(".msg[data-id]")), ...L.inner], true, t);
    }
    for (const sc of scopes) if (sc.isConnected) badges(sc, t);
    for (const d of dialogs) if (d.open) sections(d, t);
    if (typing) {
      const el = $("typing"), txt = el ? el.textContent : "";
      if (txt && !typingWas && t.in) animIn(el, "slide", { dx: 0, dy: 4 });
      typingWas = txt;
    }
  }
  const mo = new MutationObserver((recs) => safe(() => handle(recs)));
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });

  // --- the toast: a circle growing from the bottom middle (it is always in the page; .show toggles it)
  const toastEl = $("toast");
  if (toastEl) {
    let on = toastEl.classList.contains("show");
    new MutationObserver(() => safe(() => {
      const now_ = toastEl.classList.contains("show");
      if (now_ === on) return;
      on = now_;
      const t = timing(), dur = on ? t.in : t.out, prev = live.get(toastEl), p = progress(prev);
      if (prev) prev.cancel();
      if (!dur) return;
      const w = toastEl.offsetWidth, h = toastEl.offsetHeight;
      const kf = t.move
        ? [{ opacity: 0, translate: "0px 6px", clipPath: `circle(0px at ${w / 2}px ${h}px)` }, { opacity: 1, offset: 0.3 },
          { opacity: 1, translate: "0px 0px", clipPath: `circle(${Math.ceil(Math.hypot(w / 2, h)) + 2}px at ${w / 2}px ${h}px)` }]
        : [{ opacity: 0 }, { opacity: 1 }];
      const a = play(toastEl, on ? kf : backwards(kf), dur, on ? t.ease : t.easeIn);
      if (p < 1) a.currentTime = dur * (1 - p);
      whenDone(a, dur, () => { if (a.playState === "running") a.finish(); });
    })).observe(toastEl, { attributes: true, attributeFilter: ["class"] });
  }

  // CSS enter animations (@starting-style) only after the first screen is up, not on page load, and not in
  // a hidden tab (no frames run there to finish a transition)
  const ready = () => root.classList.toggle("m-ready", !document.hidden);
  setTimeout(() => { ready(); document.addEventListener("visibilitychange", ready); }, 600);

  // in: animate el in now (kind: pop | reveal | fade | from-bottom... as data-motion), out: animate out + remove
  return {
    in(el, kind = "pop") { if (el && kind) { el.setAttribute("data-motion", kind); seen.delete(el); safe(() => enter(el)); } },
    out(el) { safe(() => leave(el)); },
  };
})();

main();
})();
