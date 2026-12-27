#!/usr/bin/env bash
# The install half of box-update (docs/box.md "Updating"), sourced by
# /usr/local/sbin/box-update and by scripts/box/test-build-once.py. Nothing
# here needs root or the live service: every function takes its paths as
# arguments and runs as the calling user (box-update calls them as agents).
#
# What a deploy lays into a fresh build directory:
#   - for a v1.0.N ref, the release's temp-code-out-1.0.N.tar.gz (the out/
#     the Mac built, package.json, release.json, bun.lock, scripts/box, a
#     build-manifest.json), fetched with its sha256 and verified;
#   - for master, a clone built with electron-vite as before;
#   - on both paths, tc-computer.exe (the Windows VM's service) cross-built
#     into the build's resources/native from the commit's own crate: a release
#     tarball carries none, so a tag deploy lays in the crate at its commit
#     first (computer_source);
#   - node_modules: a hardlinked copy of the current build's when bun.lock is
#     byte-identical (modules_plan), else a fresh `bun install` with Electron's
#     binary and the native modules rebuilt for Linux (build_script).
# BOX_UPDATE_FRESH_MODULES=1 forces the install; BOX_UPDATE_ASSET_BASE points
# a proof at a local feed in place of GitHub's release downloads.

BOX_UPDATE_REPO=${BOX_UPDATE_REPO:-LandonDev/docket}
BOX_UPDATE_ASSET_BASE=${BOX_UPDATE_ASSET_BASE:-https://github.com/$BOX_UPDATE_REPO/releases/download}

# lockfile_digest <build> → sha256 of its bun.lock, or nothing without one.
lockfile_digest() {
  [[ -f $1/bun.lock ]] || return 0
  sha256sum "$1/bun.lock" | cut -d' ' -f1
}

# modules_plan <candidate> [<current build>] → "reuse <digest>" when the
# current build's node_modules fit the candidate, else "install <reason>".
# The lockfile pins every package and Electron's version, and the native
# modules were rebuilt against that Electron, so the same lockfile means the
# same tree; the Electron binary is checked because a tree without it
# (an interrupted install) is not one to copy.
modules_plan() {
  local candidate=$1 current=${2:-} want have
  if [[ ${BOX_UPDATE_FRESH_MODULES:-0} == 1 ]]; then echo 'install BOX_UPDATE_FRESH_MODULES=1'; return 0; fi
  [[ -n $current ]] || { echo 'install no current build'; return 0; }
  want=$(lockfile_digest "$candidate")
  [[ -n $want ]] || { echo 'install the candidate has no bun.lock'; return 0; }
  have=$(lockfile_digest "$current")
  [[ $want == "$have" ]] || { echo "install bun.lock changed (${have:0:12} -> ${want:0:12})"; return 0; }
  [[ -x $current/node_modules/electron/dist/electron ]] || { echo 'install the current build has no Electron binary'; return 0; }
  echo "reuse $want"
}

# link_modules <from build> <to build>: node_modules as a hardlinked copy
# (seconds for the 800-package tree, on the same filesystem; nothing writes
# into node_modules at runtime, and pruning the old build only drops its
# links). A filesystem that refuses hardlinks gets a plain copy.
link_modules() {
  local from=$1/node_modules to=$2/node_modules
  [[ -d $from ]] || { echo "ERROR: $from is missing" >&2; return 1; }
  [[ ! -e $to ]] || { echo "ERROR: $to already exists" >&2; return 1; }
  if ! cp -al "$from" "$to" 2>/dev/null; then
    rm -rf -- "$to"
    cp -a "$from" "$to"
  fi
}

# expect_commit <ref> <sha>: a deploy that names the commit it must be (BOX_UPDATE_EXPECT, a batch's deploy through
# deploy-runner: the commit it released) builds nothing when the ref was fetched at another. A branch can move between
# the request and the fetch (a later landing pushed), and that commit was never checked by the batch.
expect_commit() {
  [[ -z ${BOX_UPDATE_EXPECT:-} || $2 == "$BOX_UPDATE_EXPECT" ]] && return 0
  echo "ERROR: $1 is at $2, not $BOX_UPDATE_EXPECT, the commit that was released; nothing was deployed" >&2
  return 1
}

# on_worker: whether this host is a worker (docs/agents/linux-workers.md), by the service's own environment file. It
# runs no Windows VM, so its builds carry no tc-computer.exe, and its trial asks nothing of Work.
on_worker() { grep -qx 'TEMP_CODE_WORKER=1' "${BOX_SERVICE_ENV:-/etc/temp-code.env}" 2>/dev/null; }

# build_script <source|asset> <reuse|install> [worker] → the bash the build unit
# runs, or nothing when the candidate is complete as laid out.
build_script() {
  local source=$1 modules=$2 host=${3:-box} steps=()
  if [[ $modules == install ]]; then
    steps+=('bun install --frozen-lockfile'
      '[[ -x node_modules/electron/dist/electron ]] || node node_modules/electron/install.js'
      'node_modules/.bin/electron-builder install-app-deps')
  fi
  [[ $source == source ]] && steps+=('node_modules/.bin/electron-vite build')
  # tc-computer.exe for the Windows VM (src/main/server/work/winvm/serviceBin.ts), cross-built with cargo-xwin into
  # the build's resources/native on both paths. A build without it fails here: its keeper could never wake the VM
  # (2026-11-25: two tag deploys shipped none and the Computers page looped on the wake).
  [[ $host == worker ]] || steps+=('bun scripts/build-tc-computer-win.ts --into resources/native')
  printf 'set -euo pipefail\n'
  # A deploy is always a whole build (scripts/lib/buildParts.ts).
  printf 'unset TEMP_CODE_BUILD_PARTS TEMP_CODE_BUILD_SOURCES\n'
  printf '%s\n' "${steps[@]}"
}

# computer_source <repo> <sha> <build>: native/tc-computer-win and scripts/build-tc-computer-win.ts as they are at
# <sha>, laid into <build> from a shallow fetch of that one commit, for build_script's exe step on a release
# asset (which carries the Mac's out/ alone). The fetch's own folder is removed either way.
computer_source() {
  local repo=$1 sha=$2 build=$3 git ok=0
  git=$(mktemp -d "$build/.computer-src.XXXXXX") || return 1
  if git -C "$git" init --quiet && git -C "$git" fetch --quiet --depth 1 "$repo" "$sha" &&
     git -C "$git" archive -o "$git/src.tar" "$sha" -- native/tc-computer-win scripts/build-tc-computer-win.ts &&
     tar -xf "$git/src.tar" -C "$build"; then ok=1; fi
  rm -rf -- "$git"
  ((ok)) || { echo "ERROR: could not lay in native/tc-computer-win at $sha from $repo" >&2; return 1; }
}

# fetch_asset <version> <dir> → downloads temp-code-out-<version>.tar.gz and
# its .sha256 into <dir>, checks the digest, prints the tarball's path.
# Exit 3 when the release has no such asset (one published before the box
# packing existed), 1 for any other failure.
fetch_asset() {
  local version=$1 dir=$2 asset="temp-code-out-$1.tar.gz" base="$BOX_UPDATE_ASSET_BASE/v$1" code
  mkdir -p "$dir"
  code=$(curl -sSL --retry 3 --retry-delay 2 --max-time 120 -o "$dir/$asset.sha256" -w '%{http_code}' "$base/$asset.sha256") || code=000
  if [[ $code == 404 ]]; then rm -f "$dir/$asset.sha256"; return 3; fi
  [[ $code == 200 ]] || { echo "ERROR: $base/$asset.sha256 answered $code" >&2; return 1; }
  grep -qE "^[0-9a-f]{64}  $asset\$" "$dir/$asset.sha256" || { echo "ERROR: $asset.sha256 is not a sha256sum line for $asset" >&2; return 1; }
  curl -fsSL --retry 3 --retry-delay 2 --max-time 1800 -o "$dir/$asset" "$base/$asset" || { echo "ERROR: download of $base/$asset failed" >&2; return 1; }
  (cd "$dir" && sha256sum --quiet -c "$asset.sha256" >/dev/null) || { echo "ERROR: $asset does not match its published sha256" >&2; return 1; }
  echo "$dir/$asset"
}

# unpack_asset <tarball> <build dir> <version>: extracts and checks what the
# box runs (the three bundles, package.json with the commit, release.json,
# bun.lock, the manifest), prints the commit sha.
unpack_asset() {
  local tar=$1 dest=$2 version=$3 f
  [[ -d $dest ]] || { echo "ERROR: $dest is not a directory" >&2; return 1; }
  tar -xzf "$tar" -C "$dest" --no-same-owner || { echo "ERROR: $tar does not extract" >&2; return 1; }
  for f in out/main/boot.js out/main/index.js out/preload/index.js out/renderer/index.html \
           package.json release.json bun.lock build-manifest.json; do
    [[ -f $dest/$f ]] || { echo "ERROR: the asset lacks $f" >&2; return 1; }
  done
  node -e '
    const fs = require("fs")
    const [dir, version] = process.argv.slice(1)
    const read = (f) => JSON.parse(fs.readFileSync(dir + "/" + f, "utf8"))
    const m = read("build-manifest.json"), p = read("package.json")
    const fail = (why) => { console.error("ERROR: " + why); process.exit(1) }
    if (p.version !== version) fail(`the asset is ${p.version}, wanted ${version}`)
    if (m.version !== p.version) fail(`manifest ${m.version} disagrees with package.json ${p.version}`)
    if (!/^[0-9a-f]{40}$/.test(String(m.sha ?? ""))) fail("the manifest names no commit")
    if (p.tempcodeBuild?.sha !== m.sha) fail("package.json tempcodeBuild.sha disagrees with the manifest")
    if (!Number.isInteger(m.contract)) fail("the manifest names no contract version")
    console.log(m.sha)
  ' "$dest" "$version"
}

# write_manifest <build> key=value... merges into <build>/build-manifest.json
# (creating it): dotted keys nest (deploy.source=asset), a value prefixed
# `json:` is parsed, and `release` is read from release.json when unset.
write_manifest() {
  local build=$1; shift
  node -e '
    const fs = require("fs")
    const [dir, ...pairs] = process.argv.slice(1)
    const path = dir + "/build-manifest.json"
    let m = {}
    try { m = JSON.parse(fs.readFileSync(path, "utf8")) } catch {}
    for (const pair of pairs) {
      const i = pair.indexOf("=")
      const keys = pair.slice(0, i).split("."), raw = pair.slice(i + 1)
      const value = raw.startsWith("json:") ? JSON.parse(raw.slice(5)) : raw
      let at = m
      for (const k of keys.slice(0, -1)) at = (at[k] && typeof at[k] === "object") ? at[k] : (at[k] = {})
      at[keys[keys.length - 1]] = value
    }
    if (m.release === undefined) {
      try { m.release = JSON.parse(fs.readFileSync(dir + "/release.json", "utf8")).n } catch {}
    }
    fs.writeFileSync(path + ".tmp", JSON.stringify(m, null, 2) + "\n")
    fs.renameSync(path + ".tmp", path)
  ' "$build" "$@"
}

# expected_of <build> → "<version> <contract>": package.json's version and
# the contract from the manifest (an asset build), else from
# src/shared/capabilities.ts (a source checkout).
expected_of() {
  node -e '
    const fs = require("fs")
    const dir = process.argv[1]
    const version = JSON.parse(fs.readFileSync(dir + "/package.json", "utf8")).version
    let contract
    try { contract = JSON.parse(fs.readFileSync(dir + "/build-manifest.json", "utf8")).contract } catch {}
    if (!Number.isInteger(contract)) {
      const m = fs.readFileSync(dir + "/src/shared/capabilities.ts", "utf8").match(/export const CONTRACT_VERSION = (\d+)/)
      if (!m) throw Error("no contract version")
      contract = Number(m[1])
    }
    console.log(version + " " + contract)
  ' "$1"
}

# vm_device_warning <build> [<machine.json>] → a WARN line on stderr when the
# standing Windows VM runs with live resize (its run/machine.json says virtio,
# docs/agents/work-winvm.md) and <build> does not read that file: such code
# starts every machine on std VGA, so a Windows hibernated on virtio-gpu would
# wake on other hardware. The way out is Turn off… in Settings → Work → Windows
# VM before the deploy. Silent otherwise; it never fails the deploy.
vm_device_warning() {
  local build=$1 file=${2:-${WINVM_DIR:-/srv/agents/win-vm}/standing/run/machine.json}
  [[ -f $file ]] && grep -Eq '"device"[[:space:]]*:[[:space:]]*"virtio"' "$file" || return 0
  grep -rqsF 'machine.json' "$build/out/main" && return 0
  echo "WARN: the Windows VM runs with live resize, and this build does not read its run/machine.json: it would wake Windows on std VGA. Turn off live resize first (Settings → Work → Windows VM → Live resize → Turn off…), then deploy." >&2
}

# ── the drain before the restart ────────────────────────────────────────
# drain_before_restart <target> <data dir>: ask the running host to let its
# work reach a stopping point before box-update restarts it (the app's
# src/main/server/updateDrain.ts). The ask is a file in the deploy trigger's
# folder, <dir>/drain: the target, then the data folder of the service about
# to be restarted, so no other Docket on the machine takes it for its own.
# The host answers in drain.ack within seconds (it starts no new turn from
# then on), says where it stands in drain.state (copied here, so the deploy
# log shows it), and writes drain.done when the restart may come: every
# running turn at a stopping point or its window over, and no gate, release,
# landing or publish in flight, or the host's own ceiling reached.
# Never fails the update: no folder, no answer (an app older than the drain,
# a host that is down), an ask taken away, or BOX_DRAIN_MAX_SECONDS with no
# word, each goes on to the restart and says so. BOX_DRAIN=0 skips it.
# The folder is writable by the app's user: the ask is created exclusively
# (never through a link), and the app's words are read as that user.
_drain_read() {
  if [[ $EUID == 0 ]]; then runuser -u agents -- head -c 400 "$1" 2>/dev/null; else head -c 400 "$1" 2>/dev/null; fi | tr -d '\000-\037\177'
}
drain_clear() {
  local dir=${TEMP_CODE_DEPLOY_DIR:-/run/temp-code/deploy}
  rm -f "$dir/drain" "$dir/drain.ack" "$dir/drain.state" "$dir/drain.done" 2>/dev/null || true
}
drain_before_restart() {
  local target=$1 data=$2 dir=${TEMP_CODE_DEPLOY_DIR:-/run/temp-code/deploy}
  local ack_s=${BOX_DRAIN_ACK_SECONDS:-10} max_s=${BOX_DRAIN_MAX_SECONDS:-1500} started=$SECONDS said= last=
  if [[ ${BOX_DRAIN:-1} != 1 ]]; then echo 'DRAIN: skipped (BOX_DRAIN=0)'; return 0; fi
  if [[ ! -d $dir ]]; then echo "DRAIN: skipped (no $dir: the deploy trigger is not installed)"; return 0; fi
  drain_clear
  # The third line is this wait's own limit: the host keeps its ceiling under it, so its words never promise past it.
  # The app's user must read the ask, and box-update runs under umask 077: the ask is made 644 as it is written, and
  # nothing is chmodded in a folder the app's user may write.
  if ! (umask 022; set -o noclobber; printf '%s\n%s\n%s\n' "$target" "$data" "$max_s" > "$dir/drain") 2>/dev/null; then
    echo 'DRAIN: skipped (the ask could not be written)'; return 0
  fi
  while [[ ! -e $dir/drain.ack ]]; do
    if ((SECONDS - started >= ack_s)); then
      echo "DRAIN: the running host did not answer in ${ack_s}s (older than the drain, or down); restarting now"
      return 0
    fi
    sleep 1
  done
  echo 'DRAIN: the host starts no new turns and lets running work reach a stopping point'
  # The process that acked: once it is gone (it crashed, or the service was stopped), nothing will say go, and the
  # service the restart brings up is already the new build; waiting on would only cut the threads it starts.
  local acker
  acker=$(_drain_read "$dir/drain.ack" || true)
  [[ $acker =~ ^[0-9]+$ ]] || acker=
  while [[ ! -e $dir/drain.done ]]; do
    if [[ ! -e $dir/drain ]]; then echo 'DRAIN: the ask was taken away; restarting now'; return 0; fi
    if [[ -n $acker && ! -d /proc/$acker ]] && ! kill -0 "$acker" 2>/dev/null; then
      echo "DRAIN: the host that answered (pid $acker) is gone; restarting now"
      return 0
    fi
    if ((SECONDS - started >= max_s)); then
      echo "DRAIN: no go from the host in ${max_s}s; restarting now"
      return 0
    fi
    said=$(_drain_read "$dir/drain.state" || true)
    if [[ -n $said && $said != "$last" ]]; then echo "DRAIN: $said"; last=$said; fi
    sleep 1
  done
  said=$(_drain_read "$dir/drain.done" || true)
  echo "DRAIN PASS: ${said:-the host said go} ($((SECONDS - started))s)"
  return 0
}
