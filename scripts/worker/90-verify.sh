#!/usr/bin/env bash
# PASS, or the name of everything missing. Reads only. What waits for him (the link, the clones) is named apart.
set -uo pipefail
source "$(dirname "$0")/lib.sh"
missing=() waits=()
ok() { local what=$1; shift; if "$@" >/dev/null 2>&1; then echo "ok: $what"; else echo "MISSING: $what"; missing+=("$what"); fi; }
later() { local what=$1; shift; if "$@" >/dev/null 2>&1; then echo "ok: $what"; else echo "WAITS: $what"; waits+=("$what"); fi; }
is() { [[ $1 == "$2" ]]; }
prop() { systemctl show "$1" -p "$2" --value; }
sshd_says() { /usr/sbin/sshd -T | awk -v k="$1" '$1==k {print $2}'; }
own() { as_agents "$@"; }
local_call() { runuser -u agents -- env TC_LOCAL_TIMEOUT_MS=15000 /usr/local/bin/tc-local "$@"; }
read -r keep cap tasks _ < <(fence_numbers "$(ram_bytes)" "$(nproc)")

ok "the name $HOST_NAME" is "$(hostname)" "$HOST_NAME"
ok 'ssh takes keys alone' is "$(sshd_says passwordauthentication) $(sshd_says kbdinteractiveauthentication)" 'no no'
two_ways() { (($(keys_that_logged_in /root/.ssh/authorized_keys -90d | wc -l) >= 2)) || ((CONSOLE)); }
ok 'two ways in, each used' two_ways
ok 'the login rules are kept, not on trial' test ! -e "$STATE/access-changed"
ok 'the firewall opens 22 alone' is "$(ufw show added | grep '^ufw ')" 'ufw allow 22/tcp'
ok 'the firewall is on' bash -c 'ufw status | grep -q "^Status: active" && systemctl is-enabled --quiet ufw'
ok 'fail2ban watches ssh' fail2ban-client status sshd
# Every listener that is not on this machine's own loopback, but for ssh and the DHCP and time clients.
outside() { ss -Hltn | awk '{print $4}' | grep -vE '^(127\.|\[::1\]|\[::ffff:127\.)|:22$' ; }
nothing_outside() { [[ -z $(outside) ]]; }
ok 'nothing but ssh listens outside' nothing_outside
ok 'security updates run daily' systemctl is-active --quiet apt-daily-upgrade.timer
ok 'swap' bash -c 'swapon --show=NAME --noheadings | grep -q .'
ok "agents memory cap $cap GiB" is "$(prop agents.slice MemoryMax)" "$((cap * 1073741824))"
ok "agents task cap $tasks" is "$(prop agents.slice TasksMax)" "$tasks"
ok 'inotify and file limits' is "$(sysctl -n fs.inotify.max_user_watches fs.inotify.max_user_instances fs.file-max vm.max_map_count | tr '\n' ' ')" '1048576 8192 4194304 1048576 '
ok 'the agents user has no sudo and no Docker' bash -c 'id agents && ! id -nG agents | tr " " "\n" | grep -qxE "sudo|docker|admin|wheel" && ! runuser -u agents -- sudo -n true'
ok 'JDK 21.0.12.1' own bash -c 'java -version 2>&1 | grep -q 21.0.12.1 && javac -version'
ok 'Rust 1.99.1 and stable' own bash -c 'rustc +1.99.1 -V && rustc +stable -V && cargo +stable clippy -V'
ok 'the Windows and wasm targets' own bash -c 'rustup target list --installed --toolchain stable | grep -c -e x86_64-pc-windows-msvc -e wasm32-unknown-unknown | grep -qx 2'
# The PATH a thread has, which is the service's and no login shell's.
ok 'a thread finds cargo by name' runuser -u agents -- env -C / HOME="$AGENTS_HOME" PATH="$AGENTS_HOME/.local/bin:/usr/local/bin:/usr/bin:/bin" bash -c 'cargo -V && cargo clippy -V'
ok 'the libraries crates link' pkg-config --exists alsa libudev openssl vulkan x11 xkbcommon wayland-client
ok 'cargo-xwin and wasm-pack' own bash -c 'cargo xwin --version && wasm-pack --version'
ok 'Node 22' own node -e 'process.exit(process.versions.node.startsWith("22.") ? 0 : 1)'
ok 'Bun' own bun --version
ok 'a C compiler, git, git-lfs, gh, ripgrep, jq, uv, Xvfb' own bash -c 'cc --version && make --version && git --version && git lfs version && gh --version && rg --version && jq --version && uv --version && command -v Xvfb'
for app in claude codex; do ok "$app" own "$app" --version; done
for app in cursor-agent muse agy; do later "$app (its threads run elsewhere without it)" own "$app" --version; done
ok 'GitHub is signed in, and its private package reads' own env GIT_TERMINAL_PROMPT=0 git ls-remote https://github.com/LandonDev/work-kit.git HEAD
ok "git's name and mail" own git config --global user.email
ok 'Docket says it is a worker' grep -qx TEMP_CODE_WORKER=1 /etc/temp-code.env
ok "the worker's mark in Docket's data" test -e "$DATA/worker"
ok "Electron's AppArmor profile attaches" bash "$WORKER_DIR/profile-attaches.sh"
ok 'Docket runs' systemctl is-active --quiet temp-code.service
ok 'Docket starts with the machine' systemctl is-enabled --quiet temp-code.service
ok 'Docket runs in the agents fence' is "$(prop temp-code.service Slice) $(prop temp-code.service User) $(prop temp-code.service OOMPolicy)" 'agents.slice agents continue'
ok 'Docket answers' curl -fsS --max-time 5 http://127.0.0.1:7677/healthz
jobs_fenced() { local g=/sys/fs/cgroup/agents.slice/temp-code.service/jobs; [[ -d $g && $(cat "$g/memory.max") != max && $(cat "$g/memory.high") != max ]]; }
ok "the threads' own jobs are throttled before Docket is" jobs_fenced
worker_says() { local_call --hello | jq -e '.build.worker == true and (.build.headless | not)'; }
ok 'Docket itself says worker, not home' worker_says
ok 'the updater' systemctl is-active --quiet temp-code-deploy.path
ok 'no update left unfinished' test ! -e /var/lib/box-baseline/temp-code-update.pending
ok 'the file index' systemctl is-active --quiet docket-file-index.timer
ok 'old build output is cleaned' systemctl is-active --quiet docket-worker-clean.timer
ok 'idle file sessions are ended' systemctl is-active --quiet docket-idle-transfers.timer
kind=short; if [[ -e $STATE/long-check ]]; then kind=long; fi
ok "the $kind hardware check" hardware_passed "$kind"
ok 'packages are whole' bash -c '[[ -z $(dpkg --audit) ]]'

later 'the link to the home box: docket-join' bash -c 'docket-join --status'
later 'the projects: Computers, this machine, Clone all' bash -c 'compgen -G "/srv/agents/work/*/.git"'

echo
if ((${#missing[@]})); then printf 'MISSING:'; printf ' %s;' "${missing[@]}"; echo; exit 1; fi
if ((${#waits[@]})); then printf 'PASS, and waits for:'; printf ' %s;' "${waits[@]}"; echo; else echo 'PASS'; fi
