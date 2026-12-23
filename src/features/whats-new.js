import { $ } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { fmGroup } from "../kit/form.js";
import { lsFind, lsList, lsRow } from "../kit/list.js";
import { dayText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { SRV_TABS } from "../server/settings-dialog.js";
import { cur } from "../render/render.js";
import { NEWS } from "./whats-new-list.js";
import { prefs, savePrefs } from "../settings/prefs.js";
import { railOrder } from "../ui/server-folders.js";
import { openUserSettings, usTabOf } from "../settings/page.js";
import { setOpenSrv } from "../settings/search.js";

// ---------- What's new ----------
// After an update that brought something: a line above your name says so until it's opened or put away. The list itself
// (whats-new-list.js) is always in Settings (bottom left) and the quick menu. prefs.news: the ids seen, so another
// device of the same account doesn't bring them up again.
const newsFresh = () => { const seen = new Set(prefs.news); return NEWS.filter((n) => !seen.has(n.id)); };
export const normNews = (l) => (Array.isArray(l) ? [...new Set(l.filter((x) => typeof x === "string" && /^[\w-]{1,40}$/.test(x)))].slice(-300) : []);
function newsSeen() { if (!newsFresh().length) return; prefs.news = normNews([...prefs.news, ...NEWS.map((n) => n.id)]); savePrefs(); }
// boot. first: a brand new person here, for whom everything is new
export function newsBoot(first) {
  if (first) newsSeen();
  newsBar();
}
export function newsBar() {
  const n = newsFresh().length;
  let bar = $("newsBar");
  if (!n) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = mkEl("div", { id: "newsBar", class: "news-bar" });
    document.querySelector("#side > .me").before(bar);
  }
  bar.textContent = "";
  bar.append(mkEl("button", { type: "button", class: "news-open", onclick: openNews }, mkEl("span", { ico: "sparkle" }), mkEl("span", { text: "What's new" }), mkEl("span", { class: "badge", text: String(n) })),
    mkEl("button", { type: "button", class: "icon-btn", ico: "x", title: "Put away", "aria-label": "Put away", onclick: () => { newsSeen(); newsBar(); } }));
}
// where "Show me" leads: the page, and for a server's page a server where I can see it (the open one first). Null: nowhere
function newsWay(n) {
  if (!n.go) return null;
  const [kind, page, title] = n.go, tab = kind === "user" ? usTabOf(page) : SRV_TABS.find((t) => t.id === page);
  if (kind === "user") return { tab, open: () => openUserSettings(page, title) };
  const s = tab && [cur(), ...railOrder().map((id) => S.servers.get(id))].find((x) => x && x.g && !x.dm && (!tab.show || tab.show(x)));
  return s ? { tab, open: () => setOpenSrv(s, page, title) } : { tab };
}
// the texts are written for a mouse: on a touch screen a click is a tap, and a right-click is holding it
const says = (n) => (!isTouch ? n.text : n.text.replace(" (or hold it on a phone)", "").replace(/\b(right-)?click\b/gi, (x, right) => { const to = right ? "hold" : "tap"; return x[0] === x[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to; }));
export function openNews() {
  closeMenu();
  const fresh = newsFresh(), isNew = new Set(fresh), all = [...fresh, ...NEWS.filter((n) => !isNew.has(n))];
  newsSeen(); newsBar();
  const row = (n, mark) => {
    const way = newsWay(n) || {};
    return lsRow({ icon: n.icon || (way.tab || {}).icon || "sparkle", title: n.title, sub: says(n), badges: [mark && { text: "New", tone: "new" }], ...(way.open ? { run: () => { w.close(); way.open(); }, go: true, tip: "Show me", when: mkEl("span", { class: "news-go" }, "Show me") } : {}) });
  };
  // what I haven't seen on top, then day by day; while searching one list
  const list = mkEl("div", { class: "news" }), draw = (q = "") => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), hits = all.filter((n) => words.every((x) => (n.title + " " + says(n)).toLowerCase().includes(x)));
    if (words.length) return list.replaceChildren(lsList({ label: "Found", rows: hits.map((n) => row(n, isNew.has(n))), empty: { icon: "search", title: "Nothing found", text: "Try another word." } }));
    const days = [...new Set(all.map((n) => (isNew.has(n) ? "" : n.at)))];
    list.replaceChildren(...days.map((d) => fmGroup({ title: d ? dayText(d) : "New for you" }, all.filter((n) => (d ? !isNew.has(n) && n.at === d : isNew.has(n))).map((n) => row(n)))));
  };
  draw();
  const w = dialogBox({ id: "dlgNews", title: "What's new", sub: fresh.length ? `${fresh.length} thing${fresh.length > 1 ? "s" : ""} you haven't seen yet` : "You've seen all of it", icon: "sparkle", size: "lg",
    body: [NEWS.length > 10 && lsFind({ label: "Search what's new", input: draw }), list], focus: (x) => { x.body.tabIndex = -1; return x.body; } }); // (the list has the focus: arrows and Page Down scroll it)
}
