#!/usr/bin/env bash
# SSH alone comes in, and fail2ban watches it (the box's stage 20).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
if ((DRY_RUN)); then packages ufw fail2ban; would 'deny all incoming but 22/tcp, enable ufw and fail2ban'; exit 0; fi
shut=1; ufw status 2>/dev/null | grep -q '^Status: active' || shut=0
bash "$WORKER_DIR/../box/20-firewall.sh"
if [[ -f $STATE/access-changed ]] || ((!shut)); then
  systemctl stop "$UNDO.timer" 2>/dev/null || true
  systemd-run --quiet --unit="$UNDO" --on-active=15min /usr/local/lib/docket-worker/undo-access
  date +%s > "$STATE/access-changed"
fi
