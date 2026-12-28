#!/bin/bash
# The simulator proof for ios/TempCode: build the app for an iPhone simulator,
# install it, launch it with a pairing link in its environment (never a file),
# and keep a screenshot of each screen. Screenshots land in $TC_PROOF_DIR
# (/tmp/tc-ios-proof).
#
#   TC_TEST_PAIR_LINK="https://host/pair#XXXXX-XXXXX" TC_TEST_PAIR_NAME="The box" scripts/ios-sim-proof.sh
#
# TC_PROOF_SET picks the shots:
#   look    The kit's look gallery (DEBUG, TC_TEST_ROUTE=look; Design/LookGallery.swift), one page a shot picked by
#           TC_TEST_SEGMENT: system (the system's own controls under the neutral tint), buttons, rows, marks (the
#           status table, the type and role glyphs, the glyph sizes), waits (bones, empty states, the toast, the
#           spinner) and the whole icon set (icons, icons-2), each in light and dark, then all but the icons at the
#           largest text size. It needs no host: run it unpaired.
#   video   Live video against the local server (bun scripts/ios-sim-proof-local.ts, TC_PROOF_SET=video): a Work
#           thread's browser item playing the box engine's recorded stream, full screen, Home's Computers row and
#           its list, the list's full screen watching and driving, light and dark; judged from the app's probe and
#           the server's acks and input counts ($OUT/video-report.txt).
#   work    Milestone 46, against the local server's work seeds (scripts/lib/ios-work-seeds.ts,
#           pairs with the admin key): Home with the Outbox row and the Work band, the Outbox,
#           a held mail, its Edit sheet, the mail edited and sent from the phone (the undo
#           capsule, then the list), a held notice opening its item, the held call opened in
#           place in its thread, the thread's Results, New Workspace sheet and a new Work Chat, a
#           grant made from the post's Send menu, Away cycled from the phone with its note and
#           review, Settings → Work with the grant; Home and the Outbox once more in dark.
#           Then milestone 47 (w21 on): the Work workspace's screen with Mail, Tasks, Agenda and
#           Routines (TC_TEST_ROUTE=work-workspace), Mail on LifeKit's fixture day with a thread open,
#           Start Thread from it and the thread it starts, Tasks and its Start Thread, Agenda, Routines,
#           the voice switch, and the Item segment of "Spring LAN check-in" for each kind seedWorkItems
#           opens (TC_TEST_ITEM picks it): the PDF, the video with a comment posted at a frame, the
#           picture, the meeting, the browser with its held submit and that act opened, the form, the
#           dashboard and history. TC_WORK_ONLY=m47 shoots that part alone. Last, the voice note's
#           sheet light and dark (w60, w61); TC_WORK_ONLY=capture shoots it alone. Then the receipt's
#           sheet on the made-up scan light and dark (w62, w63) and one Save to the Unify job (w64,
#           $OUT/receipt-report.json); TC_WORK_ONLY=money shoots that alone. The clicker on a fake
#           show (c01 to c12, c20 under a pose); TC_WORK_ONLY=clicker shoots it alone.
#           TC_WORK_ONLY=m1 shoots Today, its tick and undo, and the pick on the open Duo.
#           TC_WORK_ONLY=access shoots Today, the Outbox, Messages and Settings → Diagnostics' Work Checks at the
#           largest text size with Reduce Motion on, then Today, the Outbox and Messages with Increase Contrast
#           on, and again with Reduce Transparency on.
#           TC_WORK_ONLY=m2|m3|m4|m5 shoots one of the proof steps M2d, M3d, M4c, M5c of "All of Work on the
#           iPhone" (work_m2 to work_m5): Mail, Messages and People; Files with the reader, Files, share and
#           clicker parts; the composer's @, Search's Work scope and Capture; Review, Money and a job's small
#           places. A place's shot waits on the ready file its list writes (place_shot) and holds its row count
#           with scripts/lib/work_place_check.py ($OUT/work-place-check.txt). The whole set runs them after m1.
#           TC_WORK_ONLY=fold is the Work fold cycle alone (duo_work_fold_cycle): the Duo from folded,
#           paired with the key that may act, each Work screen folded, unfolded and folded again live,
#           held by scripts/lib/duo_work_fold_check.py.
#           scripts/ios-sim-proof-local.ts then reads back on the host what went
#           ($OUT/work-report.txt).
#   digest  The digest (docs/agents/work-digest.md "The phone"), from bun scripts/ios-sim-proof-local.ts, which
#           hands it scripts/lib/ios-digest-seed.ts's state file: the empty Digest with Work on and nothing told;
#           then the work set's seeds, a Cosmic job and five tells that wait, the digest's time one minute ahead
#           so the host's own look makes the day, two tells after it; Home with the Digest row, the Digest's
#           two sections, Settings → Work's Digest section, and four notices exactly as the host sends them
#           (`tc.work`) through the delegate's route (TC_TEST_ROUTE=payload): the day's digest, and an
#           interrupt opening a held item, a thread and nothing. Light and dark; each notice's payload and
#           the layout report after it land in $OUT/payloads/.
#   nav     The shell walked as a thumb would (ios/TempCode/UITests/NavigationTests.swift): Home, a job's page, a
#           thread, the switcher, Back by the edge, a second press on a tab, a notice's Back, the app closed and
#           opened again; a line a step in nav/nav.log, each with a shot. Then the looks in light, dark and the
#           largest text. Under TC_DUO_POSE: a job's page with a thread carried folded, open and folded back, live,
#           and each pose's Home, page and thread.
#   shell   Home, a repo's page, the archived list, Needs You, GitHub's list,
#           Search with results, Settings, Hosts and a thread in its
#           shell, in light and
#           dark, Home and the workspace once more at an accessibility text size, and Home with the host gone (the status row) when
#           TC_PROOF_KILL_CMD says how to stop the host.
#           TC_TEST_THREAD="part of a title" picks the thread shot (else the newest);
#           TC_TEST_SEARCH="hello" is the query the Search shot runs;
#           TC_TEST_SEARCH_SCOPE=files opens the Search tab on the Files scope;
#           TC_PROOF_KILL_CMD="curl -s -X POST http://127.0.0.1:NNNN/quit" stops the host.
#   threads The threads scripts/ios-client-test-server.ts seeds, one per type:
#           every segment, a tool chip opened, the diff screen, the agent detail,
#           each in light and dark.
#   scroll  The 2,000-row chat glides top and back while frames are recorded;
#           the report is copied out as scroll-report.json.
#   transcript The no-jerk timeline (POST /scenario) on "Streaming on the phone",
#           four runs (light, dark, reduce motion, scrolled up), each recorded
#           (transcript/<run>.mov) and shot at every step; fails when a row on
#           screen made its state twice (row-inits.json), reduce motion was
#           not on in its run, or the scrolled-up offset moved. Needs
#           TC_TEST_CONTROL_URL (scripts/ios-sim-proof-local.ts sets it).
#   stream  POST /stream plays a bursty turn while the reader is pinned at the
#           bottom and every frame is recorded (stream-report.json); fails on
#           a frame later than its expected interval plus 8 ms.
#   glide   A tool group tapped open and shut three times, folded and
#           unfolded (TC_GLIDE_POSES), the reader at the bottom then 700 pt
#           up, each run recorded; scripts/lib/group_glide_check.py holds
#           what was drawn (rows in steps, the ones above still when up, the
#           ones under still at the bottom, no overlap).
#   replies A reply streams while the app is left and come back to (5 s, 60 s, the link dropped, the host gone for
#           a while), the reader at the bottom and then up reading; the text size and the keyboard change under
#           one, and on a Duo a fold and a turn. The app notes every row it draws twenty times a second
#           (TC_TEST_DRAWN_ROWS); scripts/lib/drawn_rows_check.py holds that no row is over another, none stands
#           twice, and the reader's place is kept. TC_REPLIES_RUNS names some of its runs; TC_REPLIES_LONG=300 adds
#           one that long. TC_PROOF_APP=<app> runs a kept app and builds nothing.
#   box     TC_TEST_THREADS ("title part|title part|…", else TC_TEST_THREAD):
#           both segments of each named thread, light only, for a real host.
#   actions The steering shots: a read key's disabled composer and card, then
#           the app re-paired with TC_TEST_PAIR_LINK_OPERATE (a key that may act):
#           the composer's button as Send, steer (a wrapping draft) and Pause,
#           a send landing as the user row, a steer's Sent then Received under
#           its bubble, a message queued for the next turn,
#           Pause and Stop mid-turn, approve and deny,
#           a question answered, Start from the plan into a build, the
#           workspace's chat draft and a new chat sent from it (one create
#           carrying its first message), the same draft opened while its host
#           is down (the test server's /hold: "Waiting for <host>" in the row)
#           and sent once the host is back, the catalog's asks erring twice with the
#           link open (/fail: "Couldn't load models" with Retry on a draft and a
#           thread's composer), Resume on a thread whose harness is gone (its turn
#           working again under its one message), a message to an agent, pin, archive and rename;
#           the composer empty, with text and mid-turn at the largest
#           accessibility size; the key shots in dark too. TC_TEST_CONTROL_URL is the test server's
#           control panel; the set reads back what landed.
#   computer A computer step held for the Mac: the card's Run now and Skip in
#           light, dark and at the accessibility size ("Save the draft in
#           TextEdit"), Run now decided (Ran now), a fresh held step from
#           /ask decided with Skip (Skipped), a safe-mode confirmation as its
#           title alone ("Send the reply in Mail"), and a held step allowed
#           while away as its away row ("Rename the folder in Finder"). Run
#           alone it shoots the read key's card first (ro-run-skip-light),
#           then pairs with TC_TEST_PAIR_LINK_OPERATE; it reads back that one
#           Run now and one Skip landed. Needs TC_TEST_CONTROL_URL.
#   catalog The catalog's asks erring twice with the link open (/fail): "Couldn't
#           load models" with Retry on a draft and a thread's composer, light and
#           dark (the actions set shoots the light pair too). Needs TC_TEST_CONTROL_URL.
#   f4      Old and missing search hits, full board history, then the scroll budget.
#   settings Settings, Hosts, a host's detail (TC_TEST_OPEN=host) and the pairing
#           sheet (TC_TEST_SHEET=pair, and pair-error for a refused code), light
#           and dark, then Settings and the detail at the accessibility size.
#   host-extras The host detail's Activity sections (iOS 21): first with the
#           read key (every reason in the footers, no deploy row live), then
#           the app re-paired with TC_TEST_PAIR_LINK_ADMIN: Build with the
#           finished deploy's row, Devices with the fixture Mac's booted
#           simulator and paired iPhone, Sync with the never-synced peer, light
#           and dark; the deploy log sheet (TC_TEST_SHEET=deploy-log) light and
#           dark; the detail at the accessibility size. The Mac bridge section
#           needs a paired Mac serving the host, so a single test server has none.
#   diff    The diff screen: the small edit of the dark-mode thread and the
#           3,600-line edit of the gateway-router thread, light and dark, then
#           the big one at the accessibility size.
#   page    An agent's html_render page: inline in the chat that published it
#           (the test server's "Why is the build slow?") and pushed full screen
#           (TC_TEST_OPEN=page), light and dark.
#   push    A notification tap (L6): a payload shaped like the hub's, routed
#           through the delegate at launch, lands on the named thread's row;
#           the navigation report proves the seq; Settings shows the row.
#   markup  Inline spans streamed slowly, shot mid-stream: no raw marks.
#   retarget A second search hit in the 2,000-row thread while it is open
#           (TC_TARGET_SEQ_NEXT): the navigation report proves the second row.
#   features The screens the 2026-10-22 batch added (master board and rules,
#           project plan, notices, failures, preamble, handoff, streaming, notes,
#           the account menu, resources, queued, stopped, the gate row, the
#           fleet confirm), light and dark, the busiest at the accessibility size;
#           then, with TC_TEST_PAIR_LINK_SECOND (the test server's second host),
#           both hosts paired: Home's one row for the linked project with both
#           hosts' threads and their glyphs, and Thread A with its host chip.
#   looks   A prototype thread's looks (docs/IOS-DESIGN.md "Prototype: the looks are the hero"), light and dark: the
#           Looks page, a look on the stage, its notes, the Build confirm, the project's Prototypes page and the
#           master board's prototype row with its strip; compare under TC_PAD alone (a phone does not offer it).
#           The same screens at the accessibility size. Pairs with TC_TEST_PAIR_LINK_OPERATE where given.
#   master  A master's board alone (features shoots its Threads page): the board, the board with its thread lines
#           shown (TC_TEST_OPEN=thread-lines) and a needs-you notice tapped (TC_TEST_NOTIFICATION with the
#           item's words), light and dark, then both boards at the accessibility size.
#   board   Lane P2's board on the test server's night seeds: "Ship the offline mode", left eight hours ago, at its
#           top (the head with its late finish, Needs you, the unseen updates above "You last looked at …"), scrolled
#           to Working, Waiting with what has not started and Finished (TC_TEST_OPEN=board-work), with its thread lines
#           (thread-lines) and its Seen updates open (seen-updates); "Polish the widgets", whose head has no finish;
#           the Masters page with the finish on the night's row; "Search offline" on its chat with its quiet busy
#           line, and "Offline writes" with its "Done about …". Each night launch first puts his seen mark back
#           (POST /night-seen), so no launch's own look moves what the next one shows. Light and dark, then the
#           iPhone at the accessibility size; under TC_PAD light and dark alone.
#   orders  What lane P1 of the Docket Philosophy batch added to a master's board and the pickers, on the test
#           server's second master ("Run the billing batch"): its board with the limit rows in the limits
#           strip's words and their presses, the board while he selects (TC_TEST_OPEN=select), the add
#           sheet, Home with the limits strip, a draft set to Master (TC_TEST_ACTION=draft-type:master),
#           and a set of questions with Take all recommended
#           under a card his message answered; light and dark, then the board and the questions at the
#           accessibility size.
#   masters The Masters page (docs/IOS-DESIGN.md "Masters") on its own seeds (TC_TEST_MASTERS_SEEDS, no relayed
#           hosts): re-paired with the acting key so a failed step reads Run again, and the second host paired; Home
#           with its Masters row, the page, its bones (TC_TEST_ACTION=masters-bones) and its empty state
#           (masters-empty), light and dark, Home and the page at the accessibility size; last the second host
#           stopped under a running app (/second/stop), its master kept as last heard.
#   glass   The chrome the Liquid Glass pass touched: a chat thread with the
#           keyboard down (read key) and up (re-paired with the acting key,
#           TC_TEST_OPEN=composer), a running, a paused, a queued and a stopped thread,
#           Home, Search, Hosts, an implementation board, a master's board,
#           the subagent list and a new thread's draft, light and dark, then
#           the chat and Home at the accessibility size. The bottom dock's
#           height lands in dock-*.json (tenths of a point).
#   return  A thread's transcript always comes back at its bottom: the
#           2,000-row thread opened on a middle row (TC_TEST_TARGET_SEQ), the
#           app sent to the background (Settings comes forward) for 5 s and
#           for 60 s and brought back, then killed and cold-launched plainly
#           so it restores that thread from its saved stack. Each step's
#           transcript-report.json (atBottom) lands in return-*.json.
#   files-anywhere  Every link of the seeded thread tapped on this run's server and on a computer behind it, a file that
#           waits for a sleeping computer, and Resources (UITests/FilesAnywhereTests.swift; files-anywhere/files.log).
#           TC_TEST_CLIP names an .mp4 for its clip.
#   keys    The iPad's keys with a hardware keyboard (UITests/KeysTests.swift through xcodebuild test): the shell's,
#           ⌘[ over a pushed diff, ⇧⌘R and Escape, ↑ ↓ Return in the lists, Return and ⌘, under the flags they
#           prove (TC_TEST_DESK_FLAGS), and on a phone nothing; keys/keys.log and a shot a key. TC_KEYS_PART picks.
#   duo     The iPhone Duo in every pose (docs/IOS-DESIGN.md "iPhone Duo"), paired
#           with TC_TEST_PAIR_LINK_OPERATE: for folded, unfolded, unfolded-portrait
#           and folded-landscape, light Home, the thread (TC_TEST_THREAD, chat),
#           Inbox, Search and Settings, dark Home and the thread, then the thread
#           matrix (duo_shots_shell, duo_shots_thread: one seeded thread per type
#           in unfolded, unfolded-portrait and half-open, the sidebar shown and
#           hidden, light and dark, the keyboard up, accessibility-large) and the
#           sheets (duo_shots_sheets); half-open: the thread and the matrix; then
#           duo_fold_cycle (a streaming implementation thread with a draft and an
#           undecided approval, folded and unfolded twice with the app running,
#           at the bottom and 700 pt up; four shots and a .mov each;
#           scripts/lib/duo_fold_check.py, each stop's dock band too), after
#           duo_unfold_idle (every type at rest, dark, opened folded and
#           unfolded live, its dock band held). Every shot's layout report and
#           pose-<sessionId>.json must match the pose's row and the thread
#           screen's rules (pose_check, scripts/lib/duo_pose_check.py); the set
#           fails on the first that does not. TC_DUO_POSES, TC_DUO_KINDS,
#           TC_DUO_HALF_OPEN=0 and TC_FOLD_RUNS narrow a hand run.
#   perf    The performance proof (docs/IOS-DESIGN.md "Performance"): nine runs,
#           one launch each, of the Measure build (Release's optimizer with the
#           launch hooks compiled in: -configuration Release with DEBUG added to
#           SWIFT_ACTIVE_COMPILATION_CONDITIONS, its own derived data beside
#           $DERIVED), headless: Simulator.app is never opened and nothing is
#           typed or tapped from outside. The app runs each (TC_TEST_PERF), plays
#           the test server's stream and load itself through TC_TEST_CONTROL_URL,
#           and writes Documents/perf/<run>.json; each lands in $OUT/perf/ with
#           the Mac's load beside it (<run>.load.txt), and
#           scripts/lib/ios_perf_check.py judges the pass against the gates that
#           are on (scripts/lib/ios_perf_gates.json). It pairs with
#           TC_TEST_PAIR_LINK_OPERATE (the typing runs need the composer) and
#           needs the server's perf fixtures (TC_TEST_PERF_SEEDS=1, which
#           scripts/ios-sim-proof-local.ts sets for this set). TC_PERF_RUNS="follow
#           rest" narrows it; TC_PERF_KEEP=<dir> keeps a copy of the built app
#           (the baseline); TC_PERF_APP=<app> measures a kept app and builds
#           nothing; TC_PERF_BASELINE="<dir> <dir>" hands the checker the
#           baseline's passes. Three passes are judged together by hand:
#           python3 scripts/lib/ios_perf_check.py --cores N <pass>/perf … --baseline <pass>/perf …
#   work-perf  The Work performance proof (docs/IOS-DESIGN.md "The Work perf proof"):
#           the perf set's Measure build, headless, its own runs (TC_WORK_PERF_RUNS, default
#           launch-today rest-today list-idle list-busy editor). The app runs each (TC_TEST_WORK_PERF, TC_TEST_WORK_PERF_SPLIT;
#           ios/TempCode/Sources/Perf/LaunchFrames.swift) and adds each launch's split to
#           Documents/work-perf/<run>.json; launch-today has three cold launches: empty (onto Today,
#           the caches dropped), cached (onto Today, after a launch that filled them) and restored
#           (after a launch that left a workspace open). The simulator skips locked. rest-today fills
#           Today, then measures ten quiet seconds after a cold launch onto it. list-idle and list-busy
#           scroll the app's 1,000-row fixture list (WorkListCheck) and count its rows; editor opens
#           a seeded document and samples the app's footprint and the WebKit processes' memory
#           (editor-webkit.json). The server has Work on
#           with the work set's m1 seeds and no relayed hosts (ios-sim-proof-local.ts); Today's LifeOS
#           part reads the fixtures. The reports land in $OUT/work-perf/ and
#           scripts/lib/ios_work_perf_check.py judges it against
#           scripts/lib/ios_work_perf_gates.json. Three passes are judged together by hand:
#           python3 scripts/lib/ios_work_perf_check.py <pass>/work-perf …
#   pad     What only the iPad's desk has (docs/IOS-DESIGN.md "iPad"), under TC_PAD: the panel on each section,
#           shut, absent on a plain chat and with the list as its guest; an orchestration thread; a diff beside a
#           chat and over a board; a file beside a chat; Files beside a document with its comments; Mail under one
#           bar; a conversation, Settings, a pull request and a held item at the measure; an agent's detail with
#           the panel; the Search tab; the empty detail; a healthy Inbox and its host faults once; light and
#           dark, the busiest at the largest text size; the boundaries at 1,000 and 1,120 pt framed inside the
#           window (TC_TEST_WINDOW; "framed" shots prove arithmetic, never a real window). Then two live cycles
#           with a typed draft, a sheet up and a turn streaming: the device turned and back, the panel shut and
#           opened by a press. The rows are data in scripts/lib/ios-pad-set.sh; scripts/lib/pad_check.py holds
#           every shot's layout report to the plan ($OUT/shots/<size>/pad-check.txt).
#   all     shell, threads, scroll, actions and push (the default).
# TC_SIM="TempCode L3" picks a device by name (default iPhone 17 Pro); TC_SIM_UDID one by id.
# TC_PROOF_HEADLESS=1 never opens Simulator.app (the perf set never does): the booted device runs with
# no window, so a set can run while a person is at the Mac. Not for a Duo pose.
# TC_PROOF_PRESS_GATE=off|on sets "Require Face ID to Send" (UserDefaults `work.press.gate`,
# PressGate.settingKey; absent means on) after every install: off lets a set press Send with no
# Face ID or passcode sheet (the simulator has no Face ID enrolled, so on, a press waits at the
# passcode). Unset writes nothing and the app's default (on) stands.
# TC_PROOF_FORCE_APPEARANCE=light|dark shoots a whole set in one theme: every `appearance` call in a set
# asks for that mode whatever it names, and each shot's file says so (`home.forced-dark.png`; a shot the set
# calls `home-dark` becomes `home-dark.forced-light.png` under light), as does $OUT/appearance.txt. Layout
# reports and checks keep their names. Unset, a set switches light and dark as it always has.
# TC_PAD=13l|13p|11l|11p|minil|minip is the iPad axis for ANY set (scripts/lib/ios-pad-set.sh): the simulator is
# "Docket Pad 13", "11" or "mini" on iOS 27.0 (scripts/ios-pad-check.sh --create makes them; the proof never
# does; the 27.1 runtime has no iPad), turned with `hinge` after the boot (it turns an iPad with no window),
# shots land in $OUT/shots/<size>/ with each launch's layout report beside it in layout/<shot>.json (copied
# before the app is removed), and pad_check.py holds every report to the size's window, frame, tabs, sides and
# measures. It is resolved before Work's parts default to the folded Duo, and refused beside a Duo pose.
# TC_DUO_POSE=none: no pose, on the ordinary iPhone (the Work parts m1 to m5 and fold start folded otherwise).
# TC_DUO_POSE=<pose> is the iPhone Duo axis for ANY set: the device defaults to
# "TempCode Duo" (bun run ios:duo:check -- --create makes it; the proof never
# does), the check runs first, the simulator is put in that pose before the
# first shot (folded|fp, folded-landscape|fl, unfolded|ul, unfolded-portrait|up,
# half-open|ho, tabletop|tt; scripts/ios-duo-pose.sh), every shot captures the LIT panel
# (`simctl io … --display=`: the default capture is the dark inner panel when
# folded, a valid black PNG), shots land in $OUT/shots/<pose>/, each shot's
# layout-report.json in $OUT/layout/<pose>/<name>.json, and pose_check holds
# the report and the PNG to the pose's row. `fold <pose>` inside a set moves
# the device with the app running. scripts/ios-sim-proof-local.ts passes the
# environment through unchanged, so `TC_DUO_POSE=unfolded TC_PROOF_SET=features
# bun scripts/ios-sim-proof-local.ts` is the whole invocation.
#
# Every set compiles the Release configuration first and stops on a break.
#
# simctl drives it rather than XCUITest: with the Command Line Tools selected
# as the developer directory, xcodebuild's test runner cannot reach the
# simulator's service hub (ios/TempCode/UITests holds the XCUITest version
# for a Mac with an Xcode selected). Nothing here prints the link or a key.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../ios/TempCode"
# The Xcode: scripts/ios-xcode.sh (DEVELOPER_DIR passes through; else the highest-versioned bundle, 27.1 at least).
DEVELOPER_DIR=$("$here/ios-xcode.sh")
export DEVELOPER_DIR
# The iPad axis (TC_PAD), before the Duo's: an iPad has no fold, so Work's parts get no folded default under it.
# shellcheck source=lib/ios-pad-set.sh
. "$here/lib/ios-pad-set.sh"
pad_resolve || exit 2
if [ -n "$PAD" ]; then
  "$here/ios-pad-check.sh" >/dev/null || { "$here/ios-pad-check.sh" || true; echo "ios-sim-proof: the pad check failed; fix the MISSING lines above" >&2; exit 2; }
elif [ "${TC_PROOF_SET:-all}" = pad ]; then
  echo "ios-sim-proof: the pad set needs TC_PAD ($PAD_SIZES)" >&2; exit 2
fi
# The iPhone Duo axis (TC_DUO_POSE): the Duo simulator, the prerequisite check, the pose table.
POSE=""; LIT=""
duo_canonical() {
  case "$1" in
    folded|fp) echo folded ;; folded-landscape|fl) echo folded-landscape ;;
    unfolded|ul) echo unfolded ;; unfolded-portrait|up) echo unfolded-portrait ;;
    half-open|ho) echo half-open ;; tabletop|tt) echo tabletop ;; *) return 1 ;;
  esac
}
# The duo set is the axis itself: it starts unfolded unless told otherwise.
[ "${TC_PROOF_SET:-all}" = duo ] && TC_DUO_POSE=${TC_DUO_POSE:-unfolded}
# The Work fold cycle and the parts m1 to m5 (TC_WORK_ONLY=fold|m1|…|m5) move the Duo: they start folded unless told
# otherwise. The whole Work set keeps its device; there the open-Duo shots run only on a Duo.
if [ -z "$PAD" ] && [ "${TC_PROOF_SET:-all}" = work ]; then
  case "${TC_WORK_ONLY:-}" in
    fold|m1|m2|m3|m4|m5) TC_DUO_POSE=${TC_DUO_POSE:-folded} ;;
  esac
fi
# TC_DUO_POSE=none runs any of them on the ordinary iPhone (TC_SIM or TC_SIM_UDID) with no pose.
[ "${TC_DUO_POSE:-}" = none ] && TC_DUO_POSE=""
if [ -n "${TC_DUO_POSE:-}" ]; then
  POSE=$(duo_canonical "$TC_DUO_POSE") || { echo "ios-sim-proof: unknown TC_DUO_POSE $TC_DUO_POSE (folded|fp, folded-landscape|fl, unfolded|ul, unfolded-portrait|up, half-open|ho, tabletop|tt)" >&2; exit 2; }
  "$here/ios-duo-check.sh" || { echo "ios-sim-proof: the Duo check failed; fix the MISSING lines above" >&2; exit 2; }
fi
case "${TC_PROOF_FORCE_APPEARANCE:-}" in
  ''|light|dark) ;;
  *) echo "ios-sim-proof: TC_PROOF_FORCE_APPEARANCE is light or dark, not $TC_PROOF_FORCE_APPEARANCE" >&2; exit 2 ;;
esac
# The tag a forced run writes into each shot's file name.
FORCED=${TC_PROOF_FORCE_APPEARANCE:+.forced-$TC_PROOF_FORCE_APPEARANCE}
case "${TC_PROOF_PRESS_GATE:-}" in
  ''|on|off) ;;
  *) echo "ios-sim-proof: TC_PROOF_PRESS_GATE is off or on, not $TC_PROOF_PRESS_GATE" >&2; exit 2 ;;
esac
SIM=${TC_SIM:-${POSE:+TempCode Duo}}
SIM=${SIM:-${PAD:+Docket Pad $PAD_SIM}}
SIM=${SIM:-iPhone 17 Pro}
OUT=${TC_PROOF_DIR:-/tmp/tc-ios-proof}
SETTLE=${TC_PROOF_SETTLE:-10}
A11Y_SIZE=${TC_PROOF_A11Y_SIZE:-accessibility-large}
SET=${TC_PROOF_SET:-all}
DERIVED=${TC_PROOF_DERIVED_DATA:-$OUT/DerivedData}
# How many jobs each xcodebuild runs (TC_PROOF_JOBS, 6 unless said): a proof shares the Mac with other builds.
JOBS=${TC_PROOF_JOBS:-6}
BUNDLE=dev.landon.tempcode.ios
mkdir -p "$OUT"
# Rebuild incrementally, but never carry a report or screenshot into a new pass.
rm -rf "$OUT/shots" "$OUT/layout" "$OUT/perf" "$OUT/work-perf" "$OUT"/*.mov
rm -f "$OUT"/*.json "$OUT/scroll-sample.txt"
mkdir -p "$OUT/shots"
echo "${TC_PROOF_FORCE_APPEARANCE:-as the set asks}" > "$OUT/appearance.txt"
scrub() { sed -E -e 's#pair\#[A-Za-z0-9-]+#pair\#<code>#g' -e 's#tc_[A-Za-z0-9]+\.[A-Za-z0-9_-]+#tc_<key>#g'; }

# The device: TC_SIM_UDID, else the newest runtime's "$SIM", booted and waited for.
if [ -z "${TC_SIM_UDID:-}" ]; then
  TC_SIM_UDID=$(xcrun simctl list devices -j available | python3 -c '
import json, sys
name = sys.argv[1]
devices = json.load(sys.stdin)["devices"]
found = [(rt, d["udid"]) for rt, ds in devices.items() for d in ds if d["name"] == name]
found.sort()
print(found[-1][1] if found else "")' "$SIM")
fi
[ -n "$TC_SIM_UDID" ] || { echo "ios-sim-proof: no simulator named $SIM" >&2; exit 2; }
if xcrun simctl boot "$TC_SIM_UDID" 2>/dev/null; then
  # A cold boot: the network and keychain daemons settle a little after bootstatus answers.
  xcrun simctl bootstatus "$TC_SIM_UDID" -b >/dev/null
  sleep 8
else
  xcrun simctl bootstatus "$TC_SIM_UDID" -b >/dev/null
fi
# The perf set runs headless: the simulator's window would come in front of the person.
# TC_PROOF_HEADLESS=1 leaves it shut for any other set too: every set drives the device with simctl and
# shoots it with `simctl io`, so only the Duo's poses (the hinge moves the window) need it open.
[ "$SET" = perf ] || [ "$SET" = work-perf ] || [ "${TC_PROOF_HEADLESS:-}" = 1 ] || open -g -a "$DEVELOPER_DIR/Applications/Simulator.app" --args -CurrentDeviceUDID "$TC_SIM_UDID" 2>/dev/null || true
# Under the iPad axis the device is turned after every boot: a fresh SpringBoard stands it upright.
[ -z "$PAD" ] || pad_turn || exit 1

if [ -n "${TC_PROOF_APP:-}" ]; then
  # An app built already (TC_PROOF_APP=<path>/TempCode.app): nothing is built, and a set of UI tests runs the runner
  # `xcodebuild build-for-testing` left in the derived data.
  APP=$TC_PROOF_APP
  xcodegen generate --quiet
  echo "ios-sim-proof: shooting the built app $APP"
elif [ "$SET" = perf ] && [ -n "${TC_PERF_APP:-}" ]; then
  # A kept app (the baseline, measured in turn with a candidate): nothing is built.
  APP=$TC_PERF_APP
  echo "ios-sim-proof: measuring the kept app $APP"
else
  xcodegen generate --quiet
  # Release first: the proof machinery is DEBUG only, so a probe call outside
  # #if DEBUG compiles here and breaks the build that ships. Signed as the Debug
  # build is (project.yml's ad hoc settings); its products sit beside Debug's.
  # TC_PROOF_RELEASE=0 leaves it out, for a set shot again over a build that already compiled in Release.
  if [ "${TC_PROOF_RELEASE:-1}" != 0 ]; then
    echo "ios-sim-proof: compiling Release for $SIM ($TC_SIM_UDID)"
    xcodebuild build -project TempCode.xcodeproj -scheme TempCode -jobs "$JOBS" -configuration Release \
      -destination "platform=iOS Simulator,id=$TC_SIM_UDID" \
      -derivedDataPath "$DERIVED" -quiet 2>&1 | scrub
    [ -d "$DERIVED/Build/Products/Release-iphonesimulator/TempCode.app" ] || { echo "ios-sim-proof: the Release build failed" >&2; exit 1; }
  fi
  if [ "$SET" = perf ] || [ "$SET" = work-perf ]; then
    # The Measure build: what Release compiles, optimized as Release is, with the
    # launch hooks (DEBUG) in. Its own derived data, so the Release check stays what ships.
    MEASURE=${TC_PERF_DERIVED_DATA:-$DERIVED-measure}
    echo "ios-sim-proof: building the Measure app for $SIM ($TC_SIM_UDID)"
    xcodebuild build -project TempCode.xcodeproj -scheme TempCode -jobs "$JOBS" -configuration Release \
      -destination "platform=iOS Simulator,id=$TC_SIM_UDID" \
      -derivedDataPath "$MEASURE" ONLY_ACTIVE_ARCH=YES 'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG' -quiet 2>&1 | scrub
    APP="$MEASURE/Build/Products/Release-iphonesimulator/TempCode.app"
  else
    echo "ios-sim-proof: building for $SIM ($TC_SIM_UDID)"
    xcodebuild build -project TempCode.xcodeproj -scheme TempCode -jobs "$JOBS" \
      -destination "platform=iOS Simulator,id=$TC_SIM_UDID" \
      -derivedDataPath "$DERIVED" -quiet 2>&1 | scrub
    APP="$DERIVED/Build/Products/Debug-iphonesimulator/TempCode.app"
  fi
fi
[ -d "$APP" ] || { echo "ios-sim-proof: no app at $APP" >&2; exit 1; }
if [ "$SET" = perf ] && [ -n "${TC_PERF_KEEP:-}" ]; then
  mkdir -p "$TC_PERF_KEEP"
  rm -rf "$TC_PERF_KEEP/TempCode.app"
  cp -R "$APP" "$TC_PERF_KEEP/TempCode.app"
  echo "ios-sim-proof: kept $TC_PERF_KEEP/TempCode.app"
fi

# Every install of the app, and the press gate's setting after it (TC_PROOF_PRESS_GATE): a fresh install has none.
install_app() {
  xcrun simctl install "$TC_SIM_UDID" "$APP"
  case "${TC_PROOF_PRESS_GATE:-}" in
    off) xcrun simctl spawn "$TC_SIM_UDID" defaults write "$BUNDLE" work.press.gate -bool false ;;
    on) xcrun simctl spawn "$TC_SIM_UDID" defaults write "$BUNDLE" work.press.gate -bool true ;;
  esac
}
xcrun simctl uninstall "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
install_app
xcrun simctl status_bar "$TC_SIM_UDID" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 >/dev/null 2>&1 || true
# A fresh simulator shows the keyboard's slide-to-type introduction the first time a field takes focus, in the keys' place.
xcrun simctl spawn "$TC_SIM_UDID" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true >/dev/null 2>&1 || true
restore() {
  xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  # The key lives in the app's keychain on the simulator: remove the app so the proof leaves nothing behind.
  xcrun simctl uninstall "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  xcrun simctl status_bar "$TC_SIM_UDID" clear >/dev/null 2>&1 || true
  xcrun simctl ui "$TC_SIM_UDID" appearance light >/dev/null 2>&1 || true
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null 2>&1 || true
  # The perf set booted its device with no window: nothing is left running (TC_PERF_KEEP_BOOTED=1 keeps it for the next pass).
  if { [ "$SET" = perf ] || [ "$SET" = work-perf ]; } && [ "${TC_PERF_KEEP_BOOTED:-}" != 1 ]; then xcrun simctl shutdown "$TC_SIM_UDID" >/dev/null 2>&1 || true; fi
}
trap restore EXIT

# The Duo axis. `fold <pose>` puts the simulator in a pose (before a launch or
# with the app running) and remembers the pose and its lit panel; `snap <name>`
# captures the lit panel and the app's layout report without a launch and
# checks both against the pose's row; `duo_shot` is `shot` under the axis, the
# one helper plans 1-3 add lines to (the directory is the pose, so one name in
# two poses never collides).
# A pose that never settles is the guest's panel switch stuck (scripts/ios-duo-pose.sh's
# header): between shots `fold` reboots the simulator once and tries again; with the app
# running (`fold <pose> live`, the fold cycle) a reboot would void the run, so it fails.
fold() {
  POSE=$(duo_canonical "$1") || { echo "ios-sim-proof: unknown pose $1" >&2; exit 2; }
  if ! LIT=$("$here/ios-duo-pose.sh" "$TC_SIM_UDID" "$POSE"); then
    # TC_PROOF_KEEP_SIM=1: a simulator other runs share is never shut down; the set goes on to its next pose.
    [ "${TC_PROOF_KEEP_SIM:-}" = 1 ] && { echo "ios-sim-proof: $POSE did not settle" >&2; return 1; }
    [ "${2:-}" = live ] && { echo "ios-sim-proof: $POSE did not settle with the app running" >&2; exit 1; }
    # A simulator others use too (TC_SIM_SHARED=1) is never restarted from here.
    [ "${TC_SIM_SHARED:-}" = 1 ] && { echo "ios-sim-proof: $POSE did not settle on a shared simulator" >&2; exit 1; }
    echo "ios-sim-proof: $POSE did not settle; rebooting the simulator once" >&2
    xcrun simctl shutdown "$TC_SIM_UDID" >/dev/null 2>&1 || true
    xcrun simctl boot "$TC_SIM_UDID" && xcrun simctl bootstatus "$TC_SIM_UDID" -b >/dev/null
    sleep 8
    xcrun simctl status_bar "$TC_SIM_UDID" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 >/dev/null 2>&1 || true
    LIT=$("$here/ios-duo-pose.sh" "$TC_SIM_UDID" "$POSE")
  fi
  echo "ios-sim-proof: fold $POSE ($LIT lit)"
}
# The report's window, size classes and classified pose must be the row for $POSE, and the
# PNG the window times the scale (± 1 px: the inner panel's one-pixel axis difference).
pose_check() {
  local png=$1 report=$2 label=$3 posefile=${4:-}
  # The thread shot's axis rides the environment: SHOT_KIND, SHOT_SIDEBAR, SHOT_DRAFT (scripts/lib/duo_pose_check.py).
  SHOT_KIND="${SHOT_KIND:-}" SHOT_SIDEBAR="${SHOT_SIDEBAR:-}" SHOT_DRAFT="${SHOT_DRAFT:-}" \
    python3 "$here/lib/duo_pose_check.py" "$png" "$report" "$POSE" "$label" "$posefile"
}
# A capture with no launch: the shot and the report go under the pose's directories.
snap() {
  local name=$1
  if [ -n "$POSE" ]; then
    mkdir -p "$OUT/shots/$POSE" "$OUT/layout/$POSE"
    xcrun simctl io "$TC_SIM_UDID" screenshot --display="$LIT" --type png "$OUT/shots/$POSE/$name$FORCED.png" >/dev/null 2>&1
    local container
    container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
    [ -n "$container" ] && cp "$container/Documents/layout-report.json" "$OUT/layout/$POSE/$name.json" 2>/dev/null || true
    # The thread screen's own pose record and the transcript's report, beside the layout report.
    local sid
    sid=$(python3 -c 'import json,sys; print((json.load(open(sys.argv[1])).get("route") or {}).get("thread", ""))' "$OUT/layout/$POSE/$name.json" 2>/dev/null || true)
    rm -f "$OUT/layout/$POSE/$name.pose.json" "$OUT/layout/$POSE/$name.transcript.json"
    if [ -n "$container" ] && [ -n "$sid" ]; then
      cp "$container/Documents/pose-$sid.json" "$OUT/layout/$POSE/$name.pose.json" 2>/dev/null || true
      cp "$container/Documents/transcript-report.json" "$OUT/layout/$POSE/$name.transcript.json" 2>/dev/null || true
    fi
    pose_check "$OUT/shots/$POSE/$name$FORCED.png" "$OUT/layout/$POSE/$name.json" "$name" "$OUT/layout/$POSE/$name.pose.json"
  elif [ -n "$PAD" ]; then
    # Each status is kept and returned: the caller may be an OR-list, where errexit is off and a lost status is a
    # passing row. The pad set fails on a report it cannot copy; the other sets under TC_PAD keep their old leniency.
    local rc=0
    mkdir -p "$OUT/$PAD_SHOTS"
    xcrun simctl io "$TC_SIM_UDID" screenshot --type png "$OUT/$PAD_SHOTS/$name$FORCED.png" >/dev/null 2>&1 || { echo "ios-sim-proof: $PAD/$name$FORCED: the screenshot failed" >&2; rc=1; }
    # This launch's layout report beside its shot, before restore removes the app (the reports keep their names).
    pad_copy_report "$name" || { [ "$SET" = pad ] && rc=1; }
    echo "ios-sim-proof: $PAD/$name$FORCED"
    return $rc
  else
    xcrun simctl io "$TC_SIM_UDID" screenshot --type png "$OUT/shots/$name$FORCED.png" >/dev/null 2>&1
    # Each shot's layout report beside it (layout/<shot>.json), before restore removes the app: what
    # scripts/lib/proof_compare.py holds between two revisions.
    mkdir -p "$OUT/layout"; local lc; lc=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
    [ -n "$lc" ] && cp "$lc/Documents/layout-report.json" "$OUT/layout/$name.json" 2>/dev/null || true
    echo "ios-sim-proof: $name$FORCED"
  fi
}
duo_shot() { shot "$@"; }

# One launch per shot. The pairing happens on the first; the key then sits in
# the simulator's keychain and the app routes itself to the asked screen.
#   shot <name> <route> [thread part] [segment] [open] [settle]
shot() {
  local name=$1 route=$2 thread=${3:-${TC_TEST_THREAD:-}} segment=${4:-} open=${5:-} settle=${6:-$SETTLE}
  if [ -n "$POSE" ]; then
    # The last launch's records never stand in for this one's.
    local docs
    docs=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
    [ -n "$docs" ] && rm -f "$docs"/Documents/pose-*.json "$docs/Documents/transcript-report.json" "$docs/Documents/layout-report.json"
  fi
  # Under the iPad axis too: the report copied beside a shot is this launch's, so the old process is gone and its
  # report removed, both confirmed, before the launch.
  if [ -n "$PAD" ] && ! { pad_stop_app && pad_clear_report; }; then
    echo "ios-sim-proof: $name: the old launch is not cleared; not launching over it" >&2
    return 1
  fi
  # The launch's status is kept past the screenshot (the evidence) and returned: this may run in an OR-list.
  local launched=0 shot_rc=0
  launch_app "$route" "$thread" "$segment" "$open" || launched=$?
  if [ "${TC_PROOF_PROFILE:-}" = 1 ] && [ "$name" = long-scrolled ]; then
    proof_pid=$(pgrep -f "/CoreSimulator/Devices/$TC_SIM_UDID/data/Containers/Bundle/Application/.*/TempCode.app/TempCode" | head -1)
    if [ -n "$proof_pid" ]; then
      sample "$proof_pid" 56 1 -mayDie -file "$OUT/scroll-sample.txt" >/dev/null 2>&1 &
    fi
  fi
  # TC_PROOF_SLOW=<s>: that much longer before each picture, on a Mac under load.
  sleep "$((settle + ${TC_PROOF_SLOW:-0}))"
  snap "$name" || shot_rc=$?
  if [ "$launched" -ne 0 ]; then
    echo "ios-sim-proof: $name: the launch failed ($launched)" >&2
    return "$launched"
  fi
  return "$shot_rc"
}
# The launch alone, for a set that shoots several times in one run (transcript, stream).
#   launch_app <route> [thread part] [segment] [open]
launch_app() {
  local route=$1 thread=${2:-${TC_TEST_THREAD:-}} segment=${3:-} open=${4:-} control=""
  # The server's control, for a run that drives it: a perf run, and work-perf's list-busy, which plays /load.
  [ -n "${TC_PERF_RUN:-}" ] || [ "${TC_WORK_PERF_RUN:-}" = list-busy ] || [ -n "${TC_PAGE_CHECK:-}" ] && control=${TC_TEST_CONTROL_URL:-}
  SIMCTL_CHILD_TC_DUO_POSE="$POSE" \
  SIMCTL_CHILD_TC_TEST_PAIR_LINK="${TC_TEST_PAIR_LINK:-}" \
  SIMCTL_CHILD_TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-}" \
  SIMCTL_CHILD_TC_TEST_PAIR_LINK_SECOND="${TC_PAIR_SECOND:-}" \
  SIMCTL_CHILD_TC_TEST_PAIR_NAME_SECOND="${TC_PAIR_SECOND:+Second test host}" \
  SIMCTL_CHILD_TC_TEST_HOME_SCROLL="${TC_HOME_SCROLL:-}" \
  SIMCTL_CHILD_TC_TEST_ROUTE="$route" \
  SIMCTL_CHILD_TC_TEST_THREAD="$thread" \
  SIMCTL_CHILD_TC_TEST_SEARCH="${TC_TEST_SEARCH:-}" \
  SIMCTL_CHILD_TC_TEST_SEARCH_SCOPE="${TC_TEST_SEARCH_SCOPE:-}" \
  SIMCTL_CHILD_TC_TEST_SEGMENT="$segment" \
  SIMCTL_CHILD_TC_TEST_OPEN="$open" \
  SIMCTL_CHILD_TC_TEST_SIDEBAR="${TC_SIDEBAR:-}" \
  SIMCTL_CHILD_TC_TEST_PANEL="${TC_TEST_PANEL:-}" \
  SIMCTL_CHILD_TC_TEST_BESIDE="${TC_TEST_BESIDE:-}" \
  SIMCTL_CHILD_TC_TEST_WINDOW="${TC_TEST_WINDOW:-}" \
  SIMCTL_CHILD_TC_TEST_COMMANDS="${PAD:+1}" \
  SIMCTL_CHILD_TC_TEST_TARGET_SEQ="${TC_TARGET_SEQ:-}" \
  SIMCTL_CHILD_TC_TEST_TARGET_SEQ_NEXT="${TC_TARGET_SEQ_NEXT:-}" \
  SIMCTL_CHILD_TC_TEST_STREAM_DRAG="${TC_STREAM_DRAG:-}" \
  SIMCTL_CHILD_TC_TEST_DRAWN_ROWS="${TC_DRAWN_ROWS:-}" \
  SIMCTL_CHILD_TC_TEST_HISTORY="${TC_HISTORY_RUN:-}" \
  SIMCTL_CHILD_TC_TEST_PAGE_CHECK="${TC_PAGE_CHECK:-}" \
  SIMCTL_CHILD_TC_TEST_SCROLL="${TC_SCROLL_RUN:-}" \
  SIMCTL_CHILD_TC_TEST_ACTION="${TC_ACTION:-}" \
  SIMCTL_CHILD_TC_TEST_SHEET="${TC_SHEET:-}" \
  SIMCTL_CHILD_TC_TEST_NOTIFICATION="${TC_NOTIFY:-}" \
  SIMCTL_CHILD_TC_TEST_PAYLOAD="${TC_PAYLOAD:-}" \
  SIMCTL_CHILD_TC_TEST_SCROLL_UP="${TC_SCROLL_UP_RUN:-}" \
  SIMCTL_CHILD_TC_TEST_STREAM="${TC_STREAM_RUN:-}" \
  SIMCTL_CHILD_TC_TEST_STREAM_SECONDS="${TC_STREAM_SECONDS:-}" \
  SIMCTL_CHILD_TC_TEST_GROUP_GLIDE="${TC_GROUP_GLIDE:-}" \
  SIMCTL_CHILD_TC_TEST_PERF="${TC_PERF_RUN:-}" \
  SIMCTL_CHILD_TC_TEST_WORK_PERF="${TC_WORK_PERF_RUN:-}" \
  SIMCTL_CHILD_TC_TEST_WORK_PERF_SPLIT="${TC_WORK_PERF_SPLIT:-}" \
  SIMCTL_CHILD_TC_TEST_WORK_VIEW="${TC_WORK_VIEW:-}" \
  SIMCTL_CHILD_TC_TEST_LIFE_FIXTURES="${TC_LIFE_FIXTURES:-${TC_TEST_LIFE_FIXTURES:-}}" \
  SIMCTL_CHILD_TC_TEST_ITEM="${TC_ITEM:-}" \
  SIMCTL_CHILD_TC_TEST_CLICKER="${TC_CLICKER:-}" \
  SIMCTL_CHILD_TC_TEST_SHARE="${TC_SHARE:-}" \
  SIMCTL_CHILD_TC_TEST_SHARE_JOB="${TC_SHARE_JOB:-}" \
  SIMCTL_CHILD_TC_TEST_FILES="${TC_FILES:-}" \
  SIMCTL_CHILD_TC_TEST_FILES_QUERY="${TC_FILES_QUERY:-}" \
  SIMCTL_CHILD_TC_TEST_PLACE_TOP="${TC_PLACE_TOP:-}" \
  SIMCTL_CHILD_TC_TEST_CHIP="${TC_CHIP:-}" \
  SIMCTL_CHILD_TC_TEST_JOB="${TC_JOB:-}" \
  SIMCTL_CHILD_TC_TEST_COMPUTER="${TC_COMPUTER:-}" \
  SIMCTL_CHILD_TC_TEST_LINK="${TC_LINK:-}" \
  SIMCTL_CHILD_TC_TEST_CONTROL_URL="$control" \
    xcrun simctl launch --terminate-running-process "$TC_SIM_UDID" "$BUNDLE" >/dev/null
}
# The theme a set asks for, or the forced one (TC_PROOF_FORCE_APPEARANCE) whatever it asks.
appearance() { xcrun simctl ui "$TC_SIM_UDID" appearance "${TC_PROOF_FORCE_APPEARANCE:-$1}" >/dev/null 2>&1 || true; }
# Wait up to $2 seconds for a report file to exist and hold something.
wait_for() { local i=0; while [ ! -s "$1" ] && [ "$i" -lt "$(( $2 * 2 ))" ]; do sleep 0.5; i=$((i + 1)); done; [ -s "$1" ]; }

# Under the Duo axis the device takes the asked pose before the first launch.
[ -n "$POSE" ] && fold "$POSE"

# The first launch pairs. The app logs the outcome under its subsystem (never
# the code or a key); read it back, try once more if nothing landed, and stop
# early rather than shoot a matrix of empty screens.
PAIR_SINCE=$(date '+%Y-%m-%d %H:%M:%S')
pairing_log() {
  xcrun simctl spawn "$TC_SIM_UDID" log show --start "$PAIR_SINCE" \
    --predicate 'subsystem == "dev.landon.tempcode" AND category == "pairing"' --style compact 2>/dev/null | scrub
}
pair() {
  local attempt
  PAIR_SINCE=$(date '+%Y-%m-%d %H:%M:%S')
  for attempt in 1 2; do
    shot 00-pairing home >/dev/null
    if pairing_log | /usr/bin/grep -q "pairing done"; then return 0; fi
    if pairing_log | /usr/bin/grep -q "pairing failed"; then
      echo "ios-sim-proof: $(pairing_log | /usr/bin/grep 'pairing failed' | tail -n 1 | sed -E 's/^.*\] //')" >&2
      return 3
    fi
    echo "ios-sim-proof: no pairing outcome after launch $attempt" >&2
  done
  return 3
}
# The Duo set types into the composer (the keyboard shots, the fold run's draft): it pairs with the key that may act.
# The perf set's typing runs do too, and the files-anywhere set opens Resources, which asks for one.
if { [ "$SET" = duo ] || [ "$SET" = perf ] || [ "$SET" = files-anywhere ]; } && [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_OPERATE; fi
# The work set presses Send, Edit and Away and reads Settings → Work: it pairs with the admin key. Its fold cycle
# (TC_WORK_ONLY=fold) presses nothing and pairs as the duo set does, with the key that may act.
if [ "$SET" = work ] && [ "${TC_WORK_ONLY:-}" = fold ] && [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_OPERATE
elif { [ "$SET" = work ] || [ "$SET" = send ]; } && [ -n "${TC_TEST_PAIR_LINK_ADMIN:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_ADMIN; fi
# The digest set reads Settings → Work's Digest section, whose rows only an admin key may change.
if [ "$SET" = digest ] && [ -n "${TC_TEST_PAIR_LINK_ADMIN:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_ADMIN; fi
# The looks set shows Build this and the notes field as a key that may act sees them.
if [ "$SET" = looks ] && [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_OPERATE; fi
# The video set opens streams: video.open needs approve, which the acting key has.
if [ "$SET" = video ] && [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_OPERATE; fi
# The replies set types under the keyboard, which a key that only reads cannot.
if { [ "$SET" = replies ] || [ "$SET" = nav ]; } && [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_OPERATE; fi
# The orders set shows the presses a key that may act gets: Answer and Take all recommended, the add sheet's Add.
if [ "$SET" = orders ] && [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_OPERATE; fi
# The board set shows Mark seen, which a key that only reads does not get.
if [ "$SET" = board ] && [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then TC_TEST_PAIR_LINK=$TC_TEST_PAIR_LINK_OPERATE; fi
if [ -n "${TC_TEST_PAIR_LINK:-}" ]; then
  pair || { echo "ios-sim-proof: the app did not pair" >&2; exit 3; }
  rm -f "$OUT/shots/00-pairing$FORCED.png" "$OUT/shots/$POSE/00-pairing$FORCED.png" "$OUT/layout/$POSE/00-pairing.json"
fi

shell_set() {
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  shot 01-home-light home
  shot 01b-workspace-light workspace
  shot 02-archived-light archived
  shot 03-needs-light inbox
  shot 03-inbox-light inbox "" "" github
  shot 03b-inbox-item-light inbox "" "" item
  shot 03c-inbox-diff-light inbox "" "" item-diff
  shot 04-search-light search
  shot 05-settings-light settings
  shot 06-hosts-light hosts
  shot 07-thread-light thread
  appearance dark
  shot 08-home-dark home
  shot 08b-workspace-dark workspace
  shot 09-archived-dark archived
  shot 10-needs-dark inbox
  shot 10-inbox-dark inbox "" "" github
  shot 10b-inbox-item-dark inbox "" "" item
  shot 10c-inbox-diff-dark inbox "" "" item-diff
  shot 11-search-dark search
  shot 12-settings-dark settings
  shot 13-hosts-dark hosts
  shot 14-thread-dark thread
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot 15-home-a11y home
  shot 15a-workspace-a11y workspace
  shot 15a-needs-a11y inbox
  shot 15b-inbox-a11y inbox "" "" github
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}

# Home with the host gone: the kill ends the server, so this shot comes last.
host_gone_set() {
  if [ -n "${TC_PROOF_KILL_CMD:-}" ]; then
    appearance light
    sh -c "$TC_PROOF_KILL_CMD" >/dev/null 2>&1 || true
    sleep 2
    shot 16-home-host-gone home
  fi
}

threads_set() {
  for mode in light dark; do
    appearance "$mode"
    shot "impl-board-$mode" thread "dark mode" board
    shot "impl-chat-$mode" thread "dark mode" chat
    shot "impl-diff-$mode" thread "dark mode" board diff
    shot "plan-plan-$mode" thread "history onto the box" plan
    shot "plan-chat-$mode" thread "history onto the box" chat
    shot "orch-fleet-$mode" thread "thread screens" fleet
    shot "orch-log-$mode" thread "thread screens" log
    shot "orch-agent-$mode" thread "thread screens" fleet agent
    shot "research-sources-$mode" thread "SQLite on the phone" sources
    shot "research-chat-$mode" thread "SQLite on the phone" chat
    shot "chat-$mode" thread "gateway refuse"
    shot "chat-chip-$mode" thread "gateway refuse" "" chip
  done
  appearance light
}

scroll_set() {
  appearance light
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  [ -n "$container" ] && rm -f "$container/Documents/scroll-report.json"
  # The run takes about 60 s once the pages are in; a loaded Mac takes longer to load them, so wait for the report.
  TC_SCROLL_RUN=1 shot "long-scrolled" thread "2,000 rows" "" "" 62
  [ -n "$container" ] && { wait_for "$container/Documents/scroll-report.json" "${TC_SCROLL_WAIT:-240}" || true; }
  if [ -n "$container" ] && [ -f "$container/Documents/scroll-report.json" ]; then
    cp "$container/Documents/scroll-report.json" "$OUT/scroll-report.json"
    echo "ios-sim-proof: scroll report $(cat "$OUT/scroll-report.json")"
  else
    echo "ios-sim-proof: no scroll report" >&2
  fi
}

# A second search hit in a thread already open lands on its row: the
# screen stays mounted (the shell keys it by thread) and retargets.
retarget_set() {
  appearance light
  local container
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  [ -n "$container" ] && rm -f "$container/Documents/navigation-report.json"
  TC_TARGET_SEQ=41 TC_TARGET_SEQ_NEXT=1500 shot "search-second-hit" thread "2,000 rows" chat "" 10
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
  cp "$container/Documents/navigation-report.json" "$OUT/navigation-second.json"
  python3 - "$OUT/navigation-second.json" <<'CHECK'
import json, sys
second = json.loads(open(sys.argv[1]).read())
assert second['target'] == second['item'] == 1500, second
print('ios-sim-proof: a second search hit in an open thread lands PASS')
CHECK
}

# Exact old-row navigation and complete boards, read back from DEBUG reports.
f4_set() {
  appearance light
  TC_TARGET_SEQ=41 shot "search-old-hit" thread "2,000 rows" chat
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
  cp "$container/Documents/navigation-report.json" "$OUT/navigation-found.json"
  TC_TARGET_SEQ=1 shot "search-board-hit" thread "dark mode"
  cp "$container/Documents/navigation-report.json" "$OUT/navigation-board.json"
  TC_TARGET_SEQ=0 shot "search-missing-hit" thread "2,000 rows" chat
  cp "$container/Documents/navigation-report.json" "$OUT/navigation-missing.json"
  rm -f "$container/Documents/board-history-report.json"
  TC_HISTORY_RUN=1 shot "history-implementation" thread "dark mode" board
  cp "$container/Documents/board-history-report.json" "$OUT/history-implementation.json"
  rm -f "$container/Documents/board-history-report.json"
  TC_HISTORY_RUN=1 shot "history-research" thread "SQLite on the phone" sources
  cp "$container/Documents/board-history-report.json" "$OUT/history-research.json"
  python3 - "$OUT" <<'CHECK'
import json, pathlib, sys
out = pathlib.Path(sys.argv[1])
found = json.loads((out / 'navigation-found.json').read_text())
missing = json.loads((out / 'navigation-missing.json').read_text())
board = json.loads((out / 'navigation-board.json').read_text())
impl = json.loads((out / 'history-implementation.json').read_text())
research = json.loads((out / 'history-research.json').read_text())
assert found['target'] == found['item'] == 41 and found['oldest'] <= 41, found
assert board['target'] == board['item'] == 1 and board['oldest'] == 1, board
assert missing['target'] == 0 and missing['item'] == -1, missing
assert impl['complete'] == 1 and impl['oldest'] == 1 and impl['rounds'] >= 1 and impl['todos'] >= 2, impl
assert research['complete'] == 1 and research['oldest'] == 1 and research['sources'] >= 4, research
print('ios-sim-proof: old and missing search hits and both complete boards PASS')
CHECK
  scroll_set
  python3 - "$OUT/scroll-report.json" <<'CHECK'
import json, sys
r = json.load(open(sys.argv[1]))
assert r['sourceRows'] >= 2000 and r['items'] >= 1500, r
assert r['initialOffset'] >= r['travelPt'] * 0.9, r
assert r['frames'] > 1000 and r['travelPt'] > 1000 and r['scrollFrames'] > 2000, r
assert r['hitches'] == 0 and r['worstMs'] < r['expectedMs'] + 8, r
print('ios-sim-proof: scroll budget PASS')
CHECK
}

f4_ui_set() {
  appearance light
  shot "cold-tail" thread "2,000 rows"
  shot "chat-chip" thread "gateway refuse" "" chip
  shot "impl-diff" thread "dark mode" board diff
  shot "agent-detail" thread "thread screens" fleet agent
  appearance dark
  shot "cold-tail-dark" thread "2,000 rows"
  appearance light
}

box_set() {
  appearance light
  IFS='|' read -r -a names <<< "${TC_TEST_THREADS:-${TC_TEST_THREAD:-}}"
  n=0
  for part in "${names[@]}"; do
    n=$((n + 1))
    shot "box-$n-home" home "$part"
    shot "box-$n-a" thread "$part"
    shot "box-$n-b" thread "$part" chat
  done
}

# The steering shots. Each launch performs one action through the same calls
# the buttons make (TC_TEST_ACTION), or opens a sheet (TC_TEST_SHEET); the
# screen is read back off the simulator and the control panel says what landed.
control() { curl -s -X POST "$TC_TEST_CONTROL_URL$1" -H 'Content-Type: application/json' -d "${2:-{\}}"; }
# The catalog's asks err with the link open (/fail answers the next two catalog.get
# with an error): one more ask after 2 s, then the row says "Couldn't load models"
# with Retry, on a draft and on a thread's composer. A thread screen's toolbar asks
# once more (the account chip's catalog), so a thread fails three; the thread is the
# stopped one, with no failure card, whose model picker would ask as well.
#   catalog_shots <prefix>
catalog_shots() {
  control /fail '{"method":"catalog.get","count":2}' >/dev/null
  TC_SHEET="new" shot "$1-catalog-failed-draft-light" home "" "" "" 8
  control /fail '{"method":"catalog.get","count":3}' >/dev/null
  shot "$1-catalog-failed-thread-light" thread "Rename the config keys again" "" "" 8
}
catalog_set() {
  [ -n "${TC_TEST_CONTROL_URL:-}" ] || { echo "ios-sim-proof: the catalog set needs TC_TEST_CONTROL_URL" >&2; return 2; }
  appearance light
  catalog_shots catalog
  appearance dark
  control /fail '{"method":"catalog.get","count":3}' >/dev/null
  shot "catalog-catalog-failed-thread-dark" thread "Rename the config keys again" "" "" 8
  appearance light
}
actions_set() {
  [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ] && [ -n "${TC_TEST_CONTROL_URL:-}" ] || { echo "ios-sim-proof: the actions set needs TC_TEST_PAIR_LINK_OPERATE and TC_TEST_CONTROL_URL" >&2; return 2; }
  appearance light
  # The read key first: nothing hidden, everything disabled with the reason.
  shot "ro-composer-light" thread "gateway refuse"
  shot "ro-approval-light" thread "Run the test suite"
  shot "ro-run-skip-light" thread "Save the draft in TextEdit"
  appearance dark
  shot "ro-composer-dark" thread "gateway refuse"
  appearance light
  # Then a key that may act: the app starts over and pairs again.
  xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  xcrun simctl uninstall "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  install_app
  TC_TEST_PAIR_LINK="$TC_TEST_PAIR_LINK_OPERATE" TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-} (acting)" pair || { echo "ios-sim-proof: the app did not pair with the acting key" >&2; return 3; }
  rm -f "$OUT/shots/00-pairing$FORCED.png"
  control /actions/clear >/dev/null
  TC_ACTION="send:Hello from the phone" shot "act-send-light" thread "Thread B"
  # A send whose turn the host starts 4 s after the echo: two frames inside
  # the gap, both busy (Pause and the slot's timer), never Send between.
  TC_ACTION="send:Hold the start" shot "act-send-held-1-light" thread "Thread A" "" "" 3
  sleep 1
  snap "act-send-held-2-light"
  sleep 4
  control /finish >/dev/null
  # The composer's button in each of its states: Send with a draft, steer
  # with a draft that wraps (the box grows), Pause on a running empty box.
  TC_ACTION="draft:Check the totals" shot "act-draft-send-light" thread "gateway refuse"
  TC_ACTION="draft:Also rerun the suite once the fix lands, then tell me what changed in the totals and why" shot "act-draft-steer-light" thread "Index the archive"
  shot "act-pause-button-light" thread "Index the archive"
  # A steer mid-turn (queue.add { steer: true }): its bubble says Sent, then
  # Received once the host's stand-in marks it read (12 s later).
  TC_ACTION="steer:Use the archive table instead" shot "act-steer-sent-light" thread "Index the archive" chat "" 4
  sleep 10
  shot "act-steer-received-light" thread "Index the archive" chat
  TC_ACTION="queue:After this turn" shot "act-queue-light" thread "Thread B"
  # A capped turn on a key that may act: Route automatically solid, Continue on another model and Retry quiet.
  shot "act-failure-light" thread "A capped turn"
  # The same actions at an accessibility size: one per line, none clipped.
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot "act-failure-a11y" thread "A capped turn"
  # The composer at the largest accessibility size: `+` and the button grow with the type
  # to the 44 pt touch and stop there, neither over the field: empty, with text, mid-turn.
  xcrun simctl ui "$TC_SIM_UDID" content_size accessibility-extra-extra-extra-large >/dev/null
  shot "act-composer-empty-a11y-max" thread "gateway refuse"
  TC_ACTION="draft:Check the totals" shot "act-composer-text-a11y-max" thread "gateway refuse"
  shot "act-composer-midturn-a11y-max" thread "Index the archive"
  TC_ACTION="draft:Use the archive table" shot "act-composer-steer-a11y-max" thread "Index the archive"
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  TC_ACTION="pause" shot "act-pause-light" thread "Thread B"
  TC_ACTION="stop" shot "act-stop-light" thread "Thread B"
  TC_ACTION="approve" shot "act-approve-light" thread "Run the test suite"
  control /ask '{"sessionId":"ios-waiting","kind":"approval"}' >/dev/null
  TC_ACTION="deny" shot "act-deny-light" thread "Run the test suite"
  TC_ACTION="answer:Half up" shot "act-answer-light" thread "Fix the invoice totals"
  control /ask '{"sessionId":"ios-question","kind":"question"}' >/dev/null
  shot "act-question-open-light" thread "Fix the invoice totals"
  TC_SHEET="start" shot "act-start-sheet-light" thread "history onto the box"
  TC_ACTION="start-build" shot "act-start-light" thread "history onto the box" "" "" 20
  TC_SHEET="new" shot "act-new-draft-light" home
  TC_ACTION="new-chat" shot "act-new-chat-light" home "" "" "" 20
  # A named chat's send in flight (the hook holds its create 15 s): the button spins, the strip has its chip.
  TC_ACTION="new-chat-held" shot "act-draft-sending-light" home "" "" "" 8
  sleep 14
  # A draft opened while its host is down (/hold refuses every upgrade for 10 s): the
  # row says "Waiting for <host>", Send stays off; once the host is back its catalog
  # loads and the draft's send goes out (one create carrying its first message).
  control /hold '{"seconds":10}' >/dev/null
  TC_ACTION="new-chat-wait" shot "act-draft-wait-light" home "" "" "" 4
  sleep 26
  snap "act-draft-wait-sent-light"
  catalog_shots act
  # Resume on the seeded "Stopped: the harness is gone" thread: the host writes starting
  # then running and no message, and the same turn works again under its one message.
  TC_ACTION="resume" shot "act-resume-stopped-light" thread "Rename the config keys again" "" "" 10
  TC_ACTION="send:Check the tests too" shot "act-agent-light" thread "thread screens" fleet agent
  TC_ACTION="pin" shot "act-pin-thread-light" thread "gateway refuse"
  shot "act-pin-home-light" home
  TC_ACTION="rename:Renamed from the phone" shot "act-rename-light" thread "gateway refuse"
  TC_ACTION="archive" shot "act-archive-thread-light" thread "Renamed from the phone"
  shot "act-archive-home-light" home
  shot "act-archived-list-light" archived
  appearance dark
  TC_ACTION="send:And in the dark" shot "act-send-dark" thread "Thread B"
  TC_ACTION="draft:Check the totals" shot "act-draft-send-dark" thread "gateway refuse"
  TC_ACTION="draft:Also rerun the suite once the fix lands, then tell me what changed in the totals and why" shot "act-draft-steer-dark" thread "Index the archive"
  shot "act-pause-button-dark" thread "Index the archive"
  control /ask '{"sessionId":"ios-waiting","kind":"approval"}' >/dev/null
  shot "act-approval-dark" thread "Run the test suite"
  TC_SHEET="start" shot "act-start-sheet-dark" thread "history onto the box"
  TC_SHEET="new" shot "act-new-draft-dark" home
  appearance light
  # What landed, by kind: the proof's own check of every action above.
  python3 - "$(control /actions)" <<'PY'
import json, sys
kinds = [a["kind"] for a in json.loads(sys.argv[1])["actions"]]
want = {"send": 7, "steer": 1, "steer-sent": 1, "steer-received": 1, "queue": 1, "pause": 1, "stop": 1, "approve": 2, "answer": 1, "create": 4, "pin": 1, "rename": 1, "archive": 1}
counts = {k: kinds.count(k) for k in want}
missing = {k: v for k, v in want.items() if counts[k] < v}
# The new chat is made by its draft: one create whose first message is the draft's text.
created = {a["sessionId"] for a in json.loads(sys.argv[1])["actions"] if a["kind"] == "create"}
if not any(a["kind"] == "send" and a.get("text") == "A chat started from its draft" and a["sessionId"] in created for a in json.loads(sys.argv[1])["actions"]):
    missing["draft-first-message"] = 1
# The draft opened while its host was down sends once the host is back and its catalog lands.
if not any(a["kind"] == "send" and a.get("text") == "A chat sent once its host came up" and a["sessionId"] in created for a in json.loads(sys.argv[1])["actions"]):
    missing["draft-after-wait"] = 1
# The held draft's name rides its create as the thread's title.
if not any(a["kind"] == "create" and a.get("title") == "Held mid-send" for a in json.loads(sys.argv[1])["actions"]):
    missing["draft-title"] = 1
print("ios-sim-proof: actions landed " + json.dumps(counts))
if missing:
    print("ios-sim-proof: MISSING " + json.dumps(missing), file=sys.stderr)
    sys.exit(4)
PY
}

# A computer step held for the Mac (docs/IOS-DESIGN.md "Live cards"): the
# card says Run now and Skip, the decisions land as session.approve.
computer_set() {
  [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ] && [ -n "${TC_TEST_CONTROL_URL:-}" ] || { echo "ios-sim-proof: the computer set needs TC_TEST_PAIR_LINK_OPERATE and TC_TEST_CONTROL_URL" >&2; return 2; }
  appearance light
  # Alone, the app still holds the read key: the card with the reason in the buttons' place.
  [ "$SET" = computer ] && shot "ro-run-skip-light" thread "Save the draft in TextEdit"
  xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  xcrun simctl uninstall "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  install_app
  TC_TEST_PAIR_LINK="$TC_TEST_PAIR_LINK_OPERATE" TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-} (acting)" pair || { echo "ios-sim-proof: the app did not pair with the acting key" >&2; return 3; }
  rm -f "$OUT/shots/00-pairing$FORCED.png"
  control /actions/clear >/dev/null
  shot "computer-held-light" thread "Save the draft in TextEdit"
  appearance dark
  shot "computer-held-dark" thread "Save the draft in TextEdit"
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot "computer-held-a11y" thread "Save the draft in TextEdit"
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  shot "computer-confirm-light" thread "Send the reply in Mail"
  shot "computer-away-light" thread "Rename the folder in Finder"
  TC_ACTION="approve" shot "computer-ran-now-light" thread "Save the draft in TextEdit"
  control /ask '{"sessionId":"ios-computer-held","kind":"run-skip"}' >/dev/null
  TC_ACTION="deny" shot "computer-skipped-light" thread "Save the draft in TextEdit"
  python3 - "$(control /actions)" <<'PY'
import json, sys
decided = [a.get("allow") for a in json.loads(sys.argv[1])["actions"] if a["kind"] == "approve" and a["sessionId"] == "ios-computer-held"]
print("ios-sim-proof: computer decisions " + json.dumps(decided))
if sorted(decided) != [False, True]:
    print("ios-sim-proof: MISSING one Run now and one Skip on ios-computer-held", file=sys.stderr)
    sys.exit(4)
PY
}

# A notification tap lands on the card: the launch feeds the delegate a
# hub-shaped payload for the named thread and row, the transcript's
# navigation report says which row it opened on.
push_set() {
  appearance light
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
  rm -f "$container/Documents/navigation-report.json"
  TC_NOTIFY="2,000 rows|41" shot "push-tap-old-row" notification "" "" "" 14
  cp "$container/Documents/navigation-report.json" "$OUT/push-navigation.json"
  rm -f "$container/Documents/navigation-report.json"
  TC_NOTIFY="Run the test suite|0" shot "push-tap-approval" notification "" "" "" 14
  cp "$container/Documents/navigation-report.json" "$OUT/push-navigation-approval.json" 2>/dev/null || echo '{}' > "$OUT/push-navigation-approval.json"
  rm -f "$container/Documents/navigation-report.json"
  # A held computer step's notification opens on its Run now and Skip card.
  TC_NOTIFY="Save the draft in TextEdit|0" shot "push-tap-run-skip" notification "" "" "" 14
  cp "$container/Documents/navigation-report.json" "$OUT/push-navigation-run-skip.json" 2>/dev/null || echo '{}' > "$OUT/push-navigation-run-skip.json"
  shot "push-settings-row" settings
  # A real delivery through the notification centre's delegate while the app
  # is in the foreground (simctl push): the delegate must answer on the main
  # thread, else UIKit aborts the app; the process is still there afterwards.
  shot "push-foreground-before" home
  printf '{"aps":{"alert":{"title":"L6 proof","body":"Permission: Bash"},"sound":"default"},"tc":{"event":"needs_you","hostId":"box","environmentId":"env_proof","threadId":"nope","seq":1,"ts":1}}' > "$OUT/push-payload.json"
  # simctl can push only to an app the person has allowed notifications for;
  # nothing scripts that tap, so a fresh simulator skips this step and the
  # delegate's real path is the phone's (the owner's tap). A simulator that
  # was allowed once (TC_PROOF_PUSH=1 to insist) runs it.
  if pushed=$(xcrun simctl push "$TC_SIM_UDID" "$BUNDLE" "$OUT/push-payload.json" 2>&1); then
    sleep 3
    xcrun simctl io "$TC_SIM_UDID" screenshot --type png "$OUT/shots/push-foreground-after$FORCED.png" >/dev/null 2>&1
    if pgrep -f "/CoreSimulator/Devices/$TC_SIM_UDID/data/Containers/Bundle/Application/.*/TempCode.app/TempCode" >/dev/null; then
      echo "ios-sim-proof: foreground delivery through the delegate kept the app alive PASS"
    else
      echo "ios-sim-proof: the app died on a foreground delivery" >&2
      exit 4
    fi
  elif echo "$pushed" | /usr/bin/grep -q "not authorized" && [ "${TC_PROOF_PUSH:-}" != 1 ]; then
    echo "ios-sim-proof: foreground delivery skipped (the simulator has not allowed notifications)"
  else
    echo "ios-sim-proof: simctl push failed: $pushed" >&2
    exit 4
  fi
  python3 - "$OUT" <<'CHECK'
import json, pathlib, sys
out = pathlib.Path(sys.argv[1])
old = json.loads((out / 'push-navigation.json').read_text())
assert old['target'] == old['item'] == 41 and old['oldest'] <= 41, old
print('ios-sim-proof: notification tap landed on row 41 PASS')
CHECK
}

# The live steering pass against a real host (scripts/ios-sim-proof-box.ts
# mints the pairings and the threads): one cheap real turn sent from the
# phone and its reply, then the app re-paired with a key that may approve,
# a turn that asks for a tool, the approval decided, and the tool's result.
box_actions_set() {
  appearance light
  # Over a real tunnel the thread takes a few seconds to load and go live; the action fires only then.
  TC_ACTION="send:Reply with exactly one word: pong" shot "box-act-send" thread "${TC_BOX_THREAD:-L5 phone pass}" "" "" "${TC_BOX_ACT_WAIT:-25}"
  shot "box-act-reply" thread "${TC_BOX_THREAD:-L5 phone pass}" "" "" "${TC_BOX_REPLY_WAIT:-40}"
  if [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then
    xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
    xcrun simctl uninstall "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
    install_app
    TC_TEST_PAIR_LINK="$TC_TEST_PAIR_LINK_OPERATE" TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-} (approving)" pair || { echo "ios-sim-proof: the app did not pair with the approving key" >&2; return 3; }
    rm -f "$OUT/shots/00-pairing$FORCED.png"
    TC_ACTION="send:Use the Bash tool to run exactly this command and then tell me its output: echo approved-from-the-phone" shot "box-act-ask" thread "${TC_BOX_APPROVE_THREAD:-L5 approval pass}" "" "" "${TC_BOX_REPLY_WAIT:-40}"
    TC_ACTION="approve" shot "box-act-approve" thread "${TC_BOX_APPROVE_THREAD:-L5 approval pass}" "" "" "${TC_BOX_ACT_WAIT:-25}"
    shot "box-act-approved" thread "${TC_BOX_APPROVE_THREAD:-L5 approval pass}" "" "" "${TC_BOX_REPLY_WAIT:-40}"
  fi
}

settings_set() {
  for mode in light dark; do
    appearance "$mode"
    shot "settings-$mode" settings
    shot "hosts-$mode" hosts
    shot "host-detail-$mode" hosts "" "" host
    TC_SHEET=pair shot "pair-sheet-$mode" hosts
    TC_SHEET=pair-error shot "pair-sheet-error-$mode" hosts
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  # The first launch after a text-size change stood on Home past the settle (round 1's settings-a11y showed Home while
  # host-detail-a11y, the second launch, reached its page): one launch at the new size to settle, unshot, then
  # Settings itself, with twice the settle.
  launch_app settings
  sleep "$SETTLE"
  shot settings-a11y settings "" "" "" "$((SETTLE * 2))"
  shot host-detail-a11y hosts "" "" host
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}

host_extras_set() {
  [ -n "${TC_TEST_PAIR_LINK_ADMIN:-}" ] || { echo "ios-sim-proof: the host-extras set needs TC_TEST_PAIR_LINK_ADMIN" >&2; return 2; }
  appearance light
  # The read key: the Build row disabled, the deploy, sync and device reasons in the footers.
  shot "host-detail-activity-read" hosts "" "" host
  xcrun simctl uninstall "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  install_app
  TC_TEST_PAIR_LINK="$TC_TEST_PAIR_LINK_ADMIN" TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-} (admin)" pair || { echo "ios-sim-proof: the app did not pair with the admin key" >&2; return 3; }
  rm -f "$OUT/shots/00-pairing$FORCED.png"
  for mode in light dark; do
    appearance "$mode"
    # Build: Master, Deploy Master, the finished deploy's row; Devices: the booted
    # iPhone 17 Pro's green dot and CPU, the paired iPhone; Sync: the peer never synced.
    shot "host-detail-activity-$mode" hosts "" "" host
    # The log: twelve mono lines ending in the ending line, following the tail.
    TC_SHEET=deploy-log shot "deploy-log-$mode" hosts "" "" host
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot "host-detail-activity-a11y" hosts "" "" host
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}

diff_set() {
  for mode in light dark; do
    appearance "$mode"
    shot "diff-small-$mode" thread "dark mode" board diff
    shot "diff-big-$mode" thread "gateway router" board diff
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot "diff-big-a11y" thread "gateway router" board diff
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}

page_set() {
  for mode in light dark; do
    appearance "$mode"
    shot "page-inline-$mode" thread "build slow"
    shot "page-full-$mode" thread "build slow" "" page
  done
  appearance light
}

# The screens the 2026-10-22 batch added, on the test server's seeds: the
# master's board with its rules sheet, the project plan, the host's notice
# rows (review, gate, batch, account gone), every failure card, the preamble
# row, the plan's handoff, a streaming turn, thread notes, the account chip's
# menu, the resources sheet, a queued and a stopped root, a paused master,
# the gate row opened, and Home's fleet switch confirm; light and dark, then
# the busiest at the accessibility size.
# A master's board on the test server's seeded batch: one list (the status head, Needs you, Updates, Working,
# Waiting, Finished), the same with its thread lines shown, and a needs-you notice tapped over the thread lines, which
# brings the board forward at its row.
master_shots() {
  local mode=$1
  shot "master-board-$mode" thread "Ship the stats pipeline" board
  shot "master-lines-$mode" thread "Ship the stats pipeline" board thread-lines
  TC_NOTIFY="Ship the stats pipeline|0|Press Publish once the tests pass" shot "master-need-push-$mode" notification "" "" thread-lines 14
}
# The board alone, light and dark, then both boards at the accessibility size.
master_set() {
  for mode in light dark; do
    appearance "$mode"
    master_shots "$mode"
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot master-board-a11y thread "Ship the stats pipeline" board
  shot master-lines-a11y thread "Ship the stats pipeline" board thread-lines
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}
# Lane P2's board: a master he left eight hours ago, one whose finish is held, the Masters page and two of its
# threads. A night launch puts his seen mark back first: the last launch's own look moved it.
night_shot() {
  [ -z "${TC_TEST_CONTROL_URL:-}" ] || control /night-seen >/dev/null
  shot "$@"
}
board_shots() {
  local mode=$1
  night_shot "night-board-$mode" thread "Ship the offline mode" board
  night_shot "night-work-$mode" thread "Ship the offline mode" board board-work
  night_shot "night-lines-$mode" thread "Ship the offline mode" board thread-lines
  night_shot "night-seen-$mode" thread "Ship the offline mode" board seen-updates
  shot "night-plan-$mode" thread "Ship the offline mode" board run-plan
  shot "night-sister-$mode" thread "Ship the offline mode" board sister
  shot "held-board-$mode" thread "Polish the widgets" board
  shot "night-thread-search-$mode" thread "Search offline" chat
  shot "night-thread-writes-$mode" thread "Offline writes" chat
  # A subagent of iPad layout on its own screen: "Done about …, NN%" under its working line.
  shot "night-agent-$mode" thread "Read the split view code" chat
  # Last: `masters-live` is no hook, and a launch with no action may keep the one the last launch named.
  TC_ACTION=masters-live night_shot "night-masters-$mode" masters
}
# Light and dark, then the iPhone at the accessibility size (the iPad is shot light and dark alone).
board_set() {
  [ -n "${TC_TEST_CONTROL_URL:-}" ] || echo "ios-sim-proof: the board set has no TC_TEST_CONTROL_URL; his seen mark is not put back between launches" >&2
  for mode in light dark; do
    appearance "$mode"
    board_shots "$mode"
  done
  [ -z "$PAD" ] || return 0
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  night_shot night-board-a11y thread "Ship the offline mode" board
  night_shot night-work-a11y thread "Ship the offline mode" board board-work
  # The row with timed subagents at the top: its agent lines stacked, title over percent, bar and finish.
  night_shot night-agents-a11y thread "Ship the offline mode" board board-agents
  night_shot night-lines-a11y thread "Ship the offline mode" board thread-lines
  night_shot night-seen-a11y thread "Ship the offline mode" board seen-updates
  shot night-plan-a11y thread "Ship the offline mode" board run-plan
  shot night-sister-a11y thread "Ship the offline mode" board sister
  shot held-board-a11y thread "Polish the widgets" board
  shot night-thread-search-a11y thread "Search offline" chat
  shot night-thread-writes-a11y thread "Offline writes" chat
  shot night-agent-a11y thread "Read the split view code" chat
  TC_ACTION=masters-live night_shot night-masters-a11y masters
  if [ "$A11Y_SIZE" = accessibility-extra-extra-extra-large ]; then
    xcrun simctl ui "$TC_SIM_UDID" content_size accessibility-large >/dev/null
    night_shot night-board-a11y-large thread "Ship the offline mode" board
    night_shot night-work-a11y-large thread "Ship the offline mode" board board-work
    shot held-board-a11y-large thread "Polish the widgets" board
  fi
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}
# Lane P1's board orders, limit rows, pickers and question set.
orders_shots() {
  local mode=$1
  shot "orders-board-$mode" thread "Run the billing batch" board
  shot "orders-select-$mode" thread "Run the billing batch" board select
  shot "orders-add-thread-$mode" thread "Run the billing batch" board add-thread
  # Opened on the card his message answered (seq 3): its quiet line, his message, then the open card under it.
  TC_TARGET_SEQ=3 shot "orders-questions-$mode" thread "Pick the export options" chat
  shot "orders-home-$mode" home
  TC_SHEET=new TC_ACTION=draft-type:master shot "orders-draft-master-$mode" home
}
orders_set() {
  for mode in light dark; do
    appearance "$mode"
    orders_shots "$mode"
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot orders-board-a11y thread "Run the billing batch" board
  shot orders-select-a11y thread "Run the billing batch" board select
  TC_TARGET_SEQ=3 shot orders-questions-a11y thread "Pick the export options" chat
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}
# Send to thread… and Report to Docket… (docs/agents/send-to-thread.md), light and dark: a settled reply's long-press
# menu, the picker's two steps over it, a forward the host stamped as his, drawn in the receiving thread, a master's
# box with two other masters picked in Also send to, the New master sheet over a master, and a Work thread's Results
# with a batch row's Undo all (the work set's base seeds, scripts/ios-sim-proof-local.ts).
send_set() {
  for mode in light dark; do
    appearance "$mode"
    shot "send-menu-$mode" thread "Why the rollups drift" "" message-menu
    shot "send-picker-$mode" thread "Why the rollups drift" "" send-picker
    shot "send-line-$mode" thread "Why the rollups drift" "" send-line
    shot "send-forwarded-$mode" thread "Rerun the late hours"
    shot "send-also-$mode" thread "Ship the stats pipeline" chat also-line
    shot "send-new-master-$mode" thread "Ship the stats pipeline" board new-master
    TC_SHEET=results shot "send-results-$mode" thread "Venue for the spring LAN"
  done
  appearance light
}
# A prototype's looks, light and dark (TC_TEST_OPEN: look, notes, build, prototypes, compare; Thread/Prototype/).
# TC_LOOKS_ONLY=<part> shoots only the screens whose name holds it (a fix checked on one screen).
looks_shot() {
  case "$1" in *"${TC_LOOKS_ONLY:-}"*) shot "$@" ;; esac
}
looks_shots() {
  local mode=$1
  looks_shot "looks-page-$mode" thread "Settings page looks" looks
  looks_shot "looks-stage-$mode" thread "Settings page looks" looks look
  looks_shot "looks-notes-$mode" thread "Settings page looks" looks notes
  looks_shot "looks-build-$mode" thread "Settings page looks" looks build
  looks_shot "looks-prototypes-$mode" thread "Settings page looks" looks prototypes
  looks_shot "looks-board-$mode" thread "Ship the stats pipeline" board
  [ -z "$PAD" ] || looks_shot "looks-compare-$mode" thread "Settings page looks" looks compare
}
looks_set() {
  for mode in light dark; do
    appearance "$mode"
    looks_shots "$mode"
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  looks_shots a11y
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}
features_set() {
  for mode in light dark; do
    appearance "$mode"
    shot "master-board-$mode" thread "Ship the stats pipeline" board
    shot "master-chat-$mode" thread "Ship the stats pipeline" chat
    shot "master-rules-$mode" thread "Ship the stats pipeline" board rules
    shot "master-paused-$mode" thread "Port the admin pages"
    shot "project-plan-$mode" thread "Project plan: the billing" plan
    shot "notices-$mode" thread "Land the export endpoint" chat
    shot "agent-steps-$mode" thread "Ship the iOS thread screens" log
    shot "agents-cue-$mode" thread "Find the slow query"
    shot "host-steps-$mode" thread "Why does the gateway refuse http for Codex?" "" last-group
    shot "failures-$mode" thread "Every way a turn fails"
    shot "preamble-$mode" thread "config keys (with rules)" chat
    shot "handoff-$mode" thread "Plan the passkey rollout" chat
    shot "streaming-$mode" thread "Streaming on the phone"
    shot "notes-$mode" thread "Thread notes on the phone"
    shot "account-$mode" thread "On the work account" "" account
    shot "account-meta-$mode" thread "On Muse Wonder" "" account
    shot "account-antigravity-$mode" thread "On Antigravity" "" account
    TC_SHEET=resources shot "resources-$mode" thread "Build the share sheet"
    shot "queued-$mode" thread "Backfill the rollups"
    shot "stopped-$mode" thread "Rename the config keys again"
    shot "gate-$mode" thread "dark mode" board gate
    TC_SHEET=fleet:pause shot "fleet-pause-$mode" home
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot master-board-a11y thread "Ship the stats pipeline" board
  shot failures-a11y thread "Every way a turn fails"
  shot account-a11y thread "On the work account" "" account
  shot notices-a11y thread "Land the export endpoint" chat
  # Rows grow with the type, never clip: inline code, a group's table, the working line and the slot.
  shot transcript-a11y thread "Read the config loader"
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  # A wait whose result passed 2 KiB (the host sends its head alone): each agent is still a step.
  shot wait-omitted-light thread "SQLite on the phone" chat
  # A tapped unread chip keeps its slot as its thread opens: Thread B settles unread beside
  # Thread A's shell, then opens (and is seen) in the same place.
  if [ -n "${TC_TEST_CONTROL_URL:-}" ]; then
    control /finish '{"sessionId":"ios-thread-b","text":"Settled while you were away."}' >/dev/null
    shot chip-unread-light thread "Thread A"
    shot chip-held-light thread "Thread B"
  fi
  linked_set
}

# The Masters page. Pairing with the acting key comes first (it reinstalls the app), the second host after it.
masters_set() {
  if [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then
    xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
    xcrun simctl uninstall "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
    install_app
    operate_link=$( [ -n "${TC_TEST_CONTROL_URL:-}" ] && control /pairing | python3 -c 'import json,sys; print(json.load(sys.stdin).get("link",""))' 2>/dev/null || true)
    TC_TEST_PAIR_LINK="${operate_link:-$TC_TEST_PAIR_LINK_OPERATE}" TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-} (acting)" pair || { echo "ios-sim-proof: the app did not pair with the acting key" >&2; return 3; }
    rm -f "$OUT/shots/00-pairing$FORCED.png"
  fi
  local second=""
  if [ -n "${TC_TEST_PAIR_LINK_SECOND:-}" ]; then
    PAIR_SINCE=$(date '+%Y-%m-%d %H:%M:%S')
    TC_PAIR_SECOND="$TC_TEST_PAIR_LINK_SECOND" shot 00-second-pairing home >/dev/null
    pairing_log | /usr/bin/grep -q "second pairing done" && second=1 || echo "ios-sim-proof: the second host did not pair; its master is not shot"
    rm -f "$OUT/shots/00-second-pairing$FORCED.png"
  fi
  # Every launch names its hook: an empty TC_TEST_ACTION does not clear the one the last launch set on the
  # simulator, so the shots after the empty page would draw it too. `masters-live` is no hook.
  for mode in light dark; do
    appearance "$mode"
    TC_ACTION=masters-live shot "masters-home-$mode" home
    TC_ACTION=masters-live shot "masters-page-$mode" masters
    TC_ACTION=masters-bones shot "masters-bones-$mode" masters
    TC_ACTION=masters-empty shot "masters-empty-$mode" masters
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  TC_ACTION=masters-live shot masters-home-a11y home
  TC_ACTION=masters-live shot masters-page-a11y masters
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  # A host out of reach keeps its masters for the app's run: the second host stops under the running page.
  if [ -n "$second" ] && [ -n "${TC_TEST_CONTROL_URL:-}" ]; then
    appearance dark
    TC_ACTION=masters-live launch_app masters
    sleep "$SETTLE"
    control /second/stop >/dev/null
    sleep 12
    snap masters-away-dark
    appearance light
    sleep 2
    snap masters-away-light
  fi
}

# One project across two hosts: the test server's second host carries the
# same link ids on its copy of ios-workspace and ios-project. Paired last, so
# every shot before it shows one host.
linked_set() {
  [ -n "${TC_TEST_PAIR_LINK_SECOND:-}" ] || { echo "ios-sim-proof: no second host, the linked shots are skipped"; return 0; }
  PAIR_SINCE=$(date '+%Y-%m-%d %H:%M:%S')
  TC_PAIR_SECOND="$TC_TEST_PAIR_LINK_SECOND" shot 00-second-pairing home >/dev/null
  pairing_log | /usr/bin/grep -q "second pairing done" || { echo "ios-sim-proof: the app did not pair the second host" >&2; return 3; }
  rm -f "$OUT/shots/00-second-pairing$FORCED.png"
  for mode in light dark; do
    appearance "$mode"
    TC_HOME_SCROLL=ios-workspace shot "linked-home-$mode" home
    shot "linked-thread-$mode" thread "Thread A"
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  TC_HOME_SCROLL=ios-workspace shot linked-home-a11y home
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}

# The glass pass's screens (see the header). dock <name> copies the dock
# report the last thread shot wrote.
dock() {
  local container
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  for f in dock-report dock-report-focused; do
    if [ -n "$container" ] && [ -f "$container/Documents/$f.json" ]; then
      cp "$container/Documents/$f.json" "$OUT/$1-$f.json"
      echo "ios-sim-proof: $1 $f $(cat "$container/Documents/$f.json")"
      rm -f "$container/Documents/$f.json"
    fi
  done
}
glass_set() {
  for mode in light dark; do
    appearance "$mode"
    shot "glass-chat-$mode" thread "gateway refuse"; dock "glass-chat-$mode"
    shot "glass-running-$mode" thread "Index the archive"; dock "glass-running-$mode"
    shot "glass-paused-$mode" thread "Migrate the stats pipeline"; dock "glass-paused-$mode"
    shot "glass-queued-$mode" thread "Backfill the rollups"
    shot "glass-stopped-$mode" thread "Rename the config keys again"
    shot "glass-home-$mode" home
    shot "glass-search-$mode" search
    shot "glass-hosts-$mode" hosts
    shot "glass-board-$mode" thread "dark mode" board
    shot "glass-master-$mode" thread "Ship the stats pipeline" board
    shot "glass-agents-$mode" thread "thread screens" fleet agents
    TC_SHEET=new shot "glass-new-draft-$mode" home
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot glass-chat-a11y thread "gateway refuse"; dock glass-chat-a11y
  shot glass-running-a11y thread "Index the archive"
  shot glass-home-a11y home
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  if [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ]; then
    xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
    xcrun simctl uninstall "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
    install_app
    # A code lasts ten minutes from its mint and this set runs longer: ask the control panel for a fresh one.
    operate_link=$( [ -n "${TC_TEST_CONTROL_URL:-}" ] && control /pairing | python3 -c 'import json,sys; print(json.load(sys.stdin).get("link",""))' 2>/dev/null || true)
    TC_TEST_PAIR_LINK="${operate_link:-$TC_TEST_PAIR_LINK_OPERATE}" TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-} (acting)" pair || { echo "ios-sim-proof: the app did not pair with the acting key" >&2; return 3; }
    rm -f "$OUT/shots/00-pairing$FORCED.png"
    for mode in light dark; do
      appearance "$mode"
      shot "glass-chat-operate-$mode" thread "gateway refuse"; dock "glass-chat-operate-$mode"
      shot "glass-keyboard-$mode" thread "gateway refuse" "" composer 14; dock "glass-keyboard-$mode"
    done
    appearance light
  fi
}

# The return rule (see the header): middle row, background, foreground, cold launch.
transcript_report() {
  local container
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  if [ -n "$container" ] && [ -f "$container/Documents/transcript-report.json" ]; then
    cp "$container/Documents/transcript-report.json" "$OUT/$1.json"
    echo "ios-sim-proof: $1 $(cat "$container/Documents/transcript-report.json")"
    rm -f "$container/Documents/transcript-report.json"
  else
    echo "ios-sim-proof: $1 no transcript report"
  fi
}
work_set() {
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  # TC_WORK_ONLY=m47 shoots milestone 47's part alone (a hand run while its screens change);
  # TC_WORK_ONLY=capture the voice note alone, TC_WORK_ONLY=money the receipt alone.
  [ "${TC_WORK_ONLY:-}" = capture ] && { work_capture; return; }
  # TC_WORK_ONLY=reader the reader's part alone (the phone-files plan); TC_WORK_ONLY=share Save to TempCode's sheet alone.
  [ "${TC_WORK_ONLY:-}" = reader ] && { work_reader; return; }
  # TC_WORK_ONLY=clicker the clicker alone (PF6), on a fake show: no host has the show's wire yet.
  [ "${TC_WORK_ONLY:-}" = clicker ] && { work_clicker; return; }
  [ "${TC_WORK_ONLY:-}" = money ] && { work_money; return; }
  [ "${TC_WORK_ONLY:-}" = share ] && { work_share; return; }
  # TC_WORK_ONLY=files a file opened from the Files place (PF5): the reader page, Ask with no thread, a refused save.
  [ "${TC_WORK_ONLY:-}" = files ] && { work_files; return; }
  # TC_WORK_ONLY=outbox2 Outbox 2 on the phone (M6): the list, the item's notes, Discard's reason, Send later, a
  # thread's request as its sheet, from its notice and as its card in the thread, and his Send on it.
  [ "${TC_WORK_ONLY:-}" = outbox2 ] && { work_outbox2; return; }
  # TC_WORK_ONLY=m0 the Work tab alone (the plan "All of Work on the iPhone", M0c).
  [ "${TC_WORK_ONLY:-}" = m0 ] && { work_m0; return; }
  # TC_WORK_ONLY=m1 shoots Today alone.
  [ "${TC_WORK_ONLY:-}" = m1 ] && { work_m1; return; }
  # TC_WORK_ONLY=fold the Work fold cycle alone (M0d): each Work screen folded, unfolded and folded with the app running.
  [ "${TC_WORK_ONLY:-}" = fold ] && { duo_work_fold_cycle; return; }
  # TC_WORK_ONLY=m2|m3|m4|m5 one proof step of "All of Work on the iPhone" alone (M2d, M3d, M4c, M5c).
  case "${TC_WORK_ONLY:-}" in
    m2) work_m2; places_verdict; return ;;
    m3) work_m3; places_verdict; return ;;
    m4) work_m4; places_verdict; return ;;
    m5) work_m5; places_verdict; return ;;
    access) work_access; places_verdict; return ;;
  esac
  [ "${TC_WORK_ONLY:-}" = m47 ] || work_m0
  if [ -z "${TC_WORK_ONLY:-}" ]; then work_m1; work_m2; work_m3; work_m4; work_m5; fi
  [ "${TC_WORK_ONLY:-}" = m47 ] || work_m46
  work_m47
  # The whole set shot these inside m3 (the reader, Files, share, the clicker), m4 (the voice note) and m5 (the
  # receipt); milestone 47's hand run shoots them after its own part.
  if [ "${TC_WORK_ONLY:-}" = m47 ]; then
    work_capture
    work_money
    work_reader
    work_clicker
    work_share
    work_files
  fi
  places_verdict
}

# The proof parts m2 to m5: a Work place's shot. One launch on TC_TEST_ROUTE=place (TC_TEST_WORK_VIEW names the place,
# TC_JOB narrows it to one job, [open] is TC_TEST_OPEN), a wait on the ready file the place's list writes once it has
# an answer (TestHooks.recordPlaceLoaded: Documents/place-<place>.json), a settle, the file kept as
# $OUT/places/<name>.json and held by scripts/lib/work_place_check.py to [least] rows (or a failed read with
# `failed`), then the capture. Its lines gather in $OUT/work-place-check.txt; places_verdict fails the set on a FAIL.
# Places that draw on LifeKit's own screen (Mail, Tasks, Agenda) write no ready file: those use `shot`.
#   place_shot <name> <place> [open] [least] [failed] [settle]
# TC_WORK_ONLY=access: the largest text size with Reduce Motion on, one shot each of Today, the Outbox, Messages and
# Settings → Diagnostics with its Work Checks (the `diagnostics` route), on whatever device the run has. Then, at the
# default size, Today, the Outbox and Messages with Increase Contrast on (`simctl ui … increase_contrast`), and again
# with Reduce Transparency on (simctl has no switch for it: the Accessibility default, as Reduce Motion's, read by the
# app at launch; if a shot shows no change, the setting is the device's to prove). Every setting goes back after.
work_access() (
  export TC_TEST_LIFE_FIXTURES=1
  appearance light
  reduce_motion true
  xcrun simctl ui "$TC_SIM_UDID" content_size accessibility-extra-extra-extra-large >/dev/null
  shot ax-01-today-largest-reduce-motion today "" "" "" 12
  shot ax-02-outbox-largest-reduce-motion outbox
  place_shot ax-03-messages-largest-reduce-motion messages "" 4
  shot ax-04-work-checks-largest-reduce-motion diagnostics
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  reduce_motion false
  increase_contrast enabled
  shot ax-05-today-increase-contrast today "" "" "" 12
  shot ax-06-outbox-increase-contrast outbox
  place_shot ax-07-messages-increase-contrast messages "" 4
  increase_contrast disabled
  reduce_transparency true
  shot ax-08-today-reduce-transparency today "" "" "" 12
  shot ax-09-outbox-reduce-transparency outbox
  place_shot ax-10-messages-reduce-transparency messages "" 4
  reduce_transparency false
)

place_shot() {
  local name=$1 place=$2 open=${3:-} least=${4:-0} failed=${5:-} settle=${6:-3} docs
  docs=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  [ -n "$docs" ] && rm -f "$docs/Documents/place-$place.json" "$docs"/Documents/pose-*.json "$docs/Documents/layout-report.json"
  ( TC_WORK_VIEW=$place launch_app place "" "" "$open" )
  mkdir -p "$OUT/places"
  if [ -n "$docs" ] && wait_for "$docs/Documents/place-$place.json" 40; then
    sleep "$settle"
    cp "$docs/Documents/place-$place.json" "$OUT/places/$name.json"
    python3 "$here/lib/work_place_check.py" "$OUT/places/$name.json" "$name" "$least" $failed | tee -a "$OUT/work-place-check.txt" || true
  else
    echo "WORK PLACE FAIL ($name) the $place list never answered in 40 s" | tee -a "$OUT/work-place-check.txt"
  fi
  snap "$name"
}
# The set fails when a place's shot did not hold (the shots are all taken first).
places_verdict() {
  [ -f "$OUT/work-place-check.txt" ] || return 0
  if /usr/bin/grep -q 'WORK PLACE FAIL' "$OUT/work-place-check.txt"; then
    echo "ios-sim-proof: $(/usr/bin/grep -c 'WORK PLACE FAIL' "$OUT/work-place-check.txt") Work place shot(s) failed ($OUT/work-place-check.txt)" >&2
    return 1
  fi
  echo "ios-sim-proof: Work places PASS ($(/usr/bin/grep -c PASS "$OUT/work-place-check.txt") shots)"
}
# Files' grid is a setting the app keeps (`files.grid`): files-grid turns it on, and each grid shot turns it off after.
grid_off() { xcrun simctl spawn "$TC_SIM_UDID" defaults write "$BUNDLE" files.grid -bool false >/dev/null 2>&1 || true; }
# The parts' open-Duo shots: on a Duo, unfolded for the part's last shots, then back to the pose the part started in.
duo_open() { [ -z "${POSE:-}" ] || fold unfolded; }
duo_back() { [ -z "$1" ] || [ "${POSE:-}" = "$1" ] || fold "$1"; }

# M2d (docs/IOS-DESIGN.md "Mail", "Messages", "People"): Mail, Messages and People as places of the Work tab on LifeKit's
# fixture day (TC_TEST_LIFE_FIXTURES: the test server has no LifeOS), for every job and for one (TC_JOB); Mail's Waiting
# on and its Purdue thread open; Dana Lee's conversation, the Discord channel with Copy, and Dana Lee's page opened as a
# tap on their rows (TC_TEST_OPEN=chat:|person:<sector>:<id>, in the CosmicGames and Hypixel jobs seedM2 adds); light,
# dark and at the accessibility size; on a Duo, the three on the open Duo. The fixture rows are every sector's whatever
# the job, so the one-job shots prove the frame (no dots, the job's title), not the narrowing.
work_m2() (
  export TC_TEST_LIFE_FIXTURES=1
  local start_pose=${POSE:-}
  appearance light
  shot m2-01-work-list-light work "" "" "" 12
  ( TC_WORK_VIEW=mail shot m2-02-mail-all-light place "" "" "" 12 )
  ( TC_JOB=Purdue TC_WORK_VIEW=mail shot m2-03-mail-purdue-light place "" "" "" 12 )
  ( TC_WORK_VIEW=mail shot m2-04-mail-waiting-light place "" "" mail-waiting 12 )
  # The Purdue thread opens three seconds after the list, as a tap would.
  ( TC_WORK_VIEW=mail shot m2-05-mail-thread-light place "" "" mail-thread 14 )
  ( TC_WORK_VIEW=agenda shot m2-06-agenda-light place "" "" "" 12 )
  place_shot m2-10-messages-all-light messages "" 4
  ( TC_JOB=Cosmic place_shot m2-11-messages-cosmic-light messages "" 1 )
  place_shot m2-12-chat-dana-light messages chat:cosmic:c-dana 4 "" 5
  place_shot m2-13-chat-discord-light messages chat:hypixel:c-omar 4 "" 5
  place_shot m2-20-people-all-light people "" 3
  ( TC_JOB=Cosmic place_shot m2-21-people-cosmic-light people "" 1 )
  place_shot m2-22-person-dana-light people person:cosmic:p-dana 3 "" 5
  appearance dark
  ( TC_WORK_VIEW=mail shot m2-30-mail-waiting-dark place "" "" mail-waiting 12 )
  place_shot m2-31-messages-all-dark messages "" 4
  place_shot m2-32-chat-dana-dark messages chat:cosmic:c-dana 4 "" 5
  place_shot m2-33-person-dana-dark people person:cosmic:p-dana 3 "" 5
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  ( TC_WORK_VIEW=mail shot m2-40-mail-waiting-a11y place "" "" mail-waiting 12 )
  place_shot m2-41-chat-dana-a11y messages chat:cosmic:c-dana 4 "" 5
  place_shot m2-42-person-dana-a11y people person:cosmic:p-dana 3 "" 5
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  if [ -n "$start_pose" ]; then
    duo_open
    ( TC_WORK_VIEW=mail shot m2-50-mail-duo-open place "" "" mail-thread 14 )
    place_shot m2-51-chat-dana-duo-open messages chat:cosmic:c-dana 4 "" 5
    place_shot m2-52-person-dana-duo-open people person:cosmic:p-dana 3 "" 5
    duo_back "$start_pose"
  fi
)

# M3d (docs/IOS-DESIGN.md "Files", docs/agents/work-phone-files.md): Files as a place for every job and one, the Budgets
# folder seedFilesM3 fills walked to by name (TC_TEST_FILES), the same folder as icons (TC_TEST_ACTION=files-grid, set
# back to rows after), the Trash lens with its one row, Search's Files scope; dark and at the accessibility size (the
# grid's names wrap). Then the parts that already prove the reader, a file from Files, Save to TempCode and the clicker
# (work_reader, work_files, work_share, work_clicker); on a Duo, a PDF picked beside its folder on the open Duo.
work_m3() (
  local start_pose=${POSE:-} budgets="@folder/Budgets"
  appearance light
  shot m3-01-work-list-light work "" "" "" 12
  place_shot m3-02-files-all-light files "" 1
  ( TC_JOB=Purdue place_shot m3-03-files-purdue-light files "" 1 )
  ( TC_FILES="$budgets" place_shot m3-04-files-folder-light files "" 1 "" 6 )
  ( TC_FILES="$budgets" TC_ACTION=files-grid place_shot m3-05-files-grid-light files "" 1 "" 8 )
  grid_off
  ( TC_FILES=Trash TC_ACTION=files-list place_shot m3-06-files-trash-light files "" 1 "" 6 )
  # Files' own search (the field over the Files place): it finds a file by its name in every folder of the job. The
  # Search tab's Files scope is the code projects' search (plan "Search"); Work's files are its Work scope (m4-11).
  ( TC_FILES_QUERY=budget place_shot m3-07-files-search-budget-light files "" 1 "" 10 )
  appearance dark
  place_shot m3-10-files-all-dark files "" 1
  ( TC_FILES="$budgets" TC_ACTION=files-list place_shot m3-11-files-folder-dark files "" 1 "" 6 )
  ( TC_FILES="$budgets" TC_ACTION=files-grid place_shot m3-12-files-grid-dark files "" 1 "" 8 )
  grid_off
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  ( TC_FILES="$budgets" TC_ACTION=files-grid place_shot m3-13-files-grid-a11y files "" 1 "" 8 )
  grid_off
  # The rows, set in the app before the shot: the grid chosen for m3-13 must not carry into the folder's own shot.
  ( TC_FILES="$budgets" TC_ACTION=files-list place_shot m3-14-files-folder-a11y files "" 1 "" 6 )
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  if [ -n "$start_pose" ]; then
    duo_open
    ( TC_FILES="$budgets/Spring budget.pdf" place_shot m3-20-files-pdf-duo-open files "" 1 "" 10 )
    duo_back "$start_pose"
  fi
  work_reader
  work_files
  work_share
  work_clicker
)

# M4c (docs/IOS-DESIGN.md "The composer's @ in a Work thread", "Search", "Capture"): the Work thread "Spring LAN
# check-in" (seedWorkItems) with `@` and `@bud` typed (TC_TEST_ACTION=draft:, nothing sent; the test server has no
# LifeOS, so the panel's foot names it signed out), a chip alone in the box (TC_TEST_CHIP), Search's Work scope with
# Recent (seedSearchM4) and "budget", Capture's sheet over the Work list and Today with its plus, then the voice note
# (work_capture); dark and at the accessibility size; on a Duo, the thread on its PDF on the open Duo and the fold
# cycle's thread step (its checker holds the draft's 44 characters and the one chip).
work_m4() (
  local start_pose=${POSE:-} thread="Spring LAN check-in"
  appearance light
  ( TC_ACTION="draft:@" shot m4-01-mention-light thread "$thread" chat "" 14 )
  ( TC_ACTION="draft:@bud" shot m4-02-mention-bud-light thread "$thread" chat "" 14 )
  ( TC_CHIP="Book the ballroom" shot m4-03-chip-alone-light thread "$thread" chat "" 14 )
  ( TC_TEST_SEARCH="" TC_TEST_SEARCH_SCOPE=work shot m4-10-search-work-recent-light search "" "" "" 12 )
  ( TC_TEST_SEARCH=budget TC_TEST_SEARCH_SCOPE=work shot m4-11-search-work-budget-light search "" "" "" 16 )
  ( TC_SHEET=capture shot m4-20-capture-light work "" "" "" 12 )
  place_shot m4-21-today-plus-light today "" 0
  appearance dark
  ( TC_ACTION="draft:@" shot m4-30-mention-dark thread "$thread" chat "" 14 )
  ( TC_TEST_SEARCH=budget TC_TEST_SEARCH_SCOPE=work shot m4-31-search-work-budget-dark search "" "" "" 16 )
  ( TC_SHEET=capture shot m4-32-capture-dark work "" "" "" 12 )
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  ( TC_TEST_SEARCH=budget TC_TEST_SEARCH_SCOPE=work shot m4-40-search-work-budget-a11y search "" "" "" 16 )
  ( TC_SHEET=capture shot m4-41-capture-a11y work "" "" "" 12 )
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  work_capture
  if [ -n "$start_pose" ]; then
    duo_open
    ( TC_ITEM=pdf shot m4-50-thread-pdf-duo-open thread "$thread" item "" 16 )
    # Not in a subshell: the cycle ends folded, and duo_back must see the pose it left.
    TC_WORK_FOLDS=thread
    duo_work_fold_cycle
    duo_back "$start_pose"
  fi
)

# M5c (docs/IOS-DESIGN.md "Review", "Money", "A job's small places"): the Work list's foot, Review on the week seedToday
# made, the Purdue job's page and its Money (seedM5: owed each way, a month past the eight rows, two receipts
# waiting), the Unify job's empty Money (TC_JOB), Plays (seedM5's two), Routines, Forms, Connections, Computers and
# Settings → Work, Today with the review's row; dark and at the accessibility size; the receipt (work_money); on a
# Duo, Review and Money on the open Duo.
work_m5() (
  local start_pose=${POSE:-}
  appearance light
  shot m5-01-work-list-light work "" "" "" 12
  place_shot m5-02-review-light review "" 1
  shot m5-03-workspace-light work-workspace "" "" "" 12
  ( TC_WORK_VIEW=money shot m5-04-money-light work-view "" "" "" 14 )
  # Before work_money's Save puts a receipt in the Unify ledger.
  ( TC_JOB=Unify TC_WORK_VIEW=money shot m5-05-money-empty-light work-view "" "" "" 14 )
  ( TC_WORK_VIEW=plays shot m5-06-plays-light work-view "" "" "" 12 )
  ( TC_WORK_VIEW=routines shot m5-07-routines-light work-view "" "" "" 12 )
  ( TC_WORK_VIEW=forms shot m5-08-forms-light work-view "" "" "" 12 )
  place_shot m5-09-connections-light connections "" 0
  ( TC_WORK_VIEW=computers shot m5-10-computers-light place "" "" "" 12 )
  shot m5-11-work-settings-light work-settings
  place_shot m5-12-today-review-row-light today "" 1
  appearance dark
  place_shot m5-20-review-dark review "" 1
  ( TC_WORK_VIEW=money shot m5-21-money-dark work-view "" "" "" 14 )
  ( TC_WORK_VIEW=plays shot m5-22-plays-dark work-view "" "" "" 12 )
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  place_shot m5-30-review-a11y review "" 1
  ( TC_WORK_VIEW=money shot m5-31-money-a11y work-view "" "" "" 14 )
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  work_money
  if [ -n "$start_pose" ]; then
    duo_open
    place_shot m5-40-review-duo-open review "" 1
    ( TC_WORK_VIEW=money shot m5-41-money-duo-open work-view "" "" "" 14 )
    duo_back "$start_pose"
  fi
)

# Outbox 2 on the phone (docs/IOS-DESIGN.md "Work on the phone"; scripts/lib/ios-work-seeds.ts seedOutbox2): the
# list in prototype A's order, an out-of-date item and a timed one, Discard's question with its reason, Pick a
# Time…, the roster thread's request as its sheet (from the Outbox and from its notice) and as its card in the
# thread, light and dark; Select with three ticks and its summary, light, dark and at the accessibility size
# (o15-o19). Last, his Send on the sheet as drawn: the five seconds with each row's line, then the
# results; work-report.txt reads back on the host that exactly the two ticked rows ran (verifyOutbox2).
work_outbox2() {
  appearance light
  shot o01-outbox-light outbox "" "" "" 12
  shot o02-item-stale-light outbox-item "" "" ob2-stale 12
  TC_SHEET=outbox-discard shot o03-discard-reason-light outbox-item "" "" ob2-alex 12
  shot o04-item-scheduled-light outbox-item "" "" ob2-timed 12
  TC_SHEET=outbox-later shot o05-pick-time-light outbox-item "" "" ob2-alex 12
  shot o06-request-sheet-light outbox-request "" "" "" 14
  shot o07-request-notice-light request-notice "" "" "" 14
  shot o08-thread-card-light thread "Nationals roster" "" "" 14
  appearance dark
  shot o11-outbox-dark outbox "" "" "" 12
  shot o12-request-sheet-dark outbox-request "" "" "" 14
  shot o13-thread-card-dark thread "Nationals roster" "" "" 14
  shot o14-item-stale-dark outbox-item "" "" ob2-stale 12
  # Select (TC_TEST_ACTION=outbox-select: the first three rows that take a tick ticked, nothing pressed) and its
  # summary (outbox-summary: the sheet on a phone; on the open Duo the summary is the detail beside the list).
  TC_ACTION=outbox-select shot o17-select-dark outbox "" "" "" 14
  TC_ACTION=outbox-summary shot o18-summary-dark outbox "" "" "" 14
  appearance light
  TC_ACTION=outbox-select shot o15-select-light outbox "" "" "" 14
  TC_ACTION=outbox-summary shot o16-summary-light outbox "" "" "" 14
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  TC_ACTION=outbox-select shot o19-select-a11y outbox "" "" "" 14
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  # His Send lands two seconds after the sheet loads and waits five: a look each second from the sheet's load across
  # the wait (o09-NN, the ones in the wait show each row's line and the capsule), then the results. The looks start
  # once the sheet says it has its rows (Documents/request-sheet.json): a look begun at the relaunch caught the
  # system's empty launch screen, a white frame that is no state of the sheet.
  local i container
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  [ -n "$container" ] && rm -f "$container/Documents/request-sheet.json"
  TC_ACTION=request-send launch_app outbox-request
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  [ -n "$container" ] && { wait_for "$container/Documents/request-sheet.json" 30 || echo "ios-sim-proof: outbox2: the request sheet never loaded" >&2; }
  for i in 02 03 04 05 06 07 08 09 10 11 12 13 14; do snap "o09-$i-request-light"; sleep 1; done
  sleep 8; snap o10-request-done-light
}

# A file opened from the Files place (docs/agents/work-phone-files.md "From Files"): the first Work workspace's Files,
# walked by names from its own folder (TC_TEST_FILES, "@folder" first). A PDF on the reader page with Ask in its bar;
# the Ask sheet; a document kept as a file, which the test server will not open in the hosted editor, so Quick Look
# stands in its place; a save the host refused at the head of the Files screen. Then the one press: Ask about a
# PDF no thread holds, which must land in a new thread with the file as its item (verifyFilesAsk reads it back).
work_files() {
  local folder="@folder/Nationals"
  appearance light
  ( TC_WORK_VIEW=files TC_FILES="$folder/Tournament rules.pdf" shot f01-files-reader-pdf-light work-view "" "" "" 14 )
  ( TC_WORK_VIEW=files TC_FILES="$folder/Venue map.pdf" TC_ACTION=files-ask shot f02-files-ask-sheet-light work-view "" "" "" 14 )
  ( TC_WORK_VIEW=files TC_FILES="@folder/Regional trip/Travel memo.tcdoc" shot f03-files-document-light work-view "" "" "" 16 )
  ( TC_WORK_VIEW=files TC_ACTION=files-refused shot f04-files-refused-save-light work-view "" "" "" 10 )
  appearance dark
  ( TC_WORK_VIEW=files TC_FILES="$folder/Tournament rules.pdf" shot f06-files-reader-pdf-dark work-view "" "" "" 14 )
  ( TC_WORK_VIEW=files TC_FILES="$folder/Venue map.pdf" TC_ACTION=files-ask shot f07-files-ask-sheet-dark work-view "" "" "" 14 )
  ( TC_WORK_VIEW=files TC_ACTION=files-refused shot f08-files-refused-save-dark work-view "" "" "" 10 )
  appearance light
  ( TC_WORK_VIEW=files TC_FILES="$folder/Venue map.pdf" TC_ACTION="files-ask:Where do the teams check in?" launch_app work-view )
  sleep 16; snap f05-files-ask-thread-light
}

# The clicker (docs/IOS-DESIGN.md "The clicker", PF6): the screen over Home on a fake 12-slide show
# (TC_TEST_CLICKER, Work/Clicker/ClickerFake.swift), since no host has the show's wire yet. Light: slide 4, the
# first, the last, blanked, ended, a refused press, a slide with no notes; dark: slide 4 and blanked; the largest
# text size: slide 4. With TC_DUO_POSE set, slide 4 alone, for that pose.
work_clicker() {
  appearance light
  if [ -n "$POSE" ]; then
    ( TC_CLICKER=show shot c20-clicker home "" "" "" 10 )
    return
  fi
  ( TC_CLICKER=show shot c01-clicker-light home "" "" "" 10 )
  ( TC_CLICKER=first shot c02-clicker-first-light home "" "" "" 10 )
  ( TC_CLICKER=last shot c03-clicker-last-light home "" "" "" 10 )
  ( TC_CLICKER=blank shot c04-clicker-blank-light home "" "" "" 10 )
  ( TC_CLICKER=ended shot c05-clicker-ended-light home "" "" "" 10 )
  ( TC_CLICKER=refused shot c06-clicker-refused-light home "" "" "" 10 )
  ( TC_CLICKER=nonotes shot c07-clicker-no-notes-light home "" "" "" 10 )
  appearance dark
  ( TC_CLICKER=show shot c10-clicker-dark home "" "" "" 10 )
  ( TC_CLICKER=blank shot c11-clicker-blank-dark home "" "" "" 10 )
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  ( TC_CLICKER=show shot c12-clicker-large-type home "" "" "" 10 )
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}

# Save to TempCode (docs/agents/work-phone-files.md): the share extension's sheet, opened over Home by the app
# itself (TC_TEST_SHARE, ShareProofSheet) in each of its states, light and dark; then one real save of a picture.
# The save starts with no job checked (Save stays off and queues nothing), then picks Purdue Esports by name
# (TC_SHARE_JOB) and saves; work-report.txt reads the file back in that job's folder by its sha256 (verifyShare).
work_share() {
  appearance light
  ( TC_SHARE=one shot s01-share-one-light home "" "" "" 10 )
  ( TC_SHARE=several shot s02-share-several-light home "" "" "" 10 )
  ( TC_SHARE=saving shot s03-share-saving-light home "" "" "" 10 )
  ( TC_SHARE=saved launch_app home )
  sleep 6; snap s04-share-saved-light
  ( TC_SHARE=waiting shot s05-share-waiting-light home "" "" "" 10 )
  ( TC_SHARE=refused shot s06-share-refused-light home "" "" "" 10 )
  ( TC_SHARE=earlier shot s07-share-earlier-light home "" "" "" 10 )
  ( TC_SHARE=empty shot s08-share-empty-light home "" "" "" 10 )
  # One of three shared files could not be read: the sheet says which, and still saves the rest.
  ( TC_SHARE=unread shot s12-share-unread-light home "" "" "" 10 )
  appearance dark
  ( TC_SHARE=one shot s09-share-one-dark home "" "" "" 10 )
  ( TC_SHARE=earlier shot s10-share-earlier-dark home "" "" "" 10 )
  appearance light
  ( TC_SHARE=save TC_SHARE_JOB="Purdue Esports" shot s11-share-real-save-light home "" "" "" 16 )
  # What the save left on the phone's side (its name, size, sha256 and how it ended), for verifyShare.
  local container
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  if [ -n "$container" ] && [ -f "$container/Documents/share-report.json" ]; then
    cp "$container/Documents/share-report.json" "$OUT/share-report.json"
    echo "ios-sim-proof: share $(cat "$container/Documents/share-report.json")"
  else
    echo "ios-sim-proof: share no report"
  fi
}

# The reader (docs/agents/work-phone-files.md, scripts/lib/ios-work-seeds.ts seedReader): one open file on its own
# page. A deck taken three slides on with its notes under the slide; a PDF taken to page 6, then opened again, which
# must land on 6 by itself; a picture with the bars hidden by a tap; the deck in dark and at the largest text size.
# With TC_DUO_POSE set, the deck alone, for that pose. The deck needs LibreOffice.app and TC_PROOF_PPTX_VENV.
work_reader() {
  local thread="Nationals kickoff"
  appearance light
  if [ -n "$POSE" ]; then
    ( TC_ITEM=slides TC_ACTION=reader-page:4 shot r20-reader-deck-notes reader "$thread" "" "" 20 )
    return
  fi
  ( TC_ITEM=slides TC_ACTION=reader-page:4 shot r01-reader-deck-notes-light reader "$thread" "" "" 20 )
  ( TC_ITEM=slides TC_ACTION=reader-page:5 shot r02-reader-deck-hidden-slide-light reader "$thread" "" "" 14 )
  ( TC_ITEM=pdf TC_ACTION=reader-page:6 shot r03-reader-pdf-page-6-light reader "$thread" "" "" 12 )
  # No page asked: the place kept by the launch before.
  ( TC_ITEM=pdf shot r04-reader-pdf-reopened-light reader "$thread" "" "" 12 )
  ( TC_ITEM="Bracket board" shot r05-reader-picture-light reader "$thread" "" "" 20 )
  ( TC_ITEM="Bracket board" TC_ACTION=reader-tap shot r06-reader-picture-bars-hidden-light reader "$thread" "" "" 20 )
  ( TC_ITEM=slides TC_ACTION=reader-tap shot r07-reader-deck-bars-hidden-light reader "$thread" "" "" 16 )
  # The same deck in the thread's Item segment: the segment bar, the row with More, the viewer's own Ask.
  ( TC_ITEM=slides shot r09-item-deck-notes-light thread "$thread" item "" 16 )
  # Page Preview is a document's alone (a PDF and a deck already show the pages that print, and have Print in More):
  # its pages are its Word file as the host draws it (LibreOffice on the test server's Mac), with Print in the bar.
  ( TC_ITEM="Travel memo" TC_SHEET=reader-preview shot r16-reader-document-preview-light reader "$thread" "" "" 30 )
  # Comments and review (seedReview): a document kept as a file with a comment thread and a waiting suggestion, and a
  # sheet with a waiting change set. The test server serves no page a phone can open, so each file's body is its
  # host's words; the review row, the sheets and what the presses leave on the host are what is proven here.
  ( TC_ITEM="Travel memo" shot r30-reader-document-review-row-light reader "$thread" "" "" 14 )
  ( TC_ITEM="Travel memo" TC_SHEET=reader-review shot r31-review-document-light reader "$thread" "" "" 14 )
  ( TC_ITEM="Travel memo" TC_SHEET=reader-comments shot r32-comments-light reader "$thread" "" "" 14 )
  ( TC_ITEM="Travel memo" TC_SHEET=reader-comment shot r33-comment-keyboard-light reader "$thread" "" "" 14 )
  ( TC_ITEM="Travel budget" TC_SHEET=reader-review shot r34-review-sheet-cells-light reader "$thread" "" "" 14 )
  appearance dark
  ( TC_ITEM=slides TC_ACTION=reader-page:4 shot r10-reader-deck-notes-dark reader "$thread" "" "" 16 )
  ( TC_ITEM=pdf shot r11-reader-pdf-dark reader "$thread" "" "" 12 )
  ( TC_ITEM="Travel memo" TC_SHEET=reader-review shot r35-review-document-dark reader "$thread" "" "" 14 )
  ( TC_ITEM="Travel memo" TC_SHEET=reader-comments shot r36-comments-dark reader "$thread" "" "" 14 )
  ( TC_ITEM="Travel budget" TC_SHEET=reader-review shot r37-review-sheet-cells-dark reader "$thread" "" "" 14 )
  ( TC_ITEM="Travel memo" TC_SHEET=reader-preview shot r38-reader-document-preview-dark reader "$thread" "" "" 30 )
  appearance light
  # The presses, read back on the host afterwards (verifyReview): a comment posted, then every change accepted.
  ( TC_ITEM="Travel memo" TC_SHEET=reader-comments TC_ACTION="comment-post:Booked, both days." shot r39-comment-posted-light reader "$thread" "" "" 16 )
  ( TC_ITEM="Travel memo" TC_SHEET=reader-review TC_ACTION=review-accept-all launch_app reader "$thread" )
  sleep 12; snap r40-review-document-accepted-light
  ( TC_ITEM="Travel budget" TC_SHEET=reader-review TC_ACTION=review-accept-all launch_app reader "$thread" )
  sleep 12; snap r41-review-sheet-accepted-light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  ( TC_ITEM=slides TC_ACTION=reader-page:4 shot r12-reader-deck-notes-large-type reader "$thread" "" "" 16 )
  ( TC_ITEM=pdf shot r13-reader-pdf-large-type reader "$thread" "" "" 12 )
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}

# The voice note (docs/agents/work-capture.md "The phone"): Home's microphone opens the sheet
# (TC_TEST_SHEET=voice-note), light and dark. The test server has no LifeOS, so Save would say no host can reach it.
work_capture() {
  ( TC_SHEET=voice-note shot w60-voice-note-light home )
  appearance dark
  ( TC_SHEET=voice-note shot w61-voice-note-dark home )
  appearance light
}

# The receipt (docs/agents/work-money.md, docs/IOS-DESIGN.md "The receipt"): the simulator has no document camera,
# so TC_TEST_SHEET=receipt opens the sheet on the app's made-up scan, read by Vision on the phone and parsed by the
# server's Money pillar; light and dark. Then TC_TEST_ACTION=receipt-save:unify presses Save to the Unify job (the
# draft the shots left), and the app writes Documents/receipt-report.json; scripts/ios-sim-proof-local.ts checks the
# receipt landed in that job's ledger or its To confirm list.
work_money() {
  local container
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  [ -n "$container" ] && rm -f "$container/Documents/receipt-report.json"
  ( TC_SHEET=receipt shot w62-receipt-light home "" "" "" 15 )
  appearance dark
  ( TC_SHEET=receipt shot w63-receipt-dark home "" "" "" 15 )
  appearance light
  ( TC_SHEET=receipt TC_ACTION=receipt-save:unify shot w64-receipt-saved home "" "" "" 20 )
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  if [ -n "$container" ] && wait_for "$container/Documents/receipt-report.json" 20; then
    cp "$container/Documents/receipt-report.json" "$OUT/receipt-report.json"
    echo "ios-sim-proof: receipt $(cat "$OUT/receipt-report.json")"
  else
    echo "ios-sim-proof: receipt no report (the Save did not run)"
  fi
}

# Milestone 47: a Work workspace's Mail, Tasks, Agenda and Routines (LifeKit's fixture day: the test server
# has no LifeOS), Start Thread from a mail and a task, the voice switch, then the Item segment of the seeded
# thread for each kind (scripts/lib/ios-work-seeds.ts seedWorkItems). Slides need a rendered deck (LibreOffice
# and python-pptx, TC_PROOF_PPTX_VENV), history and a form's answers the Work service (the server runs it in
# process, TC_TEST_WORK_SERVICE); a guest link needs a hosted (LifeOS) item.
work_m47() {
  # Each shot in a subshell: the script runs under sh, where a variable set before a function call outlives it.
  local items="Spring LAN check-in"
  # Milestone 46's part ends in dark: this part's shots are light.
  appearance light
  ( shot w21-work-workspace-light work-workspace "" "" "" 12 )
  ( TC_LIFE_FIXTURES=1 TC_WORK_VIEW=mail shot w22-mail-light work-view )
  # The Purdue thread opens three seconds after the list, as a tap would.
  ( TC_LIFE_FIXTURES=1 TC_WORK_VIEW=mail shot w23-mail-thread-light work-view "" "" mail-thread 14 )
  ( TC_LIFE_FIXTURES=1 TC_WORK_VIEW=mail TC_SHEET=start-thread-mail shot w24-mail-start-thread-light work-view )
  # The sheet fills its words and presses Start three seconds after it shows; the new thread opens.
  ( TC_LIFE_FIXTURES=1 TC_WORK_VIEW=mail TC_SHEET=start-thread-mail TC_ACTION=start-thread launch_app work-view )
  sleep 7; snap w25-mail-start-thread-filled-light
  sleep 8; snap w26-mail-started-thread-light
  ( TC_LIFE_FIXTURES=1 TC_WORK_VIEW=tasks shot w27-tasks-light work-view )
  ( TC_LIFE_FIXTURES=1 TC_WORK_VIEW=tasks TC_SHEET=start-thread-task shot w28-tasks-start-thread-light work-view )
  ( TC_LIFE_FIXTURES=1 TC_WORK_VIEW=agenda shot w29-agenda-light work-view )
  ( TC_WORK_VIEW=routines shot w30-routines-light work-view )
  ( shot w31-house-rules-voice-light house-rules )
  ( TC_ITEM=pdf shot w32-item-pdf-light thread "$items" item )
  ( TC_ITEM="LAN promo" TC_ACTION="media-comment:Logo flickers here" shot w33-item-video-comment-light thread "$items" item "" 45 )
  ( TC_ITEM="Arena seating" shot w34-item-picture-light thread "$items" item "" 25 )
  ( TC_ITEM=meeting shot w35-item-meeting-light thread "$items" item )
  ( TC_ITEM=browser shot w36-item-browser-light thread "$items" item )
  ( TC_ITEM=browser shot w37-item-browser-held-opened-light thread "$items" item browser-held 14 )
  ( TC_ITEM=form shot w38-item-form-light thread "$items" item )
  ( TC_ITEM=dashboard shot w39-item-dashboard-light thread "$items" item )
  ( TC_ITEM=history shot w40-item-history-light thread "$items" item compare )
  # What most media is: a six-second clip and a 2400 by 1600 picture, read whole by their media token.
  ( TC_ITEM="Warm-up clip" TC_ACTION="media-comment:Logo flickers here" shot w41-item-short-clip-comment-light thread "$items" item "" 30 )
  ( TC_ITEM="Stage layout" shot w42-item-small-picture-light thread "$items" item "" 20 )
  # One item open: the row under the segment bar holds only its More.
  ( shot w43-item-single-header-light thread "Floor plan check" item )
  # A send that failed and may have gone: Check Sent first, on its row and in its detail.
  ( shot w44-outbox-check-sent-light outbox )
  ( shot w45-outbox-check-sent-detail-light outbox-item "" "" m47-unknown )
  # Milestone 49: a deck with two edits waiting, under its review row, when the seeds could make one
  # (LibreOffice.app and TC_PROOF_PPTX_VENV, a venv with python-pptx).
  ( TC_ITEM=slides shot w46-item-slides-review-light thread "$items" item "" 20 )
}

# The Work tab (M0c): the Work list at the tab's root, Home with no row of Work's, the Outbox as a place of the
# tab, a held notice landing over it, Work Chats and Settings in the tab, the list in dark and at the
# accessibility size. Under TC_DUO_POSE the same shots are the pose's (the list beside its pick when open), and in a
# split pose his press on the sidebar button right after Work appears (work_sidebar_tap).
work_m0() {
  appearance light
  shot m0-work-list-light work "" "" "" 12
  shot m0-home-code-only-light home
  shot m0-outbox-place-light outbox
  shot m0-held-notice-light held-notice
  shot m0-work-chats-light work-chats
  shot m0-work-settings-light work-settings
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot m0-work-list-a11y work
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  appearance dark
  shot m0-work-list-dark work
  shot m0-outbox-place-dark outbox
  appearance light
  if [ -n "$POSE" ] && duo_regular; then work_sidebar_tap; fi
}

# His press on the sidebar button inside the half second after Work appears, when the split's own startup writes
# are dropped (council 11, Sol 3), over the Outbox's list pushed in the sidebar (council 12, Opus 2.1): the shell's
# button must stand there, once, in the bar of the column his toggle sits in (SidebarButtonProbe's
# sidebar.buttons.<column>), before TC_ACTION=sidebar-tap runs its action (ShellNavigator.pressSidebar); after the
# settle the report must show his choice, as chosen and as shown, both ways, and the button once more where the toggle
# now sits. The simulator has no finger: the action is the button's own, its hit target is not tapped.
work_sidebar_tap() {
  local name
  local -a presses=()
  for name in m0-work-sidebar-tap-1-light m0-work-sidebar-tap-2-light; do
    TC_ACTION=sidebar-tap shot "$name" outbox
    python3 - "$OUT/layout/$POSE/$name.json" "$name" <<'PY' || return 1
import json, re, sys
path, name = sys.argv[1:3]
notes = json.load(open(path)).get('notes') or {}
press = re.match(r'(shown|hidden) -> (shown|hidden) at (\d+) ms with sidebar (\d+) detail (\d+)$', notes.get('sidebar.press', ''))
problems = []
if not press:
    problems.append(f"the press never ran (sidebar.press {notes.get('sidebar.press')!r})")
else:
    before, want, at = press.group(1), press.group(2), int(press.group(3))
    drawn = {'sidebar': int(press.group(4)), 'detail': int(press.group(5))}
    # Before the press, the button stood once in the bar of the column his toggle sat in: the sidebar's while it showed.
    where = 'sidebar' if before == 'shown' else 'detail'
    if drawn[where] != 1: problems.append(f"{drawn[where]} sidebar buttons in the {where}'s bar over the Outbox before the press, want 1")
    other = 'detail' if where == 'sidebar' else 'sidebar'
    if drawn[other] != 0: problems.append(f"{drawn[other]} sidebar buttons in the {other}'s bar too before the press, want one button on screen")
    if want == before: problems.append(f'the press left the choice {before}')
    if at >= 500: problems.append(f'the press came {at} ms after Work appeared, past the startup half second it must survive')
    if notes.get('sidebar.chosen') != want: problems.append(f"chosen {notes.get('sidebar.chosen')} after the settle, want {want}")
    allowed = ('visible', 'overlay') if want == 'shown' else ('hidden',)
    if notes.get('sidebar') not in allowed: problems.append(f"shown {notes.get('sidebar')} after the settle, want {' or '.join(allowed)}")
    # After it, once more where the toggle now sits.
    now = 'sidebar' if want == 'shown' else 'detail'
    if notes.get(f'sidebar.buttons.{now}') != '1': problems.append(f"sidebar.buttons.{now} {notes.get(f'sidebar.buttons.{now}')!r} after the settle, want '1'")
    gone = 'detail' if now == 'sidebar' else 'sidebar'
    if notes.get(f'sidebar.buttons.{gone}', '0') not in ('0', None): problems.append(f"sidebar.buttons.{gone} {notes.get(f'sidebar.buttons.{gone}')!r} after the settle, want none: one button on screen")
if problems:
    print(f"ios-sim-proof: sidebar tap FAIL ({name}): {'; '.join(problems)}", file=sys.stderr); sys.exit(1)
print(f"ios-sim-proof: sidebar tap PASS ({name}): {notes['sidebar.press']}, kept through the settle")
PY
    presses+=("$(python3 -c 'import json,sys; print((json.load(open(sys.argv[1])).get("notes") or {}).get("sidebar.press","").split(" at ")[0])' "$OUT/layout/$POSE/$name.json" 2>/dev/null || true)")
  done
  # The two presses go opposite ways (Hide, then Show, or the other way round): two of the same direction never test
  # the other (council 13 and 14, Sol).
  case "${presses[0]}|${presses[1]}" in
    "shown -> hidden|hidden -> shown"|"hidden -> shown|shown -> hidden") echo "ios-sim-proof: sidebar tap PASS: both ways (${presses[0]}; ${presses[1]})" ;;
    *) echo "ios-sim-proof: sidebar tap FAIL: the two presses did not go both ways (${presses[0]:-none}; ${presses[1]:-none})" >&2; return 1 ;;
  esac
}

# Today is the day's first place: each launch is his own first entry of a day (`work-day`: the day unstamped and no
# place saved, then the tab entered as a launch on it enters it), so Today opens by the rule: its list over the Work list
# in the sidebar column (the stack's one column folded), and on the tiled open Duo its first held row picked into the
# detail. The plain `work` route is being brought to the tab, which stamps
# the day and opens nothing: on it m1 shot the Work list on every device (iw12).
work_m1() (
  export TC_TEST_LIFE_FIXTURES=1
  local start_pose=${POSE:-}
  appearance light
  shot m1-today-light work-day
  appearance dark
  shot m1-today-dark work-day
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  shot m1-today-a11y work-day
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  appearance light
  TC_ACTION=today-tick launch_app work-day
  sleep 10; snap m1-today-tick-light
  # The shot shows a row ticked (its Done capsule), never the plain page again (iw13): the hook notes the row it ticked.
  if [ -n "$POSE" ]; then
    python3 - "$OUT/layout/$POSE/m1-today-tick-light.json" <<'PY' || return 1
import json, sys
tick = (json.load(open(sys.argv[1])).get('notes') or {}).get('today.tick')
if not tick or tick == 'none':
    print(f'ios-sim-proof: today tick FAIL: no Due row was ticked (today.tick {tick!r})', file=sys.stderr); sys.exit(1)
print(f'ios-sim-proof: today tick PASS ({tick})')
PY
  fi
  # The open Duo picks the first held row for the empty detail.
  if [ -n "$start_pose" ]; then
    fold unfolded
    duo_shot m1-today-duo-open work-day
    [ "$start_pose" = unfolded ] || fold "$start_pose"
  fi
)

work_m46() {
  shot w01-work-list-light work "" "" "" 12
  shot w02-outbox-light outbox
  shot w03-mail-light outbox-item
  TC_SHEET=outbox-edit shot w04-edit-light outbox-item
  # The edit lands four seconds after the item opens, Send four after that; the list holds the capsule for five.
  TC_ACTION=outbox-edit-send launch_app outbox-item
  sleep 7; snap w05-mail-edited-light
  sleep 3; snap w06-undo-capsule-light
  sleep 8; snap w07-after-send-light
  shot w08-held-notice-light held-notice
  # The rest of milestone 46: the held call in its thread, opened in place; the thread's Results; the two
  # create sheets; a grant made from the post's Send menu, then Settings → Work listing it.
  shot w15-held-inline-light thread "Venue for the spring LAN" "" held
  TC_SHEET=results shot w16-results-light thread "Venue for the spring LAN"
  TC_SHEET=new-work shot w17-new-work-workspace-light home
  TC_JOB=Purdue TC_SHEET=new-thread-here shot w18-new-work-chat-light work-workspace
  shot w20-house-rules-light house-rules
  TC_ACTION=outbox-grant-send launch_app outbox-item
  sleep 6; snap w19-grant-capsule-light
  sleep 8
  TC_SHEET=away shot w09-away-review-light away "" "" "" 14
  shot w10-home-after-away-light home
  shot w11-work-settings-light work-settings
  appearance dark
  shot w12-work-list-dark work
  shot w13-outbox-dark outbox
  shot w14-mail-dark outbox-item
}

# The keys set (TC_PROOF_SET=keys): ios/TempCode/UITests/KeysTests.swift through `xcodebuild test`, with a hardware
# keyboard and no window. Each part is one launch against this run's server; each key is a line in keys/keys.log and
# a shot beside it. TC_KEYS_PART=shell,back,panel,lists,return,phone picks parts (all when unset). xcodebuild test can
# stay up after its suite has ended (Xcode 27.1): 20 s after the suite's last line it is stopped by its own pid.
ui_tests() {
  local dir=$1 suite=$2 xb waited=0
  local -a what=(test -project TempCode.xcodeproj -scheme TempCode -jobs "$JOBS" -derivedDataPath "$DERIVED")
  [ -n "${TC_PROOF_APP:-}" ] && what=(test-without-building -xctestrun "$(ls -t "$DERIVED"/Build/Products/*.xctestrun | head -1)")
  xcodebuild "${what[@]}" -destination "platform=iOS Simulator,id=$TC_SIM_UDID" \
    -only-testing:"TempCodeUITests/$suite" -resultBundlePath "$dir/result.xcresult" -collect-test-diagnostics never \
    > "$dir/xcodebuild.log" 2>&1 &
  xb=$!
  while kill -0 "$xb" 2>/dev/null; do
    if /usr/bin/grep -qE "Test Suite '($suite|Selected tests)' (passed|failed)" "$dir/xcodebuild.log"; then
      sleep 20; kill "$xb" 2>/dev/null; break
    fi
    sleep 5; waited=$((waited + 5))
    [ "$waited" -gt 2700 ] && { kill "$xb" 2>/dev/null; echo "ios-sim-proof: $suite stopped at 2700 s" >&2; break; }
  done
  wait "$xb" 2>/dev/null || true
  /usr/bin/grep -E "Executed [0-9]+ test|error:" "$dir/xcodebuild.log" | tail -3
}
keys_set() {
  local dir="$OUT/keys"
  mkdir -p "$dir"
  TEST_RUNNER_TC_TEST_PAIR_LINK="${TC_TEST_PAIR_LINK:-}" TEST_RUNNER_TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-}" \
  TEST_RUNNER_TC_KEYS_OUT="$dir" TEST_RUNNER_TC_KEYS_PART="${TC_KEYS_PART:-}" TEST_RUNNER_TC_KEYS_KEYLOG="$dir/keylog.txt" \
    ui_tests "$dir" KeysTests
  [ -s "$dir/keys.log" ] || { echo "ios-sim-proof: the keys set wrote no keys.log" >&2; return 1; }
}

# The files-anywhere set (TC_PROOF_SET=files-anywhere), all on the computer behind this run's server. On a phone:
# ios/TempCode/UITests/FilesAnywhereTests.swift taps every link of the seeded thread there and on the server itself, a
# line each in files-anywhere/files.log; then the looks: dark, and the largest text. Under TC_DUO_POSE: a file of each
# reader opened folded, unfolded over and folded back in one launch.
files_anywhere_set() {
  local dir="$OUT/files-anywhere" far="Studio Mac" guide="Trail guide files" kind failed=0
  rm -rf "$dir"; mkdir -p "$dir"
  # Each shot in a subshell: ios-sim-proof-local.ts starts this file with sh, where a name set before a function stays set.
  if [ -n "$POSE" ]; then
    for kind in handbook.pdf site/index.html loader.ts:42 README.md map.png; do
      local name=${kind%%[.:/]*}
      fold folded
      ( TC_COMPUTER=$far TC_LINK=trail-guide/$kind shot "files-$name-1-folded" thread "$guide" "" "" 14 ) || failed=1
      fold unfolded live; sleep 3; snap "files-$name-2-open" || failed=1
      fold folded live; sleep 3; snap "files-$name-3-folded" || failed=1
    done
    fold unfolded
    ( TC_COMPUTER=$far TC_SHEET=resources shot files-resources thread "Ship the stats pipeline" "" "" 14 ) || failed=1
    ( TC_COMPUTER=$far shot files-thread thread "$guide" "" "" 12 ) || failed=1
    return $failed
  fi
  TEST_RUNNER_TC_TEST_PAIR_LINK="${TC_TEST_PAIR_LINK:-}" TEST_RUNNER_TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-}" \
  TEST_RUNNER_TC_TEST_CONTROL_URL="${TC_TEST_CONTROL_URL:-}" TEST_RUNNER_TC_FILES_OUT="$dir" \
    ui_tests "$dir" FilesAnywhereTests
  for kind in dark a11y; do
    if [ "$kind" = dark ]; then appearance dark; else appearance light; xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null; fi
    ( TC_COMPUTER=$far shot "files-thread-$kind" thread "$guide" "" "" 12 )
    ( TC_COMPUTER=$far TC_LINK=trail-guide/README.md shot "files-readme-$kind" thread "$guide" "" "" 14 )
    ( TC_COMPUTER=$far TC_LINK=trail-guide/loader.ts:42 shot "files-code-$kind" thread "$guide" "" "" 14 )
    ( TC_COMPUTER=$far TC_LINK=trail-guide shot "files-folder-$kind" thread "$guide" "" "" 14 )
    ( TC_COMPUTER=$far TC_LINK=trail-guide/gone.txt shot "files-gone-$kind" thread "$guide" "" "" 14 )
    ( TC_COMPUTER=$far TC_SHEET=resources shot "files-resources-$kind" thread "$guide" "" "" 14 )
  done
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  appearance light
  [ -s "$dir/files.log" ] && ! /usr/bin/grep -qE "WRONG|NO LINK" "$dir/files.log" || { echo "ios-sim-proof: see $dir/files.log" >&2; return 1; }
}

# The nav set (TC_PROOF_SET=nav): see the header.
nav_set() {
  local dir="$OUT/nav" mode failed=0
  rm -rf "$dir"
  mkdir -p "$dir"
  # TC_NAV_THREADS=<n>: a repo's page of that many threads alone, scrolled end to end while other places' pushes land.
  if [ -n "${TC_NAV_THREADS:-}" ]; then
    local docs
    docs=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)/Documents
    rm -f "$docs/page-check.json"
    TC_JOB=many-threads TC_PAGE_CHECK=$TC_NAV_THREADS shot nav-many workspace "" "" "" 12 || failed=1
    wait_for "$docs/page-check.json" 240 && cp "$docs/page-check.json" "$dir/page-check.json" && cat "$dir/page-check.json" || failed=1
    TC_JOB="" shot nav-many-home home || failed=1
    return $failed
  fi
  if [ -n "$POSE" ]; then
    fold folded || failed=1
    TC_JOB=Unify shot nav-1-folded-page workspace "" "" "" 10 || failed=1
    TC_JOB="" shot nav-2-folded-thread thread-in-project "Overdue invoices" "" "" 10 || failed=1
    fold unfolded live && sleep 3 && snap nav-3-open || failed=1
    fold half-open live && sleep 3 && snap nav-4-half-open || failed=1
    fold folded live && sleep 3 && snap nav-5-folded-again || failed=1
    for mode in folded unfolded unfolded-portrait folded-landscape half-open tabletop; do
      fold "$mode" || { failed=1; continue; }
      shot nav-home home "" "" "" 8 || failed=1
      TC_JOB=Unify shot nav-page workspace "" "" "" 8 || failed=1
      shot nav-thread thread-in-project "Overdue invoices" "" "" 10 || failed=1
    done
    return $failed
  fi
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  TEST_RUNNER_TC_TEST_PAIR_LINK="${TC_TEST_PAIR_LINK:-}" TEST_RUNNER_TC_TEST_PAIR_NAME="${TC_TEST_PAIR_NAME:-}" \
  TEST_RUNNER_TC_NAV_OUT="$dir" ui_tests "$dir" NavigationTests
  for mode in ${TC_NAV_MODES:-light dark a11y}; do
    if [ "$mode" = a11y ]; then appearance light; xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null; else appearance "$mode"; fi
    shot "nav-home-$mode" home
    TC_JOB=Unify shot "nav-job-$mode" workspace
    TC_JOB=ios-workspace shot "nav-repo-$mode" workspace
    shot "nav-chats-$mode" chats
    shot "nav-today-$mode" work
    shot "nav-switcher-$mode" switcher "Overdue invoices" "" "" 8
    shot "nav-needs-$mode" inbox
  done
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  appearance light
  [ -s "$dir/nav.log" ] && ! /usr/bin/grep -q "WRONG" "$dir/nav.log" || { echo "ios-sim-proof: see $dir/nav.log" >&2; return 1; }
}

return_set() {
  appearance light
  TC_TARGET_SEQ=${TC_RETURN_SEQ:-1000} shot "return-0-middle" thread "2,000 rows" chat "" 14
  transcript_report return-0-middle
  for away in 5 60; do
    xcrun simctl launch "$TC_SIM_UDID" com.apple.Preferences >/dev/null
    sleep "$away"
    # Brings the running app forward again; no relaunch, so it is the warm return.
    xcrun simctl launch "$TC_SIM_UDID" "$BUNDLE" >/dev/null
    sleep 3
    xcrun simctl io "$TC_SIM_UDID" screenshot --type png "$OUT/shots/return-$away-s$FORCED.png" >/dev/null 2>&1
    transcript_report "return-$away-s"
  done
  # Cold: a plain launch restores the Home stack with the thread (and the row its route named).
  xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  SIMCTL_CHILD_TC_TEST_TRANSCRIPT_REPORT=1 xcrun simctl launch "$TC_SIM_UDID" "$BUNDLE" >/dev/null
  sleep 12
  xcrun simctl io "$TC_SIM_UDID" screenshot --type png "$OUT/shots/return-cold$FORCED.png" >/dev/null 2>&1
  transcript_report return-cold
}

# The iPhone Duo set. The seed list is this file's; the matrix of
# docs/IOS-DESIGN.md "The thread screen on the iPhone Duo" is the three
# functions below (called once per pose with the pose in $POSE): every thread
# type in unfolded, unfolded-portrait and half-open with the sidebar shown and
# hidden, light and dark, the keyboard up and at the accessibility size, each
# shot's pose-<sessionId>.json beside its layout report and held by pose_check
# to the rules for the column it was given. The set pairs with the key that
# may act (the keyboard shots and the fold run type a draft).
# One seeded thread per type: kind|title part|hero segment.
DUO_TYPES=(
  "chat|Why does the gateway refuse|chat"
  "implementation|Add dark mode to the settings|board"
  "planning|Move the thread history onto the box|plan"
  "master|Ship the stats pipeline|board"
  "research|SQLite on the phone|sources"
  "orchestration|Ship the iOS thread screens|fleet"
)
DUO_DRAFT="Keep the toggle in the header, then rerun the settings tests"
duo_regular() { case "$POSE" in unfolded|unfolded-portrait|half-open|tabletop) return 0 ;; *) return 1 ;; esac; }
# One thread shot of the matrix: duo_tshot <name> <kind> <title part> <segment> <shown|hidden> [draft]
duo_tshot() {
  local name=$1 kind=$2 part=$3 segment=$4 side=$5 draft=${6:-}
  SHOT_KIND=$kind SHOT_SIDEBAR=$side TC_SIDEBAR=$side SHOT_DRAFT=${draft:+${#draft}} TC_ACTION=${draft:+draft:$draft} \
    duo_shot "$name" thread "$part" "$segment"
}
# Each type's shot over the matrix's axis: duo_types <suffix> <shown|hidden> [keyboard]
duo_types() {
  local suffix=$1 side=$2 keyboard=${3:-} entry kind part segment
  for entry in "${DUO_TYPES[@]}"; do
    IFS='|' read -r kind part segment <<< "$entry"
    # TC_DUO_KINDS="chat implementation" narrows the matrix for a hand run.
    case " ${TC_DUO_KINDS:-$kind} " in *" $kind "*) ;; *) continue ;; esac
    if [ -n "$keyboard" ]; then
      duo_tshot "t-$kind-$suffix" "$kind" "$part" chat "$side" "$DUO_DRAFT"
    else
      duo_tshot "t-$kind-$suffix" "$kind" "$part" "$segment" "$side"
    fi
  done
}
# Plan 1: the shell, the thread in its project's shell beside (or under) the sidebar.
duo_shots_shell() {
  duo_regular || return 0
  appearance light; duo_types light-sidebar shown
  appearance dark; duo_types dark-sidebar shown
  appearance light
}
# Plan 2: the thread screen with the sidebar hidden, light and dark, the keyboard up, the accessibility size.
duo_shots_thread() {
  duo_regular || return 0
  appearance light; duo_types light hidden; duo_types keyboard hidden keyboard
  appearance dark; duo_types dark hidden
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  duo_types a11y hidden
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}
# Plan 3: the sheets in their pose's shape (SheetRules): Notes, project settings, rename.
duo_shots_sheets() {
  appearance light
  TC_SHEET=notes duo_shot sheet-notes thread "Why does the gateway refuse" chat
  TC_SHEET=project-settings duo_shot sheet-project-settings home
  TC_SHEET=rename duo_shot sheet-rename archived
}
duo_set() {
  [ -n "${TC_TEST_PAIR_LINK_OPERATE:-}" ] && [ -n "${TC_TEST_CONTROL_URL:-}" ] || { echo "ios-sim-proof: the duo set needs TC_TEST_PAIR_LINK_OPERATE and TC_TEST_CONTROL_URL (bun scripts/ios-sim-proof-local.ts)" >&2; return 2; }
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  local pose
  for pose in ${TC_DUO_POSES:-folded unfolded unfolded-portrait folded-landscape}; do
    fold "$pose"
    appearance light
    duo_shot home-light home
    duo_shot thread-light thread "" chat
    duo_shot inbox-light inbox
    duo_shot search-light search
    duo_shot settings-light settings
    appearance dark
    duo_shot home-dark home
    duo_shot thread-dark thread "" chat
    appearance light
    duo_shots_shell
    duo_shots_thread
    duo_shots_sheets
  done
  if [ "${TC_DUO_HALF_OPEN:-1}" = 1 ]; then
    fold half-open
    duo_shot thread-light thread "" chat
    duo_shots_shell
    duo_shots_thread
  fi
  # At rest first: the fold cycle leaves a draft typed and the field focused.
  duo_unfold_idle
  duo_fold_cycle
  echo "ios-sim-proof: duo set PASS ($(find "$OUT/layout" -name '*.json' ! -name '*.pose.json' ! -name '*.transcript.json' | wc -l | tr -d ' ') pose checks); shots in $OUT/shots/<pose>/, reports in $OUT/layout/<pose>/"
}

# The live unfold of a thread at rest, every type, dark: opened folded, unfolded
# with the app running, shot, and the dock's band held (duo_band.py through
# pose_check). On 2026-11-06 an idle master's empty slot, reserved at regular
# width, took the column the bottom bar offered after the unfold: a 437 pt band
# of blur over the transcript, which a launch straight into unfolded never showed.
duo_unfold_idle() {
  local entry kind part segment
  appearance dark
  for entry in "${DUO_TYPES[@]}"; do
    IFS='|' read -r kind part segment <<< "$entry"
    case " ${TC_DUO_KINDS:-$kind} " in *" $kind "*) ;; *) continue ;; esac
    fold fp
    TC_SIDEBAR=hidden launch_app thread "$part" "$segment"
    sleep "$SETTLE"
    fold ul live; sleep 3
    SHOT_KIND=$kind SHOT_SIDEBAR=hidden snap "unfold-idle-$kind"
  done
  appearance light
}

# The fold cycle, run twice (the reader at the bottom, then 700 pt up): one
# launch of the implementation thread "Add dark mode to the settings screen"
# (its seeded approval undecided) on its chat with a draft typed, a turn
# streaming into it from the test server (POST /stream), folded and unfolded
# twice with the app running, four shots, the unfold recorded. Asserted: the
# route kept; the draft (notes.draftChars) the typed length in all four
# reports; one hSize flip, one window change and one sidebar change per step;
# the streaming reveal's revealedUnits (UTF-16, sampled every 400 ms) never
# decreasing, and growing at the bottom; the reader at the bottom after every
# fold, or, started scrolled up, the same top row (transcript-report topRow,
# reflowAnchor 2) at every stop; no row on screen made its state twice
# (row-inits.json, RowInitLedger).
duo_fold_cycle() {
  local run
  for run in ${TC_FOLD_RUNS:-bottom scrolled-up}; do duo_fold_run "$run"; done
  echo "ios-sim-proof: the unfolds are recorded in $OUT/cycle-*-unfold.mov"
}
duo_fold_run() {
  local run=$1 part="Add dark mode to the settings" container sampler recorder=""
  local dir="$OUT/layout/cycle-$run"
  rm -rf "$dir"; mkdir -p "$dir"
  appearance light
  fold ul
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
  rm -f "$container"/Documents/pose-*.json "$container/Documents/transcript-report.json" "$container/Documents/layout-report.json" "$container/Documents/scroll-hold.json"
  echo "ios-sim-proof: fold cycle ($run): draft ${#DUO_DRAFT} chars, a turn streaming, the approval undecided"
  if [ "$run" = scrolled-up ]; then TC_SCROLL_UP_RUN=1; else TC_SCROLL_UP_RUN=""; fi
  TC_SCROLL_UP_RUN=$TC_SCROLL_UP_RUN TC_SIDEBAR=hidden TC_ACTION="draft:$DUO_DRAFT" launch_app thread "$part" chat
  wait_for "$container/Documents/transcript-report.json" 60 || echo "ios-sim-proof: fold cycle ($run): no landing report" >&2
  # The scrolled-up run leaves the bottom 2 s after landing; the turn starts once the reader is where they will stay.
  sleep 4
  control /stream '{"sessionId":"ios-impl","cps":120,"seconds":90}' >/dev/null
  python3 "$here/lib/duo_fold_sampler.py" "$container/Documents" "$dir" &
  sampler=$!
  sleep 6
  # A stop that fails its check keeps the run's events and row counts for the reading.
  cycle_snap() {
    snap "$1" || { kill "$sampler" 2>/dev/null; wait "$sampler" 2>/dev/null; [ -n "${recorder:-}" ] && kill -INT "$recorder" 2>/dev/null; cp "$container/Documents/row-inits.json" "$dir/row-inits.json" 2>/dev/null; return 1; }
  }
  export SHOT_KIND=implementation SHOT_DRAFT=${#DUO_DRAFT}
  SHOT_SIDEBAR=hidden cycle_snap "cycle-$run-1-unfolded"
  fold fp live; sleep 3; cycle_snap "cycle-$run-2-folded"
  xcrun simctl io "$TC_SIM_UDID" recordVideo --display=LCD-1 --codec h264 --force "$OUT/cycle-$run-unfold.mov" >/dev/null 2>"$OUT/record.err" &
  recorder=$!
  sleep 1
  fold ul live; sleep 3; SHOT_SIDEBAR=hidden cycle_snap "cycle-$run-3-unfolded"
  kill -INT "$recorder" 2>/dev/null; wait "$recorder" 2>/dev/null || true
  recorder=""
  rm -f "$OUT/record.err"
  fold fp live; sleep 3; cycle_snap "cycle-$run-4-folded"
  unset SHOT_KIND SHOT_DRAFT
  sleep 1
  kill "$sampler" 2>/dev/null; wait "$sampler" 2>/dev/null || true
  cp "$container/Documents/row-inits.json" "$dir/row-inits.json" 2>/dev/null || echo '{}' > "$dir/row-inits.json"
  control /finish '{"sessionId":"ios-impl"}' >/dev/null
  sleep 1
  python3 "$here/lib/duo_fold_check.py" "$OUT/layout" "$run" "${#DUO_DRAFT}"
}

# The Work fold cycle (M0d; docs/IOS-DESIGN.md "Work in every pose"), TC_PROOF_SET=work TC_WORK_ONLY=fold: one launch
# a screen, folded, then unfolded and folded again with the app running, three stops a screen, each stop's layout
# report copied, the app's events merged every 400 ms (duo_fold_sampler.py) and its row-inits.json kept; then
# scripts/lib/duo_work_fold_check.py holds the typed route, the picked row, the list's top row, the draft, an open
# sheet, his chosen sidebar, the sidebar each pose allows the route, no row made twice and the hosted page not
# loaded again. The screens that exist and are seeded: the Outbox scrolled (the fold seeds, `seedFoldHeld`) with
# an item open, a Files folder, a Work thread on its item, and Mail with a thread open on LifeKit's fixture day.
# Not yet: a hosted document (no seed opens the hosted editor on the test server) and a mail reply typed (no hook
# types into LifeKitUI's composer). TC_WORK_FOLDS narrows a hand run (outbox files thread mail).
duo_work_fold_cycle() {
  local step
  for step in ${TC_WORK_FOLDS:-outbox files thread mail}; do
    case "$step" in
      outbox) ( TC_PLACE_TOP=8 duo_work_fold_run outbox ordinary outbox-item "" "" fold-12 ) ;;
      files) ( TC_WORK_VIEW=files TC_FILES="@folder/Nationals" duo_work_fold_run files ordinary work-view ) ;;
      # A typed draft and a chip in the box: the checker holds the draft's length and the chip count (`typed`).
      thread) ( TC_ITEM=pdf TC_ACTION="draft:Check the totals against the spring budget" TC_CHIP="Book the ballroom" TC_FOLD_TYPED=1 \
                duo_work_fold_run thread wide thread "Spring LAN check-in" item ) ;;
      mail) ( TC_LIFE_FIXTURES=1 TC_WORK_VIEW=mail duo_work_fold_run mail wide work-view "" "" mail-thread ) ;;
      *) echo "ios-sim-proof: unknown Work fold step $step" >&2; return 2 ;;
    esac
  done
  echo "ios-sim-proof: Work fold cycle PASS ($(echo ${TC_WORK_FOLDS:-outbox files thread mail} | wc -w | tr -d ' ') screens)"
}
#   duo_work_fold_run <step> <ordinary|wide> <route> [thread part] [segment] [open]
duo_work_fold_run() {
  local step=$1 kind=$2 route=$3 part=${4:-} segment=${5:-} open=${6:-} container sampler
  local dir="$OUT/layout/wfold-$step"
  rm -rf "$dir"; mkdir -p "$dir"
  appearance light
  fold fp
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
  rm -f "$container"/Documents/pose-*.json "$container/Documents/transcript-report.json" "$container/Documents/layout-report.json" "$container/Documents/row-inits.json"
  echo "ios-sim-proof: Work fold ($step): $route, a $kind route"
  launch_app "$route" "$part" "$segment" "$open"
  sleep "$SETTLE"; sleep 4
  python3 "$here/lib/duo_fold_sampler.py" "$container/Documents" "$dir" &
  sampler=$!
  sleep 2
  work_stop() {
    snap "$1" || { kill "$sampler" 2>/dev/null; wait "$sampler" 2>/dev/null; cp "$container/Documents/row-inits.json" "$dir/row-inits.json" 2>/dev/null; return 1; }
  }
  work_stop "wfold-$step-1-folded"
  fold ul live; sleep 3; work_stop "wfold-$step-2-unfolded"
  fold fp live; sleep 3; work_stop "wfold-$step-3-folded"
  sleep 1
  kill "$sampler" 2>/dev/null; wait "$sampler" 2>/dev/null || true
  cp "$container/Documents/row-inits.json" "$dir/row-inits.json" 2>/dev/null || echo '{}' > "$dir/row-inits.json"
  python3 "$here/lib/duo_work_fold_check.py" "$OUT/layout" "$step" "$kind" ${TC_FOLD_TYPED:+typed}
}

# The transcript proof (slice A3 of "The phone reads like the desktop"): the
# no-jerk timeline (scripts/lib/soakScenarios.ts, played by the test server's
# POST /scenario on "Streaming on the phone") four times, each run one launch
# opened at the bottom of the chat: light, dark, reduce motion, and scrolled up
# (TC_TEST_SCROLL_UP: the reader 700 pt up before the timeline starts). Each
# run is recorded whole (simctl io recordVideo, transcript/<run>.mov) and shot
# 350 ms after the first step of every label (transcript/<run>/NN-<label>.png,
# index.json with the planned and the actual times). The checks: no row on
# screen made its state twice (row-inits.json from LayoutProbe, by row key),
# reduce motion on in its run, and the scrolled-up offset never moved while
# rows arrived below; and, from the layout report's counts, when no step faded in under
# full motion or one did under reduced motion. Reduce motion is the simulator's own setting
# (`defaults write com.apple.Accessibility ReduceMotionEnabled`), read back
# from UIAccessibility in row-inits.json.
reduce_motion() { xcrun simctl spawn "$TC_SIM_UDID" defaults write com.apple.Accessibility ReduceMotionEnabled -bool "$1" >/dev/null 2>&1 || true; }
# Increase Contrast: simctl's own switch (enabled|disabled).
increase_contrast() { xcrun simctl ui "$TC_SIM_UDID" increase_contrast "$1" >/dev/null 2>&1 || true; }
# Reduce Transparency: no simctl switch; the Accessibility default behind it, as Reduce Motion's.
reduce_transparency() { xcrun simctl spawn "$TC_SIM_UDID" defaults write com.apple.Accessibility EnhancedBackgroundContrastEnabled -bool "$1" >/dev/null 2>&1 || true; }
transcript_set() {
  [ -n "${TC_TEST_CONTROL_URL:-}" ] || { echo "ios-sim-proof: the transcript set needs TC_TEST_CONTROL_URL (bun scripts/ios-sim-proof-local.ts)" >&2; return 2; }
  local thread="Streaming on the phone" dir="$OUT/transcript" run container recorder bun
  bun=$(command -v bun || echo "$HOME/.bun/bin/bun")
  rm -rf "$dir"
  mkdir -p "$dir"
  (cd "$here/.." && "$bun" -e 'import { scenarioTimeline } from "./scripts/lib/soakScenarios.ts"
const seen = new Set<string>()
for (const s of scenarioTimeline()) { if (seen.has(s.label)) continue; seen.add(s.label); console.log(`${s.at}\t${s.label}`) }') > "$dir/timeline.tsv"
  for run in ${TC_TRANSCRIPT_RUNS:-light dark reduced scrolled-up}; do
    # A setting that changes lands a moment later; under load after the launch it rebuilt the scene
    # (the reduced run once opened on Home). Change it, then give it time to land.
    want="$([ "$run" = dark ] && echo dark || echo light) $([ "$run" = reduced ] && echo true || echo false)"
    if [ "$want" != "${had:-}" ]; then
      appearance "${want% *}"
      reduce_motion "${want#* }"
      had=$want
      sleep 8
    fi
    container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
    rm -f "$container/Documents/transcript-report.json" "$container/Documents/scroll-hold.json"
    mkdir -p "$dir/$run"
    # Played only once the app says the thread landed (and, scrolled up, that the reader is up): a loaded Mac lands late.
    # The landing report can say "at the bottom" before the rows are laid out (short content counts as the bottom),
    # and a loaded launch has left the list at its top; the layout report's live position 3 s on decides, one relaunch.
    for attempt in 1 2; do
      rm -f "$container/Documents/transcript-report.json"
      if [ "$run" = scrolled-up ]; then TC_SCROLL_UP_RUN=1 launch_app thread "$thread" chat; else launch_app thread "$thread" chat; fi
      wait_for "$container/Documents/transcript-report.json" 120 || echo "ios-sim-proof: transcript $run: no landing report" >&2
      # The scrolled-up run leaves the bottom on purpose 2 s after landing; its hold report is its proof.
      if [ "$run" = scrolled-up ]; then live=1; break; fi
      sleep 3
      live=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("transcriptAtBottom", -1))' "$container/Documents/layout-report.json" 2>/dev/null || echo -1)
      [ "$live" = 1 ] && break
      echo "ios-sim-proof: transcript $run: landed off the bottom (attempt $attempt)" >&2
    done
    echo "{\"atBottom\": $live}" > "$dir/$run-live.json"
    [ "$run" = scrolled-up ] && { wait_for "$container/Documents/scroll-hold.json" 30 || echo "ios-sim-proof: transcript $run: the reader was not scrolled up" >&2; }
    cp "$container/Documents/transcript-report.json" "$dir/$run-landing.json" 2>/dev/null || echo '{}' > "$dir/$run-landing.json"
    sysctl -n vm.loadavg > "$dir/$run-load.txt"
    sleep 2
    xcrun simctl io "$TC_SIM_UDID" recordVideo --codec h264 --force "$dir/$run.mov" >/dev/null 2>"$dir/record.err" &
    recorder=$!
    sleep 1
    python3 - "$TC_TEST_CONTROL_URL" "$TC_SIM_UDID" "$dir/$run" "$dir/timeline.tsv" <<'PLAY'
import json, re, subprocess, sys, time, urllib.request
control, udid, out, tsv = sys.argv[1:5]
steps = [(int(a), l) for a, l in (line.rstrip('\n').split('\t', 1) for line in open(tsv) if line.strip())]
req = urllib.request.Request(control + '/scenario', data=b'{}', headers={'Content-Type': 'application/json'}, method='POST')
ms = json.load(urllib.request.urlopen(req))['ms']
t0 = time.monotonic()
index = []
for i, (at, label) in enumerate(steps):
    wait = t0 + (at + 350) / 1000 - time.monotonic()
    if wait > 0: time.sleep(wait)
    name = f"{i:02d}-{re.sub(r'[^a-z0-9]+', '-', label.lower()).strip('-')}.png"
    shot_ms = round((time.monotonic() - t0) * 1000)
    subprocess.run(['xcrun', 'simctl', 'io', udid, 'screenshot', '--type', 'png', f'{out}/{name}'], capture_output=True)
    index.append({'at': at, 'label': label, 'shotMs': shot_ms, 'file': name})
wait = t0 + (ms + 1500) / 1000 - time.monotonic()
if wait > 0: time.sleep(wait)
json.dump({'ms': ms, 'shots': index}, open(f'{out}/index.json', 'w'), indent=1)
print(f'ios-sim-proof: transcript {out.rsplit("/", 1)[-1]}: {len(index)} shots over {ms} ms')
PLAY
    # A recorder that never started (another recording holds the device) leaves no video; the shots still count.
    kill -INT "$recorder" 2>/dev/null || echo "ios-sim-proof: transcript $run: no video ($(tail -n 1 "$dir/record.err"))" >&2
    wait "$recorder" 2>/dev/null || true
    rm -f "$dir/record.err"
    # The layout report writes 250 ms after the last change.
    sleep 1
    cp "$container/Documents/row-inits.json" "$dir/$run-row-inits.json" 2>/dev/null || echo '{}' > "$dir/$run-row-inits.json"
    cp "$container/Documents/layout-report.json" "$dir/$run-layout.json" 2>/dev/null || true
    cp "$container/Documents/layout-events.json" "$dir/$run-events.json" 2>/dev/null || echo '[]' > "$dir/$run-events.json"
    if [ "$run" = scrolled-up ]; then
      cp "$container/Documents/scroll-hold.json" "$dir/scroll-hold.json" 2>/dev/null || echo '{}' > "$dir/scroll-hold.json"
    fi
  done
  reduce_motion false
  appearance light
  python3 - "$dir" <<'CHECK'
import json, pathlib, sys
out = pathlib.Path(sys.argv[1])
failures, summary = [], {}
runs = [r for r in ('light', 'dark', 'reduced', 'scrolled-up') if (out / f'{r}-row-inits.json').exists()]
for run in runs:
    r = json.loads((out / f'{run}-row-inits.json').read_text())
    rows = r.get('rows', {})
    v = r.get('violations', [])
    summary[run] = {'rows': len(rows), 'inits': sum(x['inits'] for x in rows.values()), 'appears': sum(x['appears'] for x in rows.values()), 'violations': len(v), 'reduceMotion': r.get('reduceMotion')}
    landing = json.loads((out / f'{run}-landing.json').read_text())
    summary[run]['landedAtBottom'] = landing.get('atBottom')
    summary[run]['load'] = (out / f'{run}-load.txt').read_text().strip()
    live = json.loads((out / f'{run}-live.json').read_text()).get('atBottom')
    summary[run]['liveAtBottom'] = live
    if landing.get('atBottom') != 1 or live != 1: failures.append(f'{run}: the thread did not open at its bottom ({landing}, live {live})')
    if not rows: failures.append(f'{run}: no row-inits report')
    if v: failures.append(f'{run}: {len(v)} rows on screen made their state again: ' + ', '.join(f"{x['key']}×{x['inits']}@{x['t']}ms" for x in v[:12]))
    if run == 'reduced' and r.get('reduceMotion') != 1: failures.append('reduced: reduce motion was off in the app')
    # The phrase fade: young runs drawn while the timeline streams, never under reduced motion.
    layout = json.loads((out / f'{run}-layout.json').read_text()) if (out / f'{run}-layout.json').exists() else {}
    fades = layout.get('counts', {}).get('streamFadeYoung', 0)
    summary[run]['fades'] = fades
    summary[run]['counts'] = layout.get('counts', {})
    # A reader at the bottom must stay there while the turn streams in below (the scrolled-up run leaves on purpose).
    events = json.loads((out / f'{run}-events.json').read_text())
    left = [e['t'] for e in events if e.get('key') == 'atBottom' and e.get('to') == '0']
    stayed = run == 'scrolled-up' or layout.get('notes', {}).get('atBottom', '1') == '1'
    summary[run]['leftBottomAtMs'] = left[:3]
    # A drop of the offset no deliberate write explains is a jerk (TranscriptTrace's jumpUp; the scrolled-up
    # run's own scroll is its one deliberate drop).
    jumps = [(e['t'], e['to']) for e in events if e.get('key') == 'jumpUp']
    summary[run]['jumps'] = jumps[:4]
    if run != 'scrolled-up' and jumps: failures.append(f'{run}: the offset jumped up {len(jumps)} times with the reader at the bottom: {jumps[:3]}')
    # The row model is sampled against a whole build as the timeline plays (TranscriptView's shadowCheck): a row it left stale.
    stale = [(e['t'], e['to']) for e in events if e.get('key') == 'rowsMismatch']
    if stale: failures.append(f'{run}: the row model differed from a whole build {len(stale)} times: {stale[:3]}')
    if not stayed: failures.append(f'{run}: the list left the bottom on its own at {left[:3]} ms and stayed off it')
    if run == 'reduced' and fades: failures.append(f'reduced: {fades} fades drawn under reduced motion')
    # The fade is judged where its rows were on screen: a list that left the bottom streamed below the fold.
    if run in ('light', 'dark') and stayed and not fades: failures.append(f'{run}: no step faded in')
    if run != 'reduced' and r.get('reduceMotion') == 1: failures.append(f'{run}: reduce motion was on')
hold = json.loads((out / 'scroll-hold.json').read_text()) if 'scrolled-up' in runs else {'skipped': True}
summary['scrolledUp'] = hold
if not hold: failures.append('scrolled-up: no scroll-hold report')
elif hold.get('skipped'): pass
else:
    moved = hold['maxOffset'] - hold['minOffset']
    if hold['seq'] <= hold['seqAtStart']: failures.append('scrolled-up: no rows arrived during the run')
    if hold['atBottom']: failures.append('scrolled-up: the reader ended at the bottom')
    if moved > 1: failures.append(f"scrolled-up: the offset moved {moved:.1f} pt ({hold['minOffset']:.1f}…{hold['maxOffset']:.1f} from {hold['startOffset']:.1f}) while rows arrived below")
summary['failures'] = failures
(out / 'transcript-report.json').write_text(json.dumps(summary, indent=1))
print('ios-sim-proof: transcript ' + json.dumps({k: v for k, v in summary.items() if k != 'failures'}))
if failures:
    for f in failures: print('ios-sim-proof: TRANSCRIPT FAIL ' + f, file=sys.stderr)
    sys.exit(5)
print('ios-sim-proof: transcript PASS (no row on screen made its state twice, reduce motion on in its run, the scrolled-up offset held)')
CHECK
}

# The tool group's glide (TC_TEST_GROUP_GLIDE): in each pose (TC_GLIDE_POSES,
# folded and unfolded on the Duo), a multi-step group on screen of
# TC_GLIDE_THREAD (default the test server's ios-groups chat; the lowest at
# the bottom, the highest up) is tapped open and shut three times through
# its own line, the reader at the bottom and then 700 pt up, each run
# recorded (glide/<pose>-<run>.mov). scripts/lib/group_glide_check.py holds
# what was drawn: heights and rows in steps and one way, the rows above
# still for a reader up, the rows under still at the bottom, the group never
# over the row under it, no jumpUp once the taps start.
glide_set() {
  local pose run container thread=${TC_GLIDE_THREAD:-Where does the gateway pick an account?} recorder failed=0
  mkdir -p "$OUT/glide"
  for pose in ${TC_GLIDE_POSES:-folded unfolded}; do
    fold "$pose"
    for run in bottom up; do
      container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
      rm -f "$container/Documents/group-glide.json" "$container/Documents/layout-events.json"
      xcrun simctl io "$TC_SIM_UDID" recordVideo --display="$LIT" --codec h264 --force "$OUT/glide/$POSE-$run.mov" >/dev/null 2>"$OUT/glide/record.err" &
      recorder=$!
      TC_SIDEBAR=hidden TC_GROUP_GLIDE=$run launch_app thread "$thread" chat
      wait_for "$container/Documents/group-glide.json" 40 || echo "ios-sim-proof: glide $POSE/$run: no report" >&2
      sleep 1
      kill -INT "$recorder" 2>/dev/null; wait "$recorder" 2>/dev/null || true
      cp "$container/Documents/group-glide.json" "$OUT/glide/$POSE-$run.json" 2>/dev/null || echo '{}' > "$OUT/glide/$POSE-$run.json"
      cp "$container/Documents/layout-events.json" "$OUT/glide/$POSE-$run.events.json" 2>/dev/null || echo '[]' > "$OUT/glide/$POSE-$run.events.json"
      python3 "$here/lib/group_glide_check.py" "$OUT/glide/$POSE-$run.json" "$OUT/glide/$POSE-$run.events.json" "$POSE/$run" || failed=1
    done
  done
  rm -f "$OUT/glide/record.err"
  [ "$failed" = 0 ] || { echo "ios-sim-proof: glide set FAIL" >&2; return 1; }
  echo "ios-sim-proof: glide set PASS; recordings in $OUT/glide/"
}

# Replies while the reader comes and goes (TC_TEST_DRAWN_ROWS, Sources/Thread/DrawnRows.swift). One launch a run, each
# on "Streaming on the phone" with a reply streaming under it:
#   replies_run <name> <bottom|up> <seconds of stream> <step>...
# A step is a word the case below knows. The app writes what it draws; drawn_rows_check.py reads it.
replies_back() { xcrun simctl launch "$TC_SIM_UDID" "$BUNDLE" >/dev/null; }
replies_shot() {
  local display=(); [ -n "$POSE" ] && display=("--display=$LIT")
  xcrun simctl io "$TC_SIM_UDID" screenshot ${display[@]+"${display[@]}"} --type png "$OUT/replies/$1$FORCED.png" >/dev/null 2>&1 || true
}
replies_landed() {
  local n
  for ((n = 0; n < $2; n += 2)); do
    python3 - "$1" <<'PY' && return 0
import json, os, sys
looks = json.load(open(sys.argv[1])) if os.path.exists(sys.argv[1]) else []
gone = max((i for i, s in enumerate(looks) if s['phase'] == 'background'), default=None)
sys.exit(0 if gone is not None and looks[-1]['end'] > looks[gone]['end'] + 1 else 1)
PY
    sleep 2
  done
  return 1
}
# What a launch had open, from the app's own events (LayoutProbe's `work.route`): each open, and how long until the split
# said its list shows and closed it. The events stay beside the pictures.
replies_opens() {
  cp "$1/layout-events.json" "$OUT/replies/$2-launch-$3.events.json" 2>/dev/null || { echo "ios-sim-proof: replies $2: launch $3 left no events" >&2; return 0; }
  python3 - "$OUT/replies/$2-launch-$3.events.json" "$2 launch $3" <<'PY' || true
import json, sys
opened = None
for e in json.load(open(sys.argv[1])):
    if e['key'] != 'work.route': continue
    root = (e['to'] or 'list > none').split(' > ', 1)[-1]
    if root != 'none':
        if opened is not None: continue
        opened = e['t']; print(f"  {sys.argv[2]}: {root.split('(')[0]} opened {opened} ms after the launch")
    elif opened is not None:
        print(f"  {sys.argv[2]}: closed again {e['t'] - opened} ms after it opened"); opened = None
if opened is None: print(f"  {sys.argv[2]}: nothing open at the end")
PY
}
replies_run() {
  local name=$1 place=$2 seconds=$3 step docs ready try since shots=0 thread="Streaming on the phone" id=ios-streaming film=""; shift 3
  # Up in the thread there must be rows to be up among: the short thread fits the screen whole.
  case "$name" in *up|often) thread="2,000 rows"; id=ios-long ;; esac
  docs=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)/Documents
  control /quiet >/dev/null
  # On a busy Mac the split can close the thread the launch opened and leave the app on Home: launch again, and never
  # walk a run whose thread is not on screen.
  [ "$place" = up ] && ready="$docs/scroll-hold.json" || ready="$docs/transcript-report.json"
  for try in 1 2 3; do
    since=$(date '+%H:%M:%S')
    rm -f "$docs/drawn-rows.json" "$docs/transcript-report.json" "$docs/scroll-hold.json" "$docs/layout-events.json"
    if [ "$place" = up ]; then TC_DRAWN_ROWS=1 TC_SCROLL_UP_RUN=1 TC_SIDEBAR=hidden launch_app thread "$thread" chat
    else TC_DRAWN_ROWS=1 TC_SIDEBAR=hidden launch_app thread "$thread" chat; fi
    if wait_for "$ready" 90; then replies_opens "$docs" "$name" "$try"; break; fi
    replies_shot "$name-unopened-$try"
    echo "ios-sim-proof: replies $name: the thread did not open at launch $try, begun $since" >&2
    replies_opens "$docs" "$name" "$try"
  done
  [ -s "$ready" ] || { REPLIES_UNWALKED="${REPLIES_UNWALKED:-} $name"; return 0; }
  sleep 2
  # TC_REPLIES_FILM=1: the run recorded whole.
  if [ "${TC_REPLIES_FILM:-}" = 1 ]; then xcrun simctl io "$TC_SIM_UDID" recordVideo ${POSE:+--display="$LIT"} --codec h264 --force "$OUT/replies/$name.mov" >/dev/null 2>&1 & film=$!; fi
  # `turns` plays whole turns (tool groups that fold by themselves, a steer, a table) in place of one long reply. So does
  # a run whose reader is up: the list does not measure a row below the screen, so one reply growing there shows nowhere.
  if [ "$name" = turns ] || [ "$name" = away ] || [ "$name" = minute-up ]; then control /scenario "{\"sessionId\":\"$id\"}" >/dev/null; else control /stream "{\"sessionId\":\"$id\",\"cps\":${TC_REPLIES_CPS:-160},\"seconds\":$seconds,\"intervalMs\":20,\"asClaude\":true}" >/dev/null; fi
  sleep 6
  for step in "$@"; do
    case "$step" in
      leave) replies_shot "$name-before"; xcrun simctl launch "$TC_SIM_UDID" com.apple.Preferences >/dev/null ;;
      back) replies_back; sleep 0.4; replies_shot "$name-back"; sleep 1; replies_shot "$name-back-1s"; sleep 1 ;;
      drop) control /drop >/dev/null ;;
      hold:*) control /hold "{\"seconds\":${step#hold:}}" >/dev/null ;;
      wait:*) sleep "${step#wait:}" ;;
      # Until what was missed has joined the reader's rows: the list's end is further off than when they left.
      landed:*) replies_landed "$docs/drawn-rows.json" "${step#landed:}" || echo "ios-sim-proof: replies $name: nothing missed landed in ${step#landed:} s" >&2 ;;
      size:*) xcrun simctl ui "$TC_SIM_UDID" content_size "${step#size:}" >/dev/null 2>&1 || true; sleep 2; shots=$((shots + 1)); replies_shot "$name-size-$shots" ;;
      fold:*) fold "${step#fold:}" live; sleep 1; shots=$((shots + 1)); replies_shot "$name-fold-$shots" ;;
      *) echo "ios-sim-proof: replies: unknown step $step" >&2; return 2 ;;
    esac
  done
  sleep 2
  replies_shot "$name-end"
  if [ -n "$film" ]; then kill -INT "$film" 2>/dev/null || echo "ios-sim-proof: replies $name: the film had ended by itself" >&2; wait "$film" 2>/dev/null || true; fi
  cp "$docs/drawn-rows.json" "$OUT/replies/$name.json" 2>/dev/null || echo '[]' > "$OUT/replies/$name.json"
  python3 "$here/lib/drawn_rows_check.py" "$OUT/replies/$name.json" "$name" "$place" || REPLIES_FAILED=1
}
replies_set() {
  [ -n "${TC_TEST_CONTROL_URL:-}" ] || { echo "ios-sim-proof: the replies set needs TC_TEST_CONTROL_URL" >&2; return 2; }
  local run
  REPLIES_FAILED=0 REPLIES_UNWALKED=""
  mkdir -p "$OUT/replies"
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "${TC_REPLIES_SIZE:-large}" >/dev/null 2>&1 || true
  for run in ${TC_REPLIES_RUNS:-short short-up often turns away ended minute minute-up host-gone keyboard text-size ${POSE:+folded turned} ${TC_REPLIES_LONG:+long}}; do
    case "$run" in
      short) replies_run short bottom 40 leave wait:5 back wait:2 leave wait:5 back wait:3 ;;
      short-up) replies_run short-up up 40 leave wait:5 back wait:4 ;;
      often) replies_run often bottom 90 leave wait:3 back leave wait:6 back leave wait:3 drop wait:3 back leave wait:12 back leave wait:3 back leave wait:3 back wait:3 ;;
      turns) replies_run turns bottom 70 leave wait:4 back wait:6 leave wait:6 back wait:12 leave wait:8 back wait:16 ;;
      # As it is in use: the host plays four turns and part of the sixth while the app is away with its link gone.
      away) replies_run away bottom 70 leave wait:2 drop wait:45 back wait:14 ;;
      # The reply ends while the app is away.
      ended) replies_run ended bottom 8 leave wait:12 back wait:4 ;;
      minute) replies_run minute bottom 100 leave wait:30 drop wait:30 back wait:5 ;;
      minute-up) replies_run minute-up up 100 leave wait:30 drop wait:27 back landed:60 wait:10 ;;
      host-gone) replies_run host-gone bottom 60 leave wait:3 hold:15 wait:8 back wait:12 ;;
      keyboard) TC_ACTION="draft:Keep the toggle in the header" replies_run keyboard bottom 40 wait:3 leave wait:5 back wait:3 ;;
      text-size) replies_run text-size bottom 45 size:accessibility-large wait:3 size:extra-small wait:3 size:large wait:3 ;;
      folded) replies_run folded bottom 60 fold:folded wait:3 fold:unfolded wait:3 fold:folded wait:2 fold:unfolded wait:2 ;;
      turned) replies_run turned bottom 60 fold:unfolded-portrait wait:3 fold:unfolded wait:3 ;;
      long) replies_run long bottom $((TC_REPLIES_LONG + 60)) leave wait:"$TC_REPLIES_LONG" back wait:8 ;;
      *) echo "ios-sim-proof: replies: unknown run $run" >&2; return 2 ;;
    esac
  done
  control /quiet >/dev/null
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null 2>&1 || true
  [ "$REPLIES_FAILED" = 0 ] || { echo "ios-sim-proof: replies set FAIL" >&2; return 1; }
  [ -z "$REPLIES_UNWALKED" ] || { echo "ios-sim-proof: replies set NOT WALKED, no verdict on:$REPLIES_UNWALKED" >&2; return 4; }
  echo "ios-sim-proof: replies set PASS; pictures in $OUT/replies/"
}

# The stream report: frames recorded (FrameRecorder's stream driver) while
# POST /stream plays a bursty turn into "Streaming on the phone" with the
# reader pinned at the bottom. Pass: no frame later than its expected
# interval plus 8 ms, the reader at the bottom on every frame, the stream's
# rows landing inside the recording.
stream_set() {
  [ -n "${TC_TEST_CONTROL_URL:-}" ] || { echo "ios-sim-proof: the stream set needs TC_TEST_CONTROL_URL" >&2; return 2; }
  appearance light
  # TC_STREAM_REDUCED=1: the same run under reduce motion, so the fade's cost reads as the difference.
  if [ "${TC_STREAM_REDUCED:-}" = 1 ]; then reduce_motion true; sleep 8; fi
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
  rm -f "$container/Documents/transcript-report.json" "$container/Documents/stream-report.json" "$container/Documents/drag-hold.json"
  # TC_STREAM_DRAG=1: a finger stands in for a slow drag up, held mid-stream; recorded as drag-hold.mov.
  local recorder=""
  TC_STREAM_RUN=1 launch_app thread "Streaming on the phone" chat
  # The recorder starts 2 s after the landing and runs 22 s; the stream (about 15 s) plays inside it.
  wait_for "$container/Documents/transcript-report.json" 60 || echo "ios-sim-proof: stream: no landing report" >&2
  sleep 2
  sysctl -n vm.loadavg > "$OUT/stream-load.txt"
  if [ "${TC_STREAM_DRAG:-}" = 1 ]; then
    xcrun simctl io "$TC_SIM_UDID" recordVideo --force "$OUT/drag-hold.mov" >/dev/null 2>&1 &
    recorder=$!
  fi
  control /stream '{}' >/dev/null
  wait_for "$container/Documents/stream-report.json" 40 || true
  if [ -n "$recorder" ]; then kill -INT "$recorder" 2>/dev/null; wait "$recorder" 2>/dev/null || true; fi
  if [ "${TC_STREAM_DRAG:-}" = 1 ]; then
    cp "$container/Documents/drag-hold.json" "$OUT/drag-hold.json" 2>/dev/null || { echo "ios-sim-proof: no drag-hold report" >&2; return 5; }
    python3 - "$OUT/drag-hold.json" <<'CHECK' || return 5
import json, sys
r = json.load(open(sys.argv[1]))
print('ios-sim-proof: drag hold ' + json.dumps(r))
failures = []
if r['pins']: failures.append(f"{r['pins']} pins ran while the finger was down")
if abs(r['max'] - r['held']) > 20 or abs(r['min'] - r['held']) > 20: failures.append(f"the offset moved from {r['held'] / 10} to {r['min'] / 10}..{r['max'] / 10} under the finger")
if r['samples'] < 100: failures.append(f"only {r['samples']} samples")
for f in failures: print('ios-sim-proof: DRAG FAIL ' + f, file=sys.stderr)
sys.exit(5 if failures else 0)
CHECK
    echo "ios-sim-proof: drag hold PASS"
  fi
  cp "$container/Documents/stream-report.json" "$OUT/stream-report.json" 2>/dev/null || { echo "ios-sim-proof: no stream report" >&2; return 5; }
  [ "${TC_STREAM_REDUCED:-}" = 1 ] && { reduce_motion false; python3 -c 'import json,sys; p=sys.argv[1]; r=json.load(open(p)); r["reduced"]=1; json.dump(r, open(p, "w"))' "$OUT/stream-report.json"; }
  cp "$container/Documents/layout-report.json" "$OUT/stream-layout.json" 2>/dev/null || echo '{}' > "$OUT/stream-layout.json"
  snap "stream-end"
  python3 - "$OUT/stream-report.json" <<'CHECK'
import json, os, sys
r = json.load(open(sys.argv[1]))
print('ios-sim-proof: stream load ' + open(sys.argv[1].replace('stream-report.json', 'stream-load.txt')).read().strip())
print('ios-sim-proof: stream ' + json.dumps({k: r[k] for k in ('frames', 'maxFramesPerSecond', 'expectedMs', 'hitches', 'worstMs', 'meanMs', 'over16Ms', 'unpinnedFrames', 'firstUnpinnedAtS', 'repinnedAtS', 'seqStart', 'seqEnd', 'hitchAtS')}))
failures = []
if r['seqEnd'] <= r['seqStart']: failures.append('no streamed rows landed inside the recording')
layout = json.load(open(sys.argv[1].replace('stream-report.json', 'stream-layout.json')))
fades = layout.get('counts', {}).get('streamFadeYoung', 0)
print(f'ios-sim-proof: stream faded draws {fades}')
reduced = r.get('reduced', 0)
if not fades and not reduced: failures.append('no step of the streamed answer faded in')
if fades and reduced: failures.append(f'{fades} faded draws under reduced motion')
if r['frames'] < r['seconds'] * 50: failures.append(f"only {r['frames']} frames in {r['seconds']:.1f} s")
# A finger held on the list while rows land below takes the reader off the bottom: the drag run's own check holds it.
if r['unpinnedFrames'] and os.environ.get('TC_STREAM_DRAG') != '1': failures.append(f"the reader left the bottom on {r['unpinnedFrames']} frames")
if r['hitches'] or r['worstMs'] > r['expectedMs'] + 8: failures.append(f"{r['hitches']} frames later than {r['expectedMs']:.1f} + 8 ms, worst {r['worstMs']:.1f} ms")
for f in failures: print('ios-sim-proof: STREAM FAIL ' + f, file=sys.stderr)
sys.exit(5 if failures else 0)
CHECK
  echo "ios-sim-proof: stream PASS"
}

# Inline spans streamed slowly (POST /stream with markup): shots mid-stream,
# where a span is open, show no raw marks (MarkdownClose).
markup_set() {
  [ -n "${TC_TEST_CONTROL_URL:-}" ] || { echo "ios-sim-proof: the markup set needs TC_TEST_CONTROL_URL" >&2; return 2; }
  appearance light
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
  rm -f "$container/Documents/transcript-report.json"
  launch_app thread "Streaming on the phone" chat
  wait_for "$container/Documents/transcript-report.json" 60 || echo "ios-sim-proof: markup: no landing report" >&2
  sleep 2
  control /stream '{"markup":true,"cps":30,"seconds":12}' >/dev/null
  sleep 2
  for i in 1 2 3 4 5 6; do snap "markup-$i"; sleep 0.6; done
}

# The performance proof: one launch a run, each waited for by its report.
#   perf_run <run> <thread part> [segment]
perf_run() {
  local name=$1 thread=$2 segment=${3:-}
  rm -rf "$container/Documents/perf"
  sysctl -n vm.loadavg > "$OUT/perf/$name.load.txt"
  TC_PERF_RUN=$name launch_app thread "$thread" "$segment"
  wait_for "$container/Documents/perf/$name.landed.json" "${TC_PERF_LAND_WAIT:-120}" || echo "ios-sim-proof: perf $name: the thread did not land" >&2
  wait_for "$container/Documents/perf/$name.json" "${TC_PERF_WAIT:-300}" || true
  if [ -f "$container/Documents/perf/$name.json" ]; then
    cp "$container/Documents/perf/$name.json" "$OUT/perf/$name.json"
    python3 - "$OUT/perf/$name.json" "$OUT/perf/$name.load.txt" <<'LINE'
import json, sys
r = json.load(open(sys.argv[1]))
load = open(sys.argv[2]).read().strip()
if r.get('note'):
    print(f"ios-sim-proof: perf {r['run']}: {r['note']} (load {load})")
else:
    print(f"ios-sim-proof: perf {r['run']}: {r['frames']['count']} frames, {r['late']} late, CPU p95 {r['cpuMs']['p95']} ms an interval, {r['cpuMsPerS']} ms a second, batch p95 {r['batchCpuMs']['p95']} ms, key p95 {r['keyCpuMs']['p95']} ms, {r['rowsHeld']} rows (load {load})")
LINE
  else
    echo "ios-sim-proof: perf $name: no report" >&2
  fi
  xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  # The run's load and stream outlive it on the host (a 40 s load under 15 s of typing): stop them before the next run.
  curl -s -m 5 -X POST "$TC_TEST_CONTROL_URL/quiet" >/dev/null 2>&1 || true
}
perf_set() {
  [ -n "${TC_TEST_CONTROL_URL:-}" ] || { echo "ios-sim-proof: the perf set needs TC_TEST_CONTROL_URL" >&2; return 2; }
  appearance light
  mkdir -p "$OUT/perf"
  local container run
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
  for run in ${TC_PERF_RUNS:-scale-short scale-build follow scroll-idle scroll-busy type-idle type-busy rest master}; do
    case "$run" in
      scale-short) perf_run "$run" "Perf short" chat ;;
      scale-build|follow|scroll-idle|scroll-busy) perf_run "$run" "Perf build" chat ;;
      type-idle|type-busy) perf_run "$run" "Perf chat" ;;
      rest) perf_run "$run" "Perf rest" ;;
      master) perf_run "$run" "Perf master" chat ;;
      *) echo "ios-sim-proof: unknown perf run $run" >&2; return 2 ;;
    esac
  done
  # shellcheck disable=SC2086
  python3 "$here/lib/ios_perf_check.py" --cores "$(sysctl -n hw.ncpu)" "$OUT/perf" ${TC_PERF_BASELINE:+--baseline $TC_PERF_BASELINE}
}

# The Work performance proof: each split of a run is a cold launch the app measures itself.
#   work_perf_launch <run> <split> [route]
# `fill` waits for the app's <run>.filled.json (what a measured launch waits for is in the caches; its note
# says what never came); a measured split waits for the split in <run>.json, which every measured launch adds to.
# Today's LifeOS part reads the fixtures (TC_LIFE_FIXTURES=1), as the work set's m1 does.
work_perf_launch() {
  local run=$1 split=$2 route=${3:-} docs="$container/Documents/work-perf" i=0
  xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
  rm -f "$docs/$run.filled.json"
  TC_LIFE_FIXTURES=1 TC_WORK_PERF_RUN=$run TC_WORK_PERF_SPLIT=$split launch_app "$route"
  if [ "$split" = fill ]; then
    if wait_for "$docs/$run.filled.json" "${TC_PERF_WAIT:-90}"; then
      grep -q '"live":true' "$docs/$run.filled.json" || echo "ios-sim-proof: work-perf $run: the fill launch $(cat "$docs/$run.filled.json")" >&2
    else
      echo "ios-sim-proof: work-perf $run: the fill launch wrote nothing" >&2
    fi
  else
    until python3 -c 'import json, sys; sys.exit(0 if sys.argv[2] in json.load(open(sys.argv[1])).get("splits", {}) else 1)' "$docs/$run.json" "$split" 2>/dev/null; do
      i=$((i + 1))
      [ "$i" -gt $(( ${TC_PERF_WAIT:-90} * 2 )) ] && { echo "ios-sim-proof: work-perf $run $split: no report" >&2; break; }
      sleep 0.5
    done
  fi
  xcrun simctl terminate "$TC_SIM_UDID" "$BUNDLE" >/dev/null 2>&1 || true
}
# The WebKit processes of this simulator, by pid, once a second until killed: their resident megabytes summed per
# sample, the peak written to <file> as {"samples":N,"peakMB":X,"pids":[...]} (rss: ps cannot read another process's
# footprint; Instruments on the phone is the figure that counts).
work_perf_webkit() {
  local file=$1 peak=0 samples=0 pids="" launchd
  trap 'printf "{\"samples\":%s,\"peakMB\":%s,\"pids\":[%s]}\n" "$samples" "$peak" "$(echo "$pids" | tr " " "\n" | sort -u | grep . | paste -sd, -)" > "$file"; exit 0' TERM
  while :; do
    launchd=$(pgrep -f "launchd_sim.*$TC_SIM_UDID" | head -1)
    if [ -n "$launchd" ]; then
      local now
      now=$(ps -A -o pid=,ppid=,rss=,command= | awk -v p="$launchd" '$2 == p && /com\.apple\.WebKit\./ { kb += $3; printf "%s ", $1 > "/dev/stderr" } END { printf "%.1f", kb / 1024 }' 2>"$file.pids")
      pids="$pids $(cat "$file.pids" 2>/dev/null)"
      samples=$((samples + 1))
      peak=$(python3 -c 'import sys; print(max(float(sys.argv[1]), float(sys.argv[2])))' "$peak" "${now:-0}")
    fi
    sleep 1
  done
}
work_perf_set() {
  appearance light
  mkdir -p "$OUT/work-perf"
  local container run
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data)
  rm -rf "$container/Documents/work-perf"
  for run in ${TC_WORK_PERF_RUNS:-launch-today rest-today list-idle list-busy editor}; do
    case "$run" in
      launch-today)
        # Each measured launch comes back onto the screen the launch before it left: Today (the fill's route),
        # so the empty one too is a cold launch onto Today, its caches dropped.
        work_perf_launch "$run" fill today
        work_perf_launch "$run" empty
        work_perf_launch "$run" fill today
        work_perf_launch "$run" cached
        # Last: the restored launch leaves a workspace open for whatever runs next.
        work_perf_launch "$run" fill workspace
        work_perf_launch "$run" restored
        ;;
      rest-today)
        work_perf_launch "$run" fill today
        work_perf_launch "$run" rest
        ;;
      list-idle|list-busy)
        # The app's own 1,000-row fixture list over Home (WorkListCheck); list-busy plays the server's /load through
        # its still seconds.
        work_perf_launch "$run" list
        ;;
      editor)
        # The seeded document open over the reader route (ios-work-perf-seeds.ts); the WebKit processes sampled
        # beside the app's own figures.
        work_perf_webkit "$OUT/work-perf/editor-webkit.json" &
        local sampler=$!
        TC_TEST_THREAD="Perf editor" TC_ITEM="Perf poster" work_perf_launch "$run" open reader
        kill "$sampler" 2>/dev/null; wait "$sampler" 2>/dev/null
        ;;
      *) echo "ios-sim-proof: unknown work-perf run $run" >&2; return 2 ;;
    esac
    cp "$container/Documents/work-perf/$run.json" "$OUT/work-perf/$run.json" 2>/dev/null || echo "ios-sim-proof: work-perf $run: no report" >&2
  done
  python3 "$here/lib/ios_work_perf_check.py" "$OUT/work-perf"
}

# Live video (docs/agents/live-video.md): the seeded Work thread's browser item plays the box engine's recorded
# stream from the test server (POST /video, scripts/lib/videoLoopFeed.ts), then full screen, then Home's Computers
# row and its list, then the list's full screen watching (Take Over and Stop) and driving (TC_TEST_OPEN=live-drive
# takes over, taps the middle and types "Hi"; Hand Back, Paste and the keyboard), in both appearances. The app's
# probe says how many frames it showed and every phase its stream went through: the frames must grow between two
# reads and no phase may be over or refused; the test server says the viewer's acks reached the feed, and that his
# taps and keys came down the drive stream. Report: $OUT/video-report.txt.
video_report() {
  local name=$1 container
  container=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  mkdir -p "$OUT/layout"
  [ -n "$container" ] && cp "$container/Documents/layout-report.json" "$OUT/layout/$name.json" 2>/dev/null || true
  [ -n "$container" ] && cp "$container/Documents/layout-events.json" "$OUT/layout/$name.events.json" 2>/dev/null || true
}
video_set() {
  local thread="Arena check-in"
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  for mode in light dark; do
    appearance "$mode"
    ( TC_ITEM=browser shot "v1-browser-live-$mode" thread "$thread" item "" 14 )
    video_report "v1-$mode-a"
    sleep 3
    video_report "v1-$mode-b"
    ( TC_ITEM=browser shot "v2-full-screen-$mode" thread "$thread" item live-full 16 )
    video_report "v2-$mode"
    ( shot "v3-work-list-$mode" work "" "" "" 10 )
    video_report "v3-$mode"
    ( shot "v4-computers-$mode" computers "" "" "" 14 )
    video_report "v4-$mode"
    ( shot "v5-computers-full-$mode" computers "" "" live-full 16 )
    video_report "v5-$mode"
    ( shot "v6-driving-$mode" computers "" "" live-drive 22 )
    video_report "v6-$mode"
    # the page back to the agent, so the next appearance starts where this one did
    curl -s -X POST -d '{"driver":"agent"}' "${TC_TEST_CONTROL_URL:-http://127.0.0.1:1}/video/driver" >/dev/null || true
  done
  local feed
  feed=$(curl -s "${TC_TEST_CONTROL_URL:-http://127.0.0.1:1}/video" || echo '{}')
  python3 - "$OUT" "$feed" <<'PY'
import json, os, sys
out, feed = sys.argv[1], json.loads(sys.argv[2] or '{}')
lines, failed = [], False
def report(name):
    try:
        return json.load(open(os.path.join(out, 'layout', name + '.json')))
    except Exception:
        return {}
def phases(name):
    try:
        text = open(os.path.join(out, 'layout', name + '.events.json')).read()
    except Exception:
        return []
    return [p for p in ('over-stopped', 'over-picture', 'over-kept', 'over-permission', 'refused') if '"' + p + '"' in text]
for mode in ('light', 'dark'):
    a = int((report('v1-%s-a' % mode).get('notes') or {}).get('videoFrames', '0') or 0)
    b = int((report('v1-%s-b' % mode).get('notes') or {}).get('videoFrames', '0') or 0)
    ok = b > a > 0
    failed |= not ok
    lines.append('%s browser item %s: frames shown %d, then %d three seconds later' % ('PASS' if ok else 'FAIL', mode, a, b))
    full = int((report('v2-%s' % mode).get('notes') or {}).get('videoFrames', '0') or 0)
    ok = full > 0
    failed |= not ok
    lines.append('%s full screen %s: %d frames shown' % ('PASS' if ok else 'FAIL', mode, full))
    tiles = int((report('v4-%s' % mode).get('notes') or {}).get('computerTiles', '0') or 0)
    ok = tiles >= 1
    failed |= not ok
    lines.append('%s computers list %s: %d tile(s)' % ('PASS' if ok else 'FAIL', mode, tiles))
    full = int((report('v5-%s' % mode).get('notes') or {}).get('videoFrames', '0') or 0)
    ok = full > 0
    failed |= not ok
    lines.append('%s computers full screen %s: %d frames shown' % ('PASS' if ok else 'FAIL', mode, full))
    notes = report('v6-%s' % mode).get('notes') or {}
    ok = notes.get('videoDriving') == '1' and int(notes.get('videoFrames', '0') or 0) > 0
    failed |= not ok
    lines.append('%s driving %s: driving %s, %s frames shown' % ('PASS' if ok else 'FAIL', mode, notes.get('videoDriving'), notes.get('videoFrames')))
    for name in ('v1-%s-b' % mode, 'v2-%s' % mode, 'v4-%s' % mode, 'v5-%s' % mode, 'v6-%s' % mode):
        bad = phases(name)
        failed |= bool(bad)
        lines.append('%s %s: the stream %s' % ('FAIL' if bad else 'PASS', name, 'went ' + ', '.join(bad) if bad else 'never closed'))
ok = feed.get('acks', 0) > 0 and feed.get('sent', 0) > 0
failed |= not ok
lines.append('%s the test server: %s frames sent, %s acked, %s streams opened, %s open now' % ('PASS' if ok else 'FAIL', feed.get('sent'), feed.get('acks'), feed.get('opened'), feed.get('open')))
# each driving shot sends a click (move, down, up) and "Hi" (Shift down, H down, H up, Shift up, i down, i up): 9 records
ok = feed.get('inputs', 0) >= 18
failed |= not ok
lines.append('%s his input on the drive streams: %s records' % ('PASS' if ok else 'FAIL', feed.get('inputs')))
open(os.path.join(out, 'video-report.txt'), 'w').write('\n'.join(lines) + '\n')
print('\n'.join(lines))
sys.exit(1 if failed else 0)
PY
}

# The digest set: each step of the host's side is scripts/lib/ios-digest-seed.ts, run between shots.
digest_seed() { bun "$here/lib/ios-digest-seed.ts" "$1"; }
# A notice as the host sends it (src/main/server/remote/apnsPayload.ts): `digest`, or an interrupt `held`, `thread`, `none`.
digest_payload() {
  python3 - "$TC_DIGEST_STATE" "$1" <<'PY'
import json, sys, time
state, kind = json.load(open(sys.argv[1])), sys.argv[2]
tc = {"hostId": "local", "environmentId": state["environmentId"], "seq": 0, "ts": int(time.time() * 1000)}
if kind == "digest":
    aps = {"alert": {"title": "Work", "body": "Digest: 3 things in Cosmic and Purdue"}, "thread-id": "tc.work", "interruption-level": "active"}
    tc.update({"event": "finished", "kind": "finished", "work": {"key": "digest:" + state["day"], "digest": state["day"]}})
else:
    aps = {"alert": {"title": "Purdue", "body": "Not sent: Send to Dana Reyes: Re: budget"}, "sound": "default", "thread-id": "tc.work", "interruption-level": "time-sensitive"}
    work = {"key": "now", "tell": "unsent:host:" + state["held"]}
    if kind == "held":
        work["open"] = {"held": {"at": "host", "id": state["held"]}, "thread": state["thread"]}
    elif kind == "thread":
        work["open"] = {"thread": state["thread"]}
    tc.update({"event": "needs_you", "kind": "waiting", "work": work})
print(json.dumps({"aps": aps, "tc": tc}, separators=(",", ":")))
PY
}
# One notice tapped: its payload and the layout report after it kept beside the shot.
digest_push() {
  local name=$1 kind=$2 docs
  mkdir -p "$OUT/payloads"
  digest_payload "$kind" > "$OUT/payloads/$name.json"
  TC_PAYLOAD=$(cat "$OUT/payloads/$name.json") shot "$name" payload "" "" "" 14
  docs=$(xcrun simctl get_app_container "$TC_SIM_UDID" "$BUNDLE" data 2>/dev/null || true)
  [ -n "$docs" ] && cp "$docs/Documents/layout-report.json" "$OUT/payloads/$name.layout.json" 2>/dev/null || true
}
digest_set() {
  [ -n "${TC_DIGEST_STATE:-}" ] || { echo "ios-sim-proof: the digest set runs from scripts/ios-sim-proof-local.ts" >&2; exit 2; }
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  digest_seed on
  for mode in light dark; do
    appearance "$mode"
    shot "digest-empty-$mode" digest
  done
  digest_seed seed
  digest_seed day
  digest_seed since
  for mode in light dark; do
    appearance "$mode"
    shot "work-list-$mode" work "" "" "" 12
    shot "digest-list-$mode" digest
    shot "digest-settings-$mode" work-settings
    digest_push "push-digest-$mode" digest
    digest_push "push-interrupt-held-$mode" held
    digest_push "push-interrupt-thread-$mode" thread
    digest_push "push-interrupt-none-$mode" none
  done
  appearance light
}

# The kit's gallery, page by page (see the header): both themes, then the largest text size.
LOOK_PAGES="system buttons rows marks waits icons icons-2"
look_set() {
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
  for mode in light dark; do
    appearance "$mode"
    for page in $LOOK_PAGES; do
      shot "look-$page-$mode" look "" "$page"
    done
  done
  appearance light
  xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null
  for page in system buttons rows marks waits; do
    shot "look-$page-a11y" look "" "$page"
  done
  xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null
}

# The pad set (TC_PROOF_SET=pad under TC_PAD): the rows and the cycles are scripts/lib/ios-pad-set.sh's; these are
# the three helpers it asks of the proof. A failed shot or check fails the set after every shot is taken.
pad_textsize() {
  case "$1" in
    a11y) xcrun simctl ui "$TC_SIM_UDID" content_size "$A11Y_SIZE" >/dev/null 2>&1 || true ;;
    *) xcrun simctl ui "$TC_SIM_UDID" content_size large >/dev/null 2>&1 || true ;;
  esac
}
# A press in the running app with no touch: one word (`panel`, `sidebar`) in Documents/pad-command, which the
# DEBUG build reads and removes while TC_TEST_COMMANDS is set (Thread/TestHooks.swift).
pad_press() {
  local docs
  docs=$(pad_container) || return 1
  [ -n "$docs" ] || return 1
  printf '%s' "$1" > "$docs/Documents/pad-command"
}
# The seeds a row asks of the test server before its launch (TC_PAD_INBOX=healthy|faults): the server keeps them.
# Each row starts from the first time's panel toggle (on) and no remembered section, so a row that shut the panel
# or chose a section says nothing about the next.
pad_shot() {
  [ -z "${TC_PAD_INBOX:-}" ] || control /pad "{\"inbox\":\"$TC_PAD_INBOX\"}" >/dev/null
  # A row that waits on a note of the app (TC_TEST_BESIDE, TC_PAD_WAIT) is pad_launch_wait's: stop, clear, reset,
  # launch, wait, once more, the shot taken as evidence either way, a failed wait a failed row (scripts/lib/ios-pad-set.sh).
  # 3 is a row with nothing to wait for here (its layout is not one this size holds), and shoots as any other.
  local rc=0
  pad_launch_wait launch_app snap "$@" || rc=$?
  case "$rc" in
    3) pad_reset_prefs; shot "$@" ;;
    *) return "$rc" ;;
  esac
}
pad_set() {
  local failed=0
  pad_skipped_line
  pad_shots pad_shot appearance pad_textsize || failed=1
  if pad_cycle_runs cycle-turn; then pad_turn_cycle launch_app snap control || failed=1; fi
  if pad_cycle_runs cycle-panel; then pad_panel_cycle launch_app snap control pad_press || failed=1; fi
  pad_verdict || failed=1
  return $failed
}

case "$SET" in
  pad) pad_set ;;
  look) look_set ;;
  video) video_set ;;
  digest) digest_set ;;
  duo) duo_set ;;
  perf) perf_set ;;
  work-perf) work_perf_set ;;
  f4) f4_set ;;
  settings) settings_set ;;
  diff) diff_set ;;
  page) page_set ;;
  host-extras) host_extras_set ;;
  f4-ui) f4_ui_set ;;
  shell) shell_set; host_gone_set ;;
  threads) threads_set ;;
  scroll) scroll_set ;;
  transcript) transcript_set ;;
  stream) stream_set ;;
  glide) glide_set ;;
  replies) replies_set ;;
  box) box_set ;;
  actions) actions_set ;;
  catalog) catalog_set ;;
  computer) computer_set ;;
  box-actions) box_actions_set ;;
  push) push_set ;;
  features) features_set ;;
  master) master_set ;;
  orders) orders_set ;;
  board) board_set ;;
  masters) masters_set ;;
  send) send_set ;;
  looks) looks_set ;;
  retarget) retarget_set ;;
  markup) markup_set ;;
  glass) glass_set ;;
  return) return_set ;;
  keys) keys_set ;;
  files-anywhere) files_anywhere_set ;;
  nav) nav_set ;;
  work) work_set ;;
  all) shell_set; threads_set; scroll_set; actions_set; computer_set; push_set; host_gone_set ;;
  *) echo "ios-sim-proof: unknown TC_PROOF_SET $SET" >&2; exit 2 ;;
esac

# Any other set shot under the iPad axis: its reports are held to the size's rules too (the pad set's own verdict
# reads its expectations as well).
if [ -n "$PAD" ] && [ "$SET" != pad ] && [ "$SET" != keys ]; then
  python3 "$here/lib/pad_check.py" "$PAD" "$OUT/$PAD_SHOTS" | tee "$OUT/$PAD_SHOTS/pad-check.txt"
  [ "${PIPESTATUS[0]}" = 0 ] || { echo "ios-sim-proof: the pad check failed for $SET" >&2; exit 1; }
fi
echo "ios-sim-proof: screenshots in $OUT/shots"
ls "$OUT/shots"
