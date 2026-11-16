// A probe for the ai:generate / ui:banner tests in plugins/tests/run.js (runAi). Never shipped.
// The runner drives it with its command: "/<its id without dashes> <tag> <what> [json]", and it reports "A|<tag>|<json>" through log.
(() => {
  "use strict";
  if (hive.surface !== "background") return;
  const R = (tag, v) => hive.call("log", { level: "info", text: "A|" + tag + "|" + JSON.stringify(v === undefined ? null : v) }).catch(() => {});
  const rpc = async (m, a) => { try { return { ok: true, v: await hive.call(m, a) }; } catch (e) { return { ok: false, code: e.code || String(e), msg: e.message }; } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const chunks = [];
  hive.on("ai.chunk", (d) => chunks.push(d));
  hive.on("banner", (b) => R("banner-ev", b));
  hive.on("ai", (d) => R("ai-ev", d));
  const NAME = hive.plugin.id.replace(/[^a-z0-9]/g, "").slice(0, 16); // ai-probe → aiprobe, ai-noperm → ainoperm
  hive.commands.register({ name: NAME, args: [{ name: "what", rest: true }] }).then(() => R("ready", true), (e) => R("ready", e.code));
  hive.on("command", async (c) => {
    hive.commands.reply({ token: c.token, done: true }).catch(() => {});
    const m = /^(\S+)\s+(\S+)\s*(.*)$/s.exec(String(c.args || ""));
    if (!m) return;
    const [, tag, what, rest] = m;
    const j = rest ? JSON.parse(rest) : {};
    if (what === "call") return R(tag, await rpc(j.m, j.a));
    if (what === "gen") { chunks.length = 0; const x = await rpc("ai.generate", j); x.chunks = chunks.length; x.last = chunks[chunks.length - 1] || null; return R(tag, x); }
    if (what === "busy") { const a = rpc("ai.generate", { prompt: "one", job: "a" }); await wait(60); const b = await rpc("ai.generate", { prompt: "two", job: "b" }); return R(tag, { b, a: await a }); }
    if (what === "stop") { const a = rpc("ai.generate", { prompt: "x", job: "s" }); await wait(150); const s = await rpc("ai.stop", { job: "s" }); return R(tag, { s, a: await a }); }
    if (what === "bg") { R(tag + "-started", true); return R(tag, await rpc("ai.generate", j)); } // the runner switches channels meanwhile
    if (what === "geninsert") { const g = await rpc("ai.generate", { prompt: "draft" }); return R(tag, { g, ins: await rpc("composer.insert", { text: g.ok ? g.v.text : "x" }) }); }
    if (what === "sizes") { // big arguments are made here (a command's text is cut at 2,000 characters)
      const big = (n) => "y".repeat(n), out = [];
      for (const a of [{ prompt: big(j.max + 1) }, { system: big(8000), prompt: big(j.max - 7000) }]) { const x = await rpc("ai.generate", a); out.push(x.ok ? "ok" : x.code); }
      return R(tag, out);
    }
    if (what === "rate") { const out = []; for (let i = 0; i < 8; i++) { const x = await rpc("ai.generate", { prompt: "r" + i }); out.push(x.ok ? "ok" : x.code); } return R(tag, out); }
  });
})();
