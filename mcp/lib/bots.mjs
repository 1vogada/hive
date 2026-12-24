import { BOT_ABL, BOT_CMD, BOT_MGMT_NO, botWhy, botWordOf } from "../../src/shared/bots.js";
import { isBotIn } from "../../src/shared/governance.js";
import { fail } from "./core.mjs";
import { memberName } from "./features.mjs";
import { chanRef, label } from "./servers.mjs";

// ---------- bot settings: this server as a bot (the rules, the app's own: src/shared/bots.js) ----------
// {k:"bot-config", uid, on, abilities, commands, channels, rate, word?}: what a bot may do in a server, set in Server settings →
// Bots (Manage server). This MCP server is a bot: it refuses what its own settings don't allow (botRefuse), with the reason,
// and leaves out other bots' rows that the apps ignore (gateRow) or fold (buildChannel). No settings saved for it: nothing extra is restricted.
// what this MCP server's settings say, for hive_list_channels / hive_wait_for_messages and tools/claude-bot.mjs. Not set
// up: everything allowed (only roles and AI modes limit it), rate null (the bot's own limits only)
export function botConfigOut(srv, name = "Claude") {
  const g = srv.g, c = g.secured && isBotIn(g, srv.me) ? g.botCfg.get(srv.me) : null;
  const word = (c && c.word) || botWordOf((g.roster.get(srv.me) || {}).name || name), chs = (l) => l && l.filter((id) => srv.channels.has(id)).map((id) => chanRef(srv.channels.get(id)));
  if (!c) return { configured: false, paused: false, word, rate: null, channels: null, abilities: Object.fromEntries(Object.keys(BOT_ABL).map((k) => [k, !BOT_MGMT_NO[k]])), apply_without_approval: false, commands: Object.fromEntries(Object.keys(BOT_CMD).map((k) => [k, { on: true, channels: null }])) };
  return { configured: true, paused: !c.on, word, rate: c.rate, channels: chs(c.ch), abilities: { ...c.abl }, apply_without_approval: !!c.direct, commands: Object.fromEntries(Object.entries(c.cmd).map(([k, v]) => [k, { on: v.on, channels: chs(v.ch) }])),
    set_by: c.by ? memberName(srv, c.by) : null, set_at: c.at || null };
}
// a tool call this MCP server's bot settings don't allow: a clear error (kind: as botWhy's; ch: the channel)
export function botRefuse(srv, kind, ch = null) {
  if (!srv.g.secured) return;
  const why = botWhy(srv.g, srv.me, kind, ch ? ch.id : null);
  if (!why) return;
  const what = why === "paused" ? "this bot is paused" : why === "not active in this channel" ? `this bot isn't active in #${ch ? ch.name : "this channel"}` : "this bot " + why;
  fail(`Not allowed by the bot settings of "${label(srv)}" (Server settings → Bots): ${what}.${["read", "attachment", "wait"].includes(kind) ? "" : " Every Hive app would ignore or hide it."} Someone with Manage server can change that.`);
}
// its rate (messages a minute in one channel): the apps fold what goes over it, so it's refused here first
export function botRateRefuse(srv, ch) {
  const c = srv.g.secured && isBotIn(srv.g, srv.me) ? srv.g.botCfg.get(srv.me) : null;
  if (!c) return;
  const now = Date.now(), list = ((srv.botSent ||= new Map()).get(ch.id) || []).filter((t) => t > now - 60e3);
  srv.botSent.set(ch.id, list);
  if (list.length >= c.rate) fail(`Not allowed by the bot settings of "${label(srv)}" (Server settings → Bots): at most ${c.rate} message${c.rate === 1 ? "" : "s"} a minute in #${ch.name}; try again in ${Math.ceil((list[0] + 60e3 - now) / 1000)} s. Every Hive app would fold the extra ones away.`);
}
export const botSentNote = (srv, ch) => { const l = (srv.botSent ||= new Map()).get(ch.id) || []; l.push(Date.now()); srv.botSent.set(ch.id, l); };
