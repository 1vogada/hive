// One Supabase Realtime connection per process (per Supabase project), shared by everything in it: the MCP server's
// waits (postgres_changes INSERTs on public.messages, one topic per server) and a bot's presence (tools/bot-presence.mjs,
// the app's own "hive:" topics). A minimal Phoenix channel client over Node's built-in WebSocket (Node 22+, no npm
// package), speaking what realtime-js speaks (vsn 1.0.0 JSON: phx_join with a config, heartbeat, presence track /
// untrack, phx_leave).
//
// Nothing here ever asks the database anything over REST: what changes arrives on the socket. The socket sends a
// heartbeat frame every 25 s (Phoenix needs one to keep the connection), nothing else while nothing happens.
//
// Reconnects: exponential backoff from 2 s up to 5 min (plus a little jitter), never a fixed loop; much longer
// (15 min) when Realtime says the project is over a limit or quota, and never before a REST brake of the same process
// ends (holdUntil: a 402 / 429 seen by a REST call). A heartbeat without a reply before the next one counts as a dead
// socket. Every channel joins again on the new socket, and its state listeners hear "down" then "live", so the
// users catch up once (the MCP's waits: one read since their cursor).
//
// No secrets in the log: the socket URL carries the publishable key (public by design) and is never logged.

const sleepMs = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const BACKOFF = [2000, 4000, 8000, 16000, 32000, 64000, 128000, 300000];
export const LIMITED_MS = 15 * 60e3; // Realtime said "over quota / too many": wait this long at least
// a refusal that is about the project's limits, not this connection
const LIMIT_RE = /quota|exceed|restrict|too.?many|rate.?limit|limit.?reached|billing|payment|402|429/i;
const PG = { event: "INSERT", schema: "public", table: "messages" };

export class RealtimeSocket {
  constructor({ url, apikey, WebSocketImpl = globalThis.WebSocket, log = () => {}, heartbeatMs = 25000, backoff = BACKOFF, holdUntil = () => 0, limitedMs = LIMITED_MS, jitter = 0.1, label = "realtime", readyMs = 5000 }) {
    if (typeof WebSocketImpl !== "function") throw new Error("no WebSocket in this Node (needs Node 22 or newer)");
    Object.assign(this, { url, apikey, WS: WebSocketImpl, log, heartbeatMs, backoff, holdUntil, limitedMs, jitter, label, readyMs });
    this.ws = null; this.ref = 0; this.hbRef = null; this.hbTimer = null; this.retryTimer = null;
    this.tries = 0; this.stopped = false; this.opens = 0; this.lastError = null; this.nextTryAt = 0;
    this.channels = new Map(); // "realtime:<topic>" -> RealtimeTopic
  }
  endpoint() {
    return this.url.replace(/^http/i, "ws").replace(/\/+$/, "") + "/realtime/v1/websocket?apikey=" + encodeURIComponent(this.apikey) + "&vsn=1.0.0";
  }
  get open() { return !!this.ws && this.ws.readyState === 1; }
  nextRef() { return String(++this.ref); }
  send(msg) { try { if (this.open) { this.ws.send(JSON.stringify(msg)); return true; } } catch {} return false; }
  // the channel for topic (one per topic per socket: Phoenix closes the older of two joins of the same topic).
  // opts: {key: presence key, pg: ["server=eq.<id>", ...] postgres_changes filters (INSERT on public.messages)}
  channel(topic, opts = {}) {
    const full = "realtime:" + topic;
    let ch = this.channels.get(full);
    if (!ch) { ch = new RealtimeTopic(this, full, opts); this.channels.set(full, ch); }
    if (this.stopped) this.stopped = false; // a released socket comes back for a new channel
    if (this.open) ch.join(); else if (!this.ws && !this.retryTimer) this.connect();
    return ch;
  }
  connect() {
    clearTimeout(this.retryTimer); this.retryTimer = null;
    if (this.stopped || !this.channels.size) return;
    let ws;
    try { ws = new this.WS(this.endpoint()); } catch (e) { this.fail(`couldn't open the socket (${e.message})`); this.retry(); return; }
    this.ws = ws; this.hbRef = null;
    let opened = false;
    ws.addEventListener("open", () => {
      if (ws !== this.ws) return;
      opened = true; this.opens++;
      for (const ch of this.channels.values()) ch.join();
      clearInterval(this.hbTimer);
      this.hbTimer = setInterval(() => this.heartbeat(), this.heartbeatMs);
      if (this.hbTimer.unref) this.hbTimer.unref();
    });
    ws.addEventListener("message", (ev) => { if (ws === this.ws) this.onMessage(ev.data); });
    ws.addEventListener("close", (ev) => {
      if (ws !== this.ws) return;
      this.ws = null; clearInterval(this.hbTimer); this.hbTimer = null;
      for (const ch of this.channels.values()) ch.down();
      if (this.stopped || !this.channels.size) return;
      // closed before it ever opened: the handshake failed (offline, DNS, or the project refusing connections: Node's
      // WebSocket doesn't say the HTTP status)
      this.fail(opened ? `socket closed (${(ev && ev.code) || "?"})` : `couldn't connect (${(ev && ev.code) || "?"}${ev && ev.reason ? ", " + String(ev.reason).slice(0, 80) : ""})`, LIMIT_RE.test((ev && ev.reason) || ""));
      this.retry();
    });
    ws.addEventListener("error", () => {}); // a close event follows
  }
  fail(why, limited = false) {
    this.lastError = { at: Date.now(), why, limited };
    this.log(`${this.label}: ${why}, reconnecting`);
  }
  retry() {
    if (this.stopped || this.retryTimer || !this.channels.size) return;
    let ms = this.backoff[Math.min(this.tries, this.backoff.length - 1)];
    this.tries++;
    if (this.lastError && this.lastError.limited) ms = Math.max(ms, this.limitedMs);
    ms = Math.max(ms, (Number(this.holdUntil()) || 0) - Date.now()); // not before a REST brake of this process ends
    if (this.jitter) ms = Math.round(ms * (1 + (Math.random() * 2 - 1) * this.jitter));
    this.nextTryAt = Date.now() + ms;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; if (!this.stopped) this.connect(); }, ms);
    if (this.retryTimer.unref) this.retryTimer.unref();
    for (const ch of this.channels.values()) ch.emit("retry", { at: this.nextTryAt, error: this.lastError });
  }
  // close a socket that isn't working; reconnects after the backoff
  drop(why, limited = false) {
    this.fail(why, limited);
    const ws = this.ws;
    this.ws = null; clearInterval(this.hbTimer); this.hbTimer = null;
    for (const ch of this.channels.values()) ch.down();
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
    const ch = this.channels.get(m.topic);
    if (ch) ch.onMessage(m);
  }
  // a channel left: the socket closes when it was the last one (and comes back with the next channel())
  release(ch) {
    if (this.channels.get(ch.topic) === ch) this.channels.delete(ch.topic);
    if (this.channels.size) return;
    clearTimeout(this.retryTimer); this.retryTimer = null; clearInterval(this.hbTimer); this.hbTimer = null;
    const ws = this.ws; this.ws = null; this.tries = 0;
    if (ws) setTimeout(() => { try { ws.close(1000); } catch {} }, 50); // let the leave go out before the close frame
  }
  // leave every channel (untrack first), close; resolves when the socket is closed (or after waitMs)
  async stop(waitMs = 1500) {
    if (this.stopped && !this.ws) return;
    this.stopped = true;
    clearTimeout(this.retryTimer); this.retryTimer = null; clearInterval(this.hbTimer); this.hbTimer = null;
    const ws = this.ws;
    for (const ch of this.channels.values()) ch.leaveFrames();
    this.channels.clear();
    if (!ws) return;
    const closed = new Promise((ok) => ws.addEventListener("close", ok, { once: true }));
    await sleepMs(50);
    try { ws.close(1000); } catch {}
    await Promise.race([closed, sleepMs(waitMs)]);
    if (this.ws === ws) this.ws = null;
  }
}

// one topic on a socket: optional presence (key + tracked payload) and optional postgres_changes filters.
// State listeners (onState) hear "live" once the join is answered and, with filters, Realtime said the database
// subscription is ready ("Subscribed to PostgreSQL"; after readyMs without that message: live anyway), and "down"
// when the socket drops or the join fails. Row listeners (onRow) get each INSERT's record.
export class RealtimeTopic {
  constructor(sock, topic, { key = null, pg = [], label = null } = {}) {
    this.sock = sock; this.topic = topic; this.key = key || null; this.pg = [...new Set(pg)]; this.label = label || topic.slice(9);
    this.joined = false; this.ready = false; this.joinRef = null; this.payload = null; this.tracked = null;
    this.readyTimer = null; this.states = new Set(); this.rows = new Set(); this.left = false;
  }
  get live() { return this.joined && this.ready; }
  onState(fn) { this.states.add(fn); return () => this.states.delete(fn); }
  onRow(fn) { this.rows.add(fn); return () => this.rows.delete(fn); }
  emit(st, info) { for (const fn of [...this.states]) { try { fn(st, info); } catch (e) { this.sock.log(`${this.label}: ${e.message}`); } } }
  config() {
    // what realtime-js sends for sb.channel(topic, {config: {presence: {key}, broadcast: {self: false}}}) with
    // .on("postgres_changes", {event: "INSERT", schema: "public", table: "messages", filter}) per filter; the access
    // token is the publishable key (no session)
    return { broadcast: { ack: false, self: false }, presence: { key: this.key || "", enabled: !!this.key }, postgres_changes: this.pg.map((filter) => ({ ...PG, filter })), private: false };
  }
  join() {
    if (this.left || !this.sock.open) return;
    this.joined = false; this.ready = false; this.tracked = null;
    this.joinRef = this.sock.nextRef();
    this.sock.send({ topic: this.topic, event: "phx_join", ref: this.joinRef, join_ref: this.joinRef, payload: { config: this.config(), access_token: this.sock.apikey } });
  }
  down() {
    const was = this.joined;
    this.joined = false; this.ready = false; this.tracked = null; clearTimeout(this.readyTimer);
    if (was) this.emit("down");
  }
  setReady() {
    if (this.ready || !this.joined) return;
    clearTimeout(this.readyTimer);
    this.ready = true;
    this.sock.tries = 0; this.sock.lastError = null;
    this.emit("live");
  }
  onMessage(m) {
    if (m.event === "phx_reply" && m.ref === this.joinRef) {
      const p = m.payload || {};
      if (p.status === "ok") {
        const got = p.response && p.response.postgres_changes;
        if (this.pg.length && (!Array.isArray(got) || got.length !== this.pg.length)) { // realtime-js: "mismatch between server and client bindings"
          this.sock.drop(`${this.label}: the server didn't take the database subscription`);
          return;
        }
        this.joined = true;
        this.sock.log(`${this.sock.label} ${this.label}: joined`);
        this.flush();
        if (!this.pg.length) this.setReady();
        else { this.readyTimer = setTimeout(() => this.setReady(), this.sock.readyMs); if (this.readyTimer.unref) this.readyTimer.unref(); }
      } else {
        const why = p.response && (p.response.reason || p.response.message);
        this.sock.drop(`${this.label}: join refused` + (why ? " (" + String(why).slice(0, 120) + ")" : ""), LIMIT_RE.test(String(why || "")));
      }
      return;
    }
    if (m.event === "phx_error" || m.event === "phx_close") { if (!this.left && this.sock.ws) this.sock.drop(`${this.label}: channel ${m.event.slice(4)}`); return; }
    if (m.event === "system" && m.payload) {
      const p = m.payload;
      if (p.extension === "postgres_changes" && p.status === "ok") { this.setReady(); return; }
      if (p.status === "error") {
        const why = String(p.message || "error").slice(0, 160);
        if (p.extension === "postgres_changes" || !this.ready) this.sock.drop(`${this.label}: server says ${why}`, LIMIT_RE.test(why));
        else this.sock.log(`${this.sock.label} ${this.label}: server says ${why}`);
      }
      return;
    }
    if (m.event === "postgres_changes" && m.payload) {
      const d = m.payload.data || {};
      const type = d.type || d.eventType;
      if (type !== "INSERT" || (d.table && d.table !== "messages")) return;
      const rec = d.record || d.new || null;
      const errs = d.errors && (Array.isArray(d.errors) ? d.errors.length : true) ? d.errors : null;
      for (const fn of [...this.rows]) { try { fn(rec, errs); } catch (e) { this.sock.log(`${this.label}: ${e.message}`); } }
    }
    // presence_state / presence_diff and broadcasts (typing, acks): not used here
  }
  flush() {
    if (!this.joined) return;
    const p = this.payload;
    if (p && (!this.tracked || this.tracked.iv !== p.iv || this.tracked.ct !== p.ct)) {
      if (this.sock.send({ topic: this.topic, event: "presence", ref: this.sock.nextRef(), join_ref: this.joinRef, payload: { type: "presence", event: "track", payload: { iv: p.iv, ct: p.ct } } })) this.tracked = p;
    } else if (!p && this.tracked) {
      if (this.sock.send({ topic: this.topic, event: "presence", ref: this.sock.nextRef(), join_ref: this.joinRef, payload: { type: "presence", event: "untrack" } })) this.tracked = null;
    }
  }
  setPayload(p) { this.payload = p ? { iv: p.iv, ct: p.ct } : null; this.flush(); }
  leaveFrames() {
    if (this.joined) {
      if (this.tracked) this.sock.send({ topic: this.topic, event: "presence", ref: this.sock.nextRef(), join_ref: this.joinRef, payload: { type: "presence", event: "untrack" } });
      this.sock.send({ topic: this.topic, event: "phx_leave", payload: {}, ref: this.sock.nextRef(), join_ref: this.joinRef });
    }
    this.left = true; this.joined = false; this.ready = false; this.tracked = null; clearTimeout(this.readyTimer);
  }
  // untrack, leave; the socket closes when this was its last channel
  leave() { if (this.left) return; this.leaveFrames(); this.sock.release(this); }
}

// the process's socket for a project: everything in this process that wants Realtime shares it
const shared = new Map(); // url|apikey -> RealtimeSocket
export function sharedSocket({ url, apikey, ...opts }) {
  const k = url + "|" + apikey;
  let s = shared.get(k);
  if (!s || (opts.WebSocketImpl && s.WS !== opts.WebSocketImpl)) { s = new RealtimeSocket({ url, apikey, ...opts }); shared.set(k, s); }
  else if (opts.holdUntil) s.holdUntil = opts.holdUntil; // the MCP code's REST brake, whoever opened the socket first
  return s;
}
export function sharedSockets() { return [...shared.values()]; } // (tests, shutdown)
export async function stopShared() { await Promise.all([...shared.values()].map((s) => s.stop())); shared.clear(); }
