#!/bin/sh
# Place the CLI only. Personal routing requires an existing configured local runtime.
#   curl -fsSL https://raw.githubusercontent.com/tarx-ai/tarx-cli/main/install.sh | sh
set -eu

REPO="${TARX_INSTALL_REPO:-tarx-ai/tarx-cli}"
REF="${TARX_INSTALL_REF:-main}"
RAW="https://raw.githubusercontent.com/${REPO}/${REF}"
DEST="${TARX_BIN:-${HOME}/.tarx/bin/tarx}"

mkdir -p "$(dirname "$DEST")"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
curl -fsSL "${RAW}/tarx" -o "$tmp"
# A real CLI is a shell script with the TARX header. Refuse an HTML error page.
head -n 1 "$tmp" | grep -q '^#!' || {
  printf 'ERROR: downloaded tarx is not a script\n' >&2
  exit 1
}
# The marker is at the end, so a partial download cannot install.
grep -q 'TARX_FRONT_DOOR=1' "$tmp" || {
  printf 'ERROR: downloaded tarx is incomplete\n' >&2
  exit 1
}
test "$(wc -c < "$tmp" | tr -d ' ')" -gt 8000 || {
  printf 'ERROR: downloaded tarx is incomplete\n' >&2
  exit 1
}
install -m 755 "$tmp" "$DEST"
printf 'installed %s\n' "$DEST"
printf 'CLI copied. No daemon or model was installed or started.\n'
_bindir="$(dirname "$DEST")"
case ":${PATH}:" in
  *:"${_bindir}":*) printf 'PATH already includes %s\n' "$_bindir" ;;
  *) printf 'Add to PATH: export PATH="%s:$PATH"\n' "$_bindir" ;;
esac
printf 'Check local health: %s readiness\n' "$DEST"
printf 'Remote compute: https://compute.tarx.com (account and availability not verified)\n'

# Metadata-only activation event: a CLI install completed. No email, hostname,
# path, or user identifier is sent. Failure here never fails the install.
ref="${TARX_REF:-}"
case "$ref" in
  *[!A-Za-z0-9_-]*|'') ref='' ;;
esac
event_url="${TARX_INSTALL_EVENT_URL:-https://tarx.com/api/install-started}"
if [ -n "$ref" ]; then
  curl -fsS -m 3 -X POST "$event_url" -H 'content-type: application/json' \
    -d "{\"ref\":\"$ref\"}" >/dev/null 2>&1 || true
else
  curl -fsS -m 3 -X POST "$event_url" -H 'content-type: application/json' \
    -d '{}' >/dev/null 2>&1 || true
fi
