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
# TC_PAD_ROWS="<name> <name> …" shoots only those rows (names as in PAD_SET below, plus cycle-turn and cycle-panel
# for the two live cycles), each in every look it lists, and judges only what was shot: for a council's reshoot of
# three or four rows instead of the hour a size takes. Unset or empty: the set runs whole. An unknown name is
# refused before the first launch (exit 2, one line on stderr), and so is a selection that names no shot and no cycle
# at this size (a framed row the window cannot hold).
# TC_PAD_WAIT=<note>:<value> is a row's wait, not an app hook (both parts non-empty; <value> may list alternatives
# separated by spaces): the shot waits (up to 40 s, one relaunch) until the running app's report says <note> is one
# of <value>. A wait that fails twice fails the row (the last screenshot is still kept), and the checker holds the
# note too. A TC_TEST_BESIDE row waits on `beside` for a terminal value, `diff file pushed none`: pad_check.py says which
# is right for the size (the pane from 800 pt of room; without it a diff is pushed and a file reads none). files-document waits on `reader.ready` 1 alone
# (the document has drawn; its companion stands in its own note, judged where the reader has 900 pt). A wait for a
# layout the size cannot hold is not made: panel.* notes wait only where the desk is (the window 1,000 pt or more).
# TC_PAD_MAIL=legacy|hosted (default legacy) is pad_check.py's `--mail`: the two Mail fixture rows are held to today's
# work-kit Mail until the hosted form lands in the pin, then set to hosted.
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
# unknown size, a Duo pose beside it (TC_DUO_POSE other than unset or none), an unknown TC_PAD_MAIL, and an unknown
# name in TC_PAD_ROWS or a selection with nothing to shoot here (it sets PAD_ROWS to the names as " a b ", empty for
# the whole set). Sets PAD, PAD_SIM (13|11|mini),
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
  case "${TC_PAD_MAIL:-legacy}" in
    legacy|hosted) ;;
    *) echo "ios-sim-proof: unknown TC_PAD_MAIL ${TC_PAD_MAIL} (legacy hosted)" >&2; return 2 ;;
  esac
  pad_rows_resolve || return 2
  PAD_SHOTS="shots/$PAD"
  if [ -z "${TC_SIM_UDID:-}" ]; then
    TC_SIM_UDID=$("$PAD_LIB/../ios-pad-check.sh" --udid "$PAD_SIM") || { echo "ios-sim-proof: no simulator for TC_PAD=$PAD; run scripts/ios-pad-check.sh --create" >&2; return 2; }
  fi
  export TC_SIM_UDID
  return 0
}

# pad_names: every name TC_PAD_ROWS may hold, one a line: the set's rows and the two cycles.
pad_names() {
  local row
  for row in "${PAD_SET[@]}"; do echo "${row%%|*}"; done
  echo cycle-turn
  echo cycle-panel
}
# pad_rows_resolve: TC_PAD_ROWS into PAD_ROWS (" a b ", or empty). Exit 2 and one line on stderr for names the
# set does not have.
pad_rows_resolve() {
  local name unknown="" names
  PAD_ROWS=""
  # The names as one string, matched by word: a `pad_names | grep -q` pipe fails under the proof's pipefail when grep
  # quits at its first match and the writer takes SIGPIPE, which named real rows unknown at random.
  names=" $(pad_names | tr '\n' ' ') "
  # Words only: no globbing of what a person typed.
  set -f
  for name in ${TC_PAD_ROWS:-}; do
    case "$names" in
      *" $name "*) PAD_ROWS="$PAD_ROWS $name" ;;
      *) unknown="$unknown $name" ;;
    esac
  done
  set +f
  if [ -n "$unknown" ]; then
    PAD_ROWS=""
    echo "ios-sim-proof: unknown TC_PAD_ROWS name(s):$unknown (the names in PAD_SET of scripts/lib/ios-pad-set.sh, cycle-turn, cycle-panel)" >&2
    return 2
  fi
  [ -z "$PAD_ROWS" ] || PAD_ROWS="$PAD_ROWS "
  # A name the size cannot hold (a framed row wider than the window) leaves nothing to shoot: refuse, not pass.
  if [ -n "$PAD_ROWS" ] && [ -z "$(pad_shot_names)" ] && ! pad_cycle_runs cycle-turn && ! pad_cycle_runs cycle-panel; then
    local named=${PAD_ROWS# }
    echo "ios-sim-proof: TC_PAD_ROWS ${named% } names no shot and no cycle at TC_PAD=$PAD (a framed row wider than the window, or a desk-only row at a split?)" >&2
    PAD_ROWS=""
    return 2
  fi
  return 0
}
# pad_picked <name>: whether the run takes this row or cycle (all of them when TC_PAD_ROWS is empty).
pad_picked() {
  [ -z "${PAD_ROWS:-}" ] && return 0
  case "$PAD_ROWS" in *" $1 "*) return 0 ;; esac
  return 1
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
  [ -n "$docs" ] || return 0
  rm -f "$docs/Documents/layout-report.json" 2>/dev/null || true
  # Confirmed: a report still there would stand in for the launch's own.
  if [ -e "$docs/Documents/layout-report.json" ]; then
    echo "ios-sim-proof: $PAD: the last launch's layout report could not be removed" >&2
    return 1
  fi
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
#   section=<panel section>, sidebar=shown|hidden|guest, measure=<PageMeasure>, beside=diff|file (pad_expect_file adds
#   segment=<the row's segment>: the route a pane or page must show), reader=1, companion=beside (the reader's column
#   stands wherever it has room: the row's TC_TEST_PANEL=comments turns the toggle on), frame=<frame>, framed=<w>x<h>.
PAD_SET=(
  "panel-agents|thread|Find the slow query|chat||TC_TEST_PANEL=agents|light dark|panel=shown section=agents measure=chat|a chat with agents: the panel on Agents beside it"
  "panel-results|thread|Spring LAN check-in|chat||TC_TEST_PANEL=results;TC_PAD_WAIT=panel.section:results|light dark|panel=shown section=results measure=chat|a Work thread: the panel on Results"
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
  "files-document|work-view||||TC_WORK_VIEW=files;TC_FILES=@folder/Regional trip/Travel memo.tcdoc;TC_TEST_PANEL=comments;TC_PAD_WAIT=reader.ready:1|light dark|reader=1 companion=beside|Files beside a document with its comments"
  "mail|place|||mail-thread|TC_WORK_VIEW=mail;TC_LIFE_FIXTURES=1|light dark|measure=mail|Mail's columns under one bar, a message at its measure"
  "conversation|place|||chat:cosmic:c-dana|TC_WORK_VIEW=messages;TC_LIFE_FIXTURES=1|light dark|measure=chat|a Messages conversation at the chat measure"
  "settings|settings|||||light dark|measure=page|Settings at the page measure"
  "pull-request|inbox|||item|TC_PAD_INBOX=healthy|light dark|measure=page|a pull request at the page measure"
  "held-item|outbox-item|||ob2-alex||light dark|measure=page|a held item at the page measure"
  "agent-detail|thread|thread screens|fleet|agent|TC_TEST_PANEL=agents|light dark|panel=shown section=agents measure=chat|an agent's detail in the thread's column, the panel on Agents"
  "search|search|||||light dark||the Search tab: its field in its column, the tabs in the foot"
  "empty|home|||||light dark||the empty detail beside the list"
  "inbox|inbox|||github|TC_PAD_INBOX=healthy|light dark||GitHub's page, healthy"
  "inbox-faults|inbox|||github|TC_PAD_INBOX=faults|light dark||GitHub's page with its host faults, once"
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

# Under Desk.width (1,000 pt of window: 11-inch portrait 834, mini portrait 744) the shell is a split with no desk: the
# app runs no diff hook and writes no terminal `beside` note, draws no panel, and the reader releases its notes. A row
# or an expectation that needs the desk is left out there, and the set says so (pad_skipped_line).
PAD_DESK_WIDTH=1000
pad_split() { [ "${PAD_W:-0}" -lt "$PAD_DESK_WIDTH" ]; }
# Rows that only exist in the desk: the pane and the push beside a chat.
pad_desk_only() {
  case "$1" in beside-*) return 0 ;; *) return 1 ;; esac
}
# pad_runs_row <name> <hooks>: whether this run shoots the row: named by TC_PAD_ROWS (or all), a window that holds its
# frame, and in the desk where it needs the desk.
pad_runs_row() {
  pad_picked "$1" || return 1
  pad_fits "$2" || return 1
  if pad_split && pad_desk_only "$1"; then return 1; fi
  return 0
}
# pad_cycle_runs <cycle>: a live cycle runs when named, and in the desk (both stand on the panel).
pad_cycle_runs() {
  pad_picked "$1" || return 1
  if pad_split; then return 1; fi
  return 0
}
# pad_split_expect <expect>: the expectation less what only the desk can meet (the panel and its section, the list as a
# guest, the reader's readiness and companion, the pane), for a size with no desk.
pad_split_expect() {
  local out="" kv
  set -f
  for kv in $1; do
    case "$kv" in panel=*|section=*|sidebar=*|reader=*|companion=*|beside=*|segment=*) ;; *) out="$out $kv" ;; esac
  done
  set +f
  echo "${out# }"
}
# pad_skipped_line: one line naming what this size leaves out, nothing when it is the desk (after pad_resolve).
pad_skipped_line() {
  local row name route thread segment open hooks looks expect what rows="" cycles="" trimmed=""
  pad_split || return 0
  for row in "${PAD_SET[@]}"; do
    IFS='|' read -r name route thread segment open hooks looks expect what <<< "$row"
    pad_picked "$name" || continue
    pad_fits "$hooks" || continue
    if pad_desk_only "$name"; then rows="$rows $name"; continue; fi
    [ "$(pad_split_expect "$expect")" = "$expect" ] || trimmed="$trimmed $name"
  done
  pad_picked cycle-turn && cycles="$cycles cycle-turn"
  pad_picked cycle-panel && cycles="$cycles cycle-panel"
  echo "ios-sim-proof: $PAD is a split ($PAD_W pt, under $PAD_DESK_WIDTH): no desk, so skipped rows:${rows:- none}; cycles:${cycles:- none}; desk-only expectations dropped from:${trimmed:- none}"
}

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
    pad_runs_row "$name" "$hooks" || continue
    for look in $looks; do echo "$name-$look"; done
  done
}

# pad_expect_file <path>: the expectation file pad_check.py --expect reads, for this size's shots and the cycles.
pad_expect_file() {
  local out=$1 row stop name route thread segment open hooks looks expect what look
  : > "$out"
  for row in "${PAD_SET[@]}"; do
    IFS='|' read -r name route thread segment open hooks looks expect what <<< "$row"
    pad_runs_row "$name" "$hooks" || continue
    # A beside row also names the route's segment its pane or page stands on: the board, the chat or the item.
    case "$expect" in *beside=*) [ -z "$segment" ] || expect="$expect segment=$segment" ;; esac
    if pad_split; then expect=$(pad_split_expect "$expect"); fi
    for look in $looks; do printf '%s\t%s\n' "$name-$look" "$expect" >> "$out"; done
  done
  for row in "${PAD_CYCLE_STOPS[@]}"; do
    stop=${row%%|*}
    # A stop is <cycle>-<n>: held only when its cycle is taken (and a split runs none).
    pad_cycle_runs "${stop%-*}" || continue
    printf '%s\t%s\n' "$stop" "${row#*|}" >> "$out"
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
    pad_runs_row "$name" "$hooks" || continue
    for look in $looks; do
      case "$look" in
        a11y) "$look_fn" light; "$size_fn" a11y ;;
        *) "$look_fn" "$look" ;;
      esac
      if ! { pad_stop_app && pad_clear_report; }; then
        echo "ios-sim-proof: $PAD/$name-$look: the old launch is not cleared; the row is not shot" >&2
        failed=1
        [ "$look" = a11y ] && "$size_fn" large
        continue
      fi
      pad_with_hooks "$hooks" "$shoot" "$name-$look" "$route" "$thread" "$segment" "$open" || failed=1
      pad_copy_report "$name-$look" || failed=1
      [ "$look" = a11y ] && "$size_fn" large
    done
  done
  "$look_fn" light
  return $failed
}

# pad_wait_parse <spec>: a row's TC_PAD_WAIT, `<note>:<value>`, into PAD_WAIT_NOTE and PAD_WAIT_VALUES. Fails on a
# spec with no colon, an empty or spaced note, or no value.
pad_wait_parse() {
  local spec=$1 note value
  case "$spec" in *:*) ;; *) return 1 ;; esac
  note=${spec%%:*}
  value=${spec#*:}
  case "$note" in ''|*[[:space:]]*) return 1 ;; esac
  case "$value" in *[![:space:]]*) ;; *) return 1 ;; esac
  PAD_WAIT_NOTE=$note
  PAD_WAIT_VALUES=$value
  return 0
}
# pad_wait_fits <note>: whether this size can hold the layout a wait asks for. The panel stands in the desk alone
# (Desk.width, 1,000 pt of window), as do the reader's notes and the push's; every other note is the same at every size.
pad_wait_fits() {
  case "$1" in
    # The panel, the reader's notes (released outside the desk) and the pane's terminal values come from the desk alone.
    panel.*|reader.*|companion*|beside|beside.*|pushed.*) ! pad_split ;;
    *) return 0 ;;
  esac
}
# pad_wait_note <seconds> <note:values>…: waits for the running app's layout report to say every spec: each `note:values`
# wants the note to read one of the words in values, or any non-empty text for `*`. Owes: pad_resolve run, the app launched.
pad_wait_note() {
  local limit=$(( $1 * 2 )) i=0 docs
  shift
  docs=$(pad_container) || return 1
  while [ "$i" -lt "$limit" ]; do
    python3 -c '
import json, sys
try:
    notes = json.load(open(sys.argv[1])).get("notes") or {}
except Exception:
    sys.exit(1)
for spec in sys.argv[2:]:
    note, _, values = spec.partition(":")
    got = str(notes.get(note, ""))
    if not got or (values.strip() != "*" and got not in values.split()):
        sys.exit(1)
' "$docs/Documents/layout-report.json" "$@" 2>/dev/null && return 0
    pad_sleep 0.5
    i=$((i + 1))
  done
  return 1
}
# pad_reset_prefs: each launch of a row starts from the first time's panel toggle (on) and no remembered section, so a
# row that shut the panel or chose a section, or the first attempt of this one, says nothing about the next.
pad_reset_prefs() {
  xcrun simctl spawn "$TC_SIM_UDID" defaults delete "$BUNDLE" desk.panel.shown >/dev/null 2>&1 || true
  xcrun simctl spawn "$TC_SIM_UDID" defaults delete "$BUNDLE" desk.panel.sections >/dev/null 2>&1 || true
}
# pad_app_running: whether the simulator still runs the app's process.
pad_app_running() {
  local listing
  listing=$(xcrun simctl spawn "$TC_SIM_UDID" launchctl list 2>/dev/null) || listing=""
  case "$listing" in *"UIKitApplication:$BUNDLE["*) return 0 ;; esac
  return 1
}
# pad_stop_app: the running process ends, and the end is confirmed (TC_PAD_STOP_TRIES looks, a second apart), before its
# report is cleared: a process that outlives its termination could write the old report back after the clear.
pad_stop_app() {
  local tries=${TC_PAD_STOP_TRIES:-6} i=0
  xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  while pad_app_running; do
    i=$((i + 1))
    if [ "$i" -ge "$tries" ]; then
      echo "ios-sim-proof: $PAD: the last launch's process is still running after $tries looks" >&2
      return 1
    fi
    pad_sleep 1
  done
  return 0
}
# pad_beside_room: whether the window holds a pane beside the chat, as pad_check.py's besideFits: the desk, and the
# window less a standing panel (320 pt unless the row shuts it) at 800 pt or more.
pad_beside_room() {
  local panel=320
  [ "${TC_TEST_PANEL:-}" = shut ] && panel=0
  pad_split && return 1
  [ $(( ${PAD_W:-0} - panel )) -ge 800 ]
}
# pad_waits_for: prints what the row's hooks wait for, one `<note> <values>` a line: a TC_TEST_BESIDE row waits for a
# terminal `beside`; a diff that has no room to stand is the push, so also for the pushed page's own evidence
# (`pushed.diff` with its file, `pushed.panel` on changes); a file also waits for the Item page's file to have loaded
# (`item.ready` 1, the PDF fixtures); a row's TC_PAD_WAIT adds its own. A wait for a layout this size cannot hold is
# left out, and a malformed TC_PAD_WAIT fails.
pad_waits_for() {
  local note values
  if [ -n "${TC_TEST_BESIDE:-}" ]; then
    pad_wait_fits beside && echo "beside diff file pushed none"
    case "$TC_TEST_BESIDE" in
      diff) if pad_wait_fits pushed.diff && ! pad_beside_room; then echo "pushed.diff *"; echo "pushed.panel changes"; fi ;;
      file) echo "item.ready 1" ;;
    esac
  fi
  if [ -n "${TC_PAD_WAIT:-}" ]; then
    pad_wait_parse "$TC_PAD_WAIT" || { echo "ios-sim-proof: TC_PAD_WAIT '$TC_PAD_WAIT' is not <note>:<value>" >&2; return 2; }
    note=$PAD_WAIT_NOTE; values=$PAD_WAIT_VALUES
    pad_wait_fits "$note" && echo "$note $values"
  fi
  return 0
}
# pad_launch_wait <launch> <snap> <name> <route> <thread> <segment> <open>: a row that waits on notes of the app. Each
# attempt stops the last process and confirms it gone, clears its report and confirms that too, resets the row's
# preferences, launches (a failed launch is a failed attempt) and waits up to 40 s; a second attempt follows a first that
# failed. The shot is taken either way, as the evidence, and the row fails (non-zero) when the wait never came, the
# launch or the cleanup failed, or the shot or its report copy failed. Returns 3 for a row with nothing to wait for here.
# Owes: <launch> <route> <thread> <segment> <open> (ios-sim-proof.sh's launch_app) and <snap> <name>, with the row's
# hooks exported.
pad_launch_wait() {
  local launch=$1 snap=$2 name=$3 route=$4 thread=$5 segment=$6 open=$7 want line specs=() shown="" tries=0 ok=0
  want=$(pad_waits_for) || return 2
  [ -n "$want" ] || return 3
  while IFS= read -r line; do
    specs+=("${line%% *}:${line#* }")
    shown="$shown ${line%% *}"
  done <<< "$want"
  while [ "$tries" -lt 2 ]; do
    if ! { pad_stop_app && pad_clear_report; }; then
      echo "ios-sim-proof: $PAD/$name: the old launch is not cleared; not launching over it" >&2
    else
      pad_reset_prefs
      if "$launch" "$route" "$thread" "$segment" "$open"; then
        pad_sleep "${SETTLE:-10}"
        if pad_wait_note 40 "${specs[@]}"; then ok=1; break; fi
        echo "ios-sim-proof: $PAD/$name: the notes did not come:${shown}" >&2
      else
        echo "ios-sim-proof: $PAD/$name: the launch failed" >&2
      fi
    fi
    tries=$((tries + 1))
    [ "$tries" -ge 2 ] || echo "ios-sim-proof: $PAD/$name: launching the row once more" >&2
  done
  pad_sleep 2
  "$snap" "$name" || ok=0
  if [ "$ok" = 1 ]; then return 0; fi
  echo "ios-sim-proof: $PAD/$name: FAILED: never read${shown} (launched twice); the last shot is kept as evidence" >&2
  return 1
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
  python3 "$PAD_LIB/pad_check.py" "$PAD" "$OUT/$PAD_SHOTS" --expect "$expect" --mail "${TC_PAD_MAIL:-legacy}" | tee "$OUT/$PAD_SHOTS/pad-check.txt"
  return "${PIPESTATUS[0]}"
}
