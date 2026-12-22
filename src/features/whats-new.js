import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { mkEl } from "../server/settings-dialog.js";
import { cur } from "../render/render.js";
import { closeMenu } from "../ui/menus.js";
import { NEWS } from "./whats-new-list.js";
import { cfDialog, prefs, savePrefs } from "../settings/prefs.js";
import { openUserSettings } from "../settings/page.js";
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
function newsGo([kind, page, title]) {
  if (kind === "user") return openUserSettings(page, title);
  const s = cur();
  if (!s || s.dm) return toast("Open a server first: this is in Server settings");
  setOpenSrv(s, page, title);
}
export function openNews() {
  closeMenu();
  const fresh = new Set(newsFresh().map((n) => n.id));
  newsSeen(); newsBar();
  const dlg = cfDialog("dlgNews");
  const day = (at) => new Date(at + "T12:00").toLocaleDateString([], { day: "numeric", month: "long" });
  const list = mkEl("ul", { class: "news-list" }, NEWS.map((n) => mkEl("li", {},
    mkEl("div", { class: "news-text" },
      mkEl("h4", {}, n.title, fresh.has(n.id) ? mkEl("span", { class: "us-pill ok", text: "New" }) : null),
      mkEl("p", { text: n.text }), mkEl("p", { class: "news-day", text: day(n.at) })),
    n.go ? mkEl("button", { type: "button", text: "Show me", "aria-label": "Show me: " + n.title, onclick: () => { dlg.close(); newsGo(n.go); } }) : null)));
  const ok = mkEl("button", { type: "button", class: "primary", text: "Done", onclick: () => dlg.close() });
  dlg.append(mkEl("h3", { text: "What's new" }), list, mkEl("div", { class: "row end" }, ok));
  dlg.showModal();
  ok.focus();
  list.scrollTop = 0;
}
