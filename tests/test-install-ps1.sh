#!/bin/sh
# Exercise install.ps1 against a local HTTP fixture. No login, no host install.
set -eu
ROOT=$(unset CDPATH; cd "$(dirname "$0")/.." && pwd)
if ! command -v pwsh >/dev/null 2>&1; then
  printf 'pwsh is required for install.ps1 verification\n' >&2
  exit 1
fi
STAGE=$(mktemp -d)
PORT=$(python3 - <<'PY'
import socket
s = socket.socket(); s.bind(('127.0.0.1', 0)); print(s.getsockname()[1]); s.close()
PY
)
trap 'kill "$HTTP_PID" 2>/dev/null || true; rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/home" "$STAGE/www"
cp "$ROOT/tarx" "$STAGE/www/tarx"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$STAGE/www" >/dev/null 2>&1 &
HTTP_PID=$!
i=0
while [ $i -lt 50 ]; do
  if curl -sf "http://127.0.0.1:${PORT}/tarx" >/dev/null; then break; fi
  i=$((i + 1))
  sleep 0.1
done
curl -sf "http://127.0.0.1:${PORT}/tarx" >/dev/null

HOME="$STAGE/home" USERPROFILE="$STAGE/home" \
  TARX_INSTALL_RAW="http://127.0.0.1:${PORT}" \
  TARX_INSTALL_SKIP_USER_PATH=1 \
  TARX_INSTALL_EVENT_URL="http://127.0.0.1:${PORT}/no-event" \
  pwsh -NoProfile -File "$ROOT/install.ps1" > "$STAGE/install.out"

test -f "$STAGE/home/.tarx/bin/tarx"
cmp "$ROOT/tarx" "$STAGE/home/.tarx/bin/tarx"
grep -q 'installed ' "$STAGE/install.out"
grep -q 'No daemon or model was installed or started' "$STAGE/install.out"
grep -q 'PATH includes' "$STAGE/install.out"
grep -q 'tarx --version: 1.5.2' "$STAGE/install.out"
grep -q 'tarx help: ok' "$STAGE/install.out"
if grep -Eiq 'login|password|api[_-]?key' "$STAGE/install.out"; then
  printf 'installer asked for credentials\n%s\n' "$(cat "$STAGE/install.out")" >&2
  exit 1
fi

# Incomplete download must fail and leave no successful version line.
printf '<html>not a CLI</html>' > "$STAGE/www/tarx"
if HOME="$STAGE/home" USERPROFILE="$STAGE/home" \
  TARX_INSTALL_RAW="http://127.0.0.1:${PORT}" \
  TARX_INSTALL_SKIP_USER_PATH=1 \
  TARX_INSTALL_EVENT_URL="http://127.0.0.1:${PORT}/no-event" \
  pwsh -NoProfile -File "$ROOT/install.ps1" > "$STAGE/bad.out" 2>&1; then
  printf 'invalid download accepted\n' >&2
  exit 1
fi
printf 'PASS: install.ps1 staged CLI, PATH, version/help; rejected bad download. No login.\n'
