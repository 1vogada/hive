import { P, permsIn } from "../shared/governance.js";
import { S } from "../core/state.js";
import { icon } from "./icons.js";
import { mkEl } from "../kit/el.js";
import { nameOrder } from "../kit/list.js";
import { catOf, sideGroups } from "../server/lifecycle.js";
import { isOwner, rolesOf } from "../server/governance.js";
import { memberAvatar, rosterAll, uidTag } from "../server/settings-dialog.js";
import { chanIcon, chanIconEl } from "../channels/settings.js";
import { canSee } from "../channels/private.js";
import { dispName } from "../people/profiles.js";
import { serverPic } from "../render/render.js";
import { railOrder } from "./server-folders.js";
import { nowSrv } from "../features/disappearing.js";
import { dmChan } from "../dm/direct.js";
import { dmList, dmTitle, groupAvatarEl, peerAvatarEl } from "../dm/names.js";

// ---------- people, roles, channels and places to pick from ----------
// The kit's lists (kit/choose.js fmChoose and pickBox, kit/list.js lsPick) know nothing about servers. These make their
// items, so a member looks the same wherever one is picked: with their picture, their name here, their top role and the #tag of
// their id, which can be searched too: anyone can take a name that looks just like another one's.
//   personItems(s, {only(r), me})     the members of a server, by name (me: false leaves me out); value: the uid
//   roleItems(s, rids)                these roles (or all but @everyone), top first, with their colour; value: the role's id
//   chanItems(s, {only(c)})           the channels I see, under their category, with their own icon; value: the channel's id
//   placeItems({only(s, chId)})       every channel I can write in, by server, and my DMs; value: "server|channel"
const personItem = (s, uid, name) => {
  const top = s.g && s.g.secured ? rolesOf(s.g, uid).map((rid) => s.g.roles.get(rid)).find(Boolean) : null, nm = dispName(s, uid, name), tag = uidTag(uid);
  return { value: uid, label: uid === s.me ? nm + " (you)" : nm, words: `${name || ""} ${tag}`, tag, sub: [isOwner(s, uid) ? "Owner" : top && top.name, tag].filter(Boolean).join(" · "), pic: () => memberAvatar(name || nm, uid, "avatar sm", s) };
};
export const personItems = (s, { only = null, me = true } = {}) => rosterAll(s).filter((r) => (me || r.uid !== s.me) && (!only || only(r))).map((r) => personItem(s, r.uid, r.name)).sort((a, b) => (b.value === s.me) - (a.value === s.me) || nameOrder(a.label, b.label));
export const roleItems = (s, rids = s.g.roleOrder) => rids.filter((rid) => rid !== "everyone" && s.g.roles.has(rid)).map((rid) => { const r = s.g.roles.get(rid); return { value: rid, label: r.name, color: r.color || "var(--muted)" }; });
const chanItem = (s, c) => { const x = chanIcon(s, c), cat = catOf(s, c.id); return { value: c.id, label: c.name, group: cat ? s.cats.get(cat).name : "Channels", pic: () => mkEl("span", { class: "ch-pic" }, x ? chanIconEl(s, c) : icon("hash")) }; };
export const chanItems = (s, { only = null } = {}) => sideGroups(s).flatMap((g) => g.chs).map((id) => s.channels.get(id)).filter((c) => c && (!only || only(c))).map((c) => chanItem(s, c));
export function placeItems({ only = null } = {}) {
  const out = [], may = (s, ch) => canSee(s, ch) && (!s.g || (permsIn(s.g, s.me, ch, nowSrv()) & P.SEND) === P.SEND) && (!only || only(s, ch));
  for (const s of dmList()) { const ch = dmChan(s), tag = s.dm.kind === "dm" ? uidTag(s.dm.uid) : ""; if (ch && may(s, ch)) out.push({ value: s.id + "|" + ch, label: dmTitle(s), words: tag, group: "Direct messages", sub: [S.current === s.id && "Where you are", tag].filter(Boolean).join(" · "), pic: () => (s.dm.kind === "dm" ? peerAvatarEl(s.dm.uid) : groupAvatarEl(s)) }); }
  for (const id of railOrder()) {
    const s = S.servers.get(id);
    if (!s) continue;
    for (const x of chanItems(s, { only: (c) => may(s, c.id) })) out.push({ ...x, value: s.id + "|" + x.value, words: s.name, group: s.name, sub: S.current === s.id && s.current === x.value ? "Where you are" : "" });
  }
  return out;
}
export const srvItems = (list = railOrder().map((id) => S.servers.get(id)).filter(Boolean)) => list.map((s) => ({ value: s.id, label: s.name, pic: () => serverPic(s, "avatar sm") }));
