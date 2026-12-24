import { actsAs } from "../kit/el.js";
import { inviteCard } from "../server/settings-dialog.js";
import { atShown } from "../people/nicknames.js";
import { texInline } from "./tex.js";
import { tableAt } from "./tables.js";
import { GT_LINK, gtLink } from "../settings/chatbox.js";
import { msgChip } from "../chat/message-links.js";
import { timeEl } from "../features/times.js";

// --- tiny safe formatter: **bold** *italic* ~~strike~~ ||spoiler|| `code` ```blocks``` > quotes, links, @mentions,
// [masked links](https://…); line blocks (fillLines): # / ## / ### headers, -# subtext, - * 1. lists
const INLINE_RE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\|\|[^|\n]+\|\|)|(\*[^*\s][^*\n]*\*)|(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|(@[^\s@]{1,30})|(\[([^\[\]\n]{1,200})\]\((https?:\/\/[^\s<>"'()]{1,2000})\))|(<t:-?\d{1,12}(?::[tTdDfFR])?>)|(\$\$[^$]{1,1500}\$\$|(?<![\w$\\])\$(?![\s$])[^$\n]{0,299}[^$\s\\]\$(?![\w$]))/g;
export function fillInline(el, text) {
  let i = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    if (m.index > i) el.append(text.slice(i, m.index));
    const tok = m[0];
    let node;
    if (m[1]) { node = document.createElement("code"); node.textContent = tok.slice(1, -1); }
    else if (m[2]) { node = document.createElement("b"); node.textContent = tok.slice(2, -2); }
    else if (m[3]) { node = document.createElement("s"); node.textContent = tok.slice(2, -2); }
    else if (m[4]) {
      node = actsAs("button", document.createElement("span")); node.className = "spoiler"; node.textContent = tok.slice(2, -2);
      node.title = "Spoiler, click to show"; node.setAttribute("aria-label", "Spoiler"); // (a screen reader doesn't give it away either)
      node.onclick = (e) => { e.stopPropagation(); if (node.classList.toggle("shown")) node.removeAttribute("aria-label"); else node.setAttribute("aria-label", "Spoiler"); };
    }
    else if (m[5]) { node = document.createElement("i"); node.textContent = tok.slice(1, -1); }
    else if (m[6]) {
      node = msgChip(tok) || inviteCard(tok); // a Hive message link: "jump to message" chip; an invite: a card
      if (!node) { node = document.createElement("a"); node.href = tok; node.textContent = tok; node.target = "_blank"; node.rel = "noopener noreferrer"; }
    }
    else if (m[7]) { node = document.createElement("span"); node.className = "at"; node.textContent = atShown(tok); if (node.textContent !== tok) node.title = tok; }
    else if (m[11]) node = timeEl(tok) || tok; // a time, on my own clock (times in everyone's own time zone)
    else if (m[12]) node = texInline(tok) || tok; // maths
    else node = maskedLink(m[9], m[10]) || tok;
    el.append(node);
    i = m.index + tok.length;
  }
  if (i < text.length) el.append(text.slice(i));
}
// a label that looks like a link of Hive's own: "#design", "see #1-plans", "ask @Alice", "🧵 plans", "design › message", also with a
// sign that only looks like the #. (Not "PR #68", "C# guide" or "@types/node")
const HASH = "(?:[#♮♯⧣⋕⌗ⵌ]|井(?!\\p{Script=Han}|\\p{Script=Hiragana}|\\p{Script=Katakana}))", OUR_SIGN = `(?:${HASH}|@(?![\\w.-]+/\\w))`;
const LIKE_OURS = new RegExp(`^[^\\p{L}\\p{N}]*${OUR_SIGN}|(?<![A-Za-z0-9])${OUR_SIGN}\\p{M}*(?:\\p{L}|\\p{N}+[-_\\p{L}])|[🔓🧵]|[^\\p{L}\\p{N}\\s]\\s*message\\s*$`, "iu");
const TURNS = /[\u202A-\u202E\u2066-\u2069]/; // what turns the words around: they can show anything
// [label](https://…): only http(s); the real address shows on hover, and a label that looks like a
// different address gets the real host next to it, so "[bank.com](https://evil.example)" can't fool anyone
function maskedLink(label, href) {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const a = document.createElement("a");
  a.href = u.href; a.target = "_blank"; a.rel = "noopener noreferrer"; a.className = "masked";
  a.textContent = label; a.title = u.href;
  // any address-like word in the label counts ("Log in at paypal.com now", "paypal.com.", a trailing space), after
  // folding look-alikes: NFKC (fullwidth letters), invisible format characters out, the ideographic full stops as "."
  const host = (h) => h.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  const bare = label.replace(/[\p{Cf}\p{DI}]/gu, ""), norm = bare.normalize("NFKC").replace(/[\u3002\uFF0E\uFF61]/g, ".");
  const looks = [...norm.matchAll(/(?<![\p{L}\p{N}-])((?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,})(?![\p{L}\p{N}-])/gu)].map((x) => x[1]);
  let real = u.hostname;
  try { real = decodeURIComponent(real); } catch {}
  const itself = (h) => host(h) === host(u.hostname) || host(h) === host(real); // (an address that says where it goes: "medium.com/@anna")
  if (TURNS.test(label) || !looks.every(itself) || (!looks.length && [norm, bare].some((x) => LIKE_OURS.test(x)))) {
    const h = document.createElement("span"); h.className = "masked-host"; h.textContent = " (" + u.hostname + ")";
    a.append(h);
  }
  return a;
}
const MD_HEAD = /^(#{1,3})\s+(\S.*)$/;
const MD_SUB = /^-#\s+(\S.*)$/;
const MD_UL = /^(\s*)[-*]\s+(\S.*)$/;
const MD_OL = /^(\s*)(\d{1,9})[.)]\s+(\S.*)$/;
// o.gt: ">" lines are greentext (4chan style, the ">" stays; ">>12345" links to message 12345), see gtOf
export function fillLines(el, text, o = {}) {
  const lines = text.split("\n");
  let buf = "", list = null; // list: {el, ordered} while consecutive list lines come in
  const flush = () => { if (buf) { fillInline(el, buf); buf = ""; } };
  const block = (tag, cls, content) => { flush(); list = null; const d = document.createElement(tag); d.className = cls; fillInline(d, content); el.append(d); return d; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], tb = line.includes("|") ? tableAt(lines, i) : null;
    if (tb) { flush(); list = null; el.append(tb.el); i += tb.n - 1; continue; } // a table
    let m;
    if (o.gt && line[0] === ">") {
      const ql = line.match(GT_LINK);
      if (ql) { const d = block("div", "gt-line", line.slice(ql[0].length)); d.prepend(gtLink(ql[1], o)); }
      else block("div", "greentext", line);
    }
    else if (/^>\s?/.test(line)) block("div", "quote", line.replace(/^>\s?/, ""));
    else if ((m = line.match(MD_SUB))) block("div", "md-sub", m[1]);
    else if ((m = line.match(MD_HEAD))) block("div", "md-h md-h" + m[1].length, m[2]);
    else if ((m = line.match(MD_UL) || line.match(MD_OL))) {
      flush();
      const ordered = m.length === 4;
      if (!list || list.ordered !== ordered) {
        list = { el: document.createElement(ordered ? "ol" : "ul"), ordered };
        list.el.className = "md-list";
        if (ordered && Number(m[2]) !== 1) list.el.start = Math.min(Number(m[2]), 1e9);
        el.append(list.el);
      }
      const li = document.createElement("li");
      if (m[1].replace(/\t/g, "  ").length >= 2) li.className = "md-in"; // indented: one level deeper
      fillInline(li, ordered ? m[3] : m[2]);
      list.el.append(li);
    } else { list = null; buf += line + (i < lines.length - 1 ? "\n" : ""); }
  }
  flush();
}
// markdown off: the text as typed; links (and Hive message links / invites), @mentions and times still work
const PLAIN_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|(@[^\s@]{1,30})|(<t:-?\d{1,12}(?::[tTdDfFR])?>)/g;
export function fillPlain(el, text) {
  let i = 0;
  for (const m of text.matchAll(PLAIN_RE)) {
    if (m.index > i) el.append(text.slice(i, m.index));
    let node;
    if (m[1]) {
      node = msgChip(m[0]) || inviteCard(m[0]);
      if (!node) { node = document.createElement("a"); node.href = m[0]; node.textContent = m[0]; node.target = "_blank"; node.rel = "noopener noreferrer"; }
    } else if (m[3]) node = timeEl(m[0]) || m[0];
    else { node = document.createElement("span"); node.className = "at"; node.textContent = m[0]; }
    el.append(node);
    i = m.index + m[0].length;
  }
  if (i < text.length) el.append(text.slice(i));
}
