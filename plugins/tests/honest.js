// (A copy of the Dice plugin 1.1.0 from hive-plugins, used by run.js as the honest plugin.) Dice and word count: a small useful plugin, and an example of the command and menu extension points.
//   /roll [dice]           a command (ui:command): /roll, /roll d20, /roll 2d6+3, /roll 4d6. Hive rolls (crypto RNG)
//                          and posts one dice message everyone sees the same, with a short tumble when it arrives.
//   message box 🧩 → "Roll a d20" / "Roll 2d6": puts "/roll d20" in the box (you still press Send). Without
//                          ui:command (an older permission set) they put a plain-text roll in the box, as before.
//   a message's menu → "Count words": a notice with the count
// Needs: ui:command, ui:composer, ui:message. Reads nothing by itself: it only gets what you type or click.
(() => {
  "use strict";
  if (hive.surface !== "background") return; // commands and menu entries belong to the background frame

  const cmds = hive.has("ui:command");
  const roll = (sides) => {
    const b = new Uint32Array(1), lim = Math.floor(2 ** 32 / sides) * sides;
    do crypto.getRandomValues(b); while (b[0] >= lim);
    return 1 + (b[0] % sides);
  };

  if (cmds) {
    hive.commands.register({
      name: "roll",
      description: "Roll dice for everyone to see",
      args: [{ name: "dice", type: "dice", options: ["d20", "d6", "2d6", "d4", "d8", "d10", "d12", "d100", "4d6", "2d6+3", "d20+5"] }],
    }).catch((e) => hive.log("couldn't add /roll:", e.code));
  }
  hive.ui.addAction({ id: "d20", where: "composer", label: "Roll a d20", icon: "🎲" });
  hive.ui.addAction({ id: "2d6", where: "composer", label: "Roll 2d6", icon: "🎲" });
  hive.ui.addAction({ id: "words", where: "message", label: "Count words", icon: "🔢" });

  // /roll 2d6+3: Hive makes the roll and posts it (the plugin only says which dice)
  hive.on("command", (c) => {
    if (c.name !== "roll") return;
    const spec = String(c.args || "").trim() || "d20";
    hive.commands.reply({ token: c.token, dice: spec.slice(0, 16) })
      .catch((e) => hive.commands.reply({ token: c.token, notice: e.code === "bad_args" ? `"${spec.slice(0, 40)}" isn't a roll: try d20, 2d6 or 2d6+3` : `Couldn't roll (${e.code})` }).catch(() => {}));
  });

  hive.on("action", (a) => {
    if (a.id === "d20" || a.id === "2d6") {
      if (cmds) {
        if (((a.composer && a.composer.text) || "").trim()) return hive.ui.toast(`Send or clear your message first, then roll (or type /roll ${a.id})`).catch(() => {});
        hive.composer.insert(`/roll ${a.id}`).catch(() => {});
      } else if (a.id === "d20") hive.composer.insert(`🎲 d20: ${roll(20)}`).catch(() => {});
      else { const x = roll(6), y = roll(6); hive.composer.insert(`🎲 2d6: ${x} + ${y} = ${x + y}`).catch(() => {}); }
    } else if (a.id === "words" && a.message) {
      const t = a.message.text || "";
      const words = t.trim() ? t.trim().split(/\s+/).length : 0;
      hive.ui.toast(`${words} ${words === 1 ? "word" : "words"}, ${[...t].length} characters`).catch(() => {});
    }
  });
})();
