import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUCKET, dec, LONG_MAX, MAX_FILE, MAX_FILES, MAX_LEN } from "../../../src/shared/basics.js";
import { botWhy, propState } from "../../../src/shared/bots.js";
import { P } from "../../../src/shared/governance.js";
import { layerOf } from "../../../src/shared/keys.js";
import { oneEmoji } from "../../../src/shared/messages.js";
import { botConfigOut, botRateRefuse, botRefuse, botSentNote } from "../bots.mjs";
import { context, downloadsDir, readConfig, saveName, serverEntries, writeConfig } from "../config.mjs";
import { fail, log, MAX_IMAGE, MAX_TEXT, secretFrom, unb64u } from "../core.mjs";
import { aesKey, decryptFile, inviteFrom } from "../crypto.mjs";
import { brakeAfter, brakeCheck, rest, withTimeout } from "../db.mjs";
import { fileType, looksText, sniffImage, vofText } from "../files.mjs";
import { chanRefuse, iCan, inRoster, mayRead } from "../gov.mjs";
import { LATER_MAX, LATER_MIN, nowSrv, PER_MSG_MAX, PER_MSG_MIN, voNow } from "../identity.mjs";
import { checkPending, joinInviteTool, pendingJoins } from "../joining.mjs";
import { ckVerKey, epochKey, locked } from "../keys.mjs";
import {
  feedAfter, feedCatchUp, feedCovers, feedDownError, feedNewest, feedNext, feedOf, feedSettle, laterNext, SETTLE_MS,
  tsNorm, tsOut,
} from "../live.mjs";
import { propOut } from "../manage.mjs";
import {
  buildChannel, buildNew, checkOwn, decodeRow, expired, fetchMessage, fmtMsg, laterDue, leftOut, loadHistory, markSeen,
  messageNow,
} from "../messages.mjs";
import { metaReplaySoon, refreshMeta } from "../meta.mjs";
import { ensureMember, insert, insertMeta, knock, mayWrite, needPerm } from "../posting.mjs";
import {
  allServers, chanRef, findChannel, label, resetShown, resetText, resolve, serverState, shortId,
} from "../servers.mjs";
import { channelFlags, checkText, intArg, sameExp, serverFlags, timeArg } from "../tool-args.mjs";
import { CHANNEL, MSG_ID, READS, RO, SERVER } from "./schema.mjs";

// ---------- tools: servers, channels and messages (read, send, react, edit, delete, search, wait, files) ----------
export const CHAT_TOOLS = [
  {
    name: "hive_list_servers", title: "List Hive servers",
    description: "List the Hive chat servers this MCP server can access (from its config file), with their channels, whether they are protected and whether this MCP server has their current key. Start here to learn the server and channel names to use in the other hive_* tools. It also looks whether pending joins (protected servers joined with an invite link) were let in; one that was is added to the config and gets this MCP server's roster entry.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: READS,
    async run(ctx, a, { signal }) {
      const pend = pendingJoins(ctx.conf).length ? await checkPending(ctx, signal) : null;
      if (pend && pend.joined.length) ctx = context();
      const list = ctx.secrets.length ? await allServers(ctx, signal) : [];
      const out = {
        ...(ctx.resetNotice ? { reset: resetText(ctx.resetNotice, ctx.path) } : {}),
        posting_as: ctx.name,
        ...(list.length ? { my_id: list[0].me } : {}),
        servers: list.map((s) => ({ name: label(s), id: shortId(s), owned: !!s.g.secured, ...serverFlags(s), channels: s.chOrder.map((id) => "#" + s.channels.get(id).name) })),
      };
      if (pend && pend.joined.length) out.joined = pend.joined.map((n) => `Let in: "${n}" (added to the config).`);
      if (pend && pend.waiting.length) out.pending_joins = pend.waiting;
      if (!list.length) out.note = `No servers configured. Use hive_add_server with an invite link, or edit ${ctx.path}.`;
      if (ctx.bad.length) out.warning = `Config entries ${ctx.bad.join(", ")} under "servers" are not valid invite links and were skipped.`;
      for (const s of out.servers) if (!s.channels.length) s.note = "No channels found. A brand-new or wrong invite link looks like this.";
      if (ctx.resetNotice) resetShown(ctx.path); // told once
      return out;
    },
  },
  {
    name: "hive_list_channels", title: "List channels",
    description: "List the channels of one Hive server: name, id, topic, and whether it is end-to-end encrypted (normal channels) or a plaintext \"Claude channel\". In an owned server, bot_config says what this MCP server (a bot) may do there, from the server's Server settings → Bots: paused, abilities (read, post, react, edit, issues, ...), the commands people may use with it (/<word> ...), the channels it is active in (ids; null = all its AI mode allows), its rate (messages a minute per channel); configured: false means nobody set it up (only roles and AI modes limit it). A channel it isn't active in has bot_off with the reason.",
    inputSchema: { type: "object", properties: { server: SERVER }, additionalProperties: false }, annotations: RO,
    async run(ctx, a, { signal }) {
      const { srv } = await resolve(ctx, a, signal, { channel: false });
      return {
        server: label(srv),
        channels: srv.chOrder.map((id) => { const c = srv.channels.get(id); return { name: "#" + c.name, id: chanRef(c), encrypted: !c.plain, ...(c.topic ? { topic: c.topic } : {}), ...channelFlags(srv, c) }; }),
        ...(srv.g.secured ? { bot_config: botConfigOut(srv, ctx.name) } : {}), // what this bot may do here (Server settings → Bots)
      };
    },
  },
  {
    name: "hive_read", title: "Read channel",
    description: "Read recent messages of a Hive channel, oldest first, as they currently look in the app (edits, deletes and reactions applied; what the app hides isn't there, and in a forum or media channel only the posts are, without their threads). Each message has id, time, author, text, and when present reply_to (with a snippet of the original), reactions, edited, pinned, attachments (index/name/type/size; fetch one with hive_get_attachment), disappears_at (a disappearing message; once that time has passed it is gone and not returned). The text [GIF] is a message that is only the link of a GIF: people see the picture. A view-once attachment (a photo, video or file sent with \"view once\" in the app) is never fetched or shown here: the message has view_once_attachment: {what, count, opened_by, opened_by_ids} and its text says \"[view-once photo: …]\"; it is gone once everyone has opened it in the app, at the latest 7 days after it was sent. In a server with view-once mode on, messages have view_once: true, seen_by and seen_by_ids, and reading them here counts as seeing them (a small signed \"seen\" row is posted, so this tool writes in such servers): they disappear for you shortly after, and for everyone once everyone has seen them. Messages you sent through this tool have mine: true (reply_to too, when the original is yours); author_bot: true marks authors whose roster entry is a bot. In a channel with issue mode on, every message has issue: {status: open, doing (in progress), done, wontfix, or null (not an issue); archived: true|false} (archived issues are hidden in the app's main view). A dice roll (/roll in the app) has dice: {spec, sides, rolls, mod, total}, made by the roller's app; its text is the same in words. A poll has poll: {question, multiple_answers, ends_at?, ended, total_votes, answers: [{text, votes, percent, by (voters' names), by_ids, mine?}]}; an anonymous poll has anonymous: true and no names at all (nobody can tell who voted, this tool included). Vote with hive_poll. A role picker (an admin's \"Pick your roles\" card in the app, members click it to take roles) has role_picker: [{group, pick_one, roles: [{name, mine?}]}] as the roles are set up now, and its text says the same (this bot never picks roles for itself). A checklist has checklist: {title, others_can_add, done, total, items: [{key, text, done, ...}]}; tick, add or remove items with hive_checklist. greentext: true means the sender writes 4chan-style: lines starting with \">\" are greentext (the \">\" is part of the text, not a quote) and \">>12345\" points to message 12345. verified: true means the message is signed and author_id is provably its sender; author is the name the server knows for that id (nickname, when present: what people see for them in this server; claimed_name, when present: somebody else's name, which the message itself claims: proof of nothing). Two people can have the same name, so go by the ids; not_a_member: true marks a signed message from someone who isn't in the server (an open channel takes rows from anyone with its link); forwarded_from: where the sender's app says the message was forwarded from (nothing proves it, except with an author_id: then it is from the original itself); in an owned server (owned: true) unsigned messages from old app versions show with verified: false, and unsigned or forged edits, deletes and reactions are ignored. Messages scheduled by others (send later) don't appear before their time; then they show with that time as their time. Your own scheduled ones show with scheduled_for (cancel with hive_delete). To page back, pass the id of the oldest message you have as `before`.",
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, channel: CHANNEL,
        limit: { type: "integer", minimum: 1, maximum: 200, default: 30, description: "How many messages to return (the most recent ones before `before`)." },
        before: { type: "string", description: "Only messages older than this: a message id or an ISO time. Omit for the latest messages." },
      },
      required: ["channel"], additionalProperties: false,
    },
    annotations: READS,
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      botRefuse(srv, "read", ch); // (bot settings)
      const limit = intArg(a.limit, 30, 1, 200);
      const before = await timeArg(ctx, srv, ch, a.before, "before", signal);
      const h = await loadHistory(ctx, srv, ch, { before, need: limit + 1, signal });
      const b = buildChannel(srv, ch, h.events);
      const visible = b.msgs.filter((m) => !m.deleted && (!before || m.at < before));
      const shown = visible.slice(-limit);
      if (!before && h.latest) srv.cursors.set(ch.room, h.latest);
      await markSeen(ctx, srv, ch, shown, signal); // view-once: reading it is seeing it
      return {
        server: label(srv), channel: "#" + ch.name, encrypted: !ch.plain, owned: !!srv.g.secured, ...(ch.topic ? { topic: ch.topic } : {}),
        messages: shown.map((m) => fmtMsg(srv, m, b)),
        has_older: visible.length > limit || (h.more && !(ch.clearTo && h.events.some((e) => Number(e.id) <= ch.clearTo))), // a cleared channel: nothing before the cut
        ...(shown.length ? { oldest_id: shown[0].id } : {}),
        ...(h.lockedRows ? { unreadable_rows: `${h.lockedRows} row(s) are sealed with a key this MCP server doesn't have (a server key version from before it was let in that nobody shared, a newer one it wasn't given, or a private channel's own key).` } : {}),
      };
    },
  },
  {
    name: "hive_send", title: "Send message",
    description: "Post a message in a Hive channel, as the name from the config (default \"Claude\"). Optionally send it later (send_at). Text up to 2000 characters, or up to 10000 if this identity has a role with Send long messages in that server (a longer text without it is refused, since every app would cut it to 2000); Hive renders **bold**, *italic*, `code`, ```code blocks```, > quotes, ||spoilers|| and @name mentions. Optionally reply to a message by id. Optionally make it a disappearing message (disappear_after_seconds); in a channel with a disappearing-messages timer every message disappears after that timer anyway (the shorter of the two wins). Refused, and nothing is sent, while the channel's slowmode holds this MCP server back (the error says for how long) and in forum and media channels (the app shows only posts there, and this MCP server can't start one).",
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, channel: CHANNEL, text: { type: "string", minLength: 1, maxLength: LONG_MAX, description: "The message text." }, reply_to: { ...MSG_ID, description: "Optional: id of the message this replies to." },
        disappear_after_seconds: { type: "integer", minimum: PER_MSG_MIN, maximum: PER_MSG_MAX, description: "Optional: the message disappears for everyone after this many seconds (60 to 604800 = 7 days), and is deleted from the database." },
        send_at: { type: "string", description: "Optional: send later. An ISO time (e.g. 2026-11-20T09:00:00+01:00), 1 minute to 30 days from now. The message is stored now and shows for everyone at that time, nobody has to be online then; until then hive_read shows it to you with scheduled_for, and hive_delete cancels it. Disappearing timers count from that time. Not in servers with view-once mode." },
      },
      required: ["channel", "text"], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const text = checkText(a.text);
      botRefuse(srv, "msg", ch); // (bot settings)
      if (a.disappear_after_seconds != null && a.disappear_after_seconds !== "") botRefuse(srv, "disappear", ch);
      if (/(^|[^\w@])@(everyone|here)(?![\w])/i.test(text)) botRefuse(srv, "everyone", ch);
      botRateRefuse(srv, ch);
      await mayWrite(ctx, srv, signal);
      needPerm(srv, ch, P.SEND, "send messages");
      if (text.length > MAX_LEN && !(srv.g.secured && iCan(srv, P.LONG_MESSAGES, ch.id)))
        fail(`text is ${text.length} characters; this MCP server may send ${MAX_LEN} per message in "${label(srv)}" (over that needs a role with Send long messages${srv.g.secured ? "" : ", and this server has no owner, so nobody has it"}). Every app would cut it to ${MAX_LEN}. Split it into several messages.`);
      let after = null;
      if (a.disappear_after_seconds != null && a.disappear_after_seconds !== "") {
        after = Math.floor(Number(a.disappear_after_seconds));
        if (!Number.isFinite(after) || after < PER_MSG_MIN || after > PER_MSG_MAX) fail(`disappear_after_seconds must be ${PER_MSG_MIN} to ${PER_MSG_MAX} (7 days).`);
      }
      const payload = { k: "msg", t: text };
      if (a.send_at != null && a.send_at !== "") { // send later
        const at = Date.parse(String(a.send_at));
        if (!Number.isFinite(at)) fail(`send_at must be an ISO time like 2026-11-20T09:00:00+01:00.`);
        const left = at - nowSrv(); // the database's clock
        if (left < LATER_MIN - 2000) fail(`send_at must be at least a minute from now (now is ${new Date(nowSrv()).toISOString()}).`);
        if (left > LATER_MAX) fail("send_at must be at most 30 days from now.");
        if (voNow(srv)) fail("Send later is off in this server: view-once mode is on.");
        payload.at = Math.round(at);
      }
      if (a.reply_to != null && a.reply_to !== "") {
        const orig = await fetchMessage(ctx, srv, ch, a.reply_to, signal);
        payload.re = orig.id;
        if (orig.exp) payload.rex = orig.exp; // the app's "replying to" line can say it disappeared
      }
      const vo = voNow(srv); // view-once mode: gone once seen, at the latest after its fallback time
      const base = payload.at || nowSrv(); // send later: timers count from its time
      const exps = [after && base + after * 1000, ch.ttl && base + ch.ttl * 1000, vo && base + vo.max * 1000].filter(Boolean);
      if (exps.length) payload.exp = Math.round(Math.min(...exps));
      if (payload.at && payload.exp > nowSrv() + LATER_MAX) fail(`With a disappearing timer of ${Math.round((payload.exp - payload.at) / 3600e3)} h it would be deleted more than 30 days from now, which the database doesn't take. Pick an earlier send_at.`);
      const row = await insert(ctx, srv, ch, payload, signal);
      botSentNote(srv, ch); // (bot settings: its rate)
      const out = { sent: true, id: String(row.id), time: row.created_at, server: label(srv), channel: "#" + ch.name, as: ctx.name };
      if (payload.at) out.scheduled_for = new Date(payload.at).toISOString(); // send later: shown to everyone then
      if (vo) out.view_once = `View-once mode is on: it disappears ${vo.grace} s after everyone has seen it (at the latest at disappears_at).`;
      if (payload.exp) {
        out.disappears_at = new Date(payload.exp).toISOString();
        if (!row.dbExpiry) out.note = "Hidden for everyone at that time, but the database doesn't delete it: setup-disappearing.sql isn't run.";
      }
      return out;
    },
  },
  {
    name: "hive_react", title: "React to message",
    description: "Add (on=true, default) or remove (on=false) an emoji reaction on a message.",
    inputSchema: {
      type: "object",
      properties: { server: SERVER, channel: CHANNEL, message_id: MSG_ID, emoji: { type: "string", description: "Exactly one Unicode emoji, e.g. \"👍\" or \"🎉\" (not a :shortcode:)." }, on: { type: "boolean", default: true, description: "true adds the reaction, false removes yours." } },
      required: ["channel", "message_id", "emoji"], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const e = oneEmoji(typeof a.emoji === "string" ? a.emoji.trim() : a.emoji);
      if (!e) fail(`"${a.emoji}" is not a single emoji. Pass one Unicode emoji such as 👍.`);
      botRefuse(srv, "react", ch); // (bot settings)
      const m = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      await mayWrite(ctx, srv, signal);
      needPerm(srv, ch, P.REACT, "add reactions");
      const on = a.on !== false;
      await insert(ctx, srv, ch, { k: "react", ref: m.id, e, on, ...sameExp(m) }, signal);
      return { ok: true, message_id: m.id, emoji: e, on };
    },
  },
  {
    name: "hive_edit", title: "Edit own message",
    description: "Change the text of a message you (this MCP server) sent earlier. Others' messages can't be edited.",
    inputSchema: {
      type: "object",
      properties: { server: SERVER, channel: CHANNEL, message_id: MSG_ID, text: { type: "string", minLength: 1, maxLength: LONG_MAX, description: "The new full text." } },
      required: ["channel", "message_id", "text"], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const text = checkText(a.text);
      botRefuse(srv, "edit", ch); // (bot settings)
      const m = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      checkOwn(srv, m, "edited");
      await mayWrite(ctx, srv, signal);
      needPerm(srv, ch, P.VIEW_CHANNEL, "edit messages");
      if (text.length > MAX_LEN && !(srv.g.secured && iCan(srv, P.LONG_MESSAGES, ch.id))) fail(`text is ${text.length} characters; this MCP server may use ${MAX_LEN} in "${label(srv)}" (more needs Send long messages). Every app would cut it.`);
      await insert(ctx, srv, ch, { k: "edit", ref: m.id, t: text, ...sameExp(m) }, signal); // an edit keeps the expiry
      return { ok: true, edited: m.id };
    },
  },
  {
    name: "hive_delete", title: "Delete own message",
    description: "Delete a message you (this MCP server) sent earlier. Others' messages can't be deleted.",
    inputSchema: { type: "object", properties: { server: SERVER, channel: CHANNEL, message_id: MSG_ID }, required: ["channel", "message_id"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      botRefuse(srv, "del", ch); // (bot settings)
      const m = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      checkOwn(srv, m, "deleted");
      await mayWrite(ctx, srv, signal);
      needPerm(srv, ch, P.VIEW_CHANNEL, "delete messages");
      await insert(ctx, srv, ch, { k: "del", ref: m.id, ...sameExp(m) }, signal);
      return { ok: true, deleted: m.id };
    },
  },
  {
    name: "hive_search", title: "Search channel",
    description: "Search the latest few hundred messages of a channel (messages are encrypted, so this searches locally) for a word or phrase in the text, author name or attachment names. Case-insensitive. Returns matches newest first.",
    inputSchema: {
      type: "object",
      properties: { server: SERVER, channel: CHANNEL, query: { type: "string", minLength: 1, description: "Text to look for." }, limit: { type: "integer", minimum: 1, maximum: 100, default: 20, description: "Max matches to return." } },
      required: ["channel", "query"], additionalProperties: false,
    },
    annotations: READS,
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      botRefuse(srv, "read", ch); // (bot settings)
      const needle = String(a.query || "").trim().toLowerCase();
      if (!needle) fail("query is empty.");
      const limit = intArg(a.limit, 20, 1, 100);
      const h = await loadHistory(ctx, srv, ch, { need: 500, maxRows: 2000, signal });
      const b = buildChannel(srv, ch, h.events);
      const live = b.msgs.filter((m) => !m.deleted);
      const hits = live.filter((m) => m.t.toLowerCase().includes(needle) || m.n.toLowerCase().includes(needle) || m.files.some((f) => f.name.toLowerCase().includes(needle)));
      const shown = hits.slice(-limit);
      await markSeen(ctx, srv, ch, shown, signal); // view-once: what it returns counts as seen
      return { server: label(srv), channel: "#" + ch.name, searched_messages: live.length, total_matches: hits.length, matches: shown.reverse().map((m) => fmtMsg(srv, m, b)) };
    },
  },
  {
    name: "hive_wait_for_messages", title: "Wait for new messages",
    description: "Wait (on live updates, not by polling) until someone else posts a new message in a channel, or anywhere in the server when channel is omitted, then return the new messages (oldest first), as they stand then: with an edit that came right after, without one that was deleted. Returns an empty list with timed_out: true after timeout_seconds. By default it waits for messages newer than what you last saw with hive_read / this tool in that channel (or newer than now); pass `since` to choose. Use the returned `cursor` as `since` next time to never miss anything. A message someone scheduled (send later) comes when it is due, if this MCP server saw it posted (here or in hive_read); hive_read always has it from then on. While this MCP server has management proposals waiting, a person approving or rejecting one also ends the wait: proposals_decided lists them (as hive_proposals shows them).",
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, channel: { ...CHANNEL, description: CHANNEL.description + " Omit to watch every channel of the server." },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 120, default: 60, description: "Give up after this many seconds (max 120)." },
        since: { type: "string", description: "Return messages newer than this: a message id, an ISO time, or a cursor returned earlier." },
      },
      additionalProperties: false,
    },
    annotations: READS,
    // Event-driven (see "live rows"): no request while nothing happens. The Realtime INSERT handler resolves the
    // promise this waits on (feedNext); rows come from the event itself. One read since the cursor when the
    // subscription is new or came back (feedCatchUp), and the settings log once then (refreshMeta).
    async run(ctx, a, { signal, progress }) {
      const { srv } = await resolve(ctx, a, signal, { channel: false });
      const ch = a.channel != null && a.channel !== "" ? findChannel(srv, a.channel) : null;
      if (ch) chanRefuse(srv, ch);
      if (ch) botRefuse(srv, "wait", ch); // paused, or not active there (bot settings)
      const timeout = intArg(a.timeout_seconds, 60, 1, 120);
      const f = feedOf(ctx, srv);
      const room = ch ? ch.room : null;
      let since = await timeArg(ctx, srv, ch, a.since, "since", signal) || (ch ? srv.cursors.get(ch.room) : srv.cursorAll) || null;
      if (since) since = tsNorm(since) || since;
      const deadline = Date.now() + timeout * 1000;
      const seen = new Set(), news = new Map(), handed = new Set(); // news: channel id -> what came there during this wait
      const mine0 = srv.g.secured ? [...srv.g.props.values()].filter((p) => p.by === srv.me && propState(p, nowSrv()) === "pending").map((p) => p.id) : []; // (bot approvals)
      let holes = f.holes, wasLive = false;
      f.waiting++;
      try {
        for (let n = 0; ; n++) {
          const seq0 = f.seq || 0; // anything after this wakes the next round at once
          if (f.live) {
            wasLive = true;
            if (!since) { // "newer than what is there now": from the complete buffer, else the newest row's time (one read)
              since = feedNewest(f, room);
              if (!since) {
                const last = await rest(ctx, `${ch ? `room=eq.${ch.room}` : `server=in.(${srv.id},${srv.pid})`}&select=created_at&order=created_at.desc&limit=1`, { signal });
                since = tsNorm(last[0]?.created_at) || tsNorm(new Date(nowSrv() - 2000).toISOString());
              }
            }
            if (!feedCovers(f, since) || f.holes !== holes) { holes = f.holes; await feedCatchUp(ctx, srv, f, since, signal); } // once per live period
            await refreshMeta(ctx, srv, { signal }); // free while covered; once per live period otherwise
          }
          const found = [];
          if (since) for (const x of feedAfter(f, since, room)) {
            const r = x.row, id = String(r.id);
            if (seen.has(id)) continue;
            seen.add(id);
            if (x.key > since) since = x.key;
            if (r.room !== srv.metaRoom) found.push(r);
          }
          if (found.length) await metaReplaySoon(ctx, srv); // a clear that came with them counts
          const got = [], now = new Set(); // now: the channels with something new
          for (const r of found) {
            const c = srv.channels.get(srv.rooms.get(r.room));
            if (!c || !mayRead(srv, c)) continue;
            if (srv.g.secured && botWhy(srv.g, srv.me, "wait", c.id)) continue; // paused, or not active in that channel (bot settings)
            let ev;
            try { ev = await decodeRow(srv, c, r); } catch (e) { leftOut(r.id, e); }
            if (!ev || ev.locked) continue;
            if (!news.has(c.id)) news.set(c.id, []);
            news.get(c.id).push(ev);
            now.add(c.id);
          }
          for (const id of now) { // everything of this wait together: a message, and the edit, delete or thread that came after it
            const c = srv.channels.get(id), evs = news.get(id), mineToo = new Set(evs.map((e) => e.id)), b = await buildNew(ctx, srv, c, evs, signal);
            for (const m of b.msgs) {
              if (!mineToo.has(m.id) || handed.has(m.id) || m.deleted || m.s === srv.me) continue;
              handed.add(m.id);
              let byId = b.byId;
              if (m.re && !byId.has(m.re)) { try { byId = new Map([[m.re, await messageNow(ctx, srv, c, m.re, signal)]]); } catch (e) { if (signal?.aborted) throw e; } }
              got.push({ m, c, byId, pins: b.pins });
            }
          }
          for (const x of await laterDue(ctx, srv, ch, signal)) if (x.m.s !== srv.me && !expired(x.m.exp) && !handed.has(x.m.id)) got.push(x); // send later: due now
          // view-once: what it returns counts as seen (a seen row per channel)
          for (const c of new Set(got.map((x) => x.c))) await markSeen(ctx, srv, c, got.filter((x) => x.c === c).map((x) => x.m), signal);
          const out = got.map(({ m, c, byId, pins }) => fmtMsg(srv, m, { byId, pins, channel: c }));
          if (since) { if (ch) srv.cursors.set(ch.room, since); else srv.cursorAll = since; }
          const bc = srv.g.secured ? { bot_config: botConfigOut(srv, ctx.name) } : {}; // (bot settings: the bot follows changes without a restart)
          const decided = mine0.map((id) => srv.g.props.get(id)).filter((p) => p && p.done).map((p) => propOut(ctx, srv, p)); // (bot approvals)
          const cursor = tsOut(since || tsNorm(new Date(nowSrv()).toISOString()));
          if (out.length || decided.length) return { server: label(srv), messages: out, cursor, ...bc, ...(decided.length ? { proposals_decided: decided } : {}) };
          const left = deadline - Date.now();
          // never live during this call and not coming back before its end: say so (no polling instead)
          if (!f.live && !wasLive && (left <= 0 || (f.sock.lastError && f.sock.nextTryAt > deadline))) throw feedDownError(f);
          if (left <= 0) return { server: label(srv), messages: [], timed_out: true, cursor, ...bc };
          progress?.(n + 1, `waiting for messages (${Math.round(left / 1000)} s left)`);
          if ((f.seq || 0) !== seq0) continue; // an event came while this round was busy
          const rows0 = f.rows.size;
          const why = await feedNext(f, Math.min(left, laterNext(srv, ch)), signal); // an event, a send-later message due, the end, or cancelled
          // rows came: a moment for the rest of the burst (a message and the clear or edit right after it, a long answer in
          // parts) so they are handed out together. A timer, no request.
          if (why === "event" && f.rows.size > rows0) await feedSettle(f, Math.min(SETTLE_MS, Math.max(0, deadline - Date.now())), signal);
        }
      } finally { f.waiting--; f.usedAt = Date.now(); }
    },
  },
  {
    name: "hive_get_attachment", title: "Get attachment",
    description: "Download and decrypt one attachment of a message (not view-once attachments: those can only be opened in the Hive app). Images (PNG/JPEG/GIF/WebP up to 5 MB) come back as an image you can look at; text files (code, logs, CSV, JSON…) as text. Other files can be written to disk with save_to: a plain file name, saved in the downloads folder (HIVE_MCP_DOWNLOADS, default ~/Downloads/hive-mcp), never over an existing file.",
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, channel: CHANNEL, message_id: MSG_ID,
        index: { type: "integer", minimum: 0, maximum: MAX_FILES - 1, default: 0, description: "Which attachment of the message (the `index` from hive_read)." },
        save_to: { type: "string", maxLength: 120, description: "Optional file name (no folders) to also save the decrypted file as, in the downloads folder (HIVE_MCP_DOWNLOADS, default ~/Downloads/hive-mcp). An existing file is never replaced." },
      },
      required: ["channel", "message_id"], additionalProperties: false,
    },
    // not read-only: save_to writes a file (clients that auto-approve read-only tools must still ask)
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      botRefuse(srv, "attachment", ch); // (bot settings)
      const m = await messageNow(ctx, srv, ch, a.message_id, signal);
      if (!m.files.length && m.vof) fail(`Message ${m.id} has a ${vofText(m.vof)}: it can only be opened once, by a person in the Hive app, so this tool doesn't fetch it.`);
      if (!m.files.length) fail(`Message ${m.id} has no attachments.`);
      const i = intArg(a.index, 0, 0, MAX_FILES - 1);
      const f = m.files[i];
      if (!f) fail(`Message ${m.id} has ${m.files.length} attachment(s); index ${i} doesn't exist.`);
      let r;
      brakeCheck();
      try { r = await fetch(`${ctx.sb.url}/storage/v1/object/public/${BUCKET}/${f.p}`, { signal: withTimeout(signal) }); }
      catch (e) { if (signal?.aborted) throw e; fail("Couldn't download the file: " + e.message); }
      await brakeAfter(r);
      if (!r.ok) fail(`Couldn't download the file (HTTP ${r.status}).`);
      if (Number(r.headers.get("content-length")) > MAX_FILE + 64) fail("The file is larger than Hive's 10 MB limit; not downloading it.");
      let bytes = new Uint8Array(await r.arrayBuffer());
      if (f.iv) {
        const l = layerOf(f.iv), key = l.L === "x" ? null : l.L === "k" ? await aesKey(unb64u(l.key)) : l.L === "c" ? await ckVerKey(srv, l.ch, l.cv) : await epochKey(srv, l.L);
        if (!key) fail("The file is sealed with a key this MCP server doesn't have.");
        try { bytes = await decryptFile(key, f.p, l.iv, bytes); } catch { fail("The file couldn't be decrypted (damaged or not from this server)."); }
      }
      const about = `${f.name} (${fileType(f)}, ${bytes.length} bytes) from ${m.n}, message ${m.id}`;
      let saved = "";
      if (a.save_to) {
        // Chat content can steer the model that calls this, so save_to is only ever a file name inside one folder:
        // never a path (~/.bashrc, a Startup folder, authorized_keys, an agent's settings), never over a file.
        const name = saveName(a.save_to);
        const dir = downloadsDir();
        mkdirSync(dir, { recursive: true });
        const out = join(dir, name);
        try { writeFileSync(out, bytes, { flag: "wx" }); }
        catch (e) { fail(e.code === "EEXIST" ? `${out} already exists; pick another name.` : "Couldn't save the file: " + e.message); }
        saved = `\nSaved to ${out}`;
      }
      const img = sniffImage(bytes);
      if (img && bytes.length <= MAX_IMAGE) return [{ type: "text", text: about + saved }, { type: "image", data: Buffer.from(bytes).toString("base64"), mimeType: img }];
      if (img) return [{ type: "text", text: `${about}: image too large to show (over 5 MB).${saved || " Use save_to to write it to disk."}` }];
      if (looksText(f, bytes)) {
        const cut = bytes.length > MAX_TEXT;
        const text = dec.decode(cut ? bytes.subarray(0, MAX_TEXT) : bytes);
        return [{ type: "text", text: `${about}${saved}${cut ? " (first 256 KB shown)" : ""}:\n\n${text}` }];
      }
      return [{ type: "text", text: `${about}: binary file, not shown.${saved || " Use save_to to write it to disk."}` }];
    },
  },
  {
    name: "hive_add_server", title: "Add server",
    description: "Join a Hive server and save it to this MCP server's config file, so the other hive_* tools can use it. Takes an invite link of a protected server (https://…/hive/#i.<…>: it asks to join, and any member's Hive that is open lets it in, usually within seconds; until then the join waits and hive_list_servers looks again) or a server's secret link (https://…/hive/#<secret>). In a protected server it also posts its roster entry with its key-exchange key right away, so later key changes include it. The secret stays on this machine.",
    inputSchema: { type: "object", properties: {
      invite_link: { type: "string", description: "The invite link, or just the part after '#'." },
      wait_seconds: { type: "integer", minimum: 0, maximum: 120, default: 30, description: "Protected-server invites: how long to wait for someone to let this MCP server in (the join keeps waiting after that)." },
    }, required: ["invite_link"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const I = inviteFrom(a.invite_link);
      if (I) return joinInviteTool(ctx, I, intArg(a.wait_seconds, 30, 0, 120) * 1000, signal);
      const secret = secretFrom(a.invite_link);
      if (!secret) fail("That is not a Hive invite link. It should end in #i. followed by 43 characters (a protected server's invite) or in # followed by 43 characters.");
      const srv = await refreshMeta(ctx, await serverState(ctx, secret), { force: true, signal });
      // an old secret link to a server that is protected now only opens for people who are in it (joinSecret)
      if (srv.g.prot && locked(srv) && !inRoster(srv)) fail(`"${label(srv)}" is a protected server: old secret links don't let new people in. Ask someone in it for an invite link (…#i.…) and add that.`);
      const { path, conf } = readConfig();
      const list = Array.isArray(conf.servers) ? conf.servers : [];
      const already = serverEntries(conf).secrets.includes(secret);
      if (!already) {
        writeConfig(path, { ...(conf.name ? {} : { name: ctx.name }), ...conf, servers: [...list, a.invite_link.trim()] });
        log("added a server to", path);
      }
      const out = { added: !already, already_configured: already, server: label(srv), id: shortId(srv), channels: srv.chOrder.map((id) => "#" + srv.channels.get(id).name), config: path, ...serverFlags(srv) };
      const r = srv.g.roster.get(srv.me);
      if (srv.g.prot && !locked(srv)) { await ensureMember(ctx, srv, signal); Object.assign(out, serverFlags(srv)); }
      else if (srv.g.prot) await knock(ctx, srv, signal);
      else if (srv.g.secured && r && r.left && r.kicked && !srv.g.bans.has(srv.me)) { // kicked from an unprotected server: the link lets it back in
        srv.rosterTry = null;
        await insertMeta(ctx, srv, { k: "member", name: ctx.name, bot: true, ...(srv.who.ek ? { ek: srv.who.ek } : {}) }, signal);
        await refreshMeta(ctx, srv, { force: true, signal });
        out.rejoined = true;
        delete out.cannot_post;
      }
      if (!srv.chOrder.length) out.warning = "No channels found for this link. If the server is new that's expected; otherwise check the link.";
      return out;
    },
  },
];
