#!/bin/sh
# One throwaway machine of scripts/servers-agents: what a login runs sees a /home, a /tmp and a /srv of its own, and no
# process of this computer's. $MACHINE is its folder; the command comes as sshd gives a forced one.
exec unshare -Urm --pid --fork --mount-proc sh -c '
  mount --bind "$MACHINE/home" /home && mount -t tmpfs none /srv && mount --bind "$MACHINE/tmp" /tmp || exit 97
  export HOME=/home/deploy USER=deploy LOGNAME=deploy
  unset MACHINE
  cd /home/deploy
  if [ -n "$SSH_ORIGINAL_COMMAND" ]; then exec bash -c "$SSH_ORIGINAL_COMMAND"; else exec bash -l; fi
'
