#!/usr/bin/env node
// Tests for tools/jira-bot.mjs. Offline: a fake Atlassian (a fetch function answering with made-up Jira / Confluence
// JSON: keys like SHOP-1, made-up people) and a fake Hive layer (no database, nothing posted). Nothing here calls
// Atlassian or Hive.
//
//   node tools/jira-bot.test.mjs

import { writeFileSync, readFileSync, mkdtempSync, rmSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import * as J from "./jira-bot.mjs";

const here = dirname(fileURLToPath(import.meta.url));
let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log("  ok   " + name); }
  else { failed++; console.log("  FAIL " + name + (detail ? "  -> " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600) : "")); }
}
const section = (t) => console.log("\n" + t);
const tmp = mkdtempSync(join(tmpdir(), "hive-jira-test-"));
const SITE = "example-site.atlassian.net";
const TOKEN = "FAKE-test-token-0123456789abcdef"; // made up, not a real token
const T0 = Date.parse("2026-11-16T10:00:00Z");
const iso = (ms) => new Date(ms).toISOString().replace("Z", "+0000");

// ---------- fixtures (made up) ----------
const user = (n) => ({ accountId: "acc-" + n.toLowerCase().replace(/\s/g, ""), displayName: n });
const adf = (text) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }, { type: "mention", attrs: { text: "@Robin Test" } }] }] });
function issue({ id, key, summary = "Packing screen shows no box advice", created, updated = created, status = "To Do", assignee = null, histories = [], comments = [], clTotal = null, cmTotal = null, type = "Bug" }) {
  return { id: String(id), key, fields: { summary, created: iso(created), updated: iso(updated), status: { name: status }, assignee: assignee && user(assignee), reporter: user("Alex Example"), creator: user("Alex Example"), issuetype: { name: type }, priority: { name: "Medium" },
    comment: { comments, total: cmTotal ?? comments.length, maxResults: 20, startAt: 0 } },
  changelog: { startAt: 0, maxResults: 40, total: clTotal ?? histories.length, histories } };
}
const hist = (id, at, by, items) => ({ id: String(id), created: iso(at), author: user(by), items });
const statusItem = (a, b) => ({ field: "status", fieldtype: "jira", fieldId: "status", from: "1", fromString: a, to: "3", toString: b });
const assigneeItem = (a, b) => ({ field: "assignee", fieldtype: "jira", fieldId: "assignee", from: a && "acc-a", fromString: a, to: b && "acc-b", toString: b });
const comment = (id, at, by, text, extra = {}) => ({ id: String(id), created: iso(at), updated: iso(at), author: user(by), body: adf(text), ...extra });
const page = ({ id, title, n, at, by = "Kim Placeholder", minor = false, message = "", space = "WMS", type = "page" }) => ({ content: { id: String(id), type, title, space: { key: space, name: "Warehouse" }, version: { number: n, when: new Date(at).toISOString(), by: user(by), minorEdit: minor, message }, _links: { webui: `/spaces/${space}/pages/${id}` } }, title, lastModified: new Date(at).toISOString() });

// ---------- a fake Atlassian ----------
function fakeAtlassian() {
  const f = { calls: [], issues: [], pages: [], fail: null, changelogs: {}, commentPages: {}, pageSize: 50 };
  f.fetch = async (url, opt = {}) => {
    const u = new URL(url), body = opt.body ? JSON.parse(opt.body) : null;
    f.calls.push({ method: opt.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, auth: opt.headers && opt.headers.Authorization, host: u.host });
    const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...headers } });
    if (f.fail) { const x = typeof f.fail === "function" ? f.fail(u) : f.fail; if (x) return json(x.body || {}, x.status, x.headers || {}); }
    if (u.pathname === "/rest/api/3/myself") return json({ accountId: "acc-bot", displayName: "Bot Account" });
    if (u.pathname === "/rest/api/3/search/jql" && opt.method === "POST") {
      let list = f.issues;
      const k = /key = "([^"]+)"/.exec(body.jql);
      if (k) list = list.filter((i) => i.key === k[1]);
      const start = body.nextPageToken ? Number(body.nextPageToken) : 0, size = Math.min(body.maxResults || 50, f.pageSize);
      const slice = list.slice(start, start + size), more = start + size < list.length;
      return json({ issues: JSON.parse(JSON.stringify(slice)), ...(more ? { nextPageToken: String(start + size), isLast: false } : { isLast: true }) });
    }
    let m;
    if ((m = /^\/rest\/api\/3\/issue\/([^/]+)\/changelog$/.exec(u.pathname))) return json(f.changelogs[decodeURIComponent(m[1])] || { values: [], total: 0, isLast: true });
    if ((m = /^\/rest\/api\/3\/issue\/([^/]+)\/comment$/.exec(u.pathname))) return json(f.commentPages[decodeURIComponent(m[1])] || { comments: [], total: 0 });
    if (u.pathname === "/wiki/rest/api/search") return json({ results: f.pages, start: 0, limit: 50, size: f.pages.length, totalSize: f.pages.length, _links: { base: `https://${SITE}/wiki` } });
    return json({ errorMessages: ["not found"] }, 404);
  };
  return f;
}

// ---------- a fake Hive layer (as in claude-bot.test.mjs) ----------
const CHANNELS = [
  { name: "#shop-dev", id: "c1", encrypted: true, ai: "members" },
  { name: "#announcements", id: "c2", encrypted: true, ai: "members" },
  { name: "#quiet", id: "c3", encrypted: true, ai: "none" },
  { name: "#general", id: "c4", encrypted: true, ai: "members" },
];
function fakeHive({ channels = CHANNELS, botConfig = null } = {}) {
  const h = { sent: [], botConfig, failSend: null, pending: [], lists: 0 };
  Object.assign(h, {
    listServers: async () => ({ posting_as: "Jira", my_id: "jira-uid", servers: [{ name: "Test" }] }),
    listChannels: async () => { h.lists++; return { server: "Test", channels, ...(h.botConfig ? { bot_config: h.botConfig } : {}) }; },
    wait: async (server, since, timeout, signal) => { const m = h.pending; h.pending = []; if (!m.length) await new Promise((ok) => setTimeout(ok, 20)); return { server, messages: m, cursor: "c" }; },
    send: async (server, channel, text, replyTo) => {
      if (h.failSend) { const e = h.failSend(text); if (e) throw e; }
      h.sent.push({ server, channel, text, replyTo }); return { sent: true, id: String(9000 + h.sent.length) };
    },
  });
  return h;
}
const BC = (o = {}) => ({ configured: true, paused: false, word: "jira", rate: 6, channels: null, abilities: { read: true, post: true }, commands: { mention: { on: true, channels: null }, reply: { on: true, channels: null }, ask: { on: true, channels: null }, help: { on: true, channels: null } }, ...o });
const baseRaw = (o = {}) => ({ site: SITE, email: "bot@example.com", token: TOKEN, interval: 60, mcpConfig: "x.json", routes: [{ jql: "project = SHOP", server: "Test", channel: "shop-dev" }], ...o });
function makeBot({ raw = baseRaw(), hive = fakeHive(), atl = fakeAtlassian(), clock = { t: T0 }, state = null, dryRun = false, since = null, loadConfig = null } = {}) {
  const { cfg, errors } = J.normalizeConfig(raw);
  if (errors.length) throw new Error(errors.join("; "));
  const logs = [], outs = [], saves = [], sleeps = [];
  const bot = J.createJiraBot({ hive, cfg, state, dryRun, since, loadConfig,
    client: () => J.atlassianClient({ site: cfg.site, email: cfg.email, token: TOKEN, fetchImpl: atl.fetch }),
    saveState: (s) => saves.push(JSON.parse(JSON.stringify(s))), log: (s) => logs.push(s), out: (s) => outs.push(s), now: () => clock.t,
    sleep: async (ms) => { sleeps.push(ms); clock.t += Math.max(0, ms); } });
  return { bot, hive, atl, clock, logs, outs, saves, sleeps, cfg };
}

// ======================================================================
section("1. config");
{
  const ok = J.normalizeConfig(baseRaw());
  check("a good config: no errors, defaults filled in", !ok.errors.length && ok.cfg.interval === 60 && ok.cfg.catchUpHours === 3 && ok.cfg.burst === 5 && ok.cfg.rate.perMinute === 6 && ok.cfg.routes[0].events.join() === J.JIRA_KINDS.join(), ok);
  check("site given as a URL is cut to the host", J.normalizeConfig(baseRaw({ site: "https://Example-Site.atlassian.net/jira/" })).cfg.site === SITE);
  const ex = J.normalizeConfig(J.EXAMPLE_CONFIG);
  check("the --init example is a valid config with placeholders only", !ex.errors.length && ex.cfg.site === "your-site.atlassian.net" && J.readToken(ex.cfg).state === "placeholder" && !/[A-Za-z0-9_-]{43}|#i\./.test(JSON.stringify(J.EXAMPLE_CONFIG)), ex.errors);
  const bad = J.normalizeConfig({ site: "not a host", routes: [{ server: "Test", channel: "x" }, { jql: "project = A", confluence: { space: "B" }, server: "S", channel: "c" }, { jql: "project = A", server: "S", channel: "c", events: ["deleted"] }, { confluence: { space: "bad key!" }, server: "S", channel: "c" }] });
  const e = bad.errors.join(" | ");
  check("bad config: site, email, token, route without a source, both sources, unknown event, bad space key", /site must be/.test(e) && /email is required/.test(e) && /token/.test(e) && /needs jql/.test(e) && /not both/.test(e) && /events must be/.test(e) && /space must be/.test(e), e);
  check("no routes: error", J.normalizeConfig(baseRaw({ routes: [] })).errors.some((x) => /routes must be/.test(x)));
  const ob = J.normalizeConfig(baseRaw({ routes: [{ jql: "project = SHOP ORDER BY created DESC", server: "Test", channel: "#shop-dev" }] }));
  check("a route's ORDER BY is dropped (with a warning), a #channel is accepted", ob.cfg.routes[0].jql === "project = SHOP" && ob.cfg.routes[0].channel === "shop-dev" && ob.warnings.some((w) => /ORDER BY/.test(w)));
  check("route ids: stable, different per route", J.normalizeConfig(baseRaw()).cfg.routes[0].id === ok.cfg.routes[0].id && ob.cfg.routes[0].id === ok.cfg.routes[0].id && J.normalizeConfig(baseRaw({ routes: [{ jql: "project = HELP", server: "Test", channel: "shop-dev" }] })).cfg.routes[0].id !== ok.cfg.routes[0].id);
  check("no mcpConfig: a warning (it would post as the MCP server's own member)", J.normalizeConfig(baseRaw({ mcpConfig: null })).warnings.some((w) => /mcpConfig/.test(w)));
  const tf = join(tmp, "token.txt");
  writeFileSync(tf, "﻿" + TOKEN + "\n");
  check("tokenFile: read and trimmed", J.readToken({ tokenFile: tf }).token === TOKEN && J.readToken({ tokenFile: join(tmp, "nope.txt") }).state === "no-file" && J.readToken({ token: "has space in it 12345" }).state === "invalid");
  check("JQL and CQL use relative times (time-zone safe) and keep the route's query in brackets", J.jqlFor({ jql: "project = A OR project = B" }, 7) === '(project = A OR project = B) AND updated >= "-7m" ORDER BY updated ASC'
    && J.cqlFor({ confluence: { space: "WMS" } }, 7) === 'space = "WMS" AND type in (page, blogpost) AND lastmodified >= now("-7m") ORDER BY lastmodified ASC');
  check("look-back: minutes since the last poll + a 5 minute margin", J.lookbackMinutes(T0 - 60e3, T0) === 6 && J.lookbackMinutes(T0, T0) === 6);
}

// ======================================================================
section("2. Jira JSON -> events");
{
  const is = issue({ id: 10001, key: "SHOP-1", created: T0 + 10e3, status: "In Progress", assignee: "Sam Sample",
    histories: [hist(501, T0 + 20e3, "Sam Sample", [statusItem("To Do", "In Progress")]), hist(502, T0 + 25e3, "Sam Sample", [assigneeItem(null, "Sam Sample"), { field: "priority", fieldId: "priority", fromString: "Low", toString: "Medium" }]), hist(400, T0 - 3600e3, "Old Person", [statusItem("Backlog", "To Do")])],
    comments: [comment(701, T0 + 30e3, "Robin Test", "Looks like the box table is empty "), comment(600, T0 - 7200e3, "Old Person", "old")] });
  const ev = J.jiraEvents([is], { since: T0, site: SITE });
  const kinds = ev.map((e) => e.kind).join(",");
  check("new issue, status change, assignee change, comment (oldest first); older history and other fields ignored", kinds === "created,status,assigned,comment", kinds);
  const [cr, stt, asg, cm] = ev;
  check("created: key, title, type, by, url", cr.key === "SHOP-1" && cr.title.startsWith("Packing") && cr.type === "Bug" && cr.by === "Alex Example" && cr.url === `https://${SITE}/browse/SHOP-1` && cr.id === "jira:10001:created");
  check("status: from, to, by, id from the history", stt.from === "To Do" && stt.to === "In Progress" && stt.by === "Sam Sample" && stt.id === "jira:10001:h501:status");
  check("assignee: to, from (none)", asg.to === "Sam Sample" && asg.from === null);
  check("comment: ADF body to text, mentions as text", cm.text === "Looks like the box table is empty @Robin Test" && cm.by === "Robin Test" && cm.id === "jira:10001:c701", cm.text);
  check("events filter: only the kinds the route asks for", J.jiraEvents([is], { since: T0, site: SITE, kinds: ["status"] }).map((e) => e.kind).join() === "status");
  check("snippets off: no comment text", J.jiraEvents([is], { since: T0, site: SITE, snippets: false }).find((e) => e.kind === "comment").text === null);
  const jsm = issue({ id: 2, key: "HELP-9", created: T0 - 86400e3, comments: [comment(1, T0 + 1e3, "Agent Example", "internal note", { jsdPublic: false })] });
  check("JSM internal comment is marked internal", J.jiraEvents([jsm], { since: T0, site: SITE })[0].internal === true);
  check("adfText: cut at max with …", J.adfText({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x".repeat(500) }] }] }, 50).length === 50);
}

// ======================================================================
section("3. Confluence JSON -> events");
{
  const res = [page({ id: 11, title: "Packing rules", n: 7, at: T0 + 5e3, message: "added box sizes" }), page({ id: 12, title: "New picking guide", n: 1, at: T0 + 6e3 }), page({ id: 13, title: "Typo fix", n: 3, at: T0 + 7e3, minor: true }), page({ id: 14, title: "Old", n: 2, at: T0 - 3600e3 })];
  const ev = J.confluenceEvents(res, { since: T0, site: SITE, base: `https://${SITE}/wiki` });
  check("page update and new page; minor edit and older change skipped", ev.map((e) => e.kind + ":" + e.title).join() === "updated:Packing rules,created:New picking guide", ev);
  check("update: version, by, edit message, link, space", ev[0].version === 7 && ev[0].by === "Kim Placeholder" && ev[0].message === "added box sizes" && ev[0].url === `https://${SITE}/wiki/spaces/WMS/pages/11` && ev[0].space === "WMS" && ev[0].id === "conf:11:v7");
  check("minorEdits: true includes them", J.confluenceEvents(res, { since: T0, site: SITE, minorEdits: true }).length === 3);
  check("kinds: only created", J.confluenceEvents(res, { since: T0, site: SITE, kinds: ["created"] }).length === 1);
}

// ======================================================================
section("4. events -> messages");
{
  const is = issue({ id: 1, key: "SHOP-142", created: T0 + 1e3, assignee: "Sam Sample", histories: [hist(9, T0 + 2e3, "Sam Sample", [statusItem("In progress", "Done")])], comments: [comment(5, T0 + 3e3, "Robin Test", "Fixed in the new build ")] });
  const [cr, stt, cm] = J.jiraEvents([is], { since: T0, site: SITE });
  const m = J.eventMessage(stt);
  check("status message: key, title, change, who, link", m === `**SHOP-142** · Packing screen shows no box advice\nStatus: In progress → Done · by Sam Sample\nhttps://${SITE}/browse/SHOP-142`, m);
  check("new issue message", J.eventMessage(cr) === `**SHOP-142** · Packing screen shows no box advice\nNew Bug · by Alex Example · assigned to Sam Sample · Medium\nhttps://${SITE}/browse/SHOP-142`, J.eventMessage(cr));
  check("comment message quotes a snippet", /^Comment by Robin Test: “Fixed in the new build @​Robin Test”$/m.test(J.eventMessage(cm)), J.eventMessage(cm));
  const conf = J.confluenceEvents([page({ id: 11, title: "Packing rules", n: 7, at: T0 + 5e3, message: "added box sizes" })], { since: T0, site: SITE })[0];
  check("Confluence message", J.eventMessage(conf) === `**Packing rules** · Confluence WMS\nUpdated by Kim Placeholder (v7): added box sizes\nhttps://${SITE}/wiki/spaces/WMS/pages/11`, J.eventMessage(conf));
  const evil = { ...stt, title: "@everyone urgent\nsee https://x.example/#" + "A".repeat(43), by: "@here" };
  const em = J.eventMessage(evil);
  check("text from Jira can't ping (@everyone, @here, @names) or carry an invite link, and stays on one line", !/@everyone|@here/.test(em) && /@​everyone/.test(em) && !/A{43}/.test(em) && em.split("\n").length === 3, em);
  const many = Array.from({ length: 12 }, (_, i) => ({ ...stt, id: "e" + i, key: "SHOP-" + (100 + i), url: `https://${SITE}/browse/SHOP-${100 + i}` }));
  check("up to burst: one message per event", J.buildMessages(many.slice(0, 5), { burst: 5 }).length === 5);
  const g = J.buildMessages(many, { burst: 5 });
  check("a burst: one grouped message with a count and one line per event (masked links)", g.length === 1 && g[0].text.startsWith("**12 Jira updates**") && g[0].text.split("\n").length === 13 && /• \[SHOP-100\]\(https:\/\/example-site\.atlassian\.net\/browse\/SHOP-100\) Packing screen shows no box advice: In progress → Done \(Sam Sample\)/.test(g[0].text) && g[0].ids.length === 12, g[0].text);
  const huge = Array.from({ length: 200 }, (_, i) => ({ ...stt, id: "h" + i, key: "SHOP-" + i, title: "A fairly long issue title number " + i + " with words" }));
  const hg = J.buildMessages(huge, { burst: 5, maxParts: 3 });
  check("a huge burst: at most maxParts messages of at most 2000 characters, ending in \"…and N more\"; every id handled", hg.length === 3 && hg.every((x) => x.text.length <= 2000) && /…and \d+ more$/.test(hg[2].text) && hg.flatMap((x) => x.ids).length === 200, hg.map((x) => x.text.length));
  check("mixed sources: \"Jira and Confluence updates\"", J.buildMessages([...many.slice(0, 5), conf], { burst: 5 })[0].text.startsWith("**6 Jira and Confluence updates**"));
  check("durations", J.fmtDuration(45 * 60e3) === "45 min" && J.fmtDuration(10 * 3600e3) === "10 h" && J.fmtDuration(52 * 3600e3) === "2 d 4 h");
}

// ======================================================================
section("5. polling end to end (fake Atlassian, fake Hive)");
{
  const { bot, hive, atl, clock, logs, saves } = makeBot();
  await bot.start();
  let r = await bot.poll();
  check("first poll: nothing posted, no Atlassian call, starts from now", r.ok && hive.sent.length === 0 && atl.calls.length === 0 && bot.state.routes[J.normalizeConfig(baseRaw()).cfg.routes[0].id].last === T0 && logs.some((l) => /first poll, starting from now/.test(l)), logs);
  clock.t = T0 + 60e3;
  atl.issues = [issue({ id: 1, key: "SHOP-1", created: T0 + 10e3, histories: [hist(11, T0 + 20e3, "Sam Sample", [statusItem("To Do", "In Progress")])], comments: [comment(21, T0 + 30e3, "Robin Test", "On it")] })];
  r = await bot.poll();
  const call = atl.calls.find((c) => c.path === "/rest/api/3/search/jql");
  check("second poll: POST /rest/api/3/search/jql with the route's JQL, a relative window, fields and expand=changelog", call && call.method === "POST" && call.body.jql === '(project = SHOP) AND updated >= "-6m" ORDER BY updated ASC' && call.body.expand === "changelog" && call.body.fields.includes("comment") && call.host === SITE, call);
  check("basic auth with email:token, only to the configured site", call.auth === "Basic " + Buffer.from("bot@example.com:" + TOKEN).toString("base64") && atl.calls.every((c) => c.host === SITE));
  check("new issue, status change, comment: 3 messages in #shop-dev", r.ok && r.posted === 3 && hive.sent.length === 3 && hive.sent.every((s) => s.channel === "shop-dev") && /New Bug/.test(hive.sent[0].text) && /Status: To Do → In Progress/.test(hive.sent[1].text) && /Comment by Robin Test/.test(hive.sent[2].text), hive.sent);
  check("state saved with the posted ids", saves.length >= 2 && Object.keys(saves.at(-1).routes[bot.state && Object.keys(bot.state.routes)[0]].seen).length === 3);
  clock.t = T0 + 120e3;
  r = await bot.poll();
  check("the next poll sees the same changes again (overlap): nothing re-posted", r.ok && hive.sent.length === 3);
  // restart: a new bot from the saved state
  const st = saves.at(-1);
  const b2 = makeBot({ state: st, atl, clock: { t: T0 + 180e3 } });
  await b2.bot.start();
  r = await b2.bot.poll();
  check("restart from the state file: nothing re-posted", r.ok && b2.hive.sent.length === 0, b2.hive.sent);
  atl.issues[0].changelog.histories.push(hist(12, T0 + 170e3, "Sam Sample", [statusItem("In Progress", "Done")]));
  atl.issues[0].changelog.total++;
  b2.clock.t = T0 + 240e3;
  r = await b2.bot.poll();
  check("restart: a change made while it was down (inside the window) is posted, once", b2.hive.sent.length === 1 && /In Progress → Done/.test(b2.hive.sent[0].text), b2.hive.sent);
  // catch-up cap: down for 10 hours
  const st2 = b2.saves.at(-1);
  const b3 = makeBot({ state: st2, atl, clock: { t: T0 + 240e3 + 10 * 3600e3 } });
  atl.calls.length = 0;
  atl.issues = [issue({ id: 5, key: "SHOP-5", created: b3.clock.t - 3600e3 }), issue({ id: 6, key: "SHOP-6", created: b3.clock.t - 5 * 3600e3 })];
  await b3.bot.start();
  r = await b3.bot.poll();
  const jql = atl.calls.find((c) => c.path === "/rest/api/3/search/jql").body.jql;
  check("catch-up: the query looks back at most catchUpHours (3 h + margin), not 10 h", /updated >= "-185m"/.test(jql), jql);
  check("catch-up: one summary line, then only the changes from the last 3 h", b3.hive.sent.length === 2 && /offline for 10 h; only changes from the last 3 h/.test(b3.hive.sent[0].text) && /SHOP-5/.test(b3.hive.sent[1].text) && !b3.hive.sent.some((s) => /SHOP-6/.test(s.text)), b3.hive.sent);
}

// ======================================================================
section("6. bursts, Confluence routes, pagination, capped changelogs");
{
  const raw = baseRaw({ routes: [{ jql: "project = SHOP", server: "Test", channel: "shop-dev" }, { confluence: { space: "WMS" }, server: "Test", channel: "announcements" }] });
  const { bot, hive, atl, clock } = makeBot({ raw, state: null });
  await bot.start(); await bot.poll(); // first poll
  clock.t = T0 + 60e3;
  atl.pageSize = 5; // the search pages 5 at a time
  atl.issues = Array.from({ length: 12 }, (_, i) => issue({ id: 100 + i, key: "SHOP-" + (100 + i), summary: "Bulk edited issue " + i, created: T0 - 86400e3, histories: [hist(1000 + i, T0 + 30e3, "Sam Sample", [statusItem("To Do", "Done")])] }));
  atl.pages = [page({ id: 11, title: "Packing rules", n: 7, at: T0 + 5e3 })];
  const r = await bot.poll();
  const shop = hive.sent.filter((s) => s.channel === "shop-dev"), ann = hive.sent.filter((s) => s.channel === "announcements");
  check("pagination: nextPageToken followed until isLast (12 issues in 3 pages)", atl.calls.filter((c) => c.path === "/rest/api/3/search/jql").length === 3 && atl.calls.filter((c) => c.body && c.body.nextPageToken).length === 2);
  check("a bulk edit of 12 issues: one grouped message, not 12", shop.length === 1 && /^\*\*12 Jira updates\*\*/.test(shop[0].text), shop.map((s) => s.text.slice(0, 60)));
  check("the Confluence route: GET /wiki/rest/api/search with CQL, one message in #announcements", ann.length === 1 && /Packing rules/.test(ann[0].text) && atl.calls.some((c) => c.path === "/wiki/rest/api/search" && /space = "WMS"/.test(c.query.cql) && c.query.expand === "content.version,content.space"), ann);
  // capped changelog / comments in the search -> the per-issue endpoints
  clock.t = T0 + 120e3;
  atl.pageSize = 50; atl.calls.length = 0;
  atl.issues = [issue({ id: 300, key: "SHOP-300", created: T0 - 86400e3, histories: [hist(1, T0 - 86000e3, "Old Person", [statusItem("A", "B")])], clTotal: 150, comments: [], cmTotal: 30 })];
  atl.changelogs["SHOP-300"] = { values: [hist(3000, T0 + 100e3, "Sam Sample", [statusItem("In Review", "Done")])], total: 150, isLast: true };
  atl.commentPages["SHOP-300"] = { comments: [comment(4000, T0 + 110e3, "Robin Test", "Shipped")], total: 30 };
  hive.sent.length = 0;
  await bot.poll();
  const clCall = atl.calls.find((c) => /\/changelog$/.test(c.path)), cmCall = atl.calls.find((c) => /\/comment$/.test(c.path));
  check("a capped changelog in the search: the newest page from /issue/{key}/changelog (startAt = total - 100)", clCall && clCall.query.startAt === "50" && clCall.query.maxResults === "100", clCall);
  check("a capped comment list: /issue/{key}/comment?orderBy=-created", cmCall && cmCall.query.orderBy === "-created");
  check("both events posted", hive.sent.filter((s) => s.channel === "shop-dev").length === 2 && hive.sent.some((s) => /In Review → Done/.test(s.text)) && hive.sent.some((s) => /Shipped/.test(s.text)), hive.sent);
}

// ======================================================================
section("7. the server's bot settings: paused, inactive channel, rate limit, refusals");
{
  // paused
  const hive = fakeHive({ botConfig: BC({ paused: true }) });
  const { bot, atl, clock, logs } = makeBot({ hive, state: null });
  await bot.start(); await bot.poll();
  clock.t = T0 + 60e3;
  atl.issues = [issue({ id: 1, key: "SHOP-1", created: T0 + 10e3 })];
  await bot.poll();
  check("paused (Server settings → Bots → Active off): nothing posted, Atlassian not asked, said once in the log", hive.sent.length === 0 && atl.calls.length === 0 && logs.filter((l) => /NOT posting \(server bot settings: the bot is paused\)/.test(l)).length === 1, logs);
  check("paused: presence says Idle \"Paused by an admin\"", J.jiraPresenceStatus(bot.presenceInfo("Test")).cs.t === "Paused by an admin");
  hive.botConfig = BC();
  clock.t = T0 + 120e3;
  await bot.poll();
  check("resumed: starts from the resume, what happened while paused isn't posted", hive.sent.length === 0 && logs.some((l) => /bot settings changed/.test(l)) && logs.some((l) => /: posting$/.test(l)), logs);
  atl.issues.push(issue({ id: 2, key: "SHOP-2", created: T0 + 150e3 }));
  clock.t = T0 + 180e3;
  await bot.poll();
  check("after the resume, new changes are posted", hive.sent.length === 1 && /SHOP-2/.test(hive.sent[0].text), hive.sent);
}
{
  // not active in the channel
  const hive = fakeHive({ botConfig: BC({ channels: ["c2"] }) });
  const { bot, atl, clock, logs } = makeBot({ hive });
  await bot.start(); await bot.poll();
  clock.t = T0 + 60e3; atl.issues = [issue({ id: 1, key: "SHOP-1", created: T0 + 10e3 })];
  await bot.poll();
  check("not active in #shop-dev: nothing posted, the reason in the log, presence Idle", hive.sent.length === 0 && logs.some((l) => /not active in this channel/.test(l)) && J.jiraPresenceStatus(bot.presenceInfo("Test")).st === "idle");
  const q = makeBot({ raw: baseRaw({ routes: [{ jql: "project = SHOP", server: "Test", channel: "quiet" }, { jql: "project = SHOP", server: "Test", channel: "nowhere" }] }) });
  await q.bot.start(); await q.bot.poll();
  check("a user-only channel and a missing channel: not posting, with the reason", q.logs.some((l) => /user only/.test(l)) && q.logs.some((l) => /no channel #nowhere/.test(l)));
}
{
  // the server's rate limit (2 a minute): bursts fold sooner, posts are paced
  const hive = fakeHive({ botConfig: BC({ rate: 2 }) });
  const { bot, atl, clock, sleeps } = makeBot({ hive });
  await bot.start(); await bot.poll();
  clock.t = T0 + 60e3;
  atl.issues = [1, 2, 3].map((i) => issue({ id: i, key: "SHOP-" + i, created: T0 + i * 1e3 }));
  await bot.poll();
  check("rate 2/min: 3 events become one grouped message (burst = min(burst, rate))", hive.sent.length === 1 && /^\*\*3 Jira updates\*\*/.test(hive.sent[0].text), hive.sent);
  atl.issues = [4, 5].map((i) => issue({ id: i, key: "SHOP-" + i, created: T0 + 60e3 + i * 1e3 }));
  clock.t = T0 + 70e3;
  await bot.poll();
  check("rate 2/min: the third message in a minute waits for a free slot (paced, not refused)", hive.sent.length === 3 && sleeps.some((s) => s > 40e3 && s <= 61e3), sleeps);
}
{
  // own hourly limit
  const { bot, hive, atl, clock, logs } = makeBot({ raw: baseRaw({ rate: { perMinute: 60, perHour: 3 } }) });
  await bot.start(); await bot.poll();
  clock.t = T0 + 60e3;
  atl.issues = [1, 2, 3, 4].map((i) => issue({ id: i, key: "SHOP-" + i, created: T0 + i * 1e3 }));
  await bot.poll();
  check("hourly limit 3, 4 events: folded into one grouped message instead of 4", hive.sent.length === 1 && /4 Jira updates/.test(hive.sent[0].text), hive.sent.map((s) => s.text.slice(0, 40)));
  bot.state.posts.push(clock.t, clock.t);
  atl.issues.push(issue({ id: 9, key: "SHOP-9", created: T0 + 70e3 }));
  clock.t = T0 + 90e3;
  await bot.poll();
  check("hourly limit reached: not posted, logged, not posted later either", hive.sent.length === 1 && logs.some((l) => /hourly limit \(3 messages\) reached: 1 event/.test(l)), logs);
  check("presence: Do not disturb \"Busy: hourly limit reached\"", J.jiraPresenceStatus(bot.presenceInfo("Test")).cs.t === "Busy: hourly limit reached");
}
{
  // the MCP layer refuses (bot settings changed between the check and the send): dropped, not retried
  const hive = fakeHive();
  const { bot, atl, clock, logs } = makeBot({ hive });
  await bot.start(); await bot.poll();
  hive.failSend = () => Object.assign(new Error('Not allowed by the bot settings of "Test" (Server settings → Bots): this bot may not post messages.'), { user: true });
  clock.t = T0 + 60e3; atl.issues = [issue({ id: 1, key: "SHOP-1", created: T0 + 10e3 })];
  await bot.poll();
  hive.failSend = null;
  clock.t = T0 + 120e3;
  await bot.poll();
  check("refused by the MCP layer's bot settings: logged, dropped, never re-posted", hive.sent.length === 0 && logs.some((l) => /not posted in Test\/#shop-dev: Not allowed by the bot settings/.test(l)), logs);
  // the MCP layer's rate refusal: waits the seconds it names, once
  let n = 0;
  hive.failSend = () => (n++ === 0 ? Object.assign(new Error('Not allowed by the bot settings of "Test" (Server settings → Bots): at most 6 messages a minute in #shop-dev; try again in 12 s.'), { user: true }) : null);
  atl.issues.push(issue({ id: 2, key: "SHOP-2", created: T0 + 150e3 }));
  clock.t = T0 + 180e3;
  const sl = clock.t;
  await bot.poll();
  check("the MCP layer's \"try again in 12 s\": waits and posts once", hive.sent.length === 1 && /SHOP-2/.test(hive.sent[0].text) && clock.t - sl >= 12e3);
  // a slowmode of an hour: the bot doesn't stand still for it
  hive.failSend = () => Object.assign(new Error("Slowmode in #shop-dev: nothing was sent, try again in 3600 s."), { user: true });
  atl.issues.push(issue({ id: 7, key: "SHOP-7", created: T0 + 210e3 }));
  const s2 = clock.t = T0 + 220e3;
  await bot.poll();
  check("the MCP layer's \"try again in 3600 s\": no hour of waiting, logged and dropped", hive.sent.length === 1 && clock.t - s2 < 60e3 && logs.some((l) => /not posted in Test\/#shop-dev: Slowmode/.test(l)), [clock.t - s2, logs.slice(-2)]);
  // Hive unreachable: kept for the next poll
  hive.failSend = () => new Error("Couldn't reach the Hive database (timeout).");
  atl.issues.push(issue({ id: 3, key: "SHOP-3", created: T0 + 200e3 }));
  clock.t = T0 + 240e3;
  await bot.poll();
  check("Hive unreachable: nothing lost, presence says Can't reach the server", hive.sent.length === 1 && J.jiraPresenceStatus(bot.presenceInfo("Test")).cs.t === "Can't reach the server");
  hive.failSend = null;
  clock.t = T0 + 300e3;
  await bot.poll();
  check("Hive back: the kept event is posted at the next poll, once", hive.sent.length === 2 && /SHOP-3/.test(hive.sent[1].text), hive.sent.map((s) => s.text.slice(0, 20)));
}

// ======================================================================
section("8. Atlassian errors: bad token, 429, server errors (no crash loop)");
{
  const { bot, hive, atl, clock, logs } = makeBot();
  await bot.start(); await bot.poll();
  atl.fail = { status: 401, body: { errorMessages: ["Client must be authenticated to access this resource. token " + TOKEN] } };
  clock.t = T0 + 60e3;
  let r = await bot.poll();
  check("401: a clear message, the next try in 15 min, no crash", !r.ok && r.wait === 15 * 60e3 && logs.some((l) => /Atlassian rejected the login \(401\): the email or API token is wrong/.test(l) && /Next try in 15 min/.test(l)), logs.slice(-2));
  check("the token never shows in the log, even when Atlassian echoes it", !logs.some((l) => l.includes(TOKEN)) && logs.some((l) => /\[token\]/.test(l)));
  check("401: presence Do not disturb \"Jira login failed\"", J.jiraPresenceStatus(bot.presenceInfo("Test")).cs.t === "Jira login failed");
  clock.t += r.wait;
  r = await bot.poll();
  check("401 again: waits longer (30 min), at most an hour", r.wait === 30 * 60e3);
  atl.fail = null;
  atl.issues = [issue({ id: 1, key: "SHOP-1", created: T0 + 10e3 })];
  clock.t += r.wait;
  r = await bot.poll();
  check("token fixed: the poll works again; the gap while it failed is caught up (within catchUpHours)", r.ok && hive.sent.length === 1 && /SHOP-1/.test(hive.sent[0].text) && J.jiraPresenceStatus(bot.presenceInfo("Test")).st === "online", hive.sent);
  // 429
  atl.fail = { status: 429, headers: { "Retry-After": "120" }, body: {} };
  clock.t += 60e3;
  r = await bot.poll();
  check("429 with Retry-After: 120 s: waits 120 s, presence \"Busy: Atlassian rate limit\"", !r.ok && r.wait === 120e3 && J.jiraPresenceStatus(bot.presenceInfo("Test")).cs.t === "Busy: Atlassian rate limit", r.wait);
  atl.fail = { status: 429, body: {} };
  clock.t += r.wait;
  r = await bot.poll();
  check("429 without Retry-After: backs off (more than a normal interval)", !r.ok && r.wait >= 60e3, r.wait);
  atl.fail = { status: 503, body: {} };
  clock.t += r.wait;
  r = await bot.poll();
  check("503: backs off, presence \"Can't reach Atlassian\"", !r.ok && r.wait >= 30e3 && J.jiraPresenceStatus(bot.presenceInfo("Test")).cs.t === "Can't reach Atlassian");
  atl.fail = (u) => (u.pathname === "/rest/api/3/search/jql" ? { status: 400, body: { errorMessages: ["Error in the JQL Query: 'projct' is not a field"] } } : null);
  clock.t += r.wait;
  r = await bot.poll();
  check("400 (a bad JQL): this route is skipped with the reason, the bot goes on", r.ok && logs.some((l) => /projct/.test(l) && /check the route's JQL/.test(l)));
  // the run loop survives a failing poll and keeps going until stopped
  atl.fail = { status: 401, body: {} };
  let rounds = 0;
  const lr = makeBot({ atl, state: bot.state });
  lr.bot.start();
  const origPoll = lr.bot.poll;
  const runP = (async () => { while (rounds < 3) { rounds++; const x = await origPoll(); lr.clock.t += x.wait; } lr.bot.stop("test"); })();
  await runP;
  check("three failing polls in a row: no exception, each waits", rounds === 3 && lr.logs.filter((l) => /401/.test(l)).length === 3);
  atl.fail = null;
  // a broken token in the config: no client, a clear line
  const nb = J.createJiraBot({ hive: fakeHive(), cfg: J.normalizeConfig(baseRaw()).cfg, client: () => { throw new Error("Atlassian API token: " + J.tokenProblem("placeholder")); }, log: (s) => nb_logs.push(s), now: () => T0 });
  var nb_logs = [];
  await nb.start();
  r = await nb.poll();
  check("token still the placeholder: not polled, clear reason, waits 15 min", !r.ok && r.wait === 15 * 60e3 && nb_logs.some((l) => /token is still the placeholder/.test(l)));
}

// ======================================================================
section("9. dry run, kill switch, --since, two routes into one channel");
{
  const raw = baseRaw({ routes: [{ jql: "project = SHOP", server: "Test", channel: "shop-dev" }, { jql: "labels = packing", server: "Test", channel: "shop-dev" }] });
  const { bot, hive, atl, clock } = makeBot({ raw });
  await bot.start(); await bot.poll();
  clock.t = T0 + 60e3; atl.issues = [issue({ id: 1, key: "SHOP-1", created: T0 + 10e3 })];
  await bot.poll();
  clock.t = T0 + 120e3;
  await bot.poll();
  check("an issue matched by two routes into the same channel: posted once, not again later", hive.sent.length === 1, hive.sent.length);
}
{
  const { bot, hive, atl, clock, outs, saves } = makeBot({ dryRun: true, since: 2 * 3600e3 });
  atl.issues = [issue({ id: 1, key: "SHOP-1", created: T0 - 3600e3 })];
  await bot.start();
  const r = await bot.poll();
  check("--dry-run --since 2h: prints what it would post, posts nothing, saves no state", r.ok && hive.sent.length === 0 && outs.some((o) => /would post in Test\/#shop-dev/.test(o) && /SHOP-1/.test(o)) && saves.length === 0, outs);
  check("--since: the first poll looks back 2 h (+ margin)", /"-125m"/.test(atl.calls.find((c) => c.body).body.jql));
  clock.t += 60e3;
  outs.length = 0;
  await bot.poll();
  check("dry run: the same event isn't printed twice", !outs.some((o) => /SHOP-1/.test(o)));
  check("--since only on this run's first poll (then the normal window)", /"-6m"/.test(atl.calls.filter((c) => c.body).at(-1).body.jql));
  let enabled = true;
  const k = makeBot({ loadConfig: () => ({ cfg: { enabled } }) });
  await k.bot.start(); await k.bot.poll();
  enabled = false;
  await k.bot.poll();
  check("kill switch: \"enabled\": false stops it at the next poll", /enabled is false/.test(k.bot.stopped || ""));
}

// ======================================================================
section("10. /jira <KEY> lookup (read only)");
{
  const hive = fakeHive({ botConfig: BC() });
  const { bot, atl, clock } = makeBot({ hive, raw: baseRaw({ lookup: true }) });
  await bot.start(); await bot.channels("Test");
  atl.issues = [issue({ id: 1, key: "SHOP-1", created: T0 - 3600e3, updated: T0 - 7200e3, status: "In Progress", assignee: "Sam Sample" })];
  const m = (text, channel = "#shop-dev", o = {}) => ({ id: "50", text, channel, author: "Someone", author_id: "u1", ...o });
  let a = await bot.lookupMessage(m("/jira shop-1"), "Test");
  const q = atl.calls.at(-1);
  check("/jira SHOP-1: looked up within the channel's route (JQL `(<route>) AND key = ...`), summary answer", a && /\*\*SHOP-1\*\* · Packing screen/.test(a.text) && /Bug · In Progress · assigned to Sam Sample · Medium · updated 2 h ago/.test(a.text) && q.body.jql === '(project = SHOP) AND key = "SHOP-1"', [a, q && q.body]);
  clock.t += 10e3;
  a = await bot.lookupMessage(m("/jira SHOP-77"), "Test");
  check("an issue outside the route: \"not found, or not in what this channel follows\"", a && /SHOP-77: not found/.test(a.text));
  clock.t += 10e3;
  check("in a channel without a Jira route: no answer", (await bot.lookupMessage(m("/jira SHOP-1", "#general"), "Test")) === null);
  check("from a bot or itself: no answer", (await bot.lookupMessage(m("/jira SHOP-1", "#shop-dev", { author_bot: true }), "Test")) === null && (await bot.lookupMessage(m("/jira SHOP-1", "#shop-dev", { mine: true }), "Test")) === null);
  a = await bot.lookupMessage(m("/jira"), "Test");
  check("/jira alone: help (read only, no creating issues)", a && /Read only/.test(a.text));
  clock.t += 10e3;
  a = await bot.lookupMessage(m("/jira hello there"), "Test");
  check("not an issue key: a hint", a && /Give me an issue key/.test(a.text));
  clock.t += 10e3;
  a = await bot.lookupMessage(m("@Jira SHOP-1"), "Test");
  check("@Jira SHOP-1 works too", a && /\*\*SHOP-1\*\*/.test(a.text));
  hive.botConfig = BC({ commands: { ...BC().commands, ask: { on: false, channels: null } } });
  await bot.channels("Test");
  clock.t += 10e3;
  check("\"ask\" turned off on the Bots page: no answer", (await bot.lookupMessage(m("/jira SHOP-1"), "Test")) === null);
  hive.botConfig = BC({ paused: true });
  await bot.channels("Test");
  clock.t += 10e3;
  check("paused: no answer", (await bot.lookupMessage(m("/jira SHOP-1"), "Test")) === null);
  hive.botConfig = BC();
  await bot.channels("Test");
  hive.pending = [m("/jira SHOP-1")];
  clock.t += 10e3;
  const loop = bot.lookupLoop("Test", { timeout: 1 });
  for (let i = 0; i < 100 && !hive.sent.length; i++) await new Promise((ok) => setTimeout(ok, 10));
  bot.stop("test"); await loop;
  check("the wait loop answers as a reply to the message", hive.sent.length === 1 && hive.sent[0].replyTo === "50" && /SHOP-1/.test(hive.sent[0].text), hive.sent);
}

// ======================================================================
section("11. presence status");
{
  const s = (o) => J.jiraPresenceStatus(o).st + ": " + J.jiraPresenceStatus(o).cs.t;
  check("running, nothing failing: Online \"Posting Jira updates\"", s({ botCfg: null, active: 1 }) === "online: Posting Jira updates");
  check("no active route here: Idle", s({ active: 0 }) === "idle: Not active in any channel here");
  check("admin pause wins over failures", s({ botCfg: { paused: true }, active: 1, atlassian: "auth" }) === "idle: Paused by an admin");
}

// ======================================================================
section("12. command line (temp HOME, nothing real touched)");
{
  const home = join(tmp, "home");
  mkdirSync(home, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, HIVE_MCP_CONFIG: join(home, "no-such-mcp.json") };
  delete env.HIVE_JIRA_BOT_CONFIG;
  const run = (args) => new Promise((ok) => execFile(process.execPath, [join(here, "jira-bot.mjs"), ...args], { env, timeout: 20000 }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, stdout, stderr })));
  let r = await run(["--init"]);
  const path = join(home, ".hive-jira-bot.json");
  check("--init writes ~/.hive-jira-bot.json in the (temp) home", r.code === 0 && existsSync(path) && /Wrote an example config/.test(r.stdout), r);
  const written = JSON.parse(readFileSync(path, "utf8"));
  check("the written example: placeholders only", written.token === J.TOKEN_PLACEHOLDER && written.site === "your-site.atlassian.net");
  writeFileSync(path, JSON.stringify({ ...written, interval: 120 }));
  r = await run(["--init"]);
  check("--init again: doesn't overwrite", /already exists/.test(r.stdout) && JSON.parse(readFileSync(path, "utf8")).interval === 120);
  r = await run(["--help"]);
  check("--help", r.code === 0 && /--dry-run/.test(r.stdout) && /--once/.test(r.stdout) && /--check/.test(r.stdout));
  r = await run(["--bogus"]);
  check("unknown option: exit 2", r.code === 2 && /unknown option/.test(r.stderr));
  r = await run(["--once"]);
  check("the placeholder token: not starting, clear reason, exit 1, before touching Hive", r.code === 1 && /not starting: Atlassian API token: the token is still the placeholder/.test(r.stderr) && !/posting as/.test(r.stderr), r.stderr);
  writeFileSync(path, JSON.stringify({ routes: {} }));
  r = await run(["--check"]);
  check("a bad config: config errors, exit 1", r.code === 1 && /config error/.test(r.stderr));
  check("the state file name sits next to the config", J.statePathOf("/x/.hive-jira-bot.json") === "/x/.hive-jira-bot.state.json");
  check("--since parsing", J.parseSince("30m") === 30 * 60e3 && J.parseSince("2h") === 7200e3 && J.parseSince("x") === null);
}

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
