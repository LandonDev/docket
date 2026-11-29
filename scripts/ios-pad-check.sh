#!/bin/bash
# What an iPad pass needs on this Mac, one line each (the pad axis of scripts/ios-sim-proof.sh, TC_PAD).
#
#   scripts/ios-pad-check.sh                the six items; exit 0 only when all pass
#   scripts/ios-pad-check.sh --create       also creates the three "Docket Pad" simulators that are missing
#   scripts/ios-pad-check.sh --udid <13|11|mini>
#                                           prints that simulator's udid alone (for a caller); exit 2 when it
#                                           is missing, the reason on stderr
#
#   1. Xcode: scripts/ios-xcode.sh's pick (DEVELOPER_DIR, else the highest /Applications/Xcode*.app).
#   2. The iOS 27.0 simulator runtime. 27.1 has no iPad device type at all (simctl create says
#      "Incompatible device"), so the iPads run on 27.0 beside the Duo's 27.1.
#   3. The three device types, by name: iPad Pro 13-inch (M4), iPad Pro 11-inch (M4), iPad mini (A17 Pro).
#   4. The simulators "Docket Pad 13", "Docket Pad 11" and "Docket Pad mini" on that runtime, each with its
#      udid and state (--create makes the missing ones, never a second one; the proof never creates them).
#   5. hinge on PATH: it turns an iPad with no window (`hinge -d <udid> orient landscape-left`) and reads
#      the turn back (`hinge -d <udid> posture`).
#   6. xcodegen on PATH (the proof generates the project).
# Nothing here boots, shuts down or erases a simulator. Exit 2 names what is missing.
#
# Seams for scripts/ios-pad-check.test.ts: TC_XCODE_APPS_DIR (the picker's), TC_PAD_CHECK_XCRUN=<fake xcrun>,
# fakes for hinge and xcodegen on PATH.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
CREATE=0; UDID_OF=""
while [ $# -gt 0 ]; do
  case "$1" in
    --create) CREATE=1 ;;
    --udid)
      shift
      case "${1:-}" in
        13|11|mini) UDID_OF=$1 ;;
        *) echo "ios-pad-check: --udid takes 13, 11 or mini, not ${1:-nothing}" >&2; exit 2 ;;
      esac ;;
    *) echo "ios-pad-check: unknown argument $1" >&2; exit 2 ;;
  esac
  shift
done
XCRUN=${TC_PAD_CHECK_XCRUN:-xcrun}
# size|simulator name|device type name
PADS="13|Docket Pad 13|iPad Pro 13-inch (M4)
11|Docket Pad 11|iPad Pro 11-inch (M4)
mini|Docket Pad mini|iPad mini (A17 Pro)"
missing=0
ok() { printf 'ok       %s\n' "$1"; }
bad() { printf 'MISSING  %s\n' "$1"; missing=2; }

# The 27.0 runtime: "<identifier> <version>", or nothing.
find_runtime() {
  "$XCRUN" simctl list runtimes -j 2>/dev/null | python3 -c '
import json, sys
try:
    rows = json.load(sys.stdin)["runtimes"]
except Exception:
    rows = []
def key(v): return tuple(int(p) for p in v.split(".") if p.isdigit())
ios = [r for r in rows if r.get("platform") == "iOS" and r.get("isAvailable") and key(r.get("version", "0"))[:2] == (27, 0)]
ios.sort(key=lambda r: key(r["version"]))
print(ios[-1]["identifier"] + " " + ios[-1]["version"] if ios else "")' 2>/dev/null
}
# A simulator by name on the runtime: "<udid> <state>", or nothing.
find_sim() {
  "$XCRUN" simctl list devices -j 2>/dev/null | python3 -c '
import json, sys
name, runtime = sys.argv[1], sys.argv[2]
devices = json.load(sys.stdin).get("devices", {})
for rt, rows in devices.items():
    if rt != runtime: continue
    for d in rows:
        if d.get("name") == name and d.get("isAvailable", True):
            print(d["udid"] + " " + d.get("state", "")); sys.exit(0)
print("")' "$1" "$2" 2>/dev/null
}
# A device type's identifier by its name, or nothing.
find_type() {
  "$XCRUN" simctl list devicetypes -j 2>/dev/null | python3 -c '
import json, sys
rows = json.load(sys.stdin).get("devicetypes", [])
print(next((r["identifier"] for r in rows if r.get("name") == sys.argv[1]), ""))' "$1" 2>/dev/null
}
pad_field() { printf '%s\n' "$PADS" | awk -F'|' -v s="$1" -v f="$2" '$1 == s { print $f }'; }

# --udid: one line for a caller, nothing else on stdout.
if [ -n "$UDID_OF" ]; then
  runtime=$(find_runtime)
  [ -n "$runtime" ] || { echo "ios-pad-check: no iOS 27.0 simulator runtime" >&2; exit 2; }
  name=$(pad_field "$UDID_OF" 2)
  sim=$(find_sim "$name" "${runtime% *}")
  [ -n "$sim" ] || { echo "ios-pad-check: no \"$name\" on iOS 27.0; run: scripts/ios-pad-check.sh --create" >&2; exit 2; }
  echo "${sim% *}"
  exit 0
fi

# 1. Xcode
if dev=$("$here/ios-xcode.sh" 2>/tmp/tc-pad-check-xcode.err); then
  app=$(dirname "$(dirname "$dev")")
  ver=$(python3 -c 'import plistlib,sys; p=plistlib.load(open(sys.argv[1],"rb")); print(p.get("CFBundleShortVersionString",""), p.get("ProductBuildVersion",""))' "$app/Contents/version.plist" 2>/dev/null || echo "?")
  ok "xcode: $(basename "$app") $ver"
else
  bad "xcode: $(cat /tmp/tc-pad-check-xcode.err)"
fi
rm -f /tmp/tc-pad-check-xcode.err

# 2. Runtime
runtime=$(find_runtime)
if [ -n "$runtime" ]; then
  RUNTIME_ID=${runtime% *}
  ok "runtime: ${runtime#* } ($RUNTIME_ID)"
else
  RUNTIME_ID=""
  bad "runtime: no iOS 27.0 simulator runtime (27.1 has no iPad); run: DEVELOPER_DIR=${dev:-<xcode>/Contents/Developer} xcodebuild -downloadPlatform iOS -buildVersion 27.0"
fi

# 3. Device types, then 4. the simulators, one size at a time.
types=""
for size in 13 11 mini; do
  tname=$(pad_field "$size" 3)
  tid=$(find_type "$tname")
  if [ -n "$tid" ]; then
    ok "device type: $tname ($tid)"
  else
    bad "device type: $tname is not listed (install the iOS 27.0 simulator runtime)"
  fi
  types="$types$size|$tid
"
done
for size in 13 11 mini; do
  name=$(pad_field "$size" 2)
  tid=$(printf '%s' "$types" | awk -F'|' -v s="$size" '$1 == s { print $2 }')
  sim=""
  [ -n "$RUNTIME_ID" ] && sim=$(find_sim "$name" "$RUNTIME_ID")
  if [ -z "$sim" ] && [ "$CREATE" = 1 ] && [ -n "$RUNTIME_ID" ] && [ -n "$tid" ]; then
    if "$XCRUN" simctl create "$name" "$tid" "$RUNTIME_ID" >/dev/null 2>&1; then
      sim=$(find_sim "$name" "$RUNTIME_ID")
      [ -n "$sim" ] && echo "created  simulator: $name on $RUNTIME_ID"
    fi
  fi
  if [ -n "$sim" ]; then
    ok "simulator: $name ${sim% *} (${sim#* })"
  else
    bad "simulator: no \"$name\" on ${RUNTIME_ID:-an iOS 27.0 runtime}; run: scripts/ios-pad-check.sh --create"
  fi
done

# 5. hinge
if command -v hinge >/dev/null 2>&1; then
  ok "hinge: $(hinge --version 2>/dev/null | head -n 1) ($(command -v hinge))"
else
  bad "hinge: not on PATH; run: brew install artemnovichkov/tap/hinge"
fi

# 6. xcodegen
if command -v xcodegen >/dev/null 2>&1; then
  ok "xcodegen: $(command -v xcodegen)"
else
  bad "xcodegen: not on PATH; run: brew install xcodegen"
fi
exit $missing
