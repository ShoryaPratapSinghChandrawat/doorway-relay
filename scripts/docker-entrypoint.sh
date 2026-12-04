#!/bin/sh
set -eu

# Ensure mounted persistent volume directories (such as Railway /data) are writable
# by the non-root node user, then drop root privileges while keeping PID 1 signals.
if [ "$(id -u)" = "0" ]; then
  db_path="${DATABASE_PATH:-/data/doorway-relay.sqlite}"
  if [ "$db_path" != ":memory:" ]; then
    db_dir="$(dirname "$db_path")"
    mkdir -p "$db_dir"
    chown node:node "$db_dir"
    for sidecar in "$db_path" "${db_path}-wal" "${db_path}-shm" "${db_path}-journal"; do
      if [ -e "$sidecar" ]; then
        chown node:node "$sidecar"
      fi
    done
  fi
  exec gosu node "$@"
fi

exec "$@"
