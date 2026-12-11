#!/usr/bin/env bash
# Запускає міграцію і перевірки правил на тимчасовій локальній базі Postgres.
# Потрібен встановлений Postgres (initdb, pg_ctl, psql).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
export PATH="$BIN:$PATH"
TMP="$(mktemp -d)"
PORT="${PG_PORT:-54329}"
cleanup() { pg_ctl -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

RUN=()
if [ "$(id -u)" = "0" ]; then chown -R postgres "$TMP"; RUN=(runuser -u postgres --); fi

"${RUN[@]}" initdb -D "$TMP/data" -U postgres -A trust >/dev/null
"${RUN[@]}" pg_ctl -D "$TMP/data" -o "-p $PORT -k $TMP -c listen_addresses=''" -l "$TMP/log" -w start >/dev/null
PSQL=("${RUN[@]}" psql -h "$TMP" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -At)

for f in "$HERE/supabase_stub.sql" "$HERE"/../migrations/*.sql "$HERE/rules_test.sql"; do
  "${PSQL[@]}" < "$f"
done
