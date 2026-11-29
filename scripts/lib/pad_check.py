"""The iPad proof's check (the pad axis of scripts/ios-sim-proof.sh, TC_PAD): every layout report of one size held
to the plan "The iPad gets a layout of its own" and to the pure rules of
ios/TempCodeClient/Sources/TempCodeClient/Shell/DeskFrame.swift, whose arithmetic it mirrors line for line.

    python3 scripts/lib/pad_check.py <size> <folder> [--expect <file>]
    python3 scripts/lib/pad_check.py --cycle <folder> <prefix> [--draft <chars>]
    python3 scripts/lib/pad_check.py --explain        the notes contract below, for the Swift side
    python3 scripts/lib/pad_check.py --lengths        the lengths this file uses, as JSON (the parity test)

<size> is a TC_PAD value: 13l 13p 11l 11p minil minip. <folder> holds `<shot>.json`, one layout report a launch
(`Documents/layout-report.json` as ios-pad-set.sh's `pad_copy_report` copied it), or holds a `layout/` folder of
them. `--expect` is the set's expectation file (ios-pad-set.sh `pad_expect_file`): one line a shot,
`<shot><TAB><key>=<value> …`; every shot it names must have a report. One line a shot, PASS or one line a failure
(`PAD FAIL <shot> <note>: <got> want <want>`); exit 1 on any failure, 2 on a bad call or no report at all.

`--cycle` holds a live cycle's stops (`<prefix>-1.json`, `<prefix>-2.json`, …, ios-pad-set.sh's
`pad_turn_cycle` and `pad_panel_cycle`) to what must come through it: the route, the draft's length, the open
sheet, his chosen sidebar, his panel toggle, the reader's row, and no row made twice.

THE NOTES CONTRACT. Each is a flat string in the report's `notes`, written through `LayoutProbe.note` (inside
#if DEBUG) by the view that knows it. Lengths are points, whole or to a half; booleans are "1" or "0".

  frame              stack|split|desk   ShellFrame for the root's own width       RootView
  framed             1|0                the root is framed by TC_TEST_WINDOW       RootView
  framed.size        <w>x<h>            the framed root's size (framed shots)      RootView
  tabs               system|foot        where the tabs are drawn (TabChrome)       RootView
  tabs.band          <pt>               the top safe-area inset the detail column's navigation controller
                                        reserves above its bar: 0 when no band is left (54 under the system's
                                        pill). Not the bar's top: with the band gone the bar still draws its own
                                        10 pt below the column's top (the spike's section 1)    the column's root (the detail's)
  content.top.<col>  <pt>               the first content a person sees, in the window: the highest row on screen,
                                        no lower than the scroll view's top plus its safe area, no higher
                                        than its visible top; absent where nothing in the column scrolls (an
                                        empty detail)                              each column's root
  strip.bottom       <pt>               a project's strip of threads, a row of its own under the detail's bar:
                                        its foot in the window; 0 once it is gone  ProjectShell
  segments.bottom    <pt>               the pager's segment bar (Board, Chat, …) under the strip: its foot in the
                                        window; 0 once it is gone                  ThreadScreen
  chrome.bottom      <pt>               the lowest foot of every row of chrome on screen under the detail's bar
                                        (the strip, the segment bar, an agent's identity row, a reader's review
                                        row: each through `padRowFoot`, which also keeps its own key); absent
                                        once none is on screen. The detail's content starts at the lowest of the
                                        bar and these, from 8 pt above (a row's clear padding over the page) to
                                        16 pt below (a list's first row's own gap)  padRowFoot (LayoutProbe)
  bar.bottom.<col>   <pt>               that column's navigation bar's bottom      each column's root
                                        (<col>: sidebar, detail, panel; Search and the Inbox's own split too)
  sidebar.wanted     1|0                DeskSides.list: what the tab's sidebar asks
                                        before the desk has its say                ShellSplit / ShellNavigator
  sidebar.shown      1|0                the list is on screen                      ShellSplit
  sidebar.width      <pt>               its column's width (exists today)          ShellSplit
  sidebar.over       1|0                it lies over the thread (a guest, over)    ShellSplit
  sidebar.guest      1|0                DeskSides.guest                            ShellSplit
  guest.place        over|docked        DeskSides.GuestPlace (docked, the spike's choice, when absent) ShellSplit
  panel.wanted       1|0                DeskSides.panel: his toggle for the window ThreadPanel
  panel.offered      1|0                DeskSides.offered: the screen has a panel  ThreadPanel
  panel.shown        1|0                the panel's column is on screen            ThreadPanel
  panel.width        <pt>               its width                                  ThreadPanel
  panel.section      agents|results|changes|notes|none                             ThreadPanel
  detail.width       <pt>               the detail column's width, between the sides ShellSplit
  measure.kind       chat|page|document|mail|column  the screen's PageMeasure      .pageMeasure(_:)
  measure.left       <pt>               the rows' real leading edge, in the detail's space   .pageMeasure(_:)
  measure.right      <pt>               the rows' real trailing edge, in the detail's space  .pageMeasure(_:)
  dock.left          <pt>               the dock's box's leading edge, detail's space        tcBottomBar
  dock.right         <pt>               its trailing edge                                    tcBottomBar
  beside             none|pending|diff|file  the pane beside the chat (pending: asked for, not yet drawn)                   ThreadScreen
  beside.width       <pt>               the pane's width                           ThreadScreen
  chat.width         <pt>               the chat's width beside it                 ThreadScreen
  reader.width       <pt>               a reader's own width before its paper cap  ReaderFrame
  companion          beside|none        the reader's companion stands beside it: beside only in the desk, at 900
                                        of the reader's own width or more, with companion.offered 1 and
                                        panel.wanted 1; none otherwise             ReaderFrame
  companion.offered  1|0                the file has something to stand beside it (comments, notes, tasks)
                                                                                   ReaderFrame
  sheet              none|<name>        the sheet up (the live cycles)             RootView / ThreadScreen
  (existing, read by the cycles: draftChars, topRow, atBottom, sidebar.chosen; and rowInits.violations)

Why `measure.kind` and not `measure`: the probe already writes `measure`, the transcript's measured width as a
number, and scripts/lib/duo_pose_check.py reads it as one.

A report with no `frame` note fails: the probe did not run, and a check that judges nothing must never pass.
Python 3.9, stdlib only (the Mac's /usr/bin/python3).
"""
import json
import math
import os
import sys

# ---- The lengths. Each mirrors a Swift constant; scripts/ios-pad-check.test.ts reads both and fails on a drift.
DESK_WIDTH = 1000       # Desk.width
SIDEBAR = 320           # Desk.sidebar
PANEL = 320             # Desk.panel
THREAD = 480            # Desk.thread
BOTH_SIDES = SIDEBAR + THREAD + PANEL  # Desk.bothSides
TWO_PANE = 800          # Desk.twoPane
CHAT_BESIDE = 420       # Desk.chatBeside
COMPANION = 900         # Desk.companion
MIN_HERO = 320          # ThreadPose.minHero: the pane beside the chat never under it
MIN_CHAT = 360          # ThreadPose.minChat: the chat never under it
EDGE = 16               # PageMeasure.edge
CAPS = {'chat': 768, 'page': 720, 'document': 640, 'mail': 680, 'column': None}  # PageMeasure.cap
TOL = 1                 # within a point
# The first content against the lowest row of chrome above it, as a person sees it: a chrome row's own clear bottom
# padding may lie over the page's first pixels (the segment bar's), and a list's first row keeps its own top gap. A
# band (the system's pill keeps 54) is far past either.
CONTENT_ABOVE = 8
CONTENT_BELOW = 16
BEFORE_PAIRING = '00-pairing'  # ios-sim-proof.sh's first launch, shot before the pairing link is taken

# TC_PAD: the window's points, and the other orientation of the same simulator (the turn cycle).
SIZES = {
    '13l': (1376, 1032), '13p': (1032, 1376),
    '11l': (1210, 834), '11p': (834, 1210),
    'minil': (1133, 744), 'minip': (744, 1133),
}
PARTNER = {'13l': '13p', '13p': '13l', '11l': '11p', '11p': '11l', 'minil': 'minip', 'minip': 'minil'}

FRAMES = ('stack', 'split', 'desk')
KINDS = tuple(CAPS)
SECTIONS = ('agents', 'results', 'changes', 'notes', 'none')


# ---- The Swift rules, mirrored.

def shell_frame(h_size, width):
    """ShellFrame.of(pose:width:) over ShellPose.of(horizontal:vertical:size:): a compact (or unknown) width is a
    stack; a regular one is a split, a desk from Desk.width."""
    if h_size != 'regular':
        return 'stack'
    return 'desk' if width >= DESK_WIDTH else 'split'


def tab_chrome(h_size, v_size, idiom):
    """TabChrome.of(horizontal:vertical:systemBar:): the foot where both classes are regular and the system floats
    its bar at the top, which only the device says (the pad idiom's pill; a phone's and the Duo's bar is at the
    bottom)."""
    system_bar = 'top' if idiom == 'pad' else 'bottom'
    return 'foot' if h_size == 'regular' and v_size == 'regular' and system_bar == 'top' else 'system'


def desk_sides(lst, panel, offered, guest, width, place):
    """DeskSides.shown: room for both from Desk.bothSides; under it the panel, when wanted, is what stays and the
    list is a guest that lies over the thread or docks in the panel's place."""
    room = width >= BOTH_SIDES                      # roomForBoth
    wanted = panel and offered                      # panelWanted
    is_guest = (not room) and wanted                # listIsGuest
    sidebar = guest if is_guest else lst
    over = sidebar and is_guest and place == 'over'
    panel_shown = wanted and not (sidebar and is_guest and place == 'docked')
    taken = (SIDEBAR if sidebar and not over else 0) + (PANEL if panel_shown else 0)
    return {'room': room, 'is_guest': is_guest, 'sidebar': sidebar, 'over': over, 'panel': panel_shown,
            'detail': max(0, width - taken)}


def measure_holds(kind, frame):
    """PageMeasure.holds(in:): a chat and a document at every width; a page and a mail in the desk alone."""
    if kind in ('chat', 'document'):
        return True
    if kind in ('page', 'mail'):
        return frame == 'desk'
    return False


def side_inset(kind, width, frame):
    """PageMeasure.sideInset(width:frame:)."""
    cap = CAPS.get(kind)
    if cap is None or not measure_holds(kind, frame):
        return EDGE
    return max(EDGE, (width - cap) / 2)


def column_frame(kind, width, frame):
    """PageMeasure.columnFrame(width:frame:): what a dock spans."""
    cap = CAPS.get(kind)
    if cap is None or not measure_holds(kind, frame):
        return width
    return min(width, cap + 2 * EDGE)


def beside_columns(body, hairline):
    """ThreadPose.besideColumns(width:hairline:): the chat the body less the pane's floor and the hairline, at most
    Desk.chatBeside, floored to a point; None when that chat is under ThreadPose.minChat (the diff pushes, the file
    pages). The pane is the rest."""
    chat = math.floor(min(CHAT_BESIDE, body - hairline - MIN_HERO))
    if chat < MIN_CHAT:
        return None
    return body - hairline - chat, chat


def beside_fits(frame, window, panel_shown):
    """ThreadPose.besideFits(frame:window:panelShown:): the desk, and the window less a standing panel holds two
    panes (Desk.twoPane); asked of the window, never of the body now, so it cannot turn on the room it makes."""
    return frame == 'desk' and window - (PANEL if panel_shown else 0) >= TWO_PANE


# ---- Reading a report.

class Shot:
    def __init__(self, name, report, size, expect):
        self.name, self.r, self.size, self.expect = name, report, size, expect
        self.notes = report.get('notes') or {}
        self.problems = []

    def fail(self, note, got, want):
        self.problems.append(f'PAD FAIL {self.name} {note}: {got} want {want}')

    def text(self, key):
        return self.notes.get(key)

    def num(self, key, need=True):
        v = self.notes.get(key)
        if v is None:
            if need:
                self.fail(key, 'no note', 'a length')
            return None
        try:
            return float(v)
        except ValueError:
            self.fail(key, repr(v), 'a length')
            return None

    def flag(self, key, need=True):
        v = self.notes.get(key)
        if v in ('1', 'true'):
            return True
        if v in ('0', 'false'):
            return False
        if need or v is not None:
            self.fail(key, 'no note' if v is None else repr(v), '1 or 0')
        return None

    def near(self, key, got, want):
        if got is not None and abs(got - want) > TOL:
            self.fail(key, fmt(got), fmt(want))


def fmt(x):
    return f'{x:g}' if isinstance(x, float) else str(x)


def check_shot(s):
    """Every rule for one report; the problems land on `s`."""
    n, r, e = s.notes, s.r, s.expect
    # The probe ran: a report with no frame note judges nothing.
    if 'frame' not in n:
        s.fail('frame', 'no note', 'the probe to run (a report with no frame note judges nothing)')
        return
    # The window: the size's own (or its partner's, at a turn's far stop); a framed root inside it.
    size = PARTNER[s.size] if e.get('turned') == '1' else s.size
    w, h = SIZES[size]
    win = r.get('window') or {}
    if (win.get('w'), win.get('h')) != (w, h):
        s.fail('window', f"{win.get('w')}x{win.get('h')}", f'{w}x{h} ({size})')
        return
    framed = s.flag('framed', need=False) or False
    if framed != s.name.startswith('framed-'):
        s.fail('framed', '1' if framed else '0 or no note', '1 on a framed- shot alone')
    width, height = w, h
    if framed:
        fs = s.text('framed.size') or ''
        try:
            width, height = (int(p) for p in fs.split('x'))
        except ValueError:
            s.fail('framed.size', repr(fs), '<w>x<h>')
            return
        if width > w or height > h:
            s.fail('framed.size', fs, f'inside the {w}x{h} window')
        if e.get('framed') and e['framed'] != fs:
            s.fail('framed.size', fs, e['framed'])
    elif (r.get('hSize'), r.get('vSize')) != ('regular', 'regular'):
        # A whole-screen iPad is regular both ways in either orientation.
        s.fail('size classes', f"{r.get('hSize')}x{r.get('vSize')}", 'regularxregular')
    # The frame: ShellFrame.of for that width and the report's classes.
    frame = shell_frame(r.get('hSize'), width)
    if n['frame'] != frame:
        s.fail('frame', n['frame'], f'{frame} at {width} {r.get("hSize")}')
    if e.get('frame') and n['frame'] != e['frame']:
        s.fail('frame', n['frame'], f"{e['frame']} (the shot's)")
    # The tabs: TabChrome for the idiom and classes; with the foot no band is left and each column's first content
    # starts at its bar's bottom.
    tabs = tab_chrome(r.get('hSize'), r.get('vSize'), r.get('idiom'))
    if n.get('tabs') != tabs:
        s.fail('tabs', n.get('tabs', 'no note'), f"{tabs} ({r.get('idiom')} {r.get('hSize')}x{r.get('vSize')})")
    # A framed root proves the arithmetic of the sides, not the chrome: its columns sit inside the window, off its top.
    if tabs == 'foot' and not framed:
        band = s.num('tabs.band')
        if band is not None and abs(band) > TOL:
            s.fail('tabs.band', fmt(band), '0')
        # A column whose bar shows but where nothing scrolls (an empty detail) has no first content to judge; at least
        # one column must have both.
        cols = [c for c in ('sidebar', 'detail', 'panel') if f'content.top.{c}' in n]
        if not cols:
            s.fail('content.top', 'no note for any column', 'each column\'s first content against its bar')
        # Rows of chrome of the detail's own under its bar (the spike's two rows): content starts at the lowest foot.
        rows = [(s.num(k, need=False) or 0, k) for k in ('chrome.bottom', 'strip.bottom', 'segments.bottom')]
        for c in cols:
            top, bottom = s.num(f'content.top.{c}'), s.num(f'bar.bottom.{c}')
            want, said = bottom, f'bar.bottom.{c}'
            if c == 'detail':
                foot, key = max(rows)
                if foot > 0 and (bottom is None or foot > bottom):
                    want, said = foot, key
            if top is not None and want is not None and not want - CONTENT_ABOVE <= top <= want + CONTENT_BELOW:
                s.fail(f'content.top.{c}', fmt(top), f'{fmt(want)} ({said})')
    detail = width
    room_beside = False
    if frame == 'desk':
        detail = check_sides(s, width, frame)
        if detail is None:
            return
        room_beside = beside_fits(frame, width, s.flag('panel.shown'))
    elif s.flag('panel.shown', need=False):
        s.fail('panel.shown', '1', f'0 outside the desk ({frame})')
    else:
        detail = s.num('detail.width', need=False) or width
    check_beside(s, frame, detail, room_beside, r.get('scale') or 2)
    check_measure(s, frame, detail, room_beside)
    check_reader(s, frame)


def check_sides(s, width, frame):
    """The desk's two sides as DeskSides.shown gives them from the wanted states and the width."""
    n, e = s.notes, s.expect
    lst, panel, offered = s.flag('sidebar.wanted'), s.flag('panel.wanted'), s.flag('panel.offered')
    guest = s.flag('sidebar.guest')
    place = n.get('guest.place', 'docked')
    if place not in ('over', 'docked'):
        s.fail('guest.place', repr(place), 'over or docked')
        place = 'docked'
    shown_sb, shown_over, shown_panel = s.flag('sidebar.shown'), s.flag('sidebar.over'), s.flag('panel.shown')
    got_detail = s.num('detail.width')
    if None in (lst, panel, offered, guest, shown_sb, shown_over, shown_panel, got_detail):
        return None
    want = desk_sides(lst, panel, offered, guest, width, place)
    # DeskSides.resized and .moved end a guest wherever the list is no guest.
    if guest and not want['is_guest']:
        s.fail('sidebar.guest', '1', '0 (no panel stands in a narrow desk)')
    if shown_sb != want['sidebar']:
        s.fail('sidebar.shown', int(shown_sb), f"{int(want['sidebar'])} (DeskSides at {width})")
    if shown_over != want['over']:
        s.fail('sidebar.over', int(shown_over), int(want['over']))
    if shown_panel != want['panel']:
        s.fail('panel.shown', int(shown_panel), f"{int(want['panel'])} (DeskSides at {width})")
    if shown_sb:
        s.near('sidebar.width', s.num('sidebar.width'), SIDEBAR)
    if shown_panel:
        s.near('panel.width', s.num('panel.width'), PANEL)
        section = n.get('panel.section')
        if section not in SECTIONS or section == 'none':
            s.fail('panel.section', repr(section), 'agents, results, changes or notes')
    s.near('detail.width', got_detail, want['detail'])
    # A thread keeps its floor between the sides.
    if (s.r.get('route') or {}).get('thread') and got_detail < THREAD - TOL:
        s.fail('detail.width', fmt(got_detail), f'{THREAD} or more (a thread\'s column)')
    # The shot's own expectations, where the desk can meet them.
    p = e.get('panel')
    # A docked guest stands in the panel's place: there the shot's panel is wanted and offered, not on screen.
    docked_guest = want['is_guest'] and guest and place == 'docked'
    if p == 'shown' and not shown_panel and not (docked_guest and panel and offered):
        s.fail('panel.shown', 0, '1 (the shot\'s)')
    if p == 'shut' and (panel or shown_panel):
        s.fail('panel.wanted', int(panel), '0 and the panel shut (the shot\'s)')
    if p == 'absent' and (offered or shown_panel):
        s.fail('panel.offered', int(offered), '0 and no panel (a plain chat)')
    if e.get('section') and shown_panel and n.get('panel.section') != e['section']:
        s.fail('panel.section', n.get('panel.section'), e['section'])
    sb = e.get('sidebar')
    if sb == 'guest':
        if want['is_guest'] and not (guest and shown_sb):
            s.fail('sidebar.guest', int(guest), '1 and the list on screen (the shot\'s)')
        elif not want['is_guest'] and not shown_sb:
            s.fail('sidebar.shown', 0, '1 (a guest has the room to stand)')
    elif sb in ('shown', 'hidden') and shown_sb != (sb == 'shown'):
        s.fail('sidebar.shown', int(shown_sb), f"{int(sb == 'shown')} (the shot's)")
    return got_detail


def check_beside(s, frame, detail, room, scale):
    n, e = s.notes, s.expect
    beside = n.get('beside', 'none')
    if beside == 'pending':
        # A pane was asked for and never drew: the list did not step away (BesideRules: pending until drawn).
        s.fail('beside', 'pending', 'diff or file drawn (the list never stepped away)')
        return
    if beside not in ('none', 'diff', 'file'):
        s.fail('beside', repr(beside), 'none, diff or file')
        return
    want = e.get('beside')
    if want:
        # With no room the pane is the push: beside must read none, and the pushed screen is judged as itself.
        expected = want if room else 'none'
        if beside != expected:
            s.fail('beside', beside, f'{expected} (besideFits: {frame}, window {fmt(width_of(s))})')
    if beside == 'none':
        return
    if not room:
        s.fail('beside', beside, f'none: besideFits is false ({frame}, window {fmt(width_of(s))})')
        return
    pane, chat = s.num('beside.width'), s.num('chat.width')
    if pane is None or chat is None:
        return
    cols = beside_columns(detail, 1 / scale)
    if cols is None:
        s.fail('beside', beside, f'none: {fmt(detail)} of body cannot hold a {MIN_HERO} pane and a {MIN_CHAT} chat')
        return
    s.near('beside.width', pane, cols[0])
    s.near('chat.width', chat, cols[1])


def width_of(s):
    """The width the frame rules read: the framed root's, else the window's."""
    if s.flag('framed', need=False):
        try:
            return int((s.text('framed.size') or '').split('x')[0])
        except ValueError:
            pass
    return (s.r.get('window') or {}).get('w')


def check_measure(s, frame, detail, room):
    """Each screen's measure from its rows' real edges, centred in its column within a point, else the 16 pt edge;
    the dock's box on the measure's column frame."""
    n, e = s.notes, s.expect
    kind = n.get('measure.kind')
    want_kind = e.get('measure')
    pushed = bool(e.get('beside')) and not room
    if want_kind and not pushed:
        if kind is None:
            s.fail('measure.kind', 'no note', want_kind)
            return
        if kind != want_kind:
            s.fail('measure.kind', kind, want_kind)
    if kind is None:
        return
    if kind not in KINDS:
        s.fail('measure.kind', repr(kind), ', '.join(KINDS))
        return
    # The column the rows sit in, in the detail's space: the chat's, trailing a pane beside it; else the detail.
    c0, c1 = 0.0, float(detail)
    if n.get('beside', 'none') != 'none' and kind == 'chat':
        chat = s.num('chat.width', need=False)
        if chat is not None:
            c0 = c1 - chat
    cw = c1 - c0
    if kind != 'column':
        left, right = s.num('measure.left'), s.num('measure.right')
        inset = side_inset(kind, cw, frame)
        s.near('measure.left', left, c0 + inset)
        s.near('measure.right', right, c1 - inset)
    if 'dock.left' in n or 'dock.right' in n:
        span = column_frame(kind, cw, frame)
        dl = c0 + (cw - span) / 2
        s.near('dock.left', s.num('dock.left'), dl)
        s.near('dock.right', s.num('dock.right'), dl + span)


def check_reader(s, frame):
    """The reader's companion beside the viewer from Desk.companion of the reader's own width, in the desk, when the
    file has something to stand there and his panel toggle is on; an iPad has no fold, so outside the desk it never
    stands (ReaderHalves places it only on a fold's band)."""
    n = s.notes
    if 'reader.width' not in n:
        if s.expect.get('reader') == '1':
            s.fail('reader.width', 'no note', 'the reader\'s width')
        return
    width = s.num('reader.width')
    if width is None:
        return
    offered = n.get('companion.offered') == '1'
    wanted = n.get('panel.wanted') == '1'
    want = 'beside' if frame == 'desk' and width >= COMPANION and offered and wanted else 'none'
    if n.get('companion', 'none') != want:
        why = f"reader {fmt(width)}, {frame}, offered {'1' if offered else '0'}, panel {'1' if wanted else '0'}"
        s.fail('companion', n.get('companion', 'none'), f'{want} ({why})')


# ---- The folder, the expectations and the cycles.

def load(path):
    try:
        with open(path) as f:
            r = json.load(f)
        return r if isinstance(r, dict) else None
    except (OSError, ValueError):
        return None


def layout_dir(folder):
    sub = os.path.join(folder, 'layout')
    return sub if os.path.isdir(sub) else folder


def read_expect(path):
    rows = {}
    with open(path) as f:
        for line in f:
            line = line.rstrip('\n')
            if not line.strip() or line.startswith('#'):
                continue
            name, _, rest = line.partition('\t')
            rows[name] = dict(kv.split('=', 1) for kv in rest.split() if '=' in kv)
    return rows


def run_size(size, folder, expect_path):
    if size not in SIZES:
        print(f'pad_check: unknown size {size} ({" ".join(SIZES)})', file=sys.stderr)
        return 2
    d = layout_dir(folder)
    try:
        names = sorted(f[:-5] for f in os.listdir(d) if f.endswith('.json') and not f.startswith('._'))
    except OSError as err:
        print(f'pad_check: {err}', file=sys.stderr)
        return 2
    expect = read_expect(expect_path) if expect_path else {}
    lines, failed = [], 0
    for name in sorted(set(expect) - set(names)):
        lines.append(f'PAD FAIL {name} report: none want a layout report (the set names this shot)')
        failed += 1
    if not names and not expect:
        print(f'pad_check: no reports in {d}', file=sys.stderr)
        return 2
    for name in names:
        # The shot made before the app is paired: no host yet, so no shell and no desk to judge.
        if name.startswith(BEFORE_PAIRING):
            lines.append(f'pad {size} {name} SKIP (before pairing)')
            continue
        r = load(os.path.join(d, name + '.json'))
        if r is None:
            lines.append(f'PAD FAIL {name} report: unreadable want a JSON object')
            failed += 1
            continue
        s = Shot(name, r, size, expect.get(name, {}))
        check_shot(s)
        if s.problems:
            lines.extend(s.problems)
            failed += 1
        else:
            lines.append(f'pad {size} {name} PASS ({s.notes.get("frame")}, tabs {s.notes.get("tabs")})')
    print('\n'.join(lines))
    skipped = sum(1 for name in names if name.startswith(BEFORE_PAIRING))
    print(f'pad {size}: {len(set(names) | set(expect)) - failed - skipped} PASS, {failed} FAIL')
    return 1 if failed else 0


def run_cycle(folder, prefix, draft):
    """What a live cycle must carry through every stop: the route, the draft, the sheet, his chosen sidebar, his
    panel toggle, the reader's row (or the bottom), and no row made twice."""
    d = layout_dir(folder)
    stops = []
    i = 1
    while os.path.exists(os.path.join(d, f'{prefix}-{i}.json')):
        stops.append((f'{prefix}-{i}', load(os.path.join(d, f'{prefix}-{i}.json'))))
        i += 1
    if len(stops) < 2:
        print(f'PAD FAIL {prefix} stops: {len(stops)} want 2 or more ({prefix}-1.json, {prefix}-2.json, …)')
        return 1
    problems = []
    first_name, first = stops[0]
    if first is None:
        print(f'PAD FAIL {first_name} report: unreadable want a JSON object')
        return 1

    def key(r, k):
        return (r.get('notes') or {}).get(k)

    for name, r in stops:
        if r is None:
            problems.append(f'PAD FAIL {name} report: unreadable want a JSON object')
            continue
        if 'frame' not in (r.get('notes') or {}):
            problems.append(f'PAD FAIL {name} frame: no note want the probe to run')
            continue
        if r.get('route') != first.get('route'):
            problems.append(f'PAD FAIL {name} route: {json.dumps(r.get("route"))} want {json.dumps(first.get("route"))}')
        if draft is not None and key(r, 'draftChars') != str(draft):
            problems.append(f'PAD FAIL {name} draftChars: {key(r, "draftChars")} want {draft}')
        sheet = key(r, 'sheet')
        if sheet in (None, 'none'):
            problems.append(f'PAD FAIL {name} sheet: {sheet or "no note"} want the sheet that was up')
        elif sheet != key(first, 'sheet'):
            problems.append(f'PAD FAIL {name} sheet: {sheet} want {key(first, "sheet")}')
        # His sidebar is written by his press alone; his panel toggle by his press alone (the panel cycle presses it).
        for k in ('sidebar.chosen',) if prefix.endswith('panel') else ('sidebar.chosen', 'panel.wanted'):
            if key(r, k) is None:
                problems.append(f'PAD FAIL {name} {k}: no note want his choice')
            elif key(r, k) != key(first, k):
                problems.append(f'PAD FAIL {name} {k}: {key(r, k)} want {key(first, k)} (his, never written by the cycle)')
        at_bottom = key(r, 'atBottom') == '1' and key(first, 'atBottom') == '1'
        if not at_bottom and key(r, 'topRow') != key(first, 'topRow'):
            problems.append(f'PAD FAIL {name} topRow: {key(r, "topRow")} want {key(first, "topRow")}')
        violations = (r.get('rowInits') or {}).get('violations')
        if violations != 0:
            problems.append(f'PAD FAIL {name} rowInits.violations: {violations} want 0 (no row made twice)')
    if problems:
        print('\n'.join(problems))
        return 1
    print(f'pad cycle {prefix} PASS ({len(stops)} stops)')
    return 0


def lengths():
    return {'Desk.width': DESK_WIDTH, 'Desk.sidebar': SIDEBAR, 'Desk.panel': PANEL, 'Desk.thread': THREAD,
            'Desk.bothSides': BOTH_SIDES, 'Desk.twoPane': TWO_PANE, 'Desk.chatBeside': CHAT_BESIDE,
            'Desk.companion': COMPANION, 'ThreadPose.minHero': MIN_HERO, 'ThreadPose.minChat': MIN_CHAT,
            'PageMeasure.edge': EDGE, 'PageMeasure.chat': CAPS['chat'], 'PageMeasure.page': CAPS['page'],
            'PageMeasure.document': CAPS['document'], 'PageMeasure.mail': CAPS['mail']}


def main(argv):
    args = argv[1:]
    if args == ['--explain']:
        doc = __doc__ or ''
        print(doc[doc.index('THE NOTES CONTRACT'):].rstrip())
        return 0
    if args == ['--lengths']:
        print(json.dumps(lengths(), sort_keys=True))
        return 0
    if len(args) >= 3 and args[0] == '--cycle':
        draft = None
        if len(args) == 5 and args[3] == '--draft':
            draft = int(args[4])
        elif len(args) != 3:
            return usage()
        return run_cycle(args[1], args[2], draft)
    if len(args) == 2:
        return run_size(args[0], args[1], None)
    if len(args) == 4 and args[2] == '--expect':
        return run_size(args[0], args[1], args[3])
    return usage()


def usage():
    print('usage: pad_check.py <size> <folder> [--expect <file>] | --cycle <folder> <prefix> [--draft <chars>] | --explain | --lengths', file=sys.stderr)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
