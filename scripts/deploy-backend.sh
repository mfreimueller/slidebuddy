#!/usr/bin/env bash
# shellcheck disable=SC2029  # remote commands intentionally expand variables on the client
# Checks, builds and ships the API to the server, then restarts the service.
# First-time server setup (database, .env, roster folder, deck checkout, service) is manual: docs/deployment.md.
#
# Tests need the MariaDB from docker-compose (localhost:3306): `docker compose up -d mariadb`.
# SKIP_TESTS=1 skips them (loudly) for a deliberate hotfix.
#
# Never touched on the server: backend/.env, the roster folder (ROSTER_DIR), the deck checkout (DECKS_DIR).
set -euo pipefail
# shellcheck source=scripts/_common.sh
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

# Names as in docs/deployment.md (relative to the remote home directory).
REMOTE_DIR="slidebuddy/backend"
SERVICE="slidebuddy"

echo "==> Checking and building the backend"
cd "$ROOT/backend"
npm ci
npm run lint
if [ "${SKIP_TESTS:-}" = "1" ]; then
  echo "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!" >&2
  echo "!!! SKIP_TESTS=1: deploying WITHOUT running the tests      !!!" >&2
  echo "!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!" >&2
else
  if ! (exec 3<>/dev/tcp/127.0.0.1/3306) 2>/dev/null; then
    echo "The tests need MariaDB on localhost:3306, which is not reachable." >&2
    echo "Start it with: docker compose up -d mariadb   (or deploy with SKIP_TESTS=1 at your own risk)" >&2
    exit 1
  fi
  npm test
fi
npm run build

echo "==> Uploading dist/ and package files to $TARGET:~/$REMOTE_DIR"
ssh "$TARGET" "mkdir -p '$REMOTE_DIR'"
rsync -az --delete "$ROOT/backend/dist/" "$TARGET:$REMOTE_DIR/dist/"
rsync -az "$ROOT/backend/package.json" "$ROOT/backend/package-lock.json" "$TARGET:$REMOTE_DIR/"

echo "==> Installing production dependencies on the server"
# bash -l so the Node version selected with `uberspace tools version use node` is on the PATH.
ssh "$TARGET" "bash -lc 'cd \"\$HOME/$REMOTE_DIR\" && npm ci --omit=dev'"

echo "==> Restarting $SERVICE (database migrations run automatically on start, see src/index.ts)"
ssh "$TARGET" "supervisorctl restart $SERVICE"

echo "==> Done. Check: curl https://$DOMAIN/api/health"
echo "    Logs:  ssh $TARGET supervisorctl tail $SERVICE"
