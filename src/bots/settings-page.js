import { P } from "../shared/governance.js";
import { BOT_ABL, BOT_RATE, BOT_RATE_MAX, BOT_WORD_RE, botCfgWhy, botWordOf } from "../shared/bots.js";
import { isTouch, quoted, toast } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { refusalText, saveBar, sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import {
  fmBtn, fmDrop, fmFacts, fmField, fmFlip, fmGroup, fmLive, fmMore, fmNote, fmPick, fmPoints, fmRow, fmSlider, fmSwitch,
  kitId,
} from "../kit/form.js";
import { lsBar, lsEmpty, lsFind, lsList, nameOrder } from "../kit/list.js";
import { fmChoose, pickBox } from "../kit/choose.js";
import { iCan, rolesOf } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { fmtDate, renderServerSettings, SD, srvGo, uidTag } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { openProfile } from "../people/profile-card.js";
import { aiBots, chanAi } from "../server/ai-modes.js";
import {
  BOT_ABL_INFO, BOT_ASKS, BOT_AT, BOT_CMD_INFO, botAsks, botCfgOf, botClone, botDefaults, botEvent, botPut, botSame,
  botWordFor,
} from "./settings.js";
import { changeRows, faceBy } from "./changes.js";
import { baWaits } from "./approvals.js";
import { srvName } from "../people/profiles.js";
import { confirmBox } from "../ui/dialogs.js";
import { memberMenu } from "../menus/member.js";
import { STATUSES } from "../settings/prefs.js";
import { chanItems } from "../ui/choosers.js";
import { frameLive } from "../settings/frame.js";
import { SLASH } from "../composer/slash.js";
import { plCareful, plLines } from "../plugins/parts.js";

// ---------- Server settings → Bots ----------
// The bots here as rows, each with the switch that pauses it for everyone, at once. A click opens one: what it may do, its
// commands, where and how much; all of that is saved together, as one signed event (bots/settings.js botEvent). Everyone can
// look. Manage server changes a bot below the own top role; for anyone else its page says what to ask it and what it may do.
// What isn't saved yet waits in BD.drafts while the page is drawn again, or while someone looks at another page. Others may
// change the bot meanwhile: only what was changed here goes on top of that (botNow).
//   drafts: "<server id>|<uid>" -> {d, was}: the settings with what isn't saved, and as they were before that (was null: all of d
//   is meant: "Reset to defaults"); q: the filter on the page of the bot "of"; log, rows: is its history open, and how much of it
export const BD = { drafts: new Map(), q: "", of: "", log: false, rows: {} };
const BOT_CH_MAX = 200; // (channels in one list: src/shared/bots.js botChOk)
const botKey = (s, uid) => s.id + "|" + uid;
// a draft as it would be saved now: in what is saved by now, and active or not as it is by now
const botNow = (s, uid, { d, was }) => { const c = botCfgOf(s, uid) || botDefaults(); return { ...(was ? botPut(c, was, d) : d), on: c.on }; };
// is there something on a bot's page that isn't saved?
function botUnsaved(s, uid) { const x = BD.drafts.get(botKey(s, uid)), c = botCfgOf(s, uid); return !!x && !(c && botSame(botNow(s, uid, x), c)); }
const botName = (s, r) => srvName(s, r.uid, r.name);
const botAgain = (s) => { if (SD.s === s && SD.tab === "bots") renderServerSettings(); };
// why I can't change this bot's settings, said to me ("" when I can)
const BOT_CANT = { "missing Manage server": "You need Manage server to change this bot.", "member isn't below them": "This bot's role is at or above yours: only someone above it can change its settings.", "bots can't change bot settings": "Bots can't change bot settings." };
function botCant(s, uid) {
  const why = botCfgWhy(s.g, s.me, { uid, on: true, abilities: {}, commands: {}, rate: 1 });
  return why ? BOT_CANT[why] || `You can't change this bot: ${refusalText(why)}.` : "";
}
// does it run now, and what it says about itself then (“Answering @mentions”, docs/bots.md "Bots online"): in quotes, it stands in
// the middle of what Hive says about it
function botHere(s, uid) {
  const on = s.members.find((m) => m.s === uid), cs = on && on.cs, says = cs && [cs.e, cs.t].filter(Boolean).join(" ");
  return { st: on ? on.st || (on.idle ? "idle" : "online") : "", text: !on ? "Offline" : says ? quoted(says) : STATUSES[on.st] || "Online" };
}
function botFace(s, r) {
  const here = botHere(s, r.uid), pic = faceBy(s, r.uid, botName(s, r));
  if (here.st) pic.dataset.st = here.st;
  pic.title = here.text;
  return pic;
}
const botTwin = (s, r, bots) => bots.some((b) => b.uid !== r.uid && botName(s, b).toLowerCase() === botName(s, r).toLowerCase());
// channel ids in a word or two (one I can't see has no name here)
function botChSay(s, ids) {
  const c = ids.length === 1 && s.channels.get(ids[0]);
  return !ids.length ? "nowhere" : c && canSee(s, c.id) ? "#" + c.name : ids.length === 1 ? "1 channel" : ids.length + " channels";
}
// paused, or on again, at once: what is saved stays as it is (nothing saved yet: the defaults)
async function botActive(s, uid, on) {
  const had = botCfgOf(s, uid);
  await sendGov(s, botEvent(uid, { ...botClone(had || botDefaults()), on }));
  if (!had) toast("Paused. What it may do is set to the defaults now: you can change that on its page.");
  setTimeout(() => botAgain(s), 50);
}

// ---- the list
export function srvBots(s, el, sub) {
  const bots = aiBots(s).sort((a, b) => nameOrder(botName(s, a), botName(s, b)));
  if (sub) return el.append(...botPage(s, bots.find((r) => r.uid === sub), bots));
  const may = bots.some((r) => !botCant(s, r.uid)), inv = iCan(s, P.CREATE_INVITE) && { label: "Go to Invites", icon: "link", primary: true, run: () => srvGo("invites") };
  return el.append(
    fmGroup({ bare: true, foot: bots.length > 0 && (may ? `The switch pauses a bot for everyone here, at once. ${isTouch ? "Tap" : "Click"} a bot to choose what it may do.` : `${isTouch ? "Tap" : "Click"} a bot to see what you can ask it and what it may do. Changing that needs Manage server.`) },
      lsList({ label: "Bots", cls: "bot-rows", rows: bots.map((r) => botRow(s, r, bots)),
        empty: { icon: "bot", title: "No bots here yet", text: "A bot is a member that is a program, like Claude. It shows up here once it joins.", act: inv } })),
    fmMore({ label: "How a bot gets here", icon: "user-plus" }, fmPoints([
      { icon: "link", title: "It joins like anyone else", text: "With an invite. Claude comes in through Hive's MCP server, which runs on someone's computer." },
      { icon: "bot", title: "It says that it is a bot", text: `Claude does. One that doesn't can be marked: ${isTouch ? "hold" : "right-click"} the member → Mark as bot.` },
      { icon: "shield", title: "It never reads a user-only channel", text: "Nobody's Hive gives a bot the key of one. Channel settings → AI says which channels a bot can read." }]),
    bots.length > 0 && inv && fmRow({ icon: "link", title: "Go to Invites", desc: "Make a link for one to join with.", go: inv.run })));
}
// what it may do in a few words: does it read, write, change things here, and does it ask first (its page has every ability)
const BOT_ASKS_FOR = { channels: "channels", roles: "roles", moderate: "members", server: "the settings", invites: "invites" };
const botAnd = (l) => l.join(", ").replace(/, ([^,]*)$/, " and $1");
function botGist(c) {
  const on = (...ks) => ks.some((k) => c.abl[k]), does = botAnd([on("read") && "reads", on("post") ? "writes" : on("react") && "reacts", on("issues", "archive") && "handles issues"].filter(Boolean));
  const asks = botAnd(Object.keys(BOT_ASKS_FOR).filter((k) => on(k)).map((k) => BOT_ASKS_FOR[k]));
  return [does ? does[0].toUpperCase() + does.slice(1) : "Can't read or write", asks && (c.direct ? `changes ${asks} by itself` : `asks before it changes ${asks}`)].filter(Boolean).join(" · ");
}
function botRow(s, r, bots) {
  const uid = r.uid, name = botName(s, r), c = botCfgOf(s, uid), n = c ? BOT_CMD_INFO.filter((x) => c.cmd[x.k].on).length : 0, twin = botTwin(s, r, bots);
  const says = !c ? "Only its roles and the channels' AI modes limit it so far" : !c.on ? "It does nothing here"
    : [botGist(c), n ? `${n} command${n === 1 ? "" : "s"}` : "no commands", c.ch && `only in ${botChSay(s, c.ch)}`].filter(Boolean).join(" · ");
  return { id: uid, title: mkEl("span", { text: name }), pic: botFace(s, r), page: uid, run: () => srvGo("bots", uid), sub: [twin && uidTag(uid), botHere(s, uid).text, says].filter(Boolean).join(" · "),
    badges: [!c ? { text: "Not set up", tone: "warn" } : !c.on && { text: "Paused", tone: "warn" }, botUnsaved(s, uid) && { text: "Not saved yet", tone: "warn" }, c && c.on && c.direct && botAsks(c) && { text: "Applies without approval", tone: "bad" }, twin && { text: "Same name as another", tone: "warn" }].filter(Boolean),
    menuAt: (at) => memberMenu(s, { s: uid, n: r.name }, at, { table: true }),
    acts: [fmFlip({ on: c ? c.on : true, off: botCant(s, uid), label: `${name} is active`, set: (v) => botActive(s, uid, v) })] };
}

// ---- one bot: its head, with the defaults to go back to
export function srvBotsSub(s, uid) {
  const r = aiBots(s).find((x) => x.uid === uid);
  if (!r) return null;
  const reset = () => {
    const key = botKey(s, uid), c = botCfgOf(s, uid), d = { ...botDefaults(), on: c ? c.on : true }, same = c ? botSame(d, c) : !BD.drafts.has(key);
    if (same) BD.drafts.delete(key); else BD.drafts.set(key, { d, was: null });
    botAgain(s);
    toast(same ? "These are the defaults" : "The defaults are back. Save to keep them.");
  };
  return { label: botName(s, r), lead: [botName(s, r) !== r.name && r.name, uidTag(uid), botHere(s, uid).text].filter(Boolean).join(" · "), pic: () => botFace(s, r),
    tools: () => (botCant(s, uid) ? null : [fmBtn({ label: "Reset to defaults", icon: "undo", run: reset })]) };
}
// what stands out about it
const botNotes = (s, r, c, bots, may) => [
  !c && fmNote({ icon: "info", title: "Not set up yet", text: (may ? "Until you save, only" : "Nobody chose what it may do here yet: only") + " its roles and the channels' AI modes limit it." + (may ? " Below are the defaults." : "") }),
  botTwin(s, r, bots) && fmNote({ tone: "warn", title: "Another bot has the same name", text: `Tell them apart by the id. This one is ${uidTag(r.uid)}.` })].filter(Boolean);
function botRoles(s, r) {
  const l = rolesOf(s.g, r.uid).map((rid) => s.g.roles.get(rid).name);
  return fmRow({ title: "Its roles", desc: "They say what it could do at most, whatever is on here.", value: l.length > 2 ? `${l.length} roles` : l.join(", ") || "None", go: (e) => openProfile(s, r.uid, r.name, e.currentTarget) });
}
// one to think about first (the name of the management ones says it already), what an ability's "?" says, what a command is called
const botRisk = (x) => x.risk && x.group !== BOT_ASKS && plCareful();
const botMore = (x) => plLines(x.risk && mkEl("b", { text: x.risk }), x.more, `${BOT_AT[x.at]} ${BOT_ABL[x.k] ? "On" : "Off"} unless someone changes it.`);
const botCmdName = (x, word, name) => (x.k === "reply" ? "A reply to its message" : x.k === "every" ? "Every message" : x.use(word, name));
const BOT_CMD_MORE = ["What Hive's Claude bot (tools/claude-bot.mjs) answers to; other bot programs may not know them. The slash commands show in the message box wherever they are on: type the word and press Tab.",
  "Left out on purpose: changing issues through the bot (it would do that with its own rights, not yours: use Hive's own /done), direct messages (bots can't use them yet) and /roll (dice come from your own Hive)."];
// the end of its page, for everyone
function botEnd(s, r, c) {
  const uid = r.uid, g = s.g, log = iCan(s, P.VIEW_AUDIT_LOG) ? g.audit.filter((a) => a.k === "bot-config" && a.target === uid) : [], mark = g.botMark.get(uid), self = g.botSelf.has(uid) || !mark;
  return [log.length > 0 && fmMore({ label: "What was changed", desc: `Last on ${fmtDate(log[log.length - 1].at)}`, icon: "history", open: BD.log, toggle: (v) => { BD.log = v; } }, changeRows(s, log, { kind: "bot-config", seen: BD.rows })),
    fmMore({ label: "About it", desc: self ? "It says that it is a bot" : `Marked as a bot by ${nameOf(s, mark)}`, icon: "info" }, fmFacts([
      { label: "Its id in this server", value: uidTag(uid), copy: uid, mono: true }, self && mark && { label: "Also marked as a bot by", value: nameOf(s, mark) }, r.joined && { label: "Here since", value: fmtDate(r.joined) },
      c && { label: "Settings saved", value: `${c.by ? nameOf(s, c.by) : "someone"}, ${fmtDate(c.at)}` }])),
    fmMore({ label: "What these settings can and can't do", icon: "shield" }, fmPoints([
      { icon: "check", title: "Every Hive app checks what a bot does", text: "Against the settings as of the moment it did it. Reactions, edits, issue changes and the like that aren't allowed are ignored. Messages that aren't allowed are folded away (anyone can click Show) and never notify anyone." },
      { icon: "eye", title: "No app can see it read", text: "Reading, opening attachments and which commands it answers are checked by the bot's own tools: Hive's MCP server and the Claude bot refuse, and say why." },
      { icon: "alert", title: "So this is a rule, not encryption", text: "A modified bot program could ignore it. Who can read a channel at all is decided by its AI mode (Channel settings → AI): no bot gets the key of a user-only channel." }]))].filter(Boolean);
}

// ---- its page for someone who can't change it: what to ask it, what it may do, and who can change that
function botLook(s, r, c, cant, bots) {
  const name = botName(s, r), word = botWordFor(s, r.uid), used = BOT_CMD_INFO.filter((x) => x.k !== "every" && (!c || (c.on && c.cmd[x.k].on && c.abl[x.needs]))); // (every: nothing one asks it, it says when the bot speaks by itself)
  const row = (x) => fmRow({ icon: x.ico, title: x.label, badge: botRisk(x), desc: x.desc, more: botMore(x) }), may = c ? BOT_ABL_INFO.filter((x) => c.abl[x.k]) : [], not = c ? BOT_ABL_INFO.filter((x) => !c.abl[x.k]) : [];
  return [fmNote({ icon: "lock", text: cant }), ...botNotes(s, r, c, bots, false),
    c && !c.on && fmNote({ tone: "warn", icon: "moon", title: "Paused", text: "It does nothing here until someone turns it on again. What it posts is folded away." }),
    used.length > 0 && fmGroup({ title: "What you can ask it", more: plLines(BOT_CMD_MORE) }, used.map((x) => fmRow({ icon: x.ico, title: mkEl("span", { class: "bot-use", text: botCmdName(x, word, name) }), desc: plLines(x.desc, c && c.cmd[x.k].ch && `Only in ${botChSay(s, c.cmd[x.k].ch)}.`), more: x.ex(word, name) && ["For example: ", mkEl("code", { text: x.ex(word, name) })] }))),
    may.length > 0 && fmGroup({ title: "What it may do" }, may.map(row)),
    not.length > 0 && fmMore({ label: "What it may not do", icon: "block", badge: String(not.length) }, not.map(row)),
    fmGroup({ title: "How far it goes" }, botRoles(s, r), c && fmRow({ title: "Channels", desc: "Where it may post and answer. User-only channels never: no bot has their key.", value: c.ch ? botChSay(s, c.ch) : "All AI may read" }),
      c && fmRow({ title: "Messages a minute", desc: "At most, in one channel. More are folded away.", value: c.rate }),
      c && botAsks(c) && fmRow({ title: "Changes to the server", desc: c.direct ? "It makes the ones above itself, at once, as far as its own roles allow." : "It can only ask: each one waits in Bot approvals for a person.", value: c.direct ? "Without approval" : "It asks" })),
    ...botEnd(s, r, c)].filter(Boolean);
}

// ---- its page for someone who can
// the channels to pick from: a user-only one never. keep: what is picked now (one I can't see keeps its place); within: the bot is only active in these
function botChans(s, keep, within = null) {
  const all = chanItems(s).map((x) => (chanAi(s, x.value) === "none" ? { ...x, off: "User only: no bot has its key", note: "user only" } : within && !within.includes(x.value) ? { ...x, off: "The bot isn't active there", note: "not active" } : x));
  return [...all, ...(keep || []).filter((id) => s.channels.has(id) && !all.some((x) => x.value === id)).map((value) => ({ value, label: "A channel you can't see", icon: "lock" }))];
}
const botPickChans = (s, title, sub, keep, within) => pickBox({ title, sub, icon: "hash", items: botChans(s, keep, within), many: true, on: (keep || []).filter((id) => s.channels.has(id)), max: s.channels.size > BOT_CH_MAX ? BOT_CH_MAX : 0, ok: "Use these" });
// what it asks to change: a person says yes first, or it goes ahead by itself (bot-config direct)
function botDirect(d, name, touch) {
  return fmPick({ title: "When it wants to change something", value: d.direct ? "1" : "", options: [
    { value: "", label: "It asks first", desc: "Each change waits in Bot approvals for a person with the permission.", icon: "hand" },
    { value: "1", label: "Apply without approval", desc: "It makes the changes itself, at once, as far as its own roles allow.", icon: "alert", badge: plCareful() }],
  more: plLines("Always waits for a person, whatever is chosen here: kicks and bans in a protected server (the server key has to change, which only a person's app can do), who can read a channel (its AI mode), open (not encrypted) channels, edit history, and its own roles or permissions.",
    BOT_AT.app + " As of each change, this choice, the switch above and the bot's own roles must have allowed it."),
  set: async (v) => {
    if (v && !(await confirmBox({ title: `Let ${name} change the server without approval?`, text: "Only for an AI workflow you trust. It starts once you save.", ok: "Turn on", icon: "alert", tone: "danger", extra: () => fmPoints([
      { icon: "user-x", tone: "bad", title: "Nobody checks its changes first", text: "It makes the ones you allow above at once, with its own roles' permissions." },
      { icon: "warn", tone: "bad", title: "It can be wrong, or fooled", text: "A bot that misunderstands a request, or a prompt someone sneaks into a channel it reads, can delete channels, take roles away or kick people." },
      { icon: "history", title: "You can look back", text: "Each change shows in Bot approvals → History and in the audit log." }]) }))) return false;
    d.direct = !!v; touch();
    return true;
  } });
}
function botPage(s, r, bots) {
  const uid = r.uid, key = botKey(s, uid), saved = botCfgOf(s, uid), cant = botCant(s, uid), name = botName(s, r), fid = "bot-" + uid.replace(/[^\w-]/g, "");
  if (cant) return botLook(s, r, saved, cant, bots);
  const old = BD.drafts.get(key), is = () => botClone(saved || botDefaults()), was = old && !old.was ? null : is(), d = old ? botNow(s, uid, old) : is(), word = () => d.word || botWordOf(r.name);
  if (old) BD.drafts.set(key, { d, was }); // (with what others changed since)
  const live = [], paint = () => { for (const f of live) f(); }; // live: the parts that say something about another setting
  const touch = () => { BD.drafts.set(key, { d, was }); paint(); bar.saveCheck(); };
  const found = (el, ...words) => { el.dataset.q = words.join(" ").toLowerCase(); return el; }; // (the box that filters)

  // what it may do, by theme
  const ability = (x) => found(fmSwitch({ id: `${fid}-a-${x.k}`, icon: x.ico, title: x.label, badge: botRisk(x), desc: x.desc, more: botMore(x), on: d.abl[x.k], set: (v) => { d.abl[x.k] = v; touch(); } }), x.label, x.desc);
  const n = baWaits(s, uid), parts = [...new Set(BOT_ABL_INFO.map((x) => x.group))].map((g) => fmGroup({ title: g, desc: g === BOT_ASKS && "What it may ask to change. Each request waits in Bot approvals until a person says yes, unless you choose otherwise below.",
    act: g === BOT_ASKS && n > 0 && { label: n === 1 ? "1 request waits" : `${n} requests wait`, icon: "shield", run: () => srvGo("approvals") } }, BOT_ABL_INFO.filter((x) => x.group === g).map(ability)));
  const how = found(botDirect(d, name, touch), "apply without approval bypass direct management");
  live.push(() => { how.dataset.off = botAsks(d) || d.direct ? "" : "1"; });

  // its commands: on or off, and where. They are called after the command word, so they follow it
  const command = (x) => {
    const c = d.cmd[x.k], tid = kitId(), label = mkEl("span", { class: x.slash || x.k === "mention" ? "bot-use" : "" }), eg = mkEl("code"), need = mkEl("span", { class: "pl-line bot-need", hidden: true });
    const where = mkEl("span", {}, fmLive((again) => fmDrop({ cls: c.ch ? "some" : "", label: `Where ${botCmdName(x, word(), name)} works`, value: c.ch ? "now" : "", options: [["", "Everywhere"], c.ch && ["now", botChSay(s, c.ch)], ["pick", c.ch ? "Other channels…" : "Some channels…"]].filter(Boolean),
      set: async (v) => {
        const to = v ? await botPickChans(s, "Where does it work?", botCmdName(x, word(), name), c.ch, d.ch) : null;
        if (v && !to) return false;
        c.ch = to; touch(); setTimeout(again, 0);
        return true;
      } })));
    const row = fmSwitch({ id: `${fid}-c-${x.k}`, tid, icon: x.ico, title: label, desc: [x.desc, need], more: x.more || (x.ex(word(), name) && ["For example: ", eg]), on: c.on, ctl: where, cls: "bot-cmd", set: (v) => { c.on = v; touch(); } });
    row.querySelector("[role=switch]").setAttribute("aria-labelledby", tid); // (the first control in the row is the drop-down, and that got it)
    live.push(() => {
      const lacks = x.needs !== "post" && !d.abl[x.needs] && BOT_ABL_INFO.find((y) => y.k === x.needs);
      label.textContent = botCmdName(x, word(), name); eg.textContent = x.ex(word(), name); where.hidden = !c.on;
      need.hidden = !lacks || !c.on; need.textContent = lacks ? `Needs "${lacks.label}", which is off above: it will say it can't.` : "";
    });
    return found(row, "/" + x.k, botCmdName(x, word(), name), x.desc);
  };
  const wordOf = (v) => v.trim().toLowerCase().replace(/^\//, "");
  const wordNo = (v) => { v = wordOf(v); return !v ? "" : !BOT_WORD_RE.test(v) ? "2 to 16 letters and digits, starting with a letter" : SLASH.some((c) => c.c === v) ? `/${v} is one of Hive's own commands` : ""; };
  const wordIn = found(fmField({ id: fid + "-word", label: "Command word", before: "/", max: 17, value: d.word || "", placeholder: botWordOf(r.name), spellcheck: false, check: wordNo, hint: `What people type before its commands. Leave it empty for /${botWordOf(r.name)}, from its name.`,
    input: (v, f) => { const no = wordNo(v); f.err(no); if (!no) { d.word = wordOf(v) || null; touch(); } } }), "command word slash");
  const same = found(fmNote({ tone: "warn", text: " " }), "command word slash");
  live.push(() => { same.dataset.off = bots.some((b) => b.uid !== uid && botWordFor(s, b.uid) === word()) ? "" : "1"; same.querySelector(".fm-text > span").textContent = `Another bot here also uses /${word()}: give one of them its own command word, or both answer.`; });
  parts.push(how, fmGroup({ title: "Commands people can use", more: plLines(BOT_CMD_MORE) }, BOT_CMD_INFO.map(command), wordIn), same);

  // where, and how much
  const places = fmLive((again) => found(fmRow({ icon: "hash", title: "Channels", desc: "Where it may post and answer. User-only channels never: no bot has their key.", cls: "wide",
    ctl: fmDrop({ label: "Channels", value: d.ch ? "some" : "", options: [["", "Every channel AI may read"], ["some", "Only some channels"]], set: async (v) => {
      const to = v ? await botPickChans(s, `Where is ${name} active?`, "A new channel is not in it by itself.", null) : null;
      if (v && !to) return false;
      d.ch = to; touch(); setTimeout(again, 0);
      return true;
    } }),
    sub: d.ch ? fmChoose({ label: "Channels it is active in", many: true, value: d.ch.filter((id) => s.channels.has(id)), items: () => botChans(s, d.ch), max: BOT_CH_MAX, add: "Add a channel", set: (v) => { d.ch = v; touch(); } }) : undefined }), "channels where active"));
  parts.push(fmGroup({ title: "Where and how much" }, places,
    found(fmSlider({ id: fid + "-rate", icon: "slow", title: "Messages a minute", desc: "At most, in one channel. More are folded away.", min: 1, max: BOT_RATE_MAX, value: d.rate, def: BOT_RATE, set: (v) => { d.rate = v; touch(); } }), "rate limit messages per minute")));

  // the box that filters: rows that don't fit go, and a card without rows
  if (BD.of !== key) { BD.of = key; BD.q = ""; }
  const none = lsEmpty({ small: true, icon: "search", title: "Nothing found", text: "Try another word." });
  const filter = () => {
    const q = BD.q.trim().toLowerCase(), hide = (x) => (x.hidden = !!x.dataset.off || (!!q && !x.dataset.q.includes(q)));
    for (const p of parts) if (p.dataset.q) hide(p); else { const rows = [...p.querySelectorAll("[data-q]")]; rows.forEach(hide); p.hidden = !rows.some((x) => !x.hidden); }
    none.hidden = parts.some((p) => !p.hidden);
  };
  live.push(filter);

  // saved together. Active is on its own: a draft never turns it on or off
  const now = () => botNow(s, uid, { d, was }), cfg = () => botCfgOf(s, uid);
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "bot-save-" + uid });
  save.onclick = () => withFeedback(save, async () => {
    if (!wordIn.ok()) throw new Error("the command word can't be used");
    if (cfg() && botSame(now(), cfg())) return "No change";
    await sendGov(s, botEvent(uid, now()));
    BD.drafts.delete(key);
    setTimeout(() => botAgain(s), 50);
    return "Saved";
  }, { busy: "Saving…", fail: "Not saved" });
  const bar = saveBar(save, { holds: () => BD.drafts.has(key), dirty: () => (!cfg() ? "Not saved yet" : !botSame(now(), cfg()) && "Unsaved changes"), discard: saved && (() => { BD.drafts.delete(key); fbReset(save.dataset.fb); botAgain(s); }) });
  paint();
  return [...botNotes(s, r, saved, bots, true),
    frameLive(() => { const on = !cfg() || cfg().on; return fmGroup({}, fmSwitch({ id: fid + "-on", title: "Active", on, desc: on ? "Off pauses it for everyone here, at once. What you choose below stays as it is." : "Paused: it does nothing here. What it posts is folded away.", set: (v) => botActive(s, uid, v) }), botRoles(s, r)); }),
    lsBar(lsFind({ label: "Find an ability or a command", value: BD.q, input: (v) => { BD.q = v; filter(); } })), ...parts, none, ...botEnd(s, r, saved), bar];
}
