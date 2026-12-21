# Sourced by release-publish.sh; uses its begin/end phase helpers.

# electron_ready DIR: Electron's own files are in DIR (node_modules/electron): path.txt names a file that is there,
# and dist/version is the version the package says (with or without a leading v, as install.js reads it).
electron_ready() {
  [ -f "$1/path.txt" ] && [ -e "$1/dist/$(cat "$1/path.txt")" ] &&
    [ "$(sed 's/^v//' "$1/dist/version" 2>/dev/null)" = "$(sed -n 's/^  "version": "\(.*\)",\{0,1\}$/\1/p' "$1/package.json" | head -1)" ]
}

# What a fresh tree lacks after `bun install`: Electron's own files (bun runs no postinstall, so
# node_modules/electron has no dist/ and no path.txt) and the hub worker's packages (infra/hub has a lockfile of
# its own). The proofs after the release need both: the soaks start Electron, and hub:test runs in infra/hub. The
# app that ships holds neither: electron-builder packs its own download of Electron, checked against its
# checksums, and nothing of infra/. Each is INSTALLED, never copied from another checkout: Electron by its own
# install.js, which checks the download against the checksums the package carries (pinned by bun.lock), and the
# hub's by its lockfile. A copy from a person's checkout could be held to a version file and no more. Never
# fatal: without them a proof is red and says so, and a red proof never fails a release.
install_publish_extras() {
  ipe_e=node_modules/electron
  if [ -f "$ipe_e/package.json" ] && ! electron_ready "$ipe_e"; then
    rm -rf "$ipe_e/dist" "$ipe_e/path.txt"
    bun "$ipe_e/install.js" >>"$1" 2>&1 || true
    if electron_ready "$ipe_e"; then
      echo "install: Electron's own files installed"
    else
      echo "install: Electron's own files are missing from $ipe_e and could not be installed (log $1): the proofs that start Electron will be red"
    fi
  fi
  if [ -f infra/hub/package.json ] && [ ! -d infra/hub/node_modules ]; then
    if (cd infra/hub && bun install --frozen-lockfile) >>"$1" 2>&1; then
      echo "install: the hub's packages installed"
    else
      rm -rf infra/hub/node_modules
      echo "install: the hub's packages could not be installed (log $1): the hub proof will be red"
    fi
  fi
  return 0
}

install_publish_dependencies() {
  lock_digest=$(shasum -a 256 bun.lock) || return 1
  lock_digest=${lock_digest%% *}
  if [ -f node_modules/.tc-installed-lock ] &&
    [ "$(cat node_modules/.tc-installed-lock)" = "$lock_digest" ]; then
    echo "phase – install skipped (lockfile unchanged)"
    install_publish_extras "$1"
    return 0
  fi

  begin install
  # A failed install can leave partial changes, so discard the old marker.
  rm -f node_modules/.tc-installed-lock || return 1
  bun install --frozen-lockfile >"$1" 2>&1 || { tail -40 "$1" >&2; return 1; }
  printf '%s\n' "$lock_digest" >node_modules/.tc-installed-lock || return 1
  install_publish_extras "$1"
  end
}
