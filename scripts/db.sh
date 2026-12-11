#!/usr/bin/env bash
# Local PostgreSQL for the app. Data lives in ./.pgdata (ignored by git).
#   bash scripts/db.sh start   create (first time) and start the database
#   bash scripts/db.sh stop    stop it
#   bash scripts/db.sh reset   wipe and reload the sample data
#   bash scripts/db.sh psql    open a SQL prompt
set -euo pipefail
cd "$(dirname "$0")/.."
export LC_ALL="${LC_ALL:-en_US.UTF-8}"

DATA="$PWD/.pgdata"
PORT="${PGPORT:-5433}"
DB=online_retail
PSQL=(psql -h 127.0.0.1 -p "$PORT" -U retail -v ON_ERROR_STOP=1 -q)

running() { pg_ctl -D "$DATA" status >/dev/null 2>&1; }

load() {
  "${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
  "${PSQL[@]}" -d "$DB" -f db/schema.sql -f db/seed.sql -f db/functions.sql
  echo "Loaded sample data into $DB"
}

start() {
  [ -d "$DATA" ] || initdb -D "$DATA" -U retail --auth=trust -E UTF8 >/dev/null
  if ! running; then
    pg_ctl -D "$DATA" -o "-p $PORT -c listen_addresses=127.0.0.1 -k $DATA" \
      -l "$DATA/server.log" -w -t 30 start >/dev/null
  fi
  if ! "${PSQL[@]}" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1; then
    load
  fi
  echo "Database ready: postgres://retail@127.0.0.1:$PORT/$DB"
}

case "${1:-}" in
  start) start ;;
  stop)  running && pg_ctl -D "$DATA" -m fast -w stop >/dev/null && echo "Database stopped" || echo "Database was not running" ;;
  reset) start; load ;;
  psql)  start; exec psql -h 127.0.0.1 -p "$PORT" -U retail -d "$DB" ;;
  *)     echo "usage: bash scripts/db.sh start|stop|reset|psql"; exit 1 ;;
esac
