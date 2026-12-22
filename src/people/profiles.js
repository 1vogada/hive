import { clean, UID_RE } from "../shared/basics.js";
import { EK_RE } from "../shared/keys.js";
import { store } from "../core/helpers.js";
import { canon, ID } from "../core/identity.js";
import { normBd, normTz } from "./local-time.js";
import { normNs } from "./name-style.js";
import { myNick, nickOf } from "./nicknames.js";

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
const PROF_KEYS = ["about", "pr", "av", "bn", "ac", "sav", "ek", "tz", "bd", "ns"];
export const sameProf = (r, want) => PROF_KEYS.every((k) => canon(r[k] ?? null) === canon(want[k] ?? null));
// what I want my servers to show: hive-profile (every server) + hive-sav-<server id> (that one only)
// what rosterSync remembers having posted: the newer fields only when set, so that updating Hive alone posts nothing
export function profSig(want) { const w = { ...want }; for (const k of ["tz", "bd", "ns"]) if (w[k] == null) delete w[k]; return canon(w); }
export const PROFILE_KEY = "hive-profile";
export function profileLocal() { const p = store.json(PROFILE_KEY, {}); return normProf(p && typeof p === "object" ? p : {}, {}); }
export function myProfile(s) { const p = profileLocal(); return { ...p, sav: normImg(store.json("hive-sav-" + s.id, null)), ek: ID.ek || null }; }
export const rosterOf = (s, uid) => (s && s.g && uid ? s.g.roster.get(uid) || null : null);
export function avatarRef(s, uid) { const r = rosterOf(s, uid); return r ? r.sav || r.av || null : null; }
// what I see: my private nickname for them (only I see it) > srvName
export function dispName(s, uid, fb) { return myNick(uid) || srvName(s, uid, fb); }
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
