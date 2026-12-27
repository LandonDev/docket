#!/usr/bin/env bash
# Can this machine be trusted? Run as root before the setup: hardware-check.sh short | long | status
#   short   about 10 minutes, for a new machine
#   long    about 8 hours, for one that has crashed before (--minutes N changes either)
# CPU, memory and disks are listed, the disks' own health is read, every core and most of the memory is worked and
# checked for wrong answers, and the kernel's log is searched for hardware errors. It runs as a service, so a lost
# connection does not stop it; `status` says how it stands. A machine that restarts on the way has failed.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
REPORT=$STATE/hardware.txt
UNIT=docket-hardware-check
bad() { echo "FAIL: $*"; echo "$*" >> "$STATE/hardware.failed"; }
# An empty floppy or a console's virtual CD reads as an error on every look: not the machine's.
kernel_errors() { # <journalctl range…>
  journalctl -k -o short-iso --no-pager "$@" 2>/dev/null |
    grep -iE 'hardware error|machine check|mce: .*(error|bank)|EDAC .*(error|CE |UE )|I/O error|nvme.*(timeout|reset|abort|controller is down)|ata[0-9.]+: .*(failed|error|hard reset)|soft lockup|hard lockup|Oops|general protection|segfault at .*stress-ng|critical temperature|clock throttled|out of memory|PCIe Bus Error.*(Uncorrected|Fatal)' |
    grep -vE 'dev (fd|sr)[0-9]' || true
}
status() {
  local began
  if [[ -f $STATE/hardware.passed && ! -f $STATE/hardware.running ]]; then echo "PASS: $(cat "$STATE/hardware.passed") check, $(date -r "$STATE/hardware.passed")"; return 0; fi
  if [[ -f $STATE/hardware.running ]]; then
    read -r began _ < "$STATE/hardware.running"
    if [[ $began != "$(cat /proc/sys/kernel/random/boot_id)" ]]; then echo 'FAIL: the machine restarted during the check'; return 1; fi
    if systemctl is-active --quiet "$UNIT"; then echo "RUNNING: $(tail -n 1 "$REPORT")"; return 3; fi
    echo 'FAIL: the check stopped before its end'; return 1
  fi
  if [[ -s $STATE/hardware.failed ]]; then sed 's/^/FAIL: /' "$STATE/hardware.failed"; return 1; fi
  echo 'No check has run here'; return 1
}
disks() {
  local disk out
  for disk in $(lsblk -dno NAME,TYPE | awk '$2=="disk" && $1 !~ /^(zram|loop|fd|sr)/ {print $1}'); do
    echo "-- /dev/$disk: $(lsblk -dno SIZE,MODEL "/dev/$disk" | xargs)"
    out=$(smartctl -H -A -l error "/dev/$disk" 2>&1) || true
    grep -E 'overall-health|Percentage Used|Available Spare:|Media and Data|Error Information Log|Power On Hours|Temperature:|Reallocated_Sector|Current_Pending|Offline_Uncorrectable|Unsafe Shutdowns' <<<"$out" || echo '   no SMART data (a virtual disk has none)'
    if grep -qE 'overall-health.*FAILED' <<<"$out"; then bad "/dev/$disk says its own health is failing"; fi
    if (($(sed -nE 's/^Media and Data Integrity Errors: *([0-9,]+).*/\1/p' <<<"$out" | tr -d , | head -1 | grep . || echo 0) > 0)); then bad "/dev/$disk has media errors"; fi
    if (($(sed -nE 's/^Percentage Used: *([0-9]+)%.*/\1/p' <<<"$out" | head -1 | grep . || echo 0) >= 80)); then bad "/dev/$disk is worn 80% or more"; fi
    if awk '/Reallocated_Sector_Ct|Current_Pending_Sector|Offline_Uncorrectable/ && $10 > 0 {found=1} END {exit !found}' <<<"$out"; then bad "/dev/$disk has bad sectors"; fi
  done
}
work() { # <what> <minutes> <stress-ng arguments…>
  local what=$1 minutes=$2; shift 2
  echo "$(date +%T) $what, $minutes min"
  stress-ng --timeout "${minutes}m" --verify --metrics-brief "$@" 2>&1 | tail -n 6 || bad "$what: a wrong answer or a stopped worker"
}
check() {
  local kind=$1 minutes=$2 began errors part
  began=$(date '+%F %T')
  echo "== $kind check, $minutes minutes, begun $(date)"
  lscpu | grep -E '^(Model name|CPU\(s\)|CPU max MHz)' || true
  free -g | awk '/^Mem:/ {print "Memory: " $2 " GiB"}'
  dmidecode -t memory 2>/dev/null | grep -E '^\s+(Size: [0-9]|Speed|Configured Memory Speed|Error Correction)' | sort | uniq -c || true
  disks
  echo '-- hardware errors in the kernel log before the check'
  errors=$(kernel_errors --since -90d); printf '%s\n' "${errors:-none}" | tail -n 40
  if grep -qiE 'hardware error|machine check|EDAC .*UE |Uncorrected|Fatal' <<<"$errors"; then bad 'the kernel log already holds a hardware error'; fi
  part=$((minutes / 5)); ((part >= 1)) || part=1
  work 'every core, all methods' $((part * 2)) --cpu 0 --cpu-method all
  work 'memory, 80% of it' $((part * 2)) --vm "$(nproc)" --vm-bytes 80% --vm-method all --vm-keep
  # Cores, memory and disk at once, as threads use them.
  work 'cores, memory and disk together' "$part" --matrix "$(nproc)" --vm "$((($(nproc) + 3) / 4))" --vm-bytes 40% --hdd 2 --hdd-bytes 2G --temp-path /var/tmp
  echo '-- hardware errors during the check'
  errors=$(kernel_errors --since "$began"); printf '%s\n' "${errors:-none}"
  [[ -z $errors ]] || bad 'the kernel logged errors during the check'
  disks > /dev/null
  rm -f "$STATE/hardware.running"
  if [[ -s $STATE/hardware.failed ]]; then echo "== FAIL"; return 1; fi
  echo "$kind" > "$STATE/hardware.passed"
  echo "== PASS: $kind check"
}
why=$(not_a_worker); [[ -z $why ]] || die "Not checked: $why."
kind=${1:-}; shift || true
minutes=; if [[ ${1:-} == --minutes ]]; then minutes=${2:?}; [[ $minutes =~ ^[0-9]+$ ]] || exit 2; fi
case $kind in
  status) status ;;
  short | long)
    [[ -n $minutes ]] || { [[ $kind == long ]] && minutes=480 || minutes=10; }
    # A new machine has not read Ubuntu's package lists yet.
    apt-cache show stress-ng >/dev/null 2>&1 || apt-get update -q
    packages stress-ng smartmontools dmidecode
    systemctl is-active --quiet "$UNIT" && die 'A check already runs: hardware-check.sh status'
    rm -f "$STATE/hardware.passed" "$STATE/hardware.failed"
    echo "$(cat /proc/sys/kernel/random/boot_id) $kind" > "$STATE/hardware.running"
    systemctl reset-failed "$UNIT" 2>/dev/null || true
    systemd-run --quiet --collect --unit="$UNIT" --setenv=STATE="$STATE" bash -c 'exec bash "$1" run-now "$2" "$3" > "$4" 2>&1' bash "$(readlink -f "$0")" "$kind" "$minutes" "$REPORT"
    echo "The $kind check runs for about $minutes minutes. See it: bash $(readlink -f "$0") status; its report: $REPORT" ;;
  run-now) check "$1" "$2" ;;
  *) sed -n '2,8s/^# \{0,1\}//p' "$0"; exit 2 ;;
esac
