# Voice messages

- **🎤 in the message box** (also in threads; it is there where you may attach files) starts at once. Your browser asks for the
  microphone the first time. The time and a line that moves with your voice show that it hears you; which microphone it takes is
  your browser's choice.
- **Stop**, then listen to it (**1×**, 1.5×, 2×) and **Send**. At most 5 minutes: it stops there by itself. A reply that is on goes
  along with it, and so does what you picked for your next message there with ⏰, ✨ and ⏱: the panel says so, and with ⏰ its
  button is **Schedule**.
- **The bin or Esc** throws it away, and the line at the bottom has **Undo** for some seconds. **Cancel**, while it goes up, leaves
  it in the chat, not sent, with **Send** and **Delete**.
- **It belongs to its chat**, like [everything you write](chat-box-settings.md#what-you-are-writing). Go to another channel while it
  records, or edit a message, and it stops: the microphone is never on without its panel in sight. What was recorded waits in
  its chat, and Hive says so. Two chats that change places ([⇄](split-view.md)) don't stop it. After a reload it is gone.
- Others see a small player. It loads and decrypts only when somebody presses play, never by itself, and one plays at a time.
- With the plugin **Voice transcripts** (Settings → Plugins) what is said can stand under it as text.
- It is an ordinary encrypted attachment (Opus or MP4, about 32 kbit/s). Its file entry also carries `voice: {d: seconds, w: its
  waveform}`, checked by `cleanVoice`. An app from before this shows an audio file.

In the chat beside there is no 🎤: swap the two.

Code: `src/features/voice.js`. Test: `tools/bench/flows/voice.mjs` (with the browser's own test microphone).
