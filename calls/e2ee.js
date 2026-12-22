// The worker that encrypts and decrypts a call's sound and video (src/calls/room.js starts it).
//
// LiveKit's worker (livekit-e2ee.js) does the work: AES-256-GCM on every frame, with the keys the app gives it. But it
// lets a track through as it is when the page says that track isn't encrypted, and what the page says comes from the
// call server: a server that lies could play its own sound to people as if someone in the call had said it. So this
// runs first and holds every message to one rule: everything is encrypted. A frame that wasn't sealed with the key its
// sender gave me never gets past here, and my own frames wait until there is a key.
"use strict";
addEventListener("message", (e) => {
  const m = e.data, d = m && m.data;
  if (!m || !d) return;
  // "stop encrypting", and the server's marker for frames it may put in itself: never passed on
  if ((m.kind === "enable" && d.enabled !== true) || m.kind === "setSifTrailer") { e.stopImmediatePropagation(); return; }
  if (m.kind === "decode" || m.kind === "updateCodec" || m.kind === "setEncrypted") d.encrypted = true;
});
// the other way a track arrives (RTCRtpScriptTransform): its options say whether it is encrypted
addEventListener("rtctransform", (e) => {
  const o = e.transformer.options;
  if (o && o.kind === "decode") o.encrypted = true;
  if (!o || (o.kind === "decode" && e.transformer.options.encrypted !== true)) e.stopImmediatePropagation(); // (a browser that hands out copies: no sound rather than an unchecked one)
});
importScripts("livekit-e2ee.js");
