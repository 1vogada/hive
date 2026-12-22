# calls/

What the browser loads for a voice or video call, only when someone joins one (src/calls/). On Hive's own origin, so
nothing here comes from a CDN.

| File | What |
|---|---|
| `livekit-client.js` | [livekit-client](https://www.npmjs.com/package/livekit-client) 2.26.3, `dist/livekit-client.umd.js` as published, without its source map line |
| `livekit-e2ee.js` | the same package's `dist/livekit-client.e2ee.worker.js`: encrypts and decrypts every frame in a worker |
| `livekit-LICENSE.txt` | their licence (Apache 2.0). It covers these two files only, not Hive (LICENSE) |
| `e2ee.js` | Hive's own: the worker the app starts. It loads `livekit-e2ee.js` and takes away every way to switch encryption off |

To update: `npm pack livekit-client@<version>`, copy the two files, delete their last `//# sourceMappingURL` line, change
the version here, read what changed in `src/e2ee/` (the messages `e2ee.js` watches), run `node tools/calls-server/test.mjs`.
