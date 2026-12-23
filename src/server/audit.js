import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmMore, fmText } from "../kit/form.js";
import { lsBar, lsFind, lsLong, lsRow, nameOrder } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { dayText, dayValue } from "../kit/when.js";
import { isOwner } from "./governance.js";
import { nameOf } from "./rekey.js";
import { memberAvatar, SD, uidTag } from "./settings-dialog.js";
import { fmtEnd } from "./ends.js";
import { fmtTime } from "../render/message.js";

// ---------- Server settings → Audit log ----------
// Every accepted change of the server's signed settings log (governance.js: g.audit), the newest first, by day. The words of
// each line are made when the change is applied (rekey.js describeMeta). A new kind of event gets a line here: its name in
// the filter, its icon, and a colour when it takes something away or lets someone in.
const AUDIT = {
  mod: ["Moderation", "All moderation", { ban: ["Bans", "hammer", "bad"], unban: ["Bans lifted", "undo"], kick: ["Kicks", "user-x", "bad"], timeout: ["Timeouts", "timer", "warn"], warn: ["Warnings", "warn", "warn"], unwarn: ["Warnings removed", "undo"] }],
  people: ["People", "All about people", { member: ["Joined", "user-plus", "ok"], leave: ["Left", "logout"], profile: ["Names and profiles", "smile"], nick: ["Nicknames", "edit"], rekey: ["Moved to a new key", "key"] }],
  roles: ["Roles", "All about roles", { "member-roles": ["Roles given and taken", "tag"], role: ["Roles made and changed", "tag"], "role-delete": ["Roles deleted", "trash", "bad"], "role-order": ["Order of the roles", "list"], "role-pick": ["Role picker", "hand"], "role-self": ["Roles people picked", "hand"], "self-roles": ["Roles picked on the welcome screen", "hand"] }],
  channels: ["Channels", "All about channels", { channel: ["New channels", "hash", "ok"], "rename-channel": ["Channels renamed", "edit"], topic: ["Topics", "edit"], "channel-settings": ["Channel settings", "gear"], "channel-perms": ["Channel permissions", "lock"], "channel-mode": ["Notification types", "bell"], "channel-encrypt": ["Channels encrypted", "lock"], "channel-clear": ["Channels cleared", "broom", "bad"], "delete-channel": ["Channels deleted", "trash", "bad"], order: ["Order of the channels", "list"], "channel-category": ["Channels moved", "folder"], category: ["New categories", "folder", "ok"], "rename-category": ["Categories renamed", "edit"], "delete-category": ["Categories deleted", "trash", "bad"], "category-order": ["Order of the categories", "list"] }],
  server: ["The server", "All about the server", { genesis: ["Created", "home", "ok"], server: ["Named", "home"], "rename-server": ["Renamed", "edit"], "server-profile": ["Pictures and description", "image"], "server-setting": ["Settings, commands, badges", "sliders"], welcome: ["Welcome screen", "hand"], claim: ["Claimed", "crown"], owner: ["New owner", "crown", "warn"], protect: ["Protected", "shield", "ok"], "delete-server": ["Deleted", "trash", "bad"] }],
  keys: ["Invites and keys", "All invites and keys", { invite: ["Invites made", "link"], "invite-revoke": ["Invites revoked", "link", "bad"], "join-deny": ["Turned down", "user-x"], keys: ["Server keys", "key"], "chan-keys": ["Channel keys", "key"], "dm-key": ["Conversation keys", "key"] }],
  own: ["Emoji and sounds", "All emoji and sounds", { emoji: ["Emoji", "smile"], "emoji-delete": ["Emoji deleted", "trash", "bad"], sound: ["Sounds", "music"], "sound-delete": ["Sounds deleted", "trash", "bad"] }],
  bots: ["Bots and plugins", "All bots and plugins", { "bot-mark": ["Bot marks", "bot"], "bot-config": ["Bot settings", "bot"], "bot-proposal": ["Asked by a bot", "bot"], "bot-proposal-done": ["Bot approvals", "shield"], "server-plugin": ["Plugins", "puzzle"] }],
};
const AUDIT_KIND = new Map(Object.entries(AUDIT).flatMap(([grp, [, , kinds]]) => Object.entries(kinds).map(([k, [label, icon, tone]]) => [k, { grp, label, icon, tone }])));
const auditKind = (k) => AUDIT_KIND.get(k) || { grp: "", label: k, icon: "dot" }; // (from a newer Hive)
const auditFits = (a, v) => !v || (v.startsWith("g:") ? auditKind(a.k).grp === v.slice(2) : a.k === v);
const auditTime = (at) => { const d = new Date(at); return mkEl("time", { title: fmtEnd(d), text: fmtTime(d) }); };
const auditDay = (x) => dayText(dayValue(new Date(x.at)));
const LONG = 170; // (letters: a longer line is folded, a click opens it)
const auditSeen = { s: null, n: 0 };
export function srvAudit(s, el) {
  const g = s.g, all = g.audit.slice().reverse();
  if (auditSeen.s !== s) Object.assign(auditSeen, { s, n: 0 });
  // ---- the filters: only who and what is in the log
  const actors = new Map(), kinds = new Set(all.map((a) => a.k));
  for (const a of all) if (a.actor && !actors.has(a.actor)) actors.set(a.actor, nameOf(s, a.actor));
  const people = [...actors].sort((a, b) => nameOrder(a[1], b[1])).map(([uid, n]) => ({ value: uid, label: n, sub: uidTag(uid), pic: () => memberAvatar(n, uid, "avatar sm", s) }));
  if (all.some((a) => !a.actor)) people.push({ value: "-", label: "Unsigned", sub: "From old versions of Hive", icon: "alert" });
  const what = Object.entries(AUDIT).flatMap(([grp, [label, every, list]]) => {
    const here = Object.keys(list).filter((k) => kinds.has(k)).map((k) => ({ value: k, label: list[k][0], icon: list[k][1], group: label }));
    return here.length > 1 ? [{ value: "g:" + grp, label: every, icon: "list", group: label }, ...here] : here;
  });
  for (const k of kinds) if (!AUDIT_KIND.has(k)) what.push({ value: k, label: k, icon: "dot", group: "Other" });
  if (SD.auditKind && !what.some((x) => x.value === SD.auditKind)) SD.auditKind = ""; // (picked in another server, or on another page of this one)
  if (SD.auditUser && !people.some((x) => x.value === SD.auditUser)) SD.auditUser = "";
  const pick = (key, v) => { SD[key] = v; show(); };
  const find = lsFind({ label: "Search the log", value: SD.auditQ, input: (v) => { SD.auditQ = v; show(); } });
  const who = fmChoose({ label: "Who", none: "Everyone", value: SD.auditUser, items: people, search: people.length > 7 && "Search people", set: (v) => pick("auditUser", v) });
  const kind = fmChoose({ label: "What", none: "Everything", value: SD.auditKind, items: what, search: "Search", set: (v) => pick("auditKind", v) });
  // ---- the log
  const tag = (uid) => mkEl("span", { class: "uid", text: uidTag(uid) }); // (two people can have the same name)
  const row = (a) => {
    const n = a.actor ? nameOf(s, a.actor) : a.n, k = auditKind(a.k), long = a.desc.length > LONG;
    const x = lsRow({
      cls: "aud" + (long ? " long" : ""), when: auditTime(a.at), badges: a.actor ? [] : [mkEl("span", { class: "fm-pill warn", text: "Unsigned", title: "From an old version of Hive, which didn't sign what it did: anyone in the server could have written this name" })],
      pic: mkEl("span", { class: "aud-pic" }, memberAvatar(n, a.actor || a.n, "avatar", s), mkEl("span", { class: "aud-k " + (k.tone || ""), title: k.label }, icon(k.icon))),
      title: mkEl("span", {}, mkEl("b", { text: n }), a.actor && [" ", tag(a.actor)], " ", mkEl("span", { class: "aud-d", text: a.desc })), run: long ? () => { const on = x.classList.toggle("open"); x.querySelector(".ls-main").setAttribute("aria-expanded", String(on)); } : null,
    });
    if (long) x.querySelector(".ls-main").setAttribute("aria-expanded", "false");
    return x;
  };
  const shown = () => {
    const q = SD.auditQ.trim().toLowerCase();
    return all.filter((a) => (!SD.auditUser || (SD.auditUser === "-" ? !a.actor : a.actor === SD.auditUser)) && auditFits(a, SD.auditKind) && (!q || `${a.actor ? `${nameOf(s, a.actor)} ${uidTag(a.actor)}` : a.n} ${a.desc}`.toLowerCase().includes(q)));
  };
  const list = lsLong({ label: "Audit log", items: shown(), row, group: auditDay, seen: auditSeen, empty: () => (all.length ? { icon: "search", title: "Nothing found", text: "Nothing in the log fits what you picked.", act: { label: "Show everything", run: () => { SD.auditUser = SD.auditKind = SD.auditQ = ""; find.input.value = ""; who.put(""); kind.put(""); show(); } } }
    : { icon: "history", title: "Nothing yet", text: "New roles, channels, bans and everything else that changes the server show up here." }) });
  const show = () => list.items(shown());
  el.append(...[all.length > 9 && lsBar(find, who, kind), list].filter(Boolean));
  // ---- what every app threw away: for the owner, who has to know when someone tries
  if (!g.ignored || !(isOwner(s) || !g.secured)) return;
  const bad = g.ignoredList.slice().reverse();
  el.append(fmMore({ label: `${g.ignored} ${g.ignored === 1 ? "change was" : "changes were"} ignored`, desc: "Not allowed, unsigned or forged. They changed nothing.", icon: "shield" },
    lsLong({ label: "Ignored changes", items: bad, cls: "aud-bad", group: auditDay, row: (x) => ({ icon: auditKind(x.k).icon, title: x.actor ? mkEl("span", {}, nameOf(s, x.actor), " ", tag(x.actor)) : `${x.n} (unsigned)`, sub: `${auditKind(x.k).label}: ${x.why}`, when: auditTime(x.at) }) }),
    g.ignored > bad.length && fmText(`The newest ${bad.length} are shown.`, "muted")));
}
