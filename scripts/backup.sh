#!/bin/sh
# Nightly logical backup. Usage: DATABASE_URL=... BACKUP_DIR=/backups scripts/backup.sh
# Restore: pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" file.dump && npm run db:migrate
set -eu
dir="${BACKUP_DIR:-./backups}"; mkdir -p "$dir"
file="$dir/signboard-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --no-owner --file="$file.partial" "$DATABASE_URL"
pg_restore --list "$file.partial" >/dev/null   # A dump that cannot be listed is not a backup.
mv "$file.partial" "$file"
find "$dir" -name 'signboard-*.dump' -mtime +"${BACKUP_KEEP_DAYS:-30}" -delete
echo "$file"
