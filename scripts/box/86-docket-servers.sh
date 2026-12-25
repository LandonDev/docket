#!/usr/bin/env bash
# The Servers service on the box (docs/agents/servers.md "The process"): SSH connections, keys and commands, in a
# process of a Linux user of its own, so no thread's shell reads a key and no restart of Docket ends a session.
# Re-runnable, and it never restarts a service that runs: a restart ends his open terminals. A changed unit counts from
# the next start.
#
# From his Mac, in a checkout of master, once a release that carries the service is published:
#   scripts/box/apply.sh --from 86 --through 86
set -euo pipefail
source "$(dirname "$0")/lib.sh"
SERVICE_USER=docket-servers
LIB=/usr/local/lib/docket-servers

[[ -x /usr/bin/node && $(stat -Lc %U /usr/bin/node) == root ]] || die '/usr/bin/node is missing or not root’s (stage 50)'
getent group agents >/dev/null || die 'no agents group (stage 40)'

# -- a user nobody signs in as, in no group of the threads'. The unit alone gives its process the agents group, for the
#    socket Docket opens; its folder shuts the group out.
if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --home-dir /var/lib/docket-servers --shell /usr/sbin/nologin "$SERVICE_USER"
  changed "user $SERVICE_USER"
else skip "user $SERVICE_USER"; fi
[[ $(id -nG "$SERVICE_USER") == "$SERVICE_USER" ]] || die "$SERVICE_USER is in a group beyond its own"

# -- the code: one file of a published release, root's alone to write.
put /usr/local/sbin/docket-servers-update 755 < "$BOX_DIR/docket-servers-update.sh"
/usr/local/sbin/docket-servers-update "${DOCKET_SERVERS_VERSION:-}"

put /etc/systemd/system/docket-servers.service <<EOF
[Unit]
Description=Docket Servers: SSH connections, keys and commands
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=$SERVICE_USER
Group=agents
# Its folder is 0700: the group is for the socket, 0660 in a folder the group may enter.
StateDirectory=docket-servers
StateDirectoryMode=0700
RuntimeDirectory=docket-servers
RuntimeDirectoryMode=0750
Environment=DOCKET_SERVERS_DIR=/var/lib/docket-servers
Environment=DOCKET_SERVERS_SOCKET=/run/docket-servers/service.sock
Environment=DOCKET_SERVERS_KEPT=1
Environment=HOME=/var/lib/docket-servers
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning --max-old-space-size=2048 $LIB/serversServiceProcess.js
# It ends itself when Docket asks, and when newer code stands in its file and nothing is open.
Restart=always
RestartSec=1
TimeoutStopSec=30
# Not in agents.slice: a busy night of threads slows no keystroke, and no limit or kill of theirs reaches it.
Slice=system.slice
CPUWeight=500
MemoryHigh=2G
MemoryMax=3G
MemorySwapMax=0
TasksMax=64
LimitNOFILE=65536
# A crash writes no memory to the disk: keys may be in it. 0 stops a core file alone: where the kernel hands cores to a
# program (Ubuntu's apport), only 1 stops it, and no file is that small.
LimitCORE=1
UMask=0077
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
InaccessiblePaths=-/srv
PrivateTmp=yes
PrivateDevices=yes
ProtectProc=invisible
ProtectClock=yes
ProtectHostname=yes
ProtectControlGroups=yes
ProtectKernelLogs=yes
ProtectKernelModules=yes
ProtectKernelTunables=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
SystemCallArchitectures=native

[Install]
WantedBy=multi-user.target
EOF
if ((FILE_CHANGED)); then systemctl daemon-reload; changed 'docket-servers unit loaded'; fi
systemd-analyze verify /etc/systemd/system/docket-servers.service

# -- what lives elsewhere and knows of it: the nightly backup takes its folder, box-update brings its newer code. Both
#    call the snapshot script of their own release, so it comes first: an older one refuses box-update's third argument.
put /usr/local/sbin/box-sqlite-snapshot 750 < "$BOX_DIR/sqlite-snapshot.sh"
put /usr/local/sbin/box-sqlite-restore 755 < "$BOX_DIR/sqlite-restore.py"
put /usr/local/sbin/box-backup 750 < "$BOX_DIR/restic-backup.sh"
put /usr/local/sbin/box-update 755 < "$BOX_DIR/box-update.sh"

if ! systemctl is-active --quiet docket-servers && systemctl is-failed --quiet docket-servers; then systemctl reset-failed docket-servers; fi
service_on docket-servers
for _ in $(seq 50); do [[ -S /run/docket-servers/service.sock ]] && break; sleep 0.2; done
[[ -S /run/docket-servers/service.sock ]] || { journalctl -u docket-servers -n 20 --no-pager >&2; die 'docket-servers does not listen'; }
[[ $(stat -c '%a:%U:%G' /run/docket-servers/service.sock) == "660:$SERVICE_USER:agents" ]] || die 'its socket is not 0660 for agents'
[[ $(stat -c '%a:%U' /var/lib/docket-servers) == "700:$SERVICE_USER" ]] || die 'its folder is not 0700'
if runuser -u agents -- ls /var/lib/docket-servers >/dev/null 2>&1; then die 'agents can read its folder'; fi
runuser -u agents -- test -w /run/docket-servers/service.sock || die 'Docket cannot open its socket'
echo "PASS: docket-servers $(cat "$LIB/version") runs as $SERVICE_USER, its folder closed to agents"
