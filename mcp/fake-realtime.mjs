// Tests only: a minimal Supabase Realtime endpoint on an in-process node:http server, so the offline tests never touch
// the real project. WebSocket handshake + frames (RFC 6455), Phoenix replies (phx_join with postgres_changes ids, the
// "Subscribed to PostgreSQL" system message, heartbeat, presence, phx_leave) and postgres_changes INSERT events for
// rows the fake database adds (rt.insert(row)), matched by the subscription's filter (column=eq.value), the record
// with created_at the way Realtime writes it ("2026-11-18 10:00:00.123456+00").
//
//   const rt = attachRealtime(httpServer, { key });   rt.insert(row) after every insert
//   rt.upgradeStatus = 402   refuse new connections with that HTTP status (the project restricted)
//   rt.refuseJoin = n        refuse the next n joins ({reason}); rt.joinReason
//   rt.noSystem = true       never say "Subscribed to PostgreSQL" (an older Realtime)
//   rt.dropAll()             cut every connection (a network blip, a Realtime restart)
//   rt.recordOf(row)         the event's record (override to drop fields: an incomplete event)
import { createHash } from "node:crypto";

const frame = (op, buf) => {
  const n = buf.length;
  const h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b; })();
  return Buffer.concat([h, buf]);
};
const matches = (filter, row) => { const m = /^(\w+)=eq\.(.*)$/.exec(filter || ""); return !m || String(row[m[1]]) === m[2]; };
export const realtimeTime = (t) => String(t).replace("T", " ").replace(/(\.\d+)?(Z|[+-]\d{2}:\d{2})$/, (all, fr, off) => (fr || "") + (off === "Z" ? "+00" : off.replace(/:00$/, "")));

export function attachRealtime(server, { key = null } = {}) {
  const rt = { conns: [], urls: [], refuseJoin: 0, joinReason: "Unauthorized", noHeartbeat: false, noSystem: false, upgradeStatus: 0, refused: 0, events: 0, joins: 0, nextId: 1,
    recordOf: (row) => ({ ...row, created_at: realtimeTime(row.created_at) }) };
  server.on("upgrade", (req, sock) => {
    rt.urls.push(req.url);
    const u = new URL(req.url, "http://x");
    if (u.pathname !== "/realtime/v1/websocket" || (key && u.searchParams.get("apikey") !== key)) { sock.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n"); return; }
    if (rt.upgradeStatus) { rt.refused++; sock.end(`HTTP/1.1 ${rt.upgradeStatus} Refused\r\nContent-Length: 0\r\n\r\n`); return; }
    const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const c = { sock, msgs: [], subs: new Map(), open: true, closed: false, gone: false };
    rt.conns.push(c);
    const send = (o) => { if (c.open) { try { sock.write(frame(1, Buffer.from(JSON.stringify(o)))); } catch {} } };
    c.send = send;
    let buf = Buffer.alloc(0);
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 2) {
        const op = buf[0] & 15; let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        const masked = buf[1] & 128, need = off + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        const mask = masked ? buf.subarray(off, off + 4) : null, data = Buffer.from(buf.subarray(off + (masked ? 4 : 0), need));
        if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
        buf = buf.subarray(need);
        if (op === 8) { c.closed = true; if (c.open) { c.open = false; try { sock.write(frame(8, data.subarray(0, 2))); sock.end(); } catch {} } return; }
        if (op === 9) { sock.write(frame(10, data)); continue; }
        if (op !== 1) continue;
        let m;
        try { m = JSON.parse(data.toString("utf8")); } catch { continue; }
        c.msgs.push(m);
        if (m.event === "phx_join") {
          rt.joins++;
          if (rt.refuseJoin > 0) { rt.refuseJoin--; send({ topic: m.topic, event: "phx_reply", ref: m.ref, join_ref: m.join_ref, payload: { status: "error", response: { reason: rt.joinReason } } }); continue; }
          const pcs = ((m.payload && m.payload.config && m.payload.config.postgres_changes) || []).map((p) => ({ id: rt.nextId++, event: p.event, schema: p.schema, table: p.table, filter: p.filter }));
          c.subs.set(m.topic, pcs);
          send({ topic: m.topic, event: "phx_reply", ref: m.ref, join_ref: m.join_ref, payload: { status: "ok", response: pcs.length ? { postgres_changes: pcs } : {} } });
          if (pcs.length && !rt.noSystem) send({ topic: m.topic, event: "system", ref: null, payload: { extension: "postgres_changes", status: "ok", message: "Subscribed to PostgreSQL", channel: m.topic.replace(/^realtime:/, "") } });
        } else if (m.event === "heartbeat") { if (!rt.noHeartbeat) send({ topic: "phoenix", event: "phx_reply", ref: m.ref, payload: { status: "ok", response: {} } }); }
        else if (m.event === "phx_leave") { c.subs.delete(m.topic); send({ topic: m.topic, event: "phx_reply", ref: m.ref, payload: { status: "ok", response: {} } }); }
        else if (m.event === "presence") send({ topic: m.topic, event: "phx_reply", ref: m.ref, payload: { status: "ok", response: {} } });
      }
    });
    sock.on("close", () => { c.open = false; c.gone = true; });
    sock.on("error", () => {});
  });
  // a row the fake database added: an INSERT event to every subscription whose filter matches
  rt.insert = (row) => {
    for (const c of rt.conns) {
      if (!c.open) continue;
      for (const [topic, pcs] of c.subs) {
        const hit = pcs.filter((p) => (!p.table || p.table === "messages") && matches(p.filter, row));
        if (!hit.length) continue;
        rt.events++;
        c.send({ topic, event: "postgres_changes", ref: null, payload: { ids: hit.map((h) => h.id), data: { schema: "public", table: "messages", commit_timestamp: new Date().toISOString(), type: "INSERT", columns: [], record: rt.recordOf(row), errors: null } } });
      }
    }
  };
  rt.dropAll = () => { for (const c of rt.conns) if (c.open) { c.open = false; try { c.sock.destroy(); } catch {} } };
  rt.live = () => rt.conns.filter((c) => c.open).length;
  rt.subscribed = (prefix = "") => rt.conns.filter((c) => c.open).reduce((n, c) => n + [...c.subs.keys()].filter((t) => t.startsWith("realtime:" + prefix)).length, 0);
  rt.close = () => { rt.dropAll(); };
  return rt;
}
