import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { initials } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { lsRows } from "../kit/list.js";
import { muted } from "../features/gifs.js";
import { sideGroups } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { joinDialog, pendingJoins } from "../protected/joins.js";
import { renderServerBanner } from "../server/settings-dialog.js";
import { chanIconEl } from "../channels/settings.js";
import { chanPrivate } from "../channels/private.js";
import { welcomeDraw } from "../server/new-server.js";
import { aiBadge } from "../server/ai-modes.js";
import { baBadge } from "../bots/approvals.js";
import { paintImg } from "../people/pictures.js";
import { updateTitle } from "../chat/notifications.js";
import { closedCats, dragEndedAt, sideDrag, toggleCat } from "./sidebar.js";
import { renderHead, renderLog } from "./log.js";
import { renderMe, renderMembers, renderStatus, renderTyping } from "./members.js";
import { openChannel, openServer } from "../ui/navigation.js";
import { channelMenu, newChannelMenu } from "../menus/channel.js";
import { channelRowExtras } from "../channels/notify-types.js";
import { folderEl, railDragEndedAt, railLayout } from "../ui/server-folders.js";
import { homeRailBtn, homeSide } from "../dm/home.js";
import { callRows } from "../calls/view.js";

// ---------- rendering ----------
export const cur = () => S.servers.get(S.current) || null;
export const curChannel = () => { const s = cur(); return s && s.current ? s.channels.get(s.current) : null; };

export function renderAll({ log = true } = {}) { renderRail(); renderSide(); renderHead(); if (log) renderLog(); renderMembers(); renderTyping(); renderStatus(); renderMe(); updateTitle(); }

export function unreadOf(s) { let n = 0; for (const v of s.unread.values()) n += v; return n; }

export function renderRail() {
  const list = $("serverList");
  list.textContent = "";
  homeRailBtn(); // the Home button (friends and direct messages)
  // servers in folders are drawn by folderEl (comfort section); railLayout keeps S.order's order
  for (const it of railLayout()) list.append(it.f ? folderEl(it.f, it.ids, railButton) : railButton(it.id));
  // protected servers I asked to join, waiting for someone to let me in
  for (const j of pendingJoins()) {
    const b = mkEl("button", { class: "rail-btn pending-join", title: `Waiting to join ${j.n}`, "aria-label": `Waiting to join ${j.n}`, text: initials(j.n), onclick: () => joinDialog(j) });
    b.append(mkEl("span", { class: "badge wait", ico: "hourglass" }));
    list.append(b);
  }
  if (!$("welcome").hidden) welcomeDraw(); // (it lists those too)
}

// a server's picture (or initials), for menus and lists
export function serverPic(s, cls = "avatar") {
  const el = document.createElement("span");
  el.className = cls + " srv-pic";
  el.textContent = initials(s.name);
  if (s.g && s.g.profile.icon) paintImg(el, s, s.g.profile.icon);
  return el;
}
function railButton(id) {
  const s = S.servers.get(id);
  const b = document.createElement("button");
  b.className = "rail-btn" + (id === S.current ? " active" : "") + (muted.server(id) ? " muted-srv" : "");
  b.title = s.name;
  b.dataset.server = id;
  b.setAttribute("aria-label", s.name);
  b.textContent = initials(s.name);
  if (s.g && s.g.profile.icon) paintImg(b, s, s.g.profile.icon);
  const unread = unreadOf(s);
  if (id === S.current || unread) { const pip = document.createElement("span"); pip.className = "pip"; b.prepend(pip); }
  if (unread) { const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = unread > 99 ? "99+" : unread; b.append(bd); }
  b.onclick = () => { if (Date.now() - railDragEndedAt > 300) openServer(id); };
  return b;
}

// A channel's unread count changed (a message came in, or it was read): only what shows that count is drawn again,
// as renderRail / renderSide draw it: the server's button on the rail and, while the server is open, the channel's
// row. Everything else draws the whole rail or list as before: a server in a folder (the folder adds them up), a
// DM (Home's button and list), a row that comes or goes because its category is collapsed, a drag in the list.
export function unreadDrawn(s, chId) {
  const b = !s.dm && $("serverList").querySelector(`:scope > .rail-btn[data-server="${CSS.escape(s.id)}"]`);
  if (b) b.replaceWith(railButton(s.id)); else renderRail();
  if (S.current !== s.id) return;
  const li = !s.dm && !sideDrag && $("channelList").querySelector(`:scope > li[data-channel="${CSS.escape(chId)}"]`);
  let cat = li && li.previousElementSibling;
  while (cat && !cat.classList.contains("cat")) cat = cat.previousElementSibling;
  // a collapsed category shows only the open channel and unread ones (renderSide)
  const stays = li && !(cat && cat.classList.contains("closed") && chId !== s.current && !s.unread.get(chId));
  if (stays) li.replaceWith(channelRow(s, chId)); else renderSide();
}

export function renderSide() {
  if (homeSide()) return; // Home: the DM list (friends and direct messages)
  const s = cur();
  $("serverName").textContent = s ? s.name : "No server";
  baBadge(s); // bot requests waiting for me (bot approvals)
  renderServerBanner(s);
  $("serverMenu").disabled = !s;
  $("addChannel").hidden = !s || !iCan(s, P.MANAGE_CHANNELS);
  const ul = $("channelList");
  if (sideDrag) { sideDrag.dirty = true; return; } // redraw once the drag is over
  const keys = lsRows(ul, "li.cat, li[data-channel]", (li) => li.dataset.channel || li.dataset.cat);
  ul.textContent = "";
  if (!s) return;
  const closed = closedCats(s);
  for (const g of sideGroups(s)) {
    if (g.cat) ul.append(catRow(s, g.cat, closed.has(g.cat)));
    for (const chId of g.chs) {
      // a collapsed category still shows the open channel and unread ones, like Discord
      if (g.cat && closed.has(g.cat) && chId !== s.current && !s.unread.get(chId)) continue;
      ul.append(channelRow(s, chId), ...callRows(s, chId)); // under a voice channel: who is in it (calls)
    }
  }
  keys();
}

function catRow(s, catId, isClosed) {
  const li = document.createElement("li");
  li.className = "cat" + (isClosed ? " closed" : "");
  li.dataset.cat = catId;
  li.setAttribute("aria-expanded", String(!isClosed)); li.setAttribute("aria-label", s.cats.get(catId).name);
  const caret = document.createElement("span"); caret.className = "caret"; caret.textContent = "▾";
  const n = document.createElement("span"); n.className = "name"; n.textContent = s.cats.get(catId).name;
  const add = document.createElement("button");
  add.className = "icon-btn add"; add.textContent = "+"; add.title = "New channel here"; add.setAttribute("aria-label", "New channel in " + s.cats.get(catId).name);
  add.onclick = (e) => { e.stopPropagation(); newChannelMenu(s, add, catId); };
  li.append(caret, n, add);
  li.onclick = () => { if (Date.now() - dragEndedAt > 300) toggleCat(s, catId); };
  return li;
}

function channelRow(s, chId) {
  const c = s.channels.get(chId);
  const li = document.createElement("li");
  li.dataset.channel = chId;
  const unread = s.unread.get(chId) || 0;
  li.className = [chId === s.current ? "active" : "", unread ? "unread" : "", muted.channel(chId) ? "muted-ch" : ""].join(" ").trim();
  const h = document.createElement("span"); h.className = "hash"; h.append(chanIconEl(s, c));
  const n = document.createElement("span"); n.className = "name"; n.textContent = c.name;
  li.append(h, n);
  if (s.g && chanPrivate(s.g, chId)) li.append(mkEl("span", { class: "ch-lock", ico: "lock", title: s.g.prot && !c.plain ? "Private channel" : "Private channel (hidden, not secret: protect the server to make it truly private)" }));
  if (s.g && (chanOf(s.g, chId) || {}).nsfw) li.append(mkEl("span", { class: "ch-lock", ico: "age", title: "Age-restricted" }));
  const aib = aiBadge(s, chId); if (aib) li.append(aib); // user only / AI + users / open (AI modes)
  channelRowExtras(s, chId, li, unread); // notification type icon, new-in-a-thread dot
  if (unread) { const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = unread > 99 ? "99+" : unread; li.append(bd); }
  const g = document.createElement("button");
  g.className = "icon-btn gear"; g.append(icon("gear")); g.title = "Channel options"; g.setAttribute("aria-label", "Channel options");
  g.onclick = (e) => { e.stopPropagation(); channelMenu(s, chId, g); };
  li.append(g);
  li.setAttribute("aria-label", [c.name, s.g && chanPrivate(s.g, chId) && "private", unread && `${unread} unread`, muted.channel(chId) && "muted"].filter(Boolean).join(", "));
  li.onclick = () => { if (Date.now() - dragEndedAt < 300) return; openChannel(s, chId); $("app").classList.remove("show-side"); };
  return li;
}
