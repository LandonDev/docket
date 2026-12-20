#!/bin/zsh
# The scratch server and the isolated One Docket instance (a built preview: Vite's dev server dies in work-kit here),
# in the foreground of one tracked job.
export PATH=$HOME/.bun/bin:$PATH
for v in $(env | grep -E '^TEMP_CODE_(HUB|APNS)_' | cut -d= -f1); do unset $v; done
cd ~/r7-b1-proof && bun shop.ts 5391 > shop.log 2>&1 &
echo $! > ~/r7-b1-proof/shop.pid
cd ~/IdeaProjects/temp-code/.claude/worktrees/r7-browser-b1 || exit 1
if [ ! -s out/main/boot.js ] || [ -n "$REBUILD" ]; then env -u ELECTRON_RUN_AS_NODE bun x electron-vite build > ~/r7-b1-proof/build.log 2>&1 || { echo BUILD FAILED; exit 1; }; fi
UD="$HOME/Library/Application Support/temp-code-r7b1"
env -u ELECTRON_RUN_AS_NODE TEMP_CODE_USER_DATA="$UD" TEMP_CODE_ALIAX_DATA_DIR="$UD-aliax" TEMP_CODE_DEBUG_PORT=9241 TEMP_CODE_ONE_DOCKET_PROOF=1 TEMP_CODE_BROWSER_ON_DEBUG_PORT=1 bun x electron-vite preview --skipBuild --inspect 9242 > ~/r7-b1-proof/dev.log 2>&1 < /dev/null &
echo $! > ~/r7-b1-proof/dev.pid
wait
