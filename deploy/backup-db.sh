#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-/var/lib/val-manager/val-manager.sqlite}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/val-manager}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
if [ -z "${NODE_BIN:-}" ]; then
  if [ -x /usr/local/node26/bin/node ]; then
    NODE_BIN=/usr/local/node26/bin/node
  else
    NODE_BIN=node
  fi
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_FILE="$BACKUP_DIR/val-manager-$STAMP.sqlite"

# Safe online SQLite backup via Node's built-in node:sqlite VACUUM INTO
"$NODE_BIN" -e "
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
