#!/usr/bin/env bash
set -euo pipefail

DB_PATH="${DB_PATH:-/var/lib/val-manager/val-manager.sqlite}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/val-manager}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

if [ "$(id -u)" -eq 0 ]; then
  echo "WARNING: Running backup-db.sh as root. Prefer running as the valmanager user to keep DB/WAL ownership aligned." >&2
fi

if [ ! -f "$DB_PATH" ]; then
  echo "ERROR: SQLite database not found at $DB_PATH" >&2
  exit 1
fi

if [ -z "${NODE_BIN:-}" ]; then
  if [ -x /usr/local/node26/bin/node ]; then
    NODE_BIN=/usr/local/node26/bin/node
  else
    NODE_BIN=node
  fi
fi

umask 077
mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_FILE="$BACKUP_DIR/val-manager-$STAMP.sqlite"

cleanup() {
  rm -f "$OUT_FILE"
}
trap cleanup ERR EXIT

# Safe online SQLite backup via Node's built-in node:sqlite VACUUM INTO with busy_timeout
"$NODE_BIN" -e "
import('node:sqlite').then(({ DatabaseSync }) => {
  const db = new DatabaseSync(process.argv[1]);
  try {
    db.exec('PRAGMA busy_timeout = 10000;');
    const escaped = process.argv[2].replaceAll(\"'\", \"''\");
    db.exec(\"VACUUM INTO '\" + escaped + \"'\");
  } finally {
    db.close();
  }
});
" "$DB_PATH" "$OUT_FILE"

gzip -f "$OUT_FILE"
chmod 600 "${OUT_FILE}.gz"
trap - ERR EXIT

find "$BACKUP_DIR" -name 'val-manager-*.sqlite.gz' -mtime +"$RETENTION_DAYS" -delete
echo "Backup saved: ${OUT_FILE}.gz"
