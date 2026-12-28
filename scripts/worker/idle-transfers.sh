#!/bin/bash
# Docket leaves file-transfer sessions (sftp-server) open; ten fill an SSH connection and new commands are refused (Dec 28).
# Ends those over an hour old that moved no byte in 20 s. Remove with: systemctl disable --now docket-idle-transfers.timer
io(){ awk '/rchar|wchar/{s+=$2} END{print s}' "/proc/$1/io" 2>/dev/null; }
P=$(ps -eo pid,etimes,comm | awk '$3=="sftp-server" && $2>3600{print $1}'); [ -n "$P" ] || exit 0
declare -A A; for p in $P; do A[$p]=$(io "$p"); done; sleep 20; k=0
for p in $P; do [ "$(cat /proc/$p/comm 2>/dev/null)" = sftp-server ] && [ "$(io "$p")" = "${A[$p]}" ] && kill "$p" && k=$((k+1)); done
echo "ended $k idle transfer sessions"
