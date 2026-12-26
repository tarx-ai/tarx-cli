#!/bin/sh
# tarx help must print TARX canonical identifiers.
set -eu
ROOT=$(unset CDPATH; cd "$(dirname "$0")/.." && pwd)
HELP=$("$ROOT/tarx" help)
printf '%s\n' "$HELP" | grep -q 'Inference (tarx-local)' || {
  printf 'help missing tarx-local inference slot\n%s\n' "$HELP" >&2
  exit 1
}
printf '%s\n' "$HELP" | grep -q 'Embeddings (tarx-local)' || {
  printf 'help missing tarx-local embedding slot\n%s\n' "$HELP" >&2
  exit 1
}
printf '%s\n' "$HELP" | grep -q 'Docs: https://docs.tarx.com' || {
  printf 'help missing docs URL\n%s\n' "$HELP" >&2
  exit 1
}
printf '%s\n' "$HELP" | grep -q 'https://tarx.com/docs' && {
  printf 'help still prints the old docs URL\n%s\n' "$HELP" >&2
  exit 1
}
printf 'help names passed\n'
