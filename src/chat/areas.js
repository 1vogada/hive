import { $ } from "../core/constants.js";
import { walkTo } from "../kit/float.js";
import { menuEl } from "../kit/menu.js";
import { chats, IN_ROW, rowNow, ROWS, seen } from "./row-keys.js";

// ---------- F6: from one part of the window to the next, Shift+F6 back ----------
// each: [where it is, what gets the focus there]
const firstIn = (el, q = IN_ROW) => (el && [...el.querySelectorAll(q)].find((x) => x.tabIndex >= 0 && !x.disabled && seen(x))) || null;
const inChat = (el) => { const c = chats.find((x) => el.contains(x.log) && seen(x.log)); return (c && c.log.querySelector(".msg") && rowNow(c.log)) || firstIn(el) || (c && rowNow(c.log)); };
const AREAS = [
  [() => $("rail"), (el) => firstIn(el, ".rail-btn.active") || firstIn(el)],
  [() => $("side"), (el) => firstIn($("channelList"), "li.active, .active button, [aria-current]") || firstIn($("channelList")) || firstIn(el)],
  [() => $("topBar"), (el) => firstIn($("topBtns")) || firstIn(el)],
  [() => $("callPanel"), (el) => firstIn(el.querySelector(".call-ctl")) || firstIn(el)],
  [() => [$("homePage"), $("welcome"), $("log")].find(seen), inChat],
  [() => $("slowInfo"), (el) => firstIn(el)], // ("This server has rules", the roles to pick)
  [() => [$("composer"), ...document.querySelectorAll(".notes-composer")].find(seen), (el) => el.querySelector("textarea")],
  [() => $("splitLog"), inChat],
  [() => $("splitForm"), () => $("splitText")],
  [() => $("threadLog"), inChat],
  [() => $("tComposer"), () => $("tText")],
  [() => [...document.querySelectorAll(".mf-panel")].find(seen), (el) => firstIn(el)],
  [() => $("members"), (el) => firstIn($("memberList")) || firstIn(el)],
];
// on the screen, and nothing lies on it: a closed list waits beside the window, an open one covers the chat on a phone
function inReach(el) {
  if (!seen(el)) return false;
  const r = el.getBoundingClientRect(), l = Math.max(0, r.left), t = Math.max(0, r.top), w = Math.min(innerWidth, r.right) - l, h = Math.min(innerHeight, r.bottom) - t;
  return w > 1 && h > 1 && [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9]].some(([x, y]) => { const at = document.elementFromPoint(l + w * x, t + h * y); return !!at && el.contains(at); });
}
// may the keys go round now? Not from behind a picture or a menu
export const areasFree = () => !menuEl && !$("viewer");
export function areaStep(dir) {
  const all = AREAS.map(([at, to]) => [at(), to]).filter(([el]) => inReach(el)), a = document.activeElement;
  if (!all.length) return;
  // (nothing has the focus: as if it were in the message box, or in the chat where there is none. My notes' box is in their page)
  const at = a === document.body ? -1 : all.findLastIndex(([el]) => el.contains(a)), box = all.findIndex(([el]) => el.matches(".composer")), from = at >= 0 ? at : box >= 0 ? box - dir : all.findIndex(([el]) => el.matches("#log, #homePage, #welcome")) - dir;
  for (let k = 1; k <= all.length; k++) {
    const [el, to] = all[(((from + dir * k) % all.length) + all.length) % all.length], x = to(el);
    if (!x || (x.disabled && x.matches("textarea"))) continue;
    const c = chats.find((y) => y.log.contains(x));
    if (c && x.matches(ROWS)) c.log._keys.go(x); else { walkTo(x); x.scrollIntoView({ block: "nearest", inline: "nearest" }); }
    if (el.contains(document.activeElement)) return;
  }
}
