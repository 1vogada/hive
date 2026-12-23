import { clean } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { EMOJI_TEST } from "../shared/messages.js";
import { DEMO } from "../core/constants.js";
import { rand, toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { ONLY_EMOJI } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { nameOrder } from "../kit/list.js";
import { iCan } from "./governance.js";
import { quietError } from "./role-picker.js";
import { refreshServerSettings } from "./settings-dialog.js";
import { normImg } from "../people/profiles.js";
import { imgKey, imgReady, imgUrl, uploadImage } from "../people/pictures.js";
import { cropImage, pickImage } from "../people/crop.js";
import { cur } from "../render/render.js";
import { prefs } from "../settings/prefs.js";
import { codeAt } from "../composer/suggest.js";
import { ownTools } from "./own-list.js";
import { fileKind, filesPage } from "./own-files.js";

// ---------- custom server emoji ----------
// A server's own emoji, Discord style: Server settings → Emoji uploads, renames and deletes them (up to CEMO_MAX).
// The list lives in the signed settings log, so every member's app replays the same one:
//   {k:"emoji", id, name, img}   a new id adds one (img required, at most CEMO_MAX); a known id renames it
//                                (and swaps the picture when img is given)
//   {k:"emoji-delete", id}
//     id: CEMO_ID, random, made by the uploader   name: CEMO_NAME (a-z 0-9 _, 2-32), unique in the server
//     img: an image ref {p: "<server id>/<random>", iv} encrypted with the server key (of its version in a
//          protected server), like the server icon, so every member can open it. Never a per-file key (k).
//   Who may: Manage emoji (P.MANAGE_EMOJI, bit 18; the owner and Administrators have every bit); signed; never in
//   DMs. In a server nobody owns: anyone (signed), the old rules. Checked in authorize at the event's row like every
//   setting, so a forged or unauthorized one is ignored by every app and a replay gives the same list (g.emoji).
// Messages and reactions carry the token "<:name:id>". It shows the picture only when id is one of THIS server's
// emoji: the name in it is just the fallback text, so a token made up or copied from another server, or one whose
// emoji was deleted, shows as ":name:". Hover: ":name:" (the current name). Jumbo like standard emoji when a
// message is only emoji. Typed ":name:" (on send, and as you type the closing colon), the ":na" suggestions and
// the picker's top section ("This server") all give the token. DMs and group DMs have no emoji of their own: a
// token there (a forward, say) shows the picture when it's an emoji of a server I'm in, else the text; their
// pickers offer none. Old apps show the token as text and drop reactions with one (oneEmoji).
// Pictures: PNG, JPEG, WebP (and bigger GIFs) are cropped to a CEMO_PX square WebP in the browser; a GIF up to
// CEMO_GIF_MAX is kept as it is, so it stays animated.
const CEMO_MAX = 50, CEMO_PX = 128, CEMO_GIF_MAX = 190 * 1024;
const CEMO_NAME = /^[a-z0-9_]{2,32}$/;
const CEMO_ID = /^[A-Za-z0-9_-]{8,24}$/;
const CEMO_TOK = /<:([a-z0-9_]{2,32}):([A-Za-z0-9_-]{8,24})>/g;
export const CEMO_ONE = /^<:([a-z0-9_]{2,32}):([A-Za-z0-9_-]{8,24})>$/;
const CEMO_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const CEMO_BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"; // while it decrypts
const cemoMap = (g) => g.emoji || (g.emoji = new Map()); // id -> {id, name, img, by, at}; made on first use (replays start fresh)
const cemoList = (s) => (s && !s.dm && s.g && s.g.emoji ? [...s.g.emoji.values()].sort((a, b) => nameOrder(a.name, b.name)) : []);
const cemoToken = (em) => `<:${em.name}:${em.id}>`;
export const cemoTok = (e) => (typeof e === "string" && e.length <= 64 && CEMO_ONE.test(e) ? e : null); // a reaction's key: one token, or null
export const cemoPlain = (t) => (t && t.includes("<:") ? t.replace(CEMO_TOK, ":$1:") : t); // plain-text places (snippets)
const mayEmoji = (s) => !!s && !!s.g && !s.dm && !s.g.deleted && iCan(s, P.MANAGE_EMOJI);
// a name from what someone typed or a file name: "Party Parrot.gif" → party_parrot ("" when nothing's left)
function cemoName(raw) {
  const n = String(raw || "").toLowerCase().replace(/\.[a-z0-9]{2,5}$/, "").replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32);
  return CEMO_NAME.test(n) ? n : "";
}
// authorize's part
export function cemoWhy(s, g, m, actor) {
  if (!actor) return "unsigned";
  if (s.dm) return "not in direct messages";
  if (!(permsIn(g, actor) & P.MANAGE_EMOJI)) return "missing Manage emoji and sounds";
  if (typeof m.id !== "string" || !CEMO_ID.test(m.id)) return "bad emoji id";
  const map = cemoMap(g), old = map.get(m.id);
  if (m.k === "emoji-delete") return old ? null : "no such emoji";
  if (typeof m.name !== "string" || !CEMO_NAME.test(m.name)) return "bad emoji name (2 to 32 of a-z, 0-9 and _)";
  for (const o of map.values()) if (o.id !== m.id && o.name === m.name) return `there's already an emoji called :${m.name}:`;
  if (!old || "img" in m) {
    const img = normImg(m.img);
    if (!img || m.img.k != null || !img.p.startsWith(s.id + "/")) return "bad emoji picture";
  }
  if (!old && map.size >= CEMO_MAX) return `this server already has ${CEMO_MAX} emoji`;
  return null;
}
// applyGov's part (entries are replaced, never changed in place)
export function cemoApply(g, e, actor) {
  const m = e.m, map = cemoMap(g);
  if (m.k === "emoji-delete") { map.delete(m.id); return; }
  const old = map.get(m.id);
  map.set(m.id, { id: m.id, name: m.name, img: "img" in m || !old ? normImg(m.img) : old.img, by: old ? old.by : actor, at: old ? old.at : e.at });
}
// the audit log's line (before it's applied)
export function cemoDesc(s, m) {
  const old = s.g.emoji && s.g.emoji.get(m.id), n = clean(m.name, 32);
  if (m.k === "emoji-delete") return `deleted the emoji :${old ? old.name : "?"}:`;
  if (!old) return `added the emoji :${n}:`;
  return old.name !== n ? `renamed the emoji :${old.name}: to :${n}:` + ("img" in m ? " and changed its picture" : "") : "changed the picture of :" + n + ":";
}
// the emoji a token's id points at, as seen from s: {s: its server, em} or null. A server: only its own. A DM:
// any server of mine.
function cemoFind(s, id) {
  if (!s || typeof id !== "string") return null;
  if (!s.dm) { const em = s.g && s.g.emoji && s.g.emoji.get(id); return em ? { s, em } : null; }
  for (const o of S.servers.values()) {
    if (o.dm || !o.g || !o.g.emoji || o.g.deleted) continue;
    const em = o.g.emoji.get(id);
    if (em) return { s: o, em };
  }
  return null;
}
// <img> of emoji em (of server s); decrypted once, then from imgReady. Can't be opened: its :name: as text, or in a small place
// of its own with the name beside it (spot: a list, the picker) a symbol, or that name would stand across the other one.
export function cemoImg(s, em, title = true, spot = false) {
  const n = ":" + em.name + ":", ready = imgReady.get(imgKey(s, em.img));
  const img = mkEl("img", { class: "emoji cemoji", alt: n, draggable: "false", src: ready || CEMO_BLANK });
  if (title) img.title = n;
  if (!ready) imgUrl(s, em.img).then((u) => { img.src = u; }).catch(() => { if (img.isConnected) img.replaceWith(spot ? mkEl("span", { class: "cemo-gone", ico: "image", title: `The picture of ${n} can't be loaded` }) : document.createTextNode(n)); });
  return img;
}
// a token as the picker shows it (its picture, or :name: when it isn't one of s's); null: not a token
export function cemoGlyph(u, s = cur()) {
  const t = cemoTok(u);
  if (!t) return null;
  const [, name, id] = CEMO_ONE.exec(t), f = cemoFind(s, id);
  return f ? cemoImg(f.s, f.em, false, true) : document.createTextNode(":" + name + ":");
}
// replaces the tokens in root's text (not in code, not in the name line) with pictures / ":name:"; counts them
export function cemoFill(s, root) {
  const out = { n: 0, ok: 0 };
  if (!root || !root.textContent.includes("<:")) return out; // no token anywhere in it: no walk (most messages)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = n.parentElement;
      if (p && p.closest("code, pre, textarea, input, .meta")) return NodeFilter.FILTER_REJECT;
      return n.nodeValue.includes("<:") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const t = node.nodeValue, frag = document.createDocumentFragment();
    let i = 0, hit = false;
    for (const m of t.matchAll(CEMO_TOK)) {
      if (m.index > i) frag.append(t.slice(i, m.index));
      const f = cemoFind(s, m[2]);
      out.n++; hit = true;
      if (f) { out.ok++; frag.append(cemoImg(f.s, f.em)); } else frag.append(":" + m[1] + ":");
      i = m.index + m[0].length;
    }
    if (!hit) continue;
    if (i < t.length) frag.append(t.slice(i));
    node.replaceWith(frag);
  }
  return out;
}
// appendMessage's hook: the text (and forwarded / reply bits), big when it's only emoji, and the reaction chips
export function cemoMsg(s, body, m) {
  if (!s || !body || !m) return;
  const r = cemoFill(s, body), text = body.querySelector(":scope > .text");
  if (text && r.n && r.ok === r.n && r.n <= 27 && prefs.chat.jumbo && typeof m.t === "string" && m.t.includes("<:")) {
    const rest = m.t.replace(CEMO_TOK, "");
    if (rest.length <= 60 && (!rest.trim() || (ONLY_EMOJI.test(rest) && EMOJI_TEST.test(rest)))) text.classList.add("jumbo");
  }
  for (const b of body.querySelectorAll(".reacts .react[data-e]")) {
    const t = cemoTok(b.dataset.e);
    if (!t) continue;
    const [, name, id] = CEMO_ONE.exec(t), f = cemoFind(s, id), glyph = b.firstElementChild;
    if (glyph) { glyph.textContent = ""; glyph.append(f ? cemoImg(f.s, f.em, false) : ":" + name + ":"); }
    b.dataset.who = `:${f ? f.em.name : name}: — reacted by ${b.dataset.who || ""}`; // emojiHover shows this
    b.title = b.dataset.who;
  }
}
// --- the picker: a server's emoji, for a part of their own and for what a search finds (ui/emoji-picker.js)
export function cemoPickItems(s) {
  return cemoList(s).map((em) => ({ u: cemoToken(em), name: em.name, codes: [em.name], find: em.name + " " + em.name.replace(/_/g, " "), order: -1 }));
}
// --- the message box: ":na" suggestions ({name, it: {u: token}, c: emoji, cs: server}, see emojiView), and ":name:". s: the
// server that box writes to
export function cemoSug(q, s = cur()) {
  return cemoList(s).map((em) => ({ em, rank: em.name === q ? 0 : em.name.startsWith(q) ? 1 : em.name.includes(q) ? 2 : -1 }))
    .filter((x) => x.rank >= 0).sort((a, b) => a.rank - b.rank || a.em.name.length - b.em.name.length).slice(0, 8)
    .map((x) => ({ name: x.em.name, it: { u: cemoToken(x.em) }, c: x.em, cs: s }));
}
// what ":name:" turns into when it is one of the server's (shortcodeTyped), "" when it isn't
export function cemoTyped(name, s = cur()) {
  const em = cemoList(s).find((x) => x.name === name.toLowerCase());
  return em ? cemoToken(em) : "";
}
// on send: every ":name:" of one of the server's emoji (not in code) becomes its token
export function cemoOut(text, s = cur()) {
  const list = cemoList(s);
  if (!list.length || typeof text !== "string" || !text.includes(":")) return text;
  const by = new Map(list.map((em) => [em.name, em]));
  const re = /(^|[^\w:/<]):([a-z0-9_]{2,32}):/gi;
  for (let pass = 0; pass < 20; pass++) { // back to back (:a::b:)
    const src = text;
    text = src.replace(re, (all, pre, name, off) => { const em = by.get(name.toLowerCase()); return em && !codeAt(src, off + pre.length) ? pre + cemoToken(em) : all; });
    if (text === src) break;
  }
  return text;
}
// and back, for a box in which something is changed: the server's emoji stand there as ":name:" again. A token stays where its
// name alone wouldn't come out the same (in code, right behind a letter, an emoji that was deleted)
export function cemoIn(text, s = cur()) {
  if (!text.includes("<:")) return text;
  const l = text.split(/(<:[a-z0-9_]{2,32}:[A-Za-z0-9_-]{8,24}>)/), sent = (i, x) => { l[i] = x; return cemoOut(l.join(""), s); };
  for (let i = 1; i < l.length; i += 2) {
    const raw = l[i], f = cemoFind(s, CEMO_ONE.exec(raw)[2]);
    if (f && sent(i, `:${f.em.name}:`) !== sent(i, cemoToken(f.em))) l[i] = raw; else if (f) l[i] = `:${f.em.name}:`;
  }
  return l.join("");
}
// --- Server settings → Emoji (the page itself: own-list.js, own-files.js)
// the name as someone may type it: ":Party Parrot:" → party_parrot
const cemoFix = (text) => text.trim().toLowerCase().replace(/^:+|:+$/g, "").replace(/[\s-]+/g, "_");
const cemoNameWhy = (s, name, x = null) => (!CEMO_NAME.test(name) ? "2 to 32 letters, digits or _" : cemoList(s).some((o) => o !== x && o.name === name) ? `There's already an emoji called :${name}:` : "");
function cemoFree(s, base) { // a name nobody has yet: party, party_2, party_3
  let name = base;
  for (let i = 2; cemoList(s).some((x) => x.name === name); i++) name = base.slice(0, 32 - String(i).length - 1) + "_" + i;
  return name;
}
// a picked file → the bytes that get uploaded, null when the cropping was called off. Alone and bigger than an emoji it is
// cropped by hand; one of several, or a small square, is fitted in as it is, whole
async function cemoBytes(f, only) {
  if (!CEMO_TYPES.has(f.type)) throw quietError("Only PNG, JPEG, GIF and WebP pictures work here");
  if (f.type === "image/gif" && f.size <= CEMO_GIF_MAX) {
    const b = new Uint8Array(await f.arrayBuffer());
    if (b[0] !== 0x47 || b[1] !== 0x49 || b[2] !== 0x46) throw quietError("That picture can't be read");
    return b;
  }
  const bmp = await createImageBitmap(f).catch(() => { throw quietError("That picture can't be read"); }), { width: w, height: h } = bmp;
  let blob;
  if (only && (w !== h || w > 2 * CEMO_PX)) { bmp.close(); blob = await cropImage(f, { w: CEMO_PX, h: CEMO_PX, title: "Crop the emoji" }); } else {
    const cv = mkEl("canvas", { width: CEMO_PX, height: CEMO_PX }), c = cv.getContext("2d"), k = CEMO_PX / Math.max(w, h);
    c.imageSmoothingQuality = "high";
    c.drawImage(bmp, (CEMO_PX - w * k) / 2, (CEMO_PX - h * k) / 2, w * k, h * k);
    bmp.close();
    blob = await new Promise((r) => cv.toBlob(r, "image/webp", 0.9));
  }
  return blob && new Uint8Array(await blob.arrayBuffer());
}
const cemoStill = (f) => (f.type === "image/gif" && f.size > CEMO_GIF_MAX ? "That GIF is over 190 KB, so it doesn't move any more" : "");
const CEMO_PAGE = fileKind({
  id: "emoji", many: "emoji", icon: "smile", max: CEMO_MAX, accept: [...CEMO_TYPES].join(","), box: "Emoji picture", add: "Add emoji", around: ":", copy: true,
  hint: "Drop pictures anywhere on this page to add them, or paste one.", drop: "Drop them here to make emoji of them",
  none: "Add pictures of your own. Everyone here can use them as :name: in messages and reactions.", none2: "This server has no pictures of its own to use as :name: in messages and reactions.",
  about: "Everyone here can use them as :name: in messages and reactions, and finds them first in the emoji picker. They are stored encrypted with the server's key, like the server's icon. PNG, JPEG, GIF or WebP: a picture becomes a 128 px square, and a GIF under 190 KB stays as it is, so it keeps moving. A name is made of a to z, 0 to 9 and _.",
  list: cemoList, may: mayEmoji, title: (x) => `:${x.name}:`, face: (s, x) => cemoImg(s, x, false, true), look: (f) => CEMO_TYPES.has(f.type),
  make: async (s, f, only) => {
    const bytes = await cemoBytes(f, only);
    if (!bytes) return null;
    const id = rand(9), img = await uploadImage(s, bytes, false);
    await sendGov(s, { k: "emoji", id, name: cemoFree(s, cemoName(f.name) || "emoji"), img });
    return { id, note: cemoStill(f) };
  },
  fix: cemoFix, why: cemoNameWhy, send: (s, x, name) => sendGov(s, { k: "emoji", id: x.id, name }), remove: (s, x) => sendGov(s, { k: "emoji-delete", id: x.id }),
  gone: (s, x) => `Messages and reactions that use it show :${x.name}: as text from then on.`,
  more: (s, x) => [{ label: "Change the picture…", icon: "image", hint: "Also where it was used", run: () => cemoSwap(s, x) }],
});
// another picture for the same emoji: everywhere it was used shows the new one
async function cemoSwap(s, x) {
  const f = await pickImage(), now = () => { const e = cemoFind(s, x.id); if (!e) throw Object.assign(quietError(`:${x.name}: was deleted meanwhile`), { plain: true }); return e.em; }; // (cropping takes a while: someone may have renamed or deleted it)
  if (!f) return;
  try {
    const bytes = await cemoBytes(f, true);
    if (!bytes || !now()) return;
    const img = await uploadImage(s, bytes, false), { id, name } = now();
    await sendGov(s, { k: "emoji", id, name, img });
    toast(cemoStill(f) || `:${name}: has a new picture`);
  } catch (e) { if (!e || !e.quiet) console.error(e); toast(fbText(e, "Not changed")); }
  refreshServerSettings();
}
export const srvEmoji = (s, el) => filesPage(s, el, CEMO_PAGE);
export const emojiTools = (s) => ownTools(s, CEMO_PAGE);
if (DEMO) window.hiveEmoji = { cemoList, cemoFind, cemoWhy, cemoOut, cemoToken, sendGov, P }; // test handle
