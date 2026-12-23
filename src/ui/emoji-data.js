import { normEmoji, oneEmoji } from "../shared/messages.js";
import { store } from "../core/helpers.js";

// ---------- every emoji ----------
// The Unicode emoji from emojibase-data (pinned version, checked with SRI), fetched the first time something needs them (the
// picker, ":smi" in the message box, an emoji's name on hover), and what this device remembers about them: the ones used last,
// the skin tone. The ":names:" come on top of it (shortcodes.js), a server's own emoji are in server/emoji.js.
const EMOJI_DATA = {
  url: "https://cdn.jsdelivr.net/npm/emojibase-data@16.0.3/en/compact.json",
  integrity: "sha384-H804zLYY1lvVk+UrOESN3ciovOecnk153QA/ycXujGbxvb6ohcSglh3GYaQNt3o2",
};
export const EMOJI_GROUPS = [ // [emojibase group, heading, icon]; group 2 (bare skin tones / hair parts) is left out
  [0, "Smileys & emotion", "smile"], [1, "People & body", "hand"], [3, "Animals & nature", "leaf"], [4, "Food & drink", "food"],
  [5, "Travel & places", "car"], [6, "Activities", "ball"], [7, "Objects", "bulb"], [8, "Symbols", "heart"], [9, "Flags", "flag"],
];
const SKIN_MODS = ["", "1F3FB", "1F3FC", "1F3FD", "1F3FE", "1F3FF"];
export const SKIN_NAMES = ["Default", "Light", "Medium-light", "Medium", "Medium-dark", "Dark"];
const RECENT_MAX = 27;
export let emojiGroups = null, emojiLoading = null; // emojiGroups: [{key, label, icon, items: [{u, hex, codes, order, name, find, skins}]}]
export const emojiNames = new Map(); // emoji → what it is called ("grinning face")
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
// the skin tone I use, 0 (yellow) to 5, and an emoji in it (it: one of emojiGroups' items)
export const skinTone = () => Math.min(5, Math.max(0, parseInt(store.get("hive-skin"), 10) || 0));
export const setSkinTone = (i) => store.set("hive-skin", String(i));
export const withTone = (it, t = skinTone()) => (t && it.skins && it.skins[t]) || it.u;
