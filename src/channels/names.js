import { channelSlug } from "../shared/basics.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { actsAs, mkEl } from "../kit/el.js";
import { hitText } from "../kit/list.js";
import { canSee } from "./private.js";
import { fits } from "../composer/mentions.js";
import { fillInline } from "../render/markdown.js";
import { chatInFront, openChannel, openServer } from "../ui/navigation.js";
import { prefs } from "../settings/prefs.js";
import { chanItems } from "../ui/choosers.js";
import { putText } from "../composer/suggest.js";

// ---------- #name: a channel in a text ----------
// What goes out is the name as anyone reads it ("see #rules"). The app of whoever reads it makes a link of it, to the channel of
// that server with this name, if they can see it: nobody learns of a channel that is hidden from them, and older messages and
// what a bot writes have their links too. In a DM there are no channels, so nothing is done there.
const CH = "[\\p{L}\\p{M}\\p{N}_-]", FREE = "(?<![\\p{L}\\p{M}\\p{N}_#&/])"; // (not in a word, "##", "&#38;" or an address)
const CHAN_IN = new RegExp(`${FREE}#((?=[\\p{L}\\p{N}_-])${CH}{1,40})(?!${CH})`, "gu"), CHAN_TYPED = new RegExp(`${FREE}#(${CH}{0,40})$`, "u"), CHAN_REST = new RegExp(`^${CH}*`, "u");
const CHAN_MAX = 25;

// ---- the list in the message box (composer/suggest.js)
// Names that start with what is typed, then those with a word that does. "we're #1" and a name that is there in full are left
// alone: Enter sends them, Tab still takes what is in the list
export function channelView(c) {
  const { s, text, caret } = c, m = s && !s.dm && prefs.chat.mention ? CHAN_TYPED.exec(text.slice(0, caret)) : null; // (chat box settings)
  if (!m) return null;
  const q = m[1].normalize("NFKC").toLowerCase(), start = caret - m[1].length - 1, at = (x) => { const i = q ? fits(x.label, q) : 0; return i > 1 ? -1 : i; };
  const all = chanItems(s).map((x) => [x, at(x)]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]).slice(0, CHAN_MAX).map(([x]) => x);
  if (!all.length) return null;
  const rest = text.slice(caret), word = CHAN_REST.exec(rest)[0].length, next = rest.slice(word);
  return { key: "ch|" + start, q, label: "Channels", many: (n) => `${n} ${n === 1 ? "channel" : "channels"}`, slim: true, enter: /^\d+$/.test(q) || all.some((x) => x.label === q) ? "moved" : true,
    rows: all.map((x) => ({ id: x.value, put: x.label, title: mkEl("span", { class: "sg-n" }, q ? hitText(x.label, q, true) : x.label), pic: x.pic, side: x.group, name: `${x.label}, ${x.group}` })),
    pick: (r, b) => putText(b.ta, "#" + r.put + (/^[.,!?:;)\]}]/.test(next) ? "" : " "), start, caret + word + (/^\s/.test(next) ? 1 : 0)) };
}

// ---- the links in a text that was drawn (render/highlight.js fillText, with {s}: the server it was written in)
// fillSaid: one line of what people wrote, with its #channels (a poll's question, a checklist, an event)
export function fillSaid(el, text, s) { fillInline(el, text); if (text.includes("#")) chanLinks(el, s); return el; }
export function chanLinks(el, s) {
  if (s.dm) return;
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), all = [];
  while (tw.nextNode()) if (tw.currentNode.data.includes("#") && !tw.currentNode.parentElement.closest("a, code, pre, button, math, .spoiler, .at")) all.push(tw.currentNode);
  for (const n of all) {
    const out = [];
    let at = 0;
    for (const m of n.data.matchAll(CHAN_IN)) {
      const name = channelSlug(m[1], ""), id = name && s.chOrder.find((x) => s.channels.get(x)?.name === name && canSee(s, x));
      if (!id) continue;
      out.push(n.data.slice(at, m.index), chanLink(s, id, m[0]));
      at = m.index + m[0].length;
    }
    if (at) n.replaceWith(...out, n.data.slice(at));
  }
}
function chanLink(s, id, text) {
  const a = actsAs("link", mkEl("span", { class: "chan-link", text, title: s.channels.get(id).topic || null, "data-channel": id }));
  a.onclick = (e) => { e.stopPropagation(); openChan(s, id); };
  return a;
}
// (from the chat beside it can be another server's, and the channel can be gone since the message was drawn)
async function openChan(s, id) {
  if (!s.channels.has(id) || !canSee(s, id)) return toast("That channel isn't there any more");
  if (S.current !== s.id) await openServer(s.id, id); else if (s.current !== id) await openChannel(s, id);
  chatInFront();
}
