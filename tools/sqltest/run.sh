#!/usr/bin/env bash
# Runs every setup file on a throwaway local Postgres with a Supabase stand-in, then the checks in checks.sql.
#   bash tools/sqltest/run.sh            (needs Postgres 14+ binaries: initdb, pg_ctl, psql; run as a non-root
#                                         user, or as root with a "postgres" user present)
# Exit code 0 only when every check passes. Nothing outside a temp folder is touched.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../.." && pwd)"
bin="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
[ -x "$bin/initdb" ] || bin="$(dirname "$(command -v initdb)")"
tmp="$(mktemp -d)"; port=$((20000 + RANDOM % 20000)); run=""
if [ "$(id -u)" = 0 ]; then chown postgres "$tmp"; run="su postgres -c"; else run="bash -c"; fi
cleanup() { $run "'$bin/pg_ctl' -D '$tmp/data' -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
$run "'$bin/initdb' -D '$tmp/data' -A trust -U postgres" >/dev/null
$run "'$bin/pg_ctl' -D '$tmp/data' -o '-p $port -k $tmp' -l '$tmp/log' -w start" >/dev/null
P="psql -h $tmp -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 -q -X"
$P -f "$here/supabase-stub.sql" 2>&1 | grep -v -e wal_level -e 'HINT:' || true
files="setup.sql setup-storage.sql setup-accounts.sql setup-accounts-v2.sql setup-hardening.sql setup-servers.sql setup-reset.sql
       setup-disappearing.sql setup-viewonce.sql setup-friends.sql setup-block.sql setup-clear.sql setup-flood-fix.sql
       setup-notes.sql setup-trusted.sql"
[ -f "$root/setup-admin.sql" ] && files="$files setup-admin.sql"
files="$files setup-hardening-2.sql setup-hardening-2.sql"   # twice: it must be safe to run again
files="$files setup-devices.sql setup-devices.sql"            # only adds: after everything else
for f in $files; do
  $P -f "$root/$f" >/dev/null 2>"$tmp/err" || { echo "FAILED to run $f:"; cat "$tmp/err"; exit 1; }
done
echo "setup files: ok"
$P -f "$here/checks.sql" 2>&1 | sed -n 's/.*NOTICE:  //p; s/.*\(ERROR:.*\)/\1/p'
