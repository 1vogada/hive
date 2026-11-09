// Dice and word count: the smallest useful plugin, and an example of the two menu extension points.
//   message box 🧩 → "Roll a d20" / "Roll 2d6": puts the roll in the box (you still press Send)
//   a message's menu → "Count words": a notice with the count
// Needs: ui:composer, ui:message. Reads nothing by itself: it only gets what you click.
(() => {
  "use strict";
  if (hive.surface !== "background") return; // menu entries belong to the background frame

  const roll = (sides) => {
    const b = new Uint32Array(1);
    crypto.getRandomValues(b);
    return 1 + (b[0] % sides);
  };

  hive.ui.addAction({ id: "d20", where: "composer", label: "Roll a d20", icon: "🎲" });
  hive.ui.addAction({ id: "2d6", where: "composer", label: "Roll 2d6", icon: "🎲" });
  hive.ui.addAction({ id: "words", where: "message", label: "Count words", icon: "🔢" });

  hive.on("action", (a) => {
    if (a.id === "d20") hive.composer.insert(`🎲 d20: ${roll(20)}`).catch(() => {});
    else if (a.id === "2d6") {
      const x = roll(6), y = roll(6);
      hive.composer.insert(`🎲 2d6: ${x} + ${y} = ${x + y}`).catch(() => {});
    } else if (a.id === "words" && a.message) {
      const t = a.message.text || "";
      const words = t.trim() ? t.trim().split(/\s+/).length : 0;
      hive.ui.toast(`${words} ${words === 1 ? "word" : "words"}, ${[...t].length} characters`).catch(() => {});
    }
  });
})();
