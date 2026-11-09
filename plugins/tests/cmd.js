// A command probe, for plugins/tests/run.js only (never shipped in Hive's plugin list). It tries the command RPC
// (commands.register / unregister / reply) the right and the wrong way and reports through "log" ("C|what|json").
// Its own command is named after its id (cmd-one → "cmdonecmd"); every instance also tries the shared name "sharedcmd".
(async () => {
  "use strict";
  if (hive.surface !== "background") return;
  const L = (k, v) => hive.call("log", { level: "info", text: "C|" + k + "|" + JSON.stringify(v === undefined ? null : v).slice(0, 1500) }).catch(() => {});
  const rpc = async (m, a) => { try { return { ok: true, v: await hive.call(m, a) }; } catch (e) { return { ok: false, code: e.code || String(e) }; } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const name = (hive.plugin.id.replace(/[^a-z]/g, "") + "cmd").slice(0, 16);
  const ARGS = [{ name: "dice", type: "dice", options: ["d6", "2d6"] }];
  hive.on("command", async (c) => {
    L("got", { name: c.name, args: c.args, token: typeof c.token === "string" && c.token.length > 8 });
    const a = String(c.args || "").trim();
    if (a === "slow") await wait(1500); // the runner switches servers meanwhile
    let r;
    if (a === "notice") r = await rpc("commands.reply", { token: c.token, notice: "noticed <b id=plinj3>x</b>" });
    else if (a === "bad") r = await rpc("commands.reply", { token: c.token, dice: "2x6" });
    else if (a === "both") r = await rpc("commands.reply", { token: c.token, dice: "d6", notice: "x" });
    else r = await rpc("commands.reply", { token: c.token, dice: a === "slow" ? "d4" : a || "d6" });
    L("reply", { args: a, r });
    // a second answer: refused after one that went through; a failed one doesn't use the command up (it may answer again)
    L("again", { args: a, r: await rpc("commands.reply", a === "bad" || a === "both" ? { token: c.token, notice: "try d20, 2d6 or 2d6+3" } : { token: c.token, dice: "d6" }) });
  });
  L("reg", await rpc("commands.register", { name, description: "test command", args: ARGS }));
  L("shared", await rpc("commands.register", { name: "sharedcmd" }));
  L("shadow", [await rpc("commands.register", { name: "clear" }), await rpc("commands.register", { name: "me" }), await rpc("commands.register", { name: "issue" }), await rpc("commands.register", { name: "help" })]);
  L("badname", [await rpc("commands.register", { name: "Bad Name" }), await rpc("commands.register", { name: "__proto__" }), await rpc("commands.register", { name: "x" })]);
  L("badargs", [
    await rpc("commands.register", { name: name.slice(0, 14) + "x", args: [{ name: "a", type: "eval" }] }),
    await rpc("commands.register", { name: name.slice(0, 14) + "y", args: [{ name: "a", rest: true }, { name: "b" }] }),
    await rpc("commands.register", { name: name.slice(0, 14) + "z", args: [{ name: "a", options: ["has space"] }] }),
    await rpc("commands.register", { name: name.slice(0, 14) + "w", args: [{ name: "a", pattern: "(a+)+$" }] }),
  ]);
  L("fake", await rpc("commands.reply", { token: "x".repeat(16), dice: "d6" }));
  const many = [];
  for (let i = 0; i < 6; i++) many.push(await rpc("commands.register", { name: "m" + i + name.slice(0, 8) }));
  L("many", many.map((x) => (x.ok ? "ok" : x.code)));
  for (let i = 0; i < 6; i++) await rpc("commands.unregister", { name: "m" + i + name.slice(0, 8) });
  const flood = []; // 25: past its 20 (re)registrations a minute, still under the 80-call burst that would stop it
  for (let i = 0; i < 25; i++) flood.push(await rpc("commands.register", { name, description: "test command", args: ARGS }));
  L("flood", flood.map((x) => (x.ok ? "ok" : x.code)));
  L("ready", true);
})();
