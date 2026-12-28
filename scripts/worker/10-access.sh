#!/usr/bin/env bash
# Key-only root login, the name, the clock and Ubuntu's own updates (the box's stage 10), after two ways in are proved.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
auth=/root/.ssh/authorized_keys
if ((!DRY_RUN)); then install -d -m 700 /root/.ssh; touch "$auth"; chmod 600 "$auth"; fi
while IFS= read -r key; do
  if grep -qF "$(awk '{print $1" "$2}' <<<"$key")" "$auth" 2>/dev/null; then skip "key $(ssh-keygen -lf - <<<"$key" | awk '{print $2}')"
  elif ((DRY_RUN)); then would "let in $(ssh-keygen -lf - <<<"$key" | awk '{print $2}')"
  else printf '%s\n' "$key" >> "$auth"; changed "let in $(ssh-keygen -lf - <<<"$key" | awk '{print $2}')"; fi
done < "$KEYS_FILE"
proved=$( [[ -f $auth ]] && keys_that_logged_in "$auth" | wc -l || echo 0)
if ((proved < 2 && !(proved == 1 && CONSOLE))); then
  if ((DRY_RUN)); then echo "NOTICE: $proved of 2 ways in are proved so far; the real run stops here until both are"
  else
    echo "$proved of 2 ways in are proved. Every key that may come in:" >&2
    ssh-keygen -lf "$auth" >&2 || true
    die 'Log in once with a second key (or open the provider console and pass --console), then run the same command again. Passwords and the firewall are as they were.'
  fi
else echo "PASS: ways in proved: $proved key(s)$( ((CONSOLE)) && echo ' and the console')"; fi
if ((DRY_RUN)); then
  would "turn off passwords in sshd, name the machine $HOST_NAME, set New York time, install Ubuntu's updates, security updates daily"
  exit 0
fi
# Both this and the firewall go back by themselves unless a new login follows (setup.sh confirm_access).
install -d -m 755 /usr/local/lib/docket-worker
put /usr/local/lib/docket-worker/undo-access 755 < "$WORKER_DIR/undo-access.sh"
if [[ ! -f /etc/ssh/sshd_config.d/00-box-baseline.conf ]] || ! ufw status 2>/dev/null | grep -q '^Status: active'; then
  systemctl stop "$UNDO.timer" "$UNDO.service" 2>/dev/null || true
  systemctl reset-failed "$UNDO.service" 2>/dev/null || true
  # Ubuntu's first upgrade runs in this stage: the 15 minutes start again when stage 20 ends.
  systemd-run --quiet --unit="$UNDO" --on-active=60min /usr/local/lib/docket-worker/undo-access
  date +%s > "$STATE/access-changed"
fi
# A provider's image has cloud-init, which puts the provider's name back at every boot.
if [[ -d /etc/cloud/cloud.cfg.d ]]; then printf 'preserve_hostname: true\n' | put /etc/cloud/cloud.cfg.d/99-docket-worker.cfg; fi
# Ubuntu's own 6.8 kernel, as on the box, before the upgrade below could bring a newer HWE one: under 7.0.0-56 Docket's
# AppArmor profile does not attach (profile-attaches.sh). One already installed still boots first: the runbook says how to leave it.
mapfile -t hwe < <(dpkg-query -W -f '${db:Status-Status} ${Package}\n' 'linux-*-hwe-24.04*' 2>/dev/null | awk '$1 == "installed" {print $2}')
if ((${#hwe[@]})); then
  [[ -f $STATE/hwe-held ]] || apt-get update
  packages linux-generic
  apt-mark hold "${hwe[@]}" > "$STATE/hwe-held"
  echo "NOTICE: kept off newer HWE kernels: ${hwe[*]}"
fi
cp "$auth" "$WORKER_DIR/../box/root-key.pub"
BOX_KEY_VERIFIED=1 bash "$WORKER_DIR/../box/10-access.sh"
