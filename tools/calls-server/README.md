# The call server

What Hive's [calls](../../docs/calls.md) go through: a small Debian server with

- [LiveKit](https://github.com/livekit/livekit), which passes the encrypted sound and video on,
- `token.mjs`, which gives the app a ticket for one room (it knows a random-looking room number, nothing else),
- [Caddy](https://caddyserver.com), HTTPS in front of both.

It never holds a key to a call. It doesn't need to be trusted with what is said, only to keep running.

## Install

You need a server with Debian 12 or 13 and its own IPv4 address (2 cores and 2 GB are enough for a few calls), your SSH
key in its `/root/.ssh/authorized_keys`, and a name pointing at it: an A record like `calls.example.com`. At Cloudflare the
record must be **DNS only** (grey cloud): their proxy doesn't pass calls, and would see who calls.

```sh
scp install.sh token.mjs root@<server>:
ssh root@<server> ./install.sh calls.example.com https://hive.example.com
```

It updates the system, turns password login off, closes every port but SSH, HTTPS and the two for calls, keeps logs in
memory only, installs the three programs and checks that they answer. Then, in Hive:

- `config.js`: `callsUrl: "https://calls.example.com"`
- `index.html`, `connect-src`: add `https://calls.example.com wss://calls.example.com` (`node tools/check.mjs` compares them)

## Looking after it

- Debian and Caddy update themselves, with a restart at 04:30 when needed. LiveKit doesn't: change `VERSION` and the two
  checksums in `install.sh` (from the release's `checksums.txt`) and run it again.
- Ports: 22, 80, 443, 7881 (TCP) and 7882 (UDP). LiveKit's admin side can't be reached from outside.
- Is it running: `systemctl status hive-livekit hive-calls-token caddy`. LiveKit and the tickets write nothing at all; to
  see an error, `systemctl edit hive-livekit`, add `[Service]` and `StandardError=journal`, restart it, and take it out
  again after.
- The secret LiveKit and the tickets share is in `/etc/hive-calls/`, made on the server. Nobody needs it elsewhere. A new
  one: delete `/etc/hive-calls/secret` and run `install.sh` again.
- Moving to another machine: install there, point the A record at it.

## Tests

`node tools/calls-server/test.mjs` checks the tickets. `tools/bench/calls.mjs` makes real calls against a LiveKit on your
own machine: the `livekit-server` program from its releases page, or `go build ./cmd/server` in its source.
