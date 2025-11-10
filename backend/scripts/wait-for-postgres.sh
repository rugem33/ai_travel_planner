#!/bin/sh
# Wait for Postgres to become available
set -e

HOST="${POSTGRES_HOST:-localhost}"
PORT="${POSTGRES_PORT:-5432}"
USER="${POSTGRES_USER:-postgres}"
DB="${POSTGRES_DB:-$USER}"
TIMEOUT="${POSTGRES_WAIT_TIMEOUT:-60}"
INTERVAL="${POSTGRES_WAIT_INTERVAL:-2}"

DEADLINE=$(( $(date +%s) + TIMEOUT ))

echo "Waiting for Postgres at ${HOST}:${PORT} as ${USER} on database ${DB} (timeout: ${TIMEOUT}s)..."

while true; do
  if pg_isready -h "$HOST" -p "$PORT" -U "$USER" -d "$DB" >/dev/null 2>&1; then
    echo "Postgres is ready for database ${DB}."
    exit 0
  fi

  NOW=$(date +%s)
  if [ "$NOW" -ge "$DEADLINE" ]; then
    echo "Timed out after ${TIMEOUT}s waiting for Postgres at ${HOST}:${PORT} on database ${DB}." >&2
    exit 1
  fi

  echo "Postgres not ready yet; retrying in ${INTERVAL}s..."
  sleep "$INTERVAL"
done
