import { $ } from "../core/constants.js";
import { initials } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "./emoji-packs.js";
import { icon, iconName } from "./icons.js";
import { closeMenu } from "../kit/menu.js";
import { sideGroups } from "../server/lifecycle.js";
import { chanIcon } from "../channels/settings.js";
import { cur, unreadOf } from "../render/render.js";
import { openServer } from "./navigation.js";
import { threadsIn } from "../threads/rules.js";
import { openThread } from "../threads/panel.js";
import { cfDialog, elt } from "../settings/prefs.js";
import { mentionsOf } from "../settings/notify-levels.js";
import { railOrder } from "./server-folders.js";
import { dmQuickItems } from "../dm/home.js";

// ---------- quick switcher (Ctrl+K) ----------
// Servers in rail order (folders included), each followed by its channels (sidebar order) and their threads.
function quickItems() {
  const out = [];
  for (const id of railOrder()) {
    const s = S.servers.get(id);
    const chs = sideGroups(s).flatMap((g) => g.chs);
    out.push({ kind: "server", key: "s:" + id, name: s.name, sub: "server", icon: initials(s.name), unread: unreadOf(s), ment: chs.reduce((n, c) => n + mentionsOf(s, c), 0), go: () => openServer(s.id) });
    for (const chId of chs) {
      const c = s.channels.get(chId);
      out.push({ kind: "channel", key: "c:" + chId, name: c.name, sub: s.name, icon: chanIcon(s, c), unread: s.unread.get(chId) || 0, ment: mentionsOf(s, chId), here: S.current === s.id && s.current === chId, at: { s, ch: chId }, go: () => openServer(s.id, chId) });
      for (const t of threadsIn(s, chId)) {
        out.push({ kind: "thread", key: "t:" + t.id, name: t.name, sub: `#${c.name} · ${s.name}${t.closed ? " · closed" : ""}`, icon: "🧵", unread: t.unread || 0, ment: 0, go: () => openThread(s, t.id) });
      }
    }
  }
  return out.concat(dmQuickItems()); // Friends, DMs, group DMs, friends without a DM yet
}
// higher is better, -1 = no match: substring first (word starts best), else the letters in order
function fuzzyScore(q, text) {
  const t = text.toLowerCase();
  const i = t.indexOf(q);
  if (i >= 0) return 1000 - i * 5 - (t.length - q.length) + (i === 0 || /[\s\-_.]/.test(t[i - 1]) ? 300 : 0);
  let score = 0, from = 0, prev = -2;
  for (const ch of q) {
    const j = t.indexOf(ch, from);
    if (j < 0) return -1;
    score += j === prev + 1 ? 15 : 1;
    if (j === 0 || /[\s\-_.]/.test(t[j - 1])) score += 10;
    prev = j; from = j + 1;
  }
  return score - t.length * 0.5;
}
export function quickResults(query, keep = null) {
  let q = query.trim().toLowerCase(), only = null;
  if (q.startsWith("#")) { only = "channel"; q = q.slice(1).trim(); }
  else if (q.startsWith("*")) { only = "server"; q = q.slice(1).trim(); }
  else if (q.startsWith("~")) { only = "thread"; q = q.slice(1).trim(); }
  else if (q.startsWith("@")) { only = "dm"; q = q.slice(1).trim(); }
  let items = quickItems().filter((it) => (!only || it.kind === only) && (!keep || keep(it)));
  if (!q) {
    // nothing typed: mentions, then unread, then the current server's channels, then everything else
    const rank = (it) => (it.ment ? 0 : it.unread && it.kind !== "server" ? 1 : it.kind === "channel" && S.current && it.sub === (cur() || {}).name ? 2 : 3);
    return items.map((it, i) => ({ it, r: rank(it), i })).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, 60).map((x) => x.it);
  }
  return items.map((it) => ({ it, sc: Math.max(fuzzyScore(q, it.name), fuzzyScore(q, it.name + " " + it.sub) - 200) + (it.unread ? 5 : 0) }))
    .filter((x) => x.sc >= 0).sort((a, b) => b.sc - a.sc).slice(0, 60).map((x) => x.it);
}
// o: another use of the same list (two chats side by side): {hint, only: item → bool, go: item → void}
export function quickSwitcher(o = null) {
  closeMenu();
  const dlg = cfDialog("dlgQuick");
  dlg.classList.add("qs-dlg");
  const input = elt("input", { className: "qs-input", placeholder: "Where to? Type a server, #channel, ~thread or @friend", autocomplete: "off", spellcheck: false });
  input.setAttribute("aria-label", "Quick switcher");
  const list = elt("ul", { className: "qs-list" });
  list.setAttribute("role", "listbox");
  const hint = elt("div", { className: "qs-hint", textContent: (o && o.hint) || "↑↓ to choose · Enter to go · Esc to close · # channels · * servers · ~ threads · @ direct messages" });
  let results = [], sel = 0;
  const go = (it) => { if (!it) return; dlg.close(); if (o) o.go(it); else it.go(); $("app").classList.remove("show-side"); };
  const draw = () => {
    results = quickResults(input.value, o && o.only);
    sel = Math.min(sel, Math.max(0, results.length - 1));
    list.textContent = "";
    if (!results.length) list.append(elt("li", { className: "qs-empty", textContent: "Nothing found" }));
    results.forEach((it, i) => {
      const li = elt("li", { className: "qs-item" + (i === sel ? " sel" : "") + (it.unread ? " unread" : "") + (it.here ? " here" : "") });
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === sel));
      const ico = elt("span", { className: "qs-ico qs-" + it.kind }, iconName(it.icon) ? icon(it.icon) : it.icon || ""); // (UI icons)
      const name = elt("span", { className: "qs-name", textContent: it.name });
      const sub = elt("span", { className: "qs-sub", textContent: it.sub });
      li.append(ico, name, sub);
      if (it.ment) li.append(elt("span", { className: "badge qs-ment", textContent: "@" + (it.ment > 1 ? it.ment : ""), title: "Mentions you" }));
      else if (it.unread) li.append(elt("span", { className: "qs-dot", title: it.unread + " unread" }));
      li.onmousemove = () => { if (sel !== i) { sel = i; mark(); } };
      li.onclick = () => go(it);
      list.append(li);
    });
    emojify(list);
  };
  const mark = () => [...list.children].forEach((li, i) => { li.classList.toggle("sel", i === sel); li.setAttribute("aria-selected", String(i === sel)); });
  input.oninput = () => { sel = 0; draw(); };
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || (e.key === "Tab" && results.length)) {
      e.preventDefault();
      const d = e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1;
      sel = (sel + d + results.length) % Math.max(1, results.length);
      mark();
      const li = list.children[sel]; if (li) li.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") { e.preventDefault(); go(results[sel]); }
  };
  dlg.append(input, list, hint);
  draw();
  dlg.showModal();
  input.focus();
}
