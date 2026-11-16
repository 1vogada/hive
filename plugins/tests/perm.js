// A probe for the permission tests in plugins/tests/run.js (runPerms). Never shipped.
// The runner posts {probe: true, tag, what, ...} straight onto a frame's port (as a "post" event); the probe answers
// "Q|<surface>|<tag>|<json>" through log. It also reports every "permissions" event Hive sends it.
(() => {
  "use strict";
  const R = (tag, v) => hive.call("log", { level: "info", text: "Q|" + hive.surface + "|" + tag + "|" + JSON.stringify(v === undefined ? null : v) }).catch(() => {});
  const rpc = async (m, a) => {
    try { return { ok: true, v: await hive.call(m, a) }; }
    catch (e) { return { ok: false, code: e.code || String(e), perm: e.permission || null, state: e.state || null, msg: e.message }; }
  };
  hive.on("permissions", (d) => R("perm-ev", { granted: d.granted, list: [...hive.permissions] }));
  hive.on("post", async ({ data }) => {
    if (!data || data.probe !== true) return;
    const { tag, what } = data;
    if (what === "call") return R(tag, await rpc(data.m, data.a));
    if (what === "query") return R(tag, await rpc("permissions.query", { name: data.name }));
    if (what === "request") return R(tag, await rpc("permissions.request", data.reason != null ? { name: data.name, reason: data.reason } : { name: data.name }));
    if (what === "helper") { // the runtime's helpers: hive.permissions.query / .request
      try { R(tag, { ok: true, q: await hive.permissions.query(data.name), r: data.ask ? await hive.permissions.request(data.name, { reason: "helper" }) : null }); }
      catch (e) { R(tag, { ok: false, code: e.code }); }
      return;
    }
    if (what === "has") return R(tag, { has: hive.has(data.name), list: [...hive.permissions], fns: typeof hive.permissions.query + "," + typeof hive.permissions.request });
  });
  R("ready", { list: [...hive.permissions] });
})();
