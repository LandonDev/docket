#!/usr/bin/env bash
# The agents user and the fence around all it runs (docs/box.md "The host keeps its share"), sized for this machine:
# memory and tasks from its own RAM and CPUs, and the system and root's own login ahead of the agents.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
read -r keep cap tasks _ < <(fence_numbers "$(ram_bytes)" "$(nproc)")
echo "agents.slice: $cap GiB and $tasks tasks; $keep GiB stay for the system"
if id agents >/dev/null 2>&1; then
  skip 'user agents'
  [[ $(getent passwd agents | cut -d: -f6-7) == "$AGENTS_HOME:/bin/bash" ]] || die 'The agents user here has another home or shell'
else
  run useradd --system --user-group --create-home --home-dir "$AGENTS_HOME" --shell /bin/bash agents
fi
run install -d -o agents -g agents -m 750 /srv/agents "$AGENTS_HOME" /srv/agents/work
for group in sudo docker adm; do
  if id -nG agents 2>/dev/null | tr ' ' '\n' | grep -qx "$group"; then run gpasswd -d agents "$group"; fi
done
run loginctl enable-linger agents
reload=0
slice() { put "$1"; ((FILE_CHANGED == 0)) || reload=1; }
slice /etc/systemd/system/agents.slice <<EOT
[Unit]
Description=Agent workloads
[Slice]
MemoryHigh=infinity
MemoryMax=${cap}G
MemoryMin=$((cap >= 32 ? 2 : 0))G
MemoryLow=$((cap >= 32 ? 4 : 0))G
TasksMax=$tasks
CPUWeight=100
IOWeight=100
EOT
# sshd and root's own shell answer while the agents use every core.
for unit in system.slice user-0.slice; do
  slice "/etc/systemd/system/$unit.d/docket-worker.conf" <<'EOT'
[Slice]
CPUWeight=400
IOWeight=400
MemoryMin=512M
EOT
done
uid=$(id -u agents 2>/dev/null || echo 999)
slice "/etc/systemd/system/user@$uid.service.d/box.conf" <<'EOT'
[Service]
Slice=agents.slice
LimitNOFILE=1048576
EOT
# Last by name: a provider's /etc/sysctl.conf is read as 99-sysctl.conf and lowered these at each boot.
run rm -f /etc/sysctl.d/60-box-fleet.conf
put /etc/sysctl.d/zz-docket-worker.conf <<'EOT'
fs.inotify.max_user_watches=1048576
fs.inotify.max_user_instances=8192
fs.file-max=4194304
vm.max_map_count=1048576
net.core.somaxconn=4096
EOT
put /etc/security/limits.d/60-box-fleet.conf <<'EOT'
agents soft nofile 1048576
agents hard nofile 1048576
EOT
put /etc/systemd/journald.conf.d/docket-worker.conf <<'EOT'
[Journal]
Storage=persistent
SystemMaxUse=2G
EOT
((FILE_CHANGED == 0)) || run systemctl restart systemd-journald
run sysctl -q -p /etc/sysctl.d/zz-docket-worker.conf
if ((reload)); then
  run systemctl daemon-reload
  run systemctl start agents.slice
  run systemctl restart "user@$uid.service"
fi
