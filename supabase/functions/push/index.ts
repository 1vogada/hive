// Hive's push function: wakes phones and computers where Hive is closed, with "New message" and nothing else.
//
// Supabase dashboard: Edge Functions > Deploy a new function > Via Editor. Name it  push , paste this whole file, Deploy.
// Then turn "Verify JWT" OFF in the function's settings (Hive's public key isn't a JWT, so with it on every call is
// refused before it gets here). Run setup-devices.sql first. Nothing to fill in: it makes its own signing key the first
// time it runs. Open the function's address in a browser to check: it should say "Hive push is ready".
//
// What it gets: tags (hashes only a server's members can make) and the sender's own tag to skip. What it does: asks the
// database who subscribed to them (hive_push_take, which also holds everybody back: once per device in 30 seconds, 60
// calls a minute per address) and posts an EMPTY push to each browser maker's server. No text, no names, no server or
// channel ever passes through here, and the answer doesn't say who or how many. See docs/push.md.
const SITE = "https://hive.kiripad.dev"; // who sends these, for the browser makers (VAPID "sub")
const TAG = /^[A-Za-z0-9_-]{22}$/;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const say = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), {
  status, headers: { ...CORS, "Content-Type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json", "Cache-Control": "no-store" } });

// the database, with the key Supabase gives every Edge Function (never leaves this function)
function serviceKey() {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); if (k.default) return k.default; } catch { /* the old kind below */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
}
async function rpc(fn, args) {
  const key = serviceKey();
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/${fn}`, {
    method: "POST", body: JSON.stringify(args),
    headers: { "Content-Type": "application/json", apikey: key, ...(key.startsWith("ey") ? { Authorization: "Bearer " + key } : {}) } });
  if (!r.ok) throw new Error(`${fn}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json();
}

const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const EC = { name: "ECDSA", namedCurve: "P-256" };
let vapid = null; // {pub, key}
async function vapidKey() {
  if (vapid) return vapid;
  let k = await rpc("hive_push_keys", {});
  if (!k) { // the first run ever: a new pair (if two runs race, the database keeps one and gives both that one)
    const pair = await crypto.subtle.generateKey(EC, true, ["sign", "verify"]);
    k = await rpc("hive_push_keys", { p_pub: b64u(await crypto.subtle.exportKey("raw", pair.publicKey)), p_priv: await crypto.subtle.exportKey("jwk", pair.privateKey) });
  }
  return (vapid = { pub: k.pub, key: await crypto.subtle.importKey("jwk", k.priv, EC, false, ["sign"]) });
}
const passes = new Map(); // push server -> {jwt, until}
async function pass(origin) {
  const now = Math.floor(Date.now() / 1000), had = passes.get(origin);
  if (had && had.until > now + 3600) return had.jwt;
  const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const { key } = await vapidKey(), until = now + 12 * 3600;
  const body = enc({ typ: "JWT", alg: "ES256" }) + "." + enc({ aud: origin, exp: until, sub: SITE });
  const jwt = body + "." + b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(body)));
  passes.set(origin, { jwt, until });
  return jwt;
}
// one empty push; true when that address is gone for good
async function wake(sub) {
  try {
    const r = await fetch(sub.endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
      headers: { TTL: "43200", Urgency: "high", Topic: "hive-new", Authorization: `vapid t=${await pass(new URL(sub.endpoint).origin)}, k=${(await vapidKey()).pub}` } });
    await r.body?.cancel();
    if (![200, 201, 202, 404, 410].includes(r.status)) console.error("push server said", r.status, new URL(sub.endpoint).hostname);
    return r.status === 404 || r.status === 410;
  } catch (e) { console.error(String(e)); return false; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    if (req.method === "GET") { await vapidKey(); return say(200, "Hive push is ready"); }
    if (req.method !== "POST") return say(405, { error: "POST only" });
    const text = await req.text();
    if (text.length > 4000) return say(413, { error: "Too much" });
    let a = null;
    try { a = JSON.parse(text); } catch { /* below */ }
    if (!a || !Array.isArray(a.tags) || !a.tags.length || a.tags.length > 60 || !a.tags.every((t) => typeof t === "string" && TAG.test(t))) return say(400, { error: "Bad tags" });
    const skip = typeof a.skip === "string" && TAG.test(a.skip) ? a.skip : null;
    const ip = (req.headers.get("cf-connecting-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0]).trim().slice(0, 60) || null;
    const subs = (await rpc("hive_push_take", { p_tags: a.tags, p_skip: skip, p_ip: ip })) || [];
    const gone = [];
    for (let i = 0; i < subs.length; i += 50) await Promise.all(subs.slice(i, i + 50).map(async (s) => { if (await wake(s)) gone.push(s.id); }));
    if (gone.length) await rpc("hive_push_drop", { p_ids: gone });
    return say(200, { ok: true });
  } catch (e) {
    console.error(String(e));
    return say(500, req.method === "GET" ? "Hive push isn't ready: run setup-devices.sql first, then open this again. (The function's Logs say more.)" : { error: "Not now" });
  }
});
