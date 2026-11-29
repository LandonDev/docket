# The iPad axis of scripts/ios-sim-proof.sh (TC_PAD), sourced by it. Nothing here runs when sourced: it defines
# the size table, the turn, the report copy, the `pad` set's shots as data and its two live cycles. Written for
# macOS's /bin/bash 3.2: no associative arrays, no mapfile, no ${var,,}.
#
#   TC_PAD=13l|13p|11l|11p|minil|minip   which simulator, which way up, and the window it must report:
#     13l   Docket Pad 13    landscape-left  1376 x 1032      13p   Docket Pad 13    portrait  1032 x 1376
#     11l   Docket Pad 11    landscape-left  1210 x 834       11p   Docket Pad 11    portrait   834 x 1210
#     minil Docket Pad mini  landscape-left  1133 x 744       minip Docket Pad mini  portrait   744 x 1133
#
# The launch hooks the pad set adds (the proof forwards each as SIMCTL_CHILD_<name>; TestHooks reads them):
#   TC_TEST_PANEL=agents|results|changes|notes|shut   the panel open on that section, or shut
#   TC_TEST_BESIDE=diff|file                          the thread's first edit, or its item, beside the chat
#   TC_TEST_WINDOW=<w>x<h>                            the root framed at that size inside the window; its shots are
#                                                     named framed-… and prove the arithmetic, never a real window
# and one value the existing TC_SIDEBAR hook gains: guest (the list called over a standing panel).
# TC_PAD_INBOX=healthy|faults is the test server's seed, not an app hook: the set's Inbox is healthy, and its host
# faults have one shot of their own.
#
# What the proof script owes these functions is said above each. The checker is scripts/lib/pad_check.py; its
# header is the notes contract the probe writes.

PAD_LIB=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PAD_SIZES="13l 13p 11l 11p minil minip"
PAD_DRAFT="Keep the panel open while the tests run"
# The live cycles' thread: a chat with agents, so its panel stands on Agents (the test server's ios-chat-agents).
PAD_CYCLE_THREAD="Find the slow query"
PAD_CYCLE_SESSION="ios-chat-agents"
# Every wait in a cycle; TC_PAD_NO_WAIT=1 skips them (scripts/ios-pad-check.test.ts drives the cycles with fakes).
pad_sleep() { [ "${TC_PAD_NO_WAIT:-}" = 1 ] || sleep "$1"; }

# The size table: pad_row <size> prints "<simulator> <orientation> <w> <h>", or fails for an unknown size.
pad_row() {
  case "$1" in
    13l) echo "13 landscape-left 1376 1032" ;;
    13p) echo "13 portrait 1032 1376" ;;
    11l) echo "11 landscape-left 1210 834" ;;
    11p) echo "11 portrait 834 1210" ;;
    minil) echo "mini landscape-left 1133 744" ;;
    minip) echo "mini portrait 744 1133" ;;
    *) return 1 ;;
  esac
}
# The other orientation of the same simulator (the turn cycle's far stop).
pad_partner() {
  case "$1" in
    13l) echo 13p ;; 13p) echo 13l ;; 11l) echo 11p ;; 11p) echo 11l ;; minil) echo minip ;; minip) echo minil ;;
    *) return 1 ;;
  esac
}

# pad_resolve: reads TC_PAD (unset or empty: no pad axis, PAD stays empty and nothing else is set). Refuses an
# unknown size and a Duo pose beside it (TC_DUO_POSE other than unset or none). Sets PAD, PAD_SIM (13|11|mini),
# PAD_ORIENT, PAD_W, PAD_H, PAD_SHOTS (shots/<size>, under the proof's $OUT) and TC_SIM_UDID from
# scripts/ios-pad-check.sh --udid unless TC_SIM_UDID is given. Exit 2 and one line on stderr on a refusal.
# The caller runs it before Work's sets default to the folded Duo, and owes: TC_DUO_POSE as the person gave it.
pad_resolve() {
  PAD=""
  [ -n "${TC_PAD:-}" ] || return 0
  local row
  row=$(pad_row "$TC_PAD") || { echo "ios-sim-proof: unknown TC_PAD $TC_PAD ($PAD_SIZES)" >&2; return 2; }
  case "${TC_DUO_POSE:-none}" in
    none) ;;
    *) echo "ios-sim-proof: TC_PAD=$TC_PAD and TC_DUO_POSE=$TC_DUO_POSE together: an iPad has no fold; drop one" >&2; return 2 ;;
  esac
  set -- $row
  PAD=$TC_PAD; PAD_SIM=$1; PAD_ORIENT=$2; PAD_W=$3; PAD_H=$4
  PAD_SHOTS="shots/$PAD"
  if [ -z "${TC_SIM_UDID:-}" ]; then
    TC_SIM_UDID=$("$PAD_LIB/../ios-pad-check.sh" --udid "$PAD_SIM") || { echo "ios-sim-proof: no simulator for TC_PAD=$PAD; run scripts/ios-pad-check.sh --create" >&2; return 2; }
  fi
  export TC_SIM_UDID
  return 0
}

# pad_turn [orientation]: after each boot (a SpringBoard restart puts an iPad back upright), and live in the turn
# cycle. Turns the simulator with hinge, then reads `hinge -d <udid> posture` back until it says the orientation
# (TC_PAD_TURN_TRIES reads, a second apart); fails when it did not take. Owes: TC_SIM_UDID; hinge on PATH.
pad_turn() {
  local want=${1:-$PAD_ORIENT} tries=${TC_PAD_TURN_TRIES:-5} i=0 got=""
  # An iPad has no hinge: orient says so and turns it anyway, so the read-back is the judge, not orient's exit.
  hinge -d "$TC_SIM_UDID" orient "$want" >/dev/null 2>&1 || true
  while [ "$i" -lt "$tries" ]; do
    got=$(hinge -d "$TC_SIM_UDID" posture 2>/dev/null | sed -n 's/^ *orientation: *//p' | head -n 1)
    [ "$got" = "$want" ] && { echo "ios-sim-proof: turned $want"; return 0; }
    i=$((i + 1))
    [ "$i" -lt "$tries" ] && pad_sleep 1
  done
  echo "ios-sim-proof: the turn to $want did not take (hinge posture says ${got:-nothing})" >&2
  return 1
}

# pad_clear_report: before a launch, so the last launch's report never stands in for this one's.
# pad_copy_report <shot>: copies the app's Documents/layout-report.json to $OUT/$PAD_SHOTS/layout/<shot>.json,
# beside the shot's PNG, before restore uninstalls the app. Owes: OUT, BUNDLE, TC_SIM_UDID, and pad_resolve run.
pad_container() { xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null; }
pad_clear_report() {
  local docs
  docs=$(pad_container) || return 0
  [ -n "$docs" ] && rm -f "$docs/Documents/layout-report.json"
  return 0
}
pad_copy_report() {
  local shot=$1 docs dir="$OUT/$PAD_SHOTS/layout"
  mkdir -p "$dir"
  docs=$(pad_container) || docs=""
  if [ -n "$docs" ] && cp "$docs/Documents/layout-report.json" "$dir/$shot.json" 2>/dev/null; then
    return 0
  fi
  echo "ios-sim-proof: $PAD/$shot: no layout report to copy" >&2
  return 1
}

# The pad set's shots, as data. One row a shot:
#   name|route|thread part|segment|open|hooks|looks|expect|what it shows
# hooks: KEY=value pairs split by ';' (a value may hold spaces), exported for that launch alone.
# looks: light and dark always; a11y adds the largest text size (the busiest shot). Each look's shot is
#   <name>-<look>. A framed- row is light alone: it proves arithmetic, not a look.
# expect: what pad_check.py holds the shot to beyond the rules (pad_expect_file): panel=shown|shut|absent,
#   section=<panel section>, sidebar=shown|hidden|guest, measure=<PageMeasure>, beside=diff|file, reader=1,
#   frame=<frame>, framed=<w>x<h>.
PAD_SET=(
  "panel-agents|thread|Find the slow query|chat||TC_TEST_PANEL=agents|light dark|panel=shown section=agents measure=chat|a chat with agents: the panel on Agents beside it"
  "panel-results|thread|Spring LAN check-in|chat||TC_TEST_PANEL=results|light dark|panel=shown section=results measure=chat|a Work thread: the panel on Results"
  "panel-changes|thread|Why does the gateway refuse|chat||TC_TEST_PANEL=changes|light dark|panel=shown section=changes measure=chat|a chat that edited files: the panel on Changes"
  "panel-notes|thread|Thread notes on the phone|chat||TC_TEST_PANEL=notes|light dark|panel=shown section=notes measure=chat|a thread with notes: the panel on Notes"
  "panel-shut|thread|Find the slow query|chat||TC_TEST_PANEL=shut|light dark|panel=shut measure=chat|the same chat with the panel shut: the chat centred"
  "panel-absent|thread|Read the config loader|chat|||light dark|panel=absent measure=chat|a plain chat with no notes: no column at all"
  "panel-guest|thread|Find the slow query|chat||TC_TEST_PANEL=agents;TC_SIDEBAR=guest|light dark|panel=shown section=agents sidebar=guest|the list called over a standing panel (a guest upright; both stand on its side)"
  "orchestration|thread|Ship the iOS thread screens||||light dark a11y|panel=shown section=agents|an orchestration thread: its log, its agents in the panel"
  "beside-diff-chat|thread|Why does the gateway refuse|chat||TC_TEST_BESIDE=diff;TC_TEST_PANEL=changes|light dark|beside=diff measure=chat|a diff beside its chat"
  "beside-diff-board|thread|Add dark mode to the settings|board||TC_TEST_BESIDE=diff|light dark|beside=diff|a diff over a board, the chat beside"
  "beside-file|thread|Spring LAN check-in|item||TC_TEST_BESIDE=file;TC_ITEM=pdf|light dark|beside=file measure=chat|a file beside its chat at the desktop's share"
  "beside-file-shut|thread|Spring LAN check-in|item||TC_TEST_BESIDE=file;TC_ITEM=pdf;TC_TEST_PANEL=shut|light dark|beside=file panel=shut|a file beside its chat with the panel shut: the paper at about 950 pt"
  "files-document|work-view||||TC_WORK_VIEW=files;TC_FILES=@folder/Regional trip/Travel memo.tcdoc|light dark|reader=1|Files beside a document with its comments"
  "mail|place|||mail-thread|TC_WORK_VIEW=mail;TC_LIFE_FIXTURES=1|light dark|measure=mail|Mail's columns under one bar, a message at its measure"
  "conversation|place|||chat:cosmic:c-dana|TC_WORK_VIEW=messages;TC_LIFE_FIXTURES=1|light dark|measure=chat|a Messages conversation at the chat measure"
  "settings|settings|||||light dark|measure=page|Settings at the page measure"
  "pull-request|inbox|||item|TC_PAD_INBOX=healthy|light dark|measure=page|a pull request at the page measure"
  "held-item|outbox-item|||ob2-alex||light dark|measure=page|a held item at the page measure"
  "agent-detail|thread|thread screens|fleet|agent|TC_TEST_PANEL=agents|light dark|panel=shown section=agents measure=chat|an agent's detail in the thread's column, the panel on Agents"
  "search|search|||||light dark||the Search tab: its field in its column, the tabs in the foot"
  "empty|home|||||light dark||the empty detail beside the list"
  "inbox|inbox||||TC_PAD_INBOX=healthy|light dark||a healthy Inbox"
  "inbox-faults|inbox||||TC_PAD_INBOX=faults|light dark||the Inbox's host faults, once"
  "framed-999|thread|Find the slow query|chat||TC_TEST_WINDOW=999x744;TC_TEST_PANEL=agents|light|frame=split framed=999x744|999 pt: a split, no panel"
  "framed-1000|thread|Find the slow query|chat||TC_TEST_WINDOW=1000x744;TC_TEST_PANEL=agents|light|frame=desk framed=1000x744 panel=shown sidebar=hidden|1,000 pt: a desk, one side at a time"
  "framed-1119|thread|Find the slow query|chat||TC_TEST_WINDOW=1119x744;TC_TEST_PANEL=agents|light|frame=desk framed=1119x744 panel=shown sidebar=hidden|1,119 pt: still one side at a time"
  "framed-1120|thread|Find the slow query|chat||TC_TEST_WINDOW=1120x744;TC_TEST_PANEL=agents|light|frame=desk framed=1120x744 panel=shown sidebar=shown|1,120 pt: both sides beside a 480 pt thread"
)
# The live cycles' stops, as data: name|expect. pad_turn_cycle and pad_panel_cycle shoot them.
PAD_CYCLE_STOPS=(
  "cycle-turn-1|panel=shown section=agents"
  "cycle-turn-2|turned=1 panel=shown section=agents"
  "cycle-turn-3|panel=shown section=agents"
  "cycle-panel-1|panel=shown section=agents"
  "cycle-panel-2|panel=shut"
  "cycle-panel-3|panel=shown section=agents"
)

# A framed row fits only a window at least its size (1,120 wide fits no 13-inch upright).
pad_fits() {
  local hooks=$1 w h
  case ";$hooks;" in
    *";TC_TEST_WINDOW="*) ;;
    *) return 0 ;;
  esac
  w=$(printf '%s\n' "$hooks" | tr ';' '\n' | sed -n 's/^TC_TEST_WINDOW=\([0-9]*\)x\([0-9]*\)$/\1/p')
  h=$(printf '%s\n' "$hooks" | tr ';' '\n' | sed -n 's/^TC_TEST_WINDOW=\([0-9]*\)x\([0-9]*\)$/\2/p')
  [ -n "$w" ] && [ "$w" -le "${PAD_W:-0}" ] && [ "$h" -le "${PAD_H:-0}" ]
}

# pad_shot_names: every shot the set takes at this size, one a line (after pad_resolve).
pad_shot_names() {
  local row name route thread segment open hooks looks expect what look
  for row in "${PAD_SET[@]}"; do
    IFS='|' read -r name route thread segment open hooks looks expect what <<< "$row"
    pad_fits "$hooks" || continue
    for look in $looks; do echo "$name-$look"; done
  done
}

# pad_expect_file <path>: the expectation file pad_check.py --expect reads, for this size's shots and the cycles.
pad_expect_file() {
  local out=$1 row name route thread segment open hooks looks expect what look
  : > "$out"
  for row in "${PAD_SET[@]}"; do
    IFS='|' read -r name route thread segment open hooks looks expect what <<< "$row"
    pad_fits "$hooks" || continue
    for look in $looks; do printf '%s\t%s\n' "$name-$look" "$expect" >> "$out"; done
  done
  for row in "${PAD_CYCLE_STOPS[@]}"; do
    printf '%s\t%s\n' "${row%%|*}" "${row#*|}" >> "$out"
  done
}

# pad_with_hooks <hooks> <command…>: runs the command in a subshell with the row's hooks exported.
pad_with_hooks() {
  local hooks=$1
  shift
  (
    set -f
    IFS=';'
    for kv in $hooks; do
      [ -n "$kv" ] && export "$kv"
    done
    unset IFS
    set +f
    "$@"
  )
}

# pad_shots <shoot> <appearance> <text size>: the pad set. For each row that fits and each look: the theme
# (`<appearance> light|dark`), the text size (`<text size> a11y|large`), then `<shoot> <name>-<look> <route>
# <thread> <segment> <open>` with the row's hooks exported, then the report copied beside the shot.
# Owes: <shoot> launches the app with those hooks forwarded and leaves the PNG at $OUT/$PAD_SHOTS/<name>.png
# (ios-sim-proof.sh's `shot`, once its snap knows the pad axis); <appearance> and <text size> set the simulator.
pad_shots() {
  local shoot=$1 look_fn=$2 size_fn=$3 row name route thread segment open hooks looks expect what look failed=0
  for row in "${PAD_SET[@]}"; do
    IFS='|' read -r name route thread segment open hooks looks expect what <<< "$row"
    pad_fits "$hooks" || continue
    for look in $looks; do
      case "$look" in
        a11y) "$look_fn" light; "$size_fn" a11y ;;
        *) "$look_fn" "$look" ;;
      esac
      pad_clear_report
      pad_with_hooks "$hooks" "$shoot" "$name-$look" "$route" "$thread" "$segment" "$open" || failed=1
      pad_copy_report "$name-$look" || failed=1
      [ "$look" = a11y ] && "$size_fn" large
    done
  done
  "$look_fn" light
  return $failed
}

# pad_turn_cycle <launch> <snap> <control>: one launch of the cycle's chat with a typed draft, its Resources sheet up (More → Resources: a sheet the desk still presents; Notes there is the panel),
# the panel on Agents and a turn streaming; shot, turned to the other orientation with the app running, shot,
# turned back, shot; each stop's report read and copied (cycle-turn-1..3). pad_check.py --cycle holds what came
# through and the per-stop checks hold each stop's layout (cycle-turn-2 at the turned window).
# Owes: <launch> <route> <thread> <segment> launches with the exported hooks (ios-sim-proof.sh's launch_app);
# <snap> <name> shoots without a launch; <control> <path> <json> posts to the test server (its `control`).
pad_turn_cycle() {
  local launch=$1 snap=$2 control=$3 there failed=0
  there=$(pad_row "$(pad_partner "$PAD")" | cut -d' ' -f2)
  echo "ios-sim-proof: pad turn cycle: $PAD_ORIENT → $there → $PAD_ORIENT, draft ${#PAD_DRAFT} chars, a sheet up, a turn streaming"
  pad_clear_report
  TC_ACTION="draft:$PAD_DRAFT" TC_SHEET=resources TC_TEST_PANEL=agents "$launch" thread "$PAD_CYCLE_THREAD" chat
  pad_sleep "${SETTLE:-10}"
  "$control" /stream "{\"sessionId\":\"$PAD_CYCLE_SESSION\",\"cps\":120,\"seconds\":90}" >/dev/null
  pad_sleep 4
  "$snap" cycle-turn-1 && pad_copy_report cycle-turn-1 || failed=1
  pad_turn "$there" || failed=1
  pad_sleep 3
  "$snap" cycle-turn-2 && pad_copy_report cycle-turn-2 || failed=1
  pad_turn "$PAD_ORIENT" || failed=1
  pad_sleep 3
  "$snap" cycle-turn-3 && pad_copy_report cycle-turn-3 || failed=1
  "$control" /finish "{\"sessionId\":\"$PAD_CYCLE_SESSION\"}" >/dev/null
  python3 "$PAD_LIB/pad_check.py" --cycle "$OUT/$PAD_SHOTS" cycle-turn --draft "${#PAD_DRAFT}" || failed=1
  return $failed
}

# pad_panel_cycle <launch> <snap> <control> <press>: the same launch, then the panel shut and opened again by his
# press with the app running (cycle-panel-1..3): the thread takes its new width at once and nothing else moves.
# Owes: <press> panel presses the Panel button in the running app (a DEBUG hook the probe's side adds; there is
# no live press today), plus what pad_turn_cycle owes.
pad_panel_cycle() {
  local launch=$1 snap=$2 control=$3 press=$4 failed=0
  echo "ios-sim-proof: pad panel cycle: open → shut → open, draft ${#PAD_DRAFT} chars, a sheet up, a turn streaming"
  pad_clear_report
  TC_ACTION="draft:$PAD_DRAFT" TC_SHEET=resources TC_TEST_PANEL=agents "$launch" thread "$PAD_CYCLE_THREAD" chat
  pad_sleep "${SETTLE:-10}"
  "$control" /stream "{\"sessionId\":\"$PAD_CYCLE_SESSION\",\"cps\":120,\"seconds\":90}" >/dev/null
  pad_sleep 4
  "$snap" cycle-panel-1 && pad_copy_report cycle-panel-1 || failed=1
  "$press" panel; pad_sleep 2
  "$snap" cycle-panel-2 && pad_copy_report cycle-panel-2 || failed=1
  "$press" panel; pad_sleep 2
  "$snap" cycle-panel-3 && pad_copy_report cycle-panel-3 || failed=1
  "$control" /finish "{\"sessionId\":\"$PAD_CYCLE_SESSION\"}" >/dev/null
  python3 "$PAD_LIB/pad_check.py" --cycle "$OUT/$PAD_SHOTS" cycle-panel --draft "${#PAD_DRAFT}" || failed=1
  return $failed
}

# pad_verdict: every report of this size held to the plan, after the shots and the cycles.
pad_verdict() {
  local expect="$OUT/$PAD_SHOTS/expect.tsv"
  pad_expect_file "$expect"
  python3 "$PAD_LIB/pad_check.py" "$PAD" "$OUT/$PAD_SHOTS" --expect "$expect" | tee "$OUT/$PAD_SHOTS/pad-check.txt"
  return "${PIPESTATUS[0]}"
}
