import { ONE_EMOJI } from "../shared/messages.js";
import { S } from "../core/state.js";

// ---------- emoji packs ----------
export const EMOJI_PACKS = {
  native: { label: "Unicode (your system's emoji)", base: null },
  apple: { label: "iOS", base: "https://cdn.jsdelivr.net/npm/emoji-datasource-apple@16.0.0/img/apple/64/" },
  twitter: { label: "Discord (Twemoji)", base: "https://cdn.jsdelivr.net/npm/emoji-datasource-twitter@16.0.0/img/twitter/64/" },
};
export const PACK_KEYS = new Set(Object.keys(EMOJI_PACKS));
export const EMOJI_TEST = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;
export const ONLY_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u;
const graphemes = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
// the last character of text as a person sees it: 👨‍👩‍👧 is one
export const lastSign = (text) => (graphemes ? [...graphemes.segment(text.slice(-40))].map((x) => x.segment) : [...text]).pop() || "";
// The style a message's own text is drawn in: the sender's (payload `es`), unless the viewer picked
// "always use my emoji style" or the message is older than `es` (then the viewer's style).
export function msgPack(m) { return !S.emojiMine && m && m.es ? m.es : S.emoji; }
// "👍️" and "👍" are the same emoji: drop a trailing VS16 after characters that are emoji by default
export function normEmoji(e) {
  const cps = [...e];
  return cps.length === 2 && cps[1] === "\uFE0F" && /\p{Emoji_Presentation}/u.test(cps[0]) ? cps[0] : e;
}
// exactly one emoji (incl. ZWJ sequences, flags, keycaps, skin tones), normalized, or null
export function oneEmoji(e) {
  if (typeof e !== "string" || !e || e.length > 32 || !ONE_EMOJI.test(e) || !EMOJI_TEST.test(e)) return null;
  if (graphemes) { let n = 0; for (const _ of graphemes.segment(e)) if (++n > 1) return null; }
  return normEmoji(e);
}
// Can this system's fonts draw emoji e? Windows 10's Segoe UI Emoji, for one, stops at Unicode 12 and has no
// flags, so newer emoji come out as empty boxes or as their pieces side by side. Checked with canvas
// measureText (cheap): a drawable emoji is about as wide as 😀; a box (.notdef) or a split ZWJ sequence /
// flag isn't. Only when the width matches the box's do we compare pixels. Cached per emoji, and kept for this browser
// (the first measurement of an emoji costs ~0.4 ms of font fallback lookup, which every start of the app paid when the
// cache lived in sessionStorage): DRAW_KEY in localStorage, {ua, at, d: {emoji: 1 | 0}}, started over when the user agent
// changes (a browser or system update can bring new emoji), after DRAW_DAYS, and not kept past DRAW_MAX emoji.
const FALLBACK_BASE = EMOJI_PACKS.twitter.base; // images for emoji the system can't draw (Twemoji: the most neutral)
const PACK_BASES = Object.values(EMOJI_PACKS).map((p) => p.base).filter(Boolean);
const DRAW_KEY = "hive-emoji-drawable", DRAW_DAYS = 14, DRAW_MAX = 4000;
let drawable = null, drawableAt = 0, drawableSave = 0, drawableOff = false, probe = null;
function canDraw(e) {
  if (!drawable) {
    drawable = new Map();
    drawableAt = Date.now();
    try {
      const o = JSON.parse(localStorage.getItem(DRAW_KEY));
      if (o && o.ua === navigator.userAgent && o.at > drawableAt - DRAW_DAYS * 864e5 && o.at <= drawableAt && o.d && typeof o.d === "object") {
        for (const [k, v] of Object.entries(o.d)) drawable.set(k, v === 1);
        drawableAt = o.at;
      }
    } catch {}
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
  } catch { ok = true; drawableOff = true; } // (not kept: a canvas that failed now may work next time)
  drawable.set(e, ok);
  clearTimeout(drawableSave);
  drawableSave = setTimeout(() => {
    if (drawableOff || drawable.size > DRAW_MAX) return;
    const d = Object.fromEntries([...drawable].map(([k, v]) => [k, v ? 1 : 0]));
    try { localStorage.setItem(DRAW_KEY, JSON.stringify({ ua: navigator.userAgent, at: drawableAt, d })); } catch {}
  }, 1000);
  return ok;
}
// emoji ch as text; wrap: in a <span class="emo"> of its own (see emojify)
function emojiText(ch, wrap) {
  if (!wrap) return document.createTextNode(ch);
  const sp = document.createElement("span"); sp.className = "emo"; sp.textContent = ch;
  return sp;
}
// <img> for emoji ch from the pack at `base`. If that pack lacks it: the system's own glyph when it can draw
// it, else the other packs' image, and only then the character as text (emojiText).
function emojiImg(ch, base, lazy, wrap) {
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
      if (canDraw(ch)) { img.replaceWith(emojiText(ch, wrap)); return; }
      tries = others; i = 0;
    }
    if (i < tries.length) img.src = tries[i]; else img.replaceWith(emojiText(ch, wrap));
  };
  img.src = own[0];
  return img;
}
// how emoji u looks in `pack` (native: the system's glyph, or a fallback image if the system can't draw it)
export function emojiGlyph(u, pack, lazy) {
  const base = PACK_KEYS.has(pack) ? EMOJI_PACKS[pack].base : null;
  if (base) return emojiImg(u, base, lazy);
  return canDraw(u) ? document.createTextNode(u) : emojiImg(u, FALLBACK_BASE, lazy);
}
// Swap emoji characters inside root for images of `pack` (skips code). With the native pack only the emoji
// the system can't draw become (fallback) images. Elements marked data-es inside root have their own
// style and are emojified separately. wrap: the emoji left as text go in a <span class="emo"> too (message
// text: so hovering one can show its :name:, see emojiHover, and a theme that paints the words leaves it alone).
export function emojify(root, pack = S.emoji, wrap = false) {
  if (!graphemes || !root) return;
  // no emoji anywhere in it: nothing to swap, so no walk over its text nodes (most rows of a chat; a whole log
  // redraw walked every row two or three times). A text node with an emoji means its text has one too
  if (!EMOJI_TEST.test(root.textContent)) return;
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
        frag.append(emojiImg(segment, base || FALLBACK_BASE, false, wrap));
        changed = true;
      } else if (wrap && EMOJI_TEST.test(segment) && !textStyle) {
        if (buf) { frag.append(buf); buf = ""; }
        frag.append(emojiText(segment, true));
        changed = true;
      } else buf += segment;
    }
    if (!changed) continue;
    if (buf) frag.append(buf);
    node.replaceWith(frag);
  }
}
