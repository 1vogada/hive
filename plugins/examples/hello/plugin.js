// Hello counter: the example from PLUGINS.md. Open its panel from the 🧩 button in the channel header.
// It counts the messages that arrive in the channel you have open, and keeps the total with storage.
(() => {
  "use strict";
  if (hive.surface !== "panel") return; // all of it lives in the panel

  const h = document.createElement("h2");
  const p = document.createElement("p");
  h.style.cssText = "margin:16px;font-size:18px";
  p.style.cssText = "margin:0 16px;color:var(--hive-muted)";
  document.body.append(h, p);

  let total = 0;
  const draw = (ch) => {
    h.textContent = ch ? `Hello from ${ch.title}` : "Open a channel in Hive";
    p.textContent = `${total} new ${total === 1 ? "message" : "messages"} seen while this panel was open`;
  };

  hive.storage.get("total").then((v) => { total = Number(v) || 0; return hive.channel.current(); }).then(draw);
  hive.on("channel", draw);
  hive.on("message", ({ channel }) => {
    total++;
    hive.storage.set("total", total);
    draw(channel);
  });
})();
