#!/usr/bin/env bash
# Does AppArmor put its temp-code profile on a program where Docket's Electron runs? Loaded is not enough: under Ubuntu's
# HWE kernel 7.0.0-56 the profile loads and no program gets it, so Electron has no sandbox and dies at its start.
set -euo pipefail
BUILDS=${BUILDS:-/srv/agents/temp-code-builds} CAT=${CAT:-/usr/bin/cat}
probe=$(mktemp -d "$(realpath "$BUILDS")/probe-XXXXXX")
trap 'rm -rf "$probe"' EXIT
program=$probe/node_modules/electron/dist/electron
mkdir -p "${program%/*}"
cp "$CAT" "$program"
# Text apart from the label's own trailing byte.
label=$("$program" /proc/self/attr/current | tr -d '\0') || label='no answer'
[[ $label == 'temp-code '* || $label == temp-code ]] && exit 0
echo "AppArmor's temp-code profile does not attach under kernel $(uname -r): a program at Docket's path is \"$label\". Boot Ubuntu's 6.8 kernel (docs/linux-worker-runbook.md, \"The kernel\"), then run the same command again." >&2
exit 1
