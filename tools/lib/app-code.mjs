// The app's own code for the Node tests (mcp/test.mjs, tools/demo-users.test.mjs), not re-implemented: slices of app.js
// (built from src/), run as one function with src/shared/'s names in scope, as they are in app.js. src/shared/ itself is
// imported as it is: those modules run in Node (the MCP server imports them too).
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildApp } from "../build.mjs";
import { sharedFiles } from "../check-mcp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// every export of src/shared/, by name
export const SHARED = {};
for (const f of sharedFiles()) Object.assign(SHARED, await import(pathToFileURL(join(root, f)).href));

// between(from, to): app.js's text from `from` up to the next `to`; throws when either is gone
export function appSlicer(src = buildApp()) {
  return (from, to) => {
    const a = src.indexOf(from), b = src.indexOf(to, a + 1);
    if (a < 0 || b < 0) throw new Error("app.js changed: can't find " + from);
    return src.slice(a, b);
  };
}

// parts (slices of app.js and lines of test code) as one function's body with src/shared/'s names in scope; returns the
// value of the expression `ret`. A part that declares a shared name again is a SyntaxError: take that name from SHARED.
export const appFn = (parts, ret) => new Function(...Object.keys(SHARED), [...parts, "return " + ret + ";"].join("\n"))(...Object.values(SHARED));

// the app's crypto, signatures, files, protected servers' keys and invites, dice and anonymous poll keys
export function loadAppFunctions() {
  const between = appSlicer();
  return appFn([
    // the app keeps its identity in localStorage; here it lives in memory only
    "const store = { json: (k, d = null) => d, get: () => null, set() {}, del() {} };",
    // encryptFile / decryptFile know protected servers' key versions and private channels' keys; the test servers are legacy ones (version 0)
    "const gated = () => false, curEpoch = () => 0, epochKey = async (s) => s.key, chanLayer = () => null, ckKey = async () => null, ckVerKey = async () => null;",
    between("function b64u(bytes)", "const rand ="),
    between("const rand =", "// ?demo="),
    between("function secretFrom(text)", "async function copy("),
    between("async function deriveServer(secret)", "// ---------- identity and signatures"),
    // identity and signatures: canon, signEvent, verifyRow / verifyEvent, uidOf, CLOCK, loadIdentity, anonVoteKey
    between("// ---------- identity and signatures", "// ---------- transport"),
    between("function cleanFiles(list, plain, serverId)", "const fileCache"),
    between("const VOICE_MAX = 300", "function voiceFile(s, f)"), // voice messages: cleanVoice / voiceKeep (cleanFiles' hook)
    between("const VMSG_MAX = 60", "// ---- the button and the window"), // video messages: cleanVmsg / vmsgKeep (the same hook)
    // protected servers: key layers, write tokens, key wraps, invites and lobbies, key commitments
    between("const skidOf = ", "// a key from an authorized key event"),
    between("async function writeToken(s, e)", "// seal obj for a row"),
    between("// --- wrapping keys to people", "// What a key event gives me."),
    between("async function inviteKeys(raw)", "const inviteLink ="),
    between("function inviteFrom(text)", "// exp: seconds"),
    between("const kidOf = ", "async function ckKey("),
    between("// ---------- dice ----------", "const DICE = {"), // /roll: diceParse, diceRoll, diceText, cleanDice
  ], "{ b64u, unb64u, hex, secretFrom, deriveServer, seal, unseal, plainUnzip, deflateRaw, cleanFiles, encryptFile, canon, signEvent, verifyRow, verifyEvent,"
    + " uidOf, CLOCK, ID, loadIdentity, ECDSA, presenceSigOk, sha256hex, hkdfHex, aesKey, skidOf, kidOf, writeToken, layerOf, makeWraps, unwrapFrom,"
    + " inviteKeys, lobbyKeys, inviteFrom, diceParse, diceRoll, diceText, cleanDice, anonVoteKey }");
}
