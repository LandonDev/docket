#!/usr/bin/env bash
# The GitHub sign-in of the agents user: his press at github.com/login/device, with the code shown here. Docket's own
# build needs it (a private package), and every project's clone and push. Then git's name and mail from that account.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
PRIVATE=https://github.com/LandonDev/work-kit.git
reads_github() { as_agents env GIT_TERMINAL_PROMPT=0 timeout 60 git ls-remote "$PRIVATE" HEAD >/dev/null 2>&1; }
if ((DRY_RUN)); then
  if id agents >/dev/null 2>&1 && reads_github; then skip 'GitHub is signed in'
  else would 'show a one-time code and wait 15 minutes for it at https://github.com/login/device'; fi
  exit 0
fi
as_agents git config --global init.defaultBranch main
as_agents git config --global commit.gpgsign false
as_agents git config --global credential.https://github.com.helper '!/usr/bin/gh auth git-credential'
as_agents git lfs install --skip-repo >/dev/null
if reads_github; then skip 'GitHub is signed in'
else
  echo 'NOW: open https://github.com/login/device and type the code below. This waits up to 15 minutes.'
  as_agents env BROWSER=true gh auth login --hostname github.com --git-protocol https --web 2>&1 || die 'GitHub was not signed in. Run the same command again for a new code.'
  reads_github || die "This GitHub account cannot read $PRIVATE, which Docket's build needs. Sign out (as agents: gh auth logout) and in with his own."
  changed 'GitHub is signed in'
fi
if [[ -n $(as_agents git config --global user.email || true) ]]; then skip "git is $(as_agents git config --global user.name)"; exit 0; fi
IFS=$'\t' read -r id login < <(as_agents gh api user --jq '[.id, .login] | @tsv')
[[ $id =~ ^[0-9]+$ && -n $login ]] || die 'GitHub did not say whose account this is'
as_agents git config --global user.name "$login"
# GitHub's own no-reply address: commits here carry no private mail address.
as_agents git config --global user.email "$id+$login@users.noreply.github.com"
changed "git is $login"
