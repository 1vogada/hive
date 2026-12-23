// ---------- one set of settings on several devices ----------
// Every device of a person saves the same settings to the account (sync.js). What the account gets when this one saves:
//   base    the settings as this device last loaded or saved them
//   mine    its settings now
//   theirs  what the account has now
// What was changed here since base counts, for that one thing; everything else is as the account has it, also what this Hive
// doesn't know (from a newer one on another device). One thing is a value, an entry of a group (one channel's level, one
// changed shortcut), one of my own themes, a part of a server folder, or a whole list of anything else. When something was
// changed doesn't matter: no two devices' clocks agree.
// Plain data and no imports: tools/settings-merge.test.mjs runs it as it is.
const plain = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const atKey = (o, k) => (plain(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const allKeys = (...l) => [...new Set(l.flatMap((o) => (plain(o) ? Object.keys(o) : [])))].filter((k) => k !== "__proto__");
// the order of the keys doesn't matter, and a key that isn't there is undefined
export const sameSettings = (a, b) => a === b || (plain(a) && plain(b) ? allKeys(a, b).every((k) => sameSettings(atKey(a, k), atKey(b, k)))
  : Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameSettings(x, b[i])));
// kept in several parts, but one thing: a status with its emoji and its end, the six quick reactions, what the background shows
const ONE_THING = new Set(["prefs.custom", "prefs.qr"]);
const ONE_WITH = { "prefs.bg": ["k", "c", "g", "img"] };
// lists of things that have an id, each on its own: one that was made here goes beside those from another device. true: also part
// by part (whether a folder is open is saved with it: opening it doesn't undo its new name or what was put in it elsewhere, and
// doesn't bring back one that was taken apart there)
const EACH = { "prefs.themes": false, "prefs.folders": true };
export function mergeSettings(base, mine, theirs, at = "") {
  if (sameSettings(mine, base)) return theirs;
  if (atKey(EACH, at) !== undefined && Array.isArray(mine) && Array.isArray(theirs)) return eachOne(base, mine, theirs, EACH[at]);
  if (!plain(mine) || !plain(theirs) || ONE_THING.has(at)) return mine;
  const out = {}, tied = (ONE_WITH[at] || []).some((k) => !sameSettings(atKey(mine, k), atKey(base, k))) ? ONE_WITH[at] : [];
  for (const k of allKeys(theirs, mine, base)) {
    const v = tied.includes(k) ? atKey(mine, k) : mergeSettings(atKey(base, k), atKey(mine, k), atKey(theirs, k), at ? at + "." + k : k);
    if (v !== undefined) out[k] = v;
  }
  return at === "prefs.notif" ? mutesWhole(out, base, mine) : out;
}
function eachOne(base, mine, theirs, parts) {
  const one = (l, id) => (Array.isArray(l) ? l.find((x) => plain(x) && x.id === id) : undefined), out = [];
  for (const id of new Set([...mine, ...theirs].filter(plain).map((x) => x.id))) {
    const was = one(base, id), here = one(mine, id), there = one(theirs, id), both = here && there;
    const x = parts && was ? both && mergeSettings(was, here, there) : sameSettings(was, here) ? there : here;
    if (x) out.push(x);
  }
  return out;
}
// a place's level (s, c: {id: level}) and when its mute ends (u: {"c-<id>": [until, level after]}) are one thing too
function mutesWhole(out, base, mine) {
  const level = (o, key) => atKey(atKey(o, key[0]), key.slice(2)), end = (o, key) => atKey(atKey(o, "u"), key);
  const places = new Set([...allKeys(atKey(mine, "u"), atKey(base, "u")), ...["s", "c"].flatMap((m) => allKeys(atKey(mine, m), atKey(base, m)).map((id) => m + "-" + id))]);
  for (const key of places) {
    if (sameSettings(level(mine, key), level(base, key)) && sameSettings(end(mine, key), end(base, key))) continue;
    out = { ...out, [key[0]]: { ...out[key[0]], [key.slice(2)]: level(mine, key) }, u: { ...out.u, [key]: end(mine, key) } };
  }
  return out;
}
// a list that was changed on a page: what was added to it or taken out there, done to the list as it is now (another device
// may have changed it since the page showed it)
export const editList = (shown, next, now) => [...now.filter((x) => next.includes(x) || !shown.includes(x)), ...next.filter((x) => !shown.includes(x) && !now.includes(x))];
// a list that every device saves whole (saved messages, favourite GIFs): what was added, changed or taken out here since base,
// done to the list as the account has it now. of(x): what makes an entry the same one; an entry is one thing. The order is up
// to whoever asks
export function mergeEntries(base, mine, theirs, of) {
  const was = new Map(base.map((x) => [of(x), x])), now = new Map(mine.map((x) => [of(x), x])), changed = (x) => !sameSettings(was.get(of(x)), now.get(of(x)));
  return [...mine.filter(changed), ...theirs.filter((x) => !changed(x))];
}
