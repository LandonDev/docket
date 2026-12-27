#!/usr/bin/env bash
# Sets this machine up as a Docket worker (docs/agents/linux-workers.md). Run on the machine as root; scripts/worker/apply.sh
# runs it from another computer. Each stage may run again: one that finished is skipped until its file changes.
#   setup.sh --name cosmic-worker-1 [--key 'ssh-ed25519 …'] [--dry-run] [--from N] [--through N] [--again]
#            [--long-check] [--console] [--ref master]
# --key        a public key to let in as root; may be given more than once
# --dry-run    says what each stage would do and changes nothing
# --again      runs stages that finished too
# --long-check this machine gets no Docket until `hardware-check.sh long` passed
# --console    the provider's own console was opened and works: it counts as the second way in
set -euo pipefail
HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
usage() { sed -n '4,11s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"; }
name='' from=0 through=99 again=0 ref=master keys=()
export DRY_RUN=0 CONSOLE=0 LONG_CHECK=0
while (($#)); do
  case $1 in
    --name) name=${2:?}; shift 2 ;;
    --key) keys+=("${2:?}"); shift 2 ;;
    --from) from=${2:?}; shift 2 ;;
    --through) through=${2:?}; shift 2 ;;
    --ref) ref=${2:?}; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --again) again=1; shift ;;
    --long-check) LONG_CHECK=1; shift ;;
    --console) CONSOLE=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown: $1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ $from =~ ^[0-9]+$ && $through =~ ^[0-9]+$ ]] || { usage >&2; exit 2; }
[[ $name =~ ^[a-z][a-z0-9-]{0,61}[a-z0-9]$ ]] || { echo 'Give the machine a name: --name cosmic-worker-1' >&2; exit 2; }
source "$HERE/lib.sh"
why=$(not_a_worker)
[[ -z $why ]] || die "Not set up: $why."
export HOST_NAME=$name DEPLOY_REF=$ref
KEYS_FILE=$(mktemp); export KEYS_FILE
trap 'rm -f "$KEYS_FILE"' EXIT
if ((${#keys[@]})); then
  for key in "${keys[@]}"; do
    ssh-keygen -lf - <<<"$key" >/dev/null 2>&1 || die 'A --key is not a public key'
    printf '%s\n' "$key" >> "$KEYS_FILE"
  done
fi
if ((!DRY_RUN)); then
  install -d -m 700 "$STATE" "$STATE/done"
  exec 7>/run/lock/docket-worker-setup.lock
  flock -n 7 || die 'Another setup runs on this machine'
  if ((LONG_CHECK)); then touch "$STATE/long-check"; fi
fi
if [[ -e $STATE/long-check ]]; then LONG_CHECK=1; fi

# The login and firewall changes undo themselves unless a login after them shows the door still opens.
confirm_access() {
  [[ -f $STATE/access-changed ]] || return 0
  if [[ -n $(keys_that_logged_in /root/.ssh/authorized_keys "@$(cat "$STATE/access-changed")") ]]; then
    systemctl stop "$UNDO.timer" 2>/dev/null || true
    rm -f "$STATE/access-changed"
    echo 'PASS: a login after the change came in; the login and firewall rules stay'
  elif systemctl is-active --quiet "$UNDO.timer"; then
    echo 'WAITS: log in again (a new connection) and run the same command. Without one, the login and firewall rules go back in 15 minutes.'
    exit 10
  else
    # The undo ran, or a restart took its timer: the stages run again.
    rm -f "$STATE/access-changed" "$STATE/done/10-access.sh" "$STATE/done/20-firewall.sh"
  fi
}
if ((!DRY_RUN)); then confirm_access; fi

while IFS= read -r stage; do
  n=$((10#${stage%%-*}))
  ((n >= from && n <= through)) || continue
  # A finished stage runs again when its file, a shared file or the machine's name changed.
  mark=$(cat "$HERE/$stage" "$HERE/lib.sh" "$HERE/../box/lib.sh" <(echo "$name") | sha256sum | cut -d' ' -f1)
  if ((!DRY_RUN && !again)) && [[ $n -lt 90 && $(cat "$STATE/done/$stage" 2>/dev/null) == "$mark" ]]; then
    printf '== %s: done before\n' "$stage"; continue
  fi
  if ((n >= 60 && !DRY_RUN)); then
    kind=short; if ((LONG_CHECK)); then kind=long; fi
    hardware_passed "$kind" || die "The $kind hardware check has not passed here: run $HERE/hardware-check.sh $kind, then the same command again"
  fi
  printf '\n== %s ==\n' "$stage"
  began=$SECONDS
  # Before the first run everything is missing: a dry run shows the list and goes on.
  bash "$HERE/$stage" < /dev/null || ((DRY_RUN && n == 90))
  if ((!DRY_RUN)); then printf '%s\n' "$mark" > "$STATE/done/$stage"; fi
  printf '== %s: %s s\n' "$stage" "$((SECONDS - began))"
  if ((n == 20 && !DRY_RUN)); then confirm_access; fi
done < <(cd "$HERE" && printf '%s\n' [0-9][0-9]-*.sh | sort -n)
