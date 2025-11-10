#!/bin/sh
set -e

APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_ROOT"

if [ -x "$APP_ROOT/scripts/wait-for-postgres.sh" ]; then
  "$APP_ROOT/scripts/wait-for-postgres.sh"
else
  echo "wait-for-postgres.sh not found at $APP_ROOT/scripts" >&2
  exit 1
fi

exec npm run dev

