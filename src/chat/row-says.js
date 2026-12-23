import { mkEl } from "../kit/el.js";
import { dispName } from "../people/profiles.js";
import { fmtTime } from "../render/message.js";
import { chats, ROWS, seen } from "./row-keys.js";
import { logFor, rowMsg } from "../features/split.js";

// ---------- a message in words ----------
// What a screen reader says when the keys come to a message (row-keys.js), and when a new one comes into a chat that is open: what
// stands there, from top to bottom. Not its buttons, the Tab key finds those; but the answers of a poll with their votes, and the
// items of a checklist with what is done.
const STOP = "\u0001"; // where a part ends: a full stop, unless its words have one or nothing comes after it
const listed = (...l) => l.filter(Boolean).join(", ");
const bare = (t) => t.replace(/^[\s\u0001]+|[\s\u0001]+$/g, "");
const part = (el, q) => { const x = el.querySelector(q); return x ? bare(saidOf(x)) : ""; };
const kids = (el) => [...el.children].map((x) => bare(nodeSays(x))).filter(Boolean);
// what isn't said as it stands there: [what, its words]
const SAID = [
  [".spoiler:not(.shown)", () => "(spoiler)"],
  [".reply-line", (el) => `in reply to ${kids(el).join(": ")}${STOP}`],
  [".tex", (el) => ` ${el.title} `],
  [".md-table", (el) => `Table: ${[...el.querySelectorAll("tr")].map((r) => [...r.cells].map((c) => bare(saidOf(c)) || "empty").join(", ") + STOP).join("")}`],
  [".poll-opt", (el) => { const [n] = part(el, ".poll-num").split(" · "); return `${listed(part(el, ".poll-label"), n === "1" ? "1 vote" : n + " votes", el.matches(".mine") && "with yours")}${STOP}`; }],
  [".evt-btn", (el) => { const n = part(el, ".evt-n"); return `${listed(`${el.firstChild.textContent} ${n}`, el.matches(".mine") && "with you")}${STOP}`; }],
  [".cl-item", (el) => { const by = part(el, ".cl-by-name"); return `${listed(part(el, ".cl-label"), !el.matches(".done") ? "not done" : by ? "done by " + by : "done", part(el, ".task-who"), part(el, ".task-day"))}${STOP}`; }],
  [".voice", (el) => `${listed("Voice message", part(el, ".voice-dur"))}${STOP}`],
  [".vm", (el) => `${listed("Video message", part(el, ".vm-len"))}${STOP}`],
  [".react", (el) => ` ${kids(el).join(" ")}, `],
  [".thread-bar", (el) => `Thread: ${kids(el).join(", ")}${STOP}`],
];
const SILENT = ".meta, .actions, .codeblock-bar, .yt-play, .fp-hint, .msg, style, script, input, [aria-hidden=true]", INLINE = "span, b, i, s, u, a, em, code, strong, bdi, sub, sup, time";
const DOES = ".show-more, .cl-add, .fp-open, .call-back, .game-foot button"; // buttons that have words, but only about what they do
function nodeSays(n) {
  if (n.hidden || n.matches(SILENT)) return "";
  const own = SAID.find(([q]) => n.matches(q));
  if (own) return own[1](n);
  if (n.matches("img, br")) return n.alt || " ";
  const words = saidOf(n), label = n.getAttribute("aria-label");
  if (n.matches("button") && (!words.trim() || n.matches(DOES))) return "";
  const all = !label ? words : n.matches("[role=group]") ? `${label} ${words}` : label;
  return n.matches(INLINE) ? (n.matches(".edited, .time") ? " " : "") + all : ` ${all}${STOP}`;
}
function saidOf(el) {
  let out = "";
  for (const n of el.childNodes) out += n.nodeType === 3 ? n.data : n.nodeType === 1 ? nodeSays(n) : "";
  return out;
}
const saidTidy = (t) => t.replace(/↪/g, "").replace(/\s+/g, " ").replace(/[\s·,]*\u0001[\s\u0001]*/g, STOP).replace(/^\u0001|[\s·,]*\u0001?$/g, "").replace(/([.:!?…])\u0001/g, "$1 ").replaceAll(STOP, ". ").trim();
// "Yesterday. Bob, 07:46 PM: see you there. 🎉 2". news: one that just came, so without the day and the time
export function rowSays(row, news = false) {
  const { m, s } = rowMsg(row), meta = row.querySelector(":scope > .body > .meta"), before = [], max = news ? 300 : 1500;
  if (!news) for (let p = row.previousElementSibling; p && !p.matches(ROWS); p = p.previousElementSibling) if (p.matches(".day, .new-line")) before.unshift(p.matches(".day") ? p.textContent.trim() + ". " : "New. ");
  const words = saidTidy(saidOf(row.querySelector(":scope > .body") || row));
  // (what stands beside the name is said with it: "bot", "not a member")
  const who = m ? listed(m.v || m.local ? dispName(s, m.s, m.n) : m.n, ...(meta ? [...meta.querySelectorAll(".tag")].map((x) => x.textContent) : []), !news && fmtTime(new Date(m.at))) + ": "
    : row.matches(".note") ? row.querySelector(".time, .side-time").textContent + ": " : "";
  return [...before, who, words.length > max ? words.slice(0, max) + "…" : words].join("");
}

// ---- a message that came while its chat is on screen: said by a screen reader, seen by nobody. In a list of its own, so that several
// in a row are all said. A moment later, when it is drawn: what isn't shown (the channel asks for one's age first) isn't said either
let news = null;
const TITLES = { log: "#chanName", splitLog: "#splitName", threadLog: "#threadName" };
export function heardMsg(s, m) {
  setTimeout(() => {
    const log = logFor(s, m), row = !m.deleted && log.querySelector(`.msg[data-id="${CSS.escape(m.id)}"]`);
    if (!row || !seen(row)) return;
    if (!news) document.body.append(news = mkEl("div", { class: "fm-heard", role: "log", "aria-label": "New messages" }));
    const where = chats.filter((c) => seen(c.log)).length > 1 ? `In ${document.querySelector(TITLES[log.id]).textContent}, ` : ""; // (more than one chat is open)
    const p = mkEl("p", { "data-id": m.id, text: where + rowSays(row, true) });
    news.append(p);
    while (news.children.length > 8) news.firstElementChild.remove();
    setTimeout(() => p.remove(), 20000);
  }, 150);
}
// it was deleted: its words don't stay there either
export function unheard(id) { if (news) for (const p of [...news.children]) if (p.dataset.id === id) p.remove(); }
