// A probe plugin, for plugins/tests/run.js only (never shipped in Hive's plugin list). Installed both as a user
// plugin and as a server plugin under the same id, it reports what it was given and what it sees through the
// "log" method ("P|what|json"), so the runner can check the two scopes are kept apart.
(async () => {
  "use strict";
  if (hive.surface !== "background") return;
  const L = (k, v) => hive.call("log", { level: "info", text: "P|" + k + "|" + JSON.stringify(v === undefined ? null : v).slice(0, 1500) }).catch(() => {});
  const rpc = async (m, a) => { try { return { ok: true, v: await hive.call(m, a) }; } catch (e) { return { ok: false, code: e.code || String(e) }; } };
  hive.on("message", (d) => L("event", { server: d.channel.server, kind: d.channel.kind, text: d.message.text }));
  hive.on("channel", (c) => L("chan", c ? c.server : null));
  L("init", { scope: hive.plugin.scope, perms: hive.permissions });
  const ch = await rpc("channel.current");
  L("channel", ch.ok && ch.v ? { server: ch.v.server, title: ch.v.title, id: ch.v.id } : ch);
  L("online", await rpc("presence.online"));
  L("stored", await rpc("storage.get", { key: "who" }));
  await rpc("storage.set", { key: "who", value: hive.plugin.scope + ":" + (ch.ok && ch.v ? ch.v.server : "-") });
  L("send", await rpc("messages.send", { text: "probe: this must never be sent without asking" }));
  L("ready", true);
})();
