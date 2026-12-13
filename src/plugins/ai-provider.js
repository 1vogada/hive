import { DEMO } from "../core/constants.js";
import { GUEST, store, toast } from "../core/helpers.js";
import { chanOf } from "../server/gov-apply.js";
import { mkEl } from "../server/settings-dialog.js";
import { chanAi } from "../server/ai-modes.js";
import { curThread, T } from "../threads/rules.js";
import { openUserSettings, usBtn, usH, usHr, usId, usP, usRenderSection, usRow, usSelect } from "../settings/page.js";
import { AI_MAX_IN, PL, plErr, plGranted, plReg, plText } from "./plugins.js";
import { hasOwn } from "./source.js";
import { plEmit, plPost } from "./runtime.js";
import { plCurrent } from "./rpc.js";
import { plComposerWin } from "./surfaces.js";
import { plPermsFlow } from "./install.js";
import { plGallery } from "./gallery.js";

// ---------- AI provider (your own API key), for plugins ----------
// Settings → AI keys: paste your OWN key for Anthropic, or an OpenAI-compatible provider (OpenAI, OpenRouter).
// The key lives ONLY in this browser: store key AI_KEY (per demo person, and in a guest tab only in that tab), not
// in prefs, so it is never synced to the account, never in a settings export, never sent to Supabase, never logged.
// "Remove key" and "Clear local data" delete it. Requests go straight from this browser to the provider (index.html's
// CSP connect-src lists exactly these hosts; Hive has no server in between).
// Since 10 Nov 2026 everything people see of the AI (the ✨ button, /ai, the "Write with AI" dialog, Catch up and its
// bar, /catchup, the channel menu's "Catch up…") is the "AI helper" plugin (hive-plugins repo, ai-helper/), installed
// from Browse plugins. Without it Hive shows no AI UI at all. Hive itself keeps only this: the key, the provider and
// model, the request (aiGenerate) and the rules, offered to plugins as the permission ai:generate (PLUGINS.md, "AI for
// plugins"; the RPC methods ai.status / ai.generate / ai.stop / ai.settings, plAiGenerate below):
//   - the key never goes into a sandbox (no method returns it; errors are Hive's own sentences, aiStatusText);
//   - only with a key, only for user plugins (splPerms never gives a server plugin ai:generate);
//   - only for the plugin's current channel (the open one, or the thread its /command came from), only where that
//     channel's aiHelper switch is on and it isn't user only (aiHelperWhyAt), checked by the host, live: a channel
//     switch stops the request (plAiMoved, and every streamed piece checks again);
//   - one request at a time per plugin, AI_RATE per minute / hour, AI_MAX_IN characters in, maxTokens ≤ 8000;
//   - what it may read for context is the host's message API (plVisible with r: no disappearing, view-once, blocked,
//     folded bot, not-yet-due or unsent messages for a plugin that holds ai:generate), so "include recent messages"
//     needs messages:read:current, which the person ticked in the install review;
//   - the answer is the plugin's: it only reaches Hive's UI as text (composer.insert's rules: right after a click or
//     its /command, into that box, never sent by itself).
const AI_KEY = "hive-ai";
const AI_PROVIDERS = {
  anthropic: { label: "Anthropic (Claude)", url: "https://api.anthropic.com/v1/messages", host: "api.anthropic.com", hint: "sk-ant-…",
    models: [["claude-haiku-5-5", "Claude Haiku 5.5 (fast, cheapest)"], ["claude-sonnet-5-5", "Claude Sonnet 5.5"], ["claude-opus-5-5", "Claude Opus 5.5 (most capable, slower)"]] },
  openai: { label: "OpenAI", url: "https://api.openai.com/v1/chat/completions", host: "api.openai.com", hint: "sk-…" },
  openrouter: { label: "OpenRouter (OpenAI-compatible)", url: "https://openrouter.ai/api/v1/chat/completions", host: "openrouter.ai", hint: "sk-or-…" },
};
// demo mode only (?demo): a fake provider, so the AI helper can be clicked through without a key. Nothing leaves the
// browser and every answer says it is fake (aiFake).
if (DEMO) AI_PROVIDERS.demo = { label: "Demo (fake answers, nothing sent)", fake: true, hint: "", models: [["demo-fake", "Fake model (demo)"]] };
const AI_RATE = { min: 6, hour: 60 }; // ai.generate requests per plugin
const AI_MOVED = "hive-ai-moved"; // this device was told once that the AI helper is a plugin now
// {p, key, model, keys, models}: the provider in use, its key and model; keys/models per provider
function aiConf() {
  const c = store.json(AI_KEY, {});
  const o = c && typeof c === "object" && !Array.isArray(c) ? c : {};
  const p = AI_PROVIDERS[o.p] ? o.p : "anthropic";
  const keys = {}, models = {};
  for (const id of Object.keys(AI_PROVIDERS)) {
    const k = o.keys && typeof o.keys[id] === "string" ? o.keys[id].trim() : "";
    if (k && k.length <= 400 && /^[\x21-\x7e]+$/.test(k)) keys[id] = k;
    const m = o.models && typeof o.models[id] === "string" ? o.models[id].trim() : "";
    if (m && m.length <= 120 && /^[\w.:/@+-]+$/.test(m)) models[id] = m;
  }
  if (!AI_PROVIDERS.anthropic.models.some(([id]) => id === models.anthropic)) models.anthropic = AI_PROVIDERS.anthropic.models[0][0];
  if (AI_PROVIDERS[p].fake) return { p, key: "demo", model: AI_PROVIDERS[p].models[0][0], keys, models }; // (demo mode: no key at all)
  return { p, key: keys[p] || "", model: models[p] || "", keys, models };
}
function aiSave(c) {
  const keys = Object.fromEntries(Object.entries(c.keys).filter(([, v]) => v));
  if (!Object.keys(keys).length && c.p === "anthropic" && c.models.anthropic === AI_PROVIDERS.anthropic.models[0][0] && !c.models.openai && !c.models.openrouter) store.del(AI_KEY);
  else store.set(AI_KEY, JSON.stringify({ p: c.p, keys, models: c.models }));
  plAiChanged(); // plugins that use it hear about it (no key in it)
}
const aiErr = (msg) => Object.assign(new Error(msg), { quiet: true, ai: true });
function aiStatusText(st, msg, P) {
  const more = msg ? ` (${String(msg).replace(/\s+/g, " ").slice(0, 160)})` : "";
  if (st === 401) return "The API key was refused. Check it in Settings → AI keys.";
  if (st === 402) return "The provider says there's a billing problem with this key (out of credit?).";
  if (st === 403) return "This key isn't allowed to do that" + more;
  if (st === 404) return "That model wasn't found, or this key can't use it. Pick another one in Settings → AI keys.";
  if (st === 408) return "The AI took too long to answer. Try again.";
  if (st === 413) return "That was too much text for the AI. Send less.";
  if (st === 429) return "Too many requests, or this key's usage limit is reached. Wait a moment and try again.";
  if (st === 529 || st === 503) return `${P.label} is overloaded right now. Try again in a minute.`;
  if (st >= 500) return `${P.label} had a problem on their side. Try again in a minute.`;
  if (st === 400) return "The AI provider refused the request" + more;
  return `The AI provider answered with error ${st}` + more;
}
// one request, streamed: onText(all text so far) for every piece; resolves with the whole text. input: the user's
// text, or [{role: "user" | "assistant", content}] (starts with "user")
async function aiGenerate(conf, system, input, onText, signal, { maxTokens = 8000, noFallback = false } = {}) {
  const P = AI_PROVIDERS[conf.p], anth = conf.p === "anthropic";
  if (P.fake) return aiFake(system, input, onText, signal); // (demo mode only)
  const msgs = typeof input === "string" ? [{ role: "user", content: input }] : input;
  const headers = anth
    ? { "content-type": "application/json", "x-api-key": conf.key, "anthropic-version": "2026-10-21", "anthropic-dangerous-direct-browser-access": "true" }
    : { "content-type": "application/json", authorization: "Bearer " + conf.key };
  const body = anth
    ? { model: conf.model, max_tokens: maxTokens, stream: true, ...(system ? { system } : {}), messages: msgs, output_config: { effort: "low" } }
    : { model: conf.model, stream: true, messages: [...(system ? [{ role: "system", content: system }] : []), ...msgs], ...(conf.p === "openai" ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }) };
  // Sonnet / Opus: when the model declines, the provider can hand the request to another model (server-side fallback)
  const fb = anth && !noFallback && /^claude-(opus|sonnet)-5-5$/.test(conf.model);
  if (fb) { headers["anthropic-beta"] = "server-side-fallback-2026-07-01"; body.fallbacks = "default"; }
  let res;
  try { res = await fetch(P.url, { method: "POST", headers, body: JSON.stringify(body), signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" }); }
  catch (e) { if (e && e.name === "AbortError") throw e; throw aiErr(`Couldn't reach ${P.host}. Check your internet connection (an ad blocker or firewall can block it too).`); }
  if (!res.ok) {
    let msg = "";
    try { const j = await res.json(); msg = j && j.error ? (typeof j.error === "string" ? j.error : j.error.message || "") : ""; } catch {}
    if (fb && res.status === 400 && /anthropic-beta|fallback/i.test(msg)) return aiGenerate(conf, system, input, onText, signal, { maxTokens, noFallback: true }); // not on this key's plan
    throw aiErr(aiStatusText(res.status, msg, P));
  }
  if (!res.body || !res.body.getReader) throw aiErr("This browser can't read the AI's answer as it streams.");
  const rd = res.body.getReader(), dec = new TextDecoder();
  let buf = "", text = "", stop = "";
  const event = (data) => {
    if (!data || data === "[DONE]") return;
    let ev;
    try { ev = JSON.parse(data); } catch { return; }
    if (!ev || typeof ev !== "object") return;
    if (anth) {
      if (ev.type === "content_block_start" && ev.content_block && ev.content_block.type === "fallback") { text = ""; onText(text); } // another model starts over
      else if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta" && typeof ev.delta.text === "string") { text += ev.delta.text; onText(text); }
      else if (ev.type === "message_delta" && ev.delta && ev.delta.stop_reason) stop = ev.delta.stop_reason;
      else if (ev.type === "error") { const er = ev.error || {}; throw aiErr(aiStatusText(er.type === "overloaded_error" ? 529 : er.type === "rate_limit_error" ? 429 : 500, er.message || "", P)); }
    } else {
      if (ev.error) throw aiErr(aiStatusText(Number(ev.error.code) || 500, ev.error.message || "", P));
      const ch = Array.isArray(ev.choices) ? ev.choices[0] : null;
      if (ch && ch.delta && typeof ch.delta.content === "string") { text += ch.delta.content; onText(text); }
      if (ch && ch.finish_reason) stop = ch.finish_reason;
    }
  };
  for (;;) {
    const { value, done } = await rd.read();
    if (signal && signal.aborted) { rd.cancel().catch(() => {}); throw new DOMException("Stopped", "AbortError"); } // Stop
    if (value) buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i).replace(/^\r?\n\r?\n/, "");
      event(chunk.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n"));
    }
    if (done) { if (buf.trim()) event(buf.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n")); break; }
    if (buf.length > 1e6) throw aiErr("The AI's answer was too big.");
  }
  if (stop === "refusal" || stop === "content_filter") throw aiErr("The AI declined to write that. Try asking differently.");
  return text;
}
// demo mode's fake provider: a made-up answer, streamed in pieces, clearly marked, nothing sent anywhere. A system
// prompt that asks for a "FROM:" first line (the AI helper's Translate) gets one, so that flow can be clicked through.
async function aiFake(system, input, onText, signal) {
  const last = typeof input === "string" ? input : input[input.length - 1].content;
  const src = String(last).replace(/\s+/g, " ").trim().slice(0, 400);
  const out = /\bFROM:/.test(system || "") ? `FROM: Demo language\n[fake translation, demo mode] ${src}` : `[Fake AI answer, demo mode: nothing was sent] ${src.slice(0, 200)}`;
  let text = "";
  for (const w of out.split(/(?<=\s)/)) {
    await new Promise((ok) => setTimeout(ok, 20));
    if (signal && signal.aborted) throw new DOMException("Stopped", "AbortError");
    text += w; onText(text);
  }
  return text;
}
// may the AI be used for channel chId of s? null: yes, else why not (AI modes). named: say the channel's name
export function aiHelperWhyAt(s, chId, named = true) {
  if (!s || !chId) return "Open a channel first.";
  if (!s.dm && chanAi(s, chId) === "none") return "This is a user-only channel: its messages never go to an AI, and the AI helper can't be used here.";
  if ((chanOf(s.g, chId) || {}).aiHelper === true) return null;
  if (s.dm) return s.dm.kind === "dm" ? "The AI helper is off in this conversation. Either of you can allow it in the ⋯ menu." : "The AI helper is off in this group. Its owner can allow it in the ⋯ menu.";
  const c = s.channels.get(chId);
  return `The AI helper is off in ${named && c ? "#" + c.name : "this channel"}. Someone with Manage channels can allow it: Channel settings → AI.`;
}

// ---- ai:generate: the host's side of the plugin API (PLUGIN_RPC "ai.*")
// where r's request is about: the open channel, or the thread its /command was typed in (its composer window)
function plAiPlace(r) {
  const w = r.cw && Date.now() <= r.cw.until ? r.cw : null;
  if (w && w.k === "thread") {
    const t = curThread(), s = T.s;
    if (!t || !s || (r.sid && s.id !== r.sid)) return null;
    return { s, chId: t.chId, k: "thread", key: s.id + "|" + t.chId + "|" + t.id };
  }
  const x = plCurrent(r);
  return x ? { s: x.s, chId: x.c.id, k: "main", key: x.s.id + "|" + x.c.id } : null;
}
// is a request's place still the one open?
function plAiHere(job) {
  if (job.k === "thread") { const t = curThread(); return !!t && !!T.s && T.s.id + "|" + t.chId + "|" + t.id === job.key; }
  const x = plCurrent(job.r);
  return !!x && x.s.id + "|" + x.c.id === job.key;
}
// what a plugin may know: is there a key, which provider and model, may it be used here (and why not). Never the key.
export function plAiStatus(r) {
  const c = aiConf(), p = plAiPlace(r), why = p ? aiHelperWhyAt(p.s, p.chId, false) : "Open a channel first.";
  return { key: !!(c.key && c.model), provider: AI_PROVIDERS[c.p].label, model: c.model, allowed: !why, why: why || null, busy: !!r.ai };
}
// plViewNow's hook (the open channel changed): requests for another place stop
export function plAiMoved() { for (const r of PL.run.values()) if (r.ai && !plAiHere(r.ai)) r.ai.ctl.abort(); }
// aiSave's hook: the key or model changed
function plAiChanged() { plEmit("ai", (r) => (plGranted(r, "ai:generate") ? plAiStatus(r) : undefined)); }
let aiNoKeyAt = 0;
function plAiNoKey() {
  if (Date.now() - aiNoKeyAt < 10000) return;
  aiNoKeyAt = Date.now();
  toast("Add your own AI key first (Settings → AI keys): it stays on this device.", { ms: 8000, action: "Settings", run: () => openUserSettings("ai") });
}
export async function plAiGenerate(r, fr, a) {
  if (r.sid) throw plErr("denied"); // (splPerms never grants it: a server plugin can't spend a member's key)
  const conf = aiConf();
  if (!conf.key || !conf.model) { plAiNoKey(); throw plErr("no_key", "Add your own AI key first: Settings → AI keys. It stays on this device."); }
  const w = plComposerWin(r, fr); // right after a click / its command: its answer may go into that box afterwards
  const p = plAiPlace(r);
  if (!p) throw plErr("no_channel", "Open a channel first.");
  const why = aiHelperWhyAt(p.s, p.chId, false);
  if (why) throw plErr("ai_off", why);
  if (r.ai) throw plErr("busy", "The AI is still answering the last request.");
  const system = plText(a.system || "", 8000);
  let input;
  if (a.messages != null) {
    const ms = a.messages;
    if (a.prompt != null || !Array.isArray(ms) || !ms.length || ms.length > 40) throw plErr("bad_args");
    input = [];
    for (const m of ms) {
      if (!m || typeof m !== "object" || Array.isArray(m) || Object.keys(m).some((k) => k !== "role" && k !== "content") || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") throw plErr("bad_args");
      input.push({ role: m.role, content: plText(m.content, AI_MAX_IN) });
    }
    if (input[0].role !== "user" || input.some((m) => !m.content.trim())) throw plErr("bad_args");
  } else {
    input = plText(a.prompt || "", AI_MAX_IN).trim();
    if (!input) throw plErr("empty");
  }
  const size = system.length + (typeof input === "string" ? input.length : input.reduce((n, m) => n + m.content.length, 0));
  if (size > AI_MAX_IN) throw plErr("too_big", `That's more than ${AI_MAX_IN.toLocaleString()} characters for one request.`);
  const now = Date.now();
  r.aiRuns = r.aiRuns.filter((t) => now - t < 3600e3);
  if (r.aiRuns.filter((t) => now - t < 60e3).length >= AI_RATE.min || r.aiRuns.length >= AI_RATE.hour) throw plErr("rate_limited", "Too many AI requests from this plugin. Wait a minute.");
  r.aiRuns.push(now);
  const ctl = new AbortController(), job = { r, job: a.job || "", ctl, k: p.k, key: p.key };
  r.ai = job;
  if (w) r.cw = { k: w.k, here: w.here, until: Infinity }; // (its box stays open for the answer, see finally)
  let text = "", timer = 0, last = 0, told = "";
  const flush = () => { timer = 0; last = Date.now(); if (r.ai === job && r.frames.has(fr) && text !== told) { told = text; plPost(fr, { ev: "ai.chunk", d: { job: job.job, text } }); } };
  try {
    const out = await aiGenerate(conf, system, input, (t) => {
      if (!plAiHere(job) || PL.run.get(r.key) !== r || !plGranted(r, "ai:generate")) { ctl.abort(); return; } // moved, stopped, revoked
      text = t;
      if (!timer) timer = setTimeout(flush, Math.max(0, 80 - (Date.now() - last)));
    }, ctl.signal, { maxTokens: a.maxTokens || 4000 });
    clearTimeout(timer);
    text = out; flush(); // (the last piece, so the stream ends with the whole text)
    if (!plAiHere(job)) throw plErr("moved", "Stopped: you switched to another conversation.");
    return { text: out, provider: AI_PROVIDERS[conf.p].label, model: conf.model };
  } catch (e) {
    clearTimeout(timer);
    if (e && e.plCode) throw e;
    if (e && e.name === "AbortError") throw plAiHere(job) ? plErr("cancelled", "Stopped.") : plErr("moved", "Stopped: you switched to another conversation.");
    if (e && e.ai) throw plErr("ai_failed", e.message);
    console.warn("ai.generate:", e && e.name);
    throw plErr("ai_failed", "Something went wrong while asking the AI. Try again.");
  } finally {
    if (r.ai === job) r.ai = null;
    if (w && r.cw && r.cw.until === Infinity) r.cw = { k: w.k, here: w.here, until: Date.now() + 30000 };
  }
}
// first start after the update, on a device that has a key: say once where the AI went (no install without consent)
export function aiMovedNote() {
  if (store.get(AI_MOVED)) return;
  const c = aiConf();
  if (!Object.keys(c.keys).length) return;
  store.set(AI_MOVED, "1");
  if (hasOwn(plReg().list, "ai-helper")) return;
  setTimeout(() => toast("The AI helper is now a plugin: Browse plugins to turn it on.", { ms: 15000, action: "Browse plugins", run: () => plGallery() }), 2500);
}

// ---- Settings → AI keys
export function usAi(el) {
  const c = aiConf(), P = AI_PROVIDERS[c.p];
  const save = () => { aiSave(c); usRenderSection({ keepScroll: true }); };
  el.append(usP("Your own key for an AI provider. Hive doesn't use it by itself: plugins you allow to \"Use your AI key\" (like the AI helper, which writes drafts and catches you up on what you missed) send their requests through Hive with it. They never see the key."));
  el.append(mkEl("div", { class: "us-card ai-privacy" },
    mkEl("b", { text: "Your key stays on this device" }),
    mkEl("p", { class: "us-desc", text: (GUEST ? "In this guest tab it's kept only in this tab. " : "It's kept only in this browser. ")
      + "It isn't saved in your Hive account, isn't synced to your other devices, isn't in settings exports and never goes to Hive's database. "
      + "Requests go straight from this browser to the provider, who bills you. Anyone who can use this browser profile could read the key, so give it a spending limit." }),
    mkEl("p", { class: "us-desc", text: "What a plugin sends with it leaves the encrypted chat and goes to the provider: what you type for it, and the messages it may read if you allowed that." })));
  const pid = usId();
  el.append(usHr(), usRow({ title: "Provider", id: pid, ctl: usSelect(pid, Object.entries(AI_PROVIDERS).map(([id, p]) => [id, p.label]), c.p, (v) => { c.p = v; save(); }) }));
  if (P.fake) el.append(usRow({ title: "API key", desc: "None: demo mode makes up a marked fake answer in this browser. Nothing is sent anywhere." })); // (demo mode only)
  else if (c.keys[c.p]) {
    const k = c.keys[c.p];
    el.append(usRow({ title: "API key", desc: `Saved on this device: ${k.slice(0, Math.min(7, k.length - 4))}…${k.slice(-4)}`,
      ctl: usBtn("Remove key", () => { delete c.keys[c.p]; aiSave(c); usRenderSection({ keepScroll: true }); toast("Key removed from this device"); }, "us-danger") }));
  } else {
    const kid = usId();
    const inp = mkEl("input", { id: kid, type: "password", class: "us-input ai-key", placeholder: P.hint, autocomplete: "off", spellcheck: "false", "aria-label": P.label + " API key" });
    inp.setAttribute("autocapitalize", "none");
    const add = () => {
      const v = inp.value.trim();
      if (!v) return inp.focus();
      if (v.length > 400 || !/^[\x21-\x7e]+$/.test(v)) return toast("That doesn't look like an API key");
      c.keys[c.p] = v; inp.value = "";
      save(); toast("Key saved on this device only");
    };
    inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } };
    el.append(usRow({ title: "API key", id: kid, desc: c.p === "anthropic" ? "Make one at console.anthropic.com → API keys." : `From your ${P.label.replace(/ \(.*/, "")} account.`,
      ctl: mkEl("div", { class: "ai-key-row" }, inp, usBtn("Save", add, "primary")) }));
  }
  const mid = usId();
  if (P.models) el.append(usRow({ title: "Model", id: mid, desc: P.fake ? "" : "Haiku is fast and cheap, and plenty for chat messages.", ctl: usSelect(mid, P.models, c.model, (v) => { c.models[c.p] = v; save(); }) }));
  else {
    const inp = mkEl("input", { id: mid, class: "us-input", value: c.model, placeholder: "model id", autocomplete: "off", spellcheck: "false" });
    inp.onchange = () => { const v = inp.value.trim(); if (v && !/^[\w.:/@+-]{1,120}$/.test(v)) { toast("That isn't a model id"); return; } c.models[c.p] = v; aiSave(c); };
    el.append(usRow({ title: "Model", id: mid, desc: `The exact model id your ${P.label.replace(/ \(.*/, "")} account offers.`, ctl: inp }));
  }
  el.append(usHr(), usH("Plugins that may use it"));
  const users = Object.values(plReg().list).filter((rec) => Array.isArray(rec.granted) && rec.granted.includes("ai:generate"));
  for (const rec of users) el.append(usRow({ title: (rec.manifest && rec.manifest.name) || rec.id, desc: rec.on ? "On" : "Off (Settings → Plugins)", ctl: usBtn("Permissions…", () => plPermsFlow(rec.id)) }));
  if (!users.length) el.append(usP("None yet. The AI helper plugin writes drafts for you (the ✨ button, /ai) and summarizes what you missed (Catch up)."),
    mkEl("div", { class: "us-btns" }, mkEl("button", { type: "button", class: "primary", ico: "search", text: "Browse plugins", onclick: () => plGallery() })));
  el.append(usP("Plugins can only use the key where the channel allows the AI helper (Channel settings → AI, off by default; in DMs and groups the ⋯ menu), never in user-only channels, and never as a server plugin."));
}
if (DEMO) window.hiveAi = { aiConf, aiSave, aiGenerate, aiStatusText, aiHelperWhyAt, plAiStatus, AI_RATE, AI_MAX_IN, AI_MOVED, aiMovedNote }; // test handle
