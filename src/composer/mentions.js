import { UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { hitText, nameOrder } from "../kit/list.js";
import { iCan, rolesOf } from "../server/governance.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { aiMemberTag } from "../server/ai-modes.js";
import { srvName } from "../people/profiles.js";
import { paintName } from "../people/name-style.js";
import { myNick } from "../people/nicknames.js";
import { EVERYONE_RE } from "../chat/incoming.js";
import { prefs } from "../settings/prefs.js";
import { codeAt, putText, spaceAt } from "./suggest.js";

// ---------- "@" in the message box: who can be mentioned (the list is suggest.js) ----------
// Names that start with what is typed come first, then those with a word that does, then those that have it somewhere; among
// equals who wrote here lately, then who is online. Under them the roles that ring for me here, and @everyone with the
// right for it.
// {n: what gets typed (the server's nickname, else the name), my: my private nickname for them, uid, st, at: how lately
// they wrote}. Typing my private nickname finds them too, but what goes in the message is the name everyone sees (they and
// the others don't know my nickname).
const LATELY = 200, PEOPLE = 10, ROLES = 6;
function people(s, rows) {
  const names = new Map(), here = new Map(s.members.map((m) => [m.s, m.st])), mine = (S.name || "").toLowerCase();
  const add = (n, uid, at = LATELY) => {
    if (!n || uid === s.me) return;
    uid = UID_RE.test(uid || "") ? uid : null;
    const key = n.toLowerCase(), had = names.get(key);
    if (had || (!uid && key === mine)) { if (had && at < had.at) had.at = at; return; }
    names.set(key, { n, my: uid ? myNick(uid) : "", uid, st: here.get(uid) || "", at });
  };
  for (const m of s.members) add(srvName(s, m.s, m.n), m.s);
  for (const r of s.g ? s.g.roster.values() : []) if (!r.left) add(srvName(s, r.uid, r.name), r.uid);
  for (let i = rows.length - 1, n = 0; i >= 0 && n < LATELY; i--, n++) { const m = rows[i]; add(m.v ? srvName(s, m.s, m.n) : m.n, m.v ? m.s : null, n); }
  return [...names.values()];
}
// where q starts in text: at its start (0), at the start of a word in it (1), in a word (2), nowhere (-1)
export const fits = (text, q) => { const t = text.toLowerCase(), i = t.indexOf(q); return i < 0 ? -1 : i === 0 ? 0 : new RegExp("(^|[^\\p{L}\\p{N}])" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "u").test(t) ? 1 : 2; };
const bestOf = (...x) => { const ok = x.filter((y) => y >= 0); return ok.length ? Math.min(...ok) : -1; };

export function mentionView(c) {
  const { s, chId, text, caret } = c;
  if (!s || !prefs.chat.mention) return null; // (chat box settings)
  const before = text.slice(0, caret), one = /(^|\s)@([^\s@]{0,30})$/.exec(before), m = one || /(^|\s)@([^\s@][^@\n]{0,40}[^\s@])$/.exec(before);
  if (!m) return null;
  const q = m[2].toLowerCase(), start = caret - m[2].length - 1;
  if (codeAt(text, start)) return null;
  const all = people(s, c.rows || []);
  // "@Ivo P": a name with a space in it is still being typed, unless someone is called just "Ivo"
  if (!one && all.some((x) => q.startsWith(x.n.toLowerCase() + " ") || (x.my && q.startsWith(x.my.toLowerCase() + " ")))) return null;
  const on = (x) => (x.st && x.st !== "invisible" ? 0 : 1);
  let list = all.map((x) => ({ x, at: q ? bestOf(fits(x.n, q), x.my ? fits(x.my, q) : -1) : 0 })).filter((y) => (one ? y.at >= 0 : y.at === 0))
    .sort((a, b) => a.at - b.at || a.x.at - b.x.at || on(a.x) - on(b.x) || nameOrder(a.x.my || a.x.n, b.x.my || b.x.n)).slice(0, PEOPLE * 3).map((y) => y.x);
  // (someone who can't see this channel would never know: last, and it says so)
  const blind = new Set(list.filter((x) => x.uid && !canSee(s, chId, x.uid)));
  list = [...list.filter((x) => !blind.has(x)), ...blind].slice(0, PEOPLE);
  const pings = one ? several(s, chId, q) : [];
  const mayAll = !s.dm && iCan(s, P.MENTION_EVERYONE, chId); // (someone called "everyone" or "here": what picking them writes rings for all, and their row says so)
  const rows = [...list.map((x) => person(s, x, q, blind.has(x), pings.length ? "Members" : "", mayAll && EVERYONE_RE.test("@" + x.n))), ...pings.map((r) => ({ ...r, group: list.length ? "Roles" : "" }))];
  if (!rows.length) return null;
  const rest = text.slice(caret), word = one ? /^[\p{L}\p{N}_-]*/u.exec(rest)[0].length : 0, next = rest.slice(word);
  return { key: "at|" + start, q, label: "Members", many: (n) => `${n} ${n === 1 ? "name" : "names"}`, slim: true, rows,
    pick: (r, b) => putText(b.ta, "@" + r.put + (/^[.,!?:;)\]}]/.test(next) ? "" : " "), start, caret + word + spaceAt(next, 0)) };
}
function person(s, x, q, blind, group, loud) {
  const shown = x.my || x.n, st = x.st && x.st !== "invisible" ? x.st : "";
  const name = mkEl("span", { class: "sg-n" }, q ? hitText(shown, q, true) : shown);
  if (x.uid && s.g) paintName(name, s, x.uid); // (as the member list has it: their role's colour, or their own style)
  return { id: x.uid || "n" + x.n, put: x.n, group, title: name, more: [x.my && mkEl("span", { title: `Your private nickname for them. The message says @${x.n}` }, "@", ...(q ? hitText(x.n, q, true) : [x.n])), x.uid && aiMemberTag(s, x.uid)],
    side: loud ? "Rings the whole channel" : blind ? "Can't see this channel" : "", off: blind, name: [shown, x.my && x.n, st && (st === "dnd" ? "do not disturb" : st), blind && "can't see this channel", loud && "rings for everyone in this channel"].filter(Boolean).join(", "),
    pic: () => { const a = memberAvatar(shown, x.uid || x.n, "avatar", s); if (st) a.dataset.st = st; return a; } };
}
// @everyone (and @here, which does the same) and the roles whose mention rings: for who may, by the rules of mentionsMe
function several(s, chId, q) {
  if (s.dm) return [];
  const may = iCan(s, P.MENTION_EVERYONE, chId), out = [], hit = (t) => ["@", ...(q ? hitText(t, q, true) : [t])];
  if (may && "everyone".startsWith(q)) out.push({ id: "@everyone", put: "everyone", pic: "megaphone", title: hit("everyone"), side: "The whole channel", name: "everyone, rings for everyone in this channel" });
  if (may && q && "here".startsWith(q)) out.push({ id: "@here", put: "here", pic: "megaphone", title: hit("here"), side: "Same as @everyone", name: "here, the same as everyone" });
  if (!s.g || !s.g.secured) return out;
  const roles = s.g.roleOrder.map((id) => s.g.roles.get(id)).filter((r) => r && r.id !== "everyone" && (r.mentionable || may)).map((r) => ({ r, at: q ? fits(r.name, q) : 0 })).filter((y) => y.at >= 0).sort((a, b) => a.at - b.at).slice(0, ROLES);
  const count = new Map();
  if (roles.length) for (const m of s.g.roster.values()) if (!m.left) for (const id of rolesOf(s.g, m.uid)) count.set(id, (count.get(id) || 0) + 1);
  for (const { r } of roles) { const n = count.get(r.id) || 0, many = `${n} member${n === 1 ? "" : "s"}`; out.push({ id: "@" + r.id, put: r.name, pic: () => { const i = mkEl("span", { class: "role-pic" }); if (r.color) i.style.setProperty("--c", r.color); return i; }, title: hit(r.name), side: many, name: `Role ${r.name}, ${many}` }); }
  return out;
}

export function insertAtCaret(text, ta = $("text")) { putText(ta, text); }
