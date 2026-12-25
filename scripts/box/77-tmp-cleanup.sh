#!/usr/bin/env bash
# The nightly clean-up of /tmp (docs/box.md "The nightly clean-up of /tmp").
# Ubuntu's rule counts a read as use, so one search of /tmp keeps everything
# another 30 days. This one goes by birth, change and write alone.
# Installs only; the next nightly run is the first to use it.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
put /usr/local/sbin/box-tmp-keep 755 < "$BOX_DIR/tmp-keep.sh"
put /etc/systemd/system/systemd-tmpfiles-clean.service.d/box-tmp-keep.conf <<'EOF_UNIT'
# Managed by scripts/box/77-tmp-cleanup.sh: what /tmp keeps, listed first.
[Service]
ExecStartPre=/usr/local/sbin/box-tmp-keep
EOF_UNIT
((FILE_CHANGED == 0)) || systemctl daemon-reload
/usr/local/sbin/box-tmp-keep
# Last: a file of this name stands in for Ubuntu's /usr/lib/tmpfiles.d/tmp.conf.
put /etc/tmpfiles.d/tmp.conf < "$BOX_DIR/tmp.conf"
echo 'PASS: /tmp drops what nobody made, changed or wrote in 30 days'
