#!/usr/bin/env node
// Jira / Confluence reporting bot for Hive: polls an Atlassian Cloud site and posts what changed into Hive channels,
// as its own bot member (BOT tag, online in the member list, Server settings → Bots apply to it).
//
//   node tools/jira-bot.mjs              run it (Ctrl+C stops it)
//   node tools/jira-bot.mjs --init       write an example ~/.hive-jira-bot.json (never overwrites; placeholders only)
//   node tools/jira-bot.mjs --check      show the routes, resolve servers and channels, the server's bot settings;
//                                        calls nothing on Atlassian (add --atlassian to test the login and each query)
//   node tools/jira-bot.mjs --dry-run    poll and print what it would post; posts nothing, saves no state
//   node tools/jira-bot.mjs --once       one poll, then exit (with --dry-run: print one poll)
//   node tools/jira-bot.mjs --join <invite link>   join a server with the bot's Hive identity (mcpConfig)
//   options: --config <path> (default ~/.hive-jira-bot.json or HIVE_JIRA_BOT_CONFIG), --since <30m|2h> (look back this
//            far on the first poll instead of starting from now; at most catchUpHours), --verbose
//
// Atlassian side (read only, polling: Hive has no public endpoint for webhooks):
//   Jira / Jira Service Management: POST /rest/api/3/search/jql (the enhanced search; the old /rest/api/3/search is
//     gone) with `(<route jql>) AND updated >= "-<n>m"`, fields + expand=changelog. Events come from the issue's created
//     time (new issue), its changelog (status, assignee) and its comments. The search returns a capped changelog and
//     comment list; when an issue has more, GET /rest/api/3/issue/{key}/changelog (last page) and
//     GET /rest/api/3/issue/{key}/comment?orderBy=-created fill in. JSM queues are plain Jira projects.
//   Confluence: GET /wiki/rest/api/search with CQL `space = "X" AND type in (page, blogpost) AND lastmodified >=
//     now("-<n>m")` (the v1 CQL search; v2 has no CQL search).
//   Relative times ("-15m") are used because absolute JQL/CQL times are read in the Atlassian user's own time zone.
//   Auth: the account's email + an API token (basic auth), from the bot's config file outside the repo (or tokenFile).
//   The token is never logged, never posted and never sent anywhere but the configured site.
//
// Hive side: mcp/hive-mcp.mjs in-process (callHiveTool), like tools/claude-bot.mjs. "mcpConfig" points to the bot's own
// identity file (a separate member called e.g. "Jira"); the MCP layer refuses what the server's bot settings forbid.
// The Hive side never polls the database: the servers' settings logs follow Supabase Realtime events (watchServer), so
// the channel listing on every Atlassian poll is answered from memory, and /jira lookups (lookup: true) wait on
// hive_wait_for_messages, which a Realtime INSERT event resolves. Only the Atlassian side polls, every "interval"
// seconds (default 60), against Atlassian, not Supabase.
//
// State: <config>.state.json next to the config: per route the last poll time and the ids of the events it posted, so
// a restart neither re-posts nor skips. After a long stop it catches up at most catchUpHours and says so in one line.

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, resolve as resolvePath, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { hiveLayer, botOffWhy, cmdOn, parseWordCommand, botWordOf, chanKey, channelMode, redactSecrets, readJson, expandHome, mentions, botCfgLine } from "./claude-bot.mjs";

// ---------- config ----------
export const JIRA_KINDS = ["created", "status", "comment", "assigned"];
export const CONF_KINDS = ["created", "updated"];
export const TOKEN_PLACEHOLDER = "PASTE-YOUR-ATLASSIAN-API-TOKEN-HERE";
export const RATE_DEFAULTS = { perMinute: 6, perHour: 120 };
export const MAX_LEN = 2000;
export const EXAMPLE_CONFIG = {
  enabled: true,
  site: "your-site.atlassian.net",
  email: "you@example.com",
  token: TOKEN_PLACEHOLDER,
  interval: 60,
  catchUpHours: 3,
  mcpConfig: "~/.hive-jira-identity.json",
  name: "Jira",
  routes: [
    { jql: "project = SHOP", server: "My Hive", channel: "shop-dev", events: ["created", "status", "comment", "assigned"] },
    { jql: "project = HELP AND issuetype = \"Service Request\"", server: "My Hive", channel: "support", events: ["created", "comment"] },
    { confluence: { space: "WMS" }, server: "My Hive", channel: "announcements" },
  ],
};
export const defaultConfigPath = (env = process.env) => env.HIVE_JIRA_BOT_CONFIG || join(homedir(), ".hive-jira-bot.json");
export const statePathOf = (configPath) => configPath.replace(/\.json$/i, "") + ".state.json";
const routeIdOf = (r) => createHash("sha1").update(JSON.stringify([r.jql || null, r.confluence || null, r.server, chanKey(r.channel)])).digest("hex").slice(0, 12);

// raw JSON -> { cfg, errors, warnings }
export function normalizeConfig(raw) {
  const errors = [], warnings = [];
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : (errors.push("the config must be a JSON object"), {});
  const num = (v, def, min, max, what) => {
    if (v == null) return def;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) { errors.push(`${what} must be a number from ${min} to ${max}`); return def; }
    return n;
  };
  const str = (v, what, max = 500) => { if (v == null || v === "") return null; if (typeof v !== "string") { errors.push(`${what} must be a string`); return null; } return v.trim().slice(0, max); };
  const cfg = { enabled: r.enabled !== false, presence: r.presence !== false, lookup: r.lookup === true, snippets: r.snippets !== false, minorEdits: r.minorEdits === true };
  let site = str(r.site, "site", 200);
  if (site) site = site.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  if (!site) errors.push(`site is required: your Atlassian site, e.g. "your-site.atlassian.net"`);
  else if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(site)) errors.push("site must be a host name like your-site.atlassian.net");
  else if (!/\.atlassian\.net$/.test(site)) warnings.push(`site "${site}" isn't an *.atlassian.net address (fine for a custom domain)`);
  cfg.site = site;
  cfg.email = str(r.email, "email", 200);
  cfg.token = str(r.token, "token", 2000);
  cfg.tokenFile = str(r.tokenFile, "tokenFile", 1000);
  if (!cfg.email) errors.push("email is required: the Atlassian account the API token belongs to");
  if (!cfg.token && !cfg.tokenFile) errors.push("token (or tokenFile: a text file that holds only the token) is required");
  cfg.interval = num(r.interval, 60, 30, 3600, "interval");
  cfg.catchUpHours = num(r.catchUpHours, 3, 0.25, 72, "catchUpHours");
  cfg.burst = Math.floor(num(r.burst, 5, 1, 50, "burst"));
  cfg.maxParts = Math.floor(num(r.maxParts, 3, 1, 5, "maxParts"));
  cfg.maxIssues = Math.floor(num(r.maxIssues, 100, 1, 1000, "maxIssues"));
  if (r.rate != null && (typeof r.rate !== "object" || Array.isArray(r.rate))) errors.push("rate must be an object");
  const rr = r.rate && typeof r.rate === "object" && !Array.isArray(r.rate) ? r.rate : {};
  for (const k of Object.keys(rr)) if (!(k in RATE_DEFAULTS)) warnings.push(`rate.${k} is not a known setting (ignored)`);
  cfg.rate = { perMinute: Math.floor(num(rr.perMinute, RATE_DEFAULTS.perMinute, 1, 60, "rate.perMinute")), perHour: Math.floor(num(rr.perHour, RATE_DEFAULTS.perHour, 1, 1000, "rate.perHour")) };
  cfg.mcpConfig = str(r.mcpConfig, "mcpConfig", 1000);
  cfg.name = str(r.name, "name", 30) || "Jira";
  cfg.routes = [];
  if (!Array.isArray(r.routes) || !r.routes.length) errors.push(`routes must be a list: [{"jql": "project = SHOP", "server": "<server>", "channel": "<channel>"}]`);
  else r.routes.forEach((x, i) => {
    const w = `routes[${i}]`;
    if (!x || typeof x !== "object" || Array.isArray(x)) { errors.push(`${w} must be an object`); return; }
    const server = str(x.server, w + ".server", 200), channel = str(x.channel, w + ".channel", 100);
    if (!server) errors.push(`${w}.server is required (a server name or id from the bot's Hive identity)`);
    if (!channel) errors.push(`${w}.channel is required`);
    const out = { server, channel: channel ? channel.replace(/^#/, "") : channel, label: str(x.label, w + ".label", 60) };
    if (x.jql != null && x.confluence != null) errors.push(`${w}: give either jql or confluence, not both`);
    if (x.jql != null) {
      const jql = str(x.jql, w + ".jql", 2000);
      if (!jql) errors.push(`${w}.jql is empty`);
      out.type = "jira"; out.jql = jql ? jql.replace(/\border\s+by\b[\s\S]*$/i, "").trim() : "";
      if (jql && out.jql !== jql) warnings.push(`${w}.jql: its ORDER BY is ignored (the bot sorts by update time)`);
    } else if (x.confluence != null) {
      const c = x.confluence;
      if (!c || typeof c !== "object" || Array.isArray(c)) { errors.push(`${w}.confluence must be an object: {"space": "KEY"} or {"cql": "..."}`); return; }
      out.type = "confluence"; out.confluence = {};
      if (c.space != null) { const s = str(c.space, w + ".confluence.space", 100); if (!s || !/^~?[A-Za-z0-9_-]+$/.test(s)) errors.push(`${w}.confluence.space must be a space key like WMS`); else out.confluence.space = s; }
      if (c.cql != null) { const q = str(c.cql, w + ".confluence.cql", 2000); if (q) out.confluence.cql = q.replace(/\border\s+by\b[\s\S]*$/i, "").trim(); }
      if (!out.confluence.space && !out.confluence.cql) errors.push(`${w}.confluence needs a space or a cql`);
    } else { errors.push(`${w} needs jql (Jira / JSM) or confluence ({"space": "KEY"})`); return; }
    const kinds = out.type === "jira" ? JIRA_KINDS : CONF_KINDS;
    if (x.events == null) out.events = [...kinds];
    else if (!Array.isArray(x.events) || !x.events.length || !x.events.every((k) => kinds.includes(k))) { errors.push(`${w}.events must be a list of ${kinds.join(", ")}`); out.events = [...kinds]; }
    else out.events = [...new Set(x.events)];
    out.id = routeIdOf(out);
    cfg.routes.push(out);
  });
  if (!cfg.mcpConfig) warnings.push(`no mcpConfig: the bot posts as the Hive MCP server's own identity (~/.hive-mcp.json). For its own "Jira" member set "mcpConfig" and use --join`);
  return { cfg, errors, warnings };
}

function writeJsonAtomic(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + ".tmp-" + process.pid;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
}
export function initConfig(path) {
  if (existsSync(path)) return { written: false, path };
  writeJsonAtomic(path, EXAMPLE_CONFIG);
  return { written: true, path };
}
// the API token: from the config, or from tokenFile (read on every poll, so a fix needs no restart). -> {state, token}
export function readToken(cfg, baseDir = ".") {
  let t = cfg.token;
  if (!t && cfg.tokenFile) {
    const p = expandHome(cfg.tokenFile), f = isAbsolute(p) ? p : resolvePath(baseDir, p);
    try { t = readFileSync(f, "utf8").replace(/^﻿/, "").trim(); } catch (e) { return { state: e.code === "ENOENT" ? "no-file" : "unreadable" }; }
  }
  if (!t) return { state: "empty" };
  if (/PASTE-YOUR|your-token|<token>/i.test(t)) return { state: "placeholder" };
  if (/\s/.test(t) || t.length < 16) return { state: "invalid" };
  return { state: "ok", token: t };
}
const TOKEN_WHY = { "no-file": "the token file doesn't exist", unreadable: "the token file can't be read", empty: "no token", placeholder: "the token is still the placeholder: paste your API token and save", invalid: "the token doesn't look like an API token (one line, no spaces)" };
export const tokenProblem = (s) => TOKEN_WHY[s] || "no token";

// ---------- Atlassian (fetch injectable) ----------
export class AtlassianError extends Error {
  constructor(message, { status = 0, kind = "network", retryAfter = null } = {}) { super(message); Object.assign(this, { status, kind, retryAfter }); }
}
const WHY_STATUS = {
  401: "Atlassian rejected the login (401): the email or API token is wrong, expired or revoked. Make a new token at id.atlassian.com → Security → API tokens and put it in the bot config",
  403: "Atlassian said 403 (forbidden): the account may not see this (Browse projects / space permission), or the site blocks API tokens",
  404: "Atlassian said 404: wrong site, or Jira / Confluence isn't on it",
};
// -> {myself, searchJql, changelog, comments, confluenceSearch}; every call throws AtlassianError on failure, with
// kind auth | forbidden | rate | bad-request | server | network, and retryAfter (seconds) for 429
export function atlassianClient({ site, email, token, fetchImpl = globalThis.fetch, timeoutMs = 30000 }) {
  const base = "https://" + site;
  const auth = "Basic " + Buffer.from(`${email}:${token}`).toString("base64");
  const scrub = (s) => String(s ?? "").split(token).join("[token]").split(auth).join("[auth]").slice(0, 300);
  async function call(method, path, { query = null, body = null, signal = null } = {}) {
    const url = base + path + (query ? "?" + new URLSearchParams(query).toString() : "");
    const t = AbortSignal.timeout(timeoutMs);
    let r;
    try {
      r = await fetchImpl(url, { method, headers: { Authorization: auth, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: signal ? AbortSignal.any([signal, t]) : t, redirect: "error" });
    } catch (e) {
      if (signal && signal.aborted) throw e;
      throw new AtlassianError(`couldn't reach ${site} (${e.name === "TimeoutError" ? "timeout" : scrub(e.cause && e.cause.code || e.message)})`, { kind: "network" });
    }
    if (r.ok) { try { return await r.json(); } catch { throw new AtlassianError(`${site} sent something that isn't JSON (${method} ${path})`, { status: r.status, kind: "server" }); } }
    const text = await r.text().catch(() => "");
    let detail = "";
    try { const j = JSON.parse(text); detail = [...(j.errorMessages || []), ...Object.values(j.errors || {}), j.message].filter(Boolean).join("; "); } catch { detail = text; }
    detail = scrub(detail.replace(/\s+/g, " "));
    const s = r.status;
    if (s === 429) {
      const ra = Number((r.headers && r.headers.get && r.headers.get("retry-after")) || NaN);
      throw new AtlassianError(`Atlassian rate limit (429)${Number.isFinite(ra) ? `: try again in ${ra} s` : ""}`, { status: s, kind: "rate", retryAfter: Number.isFinite(ra) ? ra : null });
    }
    const kind = s === 401 ? "auth" : s === 403 ? "forbidden" : s === 400 || s === 404 ? "bad-request" : s >= 500 ? "server" : "bad-request";
    throw new AtlassianError(`${WHY_STATUS[s] || `Atlassian said HTTP ${s} (${method} ${path})`}${detail ? ": " + detail : ""}`, { status: s, kind });
  }
  return {
    site, base,
    myself: (signal) => call("GET", "/rest/api/3/myself", { signal }),
    searchJql: ({ jql, fields, expand = null, maxResults = 50, nextPageToken = null }, signal) => call("POST", "/rest/api/3/search/jql", { body: { jql, fields, maxResults, ...(expand ? { expand } : {}), ...(nextPageToken ? { nextPageToken } : {}) }, signal }),
    changelog: (key, startAt, maxResults, signal) => call("GET", `/rest/api/3/issue/${encodeURIComponent(key)}/changelog`, { query: { startAt: String(startAt), maxResults: String(maxResults) }, signal }),
    comments: (key, signal) => call("GET", `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { query: { orderBy: "-created", maxResults: "50" }, signal }),
    confluenceSearch: (cql, limit, signal) => call("GET", "/wiki/rest/api/search", { query: { cql, limit: String(limit), expand: "content.version,content.space" }, signal }),
  };
}

// ---------- queries ----------
export const MARGIN_MIN = 5; // look a little further back than the last poll: clock skew and Atlassian's search index lag
export const lookbackMinutes = (from, now) => Math.max(1, Math.ceil((now - from) / 60e3)) + MARGIN_MIN;
export function jqlFor(route, minutes) { return `(${route.jql}) AND updated >= "-${minutes}m" ORDER BY updated ASC`; }
export function cqlFor(route, minutes) {
  const c = route.confluence, parts = [];
  if (c.space) parts.push(`space = "${c.space}"`);
  if (c.cql) parts.push(`(${c.cql})`);
  if (!c.cql || !/\btype\b/i.test(c.cql)) parts.push("type in (page, blogpost)");
  return `${parts.join(" AND ")} AND lastmodified >= now("-${minutes}m") ORDER BY lastmodified ASC`;
}
export const JIRA_FIELDS = ["summary", "status", "assignee", "reporter", "creator", "created", "updated", "issuetype", "priority", "comment"];

// one route's issues changed in the last `minutes`, with full recent changelogs and comments
export async function fetchJiraIssues(client, route, minutes, { maxIssues = 100, signal = null } = {}) {
  const issues = [];
  let token = null, truncated = false;
  do {
    const r = await client.searchJql({ jql: jqlFor(route, minutes), fields: JIRA_FIELDS, expand: "changelog", maxResults: Math.min(50, maxIssues), nextPageToken: token }, signal);
    issues.push(...(r.issues || []));
    token = r.isLast === false || (r.nextPageToken && r.isLast !== true) ? r.nextPageToken || null : null;
    if (issues.length >= maxIssues && token) { truncated = true; break; }
  } while (token);
  for (const is of issues) {
    const cl = is.changelog;
    if (cl && Number(cl.total) > (cl.histories || []).length) { // capped in the search: the newest page from the changelog endpoint
      const total = Number(cl.total), start = Math.max(0, total - 100);
      const page = await client.changelog(is.key, start, 100, signal);
      is.changelog = { total, histories: page.values || [] };
    }
    const cm = is.fields && is.fields.comment;
    if (cm && Number(cm.total) > (cm.comments || []).length) {
      const page = await client.comments(is.key, signal);
      is.fields.comment = { total: page.total, comments: page.comments || [] };
    }
  }
  return { issues: issues.slice(0, maxIssues), truncated };
}
export async function fetchConfluence(client, route, minutes, { limit = 50, signal = null } = {}) {
  const r = await client.confluenceSearch(cqlFor(route, minutes), limit, signal);
  return { results: r.results || [], base: (r._links && r._links.base) || null, truncated: Number(r.totalSize) > (r.results || []).length };
}

// ---------- Atlassian JSON -> events (pure) ----------
// Atlassian Document Format (comment bodies) -> plain text
export function adfText(node, max = 400) {
  const out = [];
  const walk = (n) => {
    if (out.join("").length > max * 2 || n == null) return;
    if (typeof n === "string") { out.push(n); return; }
    if (n.type === "text") out.push(n.text || "");
    else if (n.type === "mention") out.push((n.attrs && n.attrs.text) || "@someone");
    else if (n.type === "emoji") out.push((n.attrs && (n.attrs.text || n.attrs.shortName)) || "");
    else if (n.type === "hardBreak") out.push(" ");
    else if (n.type === "inlineCard" || n.type === "blockCard") out.push((n.attrs && n.attrs.url) || "");
    else if (n.type === "mediaSingle" || n.type === "mediaGroup" || n.type === "media") { out.push(" [attachment] "); return; }
    for (const c of n.content || []) walk(c);
    if (["paragraph", "heading", "listItem", "blockquote", "codeBlock", "tableRow"].includes(n.type)) out.push(" ");
  };
  walk(node);
  const t = out.join("").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}
const nameOf = (u) => (u && (u.displayName || u.name)) || null;
const timeOf = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };

// issues (search results, with changelog and comments) -> events since `since` (ms), oldest first, of the given kinds
export function jiraEvents(issues, { since, site, kinds = JIRA_KINDS, snippets = true }) {
  const ev = [];
  for (const is of issues || []) {
    const f = is.fields || {}, key = is.key, url = `https://${site}/browse/${key}`;
    const base = { source: "jira", key, issueId: String(is.id), title: f.summary || "", url };
    const created = timeOf(f.created);
    if (kinds.includes("created") && created != null && created >= since)
      ev.push({ ...base, id: `jira:${is.id}:created`, kind: "created", at: created, by: nameOf(f.creator) || nameOf(f.reporter), type: f.issuetype && f.issuetype.name, status: f.status && f.status.name, assignee: nameOf(f.assignee), priority: f.priority && f.priority.name });
    for (const h of (is.changelog && is.changelog.histories) || []) {
      const at = timeOf(h.created);
      if (at == null || at < since) continue;
      for (const it of h.items || []) {
        const field = it.fieldId || it.field;
        if (field === "status" && kinds.includes("status")) ev.push({ ...base, id: `jira:${is.id}:h${h.id}:status`, kind: "status", at, by: nameOf(h.author), from: it.fromString || null, to: it.toString || null });
        else if (field === "assignee" && kinds.includes("assigned")) ev.push({ ...base, id: `jira:${is.id}:h${h.id}:assignee`, kind: "assigned", at, by: nameOf(h.author), from: it.fromString || null, to: it.toString || null });
      }
    }
    if (kinds.includes("comment")) for (const c of (f.comment && f.comment.comments) || []) {
      const at = timeOf(c.created);
      if (at == null || at < since) continue;
      ev.push({ ...base, id: `jira:${is.id}:c${c.id}`, kind: "comment", at, by: nameOf(c.author), text: snippets ? adfText(c.body, 200) : null, internal: c.jsdPublic === false });
    }
  }
  return ev.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}
// Confluence search results -> events since `since`; minor edits ("don't notify watchers") only with minorEdits
export function confluenceEvents(results, { since, site, base = null, kinds = CONF_KINDS, minorEdits = false }) {
  const ev = [], root = base || `https://${site}/wiki`;
  for (const r of results || []) {
    const c = r.content || r, v = c.version || {};
    const at = timeOf(v.when || r.lastModified);
    if (at == null || at < since) continue;
    const kind = Number(v.number) === 1 ? "created" : "updated";
    if (!kinds.includes(kind)) continue;
    if (kind === "updated" && v.minorEdit === true && !minorEdits) continue;
    const webui = (c._links && c._links.webui) || r.url || "";
    ev.push({ source: "confluence", id: `conf:${c.id}:v${v.number || 0}`, kind, at, title: c.title || r.title || "", pageType: c.type || "page", space: (c.space && (c.space.key || c.space.name)) || null, version: v.number || null, by: nameOf(v.by), message: v.message || null, url: /^https?:\/\//.test(webui) ? webui : root + webui });
  }
  return ev.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

// ---------- events -> messages (pure) ----------
// text from Atlassian goes into a chat: one line, no pings (@everyone / @name would notify people), no keys or invite links
export function clean(s, max = 120) {
  let t = String(s ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  t = t.replace(/@(?=[\wÀ-￿])/g, "@​");
  t = redactSecrets(t);
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}
const who = (n) => (n ? clean(n, 40) : "someone");
const arrow = (a, b) => `${clean(a || "none", 40)} → ${clean(b || "none", 40)}`;
// one event, one message
export function eventMessage(e) {
  if (e.source === "confluence") {
    const head = `**${clean(e.title) || "(untitled)"}** · Confluence${e.space ? " " + clean(e.space, 30) : ""}`;
    const what = e.kind === "created" ? `New ${e.pageType === "blogpost" ? "blog post" : "page"} by ${who(e.by)}` : `Updated by ${who(e.by)}${e.version ? ` (v${e.version})` : ""}${e.message ? `: ${clean(e.message, 150)}` : ""}`;
    return `${head}\n${what}\n${e.url}`;
  }
  const head = `**${e.key}** · ${clean(e.title) || "(no summary)"}`;
  let what;
  if (e.kind === "created") what = `New ${clean(e.type || "issue", 30)} · by ${who(e.by)}${e.assignee ? ` · assigned to ${who(e.assignee)}` : ""}${e.priority ? ` · ${clean(e.priority, 20)}` : ""}`;
  else if (e.kind === "status") what = `Status: ${arrow(e.from, e.to)} · by ${who(e.by)}`;
  else if (e.kind === "assigned") what = `${e.to ? `Assigned to ${who(e.to)}` : "Unassigned"}${e.from ? ` (was ${who(e.from)})` : ""} · by ${who(e.by)}`;
  else if (e.kind === "comment") what = `${e.internal ? "Internal comment" : "Comment"} by ${who(e.by)}${e.text ? `: “${clean(e.text, 200)}”` : ""}`;
  else what = e.kind;
  return `${head}\n${what}\n${e.url}`;
}
// one event, one line (for a grouped message)
export function eventLine(e) {
  if (e.source === "confluence") return `• [${clean(e.title, 80) || "(untitled)"}](${e.url}): ${e.kind === "created" ? "new" : "updated"} (${who(e.by)})`;
  const t = clean(e.title, 60);
  const what = e.kind === "created" ? `new ${clean(e.type || "issue", 30)}` : e.kind === "status" ? arrow(e.from, e.to) : e.kind === "assigned" ? (e.to ? `assigned to ${who(e.to)}` : "unassigned") : e.kind === "comment" ? (e.internal ? "internal comment" : "comment") : e.kind;
  return `• [${e.key}](${e.url}) ${t}: ${what} (${who(e.by)})`;
}
// a channel's events of one poll -> [{text, ids}]. Up to `burst` events: one message each. More: grouped lines, at most
// maxParts messages; what doesn't fit ends in "…and N more" (still counted as handled, so it isn't posted again)
export function buildMessages(events, { burst = 5, maxParts = 3, max = MAX_LEN } = {}) {
  if (!events.length) return [];
  if (events.length <= burst) return events.map((e) => ({ text: eventMessage(e), ids: [e.id] }));
  const allConf = events.every((e) => e.source === "confluence"), allJira = events.every((e) => e.source === "jira");
  const header = `**${events.length} ${allJira ? "Jira" : allConf ? "Confluence" : "Jira and Confluence"} updates**`;
  const msgs = [];
  let cur = { text: header, ids: [] }, i = 0;
  for (; i < events.length; i++) {
    const line = eventLine(events[i]);
    if (cur.text.length + 1 + line.length > max - 40) { // room for the "…and N more" line
      if (msgs.length + 1 >= maxParts) break;
      msgs.push(cur); cur = { text: "", ids: [] };
    }
    cur.text += (cur.text ? "\n" : "") + line; cur.ids.push(events[i].id);
  }
  if (i < events.length) { cur.text += `\n…and ${events.length - i} more`; cur.ids.push(...events.slice(i).map((e) => e.id)); }
  msgs.push(cur);
  return msgs;
}
export function fmtDuration(ms) {
  const m = Math.round(ms / 60e3);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d} d${h % 24 ? " " + (h % 24) + " h" : ""}` : `${h} h${m % 60 && h < 6 ? " " + (m % 60) + " min" : ""}`;
}
export const catchUpLine = (away, hours) => `⏳ The Jira bot was offline for ${fmtDuration(away)}; only changes from the last ${fmtDuration(hours * 3600e3)} are posted here.`;

// ---------- presence ----------
export const PRESENCE_TEXT = { online: "Posting Jira updates", adminPause: "Paused by an admin", inactive: "Not active in any channel here", auth: "Jira login failed", rate: "Busy: Atlassian rate limit", atlassian: "Can't reach Atlassian", hive: "Can't reach the server", hour: "Busy: hourly limit reached" };
// info: bot.presenceInfo(server) -> {st, cs, why} for tools/bot-presence.mjs createBotPresence
export function jiraPresenceStatus(info) {
  const out = (st, key) => ({ st, cs: { t: PRESENCE_TEXT[key], e: "", until: 0 }, why: key });
  if (!info) return out("online", "online");
  if (info.botCfg && info.botCfg.paused) return out("idle", "adminPause");
  if (info.active === 0) return out("idle", "inactive");
  if (info.atlassian === "auth" || info.atlassian === "forbidden") return out("dnd", "auth");
  if (info.atlassian === "rate") return out("dnd", "rate");
  if (info.atlassian) return out("dnd", "atlassian");
  if (info.hiveError) return out("dnd", "hive");
  if (info.hourFull) return out("dnd", "hour");
  return out("online", "online");
}

// ---------- the bot ----------
// hive: hiveLayer(...) or a fake; client(): an atlassianClient (made per poll, so a new token in the config is picked up),
// or throws when there is no usable token; state: {routes: {id: {last, seen: {eventId: at}}}, posts: [ms]}
const sleeper = (ms, signal) => new Promise((ok) => { const t = setTimeout(ok, ms); signal?.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true }); });
export const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
export function createJiraBot({ hive, client, cfg, state = null, saveState = () => {}, loadConfig = null, log = () => {}, out = () => {}, now = Date.now, sleep = sleeper, dryRun = false, since = null, verbose = false }) {
  const st = { routes: {}, posts: [], ...(state && typeof state === "object" ? JSON.parse(JSON.stringify(state)) : {}) };
  if (!st.routes || typeof st.routes !== "object") st.routes = {};
  if (!Array.isArray(st.posts)) st.posts = [];
  const ac = new AbortController();
  const sinceDone = new Set(), chans = new Map(), botCfgs = new Map(), offNoted = new Map(), sent = new Map(); // sent: "server|channel" -> [ms] (per-minute pacing)
  const stats = { posted: 0, events: 0, dropped: 0, errors: 0, polls: 0 };
  let botName = cfg.name || "Jira", stopped = null, atl = null, atlFails = 0, hiveError = null, presenceHook = () => {};
  const nudge = (server = null) => { try { presenceHook(server); } catch {} };
  const servers = [...new Set(cfg.routes.map((r) => r.server))];
  const save = () => { if (!dryRun) { prune(); try { saveState(st); } catch (e) { log("couldn't save the state: " + e.message); } } };
  function prune() {
    const keep = now() - (cfg.catchUpHours * 3600e3 + 2 * 3600e3);
    for (const [id, r] of Object.entries(st.routes)) {
      if (!cfg.routes.some((x) => x.id === id) && r.last < keep) { delete st.routes[id]; continue; }
      const ents = Object.entries(r.seen || {}).filter(([, at]) => at >= keep).sort((a, b) => a[1] - b[1]).slice(-5000);
      r.seen = Object.fromEntries(ents);
    }
    st.posts = st.posts.filter((t) => t > now() - 3600e3);
  }
  const setAtl = (v) => { const was = atl; atl = v; if (was !== v) nudge(); };
  const setHive = (v) => { const was = !!hiveError; hiveError = v; if (was !== !!v) nudge(); };

  async function start() {
    const ls = await hive.listServers();
    botName = ls.posting_as || botName;
    return { botName, servers: ls.servers || [] };
  }
  async function channels(server) {
    const r = await hive.listChannels(server);
    const old = botCfgs.get(server);
    if (r.bot_config && typeof r.bot_config === "object") botCfgs.set(server, r.bot_config); else botCfgs.delete(server);
    const sig = (x) => JSON.stringify(x ? { ...x, set_at: null } : null);
    if (old !== undefined && sig(old) !== sig(botCfgs.get(server))) { log(`${server}: the server's bot settings changed: ${botCfgLine(botCfgs.get(server) || null, botName)}`); nudge(server); }
    const list = (r.channels || []).map((ch) => ({ ...ch, key: chanKey(ch.name) }));
    chans.set(server, list);
    return list;
  }
  // can a route post where it points? -> {ok, ch, why}
  function where(route) {
    const list = chans.get(route.server);
    if (!list) return { ok: false, why: `server "${route.server}" not reachable or not in the bot's identity` };
    const k = chanKey(route.channel), ch = list.find((c) => c.key === k || String(c.id).toLowerCase() === k);
    if (!ch) return { ok: false, why: `no channel #${route.channel} in ${route.server}` };
    if (ch.hidden) return { ok: false, ch, why: "the channel is hidden from the bot" };
    if (ch.no_key) return { ok: false, ch, why: "the bot has no key for this channel (private, or user only)" };
    if (channelMode(ch) === "none") return { ok: false, ch, why: "the channel's AI mode is user only" };
    const off = botOffWhy(botCfgs.get(route.server) || null, ch);
    if (off) return { ok: false, ch, why: `server bot settings: ${off === "paused" ? "the bot is paused" : off}`, botOff: true };
    return { ok: true, ch };
  }
  function presenceInfo(server) {
    const rs = cfg.routes.filter((r) => r.server === server);
    return { botCfg: botCfgs.get(server) || null, active: chans.has(server) ? rs.filter((r) => where(r).ok).length : null, atlassian: atl, hiveError: !!hiveError, hourFull: st.posts.filter((t) => t > now() - 3600e3).length >= cfg.rate.perHour };
  }
  // Atlassian failure -> how long to wait before the next poll (ms); logged without the token
  function backoffFor(e) {
    atlFails++;
    if (e.kind === "auth" || e.kind === "forbidden") return Math.min(15 * 60e3 * 2 ** Math.min(atlFails - 1, 2), 60 * 60e3);
    if (e.kind === "rate") return Math.max((e.retryAfter || 0) * 1000, Math.min(60e3 * 2 ** Math.min(atlFails - 1, 4), 15 * 60e3), 30e3);
    return Math.min(30e3 * 2 ** Math.min(atlFails - 1, 5), 10 * 60e3);
  }
  async function eventsOf(route, cl, from, t0, floor = null) { // floor: nothing older is ever posted (first poll, a pause, the catch-up cap)
    const minutes = lookbackMinutes(from, t0), fromT = Math.max(from - MARGIN_MIN * 60e3, floor ?? -Infinity);
    if (route.type === "jira") {
      const r = await fetchJiraIssues(cl, route, minutes, { maxIssues: cfg.maxIssues, signal: ac.signal });
      if (r.truncated) log(`route ${route.label || route.jql}: more than ${cfg.maxIssues} changed issues in one poll; only the first ${cfg.maxIssues} are looked at`);
      return jiraEvents(r.issues, { since: fromT, site: cfg.site, kinds: route.events, snippets: cfg.snippets });
    }
    const r = await fetchConfluence(cl, route, minutes, { signal: ac.signal });
    return confluenceEvents(r.results, { since: fromT, site: cfg.site, base: r.base, kinds: route.events, minorEdits: cfg.minorEdits });
  }
  const label = (r) => r.label || (r.type === "jira" ? r.jql : "Confluence " + (r.confluence.space || r.confluence.cql));
  // pace one channel's posts: the server's rate (messages a minute) and this file's perMinute; waits (sleep) for a free slot
  async function slot(server, channel) {
    const bc = botCfgs.get(server), perMin = Math.min(cfg.rate.perMinute, bc && bc.configured && bc.rate ? bc.rate : Infinity), k = server + "|" + chanKey(channel);
    for (;;) {
      const l = (sent.get(k) || []).filter((t) => t > now() - 60e3);
      sent.set(k, l);
      if (l.length < perMin) return;
      await sleep(l[0] + 60e3 - now() + 50, ac.signal);
      if (stopped) return;
    }
  }
  // post one message; -> "ok" | "dropped" (Hive refused it for good: bot settings, permission) | "retry" (Hive unreachable)
  async function post(server, channel, text, replyTo = null) {
    if (dryRun) { out(`--- would post in ${server}/#${channel}:\n${text}`); return "ok"; }
    for (let attempt = 0; attempt < 2; attempt++) {
      await slot(server, channel);
      if (stopped) return "retry";
      try {
        await hive.send(server, channel, text, replyTo);
        const k = server + "|" + chanKey(channel); (sent.get(k) || sent.set(k, []).get(k)).push(now());
        st.posts.push(now()); stats.posted++; setHive(null);
        return "ok";
      } catch (e) {
        const m = /try again in (\d+) s/.exec(e.message || "");
        if (e.user && m && m[1] <= 300 && attempt === 0) { log(`${server}/#${channel}: ${e.message}`); await sleep(Number(m[1]) * 1000 + 100, ac.signal); continue; } // (a slowmode can be an hour: the other channels don't wait for that)
        if (e.user) { log(`not posted in ${server}/#${channel}: ${e.message}`); return "dropped"; }
        stats.errors++; setHive(e.message); log(`couldn't post in ${server}/#${channel}: ${e.message} (tried again next poll)`);
        return "retry";
      }
    }
    return "dropped";
  }

  // one poll of every route. -> {ok, wait (ms until the next poll), posted, error?}
  async function poll() {
    stats.polls++;
    const t0 = now();
    if (loadConfig) {
      try { const c = loadConfig(); if (c && c.cfg && c.cfg.enabled === false) { stop("enabled is false in the bot config"); return { ok: true, wait: 0, posted: 0 }; } }
      catch (e) { log("couldn't re-read the bot config: " + e.message); }
    }
    let hiveDown = null;
    for (const s of servers) {
      try { await channels(s); }
      catch (e) { chans.delete(s); hiveDown = e.message; log(`server "${s}": ${e.message}`); }
    }
    setHive(hiveDown); // (presence) "Can't reach the server" while listing a server fails
    let cl;
    try { cl = client(); } catch (e) { setAtl("auth"); log(e.message); return { ok: false, wait: 15 * 60e3, posted: 0, error: e }; }
    const byChan = new Map(), routeOk = new Map(), notes = new Map(); // "server|channel" -> {server, channel, events}
    for (const route of cfg.routes) {
      const rs = st.routes[route.id] || (st.routes[route.id] = { last: null, seen: {} });
      const w = where(route);
      const offKey = w.ok ? null : w.why;
      if (offNoted.get(route.id) !== offKey) { offNoted.set(route.id, offKey); log(w.ok ? `route ${label(route)} -> ${route.server}/#${route.channel}: posting` : `route ${label(route)} -> ${route.server}/#${route.channel}: NOT posting (${w.why})`); }
      if (!w.ok) { // paused, inactive, no channel: quiet. When it comes back it starts from then (nothing piles up)
        if (rs.last == null || w.botOff) { rs.last = t0; rs.floor = t0; }
        continue;
      }
      let from = rs.last, floor = rs.floor ?? null;
      if (since && !sinceDone.has(route.id)) { // --since: this run's first poll looks back that far (at most catchUpHours), floor or not
        sinceDone.add(route.id);
        const back = t0 - Math.min(since, cfg.catchUpHours * 3600e3);
        if (from == null || back < from) { from = back; floor = back; log(`route ${label(route)}: looking back ${fmtDuration(t0 - back)} (--since)`); }
      }
      if (from == null) { rs.last = t0; rs.floor = t0; routeOk.set(route.id, true); log(`route ${label(route)}: first poll, starting from now (nothing older is posted)`); continue; }
      const cap = t0 - cfg.catchUpHours * 3600e3;
      const k = route.server + "|" + chanKey(w.ch.name);
      if (from < cap) {
        const away = t0 - from;
        log(`route ${label(route)}: last poll ${fmtDuration(away)} ago; catching up the last ${cfg.catchUpHours} h only`);
        if (!notes.has(k)) notes.set(k, catchUpLine(away, cfg.catchUpHours));
        from = cap; floor = Math.max(floor ?? cap, cap); rs.floor = floor;
      }
      let evs;
      try { evs = await eventsOf(route, cl, from, t0, floor); }
      catch (e) {
        if (stopped || ac.signal.aborted) return { ok: false, wait: 0, posted: 0 };
        if (!(e instanceof AtlassianError)) throw e;
        stats.errors++;
        setAtl(e.kind === "bad-request" ? atl : e.kind);
        if (e.kind === "bad-request") { log(`route ${label(route)}: ${e.message} (check the route's JQL / CQL; skipped this poll)`); continue; }
        const wait = backoffFor(e);
        log(`${e.message}. Next try in ${fmtDuration(wait)}.`);
        save();
        return { ok: false, wait, posted: 0, error: e };
      }
      const fresh = evs.filter((e) => !rs.seen[e.id]);
      routeOk.set(route.id, true);
      if (!fresh.length) continue;
      const c = byChan.get(k) || { server: route.server, channel: w.ch.name.replace(/^#/, ""), events: [], routes: new Set() };
      for (const e of fresh) { const x = c.events.find((y) => y.id === e.id); if (x) x.routes.push(route.id); else c.events.push({ ...e, routes: [route.id] }); } // two routes, one channel: posted once
      c.routes.add(route.id);
      byChan.set(k, c);
    }
    atlFails = 0; setAtl(null);
    let posted = 0;
    for (const [k, text] of notes) { // catch-up notes, one per channel
      const [server] = k.split("|"), ch = (chans.get(server) || []).find((c) => server + "|" + c.key === k);
      if (ch && (await post(server, ch.name.replace(/^#/, ""), text)) === "ok") posted++;
    }
    const failedRoutes = new Set();
    for (const c of byChan.values()) {
      c.events.sort((a, b) => a.at - b.at);
      stats.events += c.events.length;
      const bc = botCfgs.get(c.server);
      const perMin = Math.min(cfg.rate.perMinute, bc && bc.configured && bc.rate ? bc.rate : Infinity);
      let msgs = buildMessages(c.events, { burst: Math.max(1, Math.min(cfg.burst, perMin)), maxParts: cfg.maxParts });
      const left = cfg.rate.perHour - st.posts.filter((t) => t > now() - 3600e3).length;
      if (msgs.length > left && left > 0 && msgs.length > 1) msgs = buildMessages(c.events, { burst: 0, maxParts: Math.max(1, Math.min(left, cfg.maxParts)) }); // fold into fewer
      const mark = (ids) => { for (const id of ids) { const e = c.events.find((x) => x.id === id); if (e) for (const r of e.routes) st.routes[r].seen[id] = e.at; } };
      for (const m of msgs) {
        if (stopped) { for (const r of c.routes) failedRoutes.add(r); break; }
        if (!dryRun && st.posts.filter((t) => t > now() - 3600e3).length >= cfg.rate.perHour) {
          stats.dropped += m.ids.length; mark(m.ids); nudge(c.server);
          log(`hourly limit (${cfg.rate.perHour} messages) reached: ${m.ids.length} event(s) for ${c.server}/#${c.channel} not posted`);
          continue;
        }
        const r = await post(c.server, c.channel, m.text);
        if (r === "ok") { posted++; mark(m.ids); if (verbose) log(`posted in ${c.server}/#${c.channel}: ${JSON.stringify(m.text)}`); }
        else if (r === "dropped") { stats.dropped += m.ids.length; mark(m.ids); }
        else { for (const id of m.ids) { const e = c.events.find((x) => x.id === id); if (e) for (const r of e.routes) failedRoutes.add(r); } }
      }
      log(`${c.server}/#${c.channel}: ${c.events.length} event(s) in ${msgs.length} message(s)${dryRun ? " (dry run)" : ""}`);
    }
    for (const route of cfg.routes) if (routeOk.get(route.id) && !failedRoutes.has(route.id)) st.routes[route.id].last = t0;
    save();
    return { ok: true, wait: cfg.interval * 1000, posted };
  }

  // ---- /jira <KEY>: a read-only lookup, answered only with what the channel's own routes would show ----
  const lookups = new Map(); // "server|channel" -> last answer ms
  async function lookupMessage(m, server) {
    if (!m || m.mine || m.author_bot || !String(m.text || "").trim()) return null;
    const list = chans.get(server) || [], ch = list.find((c) => c.key === chanKey(m.channel));
    if (!ch) return null;
    const routes = cfg.routes.filter((r) => r.type === "jira" && r.server === server && chanKey(r.channel) === ch.key);
    if (!routes.length) return null; // only in channels it posts Jira updates into
    if (!where(routes[0]).ok) return null;
    const bc = botCfgs.get(server) || null, word = (bc && bc.word) || botWordOf(botName);
    let c = parseWordCommand(m.text, word), how = c ? (c.cmd === "help" ? "help" : "ask") : null;
    if (!c && mentions(m.text, [botName])) { const rest = String(m.text).replace(new RegExp("@" + botName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), "").trim(); c = /^help$/i.test(rest) || !rest ? { cmd: "help", arg: "" } : { cmd: "ask", arg: rest }; how = "mention"; }
    if (!c) return null;
    if (!cmdOn(bc, how, ch.id) || (how === "mention" && !cmdOn(bc, c.cmd === "help" ? "help" : "ask", ch.id))) return null;
    const chName = ch.name.replace(/^#/, "");
    if (c.cmd === "help") return { channel: chName, text: `I post Jira${cfg.routes.some((r) => r.type === "confluence") ? " and Confluence" : ""} updates here. \`/${word} SHOP-123\` (any issue key this channel follows) shows that issue's summary. Read only: I can't create or change issues.` };
    const key = String(c.arg || "").trim().split(/\s+/)[0].toUpperCase();
    if (!ISSUE_KEY_RE.test(key)) return { channel: chName, text: `Give me an issue key, like \`/${word} SHOP-123\`.` };
    const lk = server + "|" + ch.key;
    if (now() - (lookups.get(lk) || 0) < 5000) return null;
    lookups.set(lk, now());
    let cl;
    try { cl = client(); } catch (e) { return { channel: chName, text: "I can't look that up right now: my Atlassian login isn't set up." }; }
    for (const r of routes) {
      let res;
      try { res = await cl.searchJql({ jql: `(${r.jql}) AND key = "${key}"`, fields: JIRA_FIELDS.filter((f) => f !== "comment"), maxResults: 1 }, ac.signal); }
      catch (e) { if (e.kind === "bad-request") continue; log(`lookup ${key}: ${e.message}`); return { channel: chName, text: `I can't reach Jira right now (${e.kind === "auth" ? "login failed" : e.kind === "rate" ? "rate limited" : "unreachable"}).` }; }
      const is = (res.issues || [])[0];
      if (is) {
        const f = is.fields || {};
        const bits = [f.issuetype && f.issuetype.name, f.status && f.status.name, f.assignee ? "assigned to " + nameOf(f.assignee) : "unassigned", f.priority && f.priority.name].filter(Boolean).map((x) => clean(x, 40));
        const upd = timeOf(f.updated);
        return { channel: chName, text: `**${is.key}** · ${clean(f.summary) || "(no summary)"}\n${bits.join(" · ")}${upd ? ` · updated ${fmtDuration(Math.max(0, now() - upd))} ago` : ""}\nhttps://${cfg.site}/browse/${is.key}` };
      }
    }
    return { channel: chName, text: `${key}: not found, or not in what this channel follows.` };
  }
  async function lookupLoop(server, { timeout = 60 } = {}) {
    let cursor = null, backoff = 5000;
    while (!stopped) {
      try {
        if (!chans.has(server)) await channels(server);
        const r = await hive.wait(server, cursor, timeout, ac.signal);
        if (stopped) break;
        if (r && r.cursor) cursor = r.cursor;
        if (r && r.bot_config && typeof r.bot_config === "object") botCfgs.set(server, r.bot_config);
        for (const m of (r && r.messages) || []) {
          const a = await lookupMessage(m, server);
          if (a) await post(server, a.channel, a.text, m.id);
        }
        backoff = 5000;
      } catch (e) {
        if (stopped) break;
        // a brake of the MCP code (database over quota, rate limited: e.retryAt) is waited out, not retried every few seconds
        const pause = Math.max(backoff, Math.min(60 * 60e3, (Number(e.retryAt) || 0) - now()));
        log(`waiting in ${server} failed: ${e.message} (again in ${Math.round(pause / 1000)} s)`);
        await sleep(pause, ac.signal);
        backoff = Math.min(backoff * 2, 120e3);
      }
    }
  }
  async function run() {
    while (!stopped) {
      let r;
      try { r = await poll(); }
      catch (e) { stats.errors++; log("poll failed: " + (e && e.message || e)); r = { wait: 60e3 }; }
      if (stopped) break;
      await sleep(r.wait, ac.signal);
    }
  }
  function stop(why) { if (stopped) return; stopped = why || "stopped"; log("stopping: " + stopped); ac.abort(); }
  return { start, channels, where, poll, run, lookupLoop, lookupMessage, stop, state: st, stats, botCfgs, presenceInfo, setPresenceHook(f) { presenceHook = typeof f === "function" ? f : () => {}; },
    get stopped() { return stopped; }, get atlassian() { return atl; }, get botName() { return botName; } };
}

// ---------- command line ----------
export function parseSince(s) {
  const m = /^(\d+(?:\.\d+)?)\s*(m|min|h|d)$/i.exec(String(s || "").trim());
  if (!m) return null;
  return Number(m[1]) * { m: 60e3, min: 60e3, h: 3600e3, d: 86400e3 }[m[2].toLowerCase()];
}
function parseArgs(argv) {
  const o = { config: null, init: false, check: false, atlassian: false, dryRun: false, once: false, verbose: false, join: null, since: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--config") o.config = argv[++i];
    else if (a === "--init") o.init = true;
    else if (a === "--check") o.check = true;
    else if (a === "--atlassian") o.atlassian = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--once") o.once = true;
    else if (a === "--verbose") o.verbose = true;
    else if (a === "--join") o.join = argv[++i];
    else if (a === "--since") { o.since = parseSince(argv[++i]); if (!o.since) throw new Error("--since takes a time like 30m, 2h or 1d"); }
    else if (a === "-h" || a === "--help") o.help = true;
    else throw new Error(`unknown option ${a} (see --help)`);
  }
  return o;
}
const HELP = `Jira / Confluence bot for Hive (polls Atlassian Cloud read-only, posts updates into channels)

  node tools/jira-bot.mjs              run it (Ctrl+C stops it)
  node tools/jira-bot.mjs --init       write an example config (never overwrites; placeholders only)
  node tools/jira-bot.mjs --check      routes, servers, channels, bot settings; no Atlassian call
  node tools/jira-bot.mjs --check --atlassian   also test the login and each route's query (read only)
  node tools/jira-bot.mjs --dry-run    poll and print what it would post; posts nothing, saves no state
  node tools/jira-bot.mjs --once       one poll, then exit
  node tools/jira-bot.mjs --join <invite link>   join a server with the bot's Hive identity (mcpConfig)
  --config <path>   bot config (default ~/.hive-jira-bot.json, or HIVE_JIRA_BOT_CONFIG)
  --since <30m|2h>  on a first poll, look back this far instead of starting now (at most catchUpHours)
  --verbose         log the message texts too

Kill switch: "enabled": false in the config stops it at the next poll.`;

const stamp = () => new Date().toISOString().slice(11, 19);
async function main() {
  let opt;
  try { opt = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  if (opt.help) { console.log(HELP); return; }
  const path = resolvePath(opt.config || defaultConfigPath());
  let tag = "jira-bot";
  const log = (s) => console.error(`[${tag} ${stamp()}] ${s}`);
  if (opt.init) {
    const r = initConfig(path);
    console.log(r.written ? `Wrote an example config to ${r.path}. Put your site, email, API token, servers and channels in it, then run --check.` : `${r.path} already exists; not touching it.`);
    return;
  }
  const load = () => { const raw = readJson(path); if (raw === undefined) throw new Error(`no bot config at ${path}. Make one with --init.`); return normalizeConfig(raw); };
  let loaded;
  try { loaded = load(); } catch (e) { console.error(e.message); process.exit(1); }
  const { cfg, errors, warnings } = loaded;
  for (const w of warnings) log("warning: " + w);
  if (errors.length) { for (const e of errors) console.error("config error: " + e); process.exit(1); }
  const baseDir = dirname(path);
  const tokenNow = () => { try { const c = load(); if (!c.errors.length) return readToken(c.cfg, baseDir); } catch {} return readToken(cfg, baseDir); };
  const credsNow = () => { try { const c = load(); if (!c.errors.length) return c.cfg; } catch {} return cfg; };
  const tk = readToken(cfg, baseDir);
  if (!opt.check && !opt.join && tk.state !== "ok") { console.error(`not starting: Atlassian API token: ${tokenProblem(tk.state)} (${path})`); process.exit(1); }
  if (cfg.mcpConfig) {
    const p = expandHome(cfg.mcpConfig), mp = isAbsolute(p) ? p : resolvePath(baseDir, p);
    process.env.HIVE_MCP_CONFIG = mp;
    if (opt.join && !existsSync(mp)) { writeJsonAtomic(mp, { name: cfg.name }); log(`made the bot's identity file ${mp} (name "${cfg.name}")`); }
  }
  const { callHiveTool } = await import("../mcp/hive-mcp.mjs");
  if (opt.join) {
    const r = await callHiveTool("hive_add_server", { invite_link: opt.join, wait_seconds: 60 });
    console.log(r.added ? `Joined "${r.server}" (${(r.channels || []).join(", ")}).` : r.pending ? `Asked to join "${r.server}": nobody has let it in yet. Keep Hive open on one of your devices; --check looks again.` : r.already_configured ? `Already in "${r.server}".` : JSON.stringify(r));
    return;
  }
  const hive = hiveLayer(callHiveTool);
  const statePath = statePathOf(path);
  let state = null;
  try { state = readJson(statePath) || null; } catch (e) { log(`state file unreadable (${e.message}); starting from now`); }
  const client = () => { const t = tokenNow(); if (t.state !== "ok") throw new Error(`Atlassian API token: ${tokenProblem(t.state)}`); const c = credsNow(); return atlassianClient({ site: c.site, email: c.email, token: t.token }); };
  const bot = createJiraBot({ hive, client, cfg, state, saveState: (s) => writeJsonAtomic(statePath, s), loadConfig: load, log, out: (s) => console.log(s), dryRun: opt.dryRun, since: opt.since, verbose: opt.verbose });
  let info;
  try { info = await bot.start(); } catch (e) { log("can't reach Hive: " + e.message); process.exit(1); }
  tag = info.botName;
  log(`posting as "${info.botName}" to ${cfg.routes.length} route(s), every ${cfg.interval} s, site ${cfg.site}, token: ${tk.state === "ok" ? "set" : "NOT set (" + tokenProblem(tk.state) + ")"}${opt.dryRun ? "; DRY RUN, nothing is posted" : ""}`);
  const servers = [...new Set(cfg.routes.map((r) => r.server))];
  for (const s of servers) {
    try { await bot.channels(s); log(`${s}: server bot settings: ${botCfgLine(bot.botCfgs.get(s) || null, info.botName)}`); }
    catch (e) { log(`server "${s}": ${e.message}`); }
  }
  for (const r of cfg.routes) { const w = bot.where(r); log(`  ${r.type === "jira" ? "Jira " + JSON.stringify(r.jql) : "Confluence " + JSON.stringify(r.confluence)} -> ${r.server}/#${r.channel} [${r.events.join(", ")}]: ${w.ok ? "posting" : "NOT posting (" + w.why + ")"}`); }
  if (opt.check) {
    log(`rate: at most ${cfg.rate.perMinute}/min per channel (or the server's bot setting, if lower), ${cfg.rate.perHour}/hour; more than ${cfg.burst} events in a channel per poll are grouped; catch-up at most ${cfg.catchUpHours} h`);
    if (opt.atlassian) {
      if (tk.state !== "ok") { log(`Atlassian: not tested: token ${tokenProblem(tk.state)}`); process.exit(1); }
      const cl = client();
      try { await cl.myself(); log(`Atlassian: login ok (${cfg.site})`); } catch (e) { log("Atlassian: " + e.message); process.exit(1); }
      for (const r of cfg.routes) {
        try {
          if (r.type === "jira") { const x = await cl.searchJql({ jql: jqlFor(r, 24 * 60), fields: ["summary"], maxResults: 50 }); log(`  Jira ${JSON.stringify(r.jql)}: query ok, ${(x.issues || []).length}${x.isLast === false ? "+" : ""} issue(s) changed in the last 24 h`); }
          else { const x = await cl.confluenceSearch(cqlFor(r, 24 * 60), 25); log(`  Confluence ${JSON.stringify(r.confluence)}: query ok, ${(x.results || []).length} page(s) changed in the last 24 h`); }
        } catch (e) { log(`  ${r.type === "jira" ? "Jira " + JSON.stringify(r.jql) : "Confluence"}: ${e.message}`); }
      }
    }
    log(`check done; nothing was posted${opt.atlassian ? "" : " and Atlassian wasn't called (add --atlassian to test the login)"}`);
    return;
  }
  if (opt.once) {
    const r = await bot.poll();
    log(r.ok ? `one poll done: ${r.posted} message(s)${opt.dryRun ? " (dry run: none posted)" : " posted"}` : `poll failed: ${r.error ? r.error.message : "?"}`);
    process.exit(r.ok ? 0 : 1);
  }
  // Hive side: the settings logs follow Realtime events from here on (no database read on each Atlassian poll)
  if (!opt.dryRun) {
    const { watchServer } = await import("../mcp/hive-mcp.mjs");
    for (const s of servers) { try { await watchServer(s); } catch (e) { log(`server "${s}": no live updates (${e.message})`); } }
  }
  let presence = null;
  const active = servers.filter((s) => bot.presenceInfo(s).active !== null); // every server it reached (Idle there when paused or inactive)
  if (cfg.presence && !opt.dryRun && active.length) {
    const { presenceFor } = await import("../mcp/hive-mcp.mjs");
    const { createBotPresence } = await import("./bot-presence.mjs");
    try {
      presence = createBotPresence({ servers: active, log, seal: (server, s) => presenceFor(server, s), status: (server) => jiraPresenceStatus(bot.presenceInfo(server)) });
      bot.setPresenceHook((server) => presence.refresh(server).catch(() => {}));
      presence.start();
    } catch (e) { log("presence off: " + e.message); presence = null; }
  }
  const leave = () => (presence ? presence.stop().catch(() => {}) : Promise.resolve());
  const onSig = () => { bot.stop("Ctrl+C"); leave().finally(() => setTimeout(() => process.exit(0), 500).unref()); };
  process.on("SIGINT", onSig); process.on("SIGTERM", onSig);
  log(`running (Ctrl+C or "enabled": false in ${path} stops it)`);
  await Promise.all([bot.run(), ...(cfg.lookup ? servers.map((s) => bot.lookupLoop(s)) : [])]);
  await leave();
  log(`stopped. ${bot.stats.posted} message(s) posted, ${bot.stats.events} event(s), ${bot.stats.dropped} dropped, ${bot.stats.errors} error(s)`);
  process.exit(0);
}

const isMain = (() => { try { return realpathSync(process.argv[1] || "").toLowerCase() === realpathSync(fileURLToPath(import.meta.url)).toLowerCase(); } catch { return false; } })();
if (isMain) main().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
