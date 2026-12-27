#!/usr/bin/env bash
# The whole disk for /, and swap. Ubuntu's installer leaves most of an LVM disk unused: the root grows into it, live.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
root=$(findmnt -no SOURCE /) type=$(findmnt -no FSTYPE /)
if vg=$(lvs --noheadings -o vg_name "$root" 2>/dev/null | tr -d ' ') && [[ -n $vg ]]; then
  extents=$(vgs --noheadings -o vg_free_count "$vg" | tr -d ' ')
  if ((extents > 0)) && [[ $type == ext4 || $type == xfs ]]; then run lvextend --resizefs -l +100%FREE "$root"
  else skip "$root holds all of $vg"; fi
else skip "/ is $root, not LVM"; fi
read -r _ _ _ swap < <(fence_numbers "$(ram_bytes)" "$(nproc)")
if swapon --show=NAME --noheadings | grep -q .; then skip "swap: $(swapon --show=NAME,SIZE --noheadings | tr '\n' ' ')"
elif ((DRY_RUN)); then would "make a $swap GiB swapfile"
else
  # A half-made file from a run that was cut off is made again.
  rm -f /swapfile
  fallocate -l "${swap}G" /swapfile; chmod 600 /swapfile; mkswap -q /swapfile
  swapon /swapfile
  changed "$swap GiB swapfile"
fi
if [[ -f /swapfile ]] || ((DRY_RUN)); then fstab_line '/swapfile none swap sw 0 0'; fi
put /etc/sysctl.d/60-box-swap.conf <<'EOT'
vm.swappiness=10
EOT
run sysctl -q -p /etc/sysctl.d/60-box-swap.conf
