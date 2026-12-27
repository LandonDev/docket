#!/usr/bin/env bash
# Is this a machine the kit can set up? Reads only.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
[[ $(uname -m) == x86_64 ]] || die 'An x86_64 machine is needed'
[[ $(ps -o comm= -p 1) == systemd && -f /sys/fs/cgroup/cgroup.controllers ]] || die 'systemd with cgroup v2 is needed'
ports=$(/usr/sbin/sshd -T | awk '$1=="port" {print $2}' | tr '\n' ' ')
[[ $ports == '22 ' ]] || die "sshd listens on $ports: the kit opens port 22 alone"
read -r keep cap tasks swap < <(fence_numbers "$(ram_bytes)" "$(nproc)")
echo "CPU: $(lscpu | sed -n 's/^Model name: *//p'), $(nproc) threads"
echo "Memory: $((keep + cap)) GiB; agents get $cap, the system keeps $keep, swap $swap; $tasks tasks"
free=$(df --output=avail -B1G / | tail -1 | tr -d ' ')
echo "Disk: $free GiB free on /"
if command -v vgs >/dev/null; then vgs --noheadings --units g -o vg_name,vg_free 2>/dev/null | sed 's/^/LVM: /' || true; fi
((free >= 20)) || die 'Less than 20 GiB free on /'
((free >= 200)) || echo 'NOTICE: under 200 GiB free on /: stage 30 grows an LVM root; a second disk is not used'
curl -fsS --max-time 15 -o /dev/null https://github.com || die 'No way out to github.com'
echo 'PASS: this machine can be a worker'
