import { clean, likeYou, UID_RE } from "../shared/basics.js";
import { EK_RE } from "../shared/keys.js";
import { store } from "../core/helpers.js";
import { canon, ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { account } from "../account/accounts.js";
import { uidTag } from "../server/settings-dialog.js";
import { normBd, normTz } from "./local-time.js";
import { normNs } from "./name-style.js";
import { myNick, nickOf } from "./nicknames.js";
import { nameIs } from "../chat/flows.js";

// ---------- profiles: picture, banner, about me, pronouns ----------
// Your profile rides on your signed roster event, one per server you're in:
//   {k:"member"|"profile", name, about, pr, av, bn, ac, sav}
//     about: "About me" (190 chars)   pr: pronouns (40)   ac: accent color "#rrggbb" (shown without a banner)
//     av: profile picture   bn: banner image   sav: picture for this server only (wins over av there)
//     tz, bd: time zone and birthday (local-time.js)   ns: name style (name-style.js)
//   A field the row leaves out stays as it was (older clients only send the name); null clears it.
// Pictures are cropped and resized in the browser (256×256 webp, banners 600×240), encrypted with a
// random AES-GCM key made for that one file and uploaded ONCE to the bucket under a random folder:
//   image ref {p: "<64 hex>/<random>", iv, k: the file's key}
// The ref (key included) only travels inside profile events, which are encrypted with each server's
// key, so only people who share a server with you can open the picture, and one upload serves every
// server (a copy per server would cost an upload per server per change and hide nothing: the same uid
// already links you across servers). Server icons and banners use the server key instead (ref without k).
const IMG_PATH = /^[0-9a-f]{64}\/[A-Za-z0-9_-]{8,64}$/;
export const ABOUT_MAX = 190, PRONOUNS_MAX = 40;
export function normImg(x) {
  if (!x || typeof x !== "object" || typeof x.p !== "string" || !IMG_PATH.test(x.p) || typeof x.iv !== "string" || !/^(e\d{1,6}:)?[A-Za-z0-9_-]{8,32}$/.test(x.iv)) return null; // e<n>: a protected server's key version
  const o = { p: x.p, iv: x.iv };
  if (typeof x.k === "string" && /^[A-Za-z0-9_-]{43}$/.test(x.k)) o.k = x.k;
  return o;
}
// About me: at most ABOUT_LINES lines (the rest is joined with spaces), no runs of blank lines,
// no lines of only dots/spaces padding the card out. Applied to what others send too.
const ABOUT_LINES = 6;
export const normAbout = (t) => {
  if (typeof t !== "string") return "";
  const lines = t.replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/, ""))
    .filter((l, i, a) => !(/^[\s.·•\-_~*]*$/.test(l) && (i === 0 || /^[\s.·•\-_~*]*$/.test(a[i - 1]))));
  const keep = lines.slice(0, ABOUT_LINES - 1), rest = lines.slice(ABOUT_LINES - 1).filter((l) => l.trim());
  if (rest.length) keep.push(rest.map((l) => l.trim()).join(" "));
  return keep.join("\n").trim().slice(0, ABOUT_MAX);
};
export const normColor = (c) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null);
export function normProf(m, old) {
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
    tz: has("tz") ? normTz(m.tz) : old.tz || null, bd: has("bd") ? normBd(m.bd) : old.bd || null, // (local time and birthday)
    ns: has("ns") ? normNs(m.ns) : old.ns || null, // (name styles)
    ek: has("ek") ? (typeof m.ek === "string" && EK_RE.test(m.ek) ? m.ek : null) : old.ek || null,
  };
}
// the profile that is the same in every server: all of it but sav, ek and bot
export const PROF_KEYS = ["about", "pr", "av", "bn", "ac", "tz", "bd", "ns"];
export const sameProf = (a, b) => PROF_KEYS.every((k) => canon(a[k] ?? null) === canon(b[k] ?? null));
// what I want my servers to show: hive-profile (every server) + hive-sav-<server id> (that one only)
export const PROFILE_KEY = "hive-profile";
export function profileLocal() { const p = store.json(PROFILE_KEY, {}); return normProf(p && typeof p === "object" ? p : {}, {}); }
export function profileKeep(p) { store.set(PROFILE_KEY, JSON.stringify(Object.fromEntries(PROF_KEYS.map((k) => [k, p[k] ?? null])))); }
export function myProfile(s) { const p = profileLocal(); return { ...p, sav: normImg(store.json("hive-sav-" + s.id, null)), ek: ID.ek || null }; }
// Where this device's copy of me (S.name, hive-profile, hive-sav-<server id>) is from; rosterLearn and rosterNext go by it
// (server/rekey.js). {u: my uid, n: {at, own} my name, p: {at, own} my profile, sav: {server id: 1}: that picture was changed
// here and isn't there yet}
//   at:  the newest row that said so, of any server's settings log (the rows of all servers share one count). 0: none has told
//        this device yet, so the name may be only the account's username, and the profile only looks empty
//   own: 2: changed here, in no server yet. 1: changed here. 0: it came from a server, or nobody ever changed it
const MY_COPY = "hive-roster-mine";
const COPY = { raw: null, v: null };
// Until 23 December 2026 every device kept a copy of its own and noted what it had last posted in a server: hive-roster-name- and
// hive-roster-prof-<server id>-<my uid>. saidBefore: that, or null
export function saidBefore(sid) {
  const k = sid + "-" + ID.uid, name = store.get("hive-roster-name-" + k);
  return name == null ? null : { ...normProf(store.json("hive-roster-prof-" + k, null) || {}, {}), name };
}
// what a device has that has only signed in: the account's username (it is on my identity too, also after signing out), and nothing beside it
export const signInName = () => clean(account.user || (store.json("hive-identity", null) || {}).acct, 30);
export const NO_PROF = normProf({}, {});
// The first start since then: what this device has counts more than what another one had when it joined, and less than any change
// (at: BEFORE). What it had changed but never got into any server still goes out (own, sav)
const BEFORE = 0.75;
function copyBefore() {
  const pre = "hive-roster-name-", end = "-" + ID.uid, ids = store.keys(pre).filter((k) => k.endsWith(end)).map((k) => k.slice(pre.length, -end.length)), said = ids.map(saidBefore), mine = profileLocal();
  const part = (more, same) => (ids.length ? { at: more ? BEFORE : 0, own: said.some(same) ? 0 : 2 } : null); // (more: than one has that has only signed in)
  return { n: part(S.name !== signInName(), (x) => x.name === S.name), p: part(!sameProf(mine, NO_PROF), (x) => sameProf(x, mine)),
    sav: Object.fromEntries(ids.filter((id, i) => canon(said[i].sav) !== canon(normImg(store.json("hive-sav-" + id, null)))).map((id) => [id, 1])) };
}
export function myCopy() {
  const raw = store.get(MY_COPY);
  if (!COPY.v || raw !== COPY.raw || COPY.v.u !== ID.uid) {
    const kept = store.json(MY_COPY, null), x = kept || copyBefore(), ok = !kept || kept.u === ID.uid, part = (p) => ({ at: Number(p && p.at) || 0, own: p && (p.own === 1 || p.own === 2) ? p.own : 0 });
    const n = COPY.v && ok ? store.get("hive-name") : ""; // (another tab of this browser changed it: my name may be another one by now)
    COPY.v = { u: ID.uid, n: part(ok && x.n), p: part(ok && x.p), sav: ok && x.sav && typeof x.sav === "object" ? x.sav : {} };
    COPY.raw = raw;
    if (n && n !== S.name) nameIs(n);
  }
  return COPY.v;
}
export function myCopySave() { store.set(MY_COPY, JSON.stringify(COPY.v)); COPY.raw = store.get(MY_COPY); } // (storage full: what this tab knows goes on counting)
// changed on this device: "n" (my name) and/or "p" (my profile) go to every server, whatever they say, and srv are the servers
// whose own picture was changed. rosterToAll posts it
export function mySaid(what, srv = []) {
  const m = myCopy();
  for (const k of what) m[k].own = 2;
  for (const id of srv) m.sav[id] = 1;
  myCopySave();
}
export const rosterOf = (s, uid) => (s && s.g && uid ? s.g.roster.get(uid) || null : null);
export function avatarRef(s, uid) { const r = rosterOf(s, uid); return r ? r.sav || r.av || null : null; }
// what I see: my private nickname for them (only I see it) > srvName
export function dispName(s, uid, fb) { return myNick(uid) || srvName(s, uid, fb); }
// whose message it is, as I see it: for a signed one the name above, else only what stands in the row
export const saidBy = (s, m) => (m.v || m.local ? dispName(s, m.s, m.n) : m.n);
export const youOr = (s, uid, fb) => (uid === s.me ? "You" : otherName(uid, dispName(s, uid, fb))); // (who reacted, voted, is coming)
// "You" is me: whoever goes by that name, or by one that looks like it in other letters, has their #tag after it
export const otherName = (uid, n) => (likeYou(n) ? `${n} ${uidTag(uid)}` : n);
// what everyone in the server sees: server nickname > display name (roster) > what the presence or the message said.
// Use this for anything that leaves this device (an @mention I insert, a name sent to others, what plugins see).
export function srvName(s, uid, fb) {
  const r = rosterOf(s, uid);
  return nickOf(s, uid) || (r && r.name) || fb || (s && s.members && (s.members.find((x) => x.s === uid) || {}).n) || "#" + String(uid || "").slice(0, 6);
}
// @name in a message opens that member's card (nickname or name, as typed)
export function memberByName(s, name) {
  const want = String(name || "").toLowerCase();
  if (!s || !s.g || !want) return null;
  const is = (uid, n) => dispName(s, uid, n).toLowerCase() === want || srvName(s, uid, n).toLowerCase() === want || n.toLowerCase() === want; // (my private nickname too)
  for (const r of s.g.roster.values()) if (!r.left && is(r.uid, r.name)) return r.uid;
  const p = s.members.find((m) => UID_RE.test(m.s) && is(m.s, m.n));
  return p ? p.s : null;
}
// who an @mention in a message is, {s: uid, n} (its words as they were sent stand in its title when it shows my nickname for them).
// "@Carol," can have the punctuation after the name with it, and "@Carol's" more than that (atNames: what may be the name)
export const atNames = (raw) => [...new Set([raw, raw.replace(/[.,!?;:)\]}'"’]+$/, ""), raw.replace(/['’][^'’]*$/, "")])];
export function atWho(s, el) {
  for (const n of atNames((el.title || el.textContent).slice(1))) { const uid = memberByName(s, n); if (uid) return { s: uid, n }; }
  return null;
}
