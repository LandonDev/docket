#!/usr/bin/env bash
# Old build output goes by itself (worker-clean.py), so build folders cannot fill the disk; so do idle file sessions.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
put /usr/local/lib/docket-worker/worker-clean.py 755 < "$WORKER_DIR/worker-clean.py"
reload=0
put /etc/systemd/system/docket-worker-clean.service <<'EOT'
[Unit]
Description=Remove build output nobody used for days
[Service]
Type=oneshot
User=agents
Group=agents
Slice=agents.slice
ExecStart=/usr/bin/python3 -I /usr/local/lib/docket-worker/worker-clean.py /srv/agents/work
Nice=19
IOSchedulingClass=idle
CPUWeight=1
EOT
((FILE_CHANGED == 0)) || reload=1
put /etc/systemd/system/docket-worker-clean.timer <<'EOT'
[Unit]
Description=Remove build output nobody used for days
[Timer]
OnBootSec=20min
OnUnitInactiveSec=1h
[Install]
WantedBy=timers.target
EOT
((FILE_CHANGED == 0)) || reload=1
# Until the box's Servers service has "one SFTP session a wire" (docs/agents/linux-workers.md "Idle transfers"): then this goes.
put /usr/local/sbin/docket-idle-transfers 755 < "$WORKER_DIR/idle-transfers.sh"
put /etc/systemd/system/docket-idle-transfers.service <<'EOT'
[Unit]
Description=End file-transfer sessions Docket left open
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/docket-idle-transfers
EOT
((FILE_CHANGED == 0)) || reload=1
put /etc/systemd/system/docket-idle-transfers.timer <<'EOT'
[Unit]
Description=End file-transfer sessions Docket left open, every 15 minutes
[Timer]
OnBootSec=15min
OnUnitActiveSec=15min
[Install]
WantedBy=timers.target
EOT
((FILE_CHANGED == 0)) || reload=1
if ((reload)); then run systemctl daemon-reload; fi
service_on docket-worker-clean.timer
service_on docket-idle-transfers.timer
