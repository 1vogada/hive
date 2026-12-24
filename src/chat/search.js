import { channelSlug } from "../shared/basics.js";
import { gifUrlsIn, isImage, isVideo } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmBtn } from "../kit/form.js";
import { lsEmpty, lsFind, lsWait } from "../kit/list.js";
import { pnItem, sidePanel } from "../kit/panel.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { nsfwBlocked } from "../channels/age-warning.js";
import { saidBy } from "../people/profiles.js";
import { boxFor, loadChannel, loadOlder } from "./incoming.js";
import { boxIn } from "./loading.js";
import { snippet } from "./files.js";
import { cur } from "../render/render.js";
import { fmtWhen } from "../render/message.js";
import { jumpToMessage } from "./message-links.js";
import { urlsIn, VIDEO_URL, YT_RE } from "../features/embeds.js";
import { eachChat } from "./all-chats.js";
import { dmTitle } from "../dm/names.js";
import { canJumpDate, jumpDateDialog } from "./jump-date.js";

// ---- 10. search: the whole server (every channel, plus open threads), loaded + fetched history.
// Filters: from:<name> in:#channel has:image|file|link|gif|poll|checklist|video|embed before:/after:/during:YYYY-MM-DD
// mentions:<name>, and free text (every word must match). "quotes" keep spaces: from:"Ivo P"
const SEARCH_HAS = ["image", "file", "link", "gif", "poll", "checklist", "video", "embed"];
export function parseSearch(q) {
  const f = { from: [], in: [], has: [], mentions: [], before: null, after: null, words: [] };
  const day = (v) => { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v); if (!m) return null; const d = new Date(+m[1], +m[2] - 1, +m[3]); return isNaN(d) ? null : d; };
  for (const m of q.matchAll(/(\w+):(?:"([^"]*)"|(\S+))|"([^"]*)"|(\S+)/g)) {
    const key = (m[1] || "").toLowerCase(), val = (m[2] ?? m[3] ?? "").trim();
    if (key === "from" && val) f.from.push(val.replace(/^@/, "").toLowerCase());
    else if (key === "in" || /^in:$/i.test(m[0])) { const name = channelSlug(val.replace(/^#/, ""), ""); if (name) f.in.push(name); } // (one that names nothing, or nothing yet: every channel)
    else if (key === "has" && SEARCH_HAS.includes(val.toLowerCase())) f.has.push(val.toLowerCase());
    else if (key === "mentions" && val) f.mentions.push(val.replace(/^@/, "").toLowerCase());
    else if ((key === "before" || key === "after" || key === "during" || key === "on") && day(val)) {
      const d = day(val), next = new Date(d); next.setDate(d.getDate() + 1);
      if (key === "before") f.before = d;
      else if (key === "after") f.after = next;
      else { f.after = d; f.before = next; }
    } else { const w = (m[4] ?? m[0]).trim().toLowerCase(); if (w) f.words.push(w); }
  }
  return f;
}
function msgHas(m, what) {
  const urls = urlsIn(m.t), files = m.files || [];
  if (what === "image") return files.some(isImage) || gifUrlsIn(m.t).length > 0;
  if (what === "file") return files.some((x) => !isImage(x));
  if (what === "link") return urls.length > 0;
  if (what === "gif") return gifUrlsIn(m.t).length > 0 || files.some((x) => x.type === "image/gif");
  if (what === "poll") return !!m.poll;
  if (what === "checklist") return !!m.cl;
  if (what === "video") return files.some(isVideo) || urls.some((u) => YT_RE.test(u) || VIDEO_URL.test(u.split(/[?#]/)[0]));
  if (what === "embed") return urls.some((u) => YT_RE.test(u));
  return false;
}
function searchMatch(s, f, m, chName) {
  if (m.deleted || m.local) return false;
  const name = `${m.n}\n${saidBy(s, m)}`.toLowerCase(), text = (m.t || "").toLowerCase(); // (my private nickname for them finds them too)
  if (f.from.length && !f.from.some((x) => name.includes(x))) return false;
  if (f.in.length && !f.in.some((x) => chName === x || chName.startsWith(x))) return false;
  if (f.has.some((h) => !msgHas(m, h))) return false;
  if (f.mentions.length && !f.mentions.some((x) => text.includes("@" + x))) return false;
  const at = new Date(m.at);
  if (f.before && !(at < f.before)) return false;
  if (f.after && !(at >= f.after)) return false;
  const hay = text + " " + name + " " + (m.files || []).map((x) => x.name.toLowerCase()).join(" ") + (m.poll ? " " + m.poll.a.join(" ").toLowerCase() : "");
  return f.words.every((w) => hay.includes(w));
}
// a filter chip: what it puts in the box, its words, its icon
const SEARCH_TIPS = [["from:", "From", "user"], ["in:#", "In a channel", "hash"], ["mentions:", "Mentions", "at"], ["has:image", "Pictures", "image"], ["has:file", "Files", "file"], ["has:link", "Links", "link"], ["has:video", "Videos", "camera"],
  ["has:gif", "GIFs", ""], ["has:poll", "Polls", "poll"], ["has:checklist", "Checklists", "checklist"], ["before:", "Before", "calendar"], ["after:", "After", "calendar"], ["during:", "On a day", "calendar"]];
export function openSearchPanel(prefill) {
  const s = cur();
  if (!s) return;
  let timer = 0, found = [], state = "", busy = false;
  const box = lsFind({ label: "Search messages", value: prefill ?? S.lastSearch ?? "", input: () => { clearTimeout(timer); timer = setTimeout(run, 200); }, keys: (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } } }), input = box.input;
  const tips = mkEl("div", { class: "srch-tips", role: "group", "aria-label": "Filters" }, SEARCH_TIPS.map(([put, label, ico]) => mkEl("button", { type: "button", class: "srch-tip", title: put, onclick: () => {
    const v = input.value;
    input.value = v + (v && !/\s$/.test(v) ? " " : "") + (/^(before|after|during):$/.test(put) ? put + new Date().toISOString().slice(0, 10) + " " : put);
    input.focus(); input.dispatchEvent(new Event("input"));
  } }, ico && icon(ico), label)));
  // channels I can't see aren't searched, nor those whose age warning I haven't clicked through
  const seen = () => s.chOrder.filter((ch) => s.channels.has(ch) && canSee(s, ch) && !nsfwBlocked(s, s.channels.get(ch)));
  const aged = () => s.chOrder.filter((ch) => canSee(s, ch) && nsfwBlocked(s, s.channels.get(ch))).map((ch) => (s.dm ? dmTitle(s) : "#" + s.channels.get(ch).name));
  const p = sidePanel("search", { title: "Search", sub: s.name, icon: "search", btn: $("searchBtn"), top: [box, tips],
    tools: canJumpDate(s, s.current) ? [{ icon: "calendar", label: "Jump to a date in this channel", run: () => jumpDateDialog() }] : [], // (jump to a date)
    draw: () => {
      const no = aged(), off = seen().filter((ch) => boxFor(s, ch).failed).length, more = [off > 0 && mkEl("div", { class: "srch-more srch-off" }, mkEl("p", { class: "pn-say" }, `${off} channel${off === 1 ? "" : "s"} couldn't be loaded, so ${off === 1 ? "it isn't" : "they aren't"} searched.`), fmBtn({ label: "Try again", icon: "refresh", small: true, run: load })), seen().some((ch) => boxFor(s, ch).more) && mkEl("div", { class: "srch-more" }, fmBtn({ label: "Search older messages too", icon: "history", small: true, fb: { busy: "Loading older messages…", done: "Loaded" }, run: async () => {
        for (const ch of seen()) if (boxFor(s, ch).more) await loadOlder(s, ch);
        run();
      } })), no.length > 0 && mkEl("p", { class: "pn-say" }, `Not searched: ${no.slice(0, 3).join(", ")}${no.length > 3 ? ` and ${no.length - 3} more` : ""}. ${no.length === 1 ? "It is age-restricted, and you haven't opened it" : "They are age-restricted, and you haven't opened them"} yet.`)];
      if (!input.value.trim()) return [busy ? lsWait(2) : lsEmpty({ icon: "search", title: `Search ${s.name}`, text: "Words, names and files in every channel you can see. The buttons above narrow it down." }), ...more];
      if (!found.length) return [busy ? lsWait(2) : lsEmpty({ icon: "search", title: "Nothing found", text: "Try another word, or fewer filters." }), ...more];
      return [mkEl("p", { class: "pn-say" }, state), ...found.slice(0, 100).map((h) => pnItem({ pic: memberAvatar(h.m.n, h.m.s, "avatar", s), who: saidBy(s, h.m), where: "#" + h.c.name + (h.t ? " › " + h.t.name : ""), text: snippet(h.m, 160), when: fmtWhen(h.m.at),
        run: () => jumpToMessage(s.id, h.ch, h.m.id, h.t ? h.t.id : null) })), ...more];
    } });
  if (!p) return;
  p._server = s.id;
  function run() {
    clearTimeout(timer);
    const q = input.value.trim(), chs = new Set(seen());
    S.lastSearch = q;
    busy = [...chs].some((ch) => { const b = boxFor(s, ch); return !boxIn(b) && !b.failed; });
    found = [];
    if (q) {
      const f = parseSearch(q);
      eachChat((_, ch, box, t) => { const c = s.channels.get(ch); if (chs.has(ch)) for (const m of box.rows) if (searchMatch(s, f, m, c.name)) found.push({ m, ch, c, t }); }, [s]);
      found.sort((a, b) => (a.m.at < b.m.at ? 1 : -1));
    }
    state = `${found.length} result${found.length === 1 ? "" : "s"}` + (found.length > 100 ? ", the newest 100 shown" : "") + (busy ? ". Still loading channels…" : "");
    if (p.isConnected) p.draw();
  }
  async function load() {
    for (const ch of seen()) if (s.channels.has(ch)) await loadChannel(s, ch, true);
    if (p.isConnected) run();
  }
  p._run = run;
  run();
  input.focus();
  load();
}
