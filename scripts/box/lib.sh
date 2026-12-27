#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
export APT_LISTCHANGES_FRONTEND=none
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
BOX_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
STATE=${STATE:-/var/lib/box-baseline}
# A worker's dry run (scripts/worker/setup.sh --dry-run) says what each helper would do and does none of it.
DRY_RUN=${DRY_RUN:-0}
[[ $EUID == 0 ]] || { echo 'ERROR: run on the box as root' >&2; exit 1; }
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || { echo 'ERROR: Ubuntu 24.04 required' >&2; exit 1; }
((DRY_RUN)) || mkdir -p "$STATE"
changed() { printf 'CHANGED: %s\n' "$*"; }
would() { printf 'WOULD: %s\n' "$*"; }
skip() { printf 'SKIP: %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
# Atomic files; callers can use FILE_CHANGED to reload only when needed.
put() {
  local path=$1 mode=${2:-644} owner=${3:-root} group=${4:-root} tmp staged uid gid
  if ((DRY_RUN)); then
    tmp=$(cat; printf x); FILE_CHANGED=0
    if [[ -f $path && $(cat "$path" 2>/dev/null; printf x) == "$tmp" ]]; then skip "$path"; else would "write $path"; fi
    return 0
  fi
  uid=$owner; gid=$group
  [[ $owner =~ ^[0-9]+$ ]] || uid=$(id -u "$owner")
  [[ $group =~ ^[0-9]+$ ]] || gid=$(getent group "$group" | cut -d: -f3)
  FILE_CHANGED=0
  mkdir -p "$(dirname "$path")"
  tmp=$(mktemp)
  cat > "$tmp"
  if [[ ! -f $path ]] || ! cmp -s "$tmp" "$path" ||
     [[ $(stat -c '%a:%u:%g' "$path") != "$mode:$uid:$gid" ]]; then
    staged=$(mktemp "${path}.tmp.XXXXXX")
    install -o "$owner" -g "$group" -m "$mode" "$tmp" "$staged"
    mv -f "$staged" "$path"
    FILE_CHANGED=1
    changed "$path"
  else skip "$path"; fi
  rm -f "$tmp"
}
packages() {
  local p missing=()
  for p in "$@"; do
    if [[ $(dpkg-query -W -f='${Status}' "$p" 2>/dev/null || true) != 'install ok installed' ]]; then missing+=("$p"); fi
  done
  if ((DRY_RUN)); then
    if ((${#missing[@]})); then would "install packages: ${missing[*]}"; else skip "packages: $*"; fi
    return 0
  fi
  if ((${#missing[@]})); then
    apt-get -o DPkg::Lock::Timeout=300 install -y "${missing[@]}"
    changed "packages: ${missing[*]}"
  else skip "packages: $*"; fi
}
service_on() {
  local unit=$1
  if ((DRY_RUN)); then
    if systemctl is-active --quiet "$unit"; then skip "$unit active"; else would "enable and start $unit"; fi
    return 0
  fi
  if ! systemctl is-enabled --quiet "$unit"; then systemctl enable "$unit"; changed "enabled $unit"; fi
  if ! systemctl is-active --quiet "$unit"; then systemctl start "$unit"; changed "started $unit"; else skip "$unit active"; fi
}
fstab_line() {
  if ((DRY_RUN)); then
    if grep -qxF "$1" /etc/fstab; then skip "fstab: $1"; else would "fstab: $1"; fi
    return 0
  fi
  if ! grep -qxF "$1" /etc/fstab; then printf '%s\n' "$1" >> /etc/fstab; changed "fstab: $1"; else skip "fstab: $1"; fi
}
# What an agent host needs from Ubuntu: the box (50-runtimes.sh) and every worker (scripts/worker/50-toolchains.sh).
AGENT_PACKAGES=(git gh jq ripgrep build-essential python3 rsync htop ncdu unzip dbus-x11 apparmor-utils)
# What agents reach for and did not find: pictures and PDFs in Python, `python`, file, column, bc, pdftotext, fuser and pstree.
AGENT_PACKAGES+=(python3-pil python3-pypdf python3-numpy python-is-python3 file bsdextrautils bc poppler-utils psmisc)
ELECTRON_PACKAGES=(xvfb xauth libgtk-3-0t64 libnss3 libasound2t64 libxss1 libgbm1 libdrm2 libxkbcommon0 libatk-bridge2.0-0t64 libcups2t64 libxcomposite1 libxdamage1 libxrandr2 libpango-1.0-0 libcairo2 libatspi2.0-0t64 libx11-xcb1 fonts-liberation fonts-noto-color-emoji)
# Node 22's own package source; REPOS_CHANGED=1 when it was new.
node_repo() {
  if [[ ! -s /usr/share/keyrings/nodesource.gpg ]]; then
    if ((DRY_RUN)); then would 'add the NodeSource key'
    else curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor | put /usr/share/keyrings/nodesource.gpg; fi
    REPOS_CHANGED=1
  fi
  put /etc/apt/sources.list.d/nodesource.sources <<EOF
Types: deb
URIs: https://deb.nodesource.com/node_22.x
Suites: nodistro
Components: main
Architectures: $(dpkg --print-architecture)
Signed-By: /usr/share/keyrings/nodesource.gpg
EOF
  ((FILE_CHANGED == 0)) || REPOS_CHANGED=1
}
# Bun for one user, by its own installer.
bun_for() {
  local user=$1 home
  # A dry run may come before the user is made.
  home=$(getent passwd "$user" | cut -d: -f6) || true
  if [[ -x $home/.bun/bin/bun ]]; then skip "Bun for $user ($("$home/.bun/bin/bun" --version))"; return 0; fi
  if ((DRY_RUN)); then would "install Bun for $user"; return 0; fi
  curl -fsSL https://bun.com/install -o "$STATE/bun-install.sh"
  chmod 644 "$STATE/bun-install.sh"
  runuser -u "$user" -- env HOME="$home" BUN_INSTALL="$home/.bun" bash "$STATE/bun-install.sh"
  changed "Bun for $user"
}
