#!/bin/sh
# Test native/tc-computer-win (bun run computer:test:win), the Windows
# computer-use service, on the host it runs on: the pure parts (the wire, the
# door, the steps' rules, the video wire) build and run anywhere. The gate's
# children get the caller's PATH, which may lack ~/.cargo/bin, so cargo is
# looked for there too, and a host without it fails rather than pass judging
# nothing.
set -e
here=$(cd "$(dirname "$0")" && pwd)
cargo=$(command -v cargo || true)
[ -n "$cargo" ] || cargo="$HOME/.cargo/bin/cargo"
if [ ! -x "$cargo" ]; then
  echo "computer:test:win: cargo is missing (rustup, docs/agents/windows-build.md \"The tools\")" >&2
  exit 1
fi
cd "$here/../native/tc-computer-win"
exec "$cargo" test "$@"
