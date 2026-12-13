import { store } from "./helpers.js";

// ---------- state ----------
export const S = {
  name: store.get("hive-name") || "",
  servers: new Map(),          // id -> server
  order: [],                   // server ids in rail order
  current: null,               // server id
  swReg: null,
  compose: null,               // {mode: "reply"|"edit", id, n, t}
  installPrompt: null,
  attach: [],                  // files waiting in the composer: {file, name, type, size, url, w, h}
  marker: null,                // {chId, at}: where the "new messages" line goes
  sound: store.get("hive-sound") !== "0",
  theme: store.get("hive-theme") || "system",
  emoji: store.get("hive-emoji") || "native",   // native | apple | twitter
  emojiMine: store.get("hive-emoji-mode") === "mine", // true: ignore each sender's style, use S.emoji everywhere
};
