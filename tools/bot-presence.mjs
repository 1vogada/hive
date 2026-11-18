// Bot presence: makes a running bot (tools/claude-bot.mjs) show in Hive's member list like a person, in the Online
// group with a status dot and a short status text, and Offline when the process is gone.
//
// The apps' presence is a Supabase Realtime presence channel per server (app.js supabaseConn: topic "hive:" + the
// server id's first 24 characters). The payload comes from mcp/hive-mcp.mjs presenceFor: the same sealed payload a
// person's app sends ({n, idle, st, cs}), signed by the bot's own identity (app.js presenceSigOk checks that), so no
// field is new and nobody else can claim the bot's presence. This file only carries it, on the process's one Realtime
// socket (mcp/realtime.mjs: shared with the MCP server's waits in the same process; Node's built-in WebSocket, like
// realtime-js: vsn 1.0.0 JSON, phx_join with the presence key, presence track / untrack, a heartbeat frame every 25 s,
// phx_leave on the way out). Presence never reads the database on a timer: the tick below only recomputes the
// status locally; a reseal (a fresh signature every resealMs, or a status change) uses the server state the MCP code
// already has (kept current by Realtime events), and sends one socket frame.
//
// What each status means (presenceStatus):
//   online   "Answering @mentions"            running, connected, the model backend answered last time (or not tried yet)
//   idle     "Paused by an admin"             Server settings → Bots → Active is off for this bot in this server
//            "Paused (/pause)"                its own /pause is on in every channel it answers in here
//            "Not active in any channel here" the Bots page / its config leave it no channel in this server
//   dnd      "Backend unavailable"            the last model call failed (key rejected, out of credit, unreachable,
//                                            CLI not logged in), or the key file is broken; for 30 min or until a call works
//            "Busy: backend rate limit"       the model API said 429 (rate limited)
//            "Safety check unavailable"       the Jev gate failed (it fails closed: no answers)
//            "Can't reach the server"         waiting for messages there keeps failing
//            "Busy: hourly limit reached" / "Busy: daily limit reached"   its own rate limits (config "rate")
//   offline  the process stopped: Ctrl+C / SIGTERM / "enabled": false leave the channel at once; a crash or a killed
//            process drops the socket, and Realtime removes it like a closed browser tab
//
// No secrets in the log: the socket URL carries the publishable key (public by design) and is never logged.

import { RealtimeSocket, sharedSocket } from "../mcp/realtime.mjs";

export const PRESENCE_FAIL_MS = 30 * 60e3; // a failed model call keeps the bot on Do not disturb this long (or until one works)
export const PRESENCE_TEXT = {
  online: "Answering @mentions",
  someOff: "Answering @mentions (paused in some channels)",
  adminPause: "Paused by an admin",
  ownPause: "Paused (/pause)",
  inactive: "Not active in any channel here",
  backend: "Backend unavailable",
  backendRate: "Busy: backend rate limit",
  gate: "Safety check unavailable",
  hive: "Can't reach the server",
  hour: "Busy: hourly limit reached",
  day: "Busy: daily limit reached",
};

// info: createBot's presenceInfo(server): {botCfg, active, pausedAll, pausedSome, health: {model, gate}, loopError, limit}
// backendDown: a reason the backend can't work right now (e.g. the key file is broken), or null
// -> {st: "online" | "idle" | "dnd", cs: {t, e, until}, why}
export function presenceStatus(info, { now = Date.now(), backendDown = null, failMs = PRESENCE_FAIL_MS } = {}) {
  const out = (st, key) => ({ st, cs: { t: PRESENCE_TEXT[key], e: "", until: 0 }, why: key });
  if (!info) return out("online", "online");
  if (info.botCfg && info.botCfg.paused) return out("idle", "adminPause");
  if (info.active === 0) return out("idle", "inactive");
  if (info.pausedAll) return out("idle", "ownPause");
  const recent = (x) => !!x && now - x.at < failMs;
  if (backendDown) return out("dnd", "backend");
  const h = info.health || {};
  if (recent(h.model)) return out("dnd", h.model.code === 429 ? "backendRate" : "backend");
  if (recent(h.gate)) return out("dnd", "gate");
  if (info.loopError) return out("dnd", "hive");
  if (info.limit === "day" || info.limit === "hour") return out("dnd", info.limit);
  return out("online", info.pausedSome ? "someOff" : "online");
}

// ---------- one Realtime channel (Phoenix protocol) ----------
// The socket itself is mcp/realtime.mjs (one per process and project, shared with the MCP server's waits). This is the
// old single-channel API on top of it: url/apikey: the Supabase project (presenceFor), topic: "hive:…", key: this
// connection's presence key (random per run, like the apps' per-device one). setPayload({iv, ct}) tracks it (again
// after every reconnect), setPayload(null) untracks. stop() leaves cleanly. With socket: that socket's channel (left on
// stop, the socket stays for its other channels); without: its own socket (closed on stop).
export class RealtimeChannel {
  constructor({ url, apikey, topic, key, WebSocketImpl = globalThis.WebSocket, log = () => {}, heartbeatMs = 25000, backoff, label = topic, socket = null }) {
    this.own = !socket;
    this.sock = socket || new RealtimeSocket({ url, apikey, WebSocketImpl, log, heartbeatMs, ...(backoff ? { backoff } : {}), label: "presence", jitter: 0 });
    Object.assign(this, { topicName: topic, key, label });
    this.ch = null; this.payload = null; this.stopped = false;
  }
  get topic() { return "realtime:" + this.topicName; }
  get joined() { return !!this.ch && this.ch.joined; }
  get ws() { return this.own ? this.sock.ws : this.ch && !this.ch.left ? this.sock.ws : null; }
  get joins() { return this.sock.opens; }
  start() {
    if (this.ch || this.stopped) return this;
    this.ch = this.sock.channel(this.topicName, { key: this.key, label: this.label });
    this.ch.setPayload(this.payload);
    return this;
  }
  setPayload(p) { this.payload = p ? { iv: p.iv, ct: p.ct } : null; if (this.ch) this.ch.setPayload(this.payload); }
  // untrack, leave, close (own socket); resolves when done (or after waitMs)
  async stop(waitMs = 1500) {
    if (this.stopped) return this._stopping;
    this.stopped = true;
    this._stopping = this.own ? this.sock.stop(waitMs) : Promise.resolve(this.ch && this.ch.leave());
    return this._stopping;
  }
}

// ---------- the bot's presence in each of its servers ----------
// servers: names as in the bot config; seal(server, {st, cs}) -> presenceFor's result ({url, apikey, topic, iv, ct} or
// {skip}); status(server) -> {st, cs, why} (presenceStatus). refresh() re-seals where the status changed, and every
// resealMs anyway (a fresh signature: apps take one for 40 min; a new key version of a protected server).
export function createBotPresence({ servers, seal, status, log = () => {}, WebSocketImpl = globalThis.WebSocket, tickMs = 15000, resealMs = 10 * 60e3, now = Date.now, heartbeatMs = 25000, backoff, key = null }) {
  const state = new Map(); // server -> {ch, last, at, skip, busy}
  const presKey = key || "bot-" + Math.random().toString(36).slice(2, 12);
  let timer = null, stopped = false;
  async function refresh1(server, force = false) {
    if (stopped) return;
    const e = state.get(server) || { ch: null, last: null, at: 0, skip: null, busy: null };
    state.set(server, e);
    if (e.busy) { e.again = true; return e.busy; } // one at a time per server; once more afterwards
    e.busy = (async () => {
      do {
        e.again = false;
        let s;
        try { s = status(server); } catch (err) { log(`presence ${server}: no status (${String(err && err.message).slice(0, 160)})`); continue; }
        const sig = s.st + "|" + (s.cs ? s.cs.t : "");
        if (!force && sig === e.last && now() - e.at < resealMs) continue;
        force = false;
        let r;
        try { r = await seal(server, s); } catch (err) { log(`presence ${server}: couldn't build it (${String(err.message).slice(0, 160)}), trying again later`); e.last = null; continue; }
        if (stopped) return;
        if (r.skip) {
          if (e.skip !== r.skip) log(`presence ${server}: not shown (${r.skip})`);
          e.skip = r.skip; e.last = sig; e.at = now();
          if (e.ch) e.ch.setPayload(null);
          continue;
        }
        e.skip = null;
        if (!e.ch) { // the process's shared socket (the MCP server's waits use it too)
          const socket = sharedSocket({ url: r.url, apikey: r.apikey, WebSocketImpl, log, heartbeatMs, ...(backoff ? { backoff, jitter: 0 } : {}), label: "realtime" });
          e.ch = new RealtimeChannel({ socket, topic: r.topic, key: presKey, label: server }).start();
        }
        if (e.last !== sig) log(`presence ${server}: ${s.st}${s.cs && s.cs.t ? ' "' + s.cs.t + '"' : ""}`);
        e.ch.setPayload(r);
        e.last = sig; e.at = now();
      } while (e.again && !stopped);
    })().finally(() => { e.busy = null; });
    return e.busy;
  }
  // never rejects: a status or seal problem is logged and tried again on the next tick (a rejection here would end the bot)
  const refresh = (server = null, force = false) => Promise.all((server ? [server] : servers).map((s) => refresh1(s, force).catch((err) => log(`presence ${s}: ${String(err && err.message).slice(0, 160)}`))));
  return {
    start() { if (timer || stopped) return this; refresh(); timer = setInterval(() => refresh(), tickMs); if (timer.unref) timer.unref(); return this; },
    refresh,
    state: (server) => { const e = state.get(server); return e ? { joined: !!(e.ch && e.ch.joined), last: e.last, skip: e.skip, ch: e.ch } : null; },
    async stop() {
      if (stopped) return;
      stopped = true; clearInterval(timer);
      await Promise.all([...state.values()].map((e) => e.ch && e.ch.stop()));
    },
    get key() { return presKey; },
  };
}
