#!/usr/bin/env bash
# The file-name index an agent's whole-disk `find` answers from (docs/box.md "Finding a file by name"): plocate, a
# refresh as the agents user, and its timer. Re-runnable; nothing restarts, and the host uses the index from the first
# refresh on. To turn it off: systemctl disable --now docket-file-index.timer; rm /var/cache/docket-files/files.db
set -euo pipefail
source "$(dirname "$0")/lib.sh"
packages plocate
# The package's own index is root's, daily: nothing here reads it.
if [[ $(systemctl is-enabled plocate-updatedb.timer 2>/dev/null || true) != masked ]]; then
  systemctl mask --now plocate-updatedb.timer; changed 'masked plocate-updatedb.timer'
else skip 'plocate-updatedb.timer masked'; fi
put /usr/local/lib/temp-code/file-index 755 < "$BOX_DIR/file-index.sh"
put /etc/systemd/system/docket-file-index.service <<'EOF'
[Unit]
Description=Refresh the file-name index agents search
Documentation=file:///srv/agents/temp-code-builds/current/docs/box.md
[Service]
Type=oneshot
User=agents
Group=agents
Slice=agents.slice
ExecStart=/usr/local/lib/temp-code/file-index
# The index is a list of every path the agents user can see: that user's alone.
CacheDirectory=docket-files
CacheDirectoryMode=0700
UMask=0077
# Whatever else wants the disk or a CPU goes first.
Nice=19
IOSchedulingClass=idle
CPUWeight=1
IOWeight=1
# updatedb holds open every child of the folder it is in.
LimitNOFILE=1048576
TimeoutStartSec=2h
EOF
reload=$FILE_CHANGED
put /etc/systemd/system/docket-file-index.timer <<'EOF'
[Unit]
Description=Refresh the file-name index three hours after the last refresh ended
[Timer]
OnBootSec=10min
OnUnitInactiveSec=3h
AccuracySec=1min
[Install]
WantedBy=timers.target
EOF
((FILE_CHANGED == 0)) || reload=1
if ((reload)); then systemctl daemon-reload; changed 'file index units loaded'; fi
service_on docket-file-index.timer
if [[ ! -e /var/cache/docket-files/files.db ]]; then
  systemctl start --no-block docket-file-index.service; changed 'started the first index'
else skip 'file index'; fi
echo 'PASS: file index installed; see it with: systemctl status docket-file-index'
