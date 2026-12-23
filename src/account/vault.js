import { clean, enc } from "../shared/basics.js";
import { b64u, GUEST, hex, store, toast, unb64u, userKey } from "../core/helpers.js";
import { seal, unseal } from "../core/crypto.js";
import { adoptEcdh, ECDH, ECDSA, loadIdentity, uidOf } from "../core/identity.js";
import { S } from "../core/state.js";
import { account, accountRpc } from "./accounts.js";
import { serverSync } from "./server-list.js";
import { gifFavs } from "../features/gifs.js";
import { rosterSync } from "../server/rekey.js";
import { protRescan } from "../protected/wraps.js";
import { pnotesForget, pnoteSync } from "../people/private-notes.js";
import { myNickSync } from "../people/nicknames.js";
import { pushOff } from "../chat/push.js";
import { readSync } from "../chat/read-markers.js";
import { settingsSync } from "../settings/sync.js";
import { DM, normSocial, socialSync } from "../dm/friends.js";
import { dmkForget, dmkSync } from "../dm/turns.js";
import { dirPublish } from "../dm/friend-actions.js";
import { RESET, takeoverWipe } from "./resets.js";

// ---------- Your identity on every device: account keys and the vault ----------
// accountKeys(secret, salt): master = PBKDF2-SHA256(secret, salt, 600 000 rounds), then
//   auth  = HKDF(master, "hive/auth")  as 64 hex chars: what the database gets instead of the secret
//   vault = HKDF(master, "hive/vault") as an AES-GCM key: never leaves the browser
// password: salt "hive/v2/" + username; recovery code (normalized: no dashes or spaces, upper case):
// salt "hive/v2-rc/" + username. WebCrypto runs PBKDF2 off the main thread, so the page stays usable.
//
// The vault key VK (32 random bytes) encrypts what the account keeps for you. Account data:
//   vault    {v:1, id, pw:{iv,ct}, rc:{iv,ct}}  VK sealed with the password's and the recovery
//            code's vault key (AES-GCM, AAD "hive/vault/pw" / "hive/vault/rc", content {k: b64u(VK)});
//            id = b64u(sha256("hive/vault-id|" + VK))[:16], to notice a VK that was replaced
//   identity {v:1, vid, iv, ct}  {v:1, priv, pub} (my signing key as JWK), AAD "hive/identity/v1"
//   servers  {v:1, vid, iv, ct}  {v:1, list:[{id, secret, name, at}], gone:{id: ms}}, AAD "hive/servers/v1"
// vid = the vault id it was sealed under. VK is kept in this browser while signed in
// ("hive-vault-key", next to the identity and server secrets it protects), never in the account.
// Password change: VK sealed again under the new password (the code's wrap stays). Recovery: VK
// unsealed with the code, sealed again under the new password and a NEW code the browser makes.
const KDF_ROUNDS = 600000;
const CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 characters without 0/O/1/I: byte % 32 is unbiased
export function newRecoveryCode() { // XXXX-XXXX-XXXX-XXXX, 80 bits
  return [...crypto.getRandomValues(new Uint8Array(16))].map((x, i) => (i && i % 4 === 0 ? "-" : "") + CODE_ABC[x % 32]).join("");
}
export const normCode = (c) => String(c ?? "").replace(/[\s-]/g, "").toUpperCase();
async function accountKeys(secret, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const master = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: KDF_ROUNDS }, base, 256);
  const hk = await crypto.subtle.importKey("raw", master, "HKDF", false, ["deriveBits", "deriveKey"]);
  const info = (s) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(s) });
  return {
    auth: hex(await crypto.subtle.deriveBits(info("hive/auth"), hk, 256)),
    vault: await crypto.subtle.deriveKey(info("hive/vault"), hk, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
  };
}
export const pwKeys = (user, pw) => accountKeys(String(pw).normalize("NFC"), "hive/v2/" + user);
export const rcKeys = (user, code) => accountKeys(normCode(code), "hive/v2-rc/" + user);
async function vaultIdOf(raw) {
  const b = new Uint8Array([...enc.encode("hive/vault-id|"), ...raw]);
  return b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", b))).slice(0, 16);
}
// the vault record: VK sealed under the password's vault key and the code's (or a kept rc wrap)
export async function wrapVault(raw, pwVault, rcVault, rcWrap = null) {
  return { v: 1, id: await vaultIdOf(raw), pw: await seal(pwVault, "hive/vault/pw", { k: b64u(raw) }), rc: rcWrap || await seal(rcVault, "hive/vault/rc", { k: b64u(raw) }) };
}
// VK from a vault record with the password's ("pw") or the code's ("rc") vault key, or null
export async function unwrapVault(v, key, which) {
  if (!v || typeof v !== "object" || !v[which]) return null;
  try {
    const raw = unb64u((await unseal(key, "hive/vault/" + which, v[which].iv, v[which].ct)).k);
    return raw.length === 32 ? raw : null;
  } catch { return null; }
}
export const idVault = {
  raw: null, key: null, id: "",
  async open(raw) {
    this.key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    this.raw = raw; this.id = await vaultIdOf(raw);
    store.set("hive-vault-key", b64u(raw));
  },
  async restore() {
    const r = store.get("hive-vault-key");
    if (!r || !account.token) return this.close();
    try { await this.open(unb64u(r)); } catch (e) { console.error(e); this.close(); }
  },
  close(keep = false) { this.raw = this.key = null; this.id = ""; if (!keep) store.del("hive-vault-key"); }, // keep: the one in this browser is a newer sign-in's (account.clear)
  async seal(name, obj) { return { v: 1, vid: this.id, ...(await seal(this.key, "hive/" + name + "/v1", obj)) }; },
  // undefined: nothing there (or sealed under an older vault key); throws when it doesn't open
  async unseal(name, blob) {
    if (!blob || typeof blob !== "object" || blob.vid !== this.id || !this.key) return undefined;
    return unseal(this.key, "hive/" + name + "/v1", blob.iv, blob.ct);
  },
};

// keys this device used before it took over my account's identity (newest first, "hive-identity-prev"):
// rekeySync moves my roles from them to my current key, server by server
let prevIdsP = null;
export function prevIdentities() {
  if (!prevIdsP) prevIdsP = (async () => {
    const out = [];
    for (const p of store.json("hive-identity-prev", [])) {
      try {
        const priv = await crypto.subtle.importKey("jwk", p.priv, ECDSA, false, ["sign"]);
        const pub = await crypto.subtle.importKey("jwk", p.pub, ECDSA, true, ["verify"]);
        const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pub));
        out.push({ uid: await uidOf(raw), pk: b64u(raw), priv });
      } catch (e) { console.error(e); }
    }
    return out;
  })();
  return prevIdsP;
}
export const sameJwk = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y;
// this device uses the signed-in account's identity (identitySync tags it with acct): only then is what's on this
// device the account's. A device that still holds ANOTHER account's identity (they signed out, someone else signed
// in) syncs nothing of its own into this account: not its servers, read markers or private nicknames.
export const accOwnsDevice = () => { const id = store.json("hive-identity", null); return !!id && !!account.user && id.acct === account.user; };
// Another tab of this browser took the identity away that this tab runs with: everything was removed here, a backup was
// restored, or an account brought its own. What this tab still has in memory isn't this browser's any more (it may be
// another person's by now): it writes nothing more, and starts again. (A reset of all of Hive has its own notice: resets.js.)
addEventListener("storage", (e) => {
  if (GUEST || RESET.stopped || store.frozen || e.storageArea !== localStorage || e.key !== userKey("hive-identity") || !e.oldValue) return;
  const pub = (t) => { try { return JSON.parse(t).pub; } catch { return null; } };
  if (sameJwk(pub(e.oldValue), pub(e.newValue))) return; // the same one: only its second key, or whose account it is in
  store.frozen = true;
  if (e.newValue === null) try { sessionStorage.clear(); } catch {} // as in wipeDevice
  location.reload();
});
// After signing in (and on every start while signed in): the account's identity becomes this
// device's. None in the account yet: this device's is uploaded. A different one here: it's kept in
// hive-identity-prev (so its roles can move over with a rekey), the account's takes its place, the
// account's servers go into the saved list, and the page reloads. Resolves true when reloading.
export async function identitySync() {
  const token = account.token;
  if (!token || !idVault.key) return false;
  await loadIdentity();
  const local = store.json("hive-identity", null);
  const blob = await accountRpc("hive_get", { p_token: token, p_key: "identity" });
  const acc = await idVault.unseal("identity", blob);
  if (token !== account.token) return false;
  if (acc === undefined) {
    if (!local || !local.priv || !local.pub) return false;
    // this device's identity belongs to ANOTHER account (they signed out here): never upload their private key into
    // this one, where whoever has this account could sign as them
    if (local.acct && local.acct !== account.user) {
      toast("This device still holds " + clean(local.acct, 40) + "'s Hive identity, so it wasn't added to your account. To start fresh here: Settings → Devices & Data → Clear local data, then sign in.", { ms: 12000 });
      return false;
    }
    await accountRpc("hive_set", { p_token: token, p_key: "identity", p_value: await idVault.seal("identity", { v: 1, priv: local.priv, pub: local.pub, epriv: local.epriv, epub: local.epub }) });
    store.set("hive-identity", JSON.stringify({ ...local, acct: account.user })); // whose it is now, see below
    return false;
  }
  if (!acc || !acc.priv || !acc.pub) throw new Error("The identity saved in your account can't be read.");
  if (local && sameJwk(acc.pub, local.pub)) {
    if (local.acct !== account.user) store.set("hive-identity", JSON.stringify({ ...local, acct: account.user }));
    // the same identity: its ECDH key pair (protected servers) is the account's. An account identity
    // from before ECDH keys gets this device's; one that has a pair replaces this device's.
    if (!acc.epub && local.epub) await accountRpc("hive_set", { p_token: token, p_key: "identity", p_value: await idVault.seal("identity", { ...acc, epriv: local.epriv, epub: local.epub }) });
    else if (acc.epub && acc.epriv && !sameJwk(acc.epub, local.epub)) {
      await crypto.subtle.importKey("jwk", acc.epriv, ECDH, true, ["deriveBits"]); // throws on junk
      await adoptEcdh(acc.epriv, acc.epub);
      for (const s of S.servers.values()) { protRescan(s); rosterSync(s); } // keys wrapped to it, my roster entry
    }
    return false;
  }
  await crypto.subtle.importKey("jwk", acc.priv, ECDSA, true, ["sign"]); // throws on junk, before anything changes
  await crypto.subtle.importKey("jwk", acc.pub, ECDSA, true, ["verify"]);
  // a guest's automatic "Guest-1234" isn't a name the account's identity should take into its
  // servers (rosterSync posts nothing until a name is set)
  if (GUEST && /^Guest-\d{4}$/.test(store.get("hive-name") || "")) store.del("hive-name");
  const other = !!(local && local.acct && local.acct !== account.user); // ANOTHER account's identity is on this device
  // This device's identity becomes a previous one (its roles, and ownership, move to the account's
  // identity on the next start, see rekeySync) only when it was this device's own or this account's.
  // One that belongs to ANOTHER account (someone signed out here, then someone else signed in) is
  // just replaced: it stays in its own account, and nothing of theirs moves to the new person.
  // A guest that never joined anything has nothing to hand over: its throwaway identity is just dropped.
  if (local && local.priv && local.pub && (!local.acct || local.acct === account.user) && !(GUEST && !S.order.length)) {
    const prev = store.json("hive-identity-prev", []).filter((p) => p && !sameJwk(p.pub, local.pub) && !sameJwk(p.pub, acc.pub));
    prev.unshift({ at: Date.now(), priv: local.priv, pub: local.pub });
    store.set("hive-identity-prev", JSON.stringify(prev.slice(0, 5)));
  }
  // the account's ECDH pair comes along when it has one; otherwise the next start makes one, and the
  // sync after it puts it in the account
  const ecdh = acc.epriv && acc.epub ? { epriv: acc.epriv, epub: acc.epub } : {};
  // that other account's servers (with their invite secrets), friends, groups, nicknames, keys and the rest of what is
  // theirs go with their identity: never into this account, and never joined under its identity after the reload.
  // (Only another ACCOUNT's: a device identity that was nobody's merges into the account, as above.)
  // Theirs is gone before the new identity is in: a tab closed in between leaves nothing to mix up.
  if (other) {
    await settingsSync.load();
    if (token !== account.token) return false;
    S.order.length = 0;
    dmkForget();
    DM.social = normSocial(null); // a sync still waiting has nothing of theirs to merge
    await pushOff();
    takeoverWipe(); pnotesForget();
  }
  store.set("hive-identity", JSON.stringify({ v: 1, at: Date.now(), priv: acc.priv, pub: acc.pub, ...ecdh, acct: account.user }));
  await serverSync.sync({ join: false, device: !other }).catch((e) => console.error(e)); // the account's servers: joined after the reload
  await Promise.allSettled([gifFavs.flush(), settingsSync.flush()]);
  try { sessionStorage.setItem("hive-switched", "1"); } catch {}
  if (other) store.frozen = true; // nothing of theirs this tab still has in memory (a draft, their friends) is written back
  location.reload();
  return true;
}
// After a sign-in: identity first (it may reload the page), then the server list.
// afterSignIn.last: the latest run (a guest's "Keep it" waits for its upload before moving in)
export async function afterSignIn() {
  if (!account.token || !idVault.key || !S.serversLoaded) return;
  const run = (async () => {
    try {
      if (await identitySync()) return;
      await serverSync.sync();
      readSync.sync(); // read markers (in the background)
      myNickSync.sync(); // private nicknames (in the background)
      pnoteSync.sync(); // private notes
      if (DM.ready) { await socialSync.sync(); dmkSync(); dirPublish().catch((e) => console.error(e)); } // friends and DMs, the username directory
    } catch (e) { console.error(e); toast("Couldn't sync your identity and servers: " + e.message); }
  })();
  afterSignIn.last = run;
  return run;
}
