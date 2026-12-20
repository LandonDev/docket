#!/bin/bash
# The browser proof's instance (scripts/browser-proof/README.md): the fixture sites, a seeded scratch profile, and an
# isolated instance of this tree's own build on it, in One Docket. Never the installed app, its data or its vault: the
# instance has its own userData and its own Aliax folder, and every variable an agent's shell or the owner's app would
# hand it is taken out (the hub's and the push service's keys among them, and the marks the installed app's process
# guard sweeps by). Run it as a tracked background job: it waits on its children, and a detached instance is swept.
#
#   scripts/browser-proof/launch.sh [dir]      default /tmp/b2-proof; writes the pids to stop it by
set -uo pipefail
P="${1:-/tmp/b2-proof}"
DEBUG="${PROOF_PORT:-9347}"
INSPECT="${PROOF_INSPECT_PORT:-9348}"
TREE="$(cd "$(dirname "$0")/../.." && pwd -P)"
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:$PATH"
# A port another instance holds is another thread's: never taken for ours, never waited on.
if lsof -nP -iTCP:"$DEBUG" -iTCP:"$INSPECT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $DEBUG or $INSPECT is held by another process; set PROOF_PORT and PROOF_INSPECT_PORT" >&2
  exit 1
fi
[ -s "$TREE/out/main/boot.js" ] || { echo "no build: run electron-vite build in $TREE first" >&2; exit 1; }
mkdir -p "$P/work"
CLEAN=()
while IFS= read -r name; do CLEAN+=(-u "$name"); done < <(env | cut -d= -f1 | grep -E '^(TEMP_CODE_|CLAUDE|ANTHROPIC_|ELECTRON_RUN_AS_NODE$)' || true)
cd "$TREE"
env "${CLEAN[@]}" node scripts/browser-proof/site.mjs "$P/site.json" > "$P/site.log" 2>&1 < /dev/null &
for _ in $(seq 1 20); do [ -s "$P/site.json" ] && break; sleep 0.2; done
env "${CLEAN[@]}" bun run script:browser-proof-seed -- --user-data "$P/data" --site "$P/site.json" --work "$P/work" | tail -1
env "${CLEAN[@]}" \
  TEMP_CODE_USER_DATA="$P/data" TEMP_CODE_ALIAX_DATA_DIR="$P/aliax" \
  TEMP_CODE_DEBUG_PORT="$DEBUG" TEMP_CODE_ONE_DOCKET_PROOF=1 \
  TEMP_CODE_BROWSER_ON_DEBUG_PORT=1 TEMP_CODE_BROWSER_PROOF=1 \
  ELECTRON_CLI_ARGS="[\"--disable-backgrounding-occluded-windows\",\"--disable-renderer-backgrounding\",\"--inspect=$INSPECT\"]" \
  node_modules/.bin/electron-vite preview --skipBuild > "$P/dev.log" 2>&1 < /dev/null &
echo "$!" > "$P/dev.pid"
for _ in $(seq 1 60); do
  sleep 2
  if curl -s "http://127.0.0.1:$DEBUG/json/list" 2>/dev/null | grep -q '"type": "page"'; then break; fi
done
WINDOW="$(lsof -nP -t -iTCP:"$DEBUG" -sTCP:LISTEN | head -1)"
if [ -z "$WINDOW" ] || ! ps -o command= -p "$WINDOW" | grep -q "$TREE/node_modules/electron/"; then
  echo "no window of this tree's on $DEBUG; see $P/dev.log" >&2
else
  echo "$WINDOW" > "$P/window.pid"
  echo "site $(/usr/bin/python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['pid'])" "$P/site.json") dev $(cat "$P/dev.pid") window $WINDOW port $DEBUG inspect $INSPECT"
fi
wait
