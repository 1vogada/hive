import { UID_RE } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { srvName } from "../people/profiles.js";
import { myNick } from "../people/nicknames.js";
import { boxFor } from "../chat/incoming.js";
import { cur } from "../render/render.js";
import { prefs } from "../settings/prefs.js";

// ---------- @mention autocomplete ----------
export const mention = { list: [], sel: 0, start: -1 };
function mentionCandidates(q) {
  const s = cur();
  if (!s) return [];
  // {n: what gets typed (server nickname, else name), my: my private nickname for them, uid} from who's online, the
  // roster and recent authors. Typing my private nickname finds them too, but what goes in the message is the name
  // everyone sees (they and the others don't know my nickname).
  const names = new Map();
  const add = (n, uid) => {
    if (!n || names.has(n.toLowerCase()) || uid === s.me) return;
    uid = UID_RE.test(uid || "") ? uid : null;
    names.set(n.toLowerCase(), { n, my: uid ? myNick(uid) : "", uid });
  };
  for (const m of s.members) add(srvName(s, m.s, m.n), m.s);
  for (const r of s.g ? s.g.roster.values() : []) if (!r.left) add(srvName(s, r.uid, r.name), r.uid);
  const box = s.current ? boxFor(s, s.current) : null;
  if (box) for (let i = box.rows.length - 1; i >= 0 && names.size < 80; i--) { const m = box.rows[i]; add(m.v ? srvName(s, m.s, m.n) : m.n, m.v ? m.s : null); }
  names.delete((S.name || "").toLowerCase());
  const ql = q.toLowerCase();
  return [...names.values()].filter((x) => x.n.toLowerCase().startsWith(ql) || (x.my && x.my.toLowerCase().startsWith(ql))).slice(0, 8);
}
export function updateMention() {
  const ta = $("text"), pop = $("mentionPop");
  if (!prefs.chat.mention) { mention.list = []; pop.hidden = true; return; } // (chat box settings)
  const before = ta.value.slice(0, ta.selectionStart);
  const m = before.match(/(^|\s)@([^\s@]{0,30})$/);
  mention.list = m ? mentionCandidates(m[2]) : [];
  if (!mention.list.length) { pop.hidden = true; return; }
  mention.start = before.length - m[2].length - 1;
  mention.sel = Math.min(mention.sel, mention.list.length - 1);
  pop.textContent = "";
  mention.list.forEach(({ n, my, uid }, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mention-item" + (i === mention.sel ? " sel" : "");
    b.append(memberAvatar(my || n, uid || n, "avatar xs", cur()), mkEl("span", { text: "@" + (my || n) }));
    if (my) b.append(mkEl("span", { class: "muted small", text: " @" + n, title: "Your private nickname for them. The message says @" + n }));
    b.onmousedown = (e) => { e.preventDefault(); mention.sel = i; acceptMention(); };
    pop.append(b);
  });
  pop.hidden = false;
}
export function acceptMention() {
  const ta = $("text");
  const n = (mention.list[mention.sel] || {}).n;
  if (!n) return;
  const end = ta.selectionStart;
  ta.value = ta.value.slice(0, mention.start) + "@" + n + " " + ta.value.slice(end);
  const pos = mention.start + n.length + 2;
  ta.setSelectionRange(pos, pos);
  $("mentionPop").hidden = true;
  mention.list = [];
  ta.dispatchEvent(new Event("input"));
}
export function insertAtCaret(text, ta = $("text")) {
  const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
  ta.value = ta.value.slice(0, a) + text + ta.value.slice(b);
  ta.setSelectionRange(a + text.length, a + text.length);
  ta.dispatchEvent(new Event("input"));
}
