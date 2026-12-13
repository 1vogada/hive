import { fail, FETCH_TIMEOUT, log, UserError } from "./core.mjs";
import { noteClock, noteDateHeader } from "./identity.mjs";

// ---------- the database's brakes ----------
// Some answers are about the whole project, not one request: HTTP 402 (the Supabase project is restricted, e.g.
// "exceed_egress_quota"), 429 (too many requests), 503 (paused or overloaded) and a refused API key (401/403 that
// says so). Asking again right away only adds to the count, so every request of this process stops for a while
// (BRAKE_MS, or a 429's Retry-After) and fails at once with a clear message instead; err.retryAt says until when
// (the bots wait that long). The log says it once per brake, not once per request.
const BRAKE_MS = { 402: 15 * 60e3, 429: 60e3, 503: 30e3, key: 15 * 60e3 };
export let brake = null; // {until, status, text}
export function brakeState() { return brake && Date.now() < brake.until ? { ...brake } : null; }
export function brakeReset() { brake = null; } // (tests)
function brakeError() {
  const e = new UserError(brake.text + ` Not asking it again until ${new Date(brake.until).toISOString().slice(11, 19)} UTC.`);
  e.retryAt = brake.until; e.status = brake.status;
  return e;
}
// before a request: throws while a brake is on
export function brakeCheck() { if (brake && Date.now() < brake.until) throw brakeError(); }
// after a response: a brake answer starts one and throws its error; anything else goes on
export async function brakeAfter(r) {
  const st = r.status;
  if (st !== 401 && st !== 402 && st !== 403 && st !== 429 && st !== 503) return;
  const body = await r.clone().text().catch(() => "");
  // a refused row (row-level security) or an expired token: that request only. Only a refused API key pauses everything.
  if ((st === 401 || st === 403) && !/api.?key/i.test(body)) return;
  let ms = st === 402 ? BRAKE_MS[402] : st === 429 ? BRAKE_MS[429] : st === 503 ? BRAKE_MS[503] : BRAKE_MS.key;
  const ra = Number(r.headers.get("retry-after"));
  if (st === 429 && ra > 0) ms = Math.min(15 * 60e3, ra * 1000);
  const what = st === 402 ? "The Hive database is over its plan's limits (HTTP 402" + (/egress/i.test(body) ? ", egress quota" : "") + ")."
    : st === 429 ? "The Hive database says too many requests (HTTP 429)."
    : st === 503 ? "The Hive database is unavailable (HTTP 503)."
    : `The Hive database refused the API key (HTTP ${st}).`;
  const was = brake && Date.now() < brake.until;
  brake = { until: Date.now() + ms, status: st, text: what };
  if (!was) log(`${what} Pausing every request for ${Math.round(ms / 1000)} s.`);
  throw brakeError();
}

// ---------- Supabase REST ----------
export function withTimeout(signal) {
  const t = AbortSignal.timeout(FETCH_TIMEOUT);
  return signal ? AbortSignal.any([signal, t]) : t;
}
export async function rest(ctx, query, { body, signal } = {}) {
  const headers = { apikey: ctx.sb.key, "Content-Type": "application/json" };
  if (body) headers.Prefer = "return=representation";
  let r;
  const t0 = Date.now();
  brakeCheck();
  try {
    r = await fetch(`${ctx.sb.url}/rest/v1/messages${body ? "" : "?" + query}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, signal: withTimeout(signal) });
  } catch (e) {
    if (signal?.aborted) throw e;
    fail(`Couldn't reach the Hive database (${e.name === "TimeoutError" ? "timeout" : e.cause?.code || e.message}).`);
  }
  await brakeAfter(r);
  if (!r.ok) fail(`The Hive database said HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 300)}`);
  noteDateHeader(r, t0);
  const data = await r.json();
  if (body) noteClock(Array.isArray(data) ? data[0] : data, t0);
  return data;
}
export const ROW = "select=id,server,room,iv,ct,created_at";
export const ts = (t) => encodeURIComponent(t);

// setup-servers.sql's functions (and setup-disappearing.sql's hive_post2). Errors keep the database's
// message, code and hint; a function that isn't there has code "missing".
class RpcError extends UserError { constructor(msg, code, hint) { super(msg); this.code = code; this.hint = hint; } }
export async function rpc(ctx, fn, args, signal) {
  let r;
  const t0 = Date.now();
  brakeCheck();
  try {
    r = await fetch(`${ctx.sb.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: ctx.sb.key, "Content-Type": "application/json" }, body: JSON.stringify(args), signal: withTimeout(signal) });
  } catch (e) {
    if (signal?.aborted) throw e;
    fail(`Couldn't reach the Hive database (${e.name === "TimeoutError" ? "timeout" : e.cause?.code || e.message}).`);
  }
  await brakeAfter(r);
  const text = await r.text().catch(() => "");
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!r.ok) {
    const missing = (data && (data.code === "PGRST202" || data.code === "42883")) || /could not find the function/i.test(text);
    if (missing) throw new RpcError(`This Hive's database doesn't have ${fn}() (setup-servers.sql${fn === "hive_post2" ? " / setup-disappearing.sql" : ""} isn't run).`, "missing", "");
    throw new RpcError((data && data.message) || `HTTP ${r.status}`, data && data.code, (data && data.hint) || "");
  }
  noteDateHeader(r, t0);
  return data;
}
export const isStale = (e) => !!e && (e.hint === "hive-stale" || /key changed/i.test(e.message || ""));
