#!/usr/bin/env bash
# shellcheck disable=SC2029  # remote commands intentionally expand variables on the client
# Checks, builds and syncs the teacher app into the domain's document root.
# The API lives on the same domain under /api, so no API URL is baked in (VITE_API_URL stays unset).
# The student app is not deployed here: GitHub Actions publishes it (docs/deployment.md, step 5).
set -euo pipefail
# shellcheck source=scripts/_common.sh
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

if [ -z "$STUDENT_URL" ]; then
  echo "DEPLOY_STUDENT_URL is required: the public URL of the student app, e.g. https://owner.github.io/slidebuddy" >&2
  echo "Set it in the environment or in .deploy.env (see .deploy.env.example)." >&2
  exit 1
fi

echo "==> Checking and building the teacher app (student URL: $STUDENT_URL)"
cd "$ROOT/teacher"
npm ci
npm run check
npm test
VITE_STUDENT_URL="$STUDENT_URL" npm run build

# An own domain added with `uberspace web domain add` is served from /var/www/virtual/<user>/<domain>;
# otherwise (<user>.uber.space) the document root is ~/html.
DOCROOT="$(ssh "$TARGET" "d=/var/www/virtual/\$USER/$DOMAIN; if [ -d \"\$d\" ]; then echo \"\$d\"; else echo \"\$HOME/html\"; fi")"
# rsync --delete below empties the target: refuse anything that isn't a plausible absolute docroot.
case "$DOCROOT" in
  /var/www/virtual/*/?* | /home/*/html) ;;
  *) echo "Refusing to sync: unexpected document root '$DOCROOT'" >&2; exit 1 ;;
esac
echo "==> Syncing build/ to $TARGET:$DOCROOT"

# --delete removes stale hashed assets; .htaccess comes from static/ and is part of build/ (dotfiles are synced).
rsync -az --delete "$ROOT/teacher/build/" "$TARGET:$DOCROOT/"
ssh "$TARGET" "test -f '$DOCROOT/.htaccess' && test -f '$DOCROOT/index.html'" \
  || { echo "index.html or .htaccess missing in $DOCROOT after sync" >&2; exit 1; }

echo "==> Done. Open: https://$DOMAIN"
