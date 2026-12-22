import { $ } from "../core/constants.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { gifUrlsIn } from "../features/gifs.js";
import { canSee } from "../channels/private.js";
import { boxFor, loadChannel, loadOlder } from "./incoming.js";
import { isImage, snippet } from "./files.js";
import { cur } from "../render/render.js";
import { mfEl } from "./extras.js";
import { jumpToMessage } from "./message-links.js";
import { isVideo, urlsIn, VIDEO_URL, YT_RE } from "../features/embeds.js";
import { fmtWhen, openPanel, panelItem } from "./side-panels.js";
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
    else if (key === "in" && val) f.in.push(val.replace(/^#/, "").toLowerCase());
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
function searchMatch(f, m, chName) {
  if (m.deleted || m.local) return false;
  const name = m.n.toLowerCase(), text = (m.t || "").toLowerCase();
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
export function openSearchPanel(prefill) {
  const s = cur();
  if (!s) return;
  const p = openPanel("search", "Search " + s.name, $("searchBtn"));
  if (!p) return;
  p._server = s.id;
  const input = mfEl("input", { type: "search", className: "mf-search", placeholder: "Search  (from: in:#channel has:image before:2026-01-31 …)", value: prefill ?? S.lastSearch ?? "", autocomplete: "off" });
  const help = mfEl("div", { className: "mf-help" });
  for (const tip of ["from:", "in:#", "has:image", "has:file", "has:link", "has:gif", "has:poll", "has:checklist", "has:video", "mentions:", "before:", "after:", "during:"]) {
    const b = mfEl("button", { type: "button", className: "mf-chip", textContent: tip });
    b.onclick = () => {
      const v = input.value;
      input.value = v + (v && !/\s$/.test(v) ? " " : "") + (/^(before|after|during):$/.test(tip) ? tip + new Date().toISOString().slice(0, 10) + " " : tip);
      input.focus(); run();
    };
    help.append(b);
  }
  if (canJumpDate(s, s.current)) { // (jump to a date)
    const b = mfEl("button", { type: "button", className: "mf-chip", title: "Scroll this channel to a day" }, icon("calendar"), " Jump to a date");
    b.onclick = () => jumpDateDialog();
    help.append(b);
  }
  const status = mfEl("div", { className: "mf-note" });
  const results = mfEl("div", { className: "mf-results" });
  const more = mfEl("button", { type: "button", className: "link-btn", textContent: "Search older messages too" });
  p._body.append(input, help, status, results, more);
  let timer = 0;
  const run = () => {
    clearTimeout(timer);
    const q = input.value.trim();
    S.lastSearch = q;
    results.textContent = "";
    const seen = s.chOrder.filter((ch) => canSee(s, ch)); // channels I can't see aren't searched
    const pending = seen.some((ch) => !boxFor(s, ch).loaded);
    more.hidden = !seen.some((ch) => boxFor(s, ch).more);
    if (!q) { status.textContent = pending ? "Loading channels…" : "Type to search every channel in this server."; return; }
    const f = parseSearch(q), hits = [];
    for (const ch of seen) {
      const c = s.channels.get(ch), box = boxFor(s, ch);
      for (const m of box.rows) if (searchMatch(f, m, c.name)) hits.push({ m, ch, c, t: null });
    }
    if (s.thr) for (const t of s.thr.byId.values()) {
      const c = s.channels.get(t.chId);
      if (t.stub || t.lost || t.gone || !c || !canSee(s, t.chId)) continue;
      for (const m of t.box.rows) if (searchMatch(f, m, c.name)) hits.push({ m, ch: t.chId, c, t });
    }
    hits.sort((a, b) => (a.m.at < b.m.at ? 1 : -1));
    status.textContent = `${hits.length} result${hits.length === 1 ? "" : "s"}` + (hits.length > 100 ? " (newest 100 shown)" : "") + (pending ? " · still loading channels…" : "");
    for (const h of hits.slice(0, 100)) {
      results.append(panelItem({
        where: "#" + h.c.name + (h.t ? " › " + h.t.name : ""), who: h.m.n, text: snippet(h.m, 160), when: fmtWhen(h.m.at),
        onJump: () => jumpToMessage(s.id, h.ch, h.m.id, h.t ? h.t.id : null),
      }));
    }
  };
  p._run = run;
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 200); };
  input.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } };
  more.onclick = async () => {
    more.disabled = true; more.textContent = "Loading older messages…";
    for (const ch of s.chOrder) if (canSee(s, ch) && boxFor(s, ch).more) await loadOlder(s, ch);
    more.disabled = false; more.textContent = "Search older messages too";
    run();
  };
  run();
  input.focus();
  (async () => {
    for (const ch of s.chOrder.slice()) if (!boxFor(s, ch).loaded && s.channels.has(ch) && canSee(s, ch)) await loadChannel(s, ch);
    if ($("mfPanel") === p) run();
  })();
}
