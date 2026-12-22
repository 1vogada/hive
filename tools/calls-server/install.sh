#!/usr/bin/env bash
# Turns a fresh Debian 12 or 13 server into a Hive call server: LiveKit (passes the encrypted sound and video on),
# the ticket service (token.mjs) and Caddy (HTTPS in front of both). Locks the server down first. README.md says more.
#
#   as root, from this folder:   ./install.sh calls.example.com https://hive.example.com [IPv4]
#
# calls.example.com must already point at this server (an A record, no proxy in between), or there is no certificate.
# Safe to run again: it writes the same files and keeps the secret. To update LiveKit: change VERSION and the two sums.
set -euo pipefail
umask 022

VERSION=1.14.1
SUM_amd64=29343c0fec9fd0ef87e68fd339eb7aae4b8c9c22217db7b5695bb0290f91eb54
SUM_arm64=b1c0e69aee187f43b31bf819abd269458a1d592cea10a6b2e7b839739740d21b

DOMAIN=${1:-} ORIGINS=${2:-} IP=${3:-}
HERE=$(cd "$(dirname "$0")" && pwd)
say() { printf '\n== %s\n' "$*"; }
die() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }
[[ $(id -u) = 0 ]] || die "run it as root"
[[ $DOMAIN =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || die "usage: ./install.sh calls.example.com https://hive.example.com [IPv4]"
[[ $ORIGINS =~ ^https://[a-z0-9.,:/-]+$ ]] || die "the second word is the address Hive is opened at, https://… (several: with commas)"
[[ -f $HERE/token.mjs ]] || die "token.mjs has to be next to this script"
# (in a subshell: that file sets VERSION too)
( . /etc/os-release; [[ ${ID:-} = debian && ${VERSION_ID:-0} -ge 12 ]] ) || die "made for Debian 12 or 13"
[[ -s /root/.ssh/authorized_keys ]] || die "no SSH key for root yet: this turns password login off, so you would lock yourself out"
[[ -n $IP ]] || IP=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
[[ $IP =~ ^[0-9.]+$ ]] || die "couldn't find this server's IPv4 address, give it as the third word"
case $(dpkg --print-architecture) in amd64) ARCH=amd64 SUM=$SUM_amd64;; arm64) ARCH=arm64 SUM=$SUM_arm64;; *) die "amd64 or arm64 only";; esac
export DEBIAN_FRONTEND=noninteractive

say "Updates, and from now on by themselves (restart at 04:30 when one needs it)"
apt-get update -q
apt-get -y -q -o Dpkg::Options::=--force-confold full-upgrade
apt-get -y -q install ca-certificates curl gnupg nodejs ufw unattended-upgrades
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy.gpg
echo "deb [signed-by=/usr/share/keyrings/caddy.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main" > /etc/apt/sources.list.d/caddy.list
apt-get update -q
apt-get -y -q install caddy
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
cat > /etc/apt/apt.conf.d/52hive-calls <<'EOF'
Unattended-Upgrade::Origins-Pattern:: "site=dl.cloudsmith.io";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
EOF

say "Login: only with an SSH key"
# (sshd takes the first value it reads, and files here are read in order: 00- wins over a provider's own file)
cat > /etc/ssh/sshd_config.d/00-hive-calls.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
AllowUsers root
MaxAuthTries 3
LoginGraceTime 20
X11Forwarding no
AllowAgentForwarding no
EOF
sshd -t
systemctl reload ssh

say "Firewall: SSH, HTTPS and the calls, nothing else"
ufw --force reset >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw limit 22/tcp >/dev/null        # SSH, at most 6 tries in 30 s per address
ufw allow 80/tcp >/dev/null        # only to get the certificate and send people to https
ufw allow 443/tcp >/dev/null
ufw allow 7881/tcp >/dev/null      # calls, where a network blocks UDP
ufw allow 7882/udp >/dev/null      # calls
ufw logging off >/dev/null         # it would write callers' addresses down
ufw --force enable >/dev/null

say "Logs: in memory only, a day at most"
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nStorage=volatile\nRuntimeMaxUse=50M\nMaxRetentionSec=1day\nForwardToSyslog=no\n' > /etc/systemd/journald.conf.d/hive-calls.conf
rm -rf /var/log/journal
systemctl restart systemd-journald
swapoff -a; sed -i '/\sswap\s/s/^[^#]/#&/' /etc/fstab # (nothing from memory lands on the disk)

say "LiveKit $VERSION"
if [[ $(/usr/local/bin/livekit-server --version 2>/dev/null) != *" $VERSION" ]]; then
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  curl -fsSL -o "$T/lk.tgz" "https://github.com/livekit/livekit/releases/download/v$VERSION/livekit_${VERSION}_linux_$ARCH.tar.gz"
  echo "$SUM  $T/lk.tgz" | sha256sum -c -
  tar -xzf "$T/lk.tgz" -C "$T" livekit-server
  install -m 755 "$T/livekit-server" /usr/local/bin/livekit-server
fi
id hivecalls >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin hivecalls
install -d -m 750 -o root -g hivecalls /etc/hive-calls
install -d -m 755 /opt/hive-calls
install -m 644 "$HERE/token.mjs" /opt/hive-calls/token.mjs
( umask 077; [[ -s /etc/hive-calls/secret ]] || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > /etc/hive-calls/secret )
SECRET=$(cat /etc/hive-calls/secret)
umask 027
cat > /etc/hive-calls/livekit.yaml <<EOF
port: 7880
bind_addresses: ["127.0.0.1"]
logging: {level: error, pion_level: error}
rtc:
  tcp_port: 7881
  udp_port: 7882
  node_ip: $IP
  use_external_ip: false
room:
  max_participants: 100
  empty_timeout: 20
  departure_timeout: 5
turn: {enabled: false}
keys:
  hive: $SECRET
EOF
printf 'LIVEKIT_KEY=hive\nLIVEKIT_SECRET=%s\nORIGINS=%s\n' "$SECRET" "$ORIGINS" > /etc/hive-calls/token.env
chgrp hivecalls /etc/hive-calls/livekit.yaml
umask 022

# both run as a user that owns nothing, see almost nothing of the system, and write nothing: no logs of who called when
BOX='User=hivecalls
Group=hivecalls
Restart=always
RestartSec=2
StandardOutput=null
StandardError=null
LimitCORE=0
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
ProtectProc=invisible
PrivateTmp=yes
PrivateDevices=yes
ProtectClock=yes
ProtectHostname=yes
ProtectKernelLogs=yes
ProtectKernelModules=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
SystemCallArchitectures=native
SystemCallFilter=@system-service'
cat > /etc/systemd/system/hive-livekit.service <<EOF
[Unit]
Description=Hive calls: LiveKit
After=network-online.target
Wants=network-online.target
[Service]
ExecStart=/usr/local/bin/livekit-server --config /etc/hive-calls/livekit.yaml
LimitNOFILE=65536
MemoryDenyWriteExecute=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_NETLINK
$BOX
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/hive-calls-token.service <<EOF
[Unit]
Description=Hive calls: tickets
After=network.target
[Service]
ExecStart=/usr/bin/node /opt/hive-calls/token.mjs
EnvironmentFile=/etc/hive-calls/token.env
RestrictAddressFamilies=AF_INET AF_INET6
IPAddressDeny=any
IPAddressAllow=localhost
MemoryMax=256M
# (Node asks for memory protection keys when it starts, and is killed without these calls)
SystemCallFilter=@pkey
$BOX
[Install]
WantedBy=multi-user.target
EOF

say "HTTPS for $DOMAIN"
cat > /etc/caddy/Caddyfile <<EOF
{
	admin off
	servers {
		protocols h1 h2
	}
	# only its own trouble (certificates), never requests: no caller's address is written down
	log default {
		level ERROR
		exclude http.log http.handlers
	}
}
$DOMAIN {
	header {
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	handle /token {
		reverse_proxy 127.0.0.1:7890
	}
	@call path /rtc /rtc/*
	handle @call {
		reverse_proxy 127.0.0.1:7880
	}
	handle {
		respond 404
	}
}
EOF
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || die "the Caddyfile isn't right: caddy validate --config /etc/caddy/Caddyfile"
systemctl daemon-reload
systemctl enable -q hive-livekit hive-calls-token caddy
systemctl restart hive-livekit hive-calls-token caddy

say "Checks"
ok=1
for i in $(seq 1 30); do curl -fsS -o /dev/null http://127.0.0.1:7880/ 2>/dev/null && break; sleep 1; done
for u in hive-livekit hive-calls-token caddy; do systemctl is-active -q $u && echo "ok   $u runs" || { echo "BAD  $u doesn't run"; ok=0; }; done
FIRST=${ORIGINS%%,*} ROOM=$(printf '0%.0s' {1..64})
for i in $(seq 1 45); do
  GOT=$(curl -sS --resolve "$DOMAIN:443:127.0.0.1" -H "Origin: $FIRST" -H "Content-Type: application/json" -d "{\"room\":\"$ROOM\"}" "https://$DOMAIN/token" 2>/dev/null || true)
  [[ $GOT == *token* ]] && break; sleep 2
done
[[ $GOT == *token* ]] && echo "ok   https://$DOMAIN gives tickets" || { echo "BAD  https://$DOMAIN/token doesn't answer: does the name point at $IP? journalctl -u caddy"; ok=0; }
[[ $(curl -s --resolve "$DOMAIN:443:127.0.0.1" -o /dev/null -w '%{http_code}' "https://$DOMAIN/twirp/livekit.RoomService/ListRooms" -X POST || true) = 404 ]] && echo "ok   LiveKit's admin side can't be reached" || { echo "BAD  LiveKit's admin side answers"; ok=0; }
[[ $ok = 1 ]] || exit 1
echo; echo "Done. In Hive's config.js: callsUrl: \"https://$DOMAIN\"; in index.html's connect-src: https://$DOMAIN wss://$DOMAIN"
