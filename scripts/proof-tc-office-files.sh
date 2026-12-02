#!/usr/bin/env bash
# The Windows rig's proof of tc-office's delete and rename (native/tc-office-win/proof/FilesProof.cs): copies the
# helper's source and the proof into tcuser's home, compiles them with Windows' own csc over SSH, and runs the proof
# on tcuser's desktop (the Restart Manager refuses SSH's network logon; the helper itself runs on the desktop).
# Needs the rig up (scripts/win-vm/up.sh); never the standing machine.
#   scripts/proof-tc-office-files.sh
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
vm="$here/scripts/win-vm"
"$vm/ssh.sh" 'if not exist tc-proof mkdir tc-proof' >/dev/null
"$vm/ssh.sh" 'if exist "%USERPROFILE%\TempCode proof library" (icacls "%USERPROFILE%\TempCode proof library" /reset /t /q & attrib -r "%USERPROFILE%\TempCode proof library\*" /s /d & rd /s /q "%USERPROFILE%\TempCode proof library")' >/dev/null || true
"$vm/scp.sh" "$here/native/tc-office-win/TcOffice.cs" "$here/native/tc-office-win/proof/FilesProof.cs" guest:tc-proof/ >/dev/null
"$vm/ssh.sh" 'cd tc-proof && C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:exe /r:System.Core.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /main:TcOfficeProof.Proof /out:files-proof.exe TcOffice.cs FilesProof.cs'
"$vm/run-in-session.sh" --wait --timeout 300 '%USERPROFILE%\tc-proof\files-proof.exe'
