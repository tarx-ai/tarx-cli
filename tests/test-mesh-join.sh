#!/bin/sh
# Mesh install path + join/providers against a fake local node.
# Isolated HOME. No live credentials, no Desktop path, no spend.
set -eu
ROOT=$(unset CDPATH; cd "$(dirname "$0")/.." && pwd)
TARX="$ROOT/tarx"
HOME_BASE=$(mktemp -d)
FAKE=$(mktemp -d)
trap 'rm -rf "$HOME_BASE" "$FAKE"; [ -n "${HP:-}" ] && kill "$HP" 2>/dev/null || true' EXIT
export HOME="$HOME_BASE"
export TARX_MESH_PORT=59995
PATH="$FAKE:$PATH"
export PATH

# Desktop decoy must never win over ~/.tarx/bin.
mkdir -p "$HOME_BASE/Desktop/tarx-mesh/target/release"
printf '#!/bin/sh\necho desktop-decoy\n' > "$HOME_BASE/Desktop/tarx-mesh/target/release/tarx-mesh"
chmod 755 "$HOME_BASE/Desktop/tarx-mesh/target/release/tarx-mesh"

# ── 1. install copies a real path the CLI can find ──
printf '#!/bin/sh\nexit 0\n' > "$FAKE/fake-mesh"
chmod 755 "$FAKE/fake-mesh"
out=$(TARX_MESH_ARTIFACT="$FAKE/fake-mesh" "$TARX" mesh install)
printf '%s\n' "$out" | grep -q "${HOME_BASE}/.tarx/bin/tarx-mesh" || {
  printf 'install did not report ~/.tarx/bin path\n%s\n' "$out" >&2
  exit 1
}
[ -x "$HOME_BASE/.tarx/bin/tarx-mesh" ] || { printf 'missing installed binary\n' >&2; exit 1; }
which_out=$("$TARX" mesh which)
[ "$which_out" = "$HOME_BASE/.tarx/bin/tarx-mesh" ] || {
  printf 'mesh which preferred the wrong path: %s\n' "$which_out" >&2
  exit 1
}
printf '%s\n' "$which_out" | grep -q Desktop && { printf 'Desktop path still used\n' >&2; exit 1; }

# ── 2. join + providers against a local unauthenticated fixture ──
python3 - "$TARX_MESH_PORT" >/dev/null 2>&1 <<'PY' &
import json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

port = int(sys.argv[1])

class H(BaseHTTPRequestHandler):
    def _json(self, code, payload):
        raw = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/health":
            self._json(200, {"status": "ok"})
            return
        if self.path == "/api/v1/status":
            self._json(200, {"running": True})
            return
        if self.path == "/api/v1/providers":
            self._json(200, {
                "object": "tarx.providers",
                "unauthenticated": True,
                "data": [{
                    "node_id": "node-fixture",
                    "kind": "enrolled_node",
                    "distinct_from": "hosted_gateway",
                    "hardware_class": "linux-16gb",
                    "models": [{
                        "id": "tarx-qwen2.5-7b-deep-Q4_K_M",
                        "filename": "tarx-qwen2.5-7b-deep-Q4_K_M.gguf",
                        "artifact_present": False,
                        "fits_ram_gb": 16,
                    }],
                }],
            })
            return
        self.send_response(404)
        self.end_headers()

    def do_POST(self):
        if self.path == "/api/v1/mesh/join":
            self._json(200, {
                "ok": True,
                "joined": True,
                "node_id": "node-fixture",
                "kind": "enrolled_node",
                "provider_list": "/api/v1/providers",
                "model": {"id": "tarx-qwen2.5-7b-deep-Q4_K_M"},
            })
            return
        self.send_response(404)
        self.end_headers()

    def log_message(self, *args):
        return

HTTPServer(("127.0.0.1", port), H).serve_forever()
PY
HP=$!
i=0
ready=0
while [ $i -lt 50 ]; do
  if curl -sf "http://127.0.0.1:${TARX_MESH_PORT}/health" >/dev/null 2>&1; then
    ready=1
    break
  fi
  i=$((i + 1))
  sleep 0.1
done
[ "$ready" = "1" ] || { printf 'mesh fixture did not listen\n' >&2; exit 1; }

join_out=$("$TARX" mesh join)
printf '%s\n' "$join_out" | grep -q 'node-fixture' || {
  printf 'join did not print node id\n%s\n' "$join_out" >&2
  exit 1
}
printf '%s\n' "$join_out" | grep -qi 'stub' || true

prov_out=$("$TARX" mesh providers)
printf '%s\n' "$prov_out" | grep -q 'tarx-qwen2.5-7b-deep-Q4_K_M' || {
  printf 'providers missing Q4 model id\n%s\n' "$prov_out" >&2
  exit 1
}
printf '%s\n' "$prov_out" | grep -q 'enrolled_node' || {
  printf 'providers missing enrolled kind\n%s\n' "$prov_out" >&2
  exit 1
}

help_out=$("$TARX" help)
printf '%s\n' "$help_out" | grep -q 'mesh install' || {
  printf 'help missing mesh install\n' >&2
  exit 1
}
printf '%s\n' "$help_out" | grep -q 'Desktop/tarx-mesh' && {
  printf 'help still documents Desktop/tarx-mesh\n' >&2
  exit 1
}

printf 'mesh-join tests passed\n'
