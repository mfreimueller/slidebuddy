# shellcheck shell=bash disable=SC2034
# Sourced by the deploy scripts. Everything that identifies a deployment is configuration, never code.
#
#   DEPLOY_TARGET       SSH login of the server, user@host
#   DEPLOY_DOMAIN       public domain the API and teacher app are served from, e.g. slidebuddy.example.org
#   DEPLOY_STUDENT_URL  public URL of the student app on GitHub Pages, e.g. https://owner.github.io/slidebuddy
#                       (baked into the teacher build for join links and QR codes; only deploy-teacher.sh needs it)
#
# Each comes from, in this order: the environment, then the gitignored file ".deploy.env" in the
# repo root (copy .deploy.env.example). DEPLOY_TARGET may also be given as the first argument.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Remember what the environment already provides, so that it wins over .deploy.env.
_env_target="${DEPLOY_TARGET:-}"
_env_domain="${DEPLOY_DOMAIN:-}"
_env_student="${DEPLOY_STUDENT_URL:-}"

if [ -f "$ROOT/.deploy.env" ]; then
  # shellcheck disable=SC1091
  . "$ROOT/.deploy.env"
fi

TARGET="${1:-${_env_target:-${DEPLOY_TARGET:-}}}"
DOMAIN="${_env_domain:-${DEPLOY_DOMAIN:-}}"
STUDENT_URL="${_env_student:-${DEPLOY_STUDENT_URL:-}}"
if [ -z "$TARGET" ] || [ -z "$DOMAIN" ]; then
  echo "Usage: $0 [user@host]" >&2
  echo "Set DEPLOY_TARGET and DEPLOY_DOMAIN in the environment or in .deploy.env (see .deploy.env.example)." >&2
  exit 1
fi
