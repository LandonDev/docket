#!/usr/bin/env bash
# temp-code as an always-on agent host (docs/box.md "temp-code service"):
# the CLIs the drivers spawn, the checkout and its build, an AppArmor
# userns grant for its Electron, /etc/temp-code.env, and temp-code.service
# in agents.slice. Re-runnable; installs only, box-update deploys a ref.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
AGENTS_HOME=/srv/agents/home
CHECKOUT=/srv/agents/temp-code
DATA=/srv/agents/temp-code-data
MIN_CODEX=0.177.1
# 1 from scripts/worker/60-docket.sh: this host runs threads and is home to nothing (docs/agents/linux-workers.md).
WORKER=${WORKER:-0}
AGENTS_PATH="$AGENTS_HOME/.local/bin:$AGENTS_HOME/.npm-global/bin:$AGENTS_HOME/.bun/bin:/usr/local/bin:/usr/bin:/bin"
as_agents() { runuser -u agents -- env HOME="$AGENTS_HOME" PATH="$AGENTS_PATH" "$@"; }
version_ge() { [[ $(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1) == "$2" ]]; }
dir_as() {
  local dir=$1 mode=$2
  if [[ ! -d $dir ]] || [[ $(stat -Lc '%a:%U:%G' "$dir") != "$mode:agents:agents" ]]; then
    install -d -o agents -g agents -m "$mode" "$dir"; changed "$dir"
  else skip "$dir"; fi
}
reload=0

dir_as "$AGENTS_HOME/.local" 750
dir_as "$AGENTS_HOME/.local/bin" 750
dir_as "$AGENTS_HOME/.npm-global" 750
dir_as "$DATA" 700

# -- the CLIs the drivers spawn, installed as agents. Nothing signs in here:
#    the logins are a separate, interactive step (docs/box.md).
packages gh
if ! as_agents test -x "$AGENTS_HOME/.local/bin/claude"; then
  curl -fsSL https://claude.ai/install.sh -o "$STATE/claude-install.sh"
  chmod 644 "$STATE/claude-install.sh"
  as_agents bash "$STATE/claude-install.sh"
  changed "claude $(as_agents claude --version 2>/dev/null | head -1)"
else skip "claude $(as_agents claude --version 2>/dev/null | head -1)"; fi
codex_version() { as_agents codex --version 2>/dev/null | awk '{print $NF}'; }
if ! as_agents test -x "$AGENTS_HOME/.npm-global/bin/codex" || ! version_ge "$(codex_version)" "$MIN_CODEX"; then
  as_agents env npm_config_prefix="$AGENTS_HOME/.npm-global" npm install -g --no-fund --no-audit @openai/codex@latest
  changed "codex $(codex_version)"
else skip "codex $(codex_version)"; fi
version_ge "$(codex_version)" "$MIN_CODEX" || die "codex $(codex_version) is older than $MIN_CODEX"
if ! as_agents test -x "$AGENTS_HOME/.local/bin/cursor-agent"; then
  if curl -fsS https://cursor.com/install -o "$STATE/cursor-install.sh" && chmod 644 "$STATE/cursor-install.sh" &&
     as_agents bash "$STATE/cursor-install.sh"; then
    changed "cursor-agent $(as_agents cursor-agent --version 2>/dev/null | head -1)"
  else echo 'WARN: cursor-agent did not install; the cursor driver stays unavailable'; fi
else skip "cursor-agent $(as_agents cursor-agent --version 2>/dev/null | head -1)"; fi
# Muse Code (Meta): the official installer puts a launcher in ~/.local/bin that
# fetches the pinned binary; bash, not sh (the script uses pipefail), no sudo,
# MUSE_LOGIN=0 so a refused download never starts the launcher's own sign-in,
# MUSE_NO_MODIFY_PATH=1 since the service's PATH already has ~/.local/bin.
# Nothing signs in here (docs/box.md "Muse Code on the box").
if ! as_agents test -x "$AGENTS_HOME/.local/bin/muse"; then
  if curl -fsSL https://dev.meta.ai/install.sh -o "$STATE/muse-install.sh" && chmod 644 "$STATE/muse-install.sh" &&
     as_agents env MUSE_LOGIN=0 MUSE_NO_MODIFY_PATH=1 bash "$STATE/muse-install.sh"; then
    changed "muse $(as_agents "$AGENTS_HOME/.local/bin/muse" --version 2>/dev/null | head -1)"
  else echo 'WARN: muse did not install; the muse driver stays unavailable'; fi
else skip "muse $(as_agents "$AGENTS_HOME/.local/bin/muse" --version 2>/dev/null | head -1)"; fi
# Antigravity (Google): the release Google's own install.sh would fetch, pinned
# to one version with the sha512 its manifest gives
# (manifests/linux_<arch>.json), so a new agy lands here only by a change to
# this script. The tarball's one binary goes to ~/.local/bin/agy as agents; no
# `agy install` (it edits shell profiles) and no self-update
# (AGY_CLI_DISABLE_AUTO_UPDATE, also on every run Docket starts). Nothing signs
# in here (docs/agents/antigravity.md).
AGY_VERSION=1.5.26
agy_version() { as_agents env AGY_CLI_DISABLE_AUTO_UPDATE=true "$AGENTS_HOME/.local/bin/agy" --version 2>/dev/null | head -1; }
case "$(uname -m)" in
  x86_64) agy_arch=linux-x64/cli_linux_x64
    agy_sha=329e6075826b130477140cc53d19c51dc92336d417283902d33414a0bef4e3fbc9c504c93d8c3174ed5e2449d9378edffefbaeaca0c0a1c40a4b2fb74fb7fe81 ;;
  aarch64) agy_arch=linux-arm/cli_linux_arm64
    agy_sha=e4c21ab9f2d4e201f987eac13a57a984874d5ac5baea8f8aed7a976bd218f1a691c6cb6ac67aa9316f1653c4da83bc1df2d44748d00b4748cfe507ee5f0c7f4a ;;
  *) agy_arch= ;;
esac
if [[ $(agy_version) == "$AGY_VERSION" ]]; then skip "agy $AGY_VERSION"
elif [[ -z $agy_arch ]]; then echo "WARN: no agy build for $(uname -m); the antigravity driver stays unavailable"
elif curl -fsSL "https://storage.googleapis.com/antigravity-public/antigravity-cli/$AGY_VERSION-5842117080252416/$agy_arch.tar.gz" -o "$STATE/agy.tar.gz" &&
     echo "$agy_sha  $STATE/agy.tar.gz" | sha512sum -c --status &&
     rm -rf "$STATE/agy" && install -d -o agents -g agents -m 700 "$STATE/agy" &&
     chmod 644 "$STATE/agy.tar.gz" && as_agents tar -xzf "$STATE/agy.tar.gz" -C "$STATE/agy" antigravity &&
     as_agents install -m 755 "$STATE/agy/antigravity" "$AGENTS_HOME/.local/bin/agy" &&
     [[ $(agy_version) == "$AGY_VERSION" ]]; then
  changed "agy $AGY_VERSION"
else echo "WARN: agy $AGY_VERSION did not install; the antigravity driver stays unavailable"; fi
rm -rf "$STATE/agy" "$STATE/agy.tar.gz"

# Builds are agents-owned; the directory containing current/previous is root-owned
# so an app process cannot change the next service target.
install -d -o root -g agents -m 755 /srv/agents/temp-code-builds
if [[ ! -L /srv/agents/temp-code-builds/current && -d $CHECKOUT/.git ]]; then
  ln -s "$CHECKOUT" /srv/agents/temp-code-builds/current
  changed 'adopted existing checkout without restarting it'
fi
install -d -m 755 /usr/local/lib/temp-code
put /usr/local/sbin/box-update 755 < "$BOX_DIR/box-update.sh"
put /usr/local/sbin/box-sqlite-snapshot 750 < "$BOX_DIR/sqlite-snapshot.sh"
put /usr/local/lib/temp-code/box-update-lib.sh 644 < "$BOX_DIR/box-update-lib.sh"
put /usr/local/lib/temp-code/box-probe.mjs 644 < "$BOX_DIR/box-probe.mjs"
put /usr/local/lib/temp-code/probe-work.mjs 644 < "$BOX_DIR/probe-work.mjs"
put /usr/local/lib/temp-code/tc-local.mjs 644 < "$BOX_DIR/tc-local.mjs"
put /usr/local/lib/temp-code/run 755 <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cd "${1:-/srv/agents/temp-code-builds/current}"
exec env -u ELECTRON_RUN_AS_NODE /usr/bin/xvfb-run -a -s '-screen 0 1600x1200x24 -nolisten tcp' \
  /usr/bin/dbus-run-session -- node_modules/electron/dist/electron .
EOF
# landon already has host sudo access; keep an explicit launcher rule too. A worker has no such user.
if ((!WORKER)); then
put /etc/sudoers.d/91-box-update 440 <<'EOF'
landon ALL=(root) NOPASSWD: /usr/local/sbin/box-update
EOF
visudo -cf /etc/sudoers.d/91-box-update
fi

# -- Ubuntu restricts user namespaces; this one executable may create them,
#    the way stage 55 grants the Electron proof. The renderer sandbox stays on.
put /etc/apparmor.d/temp-code <<EOF
abi <abi/4.0>,
include <tunables/global>
profile temp-code "/srv/agents/{temp-code,temp-code-builds/*,docket-builds/*}/node_modules/electron/dist/electron" flags=(unconfined) {
  userns,
  include if exists <local/temp-code>
}
EOF
if ((FILE_CHANGED)) || ! grep -q '^temp-code ' /sys/kernel/security/apparmor/profiles; then
  apparmor_parser -r /etc/apparmor.d/temp-code
  changed 'temp-code AppArmor profile loaded'
else skip 'temp-code AppArmor profile loaded'; fi

# -- the service: root-only env (nothing secret in the managed file), the
#    unit in agents.slice, and tc-local for an operator on the box.
worker_line=; if ((WORKER)); then worker_line=$'\n# Runs threads for the home box, home to nothing (src/main/worker.ts).\nTEMP_CODE_WORKER=1'; fi
put /etc/temp-code.env 600 <<EOF
# temp-code.service environment, managed by scripts/box/85-temp-code.sh: a
# reapply rewrites this file. Nothing secret belongs here; secrets go in
# /etc/temp-code.secrets.env (root:root, 600), read by the unit when present.
TEMP_CODE_USER_DATA=/srv/agents/temp-code-data
TEMP_CODE_HEADLESS=1
TEMP_CODE_CLAIM_SHIM=1
AGENT_CLI_CREDENTIAL_STORE=file
TEMP_CODE_REMOTE_PORT=7677
# Node's compile cache for main (src/main/compileCache.ts); pruned by age after boot.
TEMP_CODE_COMPILE_CACHE=/srv/agents/temp-code-data/compile-cache
NODE_ENV=production
SHELL=/bin/bash$worker_line
EOF
put /etc/systemd/system/temp-code.service <<EOF
[Unit]
Description=temp-code agent host (headless Electron under Xvfb)
Documentation=file:///srv/agents/temp-code-builds/current/docs/box.md
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=agents
Group=agents
Slice=agents.slice
WorkingDirectory=/srv/agents/temp-code-builds/current
EnvironmentFile=/etc/temp-code.env
EnvironmentFile=-/etc/temp-code.secrets.env
Environment=HOME=$AGENTS_HOME
# The host above its jobs (docs/box.md "The host keeps its share"). Delegated,
# the unit's processes start in the sub-group "server" and the agents user owns
# the unit's tree; the host makes "jobs" beside it for all it starts and puts
# the memory throttle and cap there (src/main/server/childPriority.ts). The
# floor and the OOM score are the host's: its children take score 0 back, so
# the kernel ends a job first. All of this counts from the unit's next start.
Delegate=cpu memory pids io
DelegateSubgroup=server
OOMScoreAdjust=-500
# The kernel ending one job at the jobs group's cap is a planned event: the
# unit carries on. Under systemd's default for a plain service (stop), one
# killed child ends the host and every thread with it.
OOMPolicy=continue
MemoryMin=2G
MemoryLow=4G
# No user session bus here on purpose: given one, Chromium registers itself
# with the user's systemd and moves out of this unit's cgroup (into
# app-org.chromium.Chromium-<pid>.scope), beyond systemctl's reach. The run
# script gives it a private bus instead.
ExecStart=/usr/local/lib/temp-code/run
Restart=always
RestartSec=5
# On stop the whole cgroup gets SIGTERM at once. The main process records
# every thread mid-turn in one synchronous SQLite write before it exits
# (src/main/index.ts, sessions.ts recordForResume) and the next boot resumes
# them; the harnesses write their transcripts as they go, so nothing needs
# a long flush. 30 s is ample.
TimeoutStopSec=30
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
EOF
((FILE_CHANGED == 0)) || reload=1
put /usr/local/bin/tc-local 755 <<EOF
#!/usr/bin/env bash
# The headless host's local socket, the implicit admin: tc-local <method> [json]
exec /usr/bin/node /usr/local/lib/temp-code/tc-local.mjs "\$@"
EOF
if ((reload)); then systemctl daemon-reload; changed 'temp-code unit loaded'; fi
if ! systemctl is-enabled --quiet temp-code; then systemctl enable --quiet temp-code; changed 'temp-code enabled'; fi
# Stage installation never restarts the host. box-update owns every switch,
# including first start and rollback; env/unit edits take effect at commit.
echo 'PASS: launcher installed; deploy with sudo box-update master'
