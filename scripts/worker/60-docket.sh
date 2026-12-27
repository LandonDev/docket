#!/usr/bin/env bash
# Docket as a service, with the box's own stages: the agent apps, the launcher and unit (85), the deploy trigger the
# app updates itself by (87), the file-name index (86). Then the join command, git, and the first build of master.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
box=$WORKER_DIR/../box
if ((DRY_RUN)); then
  would 'install Claude Code, Codex, Cursor, Muse and Antigravity for agents, signed in to nothing'
  would 'install temp-code.service (TEMP_CODE_WORKER=1), box-update, its trigger and the file index'
  [[ -L /srv/agents/temp-code-builds/current ]] || would "build and start Docket at $DEPLOY_REF"
  exit 0
fi
WORKER=1 bash "$box/85-temp-code.sh"
bash "$box/87-deploy-trigger.sh"
bash "$box/86-file-index.sh"
put /usr/local/lib/docket-worker/docket-join.mjs 644 < "$WORKER_DIR/docket-join.mjs"
put /usr/local/bin/docket-join 755 <<'EOT'
#!/usr/bin/env bash
# Links this worker to the home box with a setup link from Docket on the Mac; the link is typed at the prompt.
exec /usr/bin/node /usr/local/lib/docket-worker/docket-join.mjs "$@"
EOT
# git asks gh for GitHub's password, which works from the gh sign-in on.
as_agents git config --global init.defaultBranch main
as_agents git config --global commit.gpgsign false
as_agents git config --global credential.https://github.com.helper '!/usr/bin/gh auth git-credential'
as_agents git lfs install --skip-repo >/dev/null
# The marker first: from its first start on, this data is a worker's.
if [[ ! -e $DATA/worker ]]; then
  as_agents bash -c 'umask 077; echo "This computer runs threads for its home box and is home to nothing." > "$1/worker"' bash "$DATA"
  changed "$DATA/worker"
fi
# Only the first build is made here; after that Docket's own Update brings the worker to master.
if [[ -L /srv/agents/temp-code-builds/current ]] && curl -fsS --max-time 5 http://127.0.0.1:7677/healthz >/dev/null 2>&1; then
  skip "Docket runs: $(readlink /srv/agents/temp-code-builds/current)"
else /usr/local/sbin/box-update "$DEPLOY_REF"; fi
