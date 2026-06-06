#!/usr/bin/env bash
# Usage: ./scripts/db-backup.sh
# Dumps the production Supabase DB to ./backups/YYYY-MM-DD_HH-MM.sql
# Requires: SUPABASE_DB_URL in .env.local  (postgres://postgres:[password]@db.[project-ref].supabase.co:5432/postgres)

set -euo pipefail

DB_URL="${SUPABASE_DB_URL:-}"
if [[ -z "$DB_URL" ]]; then
  # Try to load from .env.local
  if [[ -f .env.local ]]; then
    export $(grep -v '^#' .env.local | grep SUPABASE_DB_URL | xargs)
    DB_URL="${SUPABASE_DB_URL:-}"
  fi
fi

if [[ -z "$DB_URL" ]]; then
  echo "❌  SUPABASE_DB_URL not set."
  echo "    Add it to .env.local:  SUPABASE_DB_URL=postgres://postgres:[password]@db.[ref].supabase.co:5432/postgres"
  echo "    Get the password from: Supabase Dashboard → Project Settings → Database → Connection string"
  exit 1
fi

BACKUP_DIR="./backups"
mkdir -p "$BACKUP_DIR"

TIMESTAMP=$(date +"%Y-%m-%d_%H-%M")
OUT_FILE="$BACKUP_DIR/${TIMESTAMP}.sql"

echo "📦  Backing up to $OUT_FILE ..."
pg_dump "$DB_URL" \
  --no-owner \
  --no-acl \
  --exclude-schema=storage \
  --exclude-schema=realtime \
  --exclude-schema=supabase_functions \
  -f "$OUT_FILE"

SIZE=$(du -sh "$OUT_FILE" | cut -f1)
echo "✅  Done. Size: $SIZE"
echo "    File: $OUT_FILE"
