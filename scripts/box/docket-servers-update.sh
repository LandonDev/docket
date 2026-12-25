#!/usr/bin/env bash
# docket-servers-update [<1.0.N>]: puts a published release's Servers service in root's folder
# (docs/agents/servers.md "The code on the box"). Run by stage 86, and by box-update after a release is in place.
#
# The builds under /srv/agents belong to the user every thread runs as, so nothing is ever taken from one: root
# fetches the release's own tarball itself, checks it against its published sha256, and takes the one file out of it.
# With no version it asks for the one the current build names, which is a number and nothing more.
#
# It restarts nothing: the service notices that its file holds other code and goes when nothing is open; systemd then
# starts the new one. Until then Docket says an update waits, and his press replaces it at once.
set -euo pipefail
umask 022
lib=${DOCKET_SERVERS_LIB:-/usr/local/lib/docket-servers}
base=${BOX_UPDATE_ASSET_BASE:-https://github.com/LandonDev/docket/releases/download}
manifest=${DOCKET_SERVERS_MANIFEST:-/srv/agents/docket-builds/current/build-manifest.json}
node=${DOCKET_SERVERS_NODE:-/usr/bin/node}
file=serversServiceProcess.js

version=${1:-}
if [[ -z $version && -f $manifest ]]; then version=$(sed -nE 's/^  "version": "(1\.0\.[0-9]+)",?$/\1/p' "$manifest" | head -1); fi
[[ $version =~ ^1\.0\.[0-9]+$ ]] || { echo 'ERROR: name a published release: docket-servers-update 1.0.N' >&2; exit 2; }
have=$(cat "$lib/version" 2>/dev/null || true)
# an older one is never put back: the number may have come from a folder threads can write
if [[ $have =~ ^1\.0\.([0-9]+)$ ]] && ((${version##*.} <= BASH_REMATCH[1])) && [[ -s $lib/$file ]]; then echo "SKIP: Servers $have is here"; exit 0; fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
asset=temp-code-out-$version.tar.gz
curl -fsSL --retry 3 --retry-delay 2 --max-time 120 -o "$work/$asset.sha256" "$base/v$version/$asset.sha256"
grep -qxE "[0-9a-f]{64}  $asset" "$work/$asset.sha256" || { echo "ERROR: $asset.sha256 is not a sha256sum line for $asset" >&2; exit 1; }
curl -fsSL --retry 3 --retry-delay 2 --max-time 1800 -o "$work/$asset" "$base/v$version/$asset"
(cd "$work" && sha256sum --quiet -c "$asset.sha256") || { echo "ERROR: $asset does not match its published sha256" >&2; exit 1; }
# to stdout: no path in the archive is followed
if ! tar -xzOf "$work/$asset" "./out/main/$file" > "$work/$file" 2>/dev/null || [[ ! -s $work/$file ]]; then
  echo "ERROR: release $version carries no Servers service. The first that does is the one after it landed" >&2; exit 4
fi
"$node" --check "$work/$file"

install -d -m 755 "$lib"
if ! cmp -s "$work/$file" "$lib/$file"; then
  install -m 644 "$work/$file" "$lib/$file.new"
  mv -f "$lib/$file.new" "$lib/$file"
  echo "CHANGED: Servers $version, code $(sha256sum "$lib/$file" | cut -c1-16)"
else echo "SKIP: Servers $version has the code of ${have:-before}"; fi
echo "$version" > "$lib/version.new"
mv -f "$lib/version.new" "$lib/version"
