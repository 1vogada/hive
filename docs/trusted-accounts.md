# Trusted accounts and Hive managers

Some limits keep one person from wrecking a Hive (thousands of huge uploads, endless notes). A **Hive manager** can lift most of them for people they trust:

- **Make yourself a manager** in the Supabase SQL editor (no app function can do it): `update public.hive_users set manager = true where username = 'your-username';` Reload Hive afterwards.
- **Trust someone**: click your picture at the bottom left → **Account** → **Trusted accounts**, or Settings → My Account → **Trusted accounts** (managers only). It lists the accounts that have it; type the start of a username to find another, then **Trust**, or **Take away** (that asks first). Every change is logged in `hive_trust_log`. Managers are always trusted.
- **What trusted accounts get** (all enforced by the database, `setup-trusted.sql`; nothing is unlimited):

  | | normal | trusted |
  |---|---|---|
  | file size (messages, notes, forwards) | 10 MB | 50 MB |
  | files over 10 MB | none | 60 an hour, 400 a day, 2 GB a day (tickets not used yet count as 50 MB each) |
  | saved settings | 20 keys × 256 KB | 60 keys × 1 MB |
  | notes to self | 10 000, 60 a minute, 25 MB in all | 100 000, 300 a minute, 100 MB in all |
  | username lookups | 30 per 10 min, 200 a day | 150 per 10 min, 1000 a day |

- **How big files stay safe**: they go to a second bucket, `hive-big`, where the public key can only add a file whose name starts with a one-time ticket from `hive_big_ticket` (trusted accounts only, one file, 30 minutes), and only as a harmless content type (the app always uploads `application/octet-stream`). The 25 MB / 100 MB of notes and the per-address limits come from `setup-hardening-2.sql`. The normal `hive` bucket keeps its 10 MB limit. Big files are encrypted like any other file. The 50 MB cap is the Supabase Free plan's most; on Pro you can raise `file_size_limit` of `hive-big`.
- **Not changed**: message flood limits (60 rows in 10 s per channel and server) and message length. Messages are end-to-end encrypted and carry no account, so the server can't tell who sent them.
