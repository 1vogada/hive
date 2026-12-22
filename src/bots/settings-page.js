import { isBotIn, P } from "../shared/governance.js";
import { BOT_ABL, BOT_RATE_MAX, BOT_WORD_RE, botCfgWhy, botWordOf } from "../shared/bots.js";
import { store, toast } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { refusalText, saveBar, sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { fmtDate, memberAvatar, renderServerSettings, SD, srvCard, uidTag } from "../server/settings-dialog.js";
import { aiBots, chanAi } from "../server/ai-modes.js";
import {
  BOT_ABL_INFO, BOT_AT, BOT_CMD_INFO, botCfgOf, botClone, botDefaults, botEvent, botSame, botSummary, botWordFor,
} from "./settings.js";
import { srvName } from "../people/profiles.js";
import { confirmBox } from "../ui/dialogs.js";
import { SLASH } from "../composer/slash.js";

// --- Server settings → Bots
export const BD = { drafts: new Map(), q: "" }; // drafts: "<server id>|<uid>" -> unsaved settings (kept over redraws until Save)
export function srvBots(s, el) {
  const bots = aiBots(s), mayAny = iCan(s, P.MANAGE_SERVER) && !isBotIn(s.g, s.me);
  const search = bots.length ? mkEl("input", { type: "search", class: "bot-search", placeholder: "Filter abilities and commands…", "aria-label": "Filter abilities and commands", value: BD.q }) : null;
  if (search) search.oninput = () => { BD.q = search.value; botFilter(el); };
  el.append(srvCard(null,
    mkEl("p", { class: "muted", text: "Bots are members that are AI programs: they say so themselves (like Claude) or an admin marked them. Choose, per bot, what it may do in this server and which of its commands people can use. Until a bot's settings are saved, only its roles and the channels' AI modes limit it." }),
    !mayAny && mkEl("p", { class: "muted", text: "You need Manage server to change these. You can still see what each bot may do." }),
    search));
  if (!bots.length) {
    el.append(srvCard(null, mkEl("p", { class: "muted", text: "No bots here yet. A bot shows up here once it joins (Claude's MCP server says it's a bot) or someone marks a member as one (right-click them → Mark as bot)." })));
    return;
  }
  for (const r of bots) el.append(botCard(s, r, bots));
  el.append(srvCard("How this is enforced",
    mkEl("p", { class: "muted small", text: "Every Hive app checks what a bot does against these settings as of the moment it did it: reactions, edits, issue changes and the like that aren't allowed are ignored, and messages that aren't allowed are folded away (anyone can click Show) and never notify anyone." }),
    mkEl("p", { class: "muted small", text: "Reading, opening attachments and which commands it answers can't be seen by any app: Hive's MCP server and the Claude bot check those themselves and refuse with the reason. A modified bot program could ignore them, so this is a rule, not encryption. Who can read a channel at all is decided by its AI mode (Channel settings → AI): no bot gets the key of a user-only channel." })));
  botFilter(el);
}
function botFilter(el) {
  const q = BD.q.trim().toLowerCase();
  for (const row of el.querySelectorAll(".bot-row")) row.hidden = !!q && !row.dataset.q.includes(q);
  for (const sec of el.querySelectorAll(".bot-sec")) sec.hidden = !!q && ![...sec.querySelectorAll(".bot-row")].some((r) => !r.hidden);
  for (const card of el.querySelectorAll(".bot-card")) {
    const none = !!q && ![...card.querySelectorAll(".bot-row")].some((r) => !r.hidden);
    card.classList.toggle("bot-nomatch", none);
    if (card.botFold) card.botFold(!!q && !none); // a filter opens the cards that match, without remembering it
  }
}
// folded bot cards: "server id|uid" of the ones opened by hand in this browser (hive-bot-open) and of the ones
// folded by hand (hive-bot-shut); a card nobody touched is open when it's the only bot, else folded
const BOT_OPEN = "hive-bot-open", BOT_SHUT = "hive-bot-shut";
function botOpenOf(key, only) {
  if (store.json(BOT_OPEN, []).includes(key)) return true;
  if (store.json(BOT_SHUT, []).includes(key)) return false;
  return only;
}
function botOpenSet(key, open) {
  for (const [k, want] of [[BOT_OPEN, open], [BOT_SHUT, !open]]) {
    const l = store.json(k, []).filter((x) => x !== key);
    if (want) l.push(key);
    store.set(k, JSON.stringify(l.slice(-200)));
  }
}
function botCard(s, r, bots) {
  const g = s.g, uid = r.uid, key = s.id + "|" + uid, saved = botCfgOf(s, uid);
  const why = botCfgWhy(g, s.me, { uid, on: true, abilities: {}, commands: {}, rate: 1 }), may = !why;
  const d = BD.drafts.get(key) || botClone(saved || botDefaults());
  const name = srvName(s, uid, r.name), fid = "bot-" + uid.replace(/[^\w-]/g, "");
  const twin = bots.some((b) => b.uid !== uid && srvName(s, b.uid, b.name).toLowerCase() === name.toLowerCase());
  const touch = () => { BD.drafts.set(key, d); paint(); };
  const word = () => d.word || botWordOf(r.name);
  const sameWord = () => bots.some((b) => b.uid !== uid && botWordFor(s, b.uid) === word());
  const chans = s.chOrder.filter((id) => s.channels.has(id));
  const chName = (id) => "#" + s.channels.get(id).name;

  // a row: icon, name, one line, a switch; "Details" opens the example / how it's enforced / the risk
  const row = ({ id, ico, label, desc, on, set, risk, more = [], q = "", extra = null }) => {
    const sw = mkEl("input", { type: "checkbox", id, class: "us-switch", role: "switch", disabled: !may, "aria-describedby": id + "-d" });
    sw.checked = on;
    sw.onchange = () => { set(sw.checked); touch(); };
    const det = more.filter(Boolean);
    return mkEl("div", { class: "bot-row", "data-q": (label + " " + desc + " " + q).toLowerCase() },
      mkEl("span", { class: "bot-row-ico", ico }),
      mkEl("div", { class: "bot-row-text" },
        mkEl("label", { class: "bot-row-title", for: id }, mkEl("span", { text: label }), risk && mkEl("span", { class: "us-pill bad", text: "risky" })),
        mkEl("p", { class: "us-desc", id: id + "-d", text: desc }), extra,
        det.length > 0 && mkEl("details", { class: "bot-more" }, mkEl("summary", { text: "Details" }), ...det)),
      sw);
  };
  // channels: "every channel AI may read" or a list
  const chPick = (idp, cur, set, allText) => {
    const box = mkEl("div", { class: "bot-ch" }), list = mkEl("div", { class: "bot-ch-list" });
    const name = "bch" + idp;
    const radio = (v, text) => { const i = mkEl("input", { type: "radio", name, value: v, disabled: !may }); i.checked = (v === "all") === !cur(); i.onchange = () => { set(v === "all" ? null : chans.filter((id) => chanAi(s, id) !== "none" && (!d.ch || d.ch.includes(id) || idp === "main")).slice(0, 200)); draw(); touch(); }; return mkEl("label", { class: "check" }, i, mkEl("span", { text })); };
    const draw = () => {
      list.textContent = "";
      list.hidden = !cur();
      if (!cur()) return;
      for (const id of chans) {
        const mode = chanAi(s, id), shut = mode === "none", outside = idp !== "main" && d.ch && !d.ch.includes(id);
        const c = mkEl("input", { type: "checkbox", disabled: !may || shut || outside });
        c.checked = !shut && cur().includes(id);
        c.onchange = () => { const l = new Set(cur() || []); if (c.checked) l.add(id); else l.delete(id); set([...l].filter((x) => chans.includes(x))); touch(); };
        list.append(mkEl("label", { class: "check bot-ch-item" + (shut || outside ? " off" : "") }, c, mkEl("span", { text: chName(id) }),
          shut ? mkEl("small", { class: "muted", ico: "shield", text: "user only: no bot" }) : outside ? mkEl("small", { class: "muted", text: "bot not active here" }) : null));
      }
    };
    box.append(mkEl("div", { class: "bot-ch-mode", role: "radiogroup", "aria-label": "Where" }, radio("all", allText), radio("some", "Only these channels:")), list);
    draw();
    return box;
  };

  // --- head: who, state, the master switch, the summary line
  const pill = mkEl("span", { class: "us-pill" }), status = mkEl("p", { class: "muted small bot-status" }), preview = mkEl("p", { class: "bot-preview" });
  const master = mkEl("input", { type: "checkbox", id: fid + "-on", class: "us-switch", role: "switch", disabled: !may, "aria-describedby": fid + "-pv" });
  master.checked = d.on;
  master.onchange = () => { d.on = master.checked; touch(); };
  preview.id = fid + "-pv";
  const head = mkEl("div", { class: "bot-head" },
    memberAvatar(name, uid, "avatar sm", s),
    mkEl("div", { class: "bot-who" },
      mkEl("div", { class: "bot-name" }, mkEl("b", { text: name }), mkEl("span", { class: "tag bot-tag", text: "BOT" }), mkEl("span", { class: "muted small bot-uid", text: uidTag(uid), title: "Its id in this server: " + uid }), pill,
        twin && mkEl("span", { class: "us-pill warn", text: "same name as another bot", title: "Two bots with this name: tell them apart by the #id" })),
      status),
    mkEl("label", { class: "spl-on bot-master", for: master.id }, master, mkEl("span", { text: "Active" })),
    mkEl("button", { type: "button", class: "icon-btn bot-fold", id: fid + "-fold", "aria-controls": fid + "-body" }, mkEl("span", { class: "caret", "aria-hidden": "true", text: "▾" })));

  // --- abilities, by group
  const groups = [...new Set(BOT_ABL_INFO.map((x) => x.group))];
  const abl = mkEl("div", { class: "bot-sec" }, mkEl("h4", { class: "spl-h4", text: "What it may do" }));
  for (const gname of groups) {
    const list = mkEl("div", { class: "bot-list", role: "group", "aria-label": gname });
    for (const x of BOT_ABL_INFO.filter((y) => y.group === gname)) list.append(row({ id: `${fid}-a-${x.k}`, ico: x.ico, label: x.label, desc: x.desc, on: d.abl[x.k], set: (v) => (d.abl[x.k] = v), risk: !!x.risk,
      more: [x.more && mkEl("p", { class: "muted small", text: x.more }), x.risk && mkEl("p", { class: "muted small bot-risk", itext: "⚠ " + x.risk }), mkEl("p", { class: "muted small", text: BOT_AT[x.at] }),
        mkEl("p", { class: "muted small", text: `Default: ${BOT_ABL[x.k] ? "on" : "off"}.` })] }));
    if (gname === "Management (risky)") list.append(botDirectRow(s, d, fid, may, touch, name)); // (bot approvals)
    abl.append(mkEl("div", { class: "bot-group" + (gname === "Management (risky)" ? " bot-mgmt" : ""), "aria-label": gname }, mkEl("div", { class: "bot-group-h", text: gname }), list));
  }

  // --- commands (the Claude bot's)
  const cmds = mkEl("div", { class: "bot-sec" }, mkEl("h4", { class: "spl-h4", text: "Commands people can use" }),
    mkEl("p", { class: "muted small", text: `What Hive's Claude bot (tools/claude-bot.mjs) answers to. The slash commands show up in the message box (type /${word()} and press Tab) wherever they're on. Other bot programs may not know them.` }));
  const needNotes = [];
  const clist = mkEl("div", { class: "bot-list" });
  for (const x of BOT_CMD_INFO) {
    const need = mkEl("p", { class: "bot-need", hidden: true }), usage = mkEl("code", { class: "bot-use" });
    const title = () => (x.k === "mention" ? "@mention" : x.k === "reply" ? "Replies" : x.k === "every" ? "Every message" : `/${word()} ${x.k}`);
    needNotes.push(() => {
      usage.textContent = x.use(word(), name);
      usage.hidden = !usage.textContent;
      const tl = clist.querySelector(`label[for="${fid}-c-${x.k}"] > span`);
      if (tl) tl.textContent = title();
      const n = x.needs !== "post" && !d.abl[x.needs] ? BOT_ABL_INFO.find((y) => y.k === x.needs) : null;
      need.hidden = !n || !d.cmd[x.k].on;
      need.textContent = n ? `Needs "${n.label}" (off above): it will say it can't.` : "";
    });
    const ex = x.ex(word(), name);
    clist.append(row({ id: `${fid}-c-${x.k}`, ico: x.ico, label: title(), desc: x.desc, on: d.cmd[x.k].on,
      set: (v) => (d.cmd[x.k].on = v), q: x.k, extra: mkEl("div", { class: "bot-use-line" }, usage, need),
      more: [ex && mkEl("p", { class: "muted small" }, "Example: ", mkEl("code", { text: ex })),
        mkEl("div", { class: "bot-ch-cmd" }, mkEl("p", { class: "muted small", text: "Where:" }), chPick(x.k, () => d.cmd[x.k].ch, (v) => (d.cmd[x.k].ch = v), "Every channel the bot is active in"))] }));
  }
  cmds.append(clist,
    mkEl("p", { class: "muted small", text: "Left out on purpose: /done or other issue changes through the bot (it would act with the bot's rights, not yours: use Hive's own /done), direct messages (bots can't use DMs yet) and /roll (dice come from your own Hive)." }));

  // --- where, how much, which word
  const rate = mkEl("input", { type: "number", min: 1, max: BOT_RATE_MAX, step: 1, value: d.rate, id: fid + "-rate", class: "bot-num", disabled: !may });
  rate.oninput = () => { const n = Math.round(Number(rate.value)); if (n >= 1 && n <= BOT_RATE_MAX) { d.rate = n; touch(); } };
  const wordIn = mkEl("input", { type: "text", id: fid + "-word", class: "bot-word", maxlength: 16, placeholder: botWordOf(r.name), value: d.word || "", disabled: !may, spellcheck: "false", autocomplete: "off" });
  const wordErr = mkEl("p", { class: "bot-need", role: "alert", hidden: true });
  wordIn.oninput = () => {
    const v = wordIn.value.trim().toLowerCase().replace(/^\//, "");
    const bad = v && (!BOT_WORD_RE.test(v) ? "2–16 letters and digits, starting with a letter" : SLASH.some((c) => c.c === v) ? `/${v} is one of Hive's own commands` : "");
    wordErr.hidden = !bad; wordErr.textContent = bad || "";
    if (!bad) { d.word = v || null; touch(); }
  };
  const where = mkEl("div", { class: "bot-sec" }, mkEl("h4", { class: "spl-h4", text: "Where and how much" }),
    mkEl("div", { class: "bot-row bot-row-plain", "data-q": "channels where active" }, mkEl("span", { class: "bot-row-ico", ico: "hash" }),
      mkEl("div", { class: "bot-row-text" }, mkEl("div", { class: "bot-row-title", text: "Channels" }),
        mkEl("p", { class: "us-desc", text: "Where it may post and answer. User-only channels never: no bot has their key." }),
        chPick("main", () => d.ch, (v) => (d.ch = v), "Every channel AI may read (AI + users and open ones)"))),
    mkEl("div", { class: "bot-row bot-row-plain", "data-q": "rate limit messages per minute" }, mkEl("span", { class: "bot-row-ico", ico: "slow" }),
      mkEl("div", { class: "bot-row-text" }, mkEl("label", { class: "bot-row-title", for: rate.id, text: "Rate limit" }),
        mkEl("p", { class: "us-desc", text: "At most this many of its messages a minute in one channel; more are folded away." })),
      mkEl("span", { class: "bot-num-wrap" }, rate, mkEl("span", { class: "muted small", text: "/ min" }))),
    mkEl("div", { class: "bot-row bot-row-plain", "data-q": "command word slash" }, mkEl("span", { class: "bot-row-ico", ico: "keyboard" }),
      mkEl("div", { class: "bot-row-text" }, mkEl("label", { class: "bot-row-title", for: wordIn.id, text: "Command word" }),
        mkEl("p", { class: "us-desc", text: `What people type before its commands: /${botWordOf(r.name)} unless you choose another (useful when two bots share a name). The bot program picks it up from here.` }), wordErr),
      mkEl("span", { class: "bot-num-wrap" }, mkEl("span", { class: "muted", text: "/" }), wordIn)));

  // --- save / reset / state
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "bot-save-" + uid, hidden: !may });
  const reset = mkEl("button", { type: "button", text: "Reset to defaults", hidden: !may });
  reset.onclick = () => { const def = botDefaults(); Object.assign(d, def); BD.drafts.set(key, d); renderServerSettings(); toast(`Defaults put back for ${name}: press Save to keep them.`); };
  save.onclick = () => withFeedback(save, async () => {
    if (saved && botSame(d, saved)) return "No change";
    if (d.word && SLASH.some((c) => c.c === d.word)) throw new Error(`/${d.word} is one of Hive's own commands`);
    await sendGov(s, botEvent(uid, d));
    BD.drafts.delete(key);
    setTimeout(() => { if (SD.s === s && SD.tab === "bots") renderServerSettings(); }, 50);
    return d.on ? (saved && !saved.on ? "Resumed" : "Saved") : "Paused";
  }, { busy: "Saving…", fail: "Not saved" });
  const log = iCan(s, P.VIEW_AUDIT_LOG) ? g.audit.filter((a) => a.k === "bot-config" && a.target === uid).slice(-10).reverse() : [];

  const body = mkEl("div", { class: "bot-body", id: fid + "-body" },
    !may && mkEl("p", { class: "muted small", text: why === "missing Manage server" ? "You need Manage server to change this bot." : why === "member isn't below them" ? "This bot's role is at or above yours: only someone above it can change its settings." : why === "bots can't change bot settings" ? "Bots can't change bot settings." : "You can't change this bot: " + refusalText(why) + "." }),
    sameWord() ? mkEl("p", { class: "pl-warn bot-warn", text: "" }) : null,
    abl, cmds, where,
    log.length > 0 && mkEl("details", { class: "bot-log" }, mkEl("summary", { text: `Changes (${log.length})` }),
      mkEl("ul", { class: "spl-log" }, ...log.map((a) => mkEl("li", { text: `${a.actor ? nameOf(s, a.actor) : a.n} ${a.desc} · ${fmtDate(a.at)}` })))),
    may && saveBar(save, { before: reset, cls: "bot-foot", holds: () => BD.drafts.has(key), dirty: () => (!saved ? "Not saved yet" : !botSame(d, saved) && "Unsaved changes"), // (save bar)
      discard: saved && (() => { BD.drafts.delete(key); fbReset(save.dataset.fb); renderServerSettings(); }) }));
  const card = mkEl("div", { class: "srv-card bot-card" + (d.on ? "" : " bot-paused") }, head, preview, body);
  const warn = card.querySelector(".bot-warn");

  // --- folding: the ▾ button or a click on the head (not on its switch); unsaved changes keep it open
  const fold = head.querySelector(".bot-fold");
  let open = BD.drafts.has(key) || botOpenOf(key, bots.length === 1);
  const showOpen = (o) => {
    body.hidden = !o;
    card.classList.toggle("bot-folded", !o);
    fold.setAttribute("aria-expanded", o ? "true" : "false");
    fold.setAttribute("aria-label", (o ? "Fold " : "Open ") + name + "'s settings");
    fold.title = o ? "Fold" : "Open the settings";
  };
  const toggle = () => { open = !open; botOpenSet(key, open); showOpen(open); };
  fold.onclick = (e) => { e.stopPropagation(); toggle(); };
  head.onclick = (e) => { if (!e.target.closest("label, input, button, a")) toggle(); };
  preview.onclick = () => { if (!open) toggle(); };
  card.botFold = (byFilter) => showOpen(open || byFilter);
  showOpen(open);

  function paint() {
    pill.className = "us-pill " + (!saved ? "" : saved.on ? "ok" : "warn");
    pill.textContent = !saved ? "Not set up" : saved.on ? "Active" : "Paused";
    status.textContent = saved ? `Settings saved by ${saved.by ? nameOf(s, saved.by) : "someone"} · ${fmtDate(saved.at)}` : "Not set up yet: until you save, only its roles and the AI modes limit it.";
    preview.textContent = botSummary(d, word(), name, s);
    card.classList.toggle("bot-paused", !d.on);
    const bar = card.querySelector(".save-bar");
    if (bar) bar.saveCheck();
    for (const f of needNotes) f();
    if (warn) warn.textContent = `Another bot here also uses /${word()}: give one of them its own command word, or both answer.`;
  }
  paint();
  return card;
}
// "Apply without approval" (bot-config direct): off by default; turning it on asks first, with the warning
function botDirectRow(s, d, fid, may, touch, name) {
  const id = fid + "-direct", sw = mkEl("input", { type: "checkbox", id, class: "us-switch", role: "switch", disabled: !may, "aria-describedby": id + "-d" });
  sw.checked = !!d.direct;
  sw.onchange = async () => {
    if (sw.checked && !(await confirmBox({ title: `Let ${name} change the server without approval?`, ok: "Turn on",
      text: `From now on ${name} applies the management changes it may ask for (the switches above) at once, with its own roles' permissions, without anyone approving them. Only turn this on for an AI workflow you trust; it shows in Bot approvals → History and the audit log.` }))) { sw.checked = false; return; }
    d.direct = sw.checked; touch();
  };
  return mkEl("div", { class: "bot-row bot-direct", "data-q": "apply without approval bypass direct management" },
    mkEl("span", { class: "bot-row-ico", ico: "alert" }),
    mkEl("div", { class: "bot-row-text" },
      mkEl("label", { class: "bot-row-title", for: id }, mkEl("span", { text: "Apply without approval" }), mkEl("span", { class: "us-pill bad", text: "risky" })),
      mkEl("p", { class: "us-desc", id: id + "-d", text: "Off (default): every change this bot asks for waits in Server settings → Bot approvals. On: it makes them itself, at once, as far as its own roles allow." }),
      mkEl("details", { class: "bot-more" }, mkEl("summary", { text: "Details" }),
        mkEl("p", { class: "muted small bot-risk", itext: "⚠ Nobody checks its changes before they happen. A bot that misunderstands a request, or a prompt someone sneaks into a channel it reads, can delete channels, take roles away or kick people." }),
        mkEl("p", { class: "muted small", text: "Always waits for a person, even when this is on: kicks and bans in a protected server (the server key has to change, which only a person's app can do), changing who can read a channel (its AI mode), open (not encrypted) channels, and its own roles or permissions." }),
        mkEl("p", { class: "muted small", text: BOT_AT.app + " Every app checks, as of each change, that this switch, the ability above and the bot's own roles allowed it." }),
        mkEl("p", { class: "muted small", text: "Default: off." }))),
    sw);
}
