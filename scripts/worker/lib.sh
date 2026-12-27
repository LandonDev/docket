# Sourced by every worker stage (docs/agents/linux-workers.md). The helpers (put, packages, service_on, the package
# lists) are the box's own, scripts/box/lib.sh; here are the worker's folders, numbers and guards.
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a APT_LISTCHANGES_FRONTEND=none
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
WORKER_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
STATE=${STATE:-/var/lib/docket-worker}
DRY_RUN=${DRY_RUN:-0}
source "$WORKER_DIR/../box/lib.sh"
AGENTS_HOME=/srv/agents/home
DATA=/srv/agents/temp-code-data
AGENTS_PATH="$AGENTS_HOME/.local/bin:$AGENTS_HOME/.npm-global/bin:$AGENTS_HOME/.bun/bin:$AGENTS_HOME/.cargo/bin:/usr/local/bin:/usr/bin:/bin"
UNDO=docket-worker-undo
as_agents() { runuser -u agents -- env -C / HOME="$AGENTS_HOME" PATH="$AGENTS_PATH" "$@"; }
# A command that changes the machine: said in a dry run, done otherwise.
run() { if ((DRY_RUN)); then would "$*"; else "$@"; fi; }

# Prints why this machine is no worker, or nothing. A home box is refused whatever is asked: its hostname, its
# production slice, a Docket whose service file does not say worker, or a Docket's data with no worker marker.
not_a_worker() {
  local root=${1:-}
  if [[ $(cat "$root/etc/hostname" 2>/dev/null) == tempcode-box ]]; then echo 'this is tempcode-box, the home box'
  elif [[ -e $root/etc/systemd/system/prod.slice || -e $root/srv/prod ]]; then echo 'this machine runs production sites'
  elif [[ -e $root/etc/temp-code.env ]] && ! grep -qx 'TEMP_CODE_WORKER=1' "$root/etc/temp-code.env"; then echo 'the Docket here is not a worker'
  elif compgen -G "$root$DATA/*.db" >/dev/null && [[ ! -e $root$DATA/worker ]]; then echo "the Docket data in $DATA is not a worker's"
  fi
}

# fence_numbers <RAM bytes> <CPUs>: what the system keeps, the agents' memory cap and task cap, and the swap, in GiB
# but for the tasks. The system keeps a sixteenth, 2 to 12 GiB; swap is an eighth, 2 to 16 GiB (the box's 8 stood full).
fence_numbers() {
  local ram=$(( ($1 + 1073741823) / 1073741824 )) cpus=$2 keep swap tasks
  keep=$((ram / 16)); ((keep >= 2)) || keep=2; ((keep <= 12)) || keep=12
  swap=$((ram / 8)); ((swap >= 2)) || swap=2; ((swap <= 16)) || swap=16
  tasks=$((cpus * 500)); ((tasks >= 4000)) || tasks=4000; ((tasks <= 32000)) || tasks=32000
  echo "$keep $((ram - keep)) $tasks $swap"
}
ram_bytes() { awk '/^MemTotal:/ {print $2 * 1024}' /proc/meminfo; }

# keys_that_logged_in <authorized_keys> [since]: the fingerprint of each key of the file that opened a session here,
# from sshd's own log on stdin or in the journal. Two of them are two ways in, each proved by a login.
keys_that_logged_in() {
  local file=$1 since=${2:--30d} log key print
  log=$(if [[ -n ${SSH_LOG:-} ]]; then cat "$SSH_LOG"; else journalctl _COMM=sshd --since "$since" -o cat --no-pager 2>/dev/null; journalctl -u ssh --since "$since" -o cat --no-pager 2>/dev/null; fi | grep -F 'Accepted publickey for root ' || true)
  while IFS= read -r key; do
    [[ -n $key && $key != \#* ]] || continue
    print=$(ssh-keygen -lf - <<<"$key" 2>/dev/null | awk '{print $2}')
    if [[ -n $print ]] && grep -qF " $print" <<<"$log"; then echo "$print"; fi
  done < "$file" | sort -u
}

hardware_passed() { # <short|long>
  local want=$1 have
  have=$(cat "$STATE/hardware.passed" 2>/dev/null || true)
  [[ $have == long || $have == "$want" ]]
}
