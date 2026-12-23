import { clean } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { $, DEMO } from "../core/constants.js";
import { rand, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { EMOJI_TEST, ONLY_EMOJI } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { iCan } from "./governance.js";
import { nameOf } from "./rekey.js";
import { quietError } from "./role-picker.js";
import { fmtDate, renderServerSettings, srvCard } from "./settings-dialog.js";
import { normImg } from "../people/profiles.js";
import { imgKey, imgReady, imgUrl, uploadImage } from "../people/pictures.js";
import { cropImage } from "../people/crop.js";
import { cur } from "../render/render.js";
import { confirmBox } from "../ui/dialogs.js";
import { emojiSug, inCode } from "../ui/shortcodes.js";
import { prefs } from "../settings/prefs.js";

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
const cemoList = (s) => (s && !s.dm && s.g && s.g.emoji ? [...s.g.emoji.values()].sort((a, b) => a.name.localeCompare(b.name)) : []);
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
// <img> of emoji em (of server s); decrypted once, then from imgReady. Can't be opened: its :name: as text.
export function cemoImg(s, em, title = true) {
  const n = ":" + em.name + ":", ready = imgReady.get(imgKey(s, em.img));
  const img = mkEl("img", { class: "emoji cemoji", alt: n, draggable: "false", src: ready || CEMO_BLANK });
  if (title) img.title = n;
  if (!ready) imgUrl(s, em.img).then((u) => { img.src = u; }).catch(() => { if (img.isConnected) img.replaceWith(document.createTextNode(n)); });
  return img;
}
// the picker's glyph for a token (picture, or :name: when it isn't one of the open server's); null: not a token
export function cemoGlyph(u) {
  const t = cemoTok(u);
  if (!t) return null;
  const [, name, id] = CEMO_ONE.exec(t), f = cemoFind(cur(), id);
  return f ? cemoImg(f.s, f.em, false) : document.createTextNode(":" + name + ":");
}
// replaces the tokens in root's text (not in code, not in the name line) with pictures / ":name:"; counts them
function cemoFill(s, root) {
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
// --- the picker: the open server's emoji as a section of their own, and in search results
export function cemoPickItems(s) {
  return cemoList(s).map((em) => ({ u: cemoToken(em), name: em.name, codes: [em.name], find: em.name + " " + em.name.replace(/_/g, " "), order: -1 }));
}
export function cemoPickSec(addSection) {
  const s = cur(), items = cemoPickItems(s);
  if (items.length) addSection("server", s.name || "This server", items[0].u, items);
}
// --- the composer: ":na" suggestions ({name, it: {u: token}, c: emoji, cs: server}, see updateEmojiSug), and ":name:"
export function cemoSug(q) {
  const s = cur();
  return cemoList(s).map((em) => ({ em, rank: em.name === q ? 0 : em.name.startsWith(q) ? 1 : em.name.includes(q) ? 2 : -1 }))
    .filter((x) => x.rank >= 0).sort((a, b) => a.rank - b.rank || a.em.name.length - b.em.name.length).slice(0, 8)
    .map((x) => ({ name: x.em.name, it: { u: cemoToken(x.em) }, c: x.em, cs: s }));
}
// the closing colon of ":name:" was just typed (m: SC_DONE's match before the caret)
export function cemoTyped(ta, pos, m) {
  const name = m[2].toLowerCase(), em = cemoList(cur()).find((x) => x.name === name);
  if (!em) return false;
  const start = pos - m[0].length + m[1].length;
  if (inCode(ta.value, start)) return false;
  ta.setRangeText(cemoToken(em), start, pos, "end");
  emojiSug.list = []; $("emojiPop").hidden = true;
  return true;
}
// on send: every ":name:" of one of the open server's emoji (not in code) becomes its token
export function cemoOut(text) {
  const list = cemoList(cur());
  if (!list.length || typeof text !== "string" || !text.includes(":")) return text;
  const by = new Map(list.map((em) => [em.name, em]));
  const re = /(^|[^\w:/<]):([a-z0-9_]{2,32}):/gi;
  for (let pass = 0; pass < 20; pass++) { // back to back (:a::b:)
    const src = text;
    text = src.replace(re, (all, pre, name, off) => { const em = by.get(name.toLowerCase()); return em && !inCode(src, off + pre.length) ? pre + cemoToken(em) : all; });
    if (text === src) break;
  }
  return text;
}
// --- Server settings → Emoji
export function srvEmoji(s, el) {
  const list = cemoList(s), may = mayEmoji(s);
  const nameIn = mkEl("input", { maxLength: 32, placeholder: "name (optional: else from the file name)", "aria-label": "Name for the new emoji", autocomplete: "off", spellcheck: "false" });
  const file = mkEl("input", { type: "file", accept: [...CEMO_TYPES].join(","), class: "cemo-file", hidden: true, "aria-label": "Emoji picture" });
  const up = mkEl("button", { type: "button", class: "primary", text: "Upload emoji", "data-fb": "cemo-upload", disabled: !may || list.length >= CEMO_MAX, onclick: () => file.click() });
  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    if (!CEMO_TYPES.has(f.type)) return toast("Pick a PNG, JPEG, GIF or WebP picture");
    const typed = nameIn.value.trim();
    let name = cemoName(typed || f.name);
    if (typed && name !== typed.toLowerCase()) return toast("Names are 2 to 32 letters, digits or _");
    if (!name) name = "emoji";
    const taken = new Set(cemoList(s).map((x) => x.name));
    if (taken.has(name)) {
      if (typed) return toast(`There's already an emoji called :${name}:`);
      for (let i = 2; taken.has(name); i++) name = name.slice(0, 32 - String(i).length - 1) + "_" + i;
      if (taken.has(name) || !CEMO_NAME.test(name)) return toast("Give it a name first");
    }
    let bytes = null;
    if (f.type === "image/gif" && f.size <= CEMO_GIF_MAX) {
      bytes = new Uint8Array(await f.arrayBuffer());
      if (bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46) return toast("That picture can't be read");
    } else {
      const blob = await cropImage(f, { w: CEMO_PX, h: CEMO_PX, title: "Crop the emoji" });
      if (!blob) return;
      bytes = new Uint8Array(await blob.arrayBuffer());
    }
    const ok = await withFeedback(up, async () => {
      const img = await uploadImage(s, bytes, false);
      await sendGov(s, { k: "emoji", id: rand(9), name, img });
      return `Added :${name}:`;
    }, { busy: "Uploading…", fail: "Not added" });
    if (ok) { nameIn.value = ""; renderServerSettings(); }
  };
  const rows = mkEl("div", { class: "cemo-list" });
  for (const em of list) {
    const nm = mkEl("input", { value: em.name, maxLength: 32, disabled: !may, "aria-label": `Name of :${em.name}:`, autocomplete: "off", spellcheck: "false" });
    const save = mkEl("button", { type: "button", text: "Rename", "data-fb": "cemo-ren-" + em.id, hidden: !may, onclick: () => withFeedback(save, async () => {
      const n = nm.value.trim().toLowerCase();
      if (n === em.name) return "No change";
      if (!CEMO_NAME.test(n)) throw quietError("Names are 2 to 32 letters, digits or _");
      await sendGov(s, { k: "emoji", id: em.id, name: n });
      return "Renamed";
    }, { busy: "Saving…", fail: "Not renamed" }) });
    nm.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); save.click(); } };
    const del = mkEl("button", { type: "button", class: "ghost danger", text: "Delete", hidden: !may, onclick: async () => {
      if (await confirmBox({ title: `Delete :${em.name}:?`, text: "Messages and reactions that use it show :" + em.name + ": as text from then on.", ok: "Delete",
        run: () => sendGov(s, { k: "emoji-delete", id: em.id }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } })) renderServerSettings();
    } });
    rows.append(mkEl("div", { class: "cemo-row", "data-id": em.id },
      mkEl("span", { class: "cemo-pic" }, cemoImg(s, em)),
      mkEl("div", { class: "cemo-name" }, may ? nm : mkEl("b", { text: ":" + em.name + ":" }),
        mkEl("small", { class: "muted", text: `by ${em.by ? nameOf(s, em.by) : "someone"}${em.at ? " · " + fmtDate(em.at) : ""}` })),
      may ? mkEl("div", { class: "cemo-acts" }, save, del) : null));
  }
  if (!list.length) rows.append(mkEl("p", { class: "muted", text: "No emoji yet." }));
  el.append(
    srvCard("Custom emoji",
      mkEl("p", { class: "muted", text: `Up to ${CEMO_MAX} pictures everyone here can use as :name: in messages and reactions, and pick from the emoji picker. Stored encrypted with the server's key, like the server icon.` }),
      may ? mkEl("div", { class: "cemo-up" }, nameIn, up, file) : mkEl("p", { class: "muted", text: "You need Manage emoji and sounds to add, rename or delete them." }),
      may ? mkEl("p", { class: "muted small", text: "PNG, JPEG, GIF or WebP. Cropped to a 128 px square; a GIF under 190 KB stays as it is (animated). Names: a-z, 0-9 and _." }) : null),
    srvCard(`Emoji — ${list.length} of ${CEMO_MAX}`, rows));
}
if (DEMO) window.hiveEmoji = { cemoList, cemoFind, cemoWhy, cemoOut, cemoToken, sendGov, P }; // test handle
