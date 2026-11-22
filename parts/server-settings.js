// Hive, lazy part "server-settings": server and channel settings.
// Code moved from app.js as it was; app.js loads this file the first time it is needed (hiveLoad, app.js
// "lazy parts"). The names in H come from app.js (partScope there); what the part returns, app.js calls through its
// stubs. Check after a change: node tools/parts.test.mjs (it also updates the id below with --fix).
hivePart("server-settings", "6fa9e78305", (H) => {
"use strict";
const {
  AI_INFO, aiBots, ARCH_STEPS, archLabel, ask, baAll, baApprove, baDecideWhy, baDryAll, baNow, baReject, baSteps,
  BD, BOT_ABL, BOT_ABL_INFO, BOT_AT, BOT_CMD_INFO, BOT_MGMT, BOT_RATE_MAX, BOT_WORD_RE, botCfgOf, botCfgWhy,
  botClone, botDefaults, botEvent, botSame, botSummary, botWordFor, botWordOf, canManageServer, canon, canSee,
  CEMO_GIF_MAX, CEMO_MAX, CEMO_NAME, CEMO_PX, CEMO_TYPES, cemoImg, cemoList, cemoName, CH_TYPES, chanAi,
  channelSlug, chanOf, chanPrivate, chOverviewIssues, ckNote, ckSoon, claimable, claimFlow, claimOpensAt, clean,
  clearChannelFlow, CLOCK, colorFor, confirmBox, copy, copyInvite, cropImage, CS, deleteServerFlow, DEMO, DIS,
  dispName, EH_WARN, ehConfirm, encCard, fbReset, fmtDate, fmtSlow, fmtTtl, fmtWhen, grantJoin, iCan, ICON_EMOJI,
  iconGlyph, iconName, imgPicker, initials, inviteLink, invQrNote, invTerms, isBotIn, isCreator, isOwner, joinWhy,
  locked, mayClaim, mayClear, mayEmoji, memberActions, memberAvatar, mkEl, modeText, nameOf, nickScope, oneEmoji,
  openInviteDialog, openJoins, openWelcome, OW_INFO, P, paintImg, PERM_INFO, permsIn, postRoleCard, PROP_TTL,
  propSelfWhy, propState, protCard, qrDialog, quietError, rand, RECEIPTS, receiptsMode, refreshServerSettings,
  refusalText, renderChannelSettings, renderServerSettings, revokeInvite, roleChip, roleColor, rolePos, rolesOf,
  rosterAll, rpDraft, rpEditList, rpLive, rpPostDialog, S, safetyNumber, saveAccess, saveBar, SD, SELF_SAFE,
  sendGov, serverRpc, setMemberRole, setOverride, showInviteQr, SLASH, SLOW_STEPS, srvCard, store, toast, topPos,
  transferFlow, ttlMenuSteps, uidTag, uploadImage, usId, VO, VO_DEF, VO_GRACE, VO_MAX, VO_MAX_DEMO, withFeedback,
  withWrite,
} = H;

// Settings → Welcome: on/off, the rules, which roles people can pick themselves
function srvWelcome(s, el) {
  const g = s.g, w = g.welcome, manage = iCan(s, P.MANAGE_SERVER), owner = isOwner(s), top = topPos(g, s.me);
  const on = mkEl("input", { type: "checkbox", checked: w.on, disabled: !manage });
  const rules = mkEl("textarea", { rows: 8, maxLength: 2000, disabled: !manage, placeholder: "1. Be kind.\n2. No spam.", "aria-label": "Rules" });
  rules.value = w.rules;
  const picked = new Set(w.roles);
  const list = mkEl("div", { class: "perm-list" });
  for (const rid of g.roleOrder) {
    const r = g.roles.get(rid), safe = !(r.perms & ~SELF_SAFE), mayPick = manage && safe && (owner || rolePos(g, rid) < top);
    const cb = mkEl("input", { type: "checkbox", checked: picked.has(rid), disabled: !mayPick, onchange: () => { if (cb.checked) picked.add(rid); else picked.delete(rid); } });
    list.append(mkEl("label", { class: "perm" }, mkEl("span", {}, mkEl("b", {}, mkEl("i", { class: "dot", style: `display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;background:${r.color || "var(--muted)"}` }), r.name),
      mkEl("small", { class: "muted", text: safe ? "" : "Has permissions beyond sending, reacting, attaching and inviting, so it can't be self-assignable." })), cb));
  }
  if (!g.roleOrder.length) list.append(mkEl("p", { class: "muted", text: "No roles yet. Make some in Roles first." }));
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", disabled: !manage, "data-fb": "welcome-save", onclick: async () => {
    const ev = { k: "welcome", on: on.checked, rules: rules.value.trim().slice(0, 2000), roles: g.roleOrder.filter((rid) => picked.has(rid)) };
    if (await withFeedback(save, () => sendGov(s, ev), { done: "Saved", fail: "Not saved" })) renderServerSettings();
  } });
  el.append(
    srvCard("Welcome screen", mkEl("label", { class: "check" }, on, mkEl("span", { text: "Show new members a welcome screen with the rules. They accept the rules before they can chat." })),
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Rules" }), rules),
      mkEl("p", { class: "muted small", text: "Kept by up-to-date Hive apps: someone on an old version, or a modified one, can still post without accepting." })),
    srvCard("Self-assignable roles", mkEl("p", { class: "muted", text: "Set them up in Roles: open a role and tick “Members can pick this role themselves”, in a group (pick any or pick one). Members pick them on this welcome screen, from the server menu and on role picker messages." }),
      mkEl("button", { type: "button", class: "ghost", text: "Open Roles", onclick: () => { SD.tab = "roles"; renderServerSettings(); } }),
      w.roles.length ? mkEl("details", {}, mkEl("summary", { text: "Older list (welcome screen only)" }), mkEl("p", { class: "muted small", text: "Roles ticked here count as one more group, “Roles”, while the welcome screen is on." }), list) : null), // (role picker)
    manage ? saveBar(save, { before: mkEl("button", { type: "button", class: "ghost", text: "Preview", onclick: () => openWelcome(s) }), discard: () => renderServerSettings() })
      : mkEl("p", { class: "muted", text: "You need Manage server to change these." }));
}

const selfSafeNames = () => PERM_INFO.filter(([k]) => SELF_SAFE & P[k]).map(([, n]) => n).join(", ");
// what makes a role unpickable ("" when it's pick-safe), for the editor (perms: the draft's)
function rpUnsafeWhy(s, rid, perms) {
  const extra = PERM_INFO.filter(([k]) => perms & ~SELF_SAFE & P[k]).map(([, n]) => n);
  if (extra.length) return `It has ${extra.slice(0, 3).join(", ")}${extra.length > 3 ? "…" : ""}: only roles with nothing beyond ${selfSafeNames()} can be self-assignable.`;
  for (const [id, c] of s.g.chans) { const o = c.ow && c.ow.r.get(rid); if (o && (o[0] & ~SELF_SAFE)) return `A channel override in #${(s.channels.get(id) || {}).name || "a channel"} gives it more than ${selfSafeNames()}, so it can't be self-assignable.`; }
  return "";
}
function rpEditorSection(s, d, editable) {
  const g = s.g, rid = d.id;
  if (!d.pk) d.pk = rpDraft(g, rid);
  const pk = d.pk, legacy = g.welcome.on && g.welcome.roles.includes(rid) && !(g.pick || []).some((x) => x.roles.includes(rid));
  const unsafe = rpUnsafeWhy(s, rid, d.perms);
  const names = [...new Set((g.pick || []).map((x) => x.name))];
  const dl = mkEl("datalist", { id: "rpGroupNames" }, names.map((n) => mkEl("option", { value: n })));
  const off = () => !editable || !pk.on || !!unsafe;
  const mode = mkEl("select", { "aria-label": "Group mode", disabled: off(), onchange: () => { pk.one = mode.value === "one"; } },
    mkEl("option", { value: "any", text: "pick any of them" }), mkEl("option", { value: "one", text: "pick one of them" }));
  mode.value = pk.one ? "one" : "any";
  const grp = mkEl("input", { value: pk.group, maxLength: 40, placeholder: "Roles", "aria-label": "Group", disabled: off(),
    oninput: () => { pk.group = grp.value; const x = (g.pick || []).find((y) => y.name.toLowerCase() === clean(grp.value, 40).toLowerCase()); if (x) { pk.one = x.one; mode.value = x.one ? "one" : "any"; } } });
  grp.setAttribute("list", "rpGroupNames");
  const on = mkEl("input", { type: "checkbox", checked: (pk.on || legacy) && !unsafe, disabled: !editable || !!unsafe || legacy,
    onchange: () => { pk.on = on.checked; grp.disabled = mode.disabled = off(); } });
  return mkEl("div", { class: "rp-edit" }, mkEl("h4", { itext: "🏷 Self-assignable" }),
    mkEl("label", { class: "check" }, on, mkEl("span", { text: "Members can pick this role themselves" })),
    unsafe ? mkEl("p", { class: "small warn-text", text: unsafe + (pk.on ? " Saving takes it out of the role picker." : "") }) : null,
    legacy ? mkEl("p", { class: "muted small", text: "Picked on the welcome screen's older list (Server settings → Welcome)." }) : null,
    mkEl("div", { class: "rp-edit-row" }, mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Group (optional)" }), grp, dl), mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Members in this group" }), mode)),
    mkEl("p", { class: "muted small", text: "Members pick from the server menu (Pick your roles…), when they join, and on role picker messages. A group's mode is the same for all its roles." }));
}
// saveRole's hook, after the role itself is saved: the role picker list, when this role's part changed
async function rpEditSave(s, d) {
  if (!d.pk || d.id === "everyone") return;
  const pk = { ...d.pk, on: d.pk.on && !rpUnsafeWhy(s, d.id, d.perms) };
  const groups = rpEditList(s.g, d.id, pk);
  if (groups) await sendGov(s, { k: "role-pick", groups });
}
// the Roles tab's card under the list: the groups, Post a role picker…
function rpSummary(s) {
  const g = s.g, gs = rpLive(g);
  return mkEl("div", { class: "rp-summary" }, mkEl("h4", { itext: "🏷 Role picker" }),
    gs.length ? mkEl("ul", { class: "rp-sum-list" }, gs.map((x) => mkEl("li", {}, mkEl("b", { text: x.name }), mkEl("small", { class: "muted", text: (x.one ? " · pick one: " : " · pick any: ") + x.roles.map((rid) => g.roles.get(rid).name).join(", ") }))))
      : mkEl("p", { class: "muted small", text: "No self-assignable roles yet. Open a role and tick “Members can pick this role themselves”." }),
    gs.length && iCan(s, P.MANAGE_ROLES) ? mkEl("button", { type: "button", class: "ghost", itext: "🏷 Post a role picker…", onclick: () => rpPostDialog(s) }) : null);
}

function srvOverview(s, el) {
  const g = s.g, manage = iCan(s, P.MANAGE_SERVER);
  const name = mkEl("input", { value: s.name, maxLength: 60, disabled: !manage, "aria-label": "Server name" });
  const desc = mkEl("textarea", { rows: 3, maxLength: 1000, disabled: !manage, placeholder: manage ? "What's this server about?" : "", "aria-label": "Description" });
  desc.value = g.profile.desc || "";
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", disabled: !manage, "data-fb": "srv-overview-save", onclick: async () => {
    const n = clean(name.value, 60), dsc = desc.value.trim().slice(0, 1000);
    const ok = await withFeedback(save, async () => {
      if (n && n !== s.name) await sendGov(s, { k: "rename-server", name: n });
      const ev = {};
      if (dsc !== (g.profile.desc || "")) ev.desc = dsc;
      for (const k of ["icon", "banner"]) {
        let v = pic[k];
        if (typeof v === "string") v = await uploadImage(s, new Uint8Array(await pic[k + "Blob"].arrayBuffer()), false);
        if (canon(v || null) !== canon(g.profile[k] || null)) ev[k] = v || null;
      }
      if (Object.keys(ev).length) await sendGov(s, { k: "server-profile", ...ev });
    }, { done: "Saved", fail: "Not saved" });
    if (ok) { SD.pic = null; renderServerSettings(); }
  } });
  // icon / banner: picked and cropped right away, uploaded (encrypted with the server key) on Save
  const pic = SD.pic && SD.pic.s === s ? SD.pic : (SD.pic = { s, icon: g.profile.icon || null, banner: g.profile.banner || null });
  // what was typed survives redraws (and a refused Save) until it's saved
  if (pic.name != null) name.value = pic.name;
  if (pic.desc != null) desc.value = pic.desc;
  name.oninput = () => { pic.name = name.value; };
  desc.oninput = () => { pic.desc = desc.value; };
  const look = mkEl("div", { class: "srv-look" });
  let bar = null;
  const drawLook = () => {
    look.textContent = "";
    const ban = mkEl("div", { class: "srv-look-banner" }); paintImg(ban, s, pic.banner);
    const ic = mkEl("div", { class: "srv-look-icon", text: initials(name.value || s.name) }); paintImg(ic, s, pic.icon);
    look.append(ban, ic);
    if (bar) bar.saveCheck(); // a picture picked or removed
  };
  // (save bar) what differs from the server: the typed draft and the pictures
  const changed = () => (pic.name != null && clean(pic.name, 60) !== s.name) || (pic.desc != null && pic.desc.trim() !== (g.profile.desc || ""))
    || ["icon", "banner"].some((k) => typeof pic[k] === "string" || canon(pic[k] || null) !== canon(g.profile[k] || null));
  if (manage) bar = saveBar(save, { dirty: changed, discard: () => { SD.pic = null; renderServerSettings(); } });
  drawLook();
  const pickers = manage ? mkEl("div", { class: "row" }, imgPicker(pic, "icon", "Icon", { w: 256, h: 256, title: "Crop the server icon" }, drawLook), imgPicker(pic, "banner", "Banner", { w: 600, h: 240, title: "Crop the server banner" }, drawLook)) : null;
  el.append(srvCard("Server", look, pickers, mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), name),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Description" }), desc),
    manage ? bar : mkEl("p", { class: "muted", text: "You need Manage server to change these." })));

  const own = srvCard("Ownership", mkEl("p", { class: "muted", text: modeText(s) }));
  if (g.secured) {
    own.append(mkEl("div", { class: "srv-owner" }, memberAvatar(nameOf(s, g.owner), g.owner), mkEl("b", { text: nameOf(s, g.owner) }), mkEl("span", { class: "uid", text: uidTag(g.owner) }), g.owner === s.me && mkEl("span", { class: "muted", text: "(you)" })));
  } else if (claimable(s)) {
    if (mayClaim(s)) own.append(mkEl("p", { text: isCreator(s) ? "You made this server, so you can claim it now." : "Its creator didn't claim it within 14 days, so anyone in it may now." }), mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Claim ownership", onclick: () => claimFlow(s) })));
    else own.append(mkEl("p", { class: "muted", text: `The person who made it can claim it now. Anyone else can from ${fmtDate(claimOpensAt(s))}.` }));
  }
  if (isOwner(s)) {
    own.append(mkEl("div", { class: "row" },
      mkEl("button", { type: "button", text: "Transfer ownership…", onclick: () => transferFlow(s) }),
      mkEl("button", { type: "button", class: "danger-fill", text: "Delete server…", onclick: () => deleteServerFlow(s) })));
  }
  el.append(own);
  el.append(protCard(s));
  el.append(srvCard("Your identity", mkEl("p", { class: "muted", text: "Everything you send is signed with a key that lives in this browser. Others see you as:" }),
    mkEl("div", { class: "srv-owner" }, memberAvatar(S.name || "?", s.me), mkEl("b", { text: S.name || "you" }), mkEl("span", { class: "uid", text: uidTag(s.me) })),
    mkEl("p", { class: "muted", text: "Safety number: " + safetyNumber(s.me) })));
}

function chOverview(s, el, c) {
  const g = s.g, manage = g.secured ? iCan(s, P.MANAGE_CHANNELS) : true, cs = chanOf(g, c.id) || { slow: 0, ann: false };
  const name = mkEl("input", { value: c.name, maxLength: 40, disabled: !manage, "aria-label": "Channel name" });
  const topic = mkEl("input", { value: c.topic || "", maxLength: 200, disabled: !manage, placeholder: manage ? "What's this channel for?" : "", "aria-label": "Topic" });
  const slow = mkEl("select", { disabled: !manage || !g.secured, "aria-label": "Slowmode" }, SLOW_STEPS.map((v) => mkEl("option", { value: String(v), text: v ? fmtSlow(v) : "Off" })));
  slow.value = String(cs.slow || 0);
  const ann = mkEl("input", { type: "checkbox", checked: !!cs.ann, disabled: !manage || !g.secured });
  // disappearing messages: also in a server nobody owns (anyone may set it there, like the rest)
  const ttl = mkEl("select", { disabled: !manage, "aria-label": "Disappearing messages" }, ttlMenuSteps(cs.ttl).map((v) => mkEl("option", { value: String(v), text: v ? fmtTtl(v) : "Off" })));
  ttl.value = String(cs.ttl || 0);
  const iss = mkEl("input", { type: "checkbox", checked: !!cs.issues, disabled: !manage || !g.secured }); // (issue mode; like every channel setting but the timer, it needs an owner)
  const tri = mkEl("select", { disabled: !manage || !g.secured, "aria-label": "Who can change an issue's status" },
    mkEl("option", { value: "", text: "The author and people with Manage messages" }), mkEl("option", { value: "everyone", text: "Everyone in the channel" }));
  tri.value = cs.issueTriage === "everyone" ? "everyone" : "";
  // what was typed comes back after the redraws a refused Save causes
  const ov = CS.ov && CS.ov.id === c.id ? CS.ov : null;
  if (ov) { name.value = ov.name; topic.value = ov.topic; slow.value = ov.slow; ann.checked = ov.ann; if ([...ttl.options].some((o) => o.value === ov.ttl)) ttl.value = ov.ttl; iss.checked = ov.iss; tri.value = ov.tri; }
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-overview-save:" + c.id, onclick: async () => {
    CS.ov = { id: c.id, name: name.value, topic: topic.value, slow: slow.value, ann: ann.checked, ttl: ttl.value, iss: iss.checked, tri: tri.value };
    const ok = await withFeedback(save, async () => {
      const n = channelSlug(name.value), t = clean(topic.value, 200);
      if (n !== c.name) await sendGov(s, { k: "rename-channel", id: c.id, name: n });
      if (t !== (c.topic || "")) await sendGov(s, { k: "topic", id: c.id, topic: t });
      const patch = {};
      if (Number(slow.value) !== (cs.slow || 0)) patch.slow = Number(slow.value);
      if (ann.checked !== !!cs.ann) patch.ann = ann.checked;
      if (Number(ttl.value) !== (cs.ttl || 0)) patch.ttl = Number(ttl.value);
      if (iss.checked !== !!cs.issues) patch.issues = iss.checked; // (issue mode)
      if ((tri.value || null) !== (cs.issueTriage || null)) patch.issueTriage = tri.value || null;
      if (Object.keys(patch).length) await sendGov(s, { k: "channel-settings", id: c.id, ...patch });
    }, { done: "Saved", fail: "Not saved" });
    if (ok) CS.ov = null;
    renderChannelSettings();
  } });
  el.append(srvCard("Channel",
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), name),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Topic" }), topic),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Slowmode" }), slow),
    mkEl("p", { class: "muted small", text: "How long people wait between their messages. People with Manage messages or Manage channels are exempt. Slowmode in threads and exempt roles: Type & options." }),
    chOverviewType(s, c, ann),
    mkEl("label", { class: "srv-field" }, mkEl("span", { itext: "⏱ Disappearing messages" }), ttl),
    mkEl("p", { class: "muted small", text: "New messages in this channel disappear for everyone after this time, and are deleted from the database. Messages sent before you turn it on stay." }),
    chOverviewIssues(s, c, iss, tri), // (issue mode)
    manage && DIS.sql === false ? mkEl("p", { class: "muted small warn-text", text: "Run setup-disappearing.sql so expired messages are also deleted from the database. Until then they are only hidden." }) : null,
    !g.secured ? mkEl("p", { class: "muted", text: "Slowmode, announcement channels, issue mode and permissions need a server owner: claim the server first." }) : null,
    manage ? saveBar(save, { discard: () => { CS.ov = null; fbReset(save.dataset.fb); renderChannelSettings(); },
      dirty: () => channelSlug(name.value) !== c.name || clean(topic.value, 200) !== (c.topic || "") || Number(slow.value) !== (cs.slow || 0) || ann.checked !== !!cs.ann
        || Number(ttl.value) !== (cs.ttl || 0) || iss.checked !== !!cs.issues || (tri.value || null) !== (cs.issueTriage || null) })
      : mkEl("p", { class: "muted", text: "You need Manage channels to change these." })));
  if (mayClear(s, c.id)) el.append(srvCard("Clear channel", // (clearing a channel)
    mkEl("p", { class: "muted small", text: `Removes every message in #${c.name} for everyone, with its threads, pins, reactions and files. New messages show as usual. It can't be undone.` }),
    mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "danger-fill", text: "Clear channel…", onclick: () => clearChannelFlow(s, c.id) }))));
}
function chOverviewType(s, c, ann) {
  if (c.plain) return null;
  return mkEl("label", { class: "check" }, ann, mkEl("span", {}, mkEl("b", { itext: "📢 Announcement channel" }), mkEl("br"),
    mkEl("small", { class: "muted", text: "Only people with Manage server or Manage channels (or a channel override that allows Send messages) can post. Everyone can still read and react." })));
}
function chPermsTab(s, el, c) {
  const g = s.g, cs = chanOf(g, c.id), ow = cs ? cs.ow : { r: new Map(), m: new Map() };
  const manage = iCan(s, P.MANAGE_CHANNELS), owner = isOwner(s), mine = permsIn(g, s.me), top = topPos(g, s.me);
  const canTarget = (t, tid) => manage && (owner || (t === "r" ? tid === "everyone" || rolePos(g, tid) < top : tid === s.me || (tid !== g.owner && topPos(g, tid) < top)));
  if (!CS.target) CS.target = { t: "r", tid: "everyone" };
  const T = CS.target;
  const label = (t, tid) => (t === "r" ? (tid === "everyone" ? "@everyone" : (g.roles.get(tid) || {}).name || "role") : dispName(s, tid, nameOf(s, tid)));
  // left: @everyone, then roles and members that have an override
  const list = mkEl("ul", { class: "role-list" });
  const item = (t, tid) => {
    const on = T.t === t && T.tid === tid, r = t === "r" ? g.roles.get(tid) : null;
    list.append(mkEl("li", { class: on ? "on" : "", tabindex: 0, onclick: () => { CS.target = { t, tid }; CS.draft = null; renderChannelSettings(); }, onkeydown: (e) => { if (e.key === "Enter") e.currentTarget.click(); } },
      t === "r" ? mkEl("i", { class: "dot", style: `background:${(r && r.color) || "var(--muted)"}` }) : memberAvatar(label(t, tid), tid, "avatar xs", s), mkEl("span", { class: "nm", text: label(t, tid) })));
  };
  item("r", "everyone");
  for (const rid of g.roleOrder) if (ow.r.has(rid) || (T.t === "r" && T.tid === rid)) item("r", rid);
  for (const uid of new Set([...ow.m.keys(), ...(T.t === "m" ? [T.tid] : [])])) item("m", uid);
  const add = mkEl("select", { "aria-label": "Add a role or member", disabled: !manage },
    mkEl("option", { value: "", text: "+ Add a role or member…" }),
    mkEl("optgroup", { label: "Roles" }, g.roleOrder.filter((rid) => !ow.r.has(rid) && canTarget("r", rid)).map((rid) => mkEl("option", { value: "r:" + rid, text: g.roles.get(rid).name }))),
    mkEl("optgroup", { label: "Members" }, rosterAll(s).filter((m) => !ow.m.has(m.uid) && canTarget("m", m.uid)).map((m) => mkEl("option", { value: "m:" + m.uid, text: `${dispName(s, m.uid, m.name)} ${uidTag(m.uid)}` }))));
  add.onchange = () => { if (!add.value) return; const [t, tid] = [add.value.slice(0, 1), add.value.slice(2)]; CS.target = { t, tid }; CS.draft = null; renderChannelSettings(); };
  const left = mkEl("div", { class: "role-col" }, list, add,
    mkEl("button", { type: "button", itext: "🔒 Make read-only", disabled: !manage, title: "@everyone: deny Send messages", "data-fb": "ch-readonly:" + c.id,
      onclick: (e) => setOverride(s, c, "r", "everyone", ((ow.r.get("everyone") || [0, 0])[0]) & ~P.SEND, ((ow.r.get("everyone") || [0, 0])[1]) | P.SEND, e.currentTarget, "Read-only now") }));
  // right: the target's override, three states per permission
  const cur0 = (T.t === "r" ? ow.r : ow.m).get(T.tid) || [0, 0];
  if (!CS.draft || CS.draft.key !== T.t + T.tid) CS.draft = { key: T.t + T.tid, a: cur0[0], d: cur0[1] };
  const d = CS.draft, editable = canTarget(T.t, T.tid);
  const rows = mkEl("div", { class: "perm-list" });
  for (const [bit, name, hint] of OW_INFO) {
    const state = d.a & bit ? "allow" : d.d & bit ? "deny" : "inherit";
    const settable = editable && (owner || (mine & bit));
    const btn = (st, txt, title) => mkEl("button", { type: "button", class: "tri " + st + (state === st ? " on" : ""), text: txt, title, "aria-label": title + ": " + name, "aria-pressed": String(state === st), disabled: !settable,
      onclick: () => { d.a &= ~bit; d.d &= ~bit; if (st === "allow") d.a |= bit; if (st === "deny") d.d |= bit; renderChannelSettings(); } });
    rows.append(mkEl("div", { class: "perm" }, mkEl("span", {}, mkEl("b", { text: name }), hint ? mkEl("small", { class: "muted", text: hint }) : null),
      mkEl("span", { class: "tri-group", role: "group" }, btn("deny", "✕", "Deny"), btn("inherit", "/", "Default"), btn("allow", "✓", "Allow"))));
  }
  const box = mkEl("div", { class: "role-edit" },
    mkEl("h3", { text: label(T.t, T.tid) + " in #" + c.name }),
    mkEl("p", { class: "muted", text: T.t === "r" && T.tid === "everyone" ? "Changes everybody's permissions in this channel. Role and member overrides below win over this." : "Wins over @everyone here. A member's own override wins over their roles'." }),
    !editable ? mkEl("p", { class: "muted", text: manage ? "That role or member isn't below your top role." : "You need Manage channels to change permissions." }) : null,
    rows,
    editable && saveBar(mkEl("button", { type: "button", class: "primary", text: "Save changes", "data-fb": "ch-perm-save:" + c.id + T.t + T.tid, onclick: (e) => setOverride(s, c, T.t, T.tid, d.a, d.d, e.currentTarget) }), {
      before: !(T.t === "r" && T.tid === "everyone") && !!(cur0[0] || cur0[1]) && mkEl("button", { type: "button", class: "ghost danger-text", text: "Remove override", "data-fb": "ch-perm-rm:" + c.id + T.t + T.tid, onclick: (e) => setOverride(s, c, T.t, T.tid, 0, 0, e.currentTarget, "Removed") }),
      dirty: () => d.a !== cur0[0] || d.d !== cur0[1],
      discard: () => { CS.draft = null; fbReset("ch-perm-save:" + c.id + T.t + T.tid); renderChannelSettings(); } }));
  el.append(mkEl("p", { class: "muted", text: "Per-channel exceptions to the server's roles. Owners and Administrators aren't affected." }), mkEl("div", { class: "roles-grid" }, left, box));
}

function chAccessTab(s, el, c) {
  const g = s.g, cs = chanOf(g, c.id), ow = cs ? cs.ow : { r: new Map(), m: new Map() }, V = P.VIEW_CHANNEL;
  const manage = iCan(s, P.MANAGE_CHANNELS, c.id), owner = isOwner(s), top = topPos(g, s.me);
  const below = (rid) => owner || rolePos(g, rid) < top;
  const priv = chanPrivate(g, c.id), ev = ow.r.get("everyone") || [0, 0];
  const privBox = mkEl("input", { type: "checkbox", checked: !!(ev[1] & V) || !(g.roles.get("everyone").perms & V), disabled: !manage });
  const roleBoxes = new Map();
  const roles = mkEl("div", { class: "perm-list" });
  for (const rid of g.roleOrder) {
    const r = g.roles.get(rid), o = ow.r.get(rid) || [0, 0];
    const cb = mkEl("input", { type: "checkbox", checked: !!(o[0] & V), disabled: !manage || !below(rid), "aria-label": r.name });
    roleBoxes.set(rid, cb);
    roles.append(mkEl("label", { class: "perm" }, mkEl("span", { class: "role-line" }, mkEl("i", { class: "dot", style: `background:${r.color || "var(--muted)"}` }), " ", mkEl("b", { text: r.name })), cb));
  }
  if (!g.roleOrder.length) roles.append(mkEl("p", { class: "muted", text: "No roles yet: make some in Server settings → Roles, or add members in the Permissions tab." }));
  const min = mkEl("select", { disabled: !manage, "aria-label": "Minimum role" }, mkEl("option", { value: "", text: "No minimum" }),
    g.roleOrder.map((rid) => mkEl("option", { value: rid, text: g.roles.get(rid).name + " and above", disabled: !(owner || rolePos(g, rid) <= top) })));
  min.value = cs && cs.minRole && g.roles.has(cs.minRole) ? cs.minRole : "";
  const accNow = () => [privBox.checked, ...[...roleBoxes.values()].map((cb) => cb.checked), min.value].join(); // (save bar)
  const accBase = accNow();
  // a refused Save keeps what was ticked (the redraws after it would reset it)
  const acc = CS.acc && CS.acc.id === c.id ? CS.acc : null;
  if (acc) {
    privBox.checked = acc.priv;
    for (const [rid, cb] of roleBoxes) if (!cb.disabled) cb.checked = acc.roles.includes(rid);
    if ([...min.options].some((o) => o.value === acc.min && !o.disabled)) min.value = acc.min;
  }
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-access-save:" + c.id, onclick: () => {
    const roleSet = new Set([...roleBoxes].filter(([, cb]) => cb.checked).map(([rid]) => rid));
    CS.acc = { id: c.id, priv: privBox.checked, roles: [...roleSet], min: min.value };
    return saveAccess(s, c, privBox.checked, roleSet, min.value || null, save);
  } });
  const seeing = rosterAll(s).filter((m) => canSee(s, c.id, m.uid));
  const note = !g.prot
    ? mkEl("p", { class: "warn-note", itext: "⚠ Hidden, not secret: anyone with the server link could still read it. Protect the server to make private channels truly private." })
    : c.plain ? mkEl("p", { class: "warn-note", itext: "⚠ This channel isn't encrypted, so hiding it only works in honest apps." })
      : ckNote(s, c);
  el.append(srvCard("Who can see #" + c.name,
    mkEl("p", { itext: priv ? "🔒 Private: only the roles and members allowed below (and the owner and Administrators) see it." : "🌐 Everyone in the server can see it." }),
    note,
    mkEl("label", { class: "check" }, privBox, mkEl("span", {}, mkEl("b", { text: "Private channel" }), mkEl("br"), mkEl("small", { class: "muted", text: "@everyone can't see it; the roles you tick can. Single members: Permissions tab → View channel." }))),
    mkEl("h4", { text: "Roles that can see it" }), roles,
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Minimum role" }), min),
    mkEl("p", { class: "muted small", text: "Only members whose highest role is this one or above can see the channel, whatever else they're allowed." }),
    manage ? saveBar(save, { dirty: () => accNow() !== accBase, discard: () => { CS.acc = null; fbReset(save.dataset.fb); renderChannelSettings(); } })
      : mkEl("p", { class: "muted", text: "You need Manage channels to change this." }),
    mkEl("details", {}, mkEl("summary", { text: `Can see it now: ${seeing.length} member${seeing.length === 1 ? "" : "s"}` }),
      mkEl("p", { class: "muted", text: seeing.map((m) => dispName(s, m.uid, m.name)).join(", ") || "nobody" }))),
    postRoleCard(s, c));
}

// what an Options field is when the channel doesn't set it (to compare a kept draft with)
const OPT_DEF = { tslow: 0, sx: [], type: "text", fsort: "latest", tags: [], icon: null, nsfw: false, arch: 0, notif: null, desc: "", guide: "" };
function chOptionsTab(s, el, c) {
  const g = s.g, real = chanOf(g, c.id) || {}, manage = iCan(s, P.MANAGE_CHANNELS, c.id);
  // a refused Save keeps the draft (CS.opt): the cards show it, Save still compares with the real settings
  const draft = CS.opt && CS.opt.id === c.id ? CS.opt.patch : null;
  const cs = draft ? { ...real, ...draft } : real;
  const fields = []; // {key, cur, get}: what Save compares and sends
  const field = (key, cur, get) => fields.push({ key, cur: draft && key in draft ? (key === "sx" ? (real.sx || []).filter((r) => g.roles.has(r)).sort() : real[key] ?? OPT_DEF[key] ?? null) : cur, get });
  const sel = (label, opts, value) => { const x = mkEl("select", { disabled: !manage, "aria-label": label }, opts.map(([v, t]) => mkEl("option", { value: String(v), text: t }))); x.value = String(value); return x; };
  const cards = [];
  // slowmode extras
  const slowOpts = SLOW_STEPS.map((v) => [v, v ? fmtSlow(v) : "Off"]);
  const tslow = sel("Thread slowmode", slowOpts, cs.tslow || 0);
  field("tslow", cs.tslow || 0, () => Number(tslow.value));
  const sxBoxes = mkEl("div", { class: "perm-list" });
  const sxNow = new Set(cs.sx || []);
  for (const rid of g.roleOrder) {
    const r = g.roles.get(rid), cb = mkEl("input", { type: "checkbox", checked: sxNow.has(rid), disabled: !manage, "data-rid": rid, "aria-label": r.name });
    sxBoxes.append(mkEl("label", { class: "perm" }, mkEl("span", { class: "role-line" }, mkEl("i", { class: "dot", style: `background:${r.color || "var(--muted)"}` }), mkEl("b", { text: r.name })), cb));
  }
  field("sx", [...sxNow].filter((r) => g.roles.has(r)).sort(), () => [...sxBoxes.querySelectorAll("input:checked")].map((x) => x.dataset.rid).sort());
  cards.push(srvCard("🐢 Slowmode",
    mkEl("p", { class: "muted small", text: `This channel: ${cs.slow ? fmtSlow(cs.slow) : "off"} (Overview). Every Hive drops messages sent faster than the slowmode from people who aren't exempt.` }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Slowmode in its threads" }), tslow),
    mkEl("h4", { text: "Roles that are exempt" }), g.roleOrder.length ? sxBoxes : mkEl("p", { class: "muted small", text: "No roles yet." }),
    mkEl("p", { class: "muted small", text: "People with Manage messages or Manage channels are always exempt." })));
  chOptionCards(s, c, cs, manage, field, sel, cards); // the other options (types, NSFW, archive, …)
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-options-save:" + c.id, onclick: async () => {
    const patch = {};
    for (const f of fields) { const v = f.get(); if (canon(v) !== canon(f.cur)) patch[f.key] = v; }
    if (!Object.keys(patch).length) { CS.opt = null; return toast("Nothing changed"); }
    CS.opt = { id: c.id, patch };
    if (await withFeedback(save, () => sendGov(s, { k: "channel-settings", id: c.id, ...patch }), { done: "Saved", fail: "Not saved" })) CS.opt = null;
    renderChannelSettings();
  } });
  el.append(...cards, manage ? saveBar(save, { dirty: () => fields.some((f) => canon(f.get()) !== canon(f.cur)), discard: () => { CS.opt = null; fbReset(save.dataset.fb); renderChannelSettings(); } })
    : mkEl("p", { class: "muted", text: "You need Manage channels to change these." }));
}
// more Options cards: the channel's type and tags
function chOptionCards(s, c, cs, manage, field, sel, cards) {
  const type = sel("Channel type", Object.entries(CH_TYPES).map(([k, x]) => [k, iconGlyph(iconName(x.icon)) + x.label]), CH_TYPES[cs.type] ? cs.type : "text");
  field("type", CH_TYPES[cs.type] ? cs.type : "text", () => type.value);
  const fsort = sel("Default sort", [["latest", "Latest activity"], ["created", "Newest posts"]], cs.fsort || "latest");
  field("fsort", cs.fsort || "latest", () => fsort.value);
  const rows = mkEl("div", { class: "tag-rows" });
  const tagRow = (x = { id: "", n: "", e: null }) => {
    const e = mkEl("input", { value: x.e || "", maxLength: 16, placeholder: "🏷", disabled: !manage, class: "tag-emoji", "aria-label": "Tag emoji" });
    const n = mkEl("input", { value: x.n, maxLength: 24, placeholder: "Tag name", disabled: !manage, class: "tag-name", "aria-label": "Tag name" });
    const row = mkEl("div", { class: "tag-row", "data-id": x.id || rand(6) }, e, n, manage && mkEl("button", { type: "button", class: "icon-btn", ico: "x", title: "Remove tag", onclick: () => row.remove() }));
    rows.append(row);
  };
  for (const x of cs.tags || []) tagRow(x);
  field("tags", cs.tags || [], () => [...rows.querySelectorAll(".tag-row")].map((r) => ({ id: r.dataset.id, n: clean(r.querySelector(".tag-name").value, 24), e: oneEmoji(r.querySelector(".tag-emoji").value.trim()) || null })).filter((x) => x.n).slice(0, 20));
  cards.push(srvCard("💬 Type: text, forum or media",
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Channel type" }), type),
    mkEl("p", { class: "muted small", text: "Forum: every post is a thread with a title and tags, shown as a list. Media: every post needs a picture or video, shown as a gallery. Messages already here stay; older Hives show a normal channel." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Posts sorted by (default)" }), fsort),
    mkEl("h4", { text: "Tags for posts" }), rows,
    manage && mkEl("button", { type: "button", text: "+ Add tag", onclick: () => { if (rows.children.length < 20) tagRow(); } })));
  chOptionCards2(s, c, cs, manage, field, sel, cards);
}
// (and the channel options)
function chOptionCards2(s, c, cs, manage, field, sel, cards) {
  const icon = mkEl("input", { value: cs.icon || "", maxLength: 16, placeholder: "#", disabled: !manage, class: "tag-emoji", "aria-label": "Channel icon" });
  field("icon", cs.icon || null, () => oneEmoji(icon.value.trim()) || null);
  const nsfw = mkEl("input", { type: "checkbox", checked: !!cs.nsfw, disabled: !manage });
  field("nsfw", !!cs.nsfw, () => nsfw.checked);
  const arch = sel("Auto-archive", ARCH_STEPS.map((v) => [v, v ? archLabel(v) : "Never"]), cs.arch || 0);
  field("arch", cs.arch || 0, () => Number(arch.value));
  const notif = sel("Default notifications", [["", "The server's default"], ["all", "All messages"], ["mentions", "Only @mentions"], ["none", "Nothing"]], cs.notif || "");
  field("notif", cs.notif || null, () => notif.value || null);
  const desc = mkEl("textarea", { value: cs.desc || "", maxLength: 1000, rows: 3, disabled: !manage, placeholder: "Longer than the topic: what goes here, links, who to ask (Channel info: click the channel's name)", "aria-label": "Description" });
  desc.value = cs.desc || "";
  field("desc", cs.desc || "", () => desc.value.replace(/\r/g, "").trim());
  const guide = mkEl("textarea", { value: cs.guide || "", maxLength: 2000, rows: 4, disabled: !manage, placeholder: "Pinned above the messages (and the new-post form). Formatting works.", "aria-label": "Guidelines" });
  guide.value = cs.guide || "";
  field("guide", cs.guide || "", () => guide.value.replace(/\r/g, "").trim());
  cards.push(srvCard("⚙ Channel options",
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Icon (an emoji instead of #)" }), icon),
    mkEl("label", { class: "check" }, nsfw, mkEl("span", {}, mkEl("b", { itext: "🔞 Age-restricted channel" }), mkEl("br"), mkEl("small", { class: "muted", text: "Everyone clicks through a warning the first time they open it." }))),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Archive threads after no messages for" }), arch),
    mkEl("p", { class: "muted small", text: "Archived threads are closed (Manage threads or whoever started one can reopen it) and listed at the bottom." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Default notifications" }), notif),
    mkEl("p", { class: "muted small", text: "For people who haven't picked a level for this channel themselves." }),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Description" }), desc),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Guidelines" }), guide)));
}

function srvInvites(s, el) {
  const g = s.g;
  if (!g.prot) {
    el.append(srvCard("Invite link",
      mkEl("p", { text: "This server has one invite link. Anyone who has it can read everything and join, and that can't be taken back: there's no way to revoke it or to remove someone for real." }),
      mkEl("p", { class: "muted", text: isOwner(s) ? "Protect the server (Overview) to get invites that expire or can be revoked, and kicks and bans that lock people out for real." : "Once the server is protected (by its owner, in Overview) there are invites that expire, and kicks and bans that lock people out for real. Until then, only share the link with people you trust." }),
      iCan(s, P.CREATE_INVITE) ? mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Invite people…", onclick: () => openInviteDialog(s) }),
        mkEl("button", { type: "button", text: "Copy invite link", onclick: () => copyInvite(s) }),
        mkEl("button", { type: "button", text: "Show QR code", onclick: () => showInviteQr(s) }))
        : mkEl("p", { class: "muted", text: "You don't have Create invite." })));
    return;
  }
  if (locked(s)) { el.append(srvCard("Invites", mkEl("p", { class: "muted", itext: "🔒 This device doesn't have the server's current key." }))); return; }
  const mod = isOwner(s) || iCan(s, P.KICK) || iCan(s, P.BAN) || iCan(s, P.MANAGE_SERVER);
  // a new invite
  if (iCan(s, P.CREATE_INVITE)) {
    // the invite dialog (how long, how many people, which channel; then the link, QR code, Share)
    el.append(srvCard("Create an invite", mkEl("p", { class: "muted", text: "Whoever opens the link asks to join; a member's Hive lets them in (or a moderator, with manual approval). The link only works until it expires, is used up or revoked." }),
      mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", ico: "link", text: "Create invite…", onclick: () => openInviteDialog(s) }))));
  }
  // join requests
  const manual = g.approval === "manual", reqs = openJoins(s);
  const appr = mkEl("div", { class: "inv-appr" });
  for (const [v, l] of [["auto", "Let people in automatically: any member's Hive checks the invite"], ["manual", "A moderator approves every join request"]]) {
    appr.append(mkEl("label", { class: "check" }, mkEl("input", { type: "radio", name: "invAppr", value: v, checked: g.approval === v, disabled: !iCan(s, P.MANAGE_SERVER),
      onchange: async () => {
        await withFeedback(null, () => sendGov(s, { k: "server-setting", key: "approval", value: v }), { done: v === "manual" ? "Join requests now wait for a moderator" : "People with a valid invite get in automatically", fail: "Not changed" });
        if (SD.s === s) renderServerSettings(); // a refused one goes back to what it is
      } }), mkEl("span", { text: l })));
  }
  const list = mkEl("div", { class: "mem-table" });
  for (const r of reqs) {
    const why = joinWhy(s, r), inv = g.invites.get(r.inv);
    list.append(mkEl("div", { class: "mem-row inv-req" }, memberAvatar(r.n, r.uid, "avatar sm", s),
      mkEl("div", { class: "who-col" }, mkEl("div", {}, mkEl("span", { class: "nm", text: r.n }), " ", mkEl("span", { class: "uid", text: uidTag(r.uid) })),
        mkEl("div", { class: "muted small", text: `asked ${fmtDate(r.at)} ${new Date(r.at).toLocaleTimeString([], { timeStyle: "short" })}` + (inv ? ` · invite by ${nameOf(s, inv.by)}` : "") + (why ? ` · can't get in: ${why}` : manual ? " · waiting for a moderator" : " · being let in…") })),
      mkEl("div", {}),
      mod ? mkEl("div", { class: "row" },
        !why && mkEl("button", { type: "button", class: "primary", text: "Let in", "data-fb": "join-in:" + r.req, onclick: async (e) => {
          if (await withFeedback(e.currentTarget, () => grantJoin(s, r), { busy: "Letting in…", done: "Let in", fail: "Not let in" })) toast(`${r.n} is in`);
          renderServerSettings();
        } }),
        mkEl("button", { type: "button", text: "Turn down", "data-fb": "join-deny:" + r.req, onclick: async (e) => {
          await withFeedback(e.currentTarget, () => sendGov(s, { k: "join-deny", req: r.req, u: r.uid }), { busy: "Turning down…", done: "Turned down", fail: "Not turned down" });
          renderServerSettings();
        } })) : mkEl("div", {})));
  }
  if (!reqs.length) list.append(mkEl("p", { class: "muted", text: "No join requests waiting." }));
  el.append(srvCard("Join requests", appr, list));
  // the invites
  const st = SD.invStats && SD.invStats.s === s ? SD.invStats : null;
  if (!st || Date.now() - st.at > 15000) {
    SD.invStats = { s, at: Date.now(), map: st ? st.map : new Map() };
    withWrite(s, (wt) => serverRpc("hive_invite_list", { p_server: s.pid, p_token: wt }))
      .then((rows) => { SD.invStats = { s, at: Date.now(), map: new Map(rows.map((x) => [x.id, x])) }; if (SD.s === s && SD.tab === "invites") refreshServerSettings(); })
      .catch((e) => console.error(e));
  }
  const stats = (SD.invStats && SD.invStats.map) || new Map();
  const tbl = mkEl("div", { class: "mem-table" });
  for (const inv of [...g.invites.values()].reverse()) {
    const db = stats.get(inv.id), joined = (g.admits.get(inv.id) || new Set()).size;
    const expired = (inv.exp && inv.exp <= Date.now()) || (db && db.expires_at && Date.parse(db.expires_at) <= Date.now()), usedUp = inv.max && joined >= inv.max;
    const state = inv.revoked || (db && db.revoked) ? "revoked" : expired ? "expired" : usedUp ? "used up" : "";
    // the invite dialog's wording ("Expires 16 Nov, 14:30 · 3 of 10 joined · 7 left"), plus how often it was opened
    const head = state && state !== "expired" ? state[0].toUpperCase() + state.slice(1) : ""; // "Revoked", "Used up" ("Expired …" is in the terms)
    const dbExp = db && db.expires_at ? Date.parse(db.expires_at) : null, until = inv.exp && dbExp ? Math.min(inv.exp, dbExp) : inv.exp || dbExp;
    const uses = invTerms({ exp: until, max: inv.max }, joined, !!state) + (db ? ` · opened ${db.uses}×` : "");
    const mayRevoke = !state && (inv.by === s.me || iCan(s, P.MANAGE_SERVER));
    tbl.append(mkEl("div", { class: "mem-row inv-row" + (state ? " dead" : "") }, memberAvatar(nameOf(s, inv.by), inv.by, "avatar sm", s),
      mkEl("div", { class: "who-col" }, mkEl("div", {}, mkEl("span", { class: "nm", text: nameOf(s, inv.by) }), " · ", mkEl("span", { class: "muted", text: fmtDate(inv.at) })),
        mkEl("div", { class: "muted small", text: [head, uses].filter(Boolean).join(" · ") })),
      mkEl("div", {}),
      mkEl("div", { class: "row" },
        !state && mkEl("button", { type: "button", text: "Copy", onclick: () => copy(inviteLink(inv.i), "Invite link copied") }),
        !state && mkEl("button", { type: "button", text: "QR", title: "Show a QR code of this invite", "aria-label": "Show a QR code of this invite", onclick: () => qrDialog(s, inviteLink(inv.i), invQrNote(inv)) }),
        mayRevoke && mkEl("button", { type: "button", class: "danger", text: "Revoke", onclick: async () => {
          if (!(await confirmBox({ title: "Revoke this invite?", text: "The link stops working right away. People it already let in stay.", ok: "Revoke",
            run: () => revokeInvite(s, inv), fb: { busy: "Revoking…", done: "Revoked", fail: "Not revoked" } }))) return;
          SD.invStats = null; toast("Invite revoked");
          renderServerSettings();
        } }))));
  }
  if (!g.invites.size) tbl.append(mkEl("p", { class: "muted", text: "No invites yet." }));
  el.append(srvCard("Invites", tbl));
}

// --- roles
function canEditRole(s, rid) {
  const g = s.g;
  if (!g.secured || !iCan(s, P.MANAGE_ROLES)) return false;
  return isOwner(s) || rolePos(g, rid) < topPos(g, s.me);
}
function srvRoles(s, el) {
  const g = s.g;
  if (!g.secured) {
    el.append(srvCard("Roles", mkEl("p", { text: "Roles need an owner. Claim the server first (in Overview); until then anyone can change anything anyway." })));
    return;
  }
  const manage = iCan(s, P.MANAGE_ROLES);
  if (!SD.role || !g.roles.has(SD.role)) { SD.role = g.roleOrder[0] || "everyone"; SD.draft = null; }
  const list = mkEl("ul", { class: "role-list" });
  const count = (rid) => rid === "everyone" ? rosterAll(s).length : rosterAll(s).filter((m) => (g.memberRoles.get(m.uid) || []).includes(rid)).length;
  for (const rid of [...g.roleOrder, "everyone"]) {
    const r = g.roles.get(rid);
    const movable = rid !== "everyone" && canEditRole(s, rid);
    const li = mkEl("li", { class: (rid === SD.role ? "on" : "") + (movable ? " movable" : ""), "data-rid": rid, draggable: movable ? "true" : null, tabindex: 0,
      onclick: () => { if (SD.role !== rid) { SD.role = rid; SD.draft = null; renderServerSettings(); } },
      onkeydown: (e) => { if (e.key === "Enter") li.click(); } },
    movable && mkEl("span", { class: "grip-dots", text: "⋮⋮", title: "Drag to reorder" }),
    mkEl("i", { class: "dot", style: `background:${r.color || "var(--muted)"}` }), mkEl("span", { class: "nm", text: r.name }), mkEl("span", { class: "n", text: String(count(rid)) }));
    list.append(li);
  }
  wireRoleDrag(s, list);
  const left = mkEl("div", { class: "role-col" },
    manage && mkEl("button", { type: "button", class: "primary", text: "+ Create role", onclick: () => createRoleFlow(s) }),
    list,
    mkEl("p", { class: "muted small", text: "Higher roles outrank lower ones. You can only edit, hand out and move roles below your own top role." }),
    rpSummary(s)); // (role picker)
  el.append(mkEl("div", { class: "roles-grid" }, left, roleEditor(s)));
}
function roleEditor(s) {
  const g = s.g, rid = SD.role, r = g.roles.get(rid);
  const editable = canEditRole(s, rid), mine = permsIn(g, s.me), owner = isOwner(s);
  if (!SD.draft || SD.draft.id !== rid) SD.draft = { ...r };
  const d = SD.draft, every = rid === "everyone";
  const box = mkEl("div", { class: "role-edit" });
  box.append(mkEl("h3", { text: every ? "@everyone" : "Edit role" }));
  if (every) box.append(mkEl("p", { class: "muted", text: "What everybody in the server may do, whatever their roles." }));
  if (!editable) box.append(mkEl("p", { class: "muted", text: every || iCan(s, P.MANAGE_ROLES) ? "You can't change this role: it isn't below your top role, or you lack Manage roles." : "You need Manage roles to change roles." }));
  if (!every) {
    const nm = mkEl("input", { value: d.name, maxLength: 40, disabled: !editable, "aria-label": "Role name", oninput: () => { d.name = nm.value; } });
    const col = mkEl("input", { type: "color", value: d.color || "#99aab5", disabled: !editable || !d.color, "aria-label": "Role color", oninput: () => { d.color = col.value; } });
    const noCol = mkEl("input", { type: "checkbox", checked: !d.color, disabled: !editable, onchange: () => { d.color = noCol.checked ? null : col.value; col.disabled = noCol.checked; } });
    const hoist = mkEl("input", { type: "checkbox", checked: d.hoist, disabled: !editable, onchange: () => { d.hoist = hoist.checked; } });
    const ment = mkEl("input", { type: "checkbox", checked: d.mentionable, disabled: !editable, onchange: () => { d.mentionable = ment.checked; } });
    box.append(
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Name" }), nm),
      mkEl("div", { class: "srv-field" }, mkEl("span", { text: "Color" }), mkEl("div", { class: "row" }, col, mkEl("label", { class: "check" }, noCol, " No color"))),
      mkEl("label", { class: "check" }, hoist, mkEl("span", { text: "Show members with this role separately in the member list" })),
      mkEl("label", { class: "check" }, ment, mkEl("span", { text: "Let anyone @mention this role" })));
  }
  const perms = mkEl("div", { class: "perm-list" });
  const nickBox = nickScopeEditor(s, d, editable); // the two "Manage nicknames" drop-downs, under that permission
  for (const [key, label, hint] of PERM_INFO) {
    const bit = P[key];
    const grantable = editable && (owner || (mine & bit) || (d.perms & bit));
    const cb = mkEl("input", { type: "checkbox", "aria-label": label, checked: !!(d.perms & bit), disabled: !grantable, onchange: () => { d.perms = cb.checked ? d.perms | bit : d.perms & ~bit; nickBox.sync(); } });
    perms.append(mkEl("label", { class: "perm" + (key === "ADMIN" ? " admin" : "") }, mkEl("span", {}, mkEl("b", { text: label }), mkEl("small", { class: "muted", text: hint })), cb));
    if (key === "MANAGE_NICKNAMES") perms.append(nickBox.el);
  }
  box.append(mkEl("h4", { text: "Permissions" }), perms);
  if (!every && !s.dm) box.append(rpEditorSection(s, d, editable)); // (role picker)
  if (!every) {
    const holders = rosterAll(s).filter((m) => (g.memberRoles.get(m.uid) || []).includes(rid));
    const canGive = editable && (owner || !(r.perms & ~mine));
    const ml = mkEl("div", { class: "role-members" });
    for (const m of holders) {
      const can = canGive && (owner || m.uid === s.me || topPos(g, m.uid) < topPos(g, s.me)) && m.uid !== g.owner;
      ml.append(mkEl("span", { class: "role-chip" }, mkEl("i", { style: `background:${colorFor(m.uid)}` }), m.name, mkEl("small", { class: "uid", text: uidTag(m.uid) }),
        can && mkEl("button", { type: "button", class: "x", ico: "x", title: "Take the role away", onclick: () => setMemberRole(s, m.uid, rid, false) })));
    }
    if (!holders.length) ml.append(mkEl("span", { class: "muted", text: "Nobody has this role yet." }));
    box.append(mkEl("h4", { text: `Members (${holders.length})` }), ml);
    if (canGive) {
      const others = rosterAll(s).filter((m) => !(g.memberRoles.get(m.uid) || []).includes(rid) && (owner || m.uid === s.me || topPos(g, m.uid) < topPos(g, s.me)) && (owner || m.uid !== g.owner));
      if (others.length) {
        const sel = mkEl("select", { "aria-label": "Add a member" }, mkEl("option", { value: "", text: "Add a member…" }), others.map((m) => mkEl("option", { value: m.uid, text: `${m.name} ${uidTag(m.uid)}` })));
        sel.onchange = () => { if (sel.value) setMemberRole(s, sel.value, rid, true); };
        box.append(sel);
      }
    }
  }
  // the action bar goes last: sticky at the bottom of the page while scrolling (style.css .srv-content .sticky),
  // below everything once scrolled to the end
  if (editable) {
    // (save bar) unsaved: the draft differs from the role (or its role picker settings from the server's)
    const same = (a, b) => canon(a == null ? null : a) === canon(b == null ? null : b);
    const changed = () => !(same(d.name, r.name) && same(d.color, r.color) && d.perms === r.perms && !!d.hoist === !!r.hoist && !!d.mentionable === !!r.mentionable
      && !!d.nickSame === !!r.nickSame && !!d.nickHigher === !!r.nickHigher && (!d.pk || same(d.pk, rpDraft(g, rid))));
    box.append(saveBar(mkEl("button", { type: "button", class: "primary", text: "Save changes", "data-fb": "role-save:" + rid, onclick: (e) => saveRole(s, e.currentTarget) }), {
      before: !every && mkEl("button", { type: "button", class: "ghost danger-text", text: "Delete role", onclick: () => deleteRoleFlow(s, rid) }),
      dirty: changed, discard: () => { SD.draft = null; fbReset("role-save:" + rid); renderServerSettings(); } }));
  }
  return box;
}
// Manage nicknames' reach (d.nickSame / d.nickHigher on the role draft): only shown while the draft has Manage
// nicknames or Administrator. A scope I don't have myself (nickScope) can't be turned on, only off.
function nickScopeEditor(s, d, editable) {
  const g = s.g, sc = nickScope(g, s.me), el = mkEl("div", { class: "perm-sub", "data-nick-scope": "" });
  const row = (key, label, mineOk) => {
    const sel = mkEl("select", { "aria-label": label, "data-nick-scope": key, disabled: !editable || (!mineOk && !d[key]),
      title: !mineOk && editable ? "You can only give this if one of your own roles can do it" : "",
      onchange: () => { d[key] = sel.value === "1"; } },
      mkEl("option", { value: "0", text: "Can't change" }), mkEl("option", { value: "1", text: "Can change", disabled: !mineOk && !d[key] }));
    sel.value = d[key] ? "1" : "0";
    return mkEl("label", { class: "srv-field perm-scope" }, mkEl("span", { text: label }), sel);
  };
  el.append(mkEl("small", { class: "muted", text: "Members below this role: Can change. Never the owner's nickname." }),
    row("nickSame", "Members with the same top role", sc.same), row("nickHigher", "Members with a higher role", sc.higher));
  const sync = () => { el.hidden = !(d.perms & (P.MANAGE_NICKNAMES | P.ADMIN)); };
  sync();
  return { el, sync };
}
async function createRoleFlow(s) {
  const rid = rand(9);
  const n = await ask({ title: "Create role", placeholder: "Role name", value: "new role", ok: "Create", max: 40,
    run: async (v) => {
      if (!clean(v, 40)) throw quietError("give it a name");
      await sendGov(s, { k: "role", rid, name: clean(v, 40), color: null, perms: 0, pv: 1, pn: 1, hoist: false, mentionable: false });
    }, fb: { busy: "Creating…", done: "Created", fail: "Not created" } });
  if (n === null) return;
  if (s.g.roles.has(rid)) { SD.role = rid; SD.draft = null; }
  renderServerSettings();
}
// Save changes: "✓ Saved" only once the replay accepted it; refused (hierarchy, a permission I don't
// have): the reason next to the button, and the draft stays
async function saveRole(s, btn) {
  const d = SD.draft;
  if (!d) return;
  const nk = { pn: 1, nickSame: !!d.nickSame, nickHigher: !!d.nickHigher }; // pn: 1 = this app knows Change nickname and the nickname scopes (normRole)
  const ev = d.id === "everyone" ? { k: "role", rid: "everyone", perms: d.perms, pv: 1, ...nk }
    : { k: "role", rid: d.id, name: clean(d.name, 40) || "new role", color: d.color, perms: d.perms, pv: 1, ...nk, hoist: !!d.hoist, mentionable: !!d.mentionable };
  if (await withFeedback(btn, async () => { await sendGov(s, ev); await rpEditSave(s, d); }, { done: "Saved", fail: "Not saved" }) && SD.draft === d) { SD.draft = null; renderServerSettings(); } // (role picker: rpEditSave)
}
async function deleteRoleFlow(s, rid) {
  const r = s.g.roles.get(rid);
  if (!r || !(await confirmBox({ title: `Delete the role ${r.name}?`, text: "Everyone who has it loses it.", ok: "Delete",
    run: () => sendGov(s, { k: "role-delete", rid }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } }))) return;
  SD.role = null; SD.draft = null;
  renderServerSettings();
}

function wireRoleDrag(s, list) {
  let dragRid = null;
  list.addEventListener("dragstart", (e) => { const li = e.target.closest("li[data-rid]"); if (!li) return; dragRid = li.dataset.rid; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", dragRid); } catch {} li.classList.add("dragging"); });
  list.addEventListener("dragend", () => { dragRid = null; list.querySelectorAll(".drop-above, .drop-below, .dragging").forEach((x) => x.classList.remove("drop-above", "drop-below", "dragging")); });
  const target = (e) => {
    const li = e.target.closest("li[data-rid]");
    if (!li || !dragRid || li.dataset.rid === dragRid || li.dataset.rid === "everyone") return null;
    const r = li.getBoundingClientRect();
    return { li, after: e.clientY > r.top + r.height / 2 };
  };
  list.addEventListener("dragover", (e) => {
    const t = target(e);
    list.querySelectorAll(".drop-above, .drop-below").forEach((x) => x.classList.remove("drop-above", "drop-below"));
    if (!t) return;
    e.preventDefault();
    t.li.classList.add(t.after ? "drop-below" : "drop-above");
  });
  list.addEventListener("drop", async (e) => {
    const t = target(e);
    if (!t) return;
    e.preventDefault();
    const ids = s.g.roleOrder.filter((x) => x !== dragRid);
    const at = ids.indexOf(t.li.dataset.rid) + (t.after ? 1 : 0);
    ids.splice(at, 0, dragRid);
    await withFeedback(null, () => sendGov(s, { k: "role-order", ids }), { done: "Role order saved", fail: "Order not saved" });
    renderServerSettings();
  });
}

// --- members
function srvMembers(s, el) {
  const g = s.g, online = new Set(s.members.map((m) => m.s));
  const q = mkEl("input", { type: "search", placeholder: "Search members", value: SD.memberQ, "aria-label": "Search members",
    oninput: () => { SD.memberQ = q.value; draw(); } });
  const table = mkEl("div", { class: "mem-table" });
  const draw = () => {
    table.textContent = "";
    const needle = SD.memberQ.trim().toLowerCase();
    const all = rosterAll(s).filter((m) => !needle || m.name.toLowerCase().includes(needle) || m.uid.toLowerCase().startsWith(needle.replace(/^#/, "")));
    for (const m of all) {
      const nm = mkEl("span", { class: "nm", text: m.name });
      if (roleColor(g, m.uid)) nm.style.color = roleColor(g, m.uid);
      const row = mkEl("div", { class: "mem-row" + (online.has(m.uid) ? " online" : "") },
        memberAvatar(m.name, m.uid),
        mkEl("div", { class: "who-col" }, mkEl("div", {}, nm, g.secured && m.uid === g.owner && mkEl("span", { class: "crown", title: "Owner", ico: "crown" }), m.uid === s.me && mkEl("span", { class: "muted", text: " (you)" })),
          mkEl("div", { class: "muted small" }, mkEl("span", { class: "uid", text: uidTag(m.uid) }), m.joined ? " · joined " + fmtDate(m.joined) : "", online.has(m.uid) ? " · online" : "")),
        mkEl("div", { class: "chips" }, rolesOf(g, m.uid).map((rid) => roleChip(g.roles.get(rid)))),
        mkEl("button", { type: "button", class: "icon-btn", ico: "more", title: "Member options", "aria-label": "Options for " + m.name,
          onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); memberActions(s, m, r.left, r.bottom + 4); } }));
      table.append(row);
    }
    if (!all.length) table.append(mkEl("p", { class: "muted", text: needle ? "Nobody matches." : "Nobody has joined with a new version of Hive yet." }));
  };
  draw();
  el.append(mkEl("p", { class: "muted", text: "Everyone who joined with this version of Hive, online or not. People on older versions only show while they're online." }), q, table);
}

// --- bans
function srvBans(s, el) {
  const g = s.g, list = mkEl("div", { class: "mem-table" });
  for (const [uid, b] of [...g.bans].reverse()) {
    list.append(mkEl("div", { class: "mem-row ban-row" }, memberAvatar(b.name || nameOf(s, uid), uid, "avatar sm", s),
      mkEl("div", { class: "who-col" }, mkEl("div", {}, mkEl("span", { class: "nm", text: b.name || nameOf(s, uid) }), " ", mkEl("span", { class: "uid", text: uidTag(uid) })),
        mkEl("div", { class: "muted small", text: `banned ${fmtDate(b.at)} by ${nameOf(s, b.by)}` + (b.reason ? ` · ${b.reason}` : "") })),
      mkEl("button", { type: "button", text: "Unban", onclick: async () => {
        if (!(await confirmBox({ title: `Unban ${b.name || nameOf(s, uid)}?`, text: "They can join again with the invite link, and what they send counts again.", ok: "Unban",
          run: () => sendGov(s, { k: "unban", uid }), fb: { busy: "Unbanning…", done: "Unbanned", fail: "Not unbanned" } }))) return;
        renderServerSettings();
      } })));
  }
  if (!g.bans.size) list.append(mkEl("p", { class: "muted", text: "Nobody is banned." }));
  el.append(mkEl("p", { class: "muted", text: "Banned people can't rejoin, and everything they send after the ban is hidden on up-to-date Hive apps. Someone who still has the invite link can technically read along: real, cryptographic bans come with protected servers." }), list);
}

// --- audit log
function srvAudit(s, el) {
  const g = s.g;
  const actors = new Map();
  for (const a of g.audit) if (a.actor) actors.set(a.actor, nameOf(s, a.actor));
  const kinds = [...new Set(g.audit.map((a) => a.k))].sort();
  const who = mkEl("select", { "aria-label": "Filter by user" }, mkEl("option", { value: "", text: "Everyone" }), mkEl("option", { value: "-", text: "Unsigned (old app)" }),
    [...actors].map(([u, n]) => mkEl("option", { value: u, text: `${n} ${uidTag(u)}` })));
  who.value = SD.auditUser;
  const what = mkEl("select", { "aria-label": "Filter by action" }, mkEl("option", { value: "", text: "All actions" }), kinds.map((k) => mkEl("option", { value: k, text: k })));
  what.value = SD.auditKind;
  who.onchange = () => { SD.auditUser = who.value; renderServerSettings(); };
  what.onchange = () => { SD.auditKind = what.value; renderServerSettings(); };
  el.append(mkEl("div", { class: "row" }, who, what));
  const list = mkEl("ol", { class: "audit" });
  const rows = g.audit.filter((a) => (!SD.auditUser || (SD.auditUser === "-" ? !a.actor : a.actor === SD.auditUser)) && (!SD.auditKind || a.k === SD.auditKind)).slice(-500).reverse();
  for (const a of rows) {
    const n = a.actor ? nameOf(s, a.actor) : a.n;
    list.append(mkEl("li", {}, memberAvatar(n, a.actor || a.n),
      mkEl("div", {}, mkEl("div", {}, mkEl("b", { text: n }), " ", a.actor ? mkEl("span", { class: "uid", text: uidTag(a.actor) }) : mkEl("span", { class: "tag unverified", text: "unsigned" }), " " + a.desc),
        mkEl("div", { class: "muted small", text: new Date(a.at).toLocaleString() }))));
  }
  if (!rows.length) list.append(mkEl("li", { class: "muted", text: "Nothing yet." }));
  el.append(list);
  if (isOwner(s) || !g.secured) {
    const ign = mkEl("details", { class: "srv-card" }, mkEl("summary", { text: `${g.ignored} change${g.ignored === 1 ? " was" : "s were"} ignored (not allowed, unsigned or forged)` }));
    const il = mkEl("ol", { class: "audit" });
    for (const x of g.ignoredList.slice().reverse()) il.append(mkEl("li", {}, mkEl("div", {}, mkEl("div", {}, mkEl("b", { text: x.actor ? nameOf(s, x.actor) : x.n + " (unsigned)" }), ` tried ${x.k}: ${x.why}`), mkEl("div", { class: "muted small", text: new Date(x.at).toLocaleString() }))));
    ign.append(il);
    el.append(ign);
  }
}

function chAiTab(s, el, c) {
  const g = s.g, mode = chanAi(s, c.id), x = chanOf(g, c.id) || {};
  const manage = g.secured ? iCan(s, P.MANAGE_CHANNELS, c.id) : true;
  const bots = aiBots(s), name = "chai" + c.id;
  const radio = (v, l, d, off) => mkEl("label", { class: "check" + (off ? " off" : "") },
    mkEl("input", { type: "radio", name, value: v, checked: mode === v, disabled: off || !manage }),
    mkEl("span", {}, mkEl("b", { itext: l }), mkEl("br"), mkEl("small", { class: "muted", text: d })));
  const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": "ch-ai-save:" + c.id, onclick: async () => {
    const want = (el.querySelector(`input[name="${name}"]:checked`) || {}).value;
    if (!want || want === mode) return;
    const sure = await confirmBox(want === "members"
      ? { title: `Let AI read #${c.name}?`, text: "From now on this server's AI members (like Claude) can read and post here, and messages are sent to their AI provider to be answered. Everyone sees a warning. Messages sent while it was user only stay out of their reach: the channel gets a new key and the old one isn't passed on (so people who join later read from now on too).", ok: "Let AI read it" }
      : { title: `Make #${c.name} user only?`, text: "AI members lose access: the channel gets a new key they don't get. What they already read, they keep.", ok: "Make it user only" });
    if (!sure) return;
    await withFeedback(save, async () => { await sendGov(s, { k: "channel-settings", id: c.id, ai: want }); ckSoon(s, 300); }, { done: "Saved", fail: "Not saved" });
    renderChannelSettings();
  } });
  const i = AI_INFO[mode];
  el.append(srvCard("Who can read #" + c.name,
    mkEl("p", { class: "ai-now ai-now-" + mode, itext: `${ICON_EMOJI[i.icon]} ${i.label}: ${i.line}` }),
    c.plain ? encCard(s, c)
      : mkEl("div", { class: "ai-pick" },
        radio("none", "🛡 User only", g.prot ? "End-to-end encrypted. AI members never get this channel's key: they can't read it, post in it or see it, whatever their roles." : "Needs a protected server: in this one, anyone with the invite link can read every channel.", !g.prot),
        radio(g.prot ? "members" : "legacy", g.prot ? "🤖 AI + users" : "🔐 Encrypted", g.prot ? "Encrypted against the database and outsiders, but AI members can read and post. Everyone sees a warning in the channel." : "Unprotected server: anyone with the invite link can read it, AI included.", !g.prot)),
    !c.plain && manage && g.prot ? saveBar(save, { discard: () => renderChannelSettings() }) : null,
    !c.plain && g.prot && !manage ? mkEl("p", { class: "muted", text: "You need Manage channels to change this." }) : null,
    mkEl("details", {}, mkEl("summary", { text: `AI members in this server: ${bots.length}` }),
      mkEl("p", { class: "muted small", text: bots.map((r) => dispName(s, r.uid, r.name)).join(", ") || "none" }),
      mkEl("p", { class: "muted small", text: "Bots like Claude's MCP server say they're AI themselves. Someone who doesn't can be marked: right-click them → Mark as AI member." }))));
  // the AI helper: separate from who reads the channel
  const sw = mkEl("input", { type: "checkbox", checked: !!x.aiHelper, disabled: !manage });
  sw.onchange = () => withFeedback(null, () => sendGov(s, { k: "channel-settings", id: c.id, aiHelper: sw.checked }), { done: sw.checked ? "AI helper allowed here" : "AI helper off here", fail: "Not changed" }).then(() => renderChannelSettings());
  el.append(srvCard("✨ AI helper",
    mkEl("label", { class: "check" }, sw, mkEl("span", {}, mkEl("b", { text: "Allow the AI helper" }), mkEl("br"),
      mkEl("small", { class: "muted", text: "Lets people use their own AI key here through a plugin (the AI helper: drafts with /ai, Catch up), and in its threads. Off by default." }))),
    mkEl("p", { class: "muted small", text: mode === "none"
      ? "Never in a user-only channel: Hive refuses every AI request there, whatever this switch says."
      : "With it on, such a plugin can also send messages from here to the person's AI provider, if they let it read the channel." }),
    mkEl("p", { class: "muted small", text: "Kept by every Hive app of this version, not by encryption: older Hive apps don't know this setting and still offer the helper, and a modified app could copy messages anyway." }),
    !manage ? mkEl("p", { class: "muted", text: "You need Manage channels to change this." }) : null));
}

function srvBots(s, el) {
  const bots = aiBots(s), mayAny = iCan(s, P.MANAGE_SERVER) && !isBotIn(s.g, s.me);
  const search = bots.length ? mkEl("input", { type: "search", class: "bot-search", placeholder: "Filter abilities and commands…", "aria-label": "Filter abilities and commands", value: BD.q }) : null;
  if (search) search.oninput = () => { BD.q = search.value; botFilter(el); };
  el.append(srvCard("Bots",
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
  const name = dispName(s, uid, r.name), fid = "bot-" + uid.replace(/[^\w-]/g, "");
  const twin = bots.some((b) => b.uid !== uid && dispName(s, b.uid, b.name).toLowerCase() === name.toLowerCase());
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
    may && saveBar(save, { before: reset, cls: "bot-foot", dirty: () => (!saved ? "Not saved yet" : !botSame(d, saved) && "Unsaved changes"), // (save bar)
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

const baAgo = (ms) => { const d = Math.round((ms - baNow()) / 3600e3); return d >= 48 ? `in ${Math.round(d / 24)} days` : d >= 1 ? `in ${d} hours` : "within the hour"; };
function baItem(s, p, now) {
  const st = propState(p, now), steps = baSteps(s, p.acts), bot = dispName(s, p.by, nameOf(s, p.by));
  const why = st === "pending" ? baDecideWhy(s, p) : null, self = st === "pending" && !why ? propSelfWhy(s.g, p.by, p.acts) : null, dry = st === "pending" && !why && !self ? baDryAll(s, p) : null;
  const li = mkEl("li", { class: "ba-item ba-" + st, "data-prop": String(p.id) },
    mkEl("div", { class: "ba-head" }, memberAvatar(bot, p.by, "avatar sm", s), mkEl("b", { text: bot }), mkEl("span", { class: "tag bot-tag", text: "BOT" }),
      mkEl("span", { class: "us-pill " + (st === "approved" ? "ok" : st === "pending" ? "warn" : st === "rejected" ? "bad" : ""), text: { pending: "Waiting", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn", expired: "Expired" }[st] }),
      mkEl("span", { class: "muted small", text: `asked ${new Date(p.at - CLOCK.off).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${st === "pending" ? " · expires " + baAgo(p.at + PROP_TTL) : ""}` })),
    p.why && mkEl("p", { class: "ba-why-text", text: "“" + p.why + "”" }),
    mkEl("ol", { class: "ba-steps" }, ...steps.map((x) => mkEl("li", { class: x.danger ? "ba-danger" : "", text: x.text }))));
  if (p.done) {
    const d = p.done;
    li.append(mkEl("p", { class: "muted small", text: `${d.w ? "Withdrawn by the bot" : (d.ok ? "Approved" : "Rejected") + " by " + nameOf(s, d.by)} · ${new Date(d.at - CLOCK.off).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${d.note ? " · " + d.note : ""}` }));
  }
  if (st !== "pending") return li;
  const ok = mkEl("button", { type: "button", class: "primary", text: "Approve", disabled: !!(why || self || dry), title: why || (self ? "Can't be approved: " + self : dry ? "Approving would fail now: " + refusalText(dry) : "Do this now, as you") });
  const no = mkEl("button", { type: "button", text: "Reject", disabled: !!why, title: why || "Turn it down (the bot sees it)" });
  ok.onclick = async () => {
    if (steps.some((x) => x.danger) && !(await confirmBox({ title: `Approve ${bot}'s request?`, text: "This happens as you, with your permissions:", ok: "Approve",
      extra: () => mkEl("ul", { class: "ba-steps" }, ...steps.map((x) => mkEl("li", { class: x.danger ? "ba-danger" : "", text: x.text }))) }))) return;
    await withFeedback(ok, () => baApprove(s, p), { busy: "Applying…", fail: "Not approved" });
    if (SD.s === s) renderServerSettings();
  };
  no.onclick = async () => { await baReject(s, p); if (SD.s === s) renderServerSettings(); };
  if (why || self || dry) li.append(mkEl("p", { class: "muted small ba-cant", itext: "🔒 " + (why || (self ? `Can't be approved: ${self}. A bot never gets more rights through an approval; reject it.` : "Approving would fail now: " + refusalText(dry) + ".")) }));
  li.append(mkEl("div", { class: "row end ba-acts" }, no, ok));
  return li;
}
function srvApprovals(s, el) {
  const g = s.g, now = baNow(), audit = iCan(s, P.VIEW_AUDIT_LOG);
  const direct = aiBots(s).filter((r) => { const c = botCfgOf(s, r.uid); return c && c.on && c.direct; });
  el.append(srvCard("Bot approvals",
    mkEl("p", { class: "muted", text: "Bots can't change this server by themselves. When a bot (like Claude's MCP server) wants to create or change channels, categories or roles, give or take roles, time out, kick or ban someone, change a nickname or the server's settings, or make an invite, its request waits here. Approving does it as you: your app posts each step, signed by you, with your permissions." }),
    mkEl("p", { class: "muted small", text: "Who may approve: whoever has the permission every step needs (Manage channels, Manage roles, Kick / Ban / Timeout members, Manage nicknames, Manage server, Create invite). Requests expire after 7 days. A request that would give the bot itself more rights can't be approved. What bots may ask for at all: Server settings → Bots → Management (risky)." }),
    direct.length > 0 && mkEl("p", { class: "pl-warn", itext: `⚠ "Apply without approval" is on for ${direct.map((r) => dispName(s, r.uid, r.name)).join(", ")}: its changes happen at once (only with its own roles' permissions) and only show in the history below.` })));
  const pend = baAll(s).filter((p) => propState(p, now) === "pending").reverse();
  const list = mkEl("ol", { class: "ba-list" }, ...pend.map((p) => baItem(s, p, now)));
  if (!pend.length) list.append(mkEl("li", { class: "muted", text: "Nothing is waiting. When a bot asks to change something, it shows here." }));
  el.append(srvCard(`Waiting for approval (${pend.length})`, list));
  if (!audit) { el.append(srvCard("History", mkEl("p", { class: "muted", text: "You need View audit log to see what was approved, rejected or done by bots before." }))); return; }
  const hist = baAll(s).filter((p) => propState(p, now) !== "pending").map((p) => ({ at: p.done ? p.done.at : p.at + PROP_TTL, el: () => baItem(s, p, now) }));
  for (const a of g.audit) if (a.actor && BOT_MGMT[a.k] && isBotIn(g, a.actor)) hist.push({ at: Date.parse(a.at) || 0, el: () => mkEl("li", { class: "ba-item ba-direct" },
    mkEl("div", { class: "ba-head" }, memberAvatar(nameOf(s, a.actor), a.actor, "avatar sm", s), mkEl("b", { text: nameOf(s, a.actor) }), mkEl("span", { class: "tag bot-tag", text: "BOT" }),
      mkEl("span", { class: "us-pill warn", text: "Applied directly" }), mkEl("span", { class: "muted small", text: new Date(a.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) })),
    mkEl("p", { class: "ba-why-text", text: a.desc })) });
  hist.sort((x, y) => y.at - x.at);
  const hl = mkEl("ol", { class: "ba-list" }, ...hist.slice(0, 200).map((x) => x.el()));
  if (!hist.length) hl.append(mkEl("li", { class: "muted", text: "Nothing yet." }));
  el.append(srvCard(`History (${hist.length})`, hl));
}

// (settings regroup) Server settings → Privacy → Read receipts: the same setting as the server menu's "Message
// receipts…" (receiptsMenu), as a page next to View-once mode and Edit history. Same event, same rules.
function srvReceipts(s, el) {
  const now = receiptsMode(s), manage = canManageServer(s, s.me);
  const name = usId();
  const opt = (k, text) => mkEl("label", { class: "check" },
    mkEl("input", { type: "radio", name, value: k, checked: now === k, disabled: !manage || !!s.vo, onchange: async () => {
      if (k === receiptsMode(s)) return;
      await withFeedback(null, () => sendGov(s, { k: "server-setting", key: "receipts", value: k }), { done: "Message receipts: " + RECEIPTS[k], fail: "Setting not changed" });
      if (SD.s === s) renderServerSettings(); // a refused one goes back to what it is
    } }), mkEl("span", {}, mkEl("b", { text: RECEIPTS[k] }), mkEl("br"), mkEl("small", { class: "muted", text })));
  const p = (text, cls = "muted") => mkEl("p", { class: cls, text });
  el.append(srvCard("Read receipts",
    p("What the sender of a message sees about who got it. Everyone in the server sees this setting."),
    mkEl("div", { class: "inv-appr" }, // (the join-approval radios' look)
      opt("delivered", "✓✓ when the message reached someone. Nobody's Hive reports what they've read."),
      opt("read", "Also who read it: every member's Hive tells the sender when a message was on their screen.")),
    s.vo ? mkEl("p", { class: "warn-text" }, "Locked to " + RECEIPTS.read + " while View-once mode is on: that's how messages know when to disappear. ",
      mkEl("button", { type: "button", class: "link-btn", text: "View-once mode", onclick: () => { SD.tab = "viewonce"; renderServerSettings(); } })) : null,
    !manage && p("Only people who can manage the server can change this."),
    p("Also in the server's right-click menu: Message receipts. Your own overview of every server: Settings → Privacy & Safety → Read receipts.")));
}

// --- Server settings → View-once mode
function srvViewOnce(s, el) {
  const vo = s.vo, manage = canManageServer(s, s.me), cfg = vo || VO_DEF;
  const opts = (list, v) => list.map((x) => mkEl("option", { value: String(x), text: fmtTtl(x), selected: x === v }));
  const tog = mkEl("input", { type: "checkbox", class: "us-switch", role: "switch", checked: !!vo, disabled: !manage, "aria-label": "View-once mode" }); // (settings regroup) a switch: it applies at once
  const grace = mkEl("select", { disabled: !manage, "aria-label": "Disappear after seen" }, opts(VO_GRACE, cfg.grace));
  const max = mkEl("select", { disabled: !manage, "aria-label": "At the latest after" }, opts([...(DEMO ? [VO_MAX_DEMO] : []), ...VO_MAX], cfg.max));
  // a toggle and two menus: the outcome as a toast; a refused change goes back to what it is
  const send = async (on) => {
    const ok = await withFeedback(null, () => sendGov(s, { k: "server-setting", key: "viewonce", value: on ? "on" : "off", ...(on ? { grace: Number(grace.value), max: Number(max.value) } : {}) }),
      { done: on ? `View-once mode: messages disappear ${fmtTtl(Number(grace.value))} after everyone saw them` : "View-once mode is off for new messages", fail: "Not changed" });
    if (!ok && SD.s === s) renderServerSettings();
  };
  tog.onchange = () => send(tog.checked);
  grace.onchange = max.onchange = () => { if (s.vo) send(true); };
  const p = (text) => mkEl("p", { class: "muted", text });
  el.append(srvCard("Disappear after seen",
    mkEl("label", { class: "check vo-toggle" }, tog, mkEl("span", { text: vo ? "On: new messages disappear once they've been seen" : "Off" })),
    mkEl("div", { class: "inv-opts" },
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Disappear after seen" }), grace),
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "At the latest after" }), max)),
    !manage && p("Only people who can manage the server can change this."),
    VO.sql === false && mkEl("p", { class: "warn-text", text: "setup-viewonce.sql isn't run in the database yet: seen messages are hidden on time, but their rows are only deleted at the fallback time." })));
  el.append(srvCard("How it works",
    p(`A message sent while this is on disappears for everyone ${fmtTtl(cfg.grace)} after every member who can see its channel has seen it (everyone in the server who isn't the sender, hasn't left or been removed, joined before it was sent and has access to that channel; in a private channel only the people with access). The sender sees "Seen by everyone · disappears in …" with a countdown.`),
    p(`Whoever has seen someone else's message also loses it from their own screens ${fmtTtl(cfg.grace)} after they saw it, on all their devices, even while others still haven't seen it. In a one-on-one server both happen at the same moment.`),
    p(`Seen means: the message was on the screen of a visible, focused Hive window (or Claude read it through the Hive MCP server). Messages that not everyone sees, for example because someone is away or uses an older Hive, still disappear ${fmtTtl(cfg.max)} after they were sent. Disappearing-message timers and the ⏱ button still apply; the earliest time wins.`),
    p("While this is on, read receipts are on for the whole server and can't be turned off: every member's Hive reports what they've seen, and every message shows who has seen it."),
    p("Edits, reactions, pins, threads and replies to it go with the message. Saving and forwarding are off for these messages. Nobody can prevent screenshots, photos of the screen or copied text."),
    p("Turning it off only changes new messages: what was sent while it was on still disappears after it's seen, and nothing that disappeared comes back."),
    p("In the database a disappeared message is deleted soon after (with setup-viewonce.sql and setup-disappearing.sql run), or at the latest at its fallback time.")));
}

function srvEditHist(s, el) {
  const owned = !!s.g.secured, manage = owned && canManageServer(s, s.me), on = !!s.eh;
  const tog = mkEl("input", { type: "checkbox", class: "us-switch", role: "switch", checked: on, disabled: !manage, "aria-label": "Show edit history" }); // (settings regroup) a switch: it applies at once
  tog.onchange = async () => {
    const ok = tog.checked ? await ehConfirm(s)
      : await withFeedback(null, () => sendGov(s, { k: "server-setting", key: "edithist", value: "off" }), { done: "Edit history is off: earlier versions are hidden again", fail: "Not changed" });
    if (!ok && SD.s === s) renderServerSettings(); // cancelled or refused: back to what it is
  };
  const last = [...s.g.audit].reverse().find((a) => a.k === "server-setting" && / edit history/.test(a.desc || ""));
  const p = (text, cls = "muted") => mkEl("p", { class: cls, text });
  el.append(srvCard("Edit history",
    p(EH_WARN, "warn-text"),
    mkEl("label", { class: "check vo-toggle" }, tog, mkEl("span", { text: on ? "On: members can click (edited) to see what a message said before" : "Off: earlier versions stay hidden (the default)" })),
    on && last && p(`Turned on by ${last.actor ? nameOf(s, last.actor) : last.n}, ${fmtWhen(last.at)}.`),
    !owned && p("Only in a server with an owner (claim ownership first), so that only people who can manage the server can turn it on."),
    owned && !manage && p("Only people who can manage the server can change this.")));
  el.append(srvCard("What it does",
    p("Only edits made while this is on are shown. Edits from before it was turned on stay hidden, and so do edits made while it was off."),
    p("Turning it off hides all earlier versions again right away. Deleted messages stay deleted, with no history."),
    p("Turning it on or off is in the audit log, and while it's on every channel header says \"Edit history visible\", so nobody is surprised."),
    p("It changes what Hive shows, not what is stored: every edit is already kept as an encrypted row that members' apps can read. Turning it off doesn't delete anything, and a modified app could show old versions anyway.")));
}

// --- Server settings → Emoji
function srvEmoji(s, el) {
  const list = cemoList(s), may = mayEmoji(s);
  const nameIn = mkEl("input", { maxLength: 32, placeholder: "name (optional: else from the file name)", "aria-label": "Name for the new emoji", autocomplete: "off", spellcheck: "false" });
  const file = mkEl("input", { type: "file", accept: [...CEMO_TYPES].join(","), class: "cemo-file", hidden: true, "aria-label": "Emoji picture" });
  const up = mkEl("button", { type: "button", class: "primary", text: "Upload emoji", "data-fb": "cemo-upload", disabled: !may || list.length >= CEMO_MAX, onclick: () => file.click() });
  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    if (!CEMO_TYPES.has(f.type)) return toast("Pick a PNG, JPEG, GIF or WebP picture");
    const typed = nameIn.value.trim();
    let name = cemoName(typed || f.name);
    if (typed && name !== typed.toLowerCase()) return toast("Names are 2 to 32 letters, digits or _");
    if (!name) name = "emoji";
    const taken = new Set(cemoList(s).map((x) => x.name));
    if (taken.has(name)) {
      if (typed) return toast(`There's already an emoji called :${name}:`);
      for (let i = 2; taken.has(name); i++) name = name.slice(0, 32 - String(i).length - 1) + "_" + i;
      if (taken.has(name) || !CEMO_NAME.test(name)) return toast("Give it a name first");
    }
    let bytes = null;
    if (f.type === "image/gif" && f.size <= CEMO_GIF_MAX) {
      bytes = new Uint8Array(await f.arrayBuffer());
      if (bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46) return toast("That picture can't be read");
    } else {
      const blob = await cropImage(f, { w: CEMO_PX, h: CEMO_PX, title: "Crop the emoji" });
      if (!blob) return;
      bytes = new Uint8Array(await blob.arrayBuffer());
    }
    const ok = await withFeedback(up, async () => {
      const img = await uploadImage(s, bytes, false);
      await sendGov(s, { k: "emoji", id: rand(9), name, img });
      return `Added :${name}:`;
    }, { busy: "Uploading…", fail: "Not added" });
    if (ok) { nameIn.value = ""; renderServerSettings(); }
  };
  const rows = mkEl("div", { class: "cemo-list" });
  for (const em of list) {
    const nm = mkEl("input", { value: em.name, maxLength: 32, disabled: !may, "aria-label": `Name of :${em.name}:`, autocomplete: "off", spellcheck: "false" });
    const save = mkEl("button", { type: "button", text: "Rename", "data-fb": "cemo-ren-" + em.id, hidden: !may, onclick: () => withFeedback(save, async () => {
      const n = nm.value.trim().toLowerCase();
      if (n === em.name) return "No change";
      if (!CEMO_NAME.test(n)) throw quietError("Names are 2 to 32 letters, digits or _");
      await sendGov(s, { k: "emoji", id: em.id, name: n });
      return "Renamed";
    }, { busy: "Saving…", fail: "Not renamed" }) });
    nm.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); save.click(); } };
    const del = mkEl("button", { type: "button", class: "ghost danger", text: "Delete", hidden: !may, onclick: async () => {
      if (await confirmBox({ title: `Delete :${em.name}:?`, text: "Messages and reactions that use it show :" + em.name + ": as text from then on.", ok: "Delete",
        run: () => sendGov(s, { k: "emoji-delete", id: em.id }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } })) renderServerSettings();
    } });
    rows.append(mkEl("div", { class: "cemo-row", "data-id": em.id },
      mkEl("span", { class: "cemo-pic" }, cemoImg(s, em)),
      mkEl("div", { class: "cemo-name" }, may ? nm : mkEl("b", { text: ":" + em.name + ":" }),
        mkEl("small", { class: "muted", text: `by ${em.by ? nameOf(s, em.by) : "someone"}${em.at ? " · " + fmtDate(em.at) : ""}` })),
      may ? mkEl("div", { class: "cemo-acts" }, save, del) : null));
  }
  if (!list.length) rows.append(mkEl("p", { class: "muted", text: "No emoji yet." }));
  el.append(
    srvCard("Custom emoji",
      mkEl("p", { class: "muted", text: `Up to ${CEMO_MAX} pictures everyone here can use as :name: in messages and reactions, and pick from the emoji picker. Stored encrypted with the server's key, like the server icon.` }),
      may ? mkEl("div", { class: "cemo-up" }, nameIn, up, file) : mkEl("p", { class: "muted", text: "You need Manage emoji to add, rename or delete them." }),
      may ? mkEl("p", { class: "muted small", text: "PNG, JPEG, GIF or WebP. Cropped to a 128 px square; a GIF under 190 KB stays as it is (animated). Names: a-z, 0-9 and _." }) : null),
    srvCard(`Emoji — ${list.length} of ${CEMO_MAX}`, rows));
}

return { srvWelcome, srvOverview, chOverview, chPermsTab, chAccessTab, chOptionsTab, srvInvites, srvRoles, srvMembers, srvBans, srvAudit, chAiTab, srvBots, srvApprovals, srvReceipts, srvViewOnce, srvEditHist, srvEmoji };
});
