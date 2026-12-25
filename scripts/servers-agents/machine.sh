#!/bin/sh
# One throwaway machine of scripts/servers-agents: what a login runs sees a /home, a /tmp and a /srv of its own, and no
# process of this computer's. $MACHINE is its folder; the command comes as sshd gives a forced one.
exec unshare -Urm --pid --fork --mount-proc sh -c '
  # ssh asks the system for its home, and this login is the namespace'"'"'s root; a lent key'"'"'s socket comes along
  if [ -n "$SSH_AUTH_SOCK" ]; then
    mkdir -p "$MACHINE/tmp/agent" && mount --bind "$(dirname "$SSH_AUTH_SOCK")" "$MACHINE/tmp/agent" || exit 97
    export SSH_AUTH_SOCK="/tmp/agent/$(basename "$SSH_AUTH_SOCK")"
  fi
  mount --bind "$MACHINE/home/deploy" /root && mount --bind "$MACHINE/home" /home && mount -t tmpfs none /srv && mount --rbind "$MACHINE/tmp" /tmp || exit 97
  export HOME=/home/deploy USER=deploy LOGNAME=deploy
  unset MACHINE
  cd /home/deploy
  if [ -n "$SSH_ORIGINAL_COMMAND" ]; then exec bash -c "$SSH_ORIGINAL_COMMAND"; else exec bash -l; fi
'
