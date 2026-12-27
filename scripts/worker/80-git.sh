#!/usr/bin/env bash
# git's name and mail for the agents user, from the GitHub account signed in here. Before the sign-in there is nothing to do.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
if ! as_agents gh auth status >/dev/null 2>&1; then echo 'WAITS: GitHub is not signed in here yet'; exit 0; fi
if [[ -n $(as_agents git config --global user.email || true) ]]; then skip "git is $(as_agents git config --global user.name)"; exit 0; fi
if ((DRY_RUN)); then would 'set git name and mail from the GitHub account'; exit 0; fi
IFS=$'\t' read -r id login < <(as_agents gh api user --jq '[.id, .login] | @tsv')
[[ $id =~ ^[0-9]+$ && -n $login ]] || die 'GitHub did not say whose account this is'
as_agents git config --global user.name "$login"
# GitHub's own no-reply address: commits here carry no private mail address.
as_agents git config --global user.email "$id+$login@users.noreply.github.com"
changed "git is $login"
