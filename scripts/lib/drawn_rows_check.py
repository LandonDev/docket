"""What the transcript drew, held to one rule a line (scripts/ios-sim-proof.sh `replies_set`).

    python3 scripts/lib/drawn_rows_check.py <drawn-rows.json> <label> <bottom|up>

The app (TC_TEST_DRAWN_ROWS, ios/TempCode/Sources/Thread/DrawnRows.swift) notes, twenty times a second, every cell its
list draws: where its top is on the screen, how tall it is and how tall its content is. Held while the app is on the
glass (phase active or inactive):

  - no cell's bottom passes the next one's top, every cell has the height its row asks for now, and no cell the list has let go of
    is still drawn, each for no longer than one look (two looks in a row are a person's to see);
  - nothing on the glass reaches past its cell, after every cut (`spill`), whatever the row is doing: a cut that is lost
    fails here;
  - a row at rest has nothing left that its cell must cut away (`cut`: the old options of an answered card, the table of a
    group that folded while the app was away) but a line's words on their way out. A group folding on screen is cut by
    its shrinking cell: that is the glide;
  - no row moves while iOS's picture of the app still lies over it (`under`): the rows stand where they were photographed
    for `FADE` after the first look of a return, active or not, or the old ones show through the new;
  - the rows run down the screen in the list's order;
  - no reply stands twice in one turn;
  - a reader at the bottom (`bottom`) is there after a return and stays: more than a line of the largest text (70 pt)
    away for no longer than two looks, the passes the list takes to settle rows that shrank;
  - a reader up reading (`up`) has the row they left at the top edge, where they left it, at every look after a return.

Exit 1 on a failure, with the worst of each in points.
"""
import json
import sys

SLACK = 1.0  # points: half-pixel rounding on both sides
LINE = 72.0  # points: a line of the largest text
FADE = 350  # ms: iOS's picture fades for 240 to 330 ms from the app's first frame, by the films
LEAVING = 24.0  # points: the words of a line that has changed, fading out

path, label, place = sys.argv[1:4]
samples = json.load(open(path))
failures = []
worst = {'over': 0.0, 'past': 0.0, 'short': 0.0, 'spill': 0.0, 'cut': 0.0, 'under': 0.0, 'again': 0, 'left': 0, 'moved': 0.0, 'gap': 0.0}


def rows_over(sample):
    cells = sample['cells']
    over = 0.0
    for above, below in zip(cells, cells[1:]):
        over = max(over, above['top'] + above['height'] - below['top'])
    return over


def content_past(sample):
    """How far the tallest content passes its cell: as laid out, or as the row would be if the list asked it again."""
    return max([max(0.0 if c.get('gliding') else c['content'], c.get('want', c['height'])) - c['height'] for c in sample['cells']] or [0.0])


def cut_at_rest(sample):
    most = max([c.get('cut', 0.0) for c in sample['cells'] if not c.get('gliding')] or [0.0])
    return most if most > LEAVING else 0.0


def moved_under(was, now):
    """How far the rows of two looks differ, in points; a row that came or left counts as its height."""
    old = {(c['item'], c['key']): c for c in was['cells']}
    new = {(c['item'], c['key']): c for c in now['cells']}
    far = [max(abs(old[k]['top'] - c['top']), abs(old[k]['height'] - c['height'])) if k in old else c['height'] for k, c in new.items()]
    return max(far + [c['height'] for k, c in old.items() if k not in new] + [0.0])


def content_short(sample):
    return max([c['height'] - c.get('want', c['height']) for c in sample['cells']] or [0.0])


def held(name, seen, words):
    """A fault seen at two looks in a row is on the glass long enough to see: two lines, or one the app looked at twice
    (`looks`: the app writes a line only when something moved)."""
    run = []
    for sample, value in seen + [(None, 0)]:
        if value and value > (SLACK if isinstance(value, float) else 0):
            run.append((sample, value))
            continue
        if run:
            worst[name] = max(worst[name], max(v for _, v in run))
            looks = sum(s.get('looks', 1) for s, _ in run)
            if looks > 1:
                failures.append(f"{words} by {round(max(v for _, v in run), 1)} from {run[0][0]['t']} to {run[-1][0]['t']} ms ({looks} looks)")
        run = []


glass = [s for s in samples if s['phase'] != 'background']
if len(glass) < 5:
    failures.append(f'only {len(glass)} looks at the list')
held('over', [(s, rows_over(s)) for s in glass], 'a row was over the next')
held('past', [(s, content_past(s)) for s in glass], "a row's content was taller than its cell")
held('short', [(s, content_short(s)) for s in glass], "a cell was taller than its row's content")
held('spill', [(s, max([c.get('spill', 0.0) for c in s['cells']] or [0.0])) for s in glass], 'a row drew over the ones round it')
held('cut', [(s, cut_at_rest(s)) for s in glass], 'a row at rest had more to cut away than a line')
held('left', [(s, sum(1 for c in s['cells'] if c['item'] < 0)) for s in glass], 'cells the list let go of were still drawn,')
held('again', [(s, s['again']) for s in glass], 'replies stood twice')
for s in glass:
    items = [c['item'] for c in s['cells'] if c['item'] >= 0]
    if items != sorted(items):
        failures.append(f"the rows ran out of order at {s['t']} ms: {items}")
        break

# Each return: the last look before the app left, and the looks from the moment it was on the glass again.
returns = []
for at in range(1, len(samples)):
    if samples[at]['phase'] != 'background' and samples[at - 1]['phase'] == 'background':
        before = next((s for s in reversed(samples[:at]) if s['phase'] == 'active'), None)
        after = []
        for s in samples[at:]:
            if s['phase'] == 'background':
                break
            after.append(s)
        returns.append((before, after, samples[at - 1]))
        under = 0.0
        for s in after:
            if s['t'] - after[0]['t'] > FADE:
                break
            under = max(under, moved_under(samples[at - 1], s))
        worst['under'] = max(worst['under'], under)
        if under > SLACK:
            failures.append(f"return {len(returns)}: a row moved by {round(under, 1)} pt under iOS's picture of the app")
if place == 'bottom':
    for n, (_, after, _) in enumerate(returns, 1):
        gap = max([abs(s['end']) for s in after[:40]] or [0])
        worst['gap'] = max(worst['gap'], gap)
        off, run = [], []
        for s in after + [None]:
            if s and (abs(s['end']) > LINE or not s['bottom']):
                run.append(s)
            else:
                off, run = max(off, run, key=lambda r: sum(x.get('looks', 1) for x in r)), []
        looks = sum(s.get('looks', 1) for s in off)
        if looks > 2:
            failures.append(f"return {n}: the reader was off the bottom at {looks} looks, the first at {off[0]['t']} ms by {off[0]['end']} pt")
else:
    for n, (before, after, _) in enumerate(returns, 1):
        if not before:
            continue
        if before['bottom']:
            failures.append(f'return {n}: the reader was at the bottom when they left, so the run proves nothing')
            continue
        # The first row whose top is on the screen: what the reader's eye holds.
        mark = next((c for c in before['cells'] if c['top'] >= 0 and c['key'] >= 0), None)
        if not mark:
            continue
        for s in after:
            now = next((c for c in s['cells'] if c['key'] == mark['key']), None)
            if now is None:
                failures.append(f"return {n}: the row the reader was at is gone from the screen at {s['t']} ms")
                break
            worst['moved'] = max(worst['moved'], abs(now['top'] - mark['top']))
        if worst['moved'] > SLACK:
            failures.append(f"return {n}: the reader's row moved by {worst['moved']} pt")
    # The reply streams on while the app is away: a reader whose list never grew kept a place nothing had tried.
    # Held against the last look before the return: rows still joined while the app was on its way out.
    if returns and returns[-1][1][-1]['end'] <= returns[-1][2]['end'] + SLACK and label.startswith('minute'):
        failures.append(f'return {len(returns)}: what was missed never landed, so the run proves nothing')

numbers = ', '.join(f'{k} {round(v, 1)}' for k, v in worst.items())
print(f'ios-sim-proof: replies {label}: {len(samples)} looks, {len(returns)} returns; worst: {numbers}')
for n, (_, after, left) in enumerate(returns, 1):
    joined = next((s for s in after if s['count'] != left['count']), None)
    if joined:
        print(f"ios-sim-proof: replies {label}: return {n}: missed rows drawn into the list {joined['t'] - after[0]['t']} ms after the first look, {left['count']} rows to {joined['count']}")
for f in failures[:12]:
    print(f'ios-sim-proof: replies {label} FAIL: {f}', file=sys.stderr)
sys.exit(1 if failures else 0)
