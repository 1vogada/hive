import { QUICK } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { normEmoji, oneEmoji } from "./emoji-packs.js";
import { cur } from "../render/render.js";
import { normQr, prefs, savePrefs } from "../settings/prefs.js";
import { CEMO_ONE, cemoTok } from "../server/emoji.js";

// ---------- quick reactions ----------
// The six emoji at the top of a message's menu (right-click, long-press, the ⋯ button; threads too: all messageMenu)
// follow Settings → Messages → Quick reactions (prefs.qr, synced, see normQr). "My most used" counts the reactions I
// add on this device (hive-react-counts, not synced: an account save per reaction would be too much, and two devices
// would overwrite each other's counts): {emoji: score}; each new reaction first makes every score 2 % smaller, then adds
// 1 to its own, so old habits fade slowly (to half after about 35 reactions). At most QR_KEEP emoji, scores with 2
// decimals: a few hundred bytes. No timers: it only changes when I react. Read from storage each time (tiny), so another
// tab's reactions and another person signing in on this browser are never mixed up by a cached copy.
const QR_COUNTS = "hive-react-counts", QR_KEEP = 24, QR_DECAY = 0.98;
const qrOk = (e) => oneEmoji(e) === e || !!cemoTok(e);
function qrCounts() {
  const o = store.json(QR_COUNTS, {}), c = {};
  if (o && typeof o === "object" && !Array.isArray(o)) for (const [e, n] of Object.entries(o)) if (qrOk(e) && Number.isFinite(n) && n > 0) c[e] = Math.min(1e4, n);
  return c;
}
export function qrCount(e) {
  e = oneEmoji(e) || cemoTok(e);
  if (!e) return;
  const next = {};
  for (const [k, n] of Object.entries(qrCounts())) { const v = Math.round(n * QR_DECAY * 100) / 100; if (v >= 0.1) next[k] = v; }
  next[e] = Math.round(((next[e] || 0) + 1) * 100) / 100;
  store.set(QR_COUNTS, JSON.stringify(Object.fromEntries(Object.entries(next).sort((a, b) => b[1] - a[1]).slice(0, QR_KEEP))));
}
export function qrForget() { store.del(QR_COUNTS); }
// can e sit in s's row: an emoji anywhere, a server's own emoji only in that server
const qrUsable = (s, e) => !!oneEmoji(e) || (!!cemoTok(e) && !!s && !s.dm && !!(s.g && s.g.emoji && s.g.emoji.has(CEMO_ONE.exec(e)[2])));
// the row for s (default: the open server or DM): always six different emoji. What can't be used there, or is missing,
// becomes one of Hive's defaults (in "mine" in that slot's own place)
export function quickRow(s = cur()) {
  const q = prefs.qr;
  if (q.mode === "hive") return QUICK.slice();
  const out = q.mode === "mine" ? q.picks.map((e) => (qrUsable(s, e) ? e : null))
    : Object.entries(qrCounts()).sort((a, b) => b[1] - a[1]).map(([e]) => e).filter((e) => qrUsable(s, e)).slice(0, 6);
  while (out.length < 6) out.push(null);
  for (let i = 0; i < 6; i++) if (!out[i]) out[i] = QUICK.find((d) => !out.includes(d));
  return out;
}
export function setQr(patch) { prefs.qr = normQr({ ...prefs.qr, ...patch }); savePrefs(); }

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
export const SKIN_NAMES = ["Default", "Light", "Medium-light", "Medium", "Medium-dark", "Dark"];
const RECENT_MAX = 27;
export let emojiGroups = null, emojiLoading = null;
export const emojiNames = new Map();
export function loadEmojiData() {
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
export const recentEmoji = () => { const r = store.json("hive-emoji-recent", []); return Array.isArray(r) ? r.filter((e) => oneEmoji(e)).slice(0, RECENT_MAX) : []; };
export function rememberEmoji(e) { store.set("hive-emoji-recent", JSON.stringify([e, ...recentEmoji().filter((x) => x !== e)].slice(0, RECENT_MAX))); }
