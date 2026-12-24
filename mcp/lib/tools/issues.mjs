import { P } from "../../../src/shared/governance.js";
import { botRefuse } from "../bots.mjs";
import { fail } from "../core.mjs";
import { archiveWhy, issueOn, issueWhy, nameSaid, taskView, whoIs } from "../features.mjs";
import { buildChannel, fetchMessage, loadHistory, snippet } from "../messages.mjs";
import { insert, mayWrite, needPerm } from "../posting.mjs";
import { label, resolve } from "../servers.mjs";
import { intArg, sameExp } from "../tool-args.mjs";
import { CHANNEL, MSG_ID, RO, SERVER } from "./schema.mjs";

// ---------- issue tools (the app's issue mode; the state is issueState (features.mjs), the same one hive_read shows) ----------
const ISSUE_ST = ["open", "doing", "done", "wontfix"];
const ROW_ID_RE = /^\d{1,18}$/;
async function issueChannel(ctx, a, signal) {
  const { srv, ch } = await resolve(ctx, a, signal);
  const h = await loadHistory(ctx, srv, ch, { need: 3000, maxRows: 5000, signal });
  const b = buildChannel(srv, ch, h.events);
  return { srv, ch, h, b };
}
const issueNote = (srv, ch) => (issueOn(srv, ch) ? {} : { note: `Issue mode is off in #${ch.name}: the app shows issue statuses once someone with Manage channels turns it on in the channel's settings.` });

export const ISSUE_TOOLS = [
  {
    name: "hive_issues", title: "List issues",
    description: "List the issues of a channel in issue mode (the app's issue tracker, e.g. #improvements): messages with their latest status (open, doing, done, wontfix), who set it (status_by, status_by_id) and when (status_at), newest first. Archived issues are left out unless include_archived. status filters by status; \"none\" lists messages that have no status yet.",
    inputSchema: { type: "object", properties: {
      server: SERVER, channel: CHANNEL,
      status: { type: "string", enum: [...ISSUE_ST, "none"], description: "Only issues with this status (\"none\": messages without a status)." },
      include_archived: { type: "boolean", default: false, description: "Also list archived issues." },
      limit: { type: "integer", minimum: 1, maximum: 200, default: 50, description: "Max issues to return." },
    }, required: ["channel"], additionalProperties: false },
    annotations: RO,
    async run(ctx, a, { signal }) {
      const { srv, ch, b } = await issueChannel(ctx, a, signal);
      botRefuse(srv, "read", ch); // (bot settings)
      const want = a.status || null, limit = intArg(a.limit, 50, 1, 200);
      const rows = [], counts = {};
      for (const m of b.msgs) {
        if (m.deleted) continue;
        const x = m.iss, st = x.status, arch = x.archived;
        if (st && !arch) counts[st] = (counts[st] || 0) + 1;
        if (arch && !a.include_archived) continue;
        if (want === "none" ? st != null : want ? st !== want : st == null) continue;
        rows.push({ id: m.id, author: nameSaid(m.n, m.s), author_id: m.s, time: m.at, text: snippet(m, 300), status: st, ...(x.by_id ? { status_by: whoIs(srv, x.by_id), status_by_id: x.by_id, status_at: x.at } : {}), ...(arch ? { archived: true } : {}), ...taskView(srv, x.task) });
      }
      return { server: label(srv), channel: "#" + ch.name, issue_mode: issueOn(srv, ch), counts, issues: rows.reverse().slice(0, limit), ...issueNote(srv, ch) };
    },
  },
  {
    name: "hive_issue_set", title: "Set issue status",
    description: "Set the status of an issue (a message in an issue-mode channel): open, doing, done or wontfix; \"none\" clears it. Posted as a signed status event, like the app's status menu.",
    inputSchema: { type: "object", properties: {
      server: SERVER, channel: CHANNEL, message_id: MSG_ID,
      status: { type: "string", enum: [...ISSUE_ST, "none"], description: "The new status (\"none\" clears it)." },
    }, required: ["channel", "message_id", "status"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const st = a.status === "none" || a.status == null ? null : a.status;
      if (st !== null && !ISSUE_ST.includes(st)) fail(`status must be one of ${ISSUE_ST.join(", ")} or none.`);
      botRefuse(srv, "issue", ch); // (bot settings)
      const m = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      await mayWrite(ctx, srv, signal);
      needPerm(srv, ch, P.VIEW_CHANNEL, "set issue statuses");
      let why = issueWhy(srv, ch, m, st);
      if (why) { // or it was given to this MCP server (tasks): that is in the events about it
        const h = await loadHistory(ctx, srv, ch, { need: 3000, maxRows: 5000, signal }), now = buildChannel(srv, ch, h.events).msgs.find((x) => x.id === m.id);
        if (now) why = issueWhy(srv, ch, now, st);
      }
      if (why) fail(why + " Every app would ignore it.");
      await insert(ctx, srv, ch, { k: "issue", ref: m.id, st, ...sameExp(m) }, signal);
      return { ok: true, message_id: m.id, status: st, ...issueNote(srv, ch) };
    },
  },
  {
    name: "hive_issue_archive", title: "Archive issues",
    description: "Archive issues of an issue-mode channel (they leave the issue list but stay in the channel), or bring them back with unarchive: true. message_ids is a list of message ids, or \"done\" for every issue whose status is done (or wontfix with include_wontfix) and isn't archived yet. At most 200 per call.",
    inputSchema: { type: "object", properties: {
      server: SERVER, channel: CHANNEL,
      message_ids: { anyOf: [{ type: "array", items: { type: "string" }, minItems: 1, maxItems: 200 }, { type: "string", enum: ["done"] }], description: "Message ids, or \"done\"." },
      include_wontfix: { type: "boolean", default: false, description: "With \"done\": wontfix issues too." },
      unarchive: { type: "boolean", default: false, description: "Bring these back instead." },
    }, required: ["channel", "message_ids"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch, b } = await issueChannel(ctx, a, signal);
      botRefuse(srv, "issue-archive", ch); // (bot settings)
      let ids, skipped = [];
      if (a.message_ids === "done") {
        if (a.unarchive) fail("\"done\" archives; to bring issues back, list their ids.");
        const sts = a.include_wontfix ? ["done", "wontfix"] : ["done"];
        const due = b.msgs.filter((m) => !m.deleted && !m.iss.archived && sts.includes(m.iss.status));
        skipped = due.filter((m) => archiveWhy(srv, ch, m)).map((m) => m.id);
        ids = due.filter((m) => !archiveWhy(srv, ch, m)).map((m) => m.id);
        if (!ids.length) return { ok: true, archived: [], note: skipped.length ? `${skipped.length} done issue(s), but this MCP server may only archive its own messages here (no Manage messages).` : "No done issues left to archive." };
      } else {
        if (!Array.isArray(a.message_ids) || !a.message_ids.length) fail("message_ids must be a list of message ids or \"done\".");
        ids = [...new Set(a.message_ids.map((x) => String(x).trim()))];
        const bad = ids.filter((x) => !ROW_ID_RE.test(x) || !b.byId.has(x));
        if (bad.length) fail(`Not messages of #${ch.name} (as hive_read shows them): ${bad.slice(0, 10).join(", ")}${bad.length > 10 ? ", …" : ""}.`);
        const no = ids.map((x) => archiveWhy(srv, ch, b.byId.get(x))).filter(Boolean);
        if (no.length) fail(no[0] + (no.length > 1 ? ` (${no.length} of these)` : "") + " Every app would ignore it.");
      }
      if (ids.length > 200) ids = ids.slice(-200);
      await mayWrite(ctx, srv, signal);
      needPerm(srv, ch, P.VIEW_CHANNEL, "archive issues");
      const exps = ids.map((x) => (b.byId.get(x) || {}).exp || 0); // the app's rule: the latest expiry when all of them disappear
      await insert(ctx, srv, ch, { k: "issue-archive", ids, ...(a.unarchive ? { un: true } : {}), ...(exps.every((x) => x > 0) ? { exp: Math.max(...exps) } : {}) }, signal);
      return { ok: true, [a.unarchive ? "unarchived" : "archived"]: ids, ...(skipped.length ? { skipped, note: "Not archived (not its own, no Manage messages): " + skipped.join(", ") } : {}), ...issueNote(srv, ch) };
    },
  },
];
