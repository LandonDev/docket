#!/usr/bin/env bash
# The Windows rig's proof of a move out of a mapped drive (scripts/rig/rDriveMove.proof.ts): shares a scratch folder of
# the guest's as TCPROOF (the admin), maps it as R: on tcuser's desktop over SMB, and runs Docket's own copy and check
# there under Bun. Needs the rig up (scripts/win-vm/up.sh) and bun.exe for Windows at $BUN_WIN; never the standing machine.
#   BUN_WIN=/path/bun.exe scripts/proof-r-drive-move.sh
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
vm="$here/scripts/win-vm"
out="$(mktemp -d)"
bun build "$here/scripts/rig/rDriveMove.proof.ts" --target=bun --outfile "$out/rdrive.js" >/dev/null
"$vm/ssh.sh" -a --ps 'New-Item -ItemType Directory -Force C:\tcproof-share | Out-Null; if (-not (Get-SmbShare -Name TCPROOF -ErrorAction SilentlyContinue)) { New-SmbShare -Name TCPROOF -Path C:\tcproof-share -FullAccess Everyone | Out-Null }; icacls C:\tcproof-share /grant "Users:(OI)(CI)M" | Out-Null' >/dev/null
"$vm/ssh.sh" 'if not exist tc-proof mkdir tc-proof' >/dev/null
"$vm/scp.sh" "$out/rdrive.js" "$BUN_WIN" guest:tc-proof/ >/dev/null
printf '@echo off\r\nnet use R: /delete /y >nul 2>&1\r\nnet use R: \\\\localhost\\TCPROOF /persistent:no >nul || exit /b 2\r\n"%%USERPROFILE%%\\tc-proof\\bun.exe" "%%USERPROFILE%%\\tc-proof\\rdrive.js"\r\nset rc=%%errorlevel%%\r\nnet use R: /delete /y >nul 2>&1\r\nexit /b %%rc%%\r\n' > "$out/rdrive.cmd"
"$vm/scp.sh" "$out/rdrive.cmd" guest:tc-proof/ >/dev/null
"$vm/run-in-session.sh" --wait --timeout 600 '%USERPROFILE%\tc-proof\rdrive.cmd'
rm -rf "$out"
