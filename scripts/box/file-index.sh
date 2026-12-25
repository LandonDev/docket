#!/usr/bin/env bash
# Refreshes the file-name index (stage 86, docs/box.md "Finding a file by name"): file-index.sh [root] [index].
# Runs as the agents user, so the index holds what that user's own find would see and nothing else.
set -euo pipefail
root=${1:-/} db=${2:-/var/cache/docket-files/files.db}
updatedb=$(command -v updatedb.plocate)
start=$(mktemp "$db.start.XXXXXX")
trap 'rm -f "$start"' EXIT
# node_modules is in it: a package's folder is a common thing to look for. Left out are the kernel's own file systems;
# /tmp, which changes by the minute and can hold a million folders side by side (updatedb opens all of a folder's
# children at once and dies at the file limit); and git's object stores, millions of folders nobody looks in by name.
# A folder whose time has not changed is not read again. The distribution's config is not used.
# `-l no`: plocate's own check of who may see a path needs its set-gid program; find-index.mjs opens each folder instead.
"$updatedb" -U "$root" -o "$db" -l no --prunepaths '/tmp /srv/agents/docket-data/checkpoints /srv/agents/temp-code-data/checkpoints' --prunenames '.git' --prune-bind-mounts no \
  --prunefs 'proc sysfs devpts devtmpfs tmpfs cgroup cgroup2 securityfs debugfs tracefs pstore bpf mqueue hugetlbfs configfs fusectl binfmt_misc ramfs efivarfs autofs nsfs overlay squashfs nfs nfs4 cifs fuse.sshfs fuse.rclone'
chmod 600 "$db"
# Its age counts from when the walk began: a file made during it may be missing.
touch -r "$start" "$db"
