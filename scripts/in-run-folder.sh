#!/bin/sh
# Runs a command in a temp folder of its own (scripts/lib/inRunFolder.ts). The gate's children may have no ~/.bun/bin on PATH.
bun=$(command -v bun || echo "$HOME/.bun/bin/bun")
exec "$bun" "$(dirname "$0")/lib/inRunFolder.ts" "$@"
