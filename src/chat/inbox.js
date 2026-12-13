import { $ } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { canSee } from "../channels/private.js";
import { boxFor, EVERYONE_RE, loadChannel, mentionsMe } from "./incoming.js";
import { snippet } from "./files.js";
import { mfEl } from "./extras.js";
import { jumpToMessage } from "./message-links.js";
import { fmtWhen, openPanel, panelItem } from "./side-panels.js";

// ---- 9. inbox: @mentions of you, @everyone/@here and replies to your messages, from everything
// loaded in this session; opening it also loads the newest ~200 messages of every channel
const INBOX_READ = "hive-inbox-read";
if (!store.get(INBOX_READ)) store.set(INBOX_READ, new Date().toISOString()); // first run: start from now
export function inboxItems() {
  const out = [];
  const scan = (s, chId, box, t) => {
    for (const m of box.rows) {
      if (m.deleted || m.local || m.s === s.me) continue;
      let kind = null;
      if (m.t && mentionsMe(m.t, m.ev, s)) { const ev = m.t.match(EVERYONE_RE); kind = ev && !mentionsMe(m.t.replace(EVERYONE_RE, "$1"), m.ev, s) ? "@" + ev[2].toLowerCase() : "mention"; }
      if (!kind && m.re) { const o = box.byId.get(m.re); if (o && o.s === s.me) kind = "reply"; }
      if (kind) out.push({ s, chId, m, kind, t });
    }
  };
  for (const s of S.servers.values()) {
    for (const [chId, box] of s.msgs) if (s.channels.has(chId) && canSee(s, chId)) scan(s, chId, box, null);
    if (s.thr) for (const t of s.thr.byId.values()) if (!t.stub && !t.lost && !t.gone && s.channels.has(t.chId) && canSee(s, t.chId)) scan(s, t.chId, t.box, t);
  }
  return out.sort((a, b) => (a.m.at < b.m.at ? 1 : -1)).slice(0, 150);
}
let inboxTimer = 0;
export function inboxSoon() { clearTimeout(inboxTimer); inboxTimer = setTimeout(renderInboxBadge, 600); }
export function renderInboxBadge() {
  const read = store.get(INBOX_READ) || "";
  const n = inboxItems().filter((x) => x.m.at > read).length;
  const b = $("inboxBadge");
  b.hidden = !n;
  b.textContent = n > 99 ? "99+" : String(n);
  $("inboxBtn").title = n ? `Inbox: ${n} new mention${n > 1 ? "s" : ""} or repl${n > 1 ? "ies" : "y"}` : "Inbox: mentions and replies";
  const p = $("mfPanel");
  if (p && p.dataset.kind === "inbox") drawInbox(p);
}
export function openInbox() {
  const p = openPanel("inbox", "Inbox", $("inboxBtn"));
  if (!p) return;
  const mark = mfEl("button", { type: "button", className: "link-btn", textContent: "Mark all read" });
  mark.onclick = () => { store.set(INBOX_READ, new Date().toISOString()); renderInboxBadge(); };
  p._head.insertBefore(mark, p._head.lastChild);
  drawInbox(p);
  scanAllChannels(p);
}
async function scanAllChannels(p) {
  p._scanning = true;
  drawInbox(p);
  await Promise.all([...S.servers.values()].map(async (s) => {
    for (const ch of s.chOrder.slice()) {
      if (!$("mfPanel")) return;
      if (!boxFor(s, ch).loaded && s.channels.has(ch) && canSee(s, ch)) { await loadChannel(s, ch); inboxSoon(); }
    }
  }));
  p._scanning = false;
  renderInboxBadge();
}
function drawInbox(p) {
  const body = p._body, read = store.get(INBOX_READ) || "";
  body.textContent = "";
  if (p._scanning) body.append(mfEl("p", { className: "mf-note", textContent: "Checking all your channels…" }));
  const items = inboxItems();
  if (!items.length && !p._scanning) body.append(mfEl("p", { className: "mf-empty", textContent: "No mentions or replies yet." }));
  for (const x of items) {
    const c = x.s.channels.get(x.chId);
    body.append(panelItem({
      where: `${x.s.name} › #${c ? c.name : "?"}${x.t ? " › " + x.t.name : ""}`, who: x.m.n, text: snippet(x.m, 160), when: fmtWhen(x.m.at),
      tag: x.kind, unread: x.m.at > read, onJump: () => jumpToMessage(x.s.id, x.chId, x.m.id, x.t ? x.t.id : null),
    }));
  }
}
