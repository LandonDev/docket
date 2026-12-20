#!/bin/zsh
# The scratch server and the isolated One Docket instance (a built preview), in the foreground of one tracked job.
export PATH=$HOME/.bun/bin:/opt/homebrew/bin:$PATH
for v in $(env | grep -E '^TEMP_CODE_(HUB|APNS)_' | cut -d= -f1); do unset $v; done
cd ~/.r7-b1/proof && bun shop.ts 9391 > shop.log 2>&1 &
echo $! > ~/.r7-b1/proof/shop.pid
cd ~/.r7-b1/wt || exit 1
if [ ! -s out/main/boot.js ]; then env -u ELECTRON_RUN_AS_NODE bun x electron-vite build > ~/.r7-b1/proof/build.log 2>&1 || { echo BUILD FAILED; exit 1; }; fi
UD="$HOME/.r7-b1/userdata"
env -u ELECTRON_RUN_AS_NODE TEMP_CODE_USER_DATA="$UD" TEMP_CODE_ALIAX_DATA_DIR="$HOME/.r7-b1/aliax" TEMP_CODE_DEBUG_PORT=9341 TEMP_CODE_ONE_DOCKET_PROOF=1 TEMP_CODE_BROWSER_ON_DEBUG_PORT=1 node_modules/electron/dist/Electron.app/Contents/MacOS/Electron --inspect=9342 . > ~/.r7-b1/proof/dev.log 2>&1 < /dev/null &
echo $! > ~/.r7-b1/proof/dev.pid
wait
