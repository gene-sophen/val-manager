#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-./data/val-manager.sqlite}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_FILE="$BACKUP_DIR/val-manager-$STAMP.sqlite"

# Safe online SQLite backup via Node's built-in node:sqlite VACUUM INTO
node -e "
import('node:sqlite').then(({ DatabaseSync }) => {
  const db = new DatabaseSync(process.argv[1]);
  const escaped = process.argv[2].replaceAll(\"'\", \"''\");
  db.exec(\"VACUUM INTO '\" + escaped + \"'\");
  db.close();
});
" "$DB_PATH" "$OUT_FILE"

gzip -f "$OUT_FILE"
find "$BACKUP_DIR" -name 'val-manager-*.sqlite.gz' -mtime +"$RETENTION_DAYS" -delete
echo "Backup saved: ${OUT_FILE}.gz"
