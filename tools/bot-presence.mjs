// Bot presence: makes a running bot (tools/claude-bot.mjs) show in Hive's member list like a person, in the Online
// group with a status dot and a short status text, and Offline when the process is gone.
//
// The apps' presence is a Supabase Realtime presence channel per server (app.js supabaseConn: topic "hive:" + the
// server id's first 24 characters). The payload comes from mcp/hive-mcp.mjs presenceFor: the same sealed payload a
// person's app sends ({n, idle, st, cs}), signed by the bot's own identity (app.js presenceSigOk checks that), so no
// field is new and nobody else can claim the bot's presence. This file only carries it: a minimal Phoenix channel
// client over Node's built-in WebSocket (Node 22+, no npm package), like realtime-js does it (vsn 1.0.0 JSON,
// phx_join with the presence key, presence track / untrack, a heartbeat every 25 s, phx_leave on the way out).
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

const sleepMs = (ms) => new Promise((ok) => setTimeout(ok, ms));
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
// url/apikey: the Supabase project (presenceFor), topic: "hive:…", key: this connection's presence key (random per run,
// like the apps' per-device one). setPayload({iv, ct}) tracks it (again after every reconnect), setPayload(null)
// untracks. stop() leaves cleanly. Reconnects with backoff (up to 5 min apart when the project keeps refusing, e.g.
// over its quota: every try is a new connection it counts); a heartbeat without a reply before the next one counts
// as a dead socket (closed, then reconnected).
export class RealtimeChannel {
  constructor({ url, apikey, topic, key, WebSocketImpl = globalThis.WebSocket, log = () => {}, heartbeatMs = 25000, backoff = [1000, 2000, 5000, 10000, 30000, 60000, 120000, 300000], label = topic }) {
    if (typeof WebSocketImpl !== "function") throw new Error("no WebSocket in this Node (needs Node 22 or newer)");
    Object.assign(this, { url, apikey, topic: "realtime:" + topic, key, WS: WebSocketImpl, log, heartbeatMs, backoff, label });
    this.ws = null; this.ref = 0; this.joinRef = null; this.joined = false; this.payload = null; this.tracked = null;
    this.tries = 0; this.hbRef = null; this.hbTimer = null; this.retryTimer = null; this.stopped = false; this.joins = 0;
  }
  endpoint() {
    return this.url.replace(/^http/i, "ws").replace(/\/+$/, "") + "/realtime/v1/websocket?apikey=" + encodeURIComponent(this.apikey) + "&vsn=1.0.0";
  }
  start() { if (!this.ws && !this.stopped) this.connect(); return this; }
  send(msg) { try { if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(msg)); return true; } } catch {} return false; }
  nextRef() { return String(++this.ref); }
  connect() {
    clearTimeout(this.retryTimer); this.retryTimer = null;
    let ws;
    try { ws = new this.WS(this.endpoint()); } catch (e) { this.log(`presence ${this.label}: couldn't open the socket (${e.message})`); this.retry(); return; }
    this.ws = ws; this.joined = false; this.hbRef = null;
    ws.addEventListener("open", () => {
      if (ws !== this.ws) return;
      this.joinRef = this.nextRef();
      // what realtime-js sends for sb.channel(topic, {config: {presence: {key}, broadcast: {self: false}}}): the access
      // token is the publishable key (no session), postgres_changes empty (the bot reads rows over REST)
      this.send({ topic: this.topic, event: "phx_join", ref: this.joinRef, join_ref: this.joinRef,
        payload: { config: { broadcast: { ack: false, self: false }, presence: { key: this.key, enabled: true }, postgres_changes: [], private: false }, access_token: this.apikey } });
      clearInterval(this.hbTimer);
      this.hbTimer = setInterval(() => this.heartbeat(), this.heartbeatMs);
      if (this.hbTimer.unref) this.hbTimer.unref();
    });
    ws.addEventListener("message", (ev) => { if (ws === this.ws) this.onMessage(ev.data); });
    ws.addEventListener("close", (ev) => {
      if (ws !== this.ws) return;
      this.ws = null; this.joined = false; this.tracked = null; clearInterval(this.hbTimer); this.hbTimer = null;
      if (!this.stopped) { this.log(`presence ${this.label}: socket closed (${ev && ev.code || "?"}), reconnecting`); this.retry(); }
    });
    ws.addEventListener("error", () => {}); // a close event follows
  }
  retry() {
    if (this.stopped || this.retryTimer) return;
    const ms = this.backoff[Math.min(this.tries, this.backoff.length - 1)];
    this.tries++;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; if (!this.stopped) this.connect(); }, ms);
    if (this.retryTimer.unref) this.retryTimer.unref();
  }
  drop(why) { // close a socket that isn't working; its close event reconnects
    this.log(`presence ${this.label}: ${why}, reconnecting`);
    const ws = this.ws;
    this.ws = null; this.joined = false; this.tracked = null; clearInterval(this.hbTimer); this.hbTimer = null;
    try { ws && ws.close(); } catch {}
    this.retry();
  }
  heartbeat() {
    if (!this.ws) return;
    if (this.hbRef) { this.drop("no heartbeat reply"); return; }
    this.hbRef = this.nextRef();
    this.send({ topic: "phoenix", event: "heartbeat", payload: {}, ref: this.hbRef });
  }
  onMessage(data) {
    let m;
    try { m = JSON.parse(typeof data === "string" ? data : Buffer.from(data).toString("utf8")); } catch { return; }
    if (!m || typeof m !== "object") return;
    if (m.topic === "phoenix" && m.event === "phx_reply" && m.ref === this.hbRef) { this.hbRef = null; return; }
    if (m.topic !== this.topic) return;
    if (m.event === "phx_reply" && m.ref === this.joinRef) {
      if (m.payload && m.payload.status === "ok") {
        this.joined = true; this.tries = 0; this.joins++;
        this.log(`presence ${this.label}: joined`);
        this.flush();
      } else {
        const why = m.payload && m.payload.response && (m.payload.response.reason || m.payload.response.message);
        this.drop("join refused" + (why ? " (" + String(why).slice(0, 120) + ")" : ""));
      }
      return;
    }
    if (m.event === "phx_error" || m.event === "phx_close") { if (!this.stopped) this.drop("channel " + m.event.slice(4)); return; }
    if (m.event === "system" && m.payload && m.payload.status === "error") this.log(`presence ${this.label}: server says ${String(m.payload.message || "error").slice(0, 160)}`);
    // presence_state / presence_diff (other members): not needed, the bot doesn't show a member list
  }
  flush() {
    if (!this.joined) return;
    const p = this.payload;
    if (p && (!this.tracked || this.tracked.iv !== p.iv || this.tracked.ct !== p.ct)) {
      if (this.send({ topic: this.topic, event: "presence", ref: this.nextRef(), join_ref: this.joinRef, payload: { type: "presence", event: "track", payload: { iv: p.iv, ct: p.ct } } })) this.tracked = p;
    } else if (!p && this.tracked) {
      if (this.send({ topic: this.topic, event: "presence", ref: this.nextRef(), join_ref: this.joinRef, payload: { type: "presence", event: "untrack" } })) this.tracked = null;
    }
  }
  setPayload(p) { this.payload = p ? { iv: p.iv, ct: p.ct } : null; this.flush(); }
  // untrack, leave, close; resolves when the socket is closed (or after waitMs)
  async stop(waitMs = 1500) {
    if (this.stopped) return this._stopping;
    this.stopped = true;
    clearTimeout(this.retryTimer); clearInterval(this.hbTimer);
    const ws = this.ws;
    this._stopping = (async () => {
      if (!ws) return;
      if (this.joined) {
        if (this.tracked) this.send({ topic: this.topic, event: "presence", ref: this.nextRef(), join_ref: this.joinRef, payload: { type: "presence", event: "untrack" } });
        this.send({ topic: this.topic, event: "phx_leave", payload: {}, ref: this.nextRef(), join_ref: this.joinRef });
      }
      const closed = new Promise((ok) => ws.addEventListener("close", ok, { once: true }));
      await sleepMs(50); // let the leave go out before the close frame
      try { ws.close(1000); } catch {}
      await Promise.race([closed, sleepMs(waitMs)]);
      this.ws = null; this.joined = false; this.tracked = null;
    })();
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
        if (!e.ch) e.ch = new RealtimeChannel({ url: r.url, apikey: r.apikey, topic: r.topic, key: presKey, WebSocketImpl, log, heartbeatMs, ...(backoff ? { backoff } : {}), label: server }).start();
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
