# Moving Hive to hive.kiripad.dev

**Why:** on `https://1vogada.github.io/hive/`, Hive shares its origin (and so its browser storage: identity keys,
server secrets, account vault key) with every other GitHub Pages site of 1vogada (the blog, apiTest, airdrums,
gridburst, …). Any script on any of them could read it. On `https://hive.kiripad.dev` Hive is its own origin.

**About `.dev`:** every `.dev` name is on the browsers' HSTS preload list, so browsers only ever open it over HTTPS.
Nothing to do for that, but `https://hive.kiripad.dev` won't open at all until GitHub has issued its certificate
(step 7); a browser error before then is expected.

**Why a subdomain:** `kiripad.dev` itself stays free for other projects. Every subdomain is a separate origin, so a
future `blog.kiripad.dev` can't read `hive.kiripad.dev`'s storage either. Never put another site on `hive.kiripad.dev`.

**What changes in the repo (this PR):**

- `.github/workflows/pages.yml` ("Deploy Hive") builds the site: Hive plus the `1vogada/hive-plugins` repo copied
  into `/hive-plugins/`. The plugin source has to be on Hive's own origin (`plSourceCheck` in app.js), and
  `1vogada.github.io/hive-plugins/` won't be once Hive moves. Plugin changes now go live when this workflow runs
  (every push to Hive's main, or by hand: Actions → Deploy Hive → Run workflow).
- `tools/deploy.mjs` follows that workflow run and checks `https://hive.kiripad.dev/`.
- The MCP server's default invite page is `https://hive.kiripad.dev/`.
- No `CNAME` file: with an Actions deploy GitHub ignores it, and the domain is set in Settings → Pages.

**What doesn't change:** Supabase. Hive doesn't use Supabase Auth (accounts are its own database functions), so
there's no Site URL or redirect list to update, and the database allows any origin. The page's CSP uses `'self'`, so
it follows the new origin by itself. Old links (`1vogada.github.io/hive/#…`) keep working: GitHub redirects them to
the new domain, and the browser keeps the `#…` part.

## Steps for Ivo, in this order

1. ~~**Buy `kiripad.dev`** at Cloudflare~~ (done 23 Nov 2026).
2. **DNS** (Cloudflare → kiripad.dev → DNS → Records → Add record):
   Type `CNAME`, Name `hive`, Target `1vogada.github.io`, Proxy status **DNS only** (grey cloud). Save.
3. **Protect the domain on GitHub** (stops anyone else's Pages site from claiming it):
   github.com → your avatar → Settings → Pages → Add a domain → `kiripad.dev`. GitHub shows a TXT record; add it in
   Cloudflare DNS exactly as shown, then click Verify.
4. **Token for the plugins repo:** github.com → Settings → Developer settings → Fine-grained tokens → Generate new
   token. Name `hive-pages-plugins`, Expiration: No expiration (or the longest offered), Repository access: Only
   select repositories → `1vogada/hive-plugins`, Permissions → Contents: **Read-only**. Copy the token.
   Then github.com/1vogada/hive → Settings → Secrets and variables → Actions → New repository secret:
   Name `HIVE_PLUGINS_TOKEN`, paste the token.
5. **Tell everyone using Hive to sign in to a Hive account** (Settings → Account) before step 7. Identity and server
   list live in the browser for the old address; an account brings them back on the new one. Anyone without an
   account starts fresh there (they can still be invited again).
6. **Switch the deploy:** github.com/1vogada/hive → Settings → Pages → Build and deployment → Source:
   **GitHub Actions**. Then merge this PR. The "Deploy Hive" run should go green; Hive still works on the old address.
7. **Point Hive at the domain:** Settings → Pages → Custom domain: `hive.kiripad.dev` → Save. Wait for the DNS
   check to pass (minutes; the certificate can take up to an hour), then tick **Enforce HTTPS**. Until the
   certificate is there, `hive.kiripad.dev` shows a browser error (`.dev` is HTTPS-only), and the old address
   already redirects to it, so do this step when you have the hour.
8. **Check:** open `https://hive.kiripad.dev/`, sign in, and in Settings → Plugins click Check for updates (it should
   list the plugins). `https://1vogada.github.io/hive/` should redirect there.

## After the move

- Installed apps (PWA) from the old address open the browser instead; remove them and install from the new address.
- The old address's browser data stays on each device until cleared. On your own devices: browser settings → site
  data → `1vogada.github.io` → delete.
- The separate Pages site of `hive-plugins` is no longer used by Hive and can be switched off (hive-plugins →
  Settings → Pages → Unpublish) once the new address works.
- Bots and MCP configs with old invite links keep working (the secret is in the `#…` part); new invites use the
  new address.
