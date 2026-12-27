#!/usr/bin/env bash
# Sets up a worker from this computer: the kit goes to the server by ssh and setup.sh runs there. Run it again after
# any stop; finished stages are skipped. Works with the Mac's own bash.
#   scripts/worker/apply.sh root@203.0.113.7 --name cosmic-worker-1 [--second-key file.pub] [setup.sh's options]
#   scripts/worker/apply.sh root@203.0.113.7 --hardware short|long|status
# The first argument is an ssh target or a name from ~/.ssh/config. This computer's own key must open it already.
set -euo pipefail
HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
target=${1:-}
case $target in '' | -*) sed -n '4,6s/^# \{0,1\}//p' "$0"; exit 2 ;; esac
shift
[[ $target != box && $target != *tempcode-box* ]] || { echo 'That is the home box, not a worker.' >&2; exit 2; }
hardware='' minutes='' dry=0 pass=()
own=${WORKER_OWN_KEY:-$HOME/.ssh/id_ed25519.pub}
while (($#)); do
  case $1 in
    --hardware) hardware=${2:?}; shift 2 ;;
    --minutes) minutes="--minutes ${2:?}"; shift 2 ;;
    --second-key) pass+=(--key "$(cat "${2:?}")"); shift 2 ;;
    --dry-run) dry=1; pass+=("$1"); shift ;;
    *) pass+=("$1"); shift ;;
  esac
done
if [[ -f $own ]]; then pass+=(--key "$(cat "$own")"); fi
SSH=(ssh -o BatchMode=yes -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no -o ConnectTimeout=15 -o ServerAliveInterval=20 -o ControlMaster=no -o ControlPath=none)
remote() { "${SSH[@]}" "$target" "$@"; }
remote 'test "$(id -u)" = 0' || { echo "Root does not come in at $target with this computer's key." >&2; exit 1; }
# A dry run leaves nothing behind: the kit sits in a folder of its own and goes with it.
if ((dry)); then dir=$(remote 'mktemp -d /tmp/docket-worker-dry.XXXXXX'); trap 'remote "rm -rf $dir"' EXIT
else dir=/opt/docket-worker; remote "install -d -m 700 $dir"; fi
COPYFILE_DISABLE=1 tar -C "$HERE/.." -cf - worker box | remote "tar -xf - -C $dir --no-same-owner"
if [[ -n $hardware ]]; then
  [[ $hardware =~ ^(short|long|status)$ ]] || { echo '--hardware takes short, long or status' >&2; exit 2; }
  remote "bash $dir/worker/hardware-check.sh $hardware $minutes"; exit
fi
words=
for word in "${pass[@]}"; do words+=" $(printf '%q' "$word")"; done
for try in 1 2; do
  code=0; remote "unset HISTFILE; bash $dir/worker/setup.sh$words" || code=$?
  # 10: the login rules changed and want a fresh login, which the second round is.
  ((code == 10 && try == 1)) || exit "$code"
  echo '== a new login, to prove the door still opens =='
done
