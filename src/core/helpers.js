import { channelSlug, clean, enc } from "../shared/basics.js";
import { $, cfg, DEMO } from "./constants.js";
import { floatHost } from "../kit/float.js";
import { ask } from "../ui/dialogs.js";
import { keyCombo } from "../settings/keys.js";
import { MOD_KEY } from "../settings/shortcuts.js";

// ---------- helpers ----------
// (both run for every row's iv, ct, signature and key at load: a byte string in chunks / a plain loop is the same
// result as the per-character iterator and callback they used, 2x and 9x faster)
export function b64u(bytes) {
  let s = "";
  if (bytes instanceof Uint8Array) for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  else for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64u(str) {
  str = str.replace(/-/g, "+").replace(/_/g, "/");
  while (str.length % 4) str += "=";
  const bin = atob(str), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const rand = (n) => b64u(crypto.getRandomValues(new Uint8Array(n)));
// ?demo=alice / ?demo=bob: a test identity per tab. It gets its own copy of every per-user key
// (name, sender ids, saved servers, settings...), while the shared demo "database"
// (hive-demo-*) stays common, so two tabs act as two different people in the same servers.
// Plain ?demo (or a real setup) uses the keys as they are.
// A bare ?demo on a Hive that has a real database (a link someone sent) gets its own person "demo" too: with the
// device's own keys, the demo's account check found no session and signed the real account out.
export const DEMO_USER = DEMO ? ((new URLSearchParams(location.search).get("demo") || "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 20)
  || (cfg.supabaseUrl && cfg.supabaseAnonKey ? "demo" : "")) : "";
export const userKey = (k) => (DEMO_USER && !k.startsWith("hive-demo-") ? "hive-as-" + DEMO_USER + ":" + k : k);
// Guest mode (see "guest mode and the setup wizard"): a throwaway person that lives in this tab's
// sessionStorage only, under GUEST_PRE, marked by GUEST_PRE + "on". Every per-user key goes there
// instead of localStorage, so a guest never reads or writes the device's own identity, servers or
// settings. The demo's shared "database" (hive-demo-*) stays in localStorage, like for everyone.
export const GUEST_PRE = "hive-guest" + (DEMO_USER ? "-as-" + DEMO_USER : "") + ":";
export const GUEST = (() => { try { return sessionStorage.getItem(GUEST_PRE + "on") === "1"; } catch { return false; } })();
const guestKey = (k) => GUEST && !k.startsWith("hive-demo-");
export const store = {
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
// opt (optional): {action: button text, run(), undo: true when the button takes back what was just done (Ctrl+Z does it too, while
// the line is there and no text box has the focus), ms: how long it stays}
export function toast(text, opt) {
  // kept by reference: a dialog that redraws (textContent = "") may have taken it out of the page
  const t = toast.el || (toast.el = $("toast"));
  // inside the top open dialog (the top layer), so it also shows over full-screen dialogs
  const host = floatHost();
  if (t.parentNode !== host) host.append(t);
  t.textContent = text;
  toast.opt = opt || null;
  t.classList.toggle("act", !!(opt && opt.action));
  if (opt && opt.action) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "toast-act"; b.textContent = opt.action;
    if (opt.undo && !isTouch && !inText()) { const k = document.createElement("kbd"); k.textContent = MOD_KEY + "+Z"; b.append(k); b.setAttribute("aria-label", `${opt.action}, ${k.textContent}`); }
    b.onclick = () => { t.classList.remove("show"); opt.run(); };
    t.append(" ", b);
  }
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), Math.max((opt && opt.ms) || 2200, Math.min(9000, 900 + String(text).length * 50))); // (as long as it takes to read it)
}
// is that line, with this opt, still there?
export const toastOn = (opt) => !!opt && toast.opt === opt && toast.el.classList.contains("show");
const inText = () => document.activeElement.matches("textarea, [contenteditable], input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=button])");
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || !toastOn(toast.opt) || !toast.opt.undo || keyCombo(e) !== "Mod+Z" || inText()) return;
  e.preventDefault();
  toast.el.querySelector(".toast-act").click();
});
// somebody else's words in a sentence of Hive's, in quotes. Their own quotation marks become single ones: else they could close
// Hive's and go on as if Hive said the rest
export const quoted = (text) => `“${String(text).replace(/["“”„‟″‶ʺ˝❝❞〝〞〟＂]/g, "'")}”`;
// run(x) for each of a list, in its order and at most n at the same time
export async function sideBySide(list, n, run) {
  const left = [...list];
  await Promise.all(Array.from({ length: Math.min(n, left.length) }, async () => { while (left.length) await run(left.shift()); }));
}
export function colorFor(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 45% 45%)`;
}
export function initials(name) {
  const parts = clean(name, 40).split(" ").filter(Boolean);
  if (!parts.length) return "?";
  return ([...parts[0]][0] + (parts[1] ? [...parts[1]][0] : "")).toUpperCase();
}
// the name of a server or a channel in the name of a file, written like a channel's. At most 100 bytes: the file's whole name can
// have 255, and there are two of these in it
export function fileWord(name, none) {
  let t = "", n = 0;
  for (const c of channelSlug(name, "")) if ((n += enc.encode(c).length) <= 100) t += c;
  return t.replace(/-+/g, "-").replace(/^-|-$/g, "") || none;
}
export function inviteUrl(secret) { return location.origin + location.pathname + "#" + secret; }
// The secret never stays in the address bar (screen sharing, screenshots). The visit itself stays in the browser's
// history with the full link: replaceState can't take that out (docs/security-model.md).
// Keeps ?demo=... so a demo tab stays a demo tab.
export function clearHash() { if (location.hash) history.replaceState(history.state, "", location.pathname + location.search); } // (keeps the back/forward place: navNote)
export function secretFrom(text) {
  const s = String(text || "").trim();
  const frag = s.includes("#") ? s.slice(s.lastIndexOf("#") + 1) : s;
  try { return unb64u(frag).length === 32 ? frag : null; } catch { return null; }
}
// → did it work? (false: a window shows the text, to copy it by hand)
export async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); } catch { ask({ title: "Copy this", value: text, max: 4000 }); return false; }
  toast(msg || "Copied");
  return true;
}
export const isTouch = matchMedia("(hover: none)").matches;
// how full a slider's track is drawn (base.css "one slider"): call it after every change of its value
export const rangeFill = (r) => r.style.setProperty("--p", String((r.value - r.min) / (r.max - r.min || 1)));
