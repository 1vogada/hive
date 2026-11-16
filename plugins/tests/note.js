// A probe for the ui:note / message entries with ai: true tests in plugins/tests/run.js (runNote). Never shipped.
// The runner drives it with its command: "/<its id without dashes> <tag> call {m, a}", and it reports "N|<tag>|<json>"
// through log; "N|action|..." for every action event, "N|note|..." for every note event.
(() => {
  "use strict";
  if (hive.surface !== "background") return;
  const R = (tag, v) => hive.call("log", { level: "info", text: "N|" + tag + "|" + JSON.stringify(v === undefined ? null : v) }).catch(() => {});
  const rpc = async (m, a) => { try { return { ok: true, v: await hive.call(m, a) }; } catch (e) { return { ok: false, code: e.code || String(e), msg: e.message }; } };
  hive.on("action", (a) => R("action", a));
  hive.on("note", (n) => R("note", n));
  const NAME = hive.plugin.id.replace(/[^a-z0-9]/g, "").slice(0, 16);
  (async () => {
    const acts = [];
    acts.push(await rpc("ui.addAction", { id: "tr", where: "message", label: "Probe translate", ai: true }));
    acts.push(await rpc("ui.addAction", { id: "plain", where: "message", label: "Probe plain" }));
    acts.push(await rpc("ui.addAction", { id: "bad", where: "composer", label: "x", ai: true }));
    await hive.commands.register({ name: NAME, args: [{ name: "what", rest: true }] }).catch(() => {});
    R("ready", acts.map((x) => (x.ok ? "ok" : x.code)));
  })();
  hive.on("command", async (c) => {
    hive.commands.reply({ token: c.token, done: true }).catch(() => {});
    const m = /^(\S+)\s+(\S+)\s*(.*)$/s.exec(String(c.args || ""));
    if (!m) return;
    const [, tag, what, rest] = m;
    const j = rest ? JSON.parse(rest) : {};
    if (what === "call") return R(tag, await rpc(j.m, j.a));
  });
})();
