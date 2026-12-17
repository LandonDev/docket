#!/bin/sh
# Docket from nothing, for one user, no admin password (docs/agents/pc-setup.md "From nothing").
#
#   curl -fsSL https://github.com/LandonDev/docket/releases/latest/download/install.sh | sh
#
# It fetches the newest release, checks it, installs it for this user and opens Docket with the
# setup link, so the setup dialog opens on it. The link comes from a file named by
# DOCKET_SETUP_LINK_FILE (read, then deleted: setup over SSH sends it so, devices/setup/overSsh.ts),
# else DOCKET_SETUP_LINK, else it is asked for when a terminal is there; none means install only.
# The link is a secret: this script never prints it, and passes it to Docket alone.
#
# - A Mac (Apple silicon): the release's zip, its sha512 checked against latest-mac.yml, the app's
#   signature checked for our Developer ID team (and Gatekeeper's verdict said); into
#   ~/Applications unless /Applications or ~/Applications holds Docket already.
# - Linux (x64, arm64): the release's temp-code-out tarball, checked with its .sha256; the
#   packages it runs by bun (installed for the user when missing) and Electron's own build, checked
#   against Electron's SHASUMS256.txt; into ~/.local/share/docket, started by ~/.local/bin/docket.
#   With no display (an SSH session on a computer nobody is logged in to) it installs and says so.
#
# An install already there is used as it is: Docket itself refuses a link once it is linked.
#
# DOCKET_RELEASE_URL names another feed (a proof's), DOCKET_TEAM the team when this copy was not
# stamped by release-publish.sh, DOCKET_NO_OPEN=1 installs without opening.
set -eu

RELEASES=${DOCKET_RELEASE_URL:-https://github.com/LandonDev/docket/releases/latest/download}
# release-publish.sh stamps the team that signs the release into the copy it uploads.
STAMPED_TEAM='@DOCKET_TEAM@'
APP=Docket

say() { printf '%s\n' "$*" >&2; }
die() { say "Docket was not installed: $*"; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "this computer has no $1"; }
# https only, but for a proof's own feed.
fetch() { if [ -n "${DOCKET_RELEASE_URL:-}" ]; then curl -fsSL "$@"; else curl -fsSL --proto '=https' --tlsv1.2 "$@"; fi; }

# The link, from a file (deleted at once), the environment, or a prompt; never echoed.
LINK=
if [ -n "${DOCKET_SETUP_LINK_FILE:-}" ] && [ -f "$DOCKET_SETUP_LINK_FILE" ]; then
  LINK=$(head -n 1 "$DOCKET_SETUP_LINK_FILE" | tr -d '\r\n ')
  rm -f "$DOCKET_SETUP_LINK_FILE"
elif [ -n "${DOCKET_SETUP_LINK:-}" ]; then
  LINK=$DOCKET_SETUP_LINK
elif [ -z "${DOCKET_NO_OPEN:-}" ] && (exec </dev/tty) 2>/dev/null; then
  printf 'Paste the setup link (or press Return to install only): ' >/dev/tty
  stty -echo </dev/tty 2>/dev/null || true
  IFS= read -r LINK </dev/tty || LINK=
  stty echo </dev/tty 2>/dev/null || true
  printf '\n' >/dev/tty
  LINK=$(printf '%s' "$LINK" | tr -d '\r\n ')
fi
case "$LINK" in
  '' | https://*/setup\#v1.*) ;;
  http://*/setup\#v1.*) [ -n "${DOCKET_RELEASE_URL:-}" ] || die "a setup link must start with https://" ;;
  *) die "that is not a setup link. Copy the whole link from your Mac." ;;
esac

WORK=$(mktemp -d "${TMPDIR:-/tmp}/docket-install.XXXXXX")
trap 'rm -rf "$WORK"' EXIT INT TERM

# A key of a yml feed file: `path: …`, `sha512: …`.
yml() { sed -n "s/^$1: *//p" "$2" | head -n 1 | tr -d "'\"\r"; }

install_mac() {
  [ "$(uname -m)" = arm64 ] || die "Docket runs on Apple silicon Macs only."
  need curl; need ditto; need codesign; need openssl
  for dir in /Applications "$HOME/Applications"; do
    if [ -d "$dir/$APP.app" ]; then
      say "Docket is installed already in $dir."
      TARGET="$dir/$APP.app"
      return 0
    fi
  done
  team=${DOCKET_TEAM:-$STAMPED_TEAM}
  case "$team" in '' | @*) die "this copy of the installer names no signing team. Fetch it from the release." ;; esac
  fetch -o "$WORK/latest-mac.yml" "$RELEASES/latest-mac.yml" || die "the newest release could not be read."
  zip=$(yml path "$WORK/latest-mac.yml")
  want=$(yml sha512 "$WORK/latest-mac.yml")
  version=$(yml version "$WORK/latest-mac.yml")
  case "$zip" in *.zip) ;; *) die "the newest release names no zip." ;; esac
  say "Downloading Docket ${version}…"
  fetch -o "$WORK/app.zip" "$RELEASES/$zip" || die "the download failed."
  got=$(openssl dgst -sha512 -binary "$WORK/app.zip" | openssl base64 -A)
  [ "$got" = "$want" ] || die "the download does not match the release's checksum."
  mkdir -p "$WORK/app"
  ditto -x -k "$WORK/app.zip" "$WORK/app" || die "the zip did not open."
  [ -d "$WORK/app/$APP.app" ] || die "the zip holds no $APP.app."
  codesign --verify --deep --strict -R="anchor apple generic and certificate leaf[subject.OU] = \"$team\"" "$WORK/app/$APP.app" 2>/dev/null ||
    die "the app is not signed by Docket's developer."
  if spctl --assess --type execute "$WORK/app/$APP.app" 2>/dev/null; then say "Signed and notarized."; else say "Signed by Docket's developer."; fi
  mkdir -p "$HOME/Applications"
  TARGET="$HOME/Applications/$APP.app"
  ditto "$WORK/app/$APP.app" "$TARGET" || die "it could not be copied into ~/Applications."
  say "Installed Docket $version in ~/Applications."
}

open_mac() {
  if [ -n "$LINK" ]; then open -n "$TARGET" --args "--setup-link=$LINK"; else open "$TARGET"; fi
}

LINUX_HOME="$HOME/.local/share/docket"
LINUX_BIN="$HOME/.local/bin/docket"

install_linux() {
  case "$(uname -m)" in x86_64 | amd64) arch=x64 ;; aarch64 | arm64) arch=arm64 ;; *) die "Docket runs on x64 and arm64 Linux only." ;; esac
  need curl; need tar; need sha256sum; need unzip
  if [ -x "$LINUX_BIN" ] && [ -d "$LINUX_HOME/app/out" ]; then
    say "Docket is installed already in ~/.local/share/docket."
    return 0
  fi
  # The newest release's tarball names its version: the .sha256 holds `<hash>  temp-code-out-1.0.N.tar.gz`.
  fetch -o "$WORK/latest.yml" "$RELEASES/latest-mac.yml" || die "the newest release could not be read."
  version=$(yml version "$WORK/latest.yml")
  asset="temp-code-out-$version.tar.gz"
  fetch -o "$WORK/$asset.sha256" "$RELEASES/$asset.sha256" || die "the newest release has no Linux files."
  fetch -o "$WORK/$asset" "$RELEASES/$asset" || die "the download failed."
  (cd "$WORK" && sha256sum -c "$asset.sha256" >/dev/null 2>&1) || die "the download does not match the release's checksum."
  rm -rf "$LINUX_HOME/app.new"
  mkdir -p "$LINUX_HOME/app.new"
  tar -xzf "$WORK/$asset" -C "$LINUX_HOME/app.new" || die "the tarball did not open."
  # bun installs the packages the app runs (package.json's dependencies), for this user.
  if ! command -v bun >/dev/null 2>&1 && [ ! -x "$HOME/.bun/bin/bun" ]; then
    say "Installing bun for this user…"
    fetch https://bun.sh/install | bash >/dev/null 2>&1 || die "bun could not be installed."
  fi
  BUN=$(command -v bun 2>/dev/null || printf '%s' "$HOME/.bun/bin/bun")
  # Scripts off: the app's own postinstall needs its build tools. node-pty is built for Electron below.
  (cd "$LINUX_HOME/app.new" && "$BUN" install --frozen-lockfile --production --ignore-scripts >"$WORK/bun.log" 2>&1) || {
    tail -5 "$WORK/bun.log" >&2
    die "the app's packages did not install."
  }
  # Electron at the version the release locked, from Electron's own release, checked by its SHASUMS256.txt.
  electron=$(sed -n 's/.*"electron": \["electron@\([0-9][0-9.]*\)".*/\1/p' "$LINUX_HOME/app.new/bun.lock" | head -n 1)
  [ -n "$electron" ] || die "the release names no Electron version."
  zip="electron-v$electron-linux-$arch.zip"
  base="https://github.com/electron/electron/releases/download/v$electron"
  fetch -o "$WORK/$zip" "$base/$zip" || die "Electron $electron could not be downloaded."
  fetch -o "$WORK/SHASUMS256.txt" "$base/SHASUMS256.txt" || die "Electron's checksums could not be read."
  (cd "$WORK" && grep " \*\{0,1\}$zip\$" SHASUMS256.txt | sed 's/ \*/  /' | sha256sum -c >/dev/null 2>&1) || die "Electron's download does not match its checksum."
  mkdir -p "$LINUX_HOME/app.new/node_modules/electron/dist"
  unzip -q "$WORK/$zip" -d "$LINUX_HOME/app.new/node_modules/electron/dist" || die "Electron did not unpack."
  # node-pty ships no Linux build: it is compiled for this Electron, as box-update does, with the build tools the
  # computer has. Installing those needs an admin password, so they are named, never tried.
  for tool in python3 make g++; do
    command -v "$tool" >/dev/null 2>&1 || die "it needs python3, make and g++ to build the terminal (on Debian or Ubuntu: sudo apt install build-essential python3), then run this again."
  done
  say "Building the terminal for Electron ${electron}…"
  (cd "$LINUX_HOME/app.new" && "$BUN" x @electron/rebuild --version "$electron" --only node-pty --module-dir . >"$WORK/rebuild.log" 2>&1) || {
    tail -5 "$WORK/rebuild.log" >&2
    die "the terminal did not build."
  }
  rm -rf "$LINUX_HOME/app"
  mv "$LINUX_HOME/app.new" "$LINUX_HOME/app"
  mkdir -p "$(dirname "$LINUX_BIN")"
  cat >"$LINUX_BIN" <<'LAUNCH'
#!/bin/sh
# Docket, installed for this user by install.sh.
APP_DIR="$HOME/.local/share/docket/app"
exec env -u ELECTRON_RUN_AS_NODE "$APP_DIR/node_modules/electron/dist/electron" "$APP_DIR" "$@"
LAUNCH
  chmod 755 "$LINUX_BIN"
  say "Installed Docket $version in ~/.local/share/docket; ~/.local/bin/docket starts it."
}

open_linux() {
  # Over SSH the session has no display: the logged-in desktop's, when there is one.
  if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
    if [ -S /tmp/.X11-unix/X0 ]; then
      DISPLAY=:0
      export DISPLAY
    else
      say "No one is logged in to this computer's screen: open Docket there and paste the setup link."
      return 0
    fi
  fi
  # Its own session, so it outlives this shell and an SSH session's end.
  detach=nohup
  command -v setsid >/dev/null 2>&1 && detach=setsid
  if [ -n "$LINK" ]; then
    $detach "$LINUX_BIN" "--setup-link=$LINK" </dev/null >/dev/null 2>&1 &
  else
    $detach "$LINUX_BIN" </dev/null >/dev/null 2>&1 &
  fi
}

case "$(uname -s)" in
  Darwin) install_mac; [ -n "${DOCKET_NO_OPEN:-}" ] || open_mac ;;
  Linux) install_linux; [ -n "${DOCKET_NO_OPEN:-}" ] || open_linux ;;
  *) die "this installer is for a Mac or Linux. On Windows, use install.ps1." ;;
esac
if [ -n "$LINK" ] && [ -z "${DOCKET_NO_OPEN:-}" ]; then say "Docket opens with the setup link. Press Set up on this computer, then Allow on your Mac."; fi
