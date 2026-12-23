import { clean } from "../../../src/shared/basics.js";
import { P } from "../../../src/shared/governance.js";
import { CL_ADD, CL_ITEM, CL_MAX, CL_TITLE, cleanChecklist, clText, POLL_MAX } from "../../../src/shared/messages.js";
import { botRateRefuse, botRefuse, botSentNote } from "../bots.mjs";
import { fail } from "../core.mjs";
import { iCan } from "../gov.mjs";
import { anonVoteKey, nowSrv, signEvent, voNow } from "../identity.mjs";
import { isoOf } from "../manage.mjs";
import { buildChannel, fetchMessage, loadHistory, messageNow, snippet } from "../messages.mjs";
import { ensureMember, insert, mayWrite, needPerm, postEvent } from "../posting.mjs";
import { resolve } from "../servers.mjs";
import { sameExp } from "../tool-args.mjs";
import { CHANNEL, MSG_ID, SERVER } from "./schema.mjs";

// ---------- tools: pins, polls, checklists ----------
export const MESSAGE_TOOLS = [
  // ---- messages: pins, polls, checklists
  {
    name: "hive_pin", title: "Pin or unpin a message",
    description: "Pin (on=true, default) or unpin a message in a channel (needs Manage messages there once the server has an owner). hive_read shows pinned: true.",
    inputSchema: { type: "object", properties: { server: SERVER, channel: CHANNEL, message_id: MSG_ID, on: { type: "boolean", default: true } }, required: ["channel", "message_id"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      botRefuse(srv, "pin", ch);
      const m = await messageNow(ctx, srv, ch, a.message_id, signal); // (its words go into the pin: as they are now)
      await mayWrite(ctx, srv, signal);
      if (srv.g.secured) needPerm(srv, ch, P.MANAGE_MESSAGES, "pin messages");
      const on = a.on !== false;
      await insert(ctx, srv, ch, { k: "pin", ref: m.id, on, pn: m.n, pt: snippet(m, 300), pat: m.at, ...sameExp(m) }, signal);
      return { ok: true, message_id: m.id, pinned: on };
    },
  },
  {
    name: "hive_poll", title: "Create a poll, or vote",
    description: "action create: post a poll (question, 2-10 answers, multiple: more than one answer allowed, ends_in_hours: 0 = never, anonymous: votes are signed with a one-off key per voter and poll, so nobody (this tool included) can tell who voted; not in 1:1 DMs, can't be changed later). action vote: vote in a poll (message_id, answers: answer texts or numbers starting at 1; [] takes your vote back); in an anonymous poll the vote is anonymous too. Results: hive_read's poll field. Needs Send messages to create, Add reactions to vote (the bot settings' Post / React).",
    inputSchema: { type: "object", properties: { server: SERVER, channel: CHANNEL, action: { type: "string", enum: ["create", "vote"] }, question: { type: "string", maxLength: 300 },
      answers: { type: "array", items: { type: ["string", "integer"] }, maxItems: POLL_MAX }, multiple: { type: "boolean", default: false }, anonymous: { type: "boolean", default: false },
      ends_in_hours: { type: "number", minimum: 0, maximum: 720 }, message_id: MSG_ID }, required: ["channel", "action"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      if (a.action === "create") {
        const q = clean(a.question, 300), ans = (a.answers || []).map((x) => clean(String(x), 100)).filter(Boolean);
        if (!q) fail("Give the poll a question.");
        if (ans.length < 2) fail("A poll needs 2 to 10 answers.");
        if (new Set(ans.map((x) => x.toLowerCase())).size !== ans.length) fail("Two answers are the same.");
        if (a.anonymous && srv.dm && srv.dm.kind === "dm") fail("Anonymous polls aren't offered in 1:1 direct messages.");
        botRefuse(srv, "msg", ch); botRateRefuse(srv, ch);
        await mayWrite(ctx, srv, signal);
        needPerm(srv, ch, P.SEND, "send messages");
        const h = Number(a.ends_in_hours) || 0, poll = { q, a: ans, multi: a.multiple === true, end: h > 0 ? Math.round(nowSrv() + h * 3600e3) : null, ...(a.anonymous ? { anon: true } : {}) };
        const payload = { k: "msg", t: "📊 " + q, poll }, vo = voNow(srv), exps = [ch.ttl && nowSrv() + ch.ttl * 1000, vo && nowSrv() + vo.max * 1000].filter(Boolean);
        if (exps.length) payload.exp = Math.round(Math.min(...exps));
        const row = await insert(ctx, srv, ch, payload, signal);
        botSentNote(srv, ch);
        return { sent: true, id: String(row.id), poll: { question: q, answers: ans, multiple_answers: poll.multi, ...(poll.end ? { ends_at: isoOf(poll.end) } : {}), ...(poll.anon ? { anonymous: true } : {}) } };
      }
      if (a.action !== "vote") fail("action must be create or vote.");
      botRefuse(srv, "vote", ch);
      const m = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      const poll = m.poll || fail(`Message ${a.message_id} isn't a poll.`);
      if (poll.end && nowSrv() >= poll.end) fail("That poll has ended.");
      const idx = [...new Set((a.answers || []).map((x) => {
        if (Number.isInteger(x) || /^\d+$/.test(String(x).trim())) { const i = Number(x) - 1; if (i >= 0 && i < poll.a.length) return i; }
        const i = poll.a.findIndex((y) => y.toLowerCase() === String(x).trim().toLowerCase());
        return i >= 0 ? i : fail(`"${x}" isn't one of the answers: ${poll.a.map((y, j) => `${j + 1}. ${y}`).join(", ")}.`);
      }))].sort((x, y) => x - y);
      if (idx.length > 1 && !poll.multi) fail("This poll takes one answer.");
      await mayWrite(ctx, srv, signal);
      needPerm(srv, ch, P.REACT, "vote (Add reactions)");
      if (!poll.anon) await insert(ctx, srv, ch, { k: "vote", ref: m.id, answers: idx, ...sameExp(m) }, signal);
      else { // signed with this identity's one-off key for the poll (app.js sendAnonVote): no name, no id
        await ensureMember(ctx, srv, signal);
        const key = await anonVoteKey(srv.id, m.id, srv.who);
        await postEvent(ctx, srv, ch.room, await signEvent(srv, ch.room, { k: "vote", ref: m.id, answers: idx, an: 1, ...sameExp(m) }, key), ch.plain ? "plain" : { c: ch.id }, signal);
      }
      return { ok: true, message_id: m.id, voted: idx.map((i) => poll.a[i]), ...(poll.anon ? { anonymous: true } : {}), ...(idx.length ? {} : { note: "Vote taken back." }) };
    },
  },
  {
    name: "hive_checklist", title: "Create a checklist, tick, add or remove items",
    description: "action create: post a checklist (title, items: 1-30, others_can_add: anyone may add items, not only the author and Manage messages). tick / untick: an item (its key from hive_read's checklist, or its text; anyone who may post there). add: new items (the author, Manage messages, or anyone when others_can_add). remove: items (the author or Manage messages). hive_read shows the list as it is now.",
    inputSchema: { type: "object", properties: { server: SERVER, channel: CHANNEL, action: { type: "string", enum: ["create", "tick", "untick", "add", "remove"] }, title: { type: "string", maxLength: CL_TITLE },
      items: { type: "array", items: { type: "string", maxLength: CL_ITEM }, maxItems: CL_MAX, description: "create / add: texts; tick, untick, remove: keys or texts." }, others_can_add: { type: "boolean", default: false }, message_id: MSG_ID },
      required: ["channel", "action"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      if (a.action === "create") {
        const cl = cleanChecklist({ t: a.title, i: a.items || [], open: a.others_can_add === true });
        if (!cl) fail("A checklist needs 1 to 30 items, none empty.");
        botRefuse(srv, "msg", ch); botRateRefuse(srv, ch);
        await mayWrite(ctx, srv, signal);
        needPerm(srv, ch, P.SEND, "send messages");
        const payload = { k: "msg", t: clText(cl), cl }, vo = voNow(srv), exps = [ch.ttl && nowSrv() + ch.ttl * 1000, vo && nowSrv() + vo.max * 1000].filter(Boolean);
        if (exps.length) payload.exp = Math.round(Math.min(...exps));
        const row = await insert(ctx, srv, ch, payload, signal);
        botSentNote(srv, ch);
        return { sent: true, id: String(row.id), checklist: { title: cl.t, items: cl.i, others_can_add: cl.open } };
      }
      if (!["tick", "untick", "add", "remove"].includes(a.action)) fail("action must be create, tick, untick, add or remove.");
      botRefuse(srv, "check", ch);
      const m0 = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      if (!m0.cl) fail(`Message ${a.message_id} isn't a checklist.`);
      const h = await loadHistory(ctx, srv, ch, { need: 3000, maxRows: 5000, signal }), m = buildChannel(srv, ch, h.events).msgs.find((x) => x.id === m0.id) || m0, items = m.clItems || [];
      const list = (a.items || []).map((x) => String(x).trim()).filter(Boolean);
      if (!list.length) fail("Give items: texts to add, or the keys / texts of the items.");
      await mayWrite(ctx, srv, signal);
      needPerm(srv, ch, P.SEND, "tick items (Send messages)");
      const mod = !srv.g.secured || iCan(srv, P.MANAGE_MESSAGES, ch.id), author = m.s === srv.me;
      if (a.action === "add") {
        if (!m.cl.open && !author && !mod) fail("Only the checklist's author or someone with Manage messages adds items here (others_can_add is off).");
        if (items.length + list.length > CL_MAX) fail(`A checklist has at most ${CL_MAX} items (this one has ${items.length}).`);
        for (let i = 0; i < list.length; i += CL_ADD) await insert(ctx, srv, ch, { k: "check", ref: m.id, add: list.slice(i, i + CL_ADD).map((x) => clean(x, CL_ITEM)), ...sameExp(m) }, signal);
        return { ok: true, message_id: m.id, added: list };
      }
      const keys = list.map((x) => { const it = items.find((y) => y.key === x) || items.find((y) => y.t.toLowerCase() === x.toLowerCase()); return it ? it.key : fail(`No item "${x}" in that checklist. Items: ${items.map((y) => `${y.key}: ${y.t}`).join("; ")}.`); });
      if (a.action === "remove") {
        if (!author && !mod) fail("Only the checklist's author or someone with Manage messages removes items.");
        await insert(ctx, srv, ch, { k: "check", ref: m.id, rm: keys, ...sameExp(m) }, signal);
        return { ok: true, message_id: m.id, removed: keys };
      }
      const on = a.action === "tick";
      for (const key of keys) await insert(ctx, srv, ch, { k: "check", ref: m.id, i: key, on, ...sameExp(m) }, signal);
      return { ok: true, message_id: m.id, [on ? "ticked" : "unticked"]: keys.map((k) => items.find((y) => y.key === k).t) };
    },
  },
];
