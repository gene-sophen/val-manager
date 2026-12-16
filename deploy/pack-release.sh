#!/usr/bin/env bash
set -euo pipefail

# Local macOS/Linux packager: builds apps/web/dist and packs ONLY runtime files
# into .artifacts/val-manager-release.tar.gz for fast upload to a Linux server.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT_DIR="$ROOT_DIR/.artifacts"
OUT_FILE="${1:-$OUT_DIR/val-manager-release.tar.gz}"

cd "$ROOT_DIR"

echo "==> [1/3] Building frontend SPA (apps/web/dist)..."
npm run build:web

echo "==> [2/3] Verifying prebaked maps & runtime files..."
test -f apps/web/dist/index.html
test -f packages/engine/data/prebaked/ascent.json
test -f 数据源/cards_full.json
test -f 数据源/diamond_cards.json
test -f 引擎/agent_kits.json

mkdir -p "$(dirname "$OUT_FILE")"

echo "==> [3/3] Packing release archive: $OUT_FILE"
# COPYFILE_DISABLE=1 avoids macOS ._* AppleDouble files on Linux servers
COPYFILE_DISABLE=1 tar -czf "$OUT_FILE" \
  --exclude='node_modules' \
  --exclude='.DS_Store' \
  --exclude='._*' \
  --exclude='*.sqlite*' \
  package.json \
  tsconfig.base.json \
  packages \
  apps/server \
  apps/web/dist \
  数据源/cards_full.json \
  数据源/diamond_cards.json \
  引擎/agent_kits.json \
  素材库/选手半身像 \
  素材库/钻卡素材 \
  素材库/队伍logo \
  素材库/英雄头像 \
  素材库/地图风格 \
  素材库/地图官方 \
  deploy/val-manager.service \
  deploy/nginx-vhost.conf \
  deploy/server-setup.sh \
  deploy/backup-db.sh

SIZE="$(du -sh "$OUT_FILE" | awk '{print $1}')"
echo "==> Done! Archive ready: $OUT_FILE ($SIZE)"
