import { oneEmoji } from "../shared/messages.js";
import { QUICK } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { setEmojiDraw } from "../kit/menu-rows.js";
import { cur } from "../render/render.js";
import { normQr, prefs, savePrefs } from "../settings/prefs.js";
import { CEMO_ONE, cemoGlyph, cemoTok } from "../server/emoji.js";

// ---------- an emoji in a menu ----------
// a standard emoji (drawn in my style when the menu is emojified), or a server's own as its picture
export const emojiChip = (e) => (cemoTok(e) ? cemoGlyph(cemoTok(e)) : document.createTextNode(e));
setEmojiDraw((b, e) => {
  const tok = cemoTok(e);
  b.append(emojiChip(e));
  b.title = tok ? ":" + CEMO_ONE.exec(tok)[1] + ":" : e;
  if (tok) b.setAttribute("aria-label", b.title); else b.dataset.e = e; // (:name: on hover: emoji-hover.js)
});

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
