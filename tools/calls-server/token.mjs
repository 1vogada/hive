#!/usr/bin/env node
// Hands out the tickets that let a Hive app into a call on the LiveKit server next to it. Plain Node, no packages.
//
//   POST /token {"room": "<64 hex>"}  →  {"token": "<LiveKit access token>"}
//
// What it knows: a room's number and nothing else. The number is derived in the app from the channel's key
// (src/calls/core.js roomOf), so whoever knows it can read the channel anyway, and it says nothing about which channel
// that is. The ticket carries a random name made here (never one the caller asks for: with someone else's name you could
// throw them out of the call). It lets its holder join that one room, send sound and video, and nothing else, and
// joining has to start within a minute. Nobody's Hive name, id or account ever reaches this server.
//
// It writes no log. Addresses are only counted in memory (the limits below) and forgotten after an hour.
//
// Environment: LIVEKIT_KEY, LIVEKIT_SECRET (the pair in livekit.yaml), ORIGINS (comma separated, the pages that may
// ask), PORT (7890), HOST (127.0.0.1: only the web server in front of it reaches it).
import { createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const ROOM = /^[0-9a-f]{64}$/;
const PER_MINUTE = 20, PER_HOUR = 200; // tickets per address: far more than one house needs, far less than a flood
const BODY_MAX = 200;

const b64 = (x) => Buffer.from(x).toString("base64url");
export function ticket(room, key, secret, now = Date.now(), id = randomBytes(12).toString("base64url")) {
  const t = Math.floor(now / 1000);
  const claims = { iss: key, sub: id, nbf: t - 10, exp: t + 60,
    video: { room, roomJoin: true, canSubscribe: true, canPublish: true, canPublishData: false, canUpdateOwnMetadata: false,
      canPublishSources: ["microphone", "camera", "screen_share", "screen_share_audio"] } };
  const body = b64(JSON.stringify({ alg: "HS256", typ: "JWT" })) + "." + b64(JSON.stringify(claims));
  return body + "." + createHmac("sha256", secret).update(body).digest("base64url");
}

// counts per address, in memory
export function limiter(now = () => Date.now()) {
  const seen = new Map();
  let swept = now();
  return (who) => {
    const t = now();
    if (t - swept > 60e3) { swept = t; for (const [k, v] of seen) if (t - v.h > 3600e3) seen.delete(k); }
    if (seen.size > 50000) return false;
    let c = seen.get(who);
    if (!c || t - c.h > 3600e3) { c = { h: t, hn: 0, m: t, mn: 0 }; seen.set(who, c); }
    if (t - c.m > 60e3) { c.m = t; c.mn = 0; }
    c.mn++; c.hn++;
    return c.mn <= PER_MINUTE && c.hn <= PER_HOUR;
  };
}
// one house: the whole IPv4 address, the first half of an IPv6 one
export const house = (ip) => (ip.includes(":") && !ip.includes(".") ? ip.split(":").slice(0, 4).join(":") : ip);

export function server({ key, secret, origins }) {
  const ok = limiter();
  return createServer((req, res) => {
    const origin = req.headers.origin || "";
    const head = { "Cache-Control": "no-store", "Vary": "Origin", "X-Content-Type-Options": "nosniff" };
    if (origins.includes(origin)) head["Access-Control-Allow-Origin"] = origin;
    const say = (code, obj) => { res.writeHead(code, { ...head, "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.url !== "/token") return say(404, { error: "nothing here" });
    if (!origins.includes(origin)) return say(403, { error: "not from here" });
    if (req.method === "OPTIONS") {
      res.writeHead(204, { ...head, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "content-type", "Access-Control-Max-Age": "600" });
      return res.end();
    }
    if (req.method !== "POST") return say(405, { error: "POST only" });
    // the web server in front adds the caller's address at the end of X-Forwarded-For; anything before it is the caller's own claim
    const ip = String(req.headers["x-forwarded-for"] || "").split(",").pop().trim() || req.socket.remoteAddress || "";
    if (!ok(house(ip))) return say(429, { error: "too many tries, wait a minute" });
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (d) => { body += d; if (body.length > BODY_MAX) { say(413, { error: "too long" }); req.destroy(); } });
    req.on("end", () => {
      if (res.writableEnded) return;
      let room;
      try { room = JSON.parse(body).room; } catch {}
      if (typeof room !== "string" || !ROOM.test(room)) return say(400, { error: "bad room" });
      say(200, { token: ticket(room, key, secret) });
    });
    req.on("error", () => {});
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { LIVEKIT_KEY: key, LIVEKIT_SECRET: secret, ORIGINS, PORT = "7890", HOST = "127.0.0.1" } = process.env;
  const origins = (ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!key || !secret || secret.length < 32 || !origins.length) { console.error("needs LIVEKIT_KEY, LIVEKIT_SECRET (32 characters or more) and ORIGINS"); process.exit(1); }
  const srv = server({ key, secret, origins });
  srv.requestTimeout = 5000; srv.headersTimeout = 5000; srv.maxConnections = 500;
  srv.listen(Number(PORT), HOST);
}
