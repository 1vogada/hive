import { channelSlug, clean } from "../../src/shared/basics.js";
import { context, readJsonFile, writeConfig } from "./config.mjs";
import { fail, log, nameKey } from "./core.mjs";
import { deriveServer, senderId } from "./crypto.mjs";
import { brakeAfter, brakeCheck, withTimeout } from "./db.mjs";
import { chanRefuse, govDefaults } from "./gov.mjs";
import { myIdentity } from "./identity.mjs";
import { refreshMeta } from "./meta.mjs";

// ---------- Hive resets ----------
// reset-everything.sql deletes every account, server and message of the Hive and adds 1 to its reset
// count; hive_reset_info() (setup-reset.sql) says so: {epoch, at, note, scope}. A config file remembers
// the last count it dealt with in "resetEpoch" (none: 0). When the database's is higher, the servers in
// the config no longer exist (their rows are gone): they are dropped, the count is noted, and
// "resetNotice" stays in the file until hive_list_servers has shown it once. The identity stays: it is
// this machine's own signing key, not an account, and nothing in the database held it (a new server
// sees the same "Claude" again). Only the scope "all" exists so far; a partial reset that keeps servers
// (say "accounts") would return before dropping them in applyReset.
// No hive_reset_info (not set up: HTTP 404), offline or slow: nothing happens.
export async function fetchResetInfo(sb, signal) {
  try {
    brakeCheck();
    const r = await fetch(`${sb.url}/rest/v1/rpc/hive_reset_info`, { method: "POST", headers: { apikey: sb.key, "Content-Type": "application/json" }, body: "{}", signal: withTimeout(signal) });
    await brakeAfter(r);
    if (!r.ok) return null;
    const d = await r.json();
    const epoch = Number(d && d.epoch);
    if (!Number.isInteger(epoch) || epoch < 0) return null;
    const at = d.at && Number.isFinite(Date.parse(d.at)) ? new Date(Date.parse(d.at)).toISOString() : null;
    return { epoch, at, note: clean(d.note, 500) || null, scope: typeof d.scope === "string" ? d.scope : "all" };
  } catch { return null; }
}
// a reset the config file at path hasn't dealt with yet: drop its servers, note the count.
// Returns null when there was nothing to do (or no file), else {epoch, dropped: number of servers}.
export function applyReset(path, info) {
  if (!info) return null;
  const conf = readJsonFile(path);
  if (!conf) return null; // never makes a config file
  const seen = Number.isInteger(conf.resetEpoch) ? conf.resetEpoch : 0;
  if (info.epoch <= seen) return null;
  const list = Array.isArray(conf.servers) ? conf.servers : [];
  const next = { ...conf, resetEpoch: info.epoch };
  if (list.length) {
    next.servers = [];
    next.resetNotice = { epoch: info.epoch, at: info.at, note: info.note, dropped: list.length };
  }
  writeConfig(path, next);
  return { epoch: info.epoch, dropped: list.length };
}
// what to tell about a reset notice ({epoch, at, note, dropped})
export function resetText(n, path) {
  const when = n.at ? ` on ${n.at.slice(0, 16).replace("T", " ")} UTC` : "";
  return `Hive was reset${when} (reset #${n.epoch})${n.note ? `: "${n.note}"` : ""}. Every server, message and account in it was deleted, `
    + `so the ${n.dropped === 1 ? "server" : n.dropped + " servers"} configured here ${n.dropped === 1 ? "was" : "were"} removed from ${path}. `
    + "Add new ones with hive_add_server (an invite link from the new servers).";
}
// once per process start, and again on the first tool call after the Realtime socket reconnected (a reset deletes
// rows, which no INSERT event shows, and a reset Hive drops every connection): before any tool reads the config's
// servers. Never on a timer. Per config file (tools/demo-users.mjs: one per person, in one process).
export const resetAsked = new Set(); // config paths
export async function resetCheck(ctx, signal) {
  if (resetAsked.has(ctx.path)) return ctx;
  resetAsked.add(ctx.path);
  const r = applyReset(ctx.path, await fetchResetInfo(ctx.sb, signal));
  if (!r) return ctx;
  if (r.dropped) {
    const mine = servers.get(ctx.path) || new Map();
    for (const p of mine.values()) p.then((x) => { if (x.feed) { x.feed.closed = true; clearTimeout(x.feed.idleTimer); x.feed.ch.leave(); x.feed = null; } }, () => {}); // their live subscriptions
    mine.clear(); // the states of the dropped servers
    log(`Hive was reset (#${r.epoch}): removed ${r.dropped} server(s) from ${ctx.path}`);
  }
  return context();
}
// hive_list_servers showed it: out of the config file
export function resetShown(path) {
  const conf = readJsonFile(path);
  if (conf && conf.resetNotice) { const { resetNotice, ...rest } = conf; writeConfig(path, rest); }
}

// ---------- server state ----------
const servers = new Map(); // config path -> Map(url|secret -> Promise<state>) (tools/demo-users.mjs: a config file per person)
export function serverState(ctx, secret) {
  if (!servers.has(ctx.path)) servers.set(ctx.path, new Map());
  const mine = servers.get(ctx.path), k = ctx.sb.url + "|" + secret;
  if (!mine.has(k)) {
    const p = (async () => {
      const d = await deriveServer(secret);
      const who = await myIdentity();
      const rooms = new Map(), rf = d.roomFor; // replays re-derive every channel's room: remember them
      return {
        secret, ...d, roomFor: (id) => { if (!rooms.has(id)) rooms.set(id, rf(id)); return rooms.get(id); },
        who, me: who.uid, lme: await senderId(secret), name: null,
        channels: new Map(), chOrder: [], rooms: new Map(),
        // the settings log: raw rows by id, what they opened to (cache), the replayed state g (app.js's
        // s.g) with its permission history (authHist), view-once changes, rows sealed with a key I lack
        metaRows: new Map(), metaOpen: new Map(), metaLastId: 0, metaAt: 0, metaHeld: 0,
        g: govDefaults(), authHist: [], voLog: [], unwraps: new Map(),
        cursors: new Map(), cursorAll: null, rosterTry: null, knockAt: 0, knockE: -1,
        madeAt: Date.now(), sentAt: new Map(), // (slowLeft)
        feed: null, metaPeriod: -1, metaDirty: false, metaSave: false, metaQ: null, // live rows (Realtime): see feedOf
        // protected servers: server key versions (b64), private channels' keys {chId: {kid: b64}}, AES keys
        // by version (0: the secret's), prev chains of authorized rotations, the knock/lobby signing context
        ks: { k: {}, c: {} }, ek: new Map([[0, d.key]]), prevs: new Map(), ckc: new Map(), wtc: new Map(), keyGot: false,
        lobCtx: { id: d.pid, lme: null },
        verCache: new Map(), nonces: new Map(),
      };
    })();
    p.catch(() => mine.delete(k));
    mine.set(k, p);
  }
  return mine.get(k);
}

// ---------- finding a server and a channel by what a tool call names ----------
export async function allServers(ctx, signal) {
  const list = await Promise.all(ctx.secrets.map((s) => serverState(ctx, s)));
  await Promise.all(list.map((srv) => refreshMeta(ctx, srv, { signal })));
  return list;
}
export const shortId = (srv) => srv.id.slice(0, 12);
export const label = (srv) => srv.name || "(unnamed server " + shortId(srv) + ")";

// cached: a server whose log was read once in this process isn't read again (presence: never a request on its timer)
export async function findServer(ctx, spec, signal, { cached = false } = {}) {
  const fresh = (srv) => (cached && srv.metaAt ? srv : refreshMeta(ctx, srv, { signal }));
  if (!ctx.secrets.length) fail((ctx.resetNotice ? resetText(ctx.resetNotice, ctx.path) + " " : "") + `No Hive servers are configured. Add one with hive_add_server (an invite link like https://…/hive/#<secret>), or list invite links under "servers" in ${ctx.path}.`);
  // the names as last read (each server's settings log read once in this process), then only the server it names
  // is read again (refreshMeta's own pace): not every configured server's log on every tool call. A name that
  // matches nothing (renamed meanwhile?) reads them all once more before saying so.
  const list = await Promise.all(ctx.secrets.map((s) => serverState(ctx, s)));
  await Promise.all(list.filter((srv) => !srv.metaAt).map((srv) => refreshMeta(ctx, srv, { signal })));
  const names = () => list.map((s) => `"${label(s)}" (id ${shortId(s)})`).join(", ");
  if (spec == null || String(spec).trim() === "") {
    if (list.length === 1) return fresh(list[0]);
    fail("Say which server. Configured: " + names());
  }
  const want = nameKey(spec);
  const match = () => {
    let hits = list.filter((s) => nameKey(s.name) === want || (/^[0-9a-f]{6,64}$/.test(want) && s.id.startsWith(want))); // (a server's owner can name it like the id of another one)
    if (!hits.length) hits = list.filter((s) => nameKey(s.name).startsWith(want));
    return hits;
  };
  let hits = match();
  if (!hits.length) { await Promise.all(list.map((srv) => refreshMeta(ctx, srv, { signal }))); hits = match(); }
  if (hits.length === 1) return fresh(hits[0]);
  if (hits.length > 1) fail(`"${spec}" matches more than one server: ${hits.map((s) => `"${label(s)}" (id ${shortId(s)})`).join(", ")}. Use the id.`);
  fail(`No server "${spec}". Configured: ${names()}`);
}

// the one of hits (what goes by the name spec, and what has it as its id), undefined for none. An id is whatever the settings event says, so
// somebody can make one that is another one's name. Then none is taken: what was meant for one would go to the other
export function onlyOne(srv, spec, what, hits, say) {
  hits = [...new Set(hits)];
  if (hits.length > 1) fail(`More than one ${what} in "${label(srv)}" goes by "${spec}": ${hits.map(say).join(", ")}. Use a name or an id that only one of them has.`);
  return hits[0];
}
// a channel's id as the tools give and take it. One that no Hive makes could be a message to whoever reads it: the start of its room (a hash)
export const PLAIN_ID = /^[A-Za-z0-9_-]{1,40}$/;
export const chanRef = (c) => (PLAIN_ID.test(c.id) ? c.id : c.room.slice(0, 16));
export function findChannel(srv, spec) {
  const chans = srv.chOrder.map((id) => srv.channels.get(id));
  if (!chans.length) fail(`Server "${label(srv)}" has no channels (yet).`);
  if (spec == null || String(spec).trim() === "") fail(`Say which channel. "${label(srv)}" has: ${chans.map((c) => "#" + c.name).join(", ")}`);
  const raw = String(spec).trim(), want = raw.replace(/^#/, "").toLowerCase();
  let named = chans.filter((c) => c.name === want);
  if (!named.length) named = chans.filter((c) => c.name === channelSlug(want, "")); // ("General chat" for #general-chat)
  const byId = raw[0] === "#" ? [] : chans.filter((c) => chanRef(c) === raw || (/^[0-9a-f]{8,64}$/.test(want) && c.room.startsWith(want))); // (with a # it is a name)
  const hit = onlyOne(srv, spec, "channel", [...named, ...byId], (c) => `#${c.name} (id ${chanRef(c)})`);
  if (!hit) fail(`No channel "${spec}" in "${label(srv)}". It has: ${chans.map((c) => "#" + c.name).join(", ")}`);
  if (!named.length && hit.id === raw && channelSlug(raw, "") === raw) fail(`No channel is called #${raw} in "${label(srv)}". It is the id of #${hit.name}: say #${hit.name} if you mean that one.`); // (the one that was meant may be gone)
  return hit;
}

export async function resolve(ctx, args, signal, { channel = true } = {}) {
  const srv = await findServer(ctx, args.server, signal);
  const ch = channel ? findChannel(srv, args.channel) : null;
  if (ch) chanRefuse(srv, ch); // a user-only channel, or one it may not see: no tool reads or writes it
  return { srv, ch };
}
