#!/usr/bin/env bash
set -euo pipefail

# Idempotent Ubuntu/Debian server installer & updater for VAL MANAGER.
# Works for both Git clone on server (auto-builds frontend via npmmirror) and pre-packed releases.
# Usage on server (as root or with sudo):
#   sudo DOMAIN=val.gene-sophen.cloud bash /opt/val-manager/deploy/server-setup.sh

APP_DIR="${APP_DIR:-/opt/val-manager}"
DATA_DIR="${DATA_DIR:-/var/lib/val-manager}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/val-manager}"
ENV_FILE="${ENV_FILE:-/etc/val-manager/env}"
DOMAIN="${DOMAIN:-val.gene-sophen.cloud}"
SERVICE_USER="${SERVICE_USER:-valmanager}"
NODE_VERSION="${NODE_VERSION:-26.13.0}"
NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
FORCE_BUILD="${FORCE_BUILD:-0}"
NODE_PREFIX="/usr/local/node26"

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run with sudo: sudo DOMAIN=$DOMAIN bash $0" >&2
  exit 1
fi

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64)  NODE_ARCH="x64" ;;
  aarch64) NODE_ARCH="arm64" ;;
  *) echo "Unsupported CPU arch: $ARCH" >&2; exit 1 ;;
esac

echo "==> [1/8] Checking Node.js v${NODE_VERSION} at ${NODE_PREFIX}..."
if [ ! -x "${NODE_PREFIX}/bin/node" ]; then
  TARBALL="node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  TMP_TAR="/tmp/${TARBALL}"
  echo "    Downloading ${TARBALL} from npmmirror (China mirror)..."
  if ! curl -fsSL --connect-timeout 15 "https://npmmirror.com/mirrors/node/v${NODE_VERSION}/${TARBALL}" -o "${TMP_TAR}"; then
    echo "    Mirror failed, falling back to nodejs.org..."
    curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/${TARBALL}" -o "${TMP_TAR}"
  fi
  mkdir -p "${NODE_PREFIX}"
  tar -xJf "${TMP_TAR}" -C "${NODE_PREFIX}" --strip-components=1
  rm -f "${TMP_TAR}"
fi
export PATH="${NODE_PREFIX}/bin:${PATH}"
node -v

echo "==> [2/8] Ensuring dedicated system user (${SERVICE_USER})..."
if ! id -u "${SERVICE_USER}" >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin "${SERVICE_USER}"
  echo "    Created system user ${SERVICE_USER}."
else
  echo "    System user ${SERVICE_USER} already exists."
fi

echo "==> [3/8] Building frontend SPA if needed..."
if [ "${FORCE_BUILD}" = "1" ] || [ ! -f "${APP_DIR}/apps/web/dist/index.html" ]; then
  if [ ! -f "${APP_DIR}/apps/web/package.json" ]; then
    echo "    ERROR: apps/web/dist is missing and apps/web/package.json was not found." >&2
    exit 1
  fi
  echo "    Installing build dependencies via ${NPM_REGISTRY} and running build:web..."
  (
    cd "${APP_DIR}"
    npm ci --registry="${NPM_REGISTRY}" --no-audit --no-fund
    npm run build:web
  )
else
  echo "    Found prebuilt ${APP_DIR}/apps/web/dist/index.html (set FORCE_BUILD=1 to rebuild)."
fi

echo "==> [4/8] Linking local @val-manager workspaces & Nginx media symlink..."
mkdir -p "${APP_DIR}/node_modules/@val-manager" "${APP_DIR}/media-root"
ln -sfn ../../packages/shared "${APP_DIR}/node_modules/@val-manager/shared"
ln -sfn ../../packages/engine "${APP_DIR}/node_modules/@val-manager/engine"
ln -sfn ../../packages/game-core "${APP_DIR}/node_modules/@val-manager/game-core"
ln -sfn ../../apps/server "${APP_DIR}/node_modules/@val-manager/server"
ln -sfn "${APP_DIR}/素材库" "${APP_DIR}/media-root/assets"
chmod -R a+rX "${APP_DIR}"
chmod +x "${APP_DIR}/deploy/backup-db.sh"

echo "==> [5/8] Ensuring persistent data & environment config..."
mkdir -p "${DATA_DIR}" "${BACKUP_DIR}" "$(dirname "${ENV_FILE}")"
if [ ! -f "${ENV_FILE}" ]; then
  SECRET="$(openssl rand -hex 32)"
  cat > "${ENV_FILE}" <<EOF
NODE_ENV=production
PORT=3001
HOST=127.0.0.1
TRUST_PROXY=1
DB_PATH=${DATA_DIR}/val-manager.sqlite
WORKER_COUNT=2
AUTH_SECRET=${SECRET}
EOF
  echo "    Created ${ENV_FILE} with generated AUTH_SECRET."
else
  echo "    Keeping existing ${ENV_FILE}."
fi

chown -R "${SERVICE_USER}:${SERVICE_USER}" "${DATA_DIR}" "${BACKUP_DIR}"
chmod 750 "${DATA_DIR}" "${BACKUP_DIR}"
chown "root:${SERVICE_USER}" "${ENV_FILE}"
chmod 640 "${ENV_FILE}"

echo "==> [6/8] Installing & restarting systemd service + daily backup timer..."
cp "${APP_DIR}/deploy/val-manager.service" /etc/systemd/system/val-manager.service

cat > /etc/systemd/system/val-manager-backup.service <<EOF
[Unit]
Description=VAL MANAGER Daily SQLite Backup
After=val-manager.service

[Service]
Type=oneshot
User=${SERVICE_USER}
Group=${SERVICE_USER}
Environment=DB_PATH=${DATA_DIR}/val-manager.sqlite
Environment=BACKUP_DIR=${BACKUP_DIR}
ExecStart=${APP_DIR}/deploy/backup-db.sh
EOF

cat > /etc/systemd/system/val-manager-backup.timer <<EOF
[Unit]
Description=Run VAL MANAGER SQLite backup daily

[Timer]
OnCalendar=*-*-* 04:15:00
RandomizedDelaySec=15m
Persistent=true

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable val-manager val-manager-backup.timer
systemctl restart val-manager
systemctl start val-manager-backup.timer

echo "==> [7/8] Waiting for health check on http://127.0.0.1:3001/health..."
for i in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:3001/health >/dev/null 2>&1; then
    echo "    Health check OK: $(curl -fsS http://127.0.0.1:3001/health)"
    break
  fi
  if [ "$i" -eq 15 ]; then
    echo "    Health check failed! Recent logs:" >&2
    journalctl -u val-manager -n 30 --no-pager >&2
    exit 1
  fi
  sleep 1
done

echo "==> [8/8] Checking web reverse proxy (Nginx)..."
if command -v nginx >/dev/null 2>&1 && [ -d /etc/nginx/sites-available ] && [ -d /etc/nginx/sites-enabled ]; then
  VHOST="/etc/nginx/sites-available/val-manager.conf"
  if [ ! -f "${VHOST}" ]; then
    # Escape &, \, and | in DOMAIN so sed substitution is always safe
    ESCAPED_DOMAIN="$(printf '%s' "${DOMAIN}" | sed -e 's/[\\&|]/\\&/g')"
    sed "s|val\.gene-sophen\.cloud|${ESCAPED_DOMAIN}|g" "${APP_DIR}/deploy/nginx-vhost.conf" > "${VHOST}"
    ln -sfn "${VHOST}" /etc/nginx/sites-enabled/val-manager.conf
    nginx -t && systemctl reload nginx
    echo "    Installed Nginx site for ${DOMAIN}."
    echo "    Next step for HTTPS: sudo certbot --nginx -d ${DOMAIN}"
  else
    echo "    Existing ${VHOST} kept (not overwritten). Running nginx -t && reload..."
    nginx -t && systemctl reload nginx
  fi
else
  echo "    Standard /etc/nginx/sites-available not detected (you may be using Caddy, 宝塔, or 1Panel)."
  echo "    Backend is already running on http://127.0.0.1:3001 — point your reverse proxy for ${DOMAIN} to http://127.0.0.1:3001."
fi

echo "==> Deployment complete! Backend listening on http://127.0.0.1:3001"
