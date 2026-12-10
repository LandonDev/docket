#!/bin/bash
# Installs the nightly backup job for this Mac user: copies backup.sh to
# ~/.local/bin/tempcode-backup and loads the launchd agent (daily in the 3
# o'clock hour, at a minute drawn from this Mac's environment id, so his Macs
# do not all reach the repo at once; launchd runs a missed slot at the next
# wake). Re-run after editing backup.sh.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
data=${TEMP_CODE_DATA:-"$HOME/Library/Application Support/temp-code"}
env_id=$(sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\(env_[^"]*\)".*/\1/p' "$data/environment.json" 2>/dev/null || true)
env_id=${env_id%%$'\n'*}
[[ -n $env_id ]] || { echo "ERROR: no environment id in $data/environment.json: open Docket once first" >&2; exit 1; }
minute=$(( $(printf '%s' "$env_id" | cksum | cut -d' ' -f1) % 60 ))
label=dev.landon.tempcode.backup
plist="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$HOME/.local/bin" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
install -m 755 "$here/backup.sh" "$HOME/.local/bin/tempcode-backup"
sed -e "s#HOME_DIR#$HOME#g" -e "s#<integer>MINUTE</integer>#<integer>$minute</integer>#" "$here/$label.plist" > "$plist"
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
launchctl print "gui/$(id -u)/$label" | grep -E 'state|program' | head -3
echo "installed $label at 3:$(printf '%02d' "$minute"); run now with: launchctl kickstart gui/$(id -u)/$label"
