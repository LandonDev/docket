#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"
packages "${AGENT_PACKAGES[@]}" restic
for p in "${ELECTRON_PACKAGES[@]}"; do
  candidate=$(apt-cache policy "$p" | awk '/Candidate:/ {print $2}')
  [[ -n $candidate && $candidate != '(none)' ]] || die "No Ubuntu 24.04 candidate for $p"
  printf 'PACKAGE: %s candidate %s\n' "$p" "$candidate"
done
packages "${ELECTRON_PACKAGES[@]}"
REPOS_CHANGED=0
if [[ ! -s /etc/apt/keyrings/docker.asc ]]; then
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | put /etc/apt/keyrings/docker.asc
  REPOS_CHANGED=1
fi
put /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
((FILE_CHANGED == 0)) || REPOS_CHANGED=1
node_repo
if ((REPOS_CHANGED)) || ! apt-cache show docker-ce >/dev/null 2>&1; then apt-get update; fi
# A later repo check must not overwrite unrelated daemon settings silently.
daemon_tmp=$(mktemp)
cat > "$daemon_tmp" <<'EOF'
{
  "live-restore": true,
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" },
  "data-root": "/srv/prod/docker",
  "exec-opts": ["native.cgroupdriver=systemd"],
  "cgroup-parent": "prod.slice",
  "userland-proxy": false
}
EOF
# Keep production address pools and other reviewed settings across baseline applies.
if [[ -s /etc/docker/daemon.json ]]; then
  jq -s '.[0] * .[1]' /etc/docker/daemon.json "$daemon_tmp" > "$daemon_tmp.merged"
else cp "$daemon_tmp" "$daemon_tmp.merged"; fi
put /etc/docker/daemon.json < "$daemon_tmp.merged"
rm -f "$daemon_tmp" "$daemon_tmp.merged"
docker_changed=$FILE_CHANGED
put /usr/local/sbin/box-docker-fence 755 < "$BOX_DIR/docker-fence.sh"
((FILE_CHANGED == 0)) || docker_changed=1
put /etc/systemd/system/docker.service.d/box.conf <<'EOF'
[Service]
Slice=prod.slice
ExecStartPost=/usr/local/sbin/box-docker-fence
EOF
((FILE_CHANGED == 0)) || docker_changed=1
packages docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin nodejs
[[ $(node -p 'process.versions.node.split(".")[0]') == 22 ]] || die 'Node 22 required'
if ((docker_changed)); then
  dockerd --validate --config-file=/etc/docker/daemon.json
  systemctl daemon-reload
  systemctl restart docker
  changed 'Docker configuration reload'
fi
service_on docker.service
# Reconcile rules after firewall reloads too; this helper reports only real changes.
/usr/local/sbin/box-docker-fence
if ! id -nG prod | tr ' ' '\n' | grep -qx docker; then
  usermod -aG docker prod
  systemctl restart "user@$(id -u prod).service"
  changed 'prod docker membership and refreshed user manager'
else skip 'prod docker membership'; fi
if id -nG agents | tr ' ' '\n' | grep -qx docker; then die 'agents must not be in docker group'; fi
[[ $(stat -c '%a:%U:%G' /var/run/docker.sock) == 660:root:docker ]] || die 'Unexpected docker socket permissions'
bun_for root
bun_for agents
put /etc/profile.d/box-bun.sh <<'EOF'
if [ -x "$HOME/.bun/bin/bun" ]; then
  export BUN_INSTALL="$HOME/.bun"
  export PATH="$BUN_INSTALL/bin:$PATH"
fi
EOF
docker --version; node --version; /root/.bun/bin/bun --version
