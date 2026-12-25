#!/bin/bash
# Servers on the phone, walked by XCUITest (ios/TempCode/UITests/ServersTests.swift) against throwaway servers and a host
# of its own (scripts/ios-servers-host.ts): the list, a live terminal, an agent's shell and its asks, files and copies.
#
#   TC_SIM_UDID=<a simulator of your own> scripts/ios-servers-proof.sh [out dir]
#
# TC_SERVERS_PART=list,terminal,thread,asks,signin,notice,files,looks,pad picks parts. TC_SERVERS_BUILT=1 uses the last build. The log is
# <out>/servers.log, one line a check, with a picture of each step beside it. It ends what it started, by pid.
set -u
cd "$(dirname "$0")/.." || exit 1
repo=$PWD
out=${1:-/tmp/tc-ios-servers}
derived=${DERIVED:-$out/derived}
device=${TC_SIM_UDID:?a simulator of your own}
mkdir -p "$out"
: > "$out/servers.log"
bun scripts/ios-servers-host.ts > "$out/host.json" 2> "$out/host.err" &
host=$!
build=
trap 'kill $build $host 2>/dev/null; wait $host 2>/dev/null' EXIT
trap 'exit 143' TERM INT
for _ in $(seq 120); do
  grep -q pairingLink "$out/host.json" && break
  kill -0 $host 2>/dev/null || { cat "$out/host.err" >&2; exit 1; }
  sleep 1
done
said() { grep -h pairingLink "$out/host.json" | tail -1 | python3 -I -c "import json,sys; v=json.loads(sys.stdin.read())$1; print(v if isinstance(v,str) else json.dumps(v))"; }
export TEST_RUNNER_TC_TEST_PAIR_LINK TEST_RUNNER_TC_SERVERS_CONTROL TEST_RUNNER_TC_SERVERS_IDS TEST_RUNNER_TC_SERVERS_HOME
TEST_RUNNER_TC_TEST_PAIR_LINK=$(said "['pairingLink']")
TEST_RUNNER_TC_SERVERS_CONTROL=$(said "['control']")
TEST_RUNNER_TC_SERVERS_IDS=$(said "['ids']")
TEST_RUNNER_TC_SERVERS_HOME=$(said "['homes']['web-1']")
export TEST_RUNNER_TC_SERVERS_OUT=$out TEST_RUNNER_TC_SERVERS_PART=${TC_SERVERS_PART:-} TEST_RUNNER_TC_SERVERS_DEVICE=$device
# a host paired by an earlier run would be taken for his servers' home
xcrun simctl boot "$device" 2>/dev/null
xcrun simctl bootstatus "$device" -b > /dev/null
xcrun simctl uninstall "$device" dev.landon.tempcode.ios 2>/dev/null
xcrun simctl status_bar "$device" override --time "9:41" --batteryState charged --batteryLevel 100 --wifiBars 3 2>/dev/null
xcrun simctl spawn "$device" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true 2>/dev/null
cd ios/TempCode || exit 1
[ "${TC_SERVERS_BUILT:-}" = 1 ] || xcodegen generate -q || exit 1
xcodebuild "$([ "${TC_SERVERS_BUILT:-}" = 1 ] && echo test-without-building || echo test)" -project TempCode.xcodeproj -scheme TempCode \
  -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$derived" -only-testing:TempCodeUITests/ServersTests \
  ONLY_ACTIVE_ARCH=YES ARCHS=arm64 -skipMacroValidation -skipPackagePluginValidation COMPILATION_CACHE_ENABLE_CACHING=YES > "$out/xcodebuild.log" 2>&1 &
build=$!
# XCTest waits five minutes for the simulator's crash reporter after a test (Xcode 27.1): stopped by its own pid at the walk's last line
while kill -0 $build 2>/dev/null; do
  if grep -q "^PASS  the walk came to its end" "$out/servers.log" || grep -qE "Test Suite '(ServersTests|Selected tests)' (passed|failed)" "$out/xcodebuild.log"; then kill $build 2>/dev/null; break; fi
  sleep 3
done
grep -E "error:|BUILD FAILED" "$out/xcodebuild.log" | sort -u | head -40
cat "$out/servers.log"
! grep -q "^FAIL" "$out/servers.log" && grep -q "the walk came to its end" "$out/servers.log"
