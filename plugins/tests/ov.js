// A probe for the ui:overlay / activity:read tests in plugins/tests/run.js (runOverlay). Never shipped.
// The runner posts {ev: "t", d: {tag, what, j}} on the frame's port (Hive's end, demo tests only) and the probe reports
// "O|<tag>|<json>" through log. It draws only what the runner gave it ("next"), and only when Hive ticks.
(() => {
  "use strict";
  if (hive.surface !== "background") return;
  const R = (tag, v) => hive.call("log", { level: "info", text: "O|" + tag + "|" + JSON.stringify(v === undefined ? null : v) }).catch(() => {});
  const rpc = async (m, a) => { try { return { ok: true, v: await hive.call(m, a) }; } catch (e) { return { ok: false, code: e.code || String(e) }; } };
  const seen = { overlay: [], ticks: 0, input: [], menu: [], activity: [], draws: [], asked: null }; // asked: what Hive said to the runner's own drawing
  let answer = null;
  hive.on("overlay", (d) => seen.overlay.push(d));
  hive.on("overlay.input", (d) => seen.input.push(d));
  hive.on("overlay.menu", (d) => seen.menu.push(d));
  hive.on("activity", (d) => seen.activity.push(d));
  hive.on("overlay.tick", async () => {
    seen.ticks++;
    const mine = answer, a = mine || {};
    answer = null;
    const said = await rpc("ui.overlay.draw", a);
    seen.draws.push(said);
    if (mine) seen.asked = said; // (a tab that is drawing ticks on: the frames after it are fine again)
  });
  const png = async (w, h) => {
    const c = new OffscreenCanvas(w, h), g = c.getContext("2d");
    g.fillStyle = "#e3a92b"; g.fillRect(0, 0, w, h);
    const b = await c.convertToBlob({ type: "image/png" });
    return new Promise((res) => { const f = new FileReader(); f.onload = () => res(f.result); f.readAsDataURL(b); });
  };
  hive.on("t", async (d) => {
    const { tag, what, j = {} } = d || {};
    if (what === "call") return R(tag, await rpc(j.m, j.a));
    if (what === "next") { answer = j; seen.asked = null; return R(tag, true); }
    if (what === "seen") { // compact: a log line is at most 2,000 characters
      const tail = (a, n) => a.slice(-n);
      return R(tag, { ticks: seen.ticks, drawsN: seen.draws.length, draw: seen.draws[seen.draws.length - 1] || null, asked: seen.asked, overlay: tail(seen.overlay, 3).map((o) => ({ shown: o.shown, why: o.why })),
        input: tail(seen.input, 4), menu: tail(seen.menu, 4), activity: tail(seen.activity, 24) });
    }
    if (what === "clear") { for (const k of ["overlay", "input", "menu", "activity", "draws"]) seen[k] = []; seen.asked = null; return R(tag, true); }
    if (what === "png") return R(tag, await rpc("ui.overlay.sheet", { id: j.id, png: await png(j.w, j.h) }));
  });
  R("ready", hive.permissions);
})();
