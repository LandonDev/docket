"""The iPad proof's check (the pad axis of scripts/ios-sim-proof.sh, TC_PAD): every layout report of one size held
to the plan "The iPad gets a layout of its own" and to the pure rules of
ios/TempCodeClient/Sources/TempCodeClient/Shell/DeskFrame.swift, whose arithmetic it mirrors line for line.

    python3 scripts/lib/pad_check.py <size> <folder> [--expect <file>] [--mail hosted|legacy]
    python3 scripts/lib/pad_check.py --cycle <folder> <prefix> [--draft <chars>]
    python3 scripts/lib/pad_check.py --explain        the notes contract below, for the Swift side
    python3 scripts/lib/pad_check.py --lengths        the lengths this file uses, as JSON (the parity test)

<size> is a TC_PAD value: 13l 13p 11l 11p minil minip. <folder> holds `<shot>.json`, one layout report a launch
(`Documents/layout-report.json` as ios-pad-set.sh's `pad_copy_report` copied it), or holds a `layout/` folder of
them. `--expect` is the set's expectation file (ios-pad-set.sh `pad_expect_file`): one line a shot,
`<shot><TAB><key>=<value> …`; every shot it names must have a report. One line a shot, PASS or one line a failure
(`PAD FAIL <shot> <note>: <got> want <want>`); exit 1 on any failure, 2 on a bad call, no report at all, or
reports that are all skipped (a run that judged nothing never passes).

`--mail legacy` (the default, or TC_PAD_MAIL) holds the named fixture rows `mail-light` and `mail-dark` to today's
Mail: work-kit's own split with a bar of its own 64 pt under the detail's and no measure. They must carry the detail's
`content.top.detail` and `bar.bottom.detail`, and any measure note (`measure.kind`, `measure.left`, `measure.right`,
`dock.left`, `dock.right`) fails. `--mail hosted` ends the exception: Mail is then held to `measure=mail` like every
other row. Switch it when the hosted form lands in the pin, not before.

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
  content.top.<col>  <pt>               the chrome clearance: where the column's content may start, in the window
                                        (`ProbeRules.clearance`): the scroll view's visible top plus its safe area,
                                        so the bar's foot, or the strip's or segment bar's when the list sits under
                                        them. No row plays a part. A band the system's tab bar leaves is safe area,
                                        so it raises this and fails. The checker holds it from 8 pt above to 16 pt
                                        below the lowest of bar.bottom.<col>, and for the detail chrome.bottom,
                                        strip.bottom and segments.bottom. Read from the first vertical scroll view
                                        (never a horizontal pager) on screen whose middle lies in the room between
                                        the sides, never the panel's own list; absent where nothing in the column
                                        scrolls (an empty detail)  each column's root
  row.top.<col>      <pt>               the top of the first drawn row, in the window: a list's highest visible
                                        cell, or a plain scroll view's content origin. Never judged: a short chat
                                        anchored at its foot draws its first row low on purpose. The checker only
                                        quotes it in a content.top failure ("first row at …")  each column's root
  inset.top.<col>    <pt>               the scroll view's visible top plus its whole adjusted inset. Informational,
                                        never judged                               each column's root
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
  detail.width       <pt>               the room between the sides, measured: the detail column's span less the
                                        part the visible sidebar's frame covers (none where a docked sidebar already
                                        displaces it; on iPadOS 26 the column runs under the floating sidebar) and
                                        less the part the panel's own bounds (panel.frame) cover; a panel mid-move
                                        takes what it covers now. The checker holds it to DeskSides.shown: 736 with
                                        both sides, 1056 with one, 1376 with neither at 13 landscape. Every x below
                                        ("the detail's space") runs from this room's leading edge
                                                                                   LayoutProbe (DeskColumnsProbe)
  panel.frame        <x,y,w,h>          the panel's measured frame, in whole points, while it stands and gone when it
                                        leaves; detail.width reads it. Informational  ThreadPanel
  measure.kind       chat|page|document|mail|column  the screen's PageMeasure      .pageMeasure(_:)
  measure.left       <pt>               the rows' leading edge, in the detail's space (a chat page beside a hero
                                        or a pane adds its page's origin there: `pageMeasureOrigin`)  .pageMeasure(_:)
  measure.right      <pt>               the rows' real trailing edge, in the detail's space  .pageMeasure(_:)
  dock.left          <pt>               the dock's box's leading edge, detail's space        tcBottomBar
  dock.right         <pt>               its trailing edge                                    tcBottomBar
  beside             none|pending|diff|file|pushed  the pane beside the chat. Terminal: diff or file (the pane
                                        stands), pushed (the open diff is the push: no room), none (nothing beside:
                                        none asked, a file the size pages, or the launch hook gave up after 30 s).
                                        Room is ThreadPose.besideFits: the desk, and the window less a standing
                                        panel at 800 pt or more. With room a row wants its pane (diff or file; none
                                        is the hook that never found its edit, a failure); without it a diff row
                                        wants pushed and a file row none. pending only while undecided and fails
                                        in a report. A pane, or a file paged by the size, also needs the
                                        thread on the route and the row's own `route.segment` (chat, board, item):
                                        the right value on a list or a board with nothing open fails. A push needs
                                        the pushed diff screen's own `pushed`, and in the desk its thread's panel
                                        beside it: panel.shown 1, panel.offered 1, panel.section changes, the list as
                                        DeskSides gives it from the same wanted states (hidden upright)  ThreadScreen
  beside.width       <pt>               the pane's width                           ThreadScreen
  chat.width         <pt>               the chat's width beside it                 ThreadScreen
  columns            <hero,gap,chat>|<mode>  a thread's panes; in two-pane a chat's rows sit in the chat's trailing
                                        column                                     ThreadScreen
  item.ready         1|0                the Item page's file has drawn its first page (ItemPage, PdfItemView,
                                        HostedItemView; DEBUG, iPad). A file row (the PDF fixtures), pane or paged,
                                        needs 1: a report without it fails  ItemPage
  pushed.diff        <thread>|<file>    written by the pushed diff screen alone, once it has drawn, and released
                                        when it leaves: the diff's session id and the file's path as the panel
                                        spells it. A pushed row needs both parts; the thread's own `beside: pushed`
                                        under the push is not the page  DiffBeside
  pushed.panel       changes            the section the pushed page's own panel stands on, once drawn; a pushed row
                                        in the desk needs changes                  DiffBeside
  reader.width       <pt>               a reader's own width before its paper cap  ReaderFrame
  reader.ready       1|0                the file's view has drawn its first page; a row that expects the reader
                                        (`reader=1`) fails unless it reads 1. The companion's standing is its
                                        own note (below), judged only where the reader has its 900 pt  ReaderCompanion
  companion          beside|none        the reader's companion stands beside it: beside only in the desk, at 900
                                        of the reader's own width or more, with companion.offered 1 and
                                        panel.wanted 1 (or the row's companion=beside);
                                        none otherwise                             ReaderFrame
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
# An explicit exception (`--mail legacy`, the default; `--mail hosted` ends it): until work-kit's hosted Mail lands in
# the pin (the plan's "work-kit's hosted form"), Mail in the detail is work-kit's own split, with a bar of its own
# under the detail's and no 680 pt measure. The two named fixture rows are held to exactly that: their first content on
# their own bar's foot (64 pt under the detail's bar), the detail's content and bar notes present, no measure note.
MAIL_ROWS = ('mail-light', 'mail-dark')
MAIL_OWN_BAR = 64
MAIL_MEASURE_KEYS = ('measure.kind', 'measure.left', 'measure.right', 'dock.left', 'dock.right')
MAIL_MODES = ('legacy', 'hosted')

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
    def __init__(self, name, report, size, expect, mail='legacy'):
        self.name, self.r, self.size, self.expect, self.mail = name, report, size, expect, mail
        self.notes = report.get('notes') or {}
        self.problems = []

    def fail(self, note, got, want):
        self.problems.append(f'PAD FAIL {self.name} {note}: {got} want {want}')

    def legacy_mail(self):
        """Today's Mail: a named fixture row while `--mail legacy` holds."""
        return self.mail == 'legacy' and self.name in MAIL_ROWS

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
        if s.legacy_mail():
            # Mail's own bar is judged against the detail's: a sidebar report alone must not stand in for it.
            for k in ('content.top.detail', 'bar.bottom.detail'):
                if k not in n:
                    s.fail(k, 'no note', "Mail's detail content and bar (legacy Mail judges its own bar against them)")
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
                if s.legacy_mail() and want is not None:
                    want, said = want + MAIL_OWN_BAR, f"{said} + Mail's own bar until hosted Mail (--mail legacy)"
            if top is not None and want is not None and not want - CONTENT_ABOVE <= top <= want + CONTENT_BELOW:
                row = s.num(f'row.top.{c}', need=False)
                seen = '' if row is None else f'; first row at {fmt(row)}'
                s.fail(f'content.top.{c}', fmt(top), f'{fmt(want)} ({said}{seen})')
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
        # A pushed diff's panel has its own, sharper rule (check_pushed_panel: `changes`); one fault, one line.
        if (section not in SECTIONS or section == 'none') and n.get('beside') != 'pushed':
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
        # The hook never decided: no edit or item came, or the list never stepped away (BesideRules: pending only while undecided).
        s.fail('beside', 'pending', 'diff, file, pushed or none (the hook never decided)')
        return
    if beside not in ('none', 'diff', 'file', 'pushed'):
        s.fail('beside', repr(beside), 'none, diff, file or pushed')
        return
    want = e.get('beside')
    if want:
        # Room for two panes (besideFits): the pane stands, as the row asked. No room: a diff is the push, and a file
        # is paged by the size (BesideRules.note: pushed, and none).
        expected = want if room else ('pushed' if want == 'diff' else 'none')
        if beside != expected:
            s.fail('beside', beside, f'{expected} (besideFits: {frame}, window {fmt(width_of(s))})')
            return
    elif beside == 'pushed':
        s.fail('beside', 'pushed', 'none (the row asked for no pane)')
        return
    check_open(s, want, beside, room)
    if beside in ('none', 'pushed'):
        return
    if not room:
        s.fail('beside', beside, f'pushed: besideFits is false ({frame}, window {fmt(width_of(s))})')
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


def check_pushed_page(s, frame):
    """The push is judged on the pushed page's own evidence, never on the thread's `beside: pushed` under it (the thread
    writes that as soon as its slot changes): `pushed.diff`, which only the pushed diff screen writes, naming the file it
    shows (the thread and file the push marked), and, in the desk, `pushed.panel`, the section its own panel stands on."""
    diff = s.text('pushed.diff')
    thread, _, path = (diff or '').partition('|')
    if not thread.strip() or not path.strip():
        s.fail('pushed.diff', 'no note' if diff is None else repr(diff), "<thread>|<file> from the pushed diff screen (the thread's own `beside: pushed` is not the page)")
    if frame == 'desk' and s.text('pushed.panel') != 'changes':
        s.fail('pushed.panel', s.text('pushed.panel') or 'no note', "changes (the pushed page's own panel)")
    check_pushed_panel(s, frame)


def check_pushed_panel(s, frame):
    """A diff pushed in the desk draws its thread's panel beside it, on Changes with its file chosen (DeskPushedDiff):
    upright the panel stays and the diff takes the rest, and the list stays where the thread had it (check_sides holds
    sidebar.shown to DeskSides from the same wanted states, so it is the root's). Outside the desk (a split) there is no panel."""
    if frame != 'desk':
        return
    if s.flag('panel.shown', need=False) is not True:
        s.fail('panel.shown', s.text('panel.shown') or 'no note', "1 (a pushed diff draws its thread's panel)")
        return
    if s.flag('panel.offered', need=False) is not True:
        s.fail('panel.offered', s.text('panel.offered') or 'no note', '1 (the pushed page offers the panel)')
    if s.text('panel.section') != 'changes':
        s.fail('panel.section', s.text('panel.section') or 'no note', 'changes (the pushed diff\'s panel)')


def check_open(s, want, beside, room):
    """A beside row passes only when its report says what it names is open: the right value of `beside` alone is not
    enough (a board with no diff read `none` and once passed). A pane (room) or a file paged by the size (no room) is the
    thread's own route on the row's own segment (`segment=` of the row: chat, board, item); the push is the pushed diff
    screen's own `beside: pushed`, which only that screen writes, and needs nothing under it. A paged file is the Item
    page, so its file must have loaded: `item.ready`, judged where the Item page writes it."""
    if not want:
        return
    if beside == 'pushed':
        check_pushed_page(s, s.notes.get('frame'))
        return
    route = s.r.get('route') or {}
    if not route.get('thread'):
        s.fail('route.thread', 'no thread', f'the thread the {want} is open on (a list alone shows no {want})')
        return
    segment = s.expect.get('segment')
    if segment and route.get('segment') != segment:
        s.fail('route.segment', repr(route.get('segment')), f'{segment} (the row\'s own: a {want} open on it)')
    # Both file fixtures ask for a PDF: its first page has drawn, or the shot is of an empty viewer. Absent fails too.
    ready = s.notes.get('item.ready')
    if want == 'file' and ready != '1':
        s.fail('item.ready', 'no note' if ready is None else repr(ready), "1 (the Item page's file has loaded)")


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
    if s.legacy_mail():
        # Today's Mail draws no measure; a measure note, whole or orphaned, means the hosted form landed: run --mail hosted.
        found = [k for k in MAIL_MEASURE_KEYS if k in n]
        if found:
            s.fail('measure notes', ', '.join(found), 'none while Mail is legacy (pass --mail hosted once hosted Mail lands)')
        return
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
    elif kind == 'chat' and len(n.get('columns', '').split(',')) == 3:
        # Two panes, the thread's hero and its chat ("hero,gap,chat", ThreadScreen's columns note): the chat's trails.
        try:
            c0 = c1 - float(n['columns'].split(',')[2])
        except ValueError:
            s.fail('columns', repr(n['columns']), 'hero,gap,chat in whole points')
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
    if s.expect.get('reader') == '1' and n.get('reader.ready') != '1':
        # The document drew: the shot is of the paper and not of the page before it. (The companion is judged below.)
        s.fail('reader.ready', repr(n.get('reader.ready')) if 'reader.ready' in n else 'no note', "1 (the document has drawn)")
    if 'reader.width' not in n:
        if s.expect.get('reader') == '1':
            s.fail('reader.width', 'no note', 'the reader\'s width')
        return
    width = s.num('reader.width')
    if width is None:
        return
    offered = n.get('companion.offered') == '1'
    # A row that opens the column (`companion=beside`, its TC_TEST_PANEL=comments) holds it to stand wherever it has
    # room, whatever an earlier row left the window's toggle at.
    wanted = n.get('panel.wanted') == '1' or s.expect.get('companion') == 'beside'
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


def run_size(size, folder, expect_path, mail='legacy'):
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
        s = Shot(name, r, size, expect.get(name, {}), mail)
        check_shot(s)
        if s.problems:
            lines.extend(s.problems)
            failed += 1
        else:
            lines.append(f'pad {size} {name} PASS ({s.notes.get("frame")}, tabs {s.notes.get("tabs")})')
    print('\n'.join(lines))
    skipped = sum(1 for name in names if name.startswith(BEFORE_PAIRING))
    judged = len(set(names) | set(expect)) - skipped
    print(f'pad {size}: {judged - failed} PASS, {failed} FAIL')
    if judged == 0:
        print(f'pad_check: nothing to judge in {d} (every report skipped): a run that judged nothing never passes', file=sys.stderr)
        return 2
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
    mail = os.environ.get('TC_PAD_MAIL') or 'legacy'
    if '--mail' in args:
        i = args.index('--mail')
        if i + 1 >= len(args):
            return usage()
        mail = args[i + 1]
        del args[i:i + 2]
    if mail not in MAIL_MODES:
        print(f'pad_check: --mail {mail!r} is not {" or ".join(MAIL_MODES)}', file=sys.stderr)
        return 2
    if len(args) == 2:
        return run_size(args[0], args[1], None, mail)
    if len(args) == 4 and args[2] == '--expect':
        return run_size(args[0], args[1], args[3], mail)
    return usage()


def usage():
    print('usage: pad_check.py <size> <folder> [--expect <file>] [--mail hosted|legacy] | --cycle <folder> <prefix> [--draft <chars>] | --explain | --lengths', file=sys.stderr)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
