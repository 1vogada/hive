import { clean } from "../../src/shared/basics.js";
import { B64K, HEX64, isStale } from "../../src/shared/keys.js";
import { readConfig, readJsonFile, serverEntries, writeConfig } from "./config.mjs";
import { fail, log, secretFrom, unb64u } from "./core.mjs";
import { deriveServer, inviteKeys, lobbyKeys, seal, unseal, unwrapFrom } from "./crypto.mjs";
import { rest, ROW, rpc } from "./db.mjs";
import { myIdentity, signEvent } from "./identity.mjs";
import { locked } from "./keys.mjs";
import { realtimeSocket } from "./live.mjs";
import { refreshMeta } from "./meta.mjs";
import { accessWhy, ensureMember } from "./posting.mjs";
import { label, serverState, shortId } from "./servers.mjs";
import { serverFlags } from "./tool-args.mjs";

// ---------- joining a protected server with an invite (joinInvite / startJoin / joinRow in app.js) ----------
// The invite <page>#i.<I> doesn't contain the server key. Opening it (hive_invite_open, counts a use) gives
// the server's pid and the invite's lobby; this MCP server posts a signed join request {k:"join", inv, ek,
// name} there, and any member's app that is online checks the invite and lets it in: a key event wrapping
// the current key to its ek, and {k:"grant", u, epk, w} in the lobby carrying the server secret. Until then
// the join waits in the config file ("pendingJoins": [{pid, g, inv, n, at}]); hive_list_servers and
// hive_add_server look again.
export const pendingJoins = (conf) => (Array.isArray(conf.pendingJoins) ? conf.pendingJoins : []).filter((j) => j && HEX64.test(j.pid || "") && B64K.test(j.g || "") && HEX64.test(j.inv || ""));
function savePending(path, fn) {
  const conf = readJsonFile(path) || {};
  writeConfig(path, { ...conf, pendingJoins: fn(pendingJoins(conf)).slice(-20) });
}
// one look at the lobby (and the join request, if it isn't there yet); then, until waitMs is over, waits for the
// lobby's new rows on Realtime (filter room=eq.<lobby room>; no polling): a row is looked at as the event brings it,
// and the lobby is read again (rows above the last id) only when the subscription (re)connects or an event came without
// its row. {secret} once let in, else {pending: true}
async function pollJoin(ctx, j, waitMs, signal) {
  const lob = await lobbyKeys(unb64u(j.g)), who = await myIdentity();
  const deadline = Date.now() + waitMs;
  let sent = false, lastId = 0, w = null;
  const look = async (rows) => {
    for (const row of rows) {
      if (Number(row.id) > lastId) lastId = Number(row.id);
      if (row.room !== lob.room || row.server !== j.pid) continue;
      let p;
      try { p = await unseal(lob.key, row.room, row.iv, row.ct); } catch { continue; }
      if (!p || typeof p !== "object") continue;
      if (p.k === "join" && p.s === who.uid && p.inv === j.inv) { sent = true; continue; }
      if (p.k !== "grant" || p.u !== who.uid || !Array.isArray(p.w)) continue;
      for (const x of p.w) {
        if (!x || x.u !== who.uid) continue;
        const y = await unwrapFrom(who, j.pid, p.epk, x);
        const secret = y && typeof y.s === "string" ? secretFrom(y.s) : null;
        if (secret && (await deriveServer(secret)).pid === j.pid) return { secret }; // only the real server's secret
      }
    }
    return null;
  };
  try {
    let read = true;
    for (;;) {
      if (read) {
        read = false;
        const got = await look(await rest(ctx, `room=eq.${lob.room}&server=eq.${j.pid}&${ROW}&id=gt.${lastId}&order=id.asc&limit=1000`, { signal }));
        if (got) return got;
      }
      if (!sent) {
        const body = await signEvent({ id: j.pid, lme: null }, lob.room, { k: "join", inv: j.inv, ek: who.ek, name: ctx.name }, who);
        const { iv, ct } = await seal(lob.key, lob.room, body);
        try { await rpc(ctx, "hive_post", { p_server: j.pid, p_room: lob.room, p_iv: iv, p_ct: ct, p_token: lob.token }, signal); sent = true; }
        catch (e) {
          if (signal?.aborted) throw e;
          if (isStale(e)) return { gone: "The invite expired or was revoked before the join request went out. Ask for a new one." };
          throw e;
        }
        read = true; continue; // look once more right away (someone may answer fast)
      }
      const left = deadline - Date.now();
      if (left <= 0) return { pending: true };
      if (!w) { try { w = lobbyWatch(ctx, lob.room); } catch { return { pending: true }; } }
      const ev = await w.next(left, signal);
      if (ev.reread) read = true;
      if (ev.rows.length) { const got = await look(ev.rows); if (got) return got; }
    }
  } finally { if (w) w.close(); }
}
// a lobby room's INSERTs while a join waits: next(ms) -> {rows, reread}; reread when the subscription went live (again)
// or an event came without its row
function lobbyWatch(ctx, room) {
  const ch = realtimeSocket(ctx).channel("hive-lobby:" + room, { pg: ["room=eq." + room], label: "lobby" });
  let q = [], reread = false, wake = null;
  ch.onRow((rec, errs) => { if (!errs && rec && rec.room === room && rec.iv && rec.ct) q.push(rec); else reread = true; if (wake) wake(); });
  ch.onState((st) => { if (st === "live") reread = true; if (wake) wake(); });
  return {
    next(ms, signal) {
      return new Promise((ok, no) => {
        const take = () => { const out = { rows: q, reread }; q = []; reread = false; return out; };
        if (q.length || reread) { ok(take()); return; }
        if (signal?.aborted) { no(new Error("cancelled")); return; }
        const done = (fn, x) => { clearTimeout(t); wake = null; signal?.removeEventListener("abort", onAbort); fn(x); };
        const onAbort = () => done(no, new Error("cancelled"));
        const t = setTimeout(() => done(ok, take()), ms);
        wake = () => done(ok, take());
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    },
    close() { ch.leave(); },
  };
}
// let in: the secret goes to the config, the pending join goes, and the roster entry (with the ECDH key)
// goes out right away, so the next key change includes this MCP server
async function finishJoin(ctx, j, secret, signal) {
  const { path, conf } = readConfig();
  const list = Array.isArray(conf.servers) ? conf.servers : [];
  if (!serverEntries(conf).secrets.includes(secret)) writeConfig(path, { ...(conf.name ? {} : { name: ctx.name }), ...conf, servers: [...list, secret] });
  savePending(path, (l) => l.filter((x) => x.pid !== j.pid));
  log("joined a protected server; saved to", path);
  const srv = await refreshMeta(ctx, await serverState(ctx, secret), { force: true, signal });
  srv.rosterTry = null; // let in (again): the roster entry goes out now, even right after an earlier try
  if (!locked(srv)) await ensureMember(ctx, srv, signal);
  return srv;
}
// the pending joins of the config: one look each; returns what changed
export async function checkPending(ctx, signal) {
  const out = { joined: [], waiting: [] };
  for (const j of pendingJoins(ctx.conf)) {
    try {
      const r = await pollJoin(ctx, j, 0, signal);
      if (r.secret) { const srv = await finishJoin(ctx, j, r.secret, signal); out.joined.push(label(srv)); }
      else if (r.gone) { savePending(ctx.path, (l) => l.filter((x) => x.pid !== j.pid)); out.waiting.push({ server: j.n, gone: r.gone }); }
      else out.waiting.push({ server: j.n, since: new Date(j.at).toISOString() });
    } catch (e) {
      if (signal?.aborted) throw e;
      out.waiting.push({ server: j.n, since: new Date(j.at).toISOString(), error: (e && e.message) || String(e) });
    }
  }
  return out;
}

export async function joinInviteTool(ctx, I, waitMs, signal) {
  const ik = await inviteKeys(unb64u(I));
  let j = pendingJoins(ctx.conf).find((x) => x.inv === ik.id); // opening an invite counts a use: not again while it waits
  if (!j) {
    let res, b;
    try { res = await rpc(ctx, "hive_invite_open", { p_token: ik.open }, signal); }
    catch (e) { if (signal?.aborted) throw e; fail(e.code === "missing" ? "This Hive's database isn't set up for invites (setup-servers.sql)." : "Can't join: " + e.message); }
    try { b = await unseal(ik.key, "hive/invite/" + ik.id, res.iv, res.ct); } catch { fail("This invite is damaged."); }
    if (!b || typeof b !== "object" || b.pid !== res.server || !HEX64.test(b.pid || "") || !B64K.test(b.g || "")) fail("This invite is damaged.");
    for (const sec of ctx.secrets) { // already in it?
      const s = await refreshMeta(ctx, await serverState(ctx, sec), { force: true, signal });
      if (s.pid === b.pid && !accessWhy(s)) {
        if (s.g.prot) await ensureMember(ctx, s, signal);
        return { added: false, already_configured: true, server: label(s), id: shortId(s), channels: s.chOrder.map((id) => "#" + s.channels.get(id).name), ...serverFlags(s) };
      }
    }
    j = { pid: b.pid, g: b.g, inv: ik.id, n: clean(b.n, 60) || "Server", at: Date.now() };
    savePending(ctx.path, (l) => [...l.filter((x) => x.pid !== j.pid), j]);
  }
  const r = await pollJoin(ctx, j, waitMs, signal);
  if (r.gone) { savePending(ctx.path, (l) => l.filter((x) => x.pid !== j.pid)); fail(r.gone); }
  if (r.pending) return { added: false, pending: true, server: j.n, note: `Asked to join "${j.n}". Nobody has let this MCP server in yet: any member's Hive that is open does it automatically (unless the server approves joins by hand). The request is kept in the config; hive_list_servers looks again.` };
  const srv = await finishJoin(ctx, j, r.secret, signal);
  return { added: true, server: label(srv), id: shortId(srv), channels: srv.chOrder.map((id) => "#" + srv.channels.get(id).name), config: ctx.path, ...serverFlags(srv) };
}
