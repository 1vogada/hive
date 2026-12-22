import { $ } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { lsWait } from "../kit/list.js";
import { panelOf, pnItem, sidePanel } from "../kit/panel.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { dispName } from "../people/profiles.js";
import { boxFor, EVERYONE_RE, loadChannel, mentionsMe } from "./incoming.js";
import { snippet } from "./files.js";
import { fmtWhen } from "../render/message.js";
import { jumpToMessage } from "./message-links.js";
import { dmTitle } from "../dm/names.js";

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
  const p = panelOf("inbox");
  if (p) { if (p._new !== n > 0) { p._new = n > 0; p.set({ tools: inboxTools(n) }); } p.draw(); }
}
const inboxTools = (n) => [n > 0 && { icon: "checks", label: "Mark all read", run: () => { store.set(INBOX_READ, new Date().toISOString()); renderInboxBadge(); } }];
export function openInbox() {
  const p = sidePanel("inbox", { title: "Inbox", sub: "Mentions of you and replies to you", icon: "inbox", btn: $("inboxBtn"), draw: drawInbox });
  if (!p) return;
  scanAllChannels(p);
}
async function scanAllChannels(p) {
  p._scanning = true;
  renderInboxBadge();
  await Promise.all([...S.servers.values()].map(async (s) => {
    for (const ch of s.chOrder.slice()) {
      if (!p.isConnected) return;
      if (!boxFor(s, ch).loaded && s.channels.has(ch) && canSee(s, ch)) { await loadChannel(s, ch); inboxSoon(); }
    }
  }));
  p._scanning = false;
  renderInboxBadge();
}
const INBOX_KIND = { mention: "Mentioned you", reply: "Replied to you" };
function drawInbox(p) {
  const read = store.get(INBOX_READ) || "", items = inboxItems();
  const busy = p._scanning && mkEl("p", { class: "pn-say" }, "Checking all your channels…");
  if (!items.length) return p._scanning ? [busy, lsWait(2)] : { icon: "inbox", title: "All quiet", text: "When someone mentions you or answers a message of yours, it shows here." };
  return [busy, ...items.map((x) => {
    const c = x.s.channels.get(x.chId), who = x.m.v ? dispName(x.s, x.m.s, x.m.n) : x.m.n;
    return pnItem({ pic: memberAvatar(x.m.n, x.m.s, "avatar", x.s), who, where: `${x.s.dm ? dmTitle(x.s) : `${x.s.name} › #${c ? c.name : "?"}`}${x.t ? " › " + x.t.name : ""}`, text: snippet(x.m, 160), when: fmtWhen(x.m.at),
      badges: [INBOX_KIND[x.kind] || x.kind], unread: x.m.at > read, run: () => jumpToMessage(x.s.id, x.chId, x.m.id, x.t ? x.t.id : null) });
  })];
}
