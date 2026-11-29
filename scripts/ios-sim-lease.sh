#!/bin/bash
# One run at a time on a simulator: a build's own proofs follow one another on its device.
# Two builds on two simulators never wait for each other: the lease is keyed by the simulator.
#
#   scripts/ios-sim-lease.sh [--wait SECONDS] [--erase] <who> -- <command> [args…]
#   scripts/ios-sim-lease.sh --status
#
# The lease is a directory, /tmp/docket-sim.<key>.lease, where <key> is TC_SIM_LEASE_KEY, else
# the TC_SIM_UDID the run was given, else `any` (TC_SIM_LEASE names the whole path; the tests
# do). `mkdir` takes it, the `owner` file inside says who holds it and since when, and removing
# the directory frees it. This script is the one way to hold it: it takes the lease, runs
# the command, and frees it when the command ends or a signal ends this script, so a build,
# its simulator and its test server never overlap another run on the same device. Give each
# build a simulator of its own and keep to it; do not boot a pile of them.
#
#   <who>      a name a person can read in `--status`: the thread and the set ("phone-ui shell").
#   --wait N   how long to wait for a held lease (default 3600 s; 0 fails at once, exit 75).
#   --erase    with TC_SIM_UDID set: shut that simulator down and erase it before the command,
#              so no pairing, appearance or text size carries over from the last holder.
#
# With TC_SIM_UDID set the script shuts that simulator down before it frees the lease: the
# lease covers the device from boot to shutdown. It never touches a device it was not given.
#
# A command run under the lease sees TC_SIM_LEASE_HELD (the lease's path); the script run
# again inside it (a wrapped proof that calls a wrapped build) runs its command directly.
#
# A stale lease: the holder was killed before it could free. Another caller takes it over
# only when the owner file names a pid that is gone AND no process is left in the group the
# command ran in. An owner file with no pid (a lease made by hand with mkdir) is never taken
# over: remove the directory yourself once its jobs are done.
#
# Exit status: the command's own; 75 when the wait ran out; 2 for a bad call.
set -u
LEASE=${TC_SIM_LEASE:-/tmp/docket-sim.${TC_SIM_LEASE_KEY:-${TC_SIM_UDID:-any}}.lease}
POLL=${TC_SIM_LEASE_POLL:-5}
wait_for=3600
erase=0

owner_field() { sed -n "s/^$1: //p" "$LEASE/owner" 2>/dev/null | head -1; }
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
group_alive() { [ -n "$1" ] && kill -0 -- "-$1" 2>/dev/null; }

status() {
  if [ -d "$LEASE" ]; then
    echo "held: $LEASE"
    cat "$LEASE/owner" 2>/dev/null || echo "who: unknown (no owner file)"
  else
    echo "free: $LEASE"
  fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --status) status; exit 0 ;;
    --wait) wait_for=${2:?ios-sim-lease: --wait needs seconds}; shift 2 ;;
    --erase) erase=1; shift ;;
    --) break ;;
    -*) echo "ios-sim-lease: unknown option $1" >&2; exit 2 ;;
    *) break ;;
  esac
done
who=${1:-}
[ -n "$who" ] && [ "${2:-}" = "--" ] && [ $# -ge 3 ] || { echo "usage: ios-sim-lease.sh [--wait SECONDS] [--erase] <who> -- <command> [args…]" >&2; exit 2; }
shift 2

# Already inside this lease: the outer call holds it and will free it.
if [ "${TC_SIM_LEASE_HELD:-}" = "$LEASE" ]; then exec "$@"; fi

# Take over a lease whose holder and jobs are gone. One caller at a time decides, under
# its own short lock, and reads the owner again inside it: two waiters never both clear.
takeover() {
  local pid group cleared=1
  mkdir "$LEASE.takeover" 2>/dev/null || return 1
  pid=$(owner_field pid); group=$(owner_field group)
  if [ -n "$pid" ] && ! alive "$pid" && ! group_alive "$group"; then
    echo "ios-sim-lease: taking over a stale lease ($(owner_field who), pid $pid gone)" >&2
    rm -rf "$LEASE"
    cleared=0
  fi
  rmdir "$LEASE.takeover" 2>/dev/null
  return "$cleared"
}

waited=0
told=0
until mkdir "$LEASE" 2>/dev/null; do
  takeover && continue
  if [ "$waited" -ge "$wait_for" ]; then
    echo "ios-sim-lease: $LEASE is still held after ${waited}s" >&2
    status >&2
    exit 75
  fi
  [ "$told" = 1 ] || { echo "ios-sim-lease: waiting for $(owner_field who || true) (since $(owner_field since))" >&2; told=1; }
  sleep "$POLL"
  waited=$((waited + POLL))
done

child=""
free() {
  trap - EXIT
  if [ -n "$child" ] && group_alive "$child"; then
    kill -TERM -- "-$child" 2>/dev/null
    for _ in 1 2 3 4 5 6 7 8 9 10; do group_alive "$child" || break; sleep 1; done
    group_alive "$child" && kill -KILL -- "-$child" 2>/dev/null
  fi
  if [ -n "${TC_SIM_UDID:-}" ] && command -v xcrun >/dev/null 2>&1; then
    xcrun simctl shutdown "$TC_SIM_UDID" >/dev/null 2>&1 || true
  fi
  # Free only a lease that is still ours.
  [ "$(owner_field pid)" = "$$" ] && rm -rf "$LEASE"
}
trap free EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

write_owner() {
  {
    echo "who: $who"
    echo "since: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "pid: $$"
    echo "group: ${child:-}"
    echo "host: $(hostname)"
    echo "udid: ${TC_SIM_UDID:-}"
    echo "cwd: $PWD"
    echo "command: $*"
  } > "$LEASE/owner.tmp" && mv "$LEASE/owner.tmp" "$LEASE/owner"
}
write_owner "$@"

if [ "$erase" = 1 ] && [ -n "${TC_SIM_UDID:-}" ] && command -v xcrun >/dev/null 2>&1; then
  xcrun simctl shutdown "$TC_SIM_UDID" >/dev/null 2>&1 || true
  xcrun simctl erase "$TC_SIM_UDID" || { echo "ios-sim-lease: could not erase $TC_SIM_UDID" >&2; exit 2; }
fi

# The command runs in a group of its own (job control), so a signal reaches everything it
# started and a later caller can tell whether any of it is left.
set -m
TC_SIM_LEASE_HELD="$LEASE" "$@" &
child=$!
set +m
write_owner "$@"
rc=0
wait "$child" || rc=$?
# A trapped signal ends `wait` early; the EXIT trap then ends the group.
exit "$rc"
