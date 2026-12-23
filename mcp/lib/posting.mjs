import { deflateRawSync } from "node:zlib";
import { CT_MAX, enc, PLAIN_IV } from "../../src/shared/basics.js";
import { chanOf, panicLinkNo } from "../../src/shared/gov-rules.js";
import { P } from "../../src/shared/governance.js";
import { isStale, KEY_KINDS } from "../../src/shared/keys.js";
import { postsOnly } from "../../src/shared/rows.js";
import { b64u, fail, log, UserError } from "./core.mjs";
import { seal } from "./crypto.mjs";
import { rest, rpc } from "./db.mjs";
import { authAt, iCan, inRoster } from "./gov.mjs";
import { noteClock, nowSrv, signEvent } from "./identity.mjs";
import { chanLayer, ckKey, curEpoch, epochKey, gated, locked, writeToken } from "./keys.mjs";
import { slowLeft } from "./messages.mjs";
import { refreshMeta } from "./meta.mjs";
import { label } from "./servers.mjs";
import { sleep } from "./tool-args.mjs";

// ---------- posting ----------
let expiresColumn = null; // does the database have setup-disappearing.sql's expires_at? (null: not known yet)
let hivePost2 = null; // does the database have hive_post2 (setup-disappearing.sql)? null: not known yet

// one row into the database: straight in for a legacy server, through hive_post with the current write token
// once it is protected (postRow in app.js). token: a knock or lobby token instead. exp: a disappearing row's
// expiry (expires_at; hive_post2 for protected servers). Returns the row (+ dbExpiry: whether it got one).
async function sendRow(ctx, srv, room, iv, ct, exp, signal, token = null) {
  if (!gated(srv) && !token) {
    const row = { server: srv.id, room, iv, ct };
    // without setup-disappearing.sql (or when the database refuses the time) it goes without: apps still hide it on time
    if (exp && expiresColumn !== false) {
      try {
        const rows = await rest(ctx, null, { body: { ...row, expires_at: new Date(exp).toISOString() }, signal });
        expiresColumn = true;
        return { ...(Array.isArray(rows) ? rows[0] : rows), dbExpiry: true };
      } catch (e) {
        if (signal?.aborted || !(e instanceof UserError) || !/expires_at|permission denied|PGRST204|42703|hive-expiry/i.test(e.message)) throw e;
        if (!/hive-expiry/i.test(e.message)) { expiresColumn = false; log("the database has no expires_at (setup-disappearing.sql not run): disappearing messages are only hidden, not deleted"); }
      }
    }
    const rows = await rest(ctx, null, { body: row, signal });
    return { ...(Array.isArray(rows) ? rows[0] : rows), dbExpiry: false };
  }
  const args = { p_server: srv.pid, p_room: room, p_iv: iv, p_ct: ct, p_token: token || await writeToken(srv, curEpoch(srv)) };
  const t0 = Date.now();
  let r = null, dbExpiry = false;
  if (exp && hivePost2 !== false) {
    try { r = await rpc(ctx, "hive_post2", { ...args, p_expires_at: new Date(exp).toISOString() }, signal); hivePost2 = true; dbExpiry = true; }
    catch (e) {
      if (e.code === "missing") { hivePost2 = false; log("the database has no hive_post2 (setup-disappearing.sql not run): disappearing messages are only hidden, not deleted"); }
      else if (e.hint !== "hive-expiry") throw e;
    }
  }
  if (!r) r = await rpc(ctx, "hive_post", args, signal);
  const row = { id: Number(r.id), server: srv.pid, room, iv, ct, created_at: r.created_at, dbExpiry };
  noteClock(row, t0);
  return row;
}
// one event's {iv, ct}: plain JSON ("plain"), sealed with kx ("x", key events), with a private channel's own
// key ({c: channel id}, when it has one) or with the current server key version (rowFor / sealRow in app.js).
// A message or edit too long for one row is compressed (long messages). A channel's rows are padded (padBytes).
async function rowFor(srv, room, obj, layer) {
  const make = async (zip) => {
    if (layer === "plain") {
      const t = zip && typeof obj.t === "string" ? { z: b64u(deflateRawSync(enc.encode(obj.t))) } : obj.t;
      return { iv: PLAIN_IV, ct: JSON.stringify({ ...obj, t }) };
    }
    if (layer === "x") { const r = await seal(srv.kx, room, obj); return { iv: "x:" + r.iv, ct: r.ct }; }
    const cl = layer && layer.c ? chanLayer(srv, layer.c) : null;
    if (cl) {
      const key = await ckKey(srv, cl.c, cl.kid);
      if (!key) fail("This private channel has its own key, and nobody has shared it with this MCP server (it only gets it while it may see the channel and someone who has the key is online in the app).");
      const r = await seal(key, room, obj, zip, room !== srv.metaRoom);
      return { iv: "c" + cl.v + ":" + r.iv, ct: r.ct };
    }
    const e = curEpoch(srv), key = await epochKey(srv, e);
    if (!key) fail(accessWhy(srv) || "This MCP server doesn't have this server's current key.");
    const r = await seal(key, room, obj, zip, room !== srv.metaRoom);
    return { iv: (e ? "e" + e + ":" : "") + r.iv, ct: r.ct };
  };
  let r = await make(false);
  if (r.ct.length > CT_MAX && layer !== "x" && room !== srv.metaRoom && ["msg", "edit"].includes(obj.k || "msg")) r = await make(true);
  if (r.ct.length > CT_MAX) fail("That is too long to store in one Hive row, even compressed. Send a shorter text.");
  return r;
}
// seal + post one signed event, again with the newest key when the database says the key changed (sendSealed)
export async function postEvent(ctx, srv, room, signed, layer, signal) {
  const exp = layer !== "x" && room !== srv.metaRoom && Number.isFinite(signed.exp) ? signed.exp : null; // (sendSealed in src/protected/keys.js says why not in the settings room)
  for (let i = 0; ; i++) {
    const { iv, ct } = await rowFor(srv, room, signed, layer);
    try { return await sendRow(ctx, srv, room, iv, ct, exp, signal); }
    catch (e) {
      if (signal?.aborted || !isStale(e)) throw e;
      // the key changed: catch up (the new key, if it's for me) and try again
      if (i >= 3) fail(`The database refused it: the key of "${label(srv)}" changed and this MCP server doesn't have the new one.`);
      await sleep(700 * (i + 1), signal);
      await refreshMeta(ctx, srv, { force: true, signal });
      const why = accessWhy(srv);
      if (why) { await knock(ctx, srv, signal); fail(why); }
    }
  }
}

// may this MCP server post in this server at all? null, or why not (kicked, banned, no current key)
export function accessWhy(srv) {
  const g = srv.g, r = g.roster.get(srv.me);
  if (g.deleted) return `The owner deleted "${label(srv)}".`;
  if (g.secured && authAt(srv, null).bans.has(srv.me)) return `This MCP server was banned from "${label(srv)}".`;
  if (g.secured && r && r.left && r.kicked) return `This MCP server was kicked from "${label(srv)}". To come back it needs to be let in again: ${g.prot ? "a new invite link (…#i.…)" : "the invite link"}, added with hive_add_server.`;
  if (locked(srv)) return inRoster(srv)
    ? `The key of the protected server "${label(srv)}" changed (version ${g.epoch}) and nobody has shared the new one with this MCP server yet. It asked for it (a knock in the server); any member's Hive that is open shares it automatically. Try again later.`
    : `This MCP server doesn't have the current key of the protected server "${label(srv)}" (it was removed, or came in with an old link). Ask for an invite link (…#i.…) and add it with hive_add_server.`;
  return null;
}
export async function mayWrite(ctx, srv, signal) {
  const why = accessWhy(srv);
  if (!why) return;
  await knock(ctx, srv, signal);
  fail(why);
}
// what I may do in channel ch (Send / React / Attach ...), now, else a clear error (the app would drop it)
export function needPerm(srv, ch, perm, what) {
  if (!srv.g.secured || iCan(srv, perm, ch.id)) return;
  const c = chanOf(srv.g, ch.id) || {};
  if (!iCan(srv, P.VIEW_CHANNEL, ch.id)) fail(`This MCP server can't see #${ch.name} in "${label(srv)}" (no View channel there), so the app would drop what it posts.`);
  const to = srv.g.timeouts.get(srv.me);
  if (to && to.until > nowSrv()) fail(`This MCP server is timed out in "${label(srv)}" until ${new Date(to.until).toISOString()}.`);
  fail(`This MCP server lacks permission to ${what} in #${ch.name} of "${label(srv)}"${perm === P.SEND && c.ann ? " (an announcement channel)" : ""}: the app would ignore it. Someone with Manage roles can give its identity (my_id in hive_list_servers) a role that has it.`);
}

// a protected server whose key I don't have, while I'm in its roster: ask in the knock room (knockMaybe in
// app.js); any member's app that is online wraps the current key to me. At most every 10 minutes per version.
export async function knock(ctx, srv, signal) {
  if (!locked(srv) || !inRoster(srv) || authAt(srv, null).bans.has(srv.me) || !srv.who.ek) return false;
  if (srv.knockE === srv.g.epoch && Date.now() - srv.knockAt < 600000) return false;
  srv.knockE = srv.g.epoch; srv.knockAt = Date.now();
  try {
    const body = await signEvent(srv.lobCtx, srv.knockRoom, { k: "knock", ek: srv.who.ek, n: ctx.name }, srv.who);
    const { iv, ct } = await seal(srv.kx, srv.knockRoom, body);
    await sendRow(ctx, srv, srv.knockRoom, "x:" + iv, ct, null, signal, srv.knockToken);
    log("asked for the new key of a protected server (knock)");
    return true;
  } catch (e) {
    if (signal?.aborted) throw e;
    srv.knockAt = 0;
    log("couldn't knock:", (e && e.message) || e);
    return false;
  }
}

// a signed, sealed settings event (sendMeta in app.js)
export async function insertMeta(ctx, srv, obj, signal) {
  const signed = await signEvent(srv, srv.metaRoom, { ...obj, by: srv.lme, n: ctx.name }, srv.who);
  return postEvent(ctx, srv, srv.metaRoom, signed, KEY_KINDS.has(obj.k) ? "x" : null, signal);
}
// Join the server's roster as a bot (signed {k:"member", name, bot: true, ek}), or update the entry when the
// name or the ECDH key changed. ek is what protected servers wrap their keys to: without it in the roster,
// a key change leaves this MCP server out. At most one try a minute per change, like rosterSync in app.js.
export async function ensureMember(ctx, srv, signal) {
  const r = srv.g.roster.get(srv.me), ek = srv.who.ek;
  const k = !r || r.left ? "member" : r.name !== ctx.name || !r.bot || (ek && r.ek !== ek) ? "profile" : null;
  if (!k) return;
  const key = k + "|" + ctx.name + "|" + ek;
  if (srv.rosterTry && srv.rosterTry.key === key && Date.now() - srv.rosterTry.at < 60000) return;
  srv.rosterTry = { key, at: Date.now() };
  try {
    await insertMeta(ctx, srv, { k, name: ctx.name, bot: true, ...(ek ? { ek } : {}) }, signal);
    await refreshMeta(ctx, srv, { force: true, signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    log("couldn't post the roster entry:", e && e.message || e); // the message itself still goes out
  }
}

export async function insert(ctx, srv, ch, payload, signal) {
  await mayWrite(ctx, srv, signal);
  await ensureMember(ctx, srv, signal);
  if (["msg", "edit"].includes(payload.k || "msg") && panicLinkNo(srv.g, srv.me, ch.id, payload)) fail("The panic button is on in this server: nobody but its moderators can send links until it is lifted.");
  const isMsg = (payload.k || "msg") === "msg";
  if (isMsg) { // what every app would leave out isn't sent
    if (postsOnly(srv.g, ch.id)) fail(`#${ch.name} is a ${chanOf(srv.g, ch.id).type} channel: the apps show only its posts there, and this MCP server can't start one. Nothing was sent.`);
    const left = await slowLeft(ctx, srv, ch, signal);
    if (left) fail(`Slowmode in #${ch.name}: nothing was sent, try again in ${Math.ceil(left / 1000)} s.`); // (tools/jira-bot.mjs reads the seconds)
  }
  const body = { ...payload, n: ctx.name };
  if (isMsg) body.es = "native";
  // ch only: the server's name must not appear in public plaintext
  if (ch.plain && isMsg) body.ch = ch.name;
  const signed = await signEvent(srv, ch.room, body, srv.who);
  const row = await postEvent(ctx, srv, ch.room, signed, ch.plain ? "plain" : { c: ch.id }, signal);
  if (isMsg && !payload.at) srv.sentAt.set(ch.id, Date.parse(row.created_at) || nowSrv());
  return row;
}
