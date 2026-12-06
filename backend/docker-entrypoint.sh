#!/bin/sh
set -e

# Make sure runtime-writable dirs exist (these are backed by volumes in prod)
mkdir -p logs uploads reports/generated

# The container starts as root only to hand the writable dirs to the
# unprivileged "node" user (volumes made by older images are root-owned),
# then re-runs this script as that user. The app never runs as root.
if [ "$(id -u)" = "0" ]; then
  chown -R node:node logs uploads reports/generated
  # setpriv keeps the environment: point HOME at node's own home, or Chromium
  # (PDF reports) and npx try to write under /root and fail.
  export HOME=/home/node
  exec setpriv --reuid=node --regid=node --init-groups "$0" "$@"
fi

echo "⏳ Applying database migrations (prisma migrate deploy)..."
npx prisma migrate deploy

echo "🚀 Starting AquaMind backend..."
exec node dist/index.js
