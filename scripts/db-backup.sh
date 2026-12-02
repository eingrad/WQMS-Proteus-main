#!/bin/sh
# Scheduled PostgreSQL backups for the production stack (the "backup" service
# in docker-compose.prod.yml; restore steps in DEPLOY.md, Backups).
#
# Every BACKUP_INTERVAL_HOURS (default 24; the first right away) writes
# /backups/proteus_db_YYYY-MM-DD_HHMM.sql.gz, then deletes backups older than
# BACKUP_KEEP_DAYS (default 14). Connection settings come from the standard
# PGHOST / PGUSER / PGPASSWORD / PGDATABASE variables.

KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-24}"
mkdir -p /backups

while true; do
  file="/backups/proteus_db_$(date +%Y-%m-%d_%H%M).sql.gz"

  # Write to a temporary name first, so a failed dump never looks complete.
  if pg_dump --compress=6 --file="$file.partial"; then
    mv "$file.partial" "$file"
    echo "$(date '+%F %T') backup written: $file ($(du -h "$file" | cut -f1))"
  else
    rm -f "$file.partial"
    echo "$(date '+%F %T') BACKUP FAILED (pg_dump exit status above)" >&2
  fi

  find /backups -name 'proteus_db_*.sql.gz' -mtime +"$KEEP_DAYS" -delete
  sleep $((INTERVAL_HOURS * 3600))
done
