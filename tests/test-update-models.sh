#!/bin/sh
# tarx update --models against a local preview catalog. No live tarx.com,
# no production promote, no secrets.
set -eu
ROOT=$(unset CDPATH; cd "$(dirname "$0")/.." && pwd)
TARX="$ROOT/tarx"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"; [ -n "${HP:-}" ] && kill "$HP" 2>/dev/null || true' EXIT

python3 - "$STAGE" >/dev/null 2>&1 <<'PY' &
import hashlib, json, os, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

root = sys.argv[1]
q4 = b"q4-fixture-bytes"
embed = b"embed-fixture-bytes"
packs = {
    "tarx-qwen2.5-7b-deep-Q4_K_M.gguf": q4,
    "nomic-embed-text-v1.5-f16.gguf": embed,
}
open(os.path.join(root, "q4.sha"), "w").write(hashlib.sha256(q4).hexdigest())
open(os.path.join(root, "embed.sha"), "w").write(hashlib.sha256(embed).hexdigest())
bad = "0" * 64

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        return

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/cli/latest":
            origin = "http://127.0.0.1:%s" % self.server.server_address[1]
            body = json.dumps({
                "version": "1.5.2",
                "channel": "preview",
                "cli": {
                    "url": "https://raw.githubusercontent.com/tarx-ai/tarx-cli/main/tarx",
                },
                "models": [
                    {
                        "filename": "tarx-qwen2.5-7b-deep-Q4_K_M.gguf",
                        "url": origin + "/models/tarx-qwen2.5-7b-deep-Q4_K_M.gguf",
                        "sha256": hashlib.sha256(q4).hexdigest(),
                        "bytes": len(q4),
                    },
                    {
                        "filename": "nomic-embed-text-v1.5-f16.gguf",
                        "url": origin + "/models/nomic-embed-text-v1.5-f16.gguf",
                        "sha256": hashlib.sha256(embed).hexdigest(),
                        "bytes": len(embed),
                    },
                ],
            }).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/cli/latest-bad-sha":
            origin = "http://127.0.0.1:%s" % self.server.server_address[1]
            body = json.dumps({
                "version": "1.5.2",
                "models": [{
                    "filename": "tarx-qwen2.5-7b-deep-Q4_K_M.gguf",
                    "url": origin + "/models/tarx-qwen2.5-7b-deep-Q4_K_M.gguf",
                    "sha256": bad,
                    "bytes": len(q4),
                }, {
                    "filename": "nomic-embed-text-v1.5-f16.gguf",
                    "url": origin + "/models/nomic-embed-text-v1.5-f16.gguf",
                    "sha256": hashlib.sha256(embed).hexdigest(),
                    "bytes": len(embed),
                }],
            }).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/cli/latest-empty":
            body = b'{"version":"1.5.2","models":[]}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)
            return
        if path.startswith("/models/"):
            name = path.rsplit("/", 1)[-1]
            payload = packs.get(name)
            if payload is None:
                self.send_response(404)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        self.send_response(404)
        self.end_headers()

httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
port = httpd.server_address[1]
open(os.path.join(root, "port"), "w").write(str(port))
httpd.serve_forever()
PY
HP=$!

i=0
while [ ! -f "$STAGE/port" ]; do
  i=$((i + 1))
  [ "$i" -lt 50 ] || { printf 'preview catalog did not start\n' >&2; exit 1; }
  sleep 0.05
done
PORT=$(cat "$STAGE/port")
ORIGIN="http://127.0.0.1:${PORT}"
HOME_BASE="$STAGE/home"
mkdir -p "$HOME_BASE"
if [ "$(uname -s)" = "Darwin" ]; then
  MODELS="$HOME_BASE/Library/Application Support/tarx/models"
else
  MODELS="$HOME_BASE/.tarx/models"
fi

# Default catalog remains the unpublished live URL until TARX_UPDATE_URL is set.
grep -F 'https://tarx.com/api/cli/latest' "$TARX" >/dev/null
grep -F 'TARX_UPDATE_URL' "$TARX" >/dev/null

# 1. Fetch both documented packs from the preview catalog.
set +e
out=$(HOME="$HOME_BASE" TARX_UPDATE_URL="${ORIGIN}/api/cli/latest" "$TARX" update --models 2>&1)
code=$?
set -e
[ "$code" -eq 0 ] || { printf 'update --models failed\n%s\n' "$out" >&2; exit 1; }
printf '%s\n' "$out" | grep -q 'Already on latest version: v1.5.2' || { printf 'did not keep 1.5.2\n%s\n' "$out" >&2; exit 1; }
[ -f "$MODELS/tarx-qwen2.5-7b-deep-Q4_K_M.gguf" ] || { printf 'q4 pack missing\n' >&2; exit 1; }
[ -f "$MODELS/nomic-embed-text-v1.5-f16.gguf" ] || { printf 'embed pack missing\n' >&2; exit 1; }
[ "$(python3 -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$MODELS/tarx-qwen2.5-7b-deep-Q4_K_M.gguf")" = "$(cat "$STAGE/q4.sha")" ]
[ "$(python3 -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$MODELS/nomic-embed-text-v1.5-f16.gguf")" = "$(cat "$STAGE/embed.sha")" ]
printf '%s\n' "$out" | grep -q 'Inference: installed' || { printf 'q4 install not reported\n%s\n' "$out" >&2; exit 1; }
printf '%s\n' "$out" | grep -q 'Embedding: installed' || { printf 'embed install not reported\n%s\n' "$out" >&2; exit 1; }

# 2. Second run is a checksum match, not a re-download of matching files.
set +e
out2=$(HOME="$HOME_BASE" TARX_UPDATE_URL="${ORIGIN}/api/cli/latest" "$TARX" update --models 2>&1)
code2=$?
set -e
[ "$code2" -eq 0 ] || { printf 'idempotent update failed\n%s\n' "$out2" >&2; exit 1; }
printf '%s\n' "$out2" | grep -q 'sha256 match' || { printf 'did not skip matching packs\n%s\n' "$out2" >&2; exit 1; }

# 3. SHA mismatch is refused; a truncated/wrong file is not treated as present.
rm -rf "$HOME_BASE"
mkdir -p "$HOME_BASE"
set +e
out3=$(HOME="$HOME_BASE" TARX_UPDATE_URL="${ORIGIN}/api/cli/latest-bad-sha" "$TARX" update --models 2>&1)
code3=$?
set -e
[ "$code3" -ne 0 ] || { printf 'bad sha accepted\n%s\n' "$out3" >&2; exit 1; }
printf '%s\n' "$out3" | grep -qi 'SHA-256 mismatch' || { printf 'mismatch not reported\n%s\n' "$out3" >&2; exit 1; }
[ ! -f "$MODELS/tarx-qwen2.5-7b-deep-Q4_K_M.gguf" ] || { printf 'mismatched q4 left in place\n' >&2; exit 1; }

# 4. Catalog without models[] fails instead of printing dead tarx.com/models URLs.
rm -rf "$HOME_BASE"
mkdir -p "$HOME_BASE"
set +e
out4=$(HOME="$HOME_BASE" TARX_UPDATE_URL="${ORIGIN}/api/cli/latest-empty" "$TARX" update --models 2>&1)
code4=$?
set -e
[ "$code4" -ne 0 ] || { printf 'empty catalog accepted\n%s\n' "$out4" >&2; exit 1; }
printf '%s\n' "$out4" | grep -q 'no model packs' || { printf 'empty catalog not refused\n%s\n' "$out4" >&2; exit 1; }
printf '%s\n' "$out4" | grep -q 'https://tarx.com/models/' && { printf 'printed dead model URL\n%s\n' "$out4" >&2; exit 1; }

# 5. start still does not suggest tarx update --models (live catalog stays 404 until John publishes).
set +e
out5=$(HOME="$HOME_BASE" PATH="/usr/bin:/bin" TARX_LLAMA_SERVER='' "$TARX" start 2>&1)
set -e
printf '%s\n' "$out5" | grep -q 'tarx update --models' && { printf 'start suggested update --models\n%s\n' "$out5" >&2; exit 1; }

printf 'PASS: tarx update --models fetches preview packs, verifies SHA-256, refuses a bad catalog, and does not treat live tarx.com as published.\n'
