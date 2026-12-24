import { channelSlug, clean } from "../shared/basics.js";
import { P, permsIn, rolePos, topPos } from "../shared/governance.js";
import { CH_MODES } from "../shared/messages.js";
import { isTouch, rand, toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { icon, iconName } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmField, fmGroup, fmLabel, fmLive, fmMore, fmNote, fmPick, fmSelect, fmSwitch } from "../kit/form.js";
import { fmChoose } from "../kit/choose.js";
import { dialogBox } from "../kit/dialog.js";
import { isOwner } from "../server/governance.js";
import { ACC_NAME, accOpenSays, accSays } from "./access.js";
import { CH_TYPES } from "./forums.js";
import { aiPicker, isBotUid } from "../server/ai-modes.js";
import { cur } from "../render/render.js";
import { placeChannel } from "../render/sidebar.js";
import { shutDrawers } from "../render/panes.js";
import { openChannel, openServer } from "../ui/navigation.js";
import { MODE_INFO } from "./notify-types.js";
import { chanItems, personItems, roleItems } from "../ui/choosers.js";
import { callsUrl } from "../calls/core.js";
import { allowPlain } from "./encrypt.js";

// ---------- a new channel, a new category ----------
// The kinds a channel can be: for the window below and for the menus that open it (menus/channel.js newKinds). hint: in a
// few words, for the menu; says: a sentence. Only text channels in a server nobody owns; voice and stage need a call
// server; an open channel is hidden (channels/encrypt.js allowPlain)
export function chanKinds(s) {
  const own = !!(s.g && s.g.secured), calls = own && !!callsUrl(), of = (t, hint) => ({ id: t, label: CH_TYPES[t].label, icon: iconName(CH_TYPES[t].icon), hint, says: CH_TYPES[t].line });
  return [
    of("text", "Messages, files and threads"),
    own && { id: "ann", label: "Announcements", icon: "megaphone", hint: "Only people who manage it write, everyone reads", says: "Only people who manage it write. Everyone reads and reacts." },
    own && of("forum", "Every post is a thread with a title"),
    own && of("media", "A gallery of pictures and videos"),
    calls && of("voice", "Talk, with camera and screen sharing"),
    calls && of("stage", "A few speak, the rest listen"),
    allowPlain() && { id: "open", label: "Open to Claude", icon: "unlock", hint: "Not encrypted", says: "Anyone with the app's public key can read and post in it." },
  ].filter(Boolean);
}
// Cyrillic and Greek letters that nobody can tell from a Latin one: "аnnоuncеments" with а, о and е of the first looks like #announcements
// and isn't. Only for a warning, a name stays as it was written. One Latin letter for each, so that two names in one alphabet
// (#новини, #общи) are never taken for the same; not in here: what is only alike at a glance (l, 1 and i, o and 0)
const TWINS = new Map([..."асԁеһіјӏорԛѕуѵԝхαγινορυχ"].map((c, i) => [c, "acdehijlopqsyvwxayivopux"[i]]));
const nameLook = (n) => [...n.normalize("NFD")].map((c) => TWINS.get(c) || c).join("");
// what is wrong with a channel's name beside the others ({id, name}): one has it already, or one that looks the same ("" when it's fine)
export function chanTwin(chans, n, id = null) {
  const all = [...chans].filter((c) => c.id !== id), look = nameLook(n), like = all.find((c) => nameLook(c.name) === look);
  return all.some((c) => c.name === n) ? `There is a #${n} already. Two with one name are easy to mix up.` : like ? `It looks the same as #${like.name}, which is there already.` : "";
}
// what a channel will be called: everyone's Hive writes names in small letters, without spaces and signs
export const chanNameSays = (s, v, id = null) => {
  if (!clean(v, 40)) return "";
  const n = channelSlug(v);
  return chanTwin(s.channels.values(), n, id) || (n === v.trim() ? "" : `It will be #${n}`);
};
export const chanNameWhy = (v) => (clean(v, 40) ? "" : "Give it a name");

// The window. plain: an open channel; ann: announcements; type: another kind; cat: the category it goes into
export async function addChannelFlow(s = cur(), plain = false, cat = null, ann = false, type = "text") {
  if (!s) return;
  const kinds = chanKinds(s), own = !!(s.g && s.g.secured), prot = !!(s.g && s.g.prot), id = rand(12), at = plain ? "open" : ann ? "ann" : type;
  const st = { kind: kinds.some((k) => k.id === at) ? at : "text", cat: cat && s.cats.has(cat) ? cat : "", priv: false, see: [], topic: "", mode: "normal" };
  const kind = () => kinds.find((k) => k.id === st.kind);
  const ai = s.dm ? null : aiPicker(s, { open: false }); // who can read it (AI modes)
  const reads = () => (st.kind === "open" ? "open" : ai ? ai.value() : "none");

  const says = mkEl("p", { class: "nc-says", role: "status" }, kind().says);
  const what = kinds.length > 1 && fmPick({ title: "What kind", look: "cards", cls: "nc-kinds", value: st.kind, options: kinds.map((k) => ({ value: k.id, label: k.label, icon: k.icon })), set: (v) => { st.kind = v; says.textContent = kind().says; name.querySelector(".fm-in-i").replaceChildren(icon(kind().icon)); again(); open(); } });
  if (what) what.append(says);
  const name = fmField({ label: "Name", icon: kind().icon, value: st.kind === "open" ? "claude" : "", placeholder: "new-channel", max: 40, spellcheck: false, enter: "done", check: chanNameWhy, live: (v) => chanNameSays(s, v) });

  // where it goes, who can open it, and who can read it
  const hidden = () => (!prot ? fmNote({ tone: "warn", title: "Hidden, not secret", text: "Anyone with the server's link could still read it. Only a protected server can keep a channel truly private." })
    : fmNote({ icon: "key", title: "It gets its own key", text: "Only people who can open the channel get it: a moderator you don't let in can't read it." }));
  let again = null;
  const place = fmLive((redraw) => {
    again = redraw;
    const rows = [s.catOrder.length > 0 && fmSelect({ icon: "folder", title: "Category", value: st.cat, options: [["", "None"], ...s.catOrder.map((c) => [c, s.cats.get(c).name])], set: (v) => { st.cat = v; } }),
      own && st.kind !== "open" && fmSwitch({ icon: "lock", title: "Private channel", desc: st.priv ? accSays(s) : accOpenSays(s), more: ACC_NAME, on: st.priv, set: (on) => { st.priv = on; again(); },
        sub: st.priv && [fmLabel({ label: "Who can open it", hint: "Besides the owner and administrators, who always can." }, fmChoose({ many: true, add: "Add people or roles", value: st.see, items: () => letIn(s, reads()), set: (v) => { st.see = v; } })), hidden()] })].filter(Boolean);
    return rows.length ? fmGroup({}, rows) : mkEl("div", { hidden: true });
  });
  const bare = fmNote({ tone: "bad", icon: "unlock", title: "Not encrypted", text: "Anyone with the app's public key can read and post here, Claude included. Never put secrets in it." });
  const open = () => { bare.hidden = st.kind !== "open"; if (ai) ai.hidden = st.kind === "open"; };
  open();
  const more = fmMore({ label: "Topic and notifications", icon: "sliders" },
    fmField({ label: "Topic", optional: true, max: 200, emoji: true, placeholder: "What is this channel for?", hint: "Beside the name, at the top of the channel.", input: (v) => { st.topic = v; } }),
    fmLive((redraw) => fmSelect({ title: "Notifications", desc: MODE_INFO[st.mode].line, options: CH_MODES.map((k) => [k, MODE_INFO[k].label]), value: st.mode, set: (v) => { st.mode = v; redraw(); } })));

  const make = async () => {
    if (!name.ok()) return false;
    const mode = reads(), open = mode === "open", slug = channelSlug(name.value);
    if (!s.channels.has(id)) {
      const meta = { k: "channel", id, name: slug };
      if (open) meta.plain = true;
      if (mode === "members" && prot) meta.ai = "members"; // AI + users (left out: user only) (AI modes)
      if (st.kind === "ann") meta.ann = true; // announcement channel (older clients see a normal one)
      if (!open && st.kind !== "text" && st.kind !== "ann") meta.type = st.kind; // forum, media, voice, stage (older clients see a text channel)
      if (st.mode !== "normal") meta.mode = st.mode;
      if (st.cat && s.cats.has(st.cat)) meta.cat = st.cat; // older clients ignore this and list it without a category
      await sendGov(s, meta);
    }
    // (the channel is there: a second press only does what is still missing)
    try { if (st.priv && !open) await chanClose(s, id, st.see); }
    catch (e) { throw Object.assign(new Error(`#${slug} is made, but everyone can still open it: ${fbText(e, "").replace(/^./, (x) => x.toLowerCase())}`), { plain: true, quiet: e.quiet }); }
    if (clean(st.topic, 200)) await sendGov(s, { k: "topic", id, topic: clean(st.topic, 200) }).catch((e) => { console.error(e); toast(fbText(e, "Topic not set")); });
    return true;
  };
  const w = dialogBox({ id: "dlgNewChannel", title: "New channel", sub: `In ${s.name}`, icon: "plus", size: "md", body: [what, name, place, bare, ai, more], focus: () => (isTouch ? null : name.input),
    acts: [{ label: "Cancel", close: true }, { label: "Create channel", primary: true, fb: { busy: "Creating…", done: "Created", fail: "" }, run: make }] });
  if (!(await w.done) || !s.channels.has(id)) return;
  shutDrawers(); // (on a phone the list of channels lay over it)
  if (S.current !== s.id) await openServer(s.id, id); else await openChannel(s, id);
}

// roles and people who can be let into a private channel: only those below my own top role, like everywhere (gov-rules.js
// checkOverride). The owner is in anyway; an AI can't come into a channel that is only for people
function letIn(s, mode) {
  const g = s.g, top = topPos(g, s.me), all = isOwner(s);
  return [...roleItems(s, g.roleOrder.filter((r) => all || rolePos(g, r) < top)).map((r) => ({ ...r, value: "r:" + r.value, group: "Roles" })),
    ...personItems(s, { me: false, only: (r) => r.uid !== g.owner && (all || topPos(g, r.uid) < top) }).map((p) => ({ ...p, value: "m:" + p.value, group: "People", off: mode === "none" && isBotUid(s, p.value) ? "An AI, and this channel is only for people" : "" }))];
}
// makes a channel private: whoever is let in first, then everyone else goes, so whoever makes it never loses it halfway. A role
// that was deleted since it was picked lets nobody in
async function chanClose(s, id, see) {
  const g = s.g, V = P.VIEW_CHANNEL;
  see = see.filter((q) => q[0] === "m" || g.roles.has(q.slice(2)));
  const sure = isOwner(s) || permsIn(g, s.me) & P.ADMIN || (g.memberRoles.get(s.me) || []).some((r) => see.includes("r:" + r));
  for (const q of sure ? see : [...see, "m:" + s.me]) await sendGov(s, { k: "channel-perms", id, t: q[0], tid: q.slice(2), a: V, d: 0 });
  await sendGov(s, { k: "channel-perms", id, t: "r", tid: "everyone", a: 0, d: V });
}

// ---- a category, with the channels that go into it. chId: made from that channel's menu, so it is one of them
export async function addCategoryFlow(s = cur(), chId = null) {
  if (!s) return;
  const id = rand(12);
  let chs = chId ? [chId] : [];
  const name = fmField({ label: "Name", placeholder: "Projects", max: 40, enter: "done", check: chanNameWhy });
  const put = s.channels.size > 0 && fmLabel({ label: "Channels in it", optional: true, hint: "You can also drag them into it later." }, fmChoose({ many: true, add: "Add channels", items: () => chanItems(s), value: chs, set: (v) => { chs = v; } }));
  await dialogBox({ id: "dlgNewCategory", title: "New category", sub: "A heading in the channel list that people can fold away.", icon: "folder", body: [name, put], focus: name.input,
    acts: [{ label: "Cancel", close: true }, { label: "Create category", primary: true, fb: { busy: "Creating…", done: "Created", fail: "Not created" }, run: async () => {
      if (!name.ok()) return false;
      if (!s.cats.has(id)) await sendGov(s, { k: "category", id, name: clean(name.value, 40) });
      for (const ch of chs) await placeChannel(s, ch, { cat: id, end: true }); // (says so itself when one couldn't move)
      return true;
    } }] }).done;
}
