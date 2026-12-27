#!/usr/bin/env bash
# Old build output goes by itself (worker-clean.py), so build folders cannot fill the disk.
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
if ((reload)); then run systemctl daemon-reload; fi
service_on docket-worker-clean.timer
