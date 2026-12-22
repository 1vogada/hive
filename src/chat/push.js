import { enc } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { cfg, DEMO } from "../core/constants.js";
import { b64u, GUEST, hex, store, toast, unb64u } from "../core/helpers.js";
import { ID } from "../core/identity.js";
import { getSb, netFetch } from "../core/transport.js";
import { S } from "../core/state.js";
import { fmSwitch } from "../kit/form.js";
import { can, rolesOf } from "../server/governance.js";
import { curEpoch, gated, locked, sleep, writeToken } from "../protected/keys.js";
import { rosterAll } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { nickOf } from "../people/nicknames.js";
import { EVERYONE_RE } from "./incoming.js";
import { channelMode } from "../channels/notify-types.js";
import { threadsIn } from "../threads/rules.js";
import { prefs } from "../settings/prefs.js";
import { notifLevel } from "../settings/notify-levels.js";
import { dmShown } from "../dm/names.js";
import { isInstalledApp } from "../ui/install-app.js";

// ---------- notifications while Hive is closed (web push) ----------
// Off by default, per device: Settings → Notifications & Sounds. docs/push.md, setup-devices.sql (d),
// supabase/functions/push.
//
// A device that turns them on leaves its browser maker's push address in the database with a list of tags: one hash per
// channel it wants to hear about, made from the server's key, so only its members can make the same one. When I send
// something, my Hive hands the tags it is about to the function "push", which sends everyone subscribed an EMPTY push.
// So neither the database, the function nor Google / Apple / Mozilla learn who wrote, where or what: the phone shows
// "New message" and Hive has the rest when it opens. What they can see: that some device wants the same tags as another,
// and when one is used. The subscription isn't tied to an account.
//   tag = b64u(sha256("hive/push/v1|" + base + "|" + what))[:22], base = the server's write token of its current key
//   version (protected: someone kicked can't ring anybody any more) or its secret
//   what: c|channel  every message (level All)      m|channel|uid  a message that @mentions uid (level Only @mentions)
//         e|channel  one that pings everyone         i|channel      an /important one (also when muted)
//         t|thread   a message in a thread I'm in
// The app says no to a push itself while it's open somewhere (sw.js asks it), and in quiet hours or Do not disturb.
const PUSH_KEY = "hive-push"; // {sec: this browser's secret (its row in the database), sig: what the row says, at}
const PUSH_STATE = "push-state"; // in the cache "hive-push", for sw.js: {quiet, dnd, badge}
const PUSH = { pub: undefined, asked: 0, busy: null, err: "", last: new Map(), memo: new Map() };
const pushMine = () => store.json(PUSH_KEY, null);
const pushCan = () => !GUEST && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
async function pushTag(base, what) {
  const k = base + "|" + what;
  if (PUSH.memo.size > 5000) PUSH.memo.clear();
  if (!PUSH.memo.has(k)) PUSH.memo.set(k, b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("hive/push/v1|" + k)))).slice(0, 22));
  return PUSH.memo.get(k);
}
const pushBase = async (s) => (gated(s) ? await writeToken(s, curEpoch(s)) : s.secret);
async function pushSelf() { // my own devices' tag: only they can make it
  const id = store.json("hive-identity", null);
  return pushTag("self|" + (id && id.priv ? id.priv.d : ""), ID.uid);
}
// the key pushes are signed with, null when this Hive has none (no setup-devices.sql, or the function never ran)
async function pushPub() {
  if (PUSH.pub || Date.now() - PUSH.asked < 30 * 60000) return PUSH.pub || null;
  PUSH.asked = Date.now();
  try { PUSH.pub = DEMO ? store.get("hive-demo-push-pub") : (await getSb().rpc("hive_push_info")).data || null; } catch { PUSH.pub = null; }
  return PUSH.pub;
}

// --- after a message of mine went out
export function pushPing(s, chId, t, m) { pushPing1(s, chId, t, m).catch((e) => console.error(e)); }
async function pushPing1(s, chId, t, m) {
  if ((m.k && m.k !== "msg") || m.sl === true || m.at || channelMode(s, chId) === "silent" || !(await pushPub())) return;
  const text = String(m.t || ""), what = [t ? "t|" + t.id : "c|" + chId], place = what[0];
  if (m.im === true || channelMode(s, chId) === "important") what.push("i|" + chId);
  if (!s.dm && text.includes("@")) {
    if (EVERYONE_RE.test(text) && can(s, s.me, P.MENTION_EVERYONE, chId)) what.push("e|" + chId);
    else for (const uid of pushNamed(s, text).slice(0, 50)) what.push(`m|${chId}|${uid}`);
  }
  // a burst of messages rings once (the database holds back per device too)
  if (what.length === 1 && Date.now() - (PUSH.last.get(place) || 0) < 15000) return;
  PUSH.last.set(place, Date.now());
  const base = await pushBase(s), body = { tags: await Promise.all(what.map((w) => pushTag(base, w))), skip: await pushSelf() };
  if (DEMO) { (window.hivePushed ||= []).push(body); return; }
  await netFetch(cfg.supabaseUrl + "/functions/v1/push", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", apikey: cfg.supabaseAnonKey }, body: JSON.stringify(body) }).catch(() => {});
}
// who "@Name" and "@Role" in a text are, by the rules mentionsMe goes by
const pushAt = (name, text) => !!name && new RegExp("(^|[^\\w@])@" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", "iu").test(text);
function pushNamed(s, text) {
  if (!s.g) return [];
  const all = can(s, s.me, P.MENTION_EVERYONE), roles = [...s.g.roles.values()].filter((r) => (r.mentionable || all) && r.id !== "everyone" && pushAt(r.name, text)).map((r) => r.id);
  return rosterAll(s).filter((m) => m.uid !== s.me && (pushAt(m.name, text) || pushAt(nickOf(s, m.uid), text) || rolesOf(s.g, m.uid).some((r) => roles.includes(r)))).map((m) => m.uid);
}

// --- this device's subscription
async function pushTags() {
  const out = [await pushSelf()];
  for (const s of S.servers.values()) {
    if (!s.g || locked(s) || (s.dm && !dmShown(s))) continue;
    const base = await pushBase(s), add = async (w) => out.push(await pushTag(base, w));
    for (const id of s.chOrder) {
      if (!s.channels.has(id) || !canSee(s, id) || channelMode(s, id) === "silent") continue;
      const l = notifLevel(s, id);
      if (l === "all") {
        await add("c|" + id);
        for (const t of threadsIn(s, id)) if (t.mine && !t.closed) await add("t|" + t.id);
      }
      if (l !== "none" && !s.dm) { await add(`m|${id}|${s.me}`); await add("e|" + id); }
      if (l !== "all") await add("i|" + id);
    }
  }
  return [...new Set(out)].slice(0, 2000);
}
// tells the database when something about it changed (levels, channels, a new key), and once a week that it's still here
async function pushSync(force = false) {
  const me = pushMine();
  if (!me || !pushCan() || !S.serversLoaded) return;
  await pushTell();
  const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  if (!sub) { if (!force) return pushAgain(); throw new Error("this browser gave no push address"); }
  if (performance.now() < 120000 && [...S.servers.values()].some((s) => !s.ready && !s.gone)) return; // still loading: half a list would turn the rest off
  const tags = await pushTags(), sig = [sub.endpoint, ...tags.sort()].join(" ");
  const h = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(sig))));
  if (!force && me.sig === h && Date.now() - me.at < 7 * 864e5) return;
  await pushRpc({ p_secret: me.sec, p_endpoint: sub.endpoint, p_tags: tags });
  if (pushMine()) store.set(PUSH_KEY, JSON.stringify({ ...me, sig: h, at: Date.now() }));
}
async function pushRpc(args) {
  if (DEMO) { window.hivePushRow = args; return; }
  const { error } = await getSb().rpc("hive_push_set", args);
  if (error) throw new Error(error.message);
}
// quiet hours and Do not disturb for sw.js, which can't read localStorage
async function pushTell() {
  const c = await caches.open("hive-push");
  await c.put(PUSH_STATE, new Response(JSON.stringify({ quiet: prefs.quiet, dnd: prefs.status === "dnd", badge: prefs.badge })));
}
// the browser dropped the subscription by itself (it does after a while, or when notifications were blocked)
async function pushAgain() {
  if (Notification.permission !== "granted") return;
  await pushSubscribe();
  return pushSync(true);
}
async function pushSubscribe() {
  const pub = await pushPub();
  if (!pub) throw new Error("this Hive isn't set up for it yet (its owner: docs/push.md)");
  const reg = await navigator.serviceWorker.ready;
  const had = await reg.pushManager.getSubscription();
  if (had && b64u(new Uint8Array(had.options.applicationServerKey || [])) !== pub) await had.unsubscribe(); // made for another key
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(pub) });
}
async function pushOn() {
  // asked first, straight from the click: iPhones refuse it any later
  if ((await Notification.requestPermission()) !== "granted") throw new Error("your browser doesn't allow Hive notifications");
  PUSH.asked = 0;
  await pushSubscribe();
  store.set(PUSH_KEY, JSON.stringify({ sec: hex(crypto.getRandomValues(new Uint8Array(32))), sig: "", at: 0 }));
  try { await pushSync(true); } catch (e) { store.del(PUSH_KEY); throw e; }
}
// off, also before this device is erased or handed to somebody else
export async function pushOff() {
  const me = pushMine();
  store.del(PUSH_KEY);
  if (!me) return;
  try { await Promise.race([sleep(3000), pushRpc({ p_secret: me.sec })]); } catch (e) { console.error(e); }
  try { const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch {}
}
// the plain "New message" popups go when Hive is looked at: it shows the real thing
async function pushClear() {
  if (document.hidden || !S.swReg || !S.swReg.getNotifications) return;
  for (const n of await S.swReg.getNotifications({ tag: "hive-new" }).catch(() => [])) n.close();
}
export function pushStart() {
  if (!pushCan()) return;
  // sw.js asks before it shows one: this page is here and shows its own, with the text
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data && e.data.pushed && e.ports[0] && [...S.servers.values()].some((s) => s.ready)) e.ports[0].postMessage({ here: true });
  });
  const go = () => { if (!PUSH.busy) PUSH.busy = pushSync().catch((e) => console.error(e)).finally(() => { PUSH.busy = null; }); };
  setTimeout(go, 8000);
  setInterval(go, 60000);
  document.addEventListener("visibilitychange", () => { pushClear(); if (document.hidden) go(); });
  addEventListener("focus", pushClear);
  pushClear();
}

// --- the row in Settings → Notifications & Sounds
export function pushRow() {
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  const why = GUEST ? "Not in a guest tab." : !pushCan() ? (ios && !isInstalledApp() ? "On an iPhone or iPad, add Hive to your home screen first (Share → Add to Home Screen) and turn it on in there." : "This browser can't do it.") : "";
  return fmSwitch({ title: "Notifications when Hive is closed", icon: "mobile", desc: "They only say \"New message\": who wrote and what stays private until you open Hive.",
    more: "For this device. Your levels, quiet hours and Do not disturb count here too. Only messages from the Hive app ring: not bots, Claude, words that alert you, scheduled messages or calls. The maker of your browser sees that this device got an empty push from Hive, and when, but never who wrote or where.",
    off: why, on: !!pushMine(), set: async (v) => {
      try { if (v) await pushOn(); else await pushOff(); } catch (e) { toast(`Not turned ${v ? "on" : "off"}: ${e.message}`); return false; }
      toast(v ? "You get notifications here when Hive is closed" : "No more notifications here when Hive is closed");
      return true;
    } });
}
