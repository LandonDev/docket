#!/usr/bin/env bash
# The Windows rig's proof of a folder between two computers (scripts/rig/rDriveFolder.proof.ts): shares a scratch folder
# of the guest's as TCPROOF (the admin), maps it as R: on tcuser's desktop over SMB, and runs Docket's own folder carry
# there under Bun, the PC's library on R:. Needs the rig up (scripts/win-vm/up.sh) and bun.exe for Windows at $BUN_WIN;
# never the standing machine.
#   BUN_WIN=/path/bun.exe scripts/proof-r-drive-folder.sh
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
vm="$here/scripts/win-vm"
out="$(mktemp -d)"
bun build "$here/scripts/rig/rDriveFolder.proof.ts" --target=bun --outfile "$out/rfolder.js" >/dev/null
"$vm/ssh.sh" -a --ps 'New-Item -ItemType Directory -Force C:\tcproof-share | Out-Null; if (-not (Get-SmbShare -Name TCPROOF -ErrorAction SilentlyContinue)) { New-SmbShare -Name TCPROOF -Path C:\tcproof-share -FullAccess Everyone | Out-Null }; icacls C:\tcproof-share /grant "Users:(OI)(CI)M" | Out-Null' >/dev/null
"$vm/ssh.sh" 'if not exist tc-proof mkdir tc-proof' >/dev/null
"$vm/scp.sh" "$out/rfolder.js" "$BUN_WIN" guest:tc-proof/ >/dev/null
printf '@echo off\r\nnet use R: /delete /y >nul 2>&1\r\nnet use R: \\\\localhost\\TCPROOF /persistent:no >nul || exit /b 2\r\n"%%USERPROFILE%%\\tc-proof\\bun.exe" "%%USERPROFILE%%\\tc-proof\\rfolder.js" > "%%USERPROFILE%%\\tc-proof\\rfolder.log" 2>&1\r\nset rc=%%errorlevel%%\r\nnet use R: /delete /y >nul 2>&1\r\nexit /b %%rc%%\r\n' > "$out/rfolder.cmd"
"$vm/scp.sh" "$out/rfolder.cmd" guest:tc-proof/ >/dev/null
rc=0
"$vm/run-in-session.sh" --wait --timeout 420 '%USERPROFILE%\tc-proof\rfolder.cmd' || rc=$?
"$vm/scp.sh" guest:tc-proof/rfolder.log "$out/" >/dev/null 2>&1 && cat "$out/rfolder.log"
rm -rf "$out"
exit "$rc"
