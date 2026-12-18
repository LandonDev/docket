import { describe, expect, it } from 'vitest'
import { masterRows, type HeldMaster, type MastersByHost } from './mastersMenu'
import { anyNeeds } from './mastersRules'
import { FINISHED_STAYS_MS, LANDED_LINE_MAX, finishedUnseen, landedLine, pageRows } from './mastersPage'

const NOW = 1_800_000_000_000
const MIN = 60_000
const HOUR = 60 * MIN

const brief = (over: Partial<HeldMaster> = {}): HeldMaster => ({
  id: 'm1',
  title: 'Docket Philosophy',
  status: 'watching',
  line: 'Landing the last three lanes, then the gate',
  lineAt: NOW - 4 * MIN,
  needs: [],
  failedStep: null,
  threads: [],
  failure: null,
  updatedAt: NOW - MIN,
  readAt: NOW,
  ...over
})

const hostsOf = (byHost: Record<string, HeldMaster[]>): MastersByHost => new Map(Object.entries(byHost).map(([host, briefs]) => [host, new Map(briefs.map((b) => [b.id, b]))]))
const box = (...briefs: HeldMaster[]): MastersByHost => hostsOf({ box: briefs })
const running = [{ id: 'c1', title: 'Lane A', status: 'running', host: 'box' }]
const landed = (titles: string[], count = titles.length, at: number | null = NOW - HOUR) => ({ titles, count, at })
/** At rest, its batch finished an hour ago, and he last looked two hours ago. */
const finished = (over: Partial<HeldMaster> = {}): HeldMaster => brief({ status: 'idle', landed: landed(['Settings sheet']), updatedAt: NOW - HOUR, readAt: NOW - 2 * HOUR, ...over })

describe('pageRows: which masters, in what order', () => {
  it('sorts by need: something only he can do, then working, then quiet, then finished', () => {
    const rows = pageRows(
      box(
        finished({ id: 'f', title: 'Alpha finished' }),
        brief({ id: 'q', title: 'Bravo paused', status: 'paused' }),
        brief({ id: 'w', title: 'Charlie works' }),
        brief({ id: 'n', title: 'Zulu asks', needs: [{ id: 'n1', title: 'Pick a board look', at: NOW }] })
      ),
      NOW
    )
    expect(rows.map((r) => [r.id, r.tier])).toEqual([
      ['n', 'needs'],
      ['w', 'working'],
      ['q', 'quiet'],
      ['f', 'finished']
    ])
  })

  it('keeps a row its place inside a tier: by title, whatever the host order', () => {
    const rows = pageRows(hostsOf({ mac: [brief({ id: 'b', title: 'beta' })], box: [brief({ id: 'c', title: 'Gamma' }), brief({ id: 'a', title: 'Alpha' })] }), NOW)
    expect(rows.map((r) => r.title)).toEqual(['Alpha', 'beta', 'Gamma'])
    expect(rows.map((r) => r.hostId)).toEqual(['box', 'mac', 'box'])
  })

  it('lists what the menu bar lists, and a finished batch besides', () => {
    const hosts = box(brief({ id: 'w' }), brief({ id: 'n', status: 'waiting' }), brief({ id: 'idle', status: 'idle' }), finished({ id: 'f' }))
    expect(pageRows(hosts, NOW).map((r) => r.id).sort()).toEqual([...masterRows(hosts, NOW).map((r) => r.id), 'f'].sort())
  })

  it('a master at rest with nothing for him is not listed', () => {
    expect(pageRows(box(brief({ status: 'idle' }), brief({ id: 'm2', status: 'stopped' })), NOW)).toEqual([])
  })

  it('working is a turn on or a thread at work; a master at rest counts a queued thread; paused threads alone are quiet', () => {
    const tier = (over: Partial<HeldMaster>) => pageRows(box(brief(over)), NOW)[0]?.tier
    const queued = [{ id: 'c1', title: 'Lane A', status: 'queued', host: 'box' }]
    expect(tier({ status: 'running' })).toBe('working')
    expect(tier({ status: 'idle', threads: running })).toBe('working')
    expect(tier({ status: 'idle', threads: [{ id: 'c1', title: 'Lane A', status: 'watching', host: 'box' }] })).toBe('working')
    expect(tier({ status: 'idle', threads: queued })).toBe('working')
    expect(tier({ status: 'paused' })).toBe('quiet')
    // a master that watches, watches its batch: a queued thread is still to do, paused threads leave it still
    expect(tier({ status: 'watching', threads: [...queued, { id: 'c2', title: 'Lane B', status: 'paused', host: 'box' }] })).toBe('working')
    expect(tier({ status: 'watching', threads: [{ id: 'c2', title: 'Lane B', status: 'paused', host: 'box' }] })).toBe('quiet')
    // his Stop is not rest: a stopped master over queued threads stands still
    expect(tier({ status: 'stopped', threads: queued })).toBe('quiet')
    // with no thread out it watches work of its own
    expect(tier({ status: 'watching', threads: [] })).toBe('working')
    // a thread on another host kept as that host's word that it is done is not out: the gate may be what it watches
    expect(tier({ status: 'watching', threads: [{ id: 'far', title: 'Render it', status: 'done', host: 'pc', direct: true }] })).toBe('working')
  })

  it('a master queued for its own turn is listed, standing still', () => {
    expect(pageRows(box(brief({ status: 'queued', threads: [] })), NOW)[0]).toMatchObject({ tier: 'quiet', mark: 'queued' })
  })
})

describe('pageRows: what a row says', () => {
  it('a master with nothing for him is its title and its status, with when it wrote it', () => {
    const [row] = pageRows(box(brief()), NOW)
    expect(row).toMatchObject({ title: 'Docket Philosophy', line: 'Landing the last three lanes, then the gate', at: NOW - 4 * MIN, needs: [], subs: [] })
  })

  it('carries when its batch is expected done while it works and its line is its own status; never beside what landed, a failure or a thread that blocks it', () => {
    const eta = { at: NOW + 100 * MIN, low: NOW, high: NOW + 200 * MIN, asOf: NOW, basis: { from: 'history' as const, samples: 9 } }
    expect(pageRows(box(brief({ eta })), NOW)[0].eta).toEqual(eta)
    expect(pageRows(box(brief({ eta, line: null, lineAt: null, status: 'running' })), NOW)[0].eta).toEqual(eta)
    // A row with something for him still says when the rest will be done.
    expect(pageRows(box(brief({ eta, needs: [{ id: 'n1', title: 'Pick a board look', at: NOW }] })), NOW)[0]).toMatchObject({ tier: 'needs', eta })
    expect(pageRows(box(brief()), NOW)[0]).not.toHaveProperty('eta')
    expect(pageRows(box(finished({ eta })), NOW)[0]).not.toHaveProperty('eta')
    expect(pageRows(box(brief({ eta, status: 'error', failure: { summary: 'Personal hit its 5-hour limit', cap: true }, threads: running })), NOW)[0]).not.toHaveProperty('eta')
    expect(pageRows(box(brief({ eta, status: 'paused', threads: [], blocked: { id: 'c1', title: 'Lane A', why: 'interrupted' } })), NOW)[0]).not.toHaveProperty('eta')
  })

  it('with no status of its own it says its state’s word, and carries no time', () => {
    expect(pageRows(box(brief({ line: null, lineAt: null, status: 'running' })), NOW)[0]).toMatchObject({ line: 'Working', at: null })
    expect(pageRows(box(brief({ line: null, lineAt: null, status: 'idle', threads: running })), NOW)[0]).toMatchObject({ line: 'Working', at: null })
    expect(pageRows(box(brief({ line: null, lineAt: null, status: 'idle', threads: [{ id: 'c1', title: 'Lane A', status: 'paused', host: 'box' }] })), NOW)[0]).toMatchObject({ line: 'Waiting on its batch', at: null })
  })

  it('lists every thing only he can do, in the menu’s order, each with the thread its press opens', () => {
    const [row] = pageRows(
      box(
        brief({
          status: 'waiting',
          needs: [
            { id: 'n1', title: 'Enter the code Apple sent to your phone', detail: 'Push notifications, on the Mac', at: NOW },
            { id: 'old', title: 'Gone', at: NOW - HOUR, expiresAt: NOW - 1 }
          ],
          threads: [...running, { id: 'c2', title: 'Pricing survey', status: 'waiting', host: 'mac' }],
          failedStep: { name: 'Gate', at: NOW - MIN },
          failure: { summary: 'The harness died mid-turn', cap: false }
        })
      ),
      NOW
    )
    expect(row.tier).toBe('needs')
    expect(row.needs).toEqual([
      { key: 'item:n1', kind: 'item', title: 'Enter the code Apple sent to your phone', detail: 'Push notifications, on the Mac', open: { hostId: 'box', id: 'm1' } },
      { key: 'ask', kind: 'ask', title: 'Needs your answer', open: { hostId: 'box', id: 'm1' } },
      { key: 'thread:mac:c2', kind: 'thread', title: 'Pricing survey', detail: 'Needs your answer', open: { hostId: 'mac', id: 'c2' } },
      { key: 'step:Gate', kind: 'step', title: 'Tests failed', open: { hostId: 'box', id: 'm1' }, step: 'Gate' },
      { key: 'failure', kind: 'failure', title: 'The harness died mid-turn', open: { hostId: 'box', id: 'm1' } }
    ])
    // the failure is an item under the row, so the line keeps the master's own words
    expect(row.line).toBe('Landing the last three lanes, then the gate')
  })

  it('a failure that only shows is the line: a usage cap, or one he has seen', () => {
    const cap = pageRows(box(brief({ status: 'error', threads: running, failure: { summary: 'Fable limit reached', cap: true } })), NOW)[0]
    expect(cap).toMatchObject({ tier: 'working', line: 'Fable limit reached', at: null, needs: [] })
    const seen = pageRows(box(brief({ status: 'error', threads: running, failure: { summary: 'The harness died', cap: false }, seen: { turn: 'The harness died' } })), NOW)[0]
    expect(seen).toMatchObject({ line: 'The harness died', needs: [] })
  })
})

describe('pageRows: a batch that is stuck', () => {
  const blocked = { id: 'c9', title: 'Icon set', why: 'interrupted', host: 'box' }
  /** At rest, its batch blocked, with news he has not looked at. */
  const stuck = (over: Partial<HeldMaster> = {}): HeldMaster => brief({ status: 'stopped', threads: [], blocked, updatedAt: NOW - MIN, readAt: NOW - HOUR, ...over })

  it('keeps its master listed, standing still, and says what blocks it: nobody works on it and it cannot finish', () => {
    const [row] = pageRows(box(stuck()), NOW)
    expect(row).toMatchObject({ tier: 'quiet', mark: 'stopped', line: 'Blocked: Icon set was stopped', at: null, needs: [] })
    expect(pageRows(box(stuck({ status: 'idle', blocked: { ...blocked, why: 'errored' } })), NOW)[0]).toMatchObject({ mark: 'failed', line: 'Blocked: Icon set errored' })
  })

  it('does not call him: no need line, and the rail’s mark stays out', () => {
    const hosts = box(stuck())
    expect(pageRows(hosts, NOW)[0].needs).toEqual([])
    expect(anyNeeds(hosts, NOW)).toBe(false)
  })

  it('leaves once he has looked at the master, or a day after its last news: a batch he stopped himself, or one left from last month, does not sit there for good', () => {
    expect(pageRows(box(stuck({ readAt: NOW })), NOW)).toEqual([])
    expect(pageRows(box(stuck({ updatedAt: NOW - FINISHED_STAYS_MS, readAt: 0 })), NOW)).toEqual([])
    expect(pageRows(box(stuck({ updatedAt: NOW - FINISHED_STAYS_MS + 1, readAt: 0 })), NOW).length).toBe(1)
  })

  it('a master that only watches a batch that cannot go on stands still and says the blocker, read or not', () => {
    // listed as any watching master is; with a blocker and no thread out it is not at work
    const row = pageRows(box(brief({ status: 'watching', threads: [], blocked, readAt: NOW })), NOW)[0]
    expect(row).toMatchObject({ tier: 'quiet', mark: 'stopped', line: 'Blocked: Icon set was stopped', at: null })
    // a thread only paused leaves the master's own standing as its lead
    const paused = [{ id: 'c9', title: 'Icon set', status: 'paused', host: 'box' }]
    expect(pageRows(box(brief({ status: 'watching', threads: paused, blocked: { ...blocked, why: 'paused' } })), NOW)[0]).toMatchObject({ tier: 'quiet', mark: 'paused', line: 'Blocked: Icon set paused' })
  })

  it('changes nothing for a master at work or one that needs him: its own status stands', () => {
    expect(pageRows(box(brief({ status: 'running', blocked })), NOW)[0]).toMatchObject({ tier: 'working', line: 'Landing the last three lanes, then the gate' })
    expect(pageRows(box(brief({ threads: running, blocked })), NOW)[0]).toMatchObject({ tier: 'working', line: 'Landing the last three lanes, then the gate' })
    expect(pageRows(box(brief({ status: 'waiting', blocked })), NOW)[0]).toMatchObject({ tier: 'needs', mark: 'waiting', line: 'Landing the last three lanes, then the gate' })
  })

  it('a master at rest with nothing blocked is still not listed', () => {
    expect(pageRows(box(stuck({ blocked: undefined })), NOW)).toEqual([])
  })
})

describe('pageRows: a row’s lead', () => {
  const mark = (over: Partial<HeldMaster>) => pageRows(box(brief(over)), NOW)[0]?.mark

  it('is the needs-you mark first, then a failure that shows, then what the master is doing', () => {
    expect(mark({ status: 'waiting', threads: running })).toBe('waiting')
    expect(mark({ status: 'error', threads: running, failure: { summary: 'Fable limit reached', cap: true } })).toBe('failed')
    expect(mark({ status: 'running' })).toBe('working')
    expect(pageRows(box(finished()), NOW)[0].mark).toBe('done')
  })

  it('a master that stands still says how: paused, queued, stopped', () => {
    expect(mark({ status: 'paused' })).toBe('paused')
    expect(mark({ status: 'idle', threads: [{ id: 'c', title: 'A', status: 'paused', host: 'box' }] })).toBe('paused')
    expect(mark({ status: 'paused', threads: [{ id: 'd', title: 'B', status: 'queued', host: 'box' }] })).toBe('paused')
    // at rest over a queued thread it is at work (`masterRunning`)
    expect(mark({ status: 'idle', threads: [{ id: 'd', title: 'B', status: 'queued', host: 'box' }] })).toBe('working')
    expect(mark({ status: 'stopped', threads: [{ id: 'd', title: 'B', status: 'queued', host: 'box' }] })).toBe('queued')
  })
})

describe('pageRows: a sub-master', () => {
  const top = (over: Partial<HeldMaster> = {}) => brief({ id: 'top', title: 'Release train', ...over })
  const sub = (over: Partial<HeldMaster> = {}) => brief({ id: 'sub', title: 'Watch app', parent: 'top', ...over })

  it('is no row of its own while it needs nothing', () => {
    const rows = pageRows(box(top(), sub()), NOW)
    expect(rows.map((r) => r.id)).toEqual(['top'])
    expect(rows[0].subs).toEqual([])
  })

  it('shows under its master, with its own needs, once it needs him', () => {
    const [row, ...rest] = pageRows(box(top(), sub({ needs: [{ id: 'n1', title: 'Pick a watch face', at: NOW }] })), NOW)
    expect(rest).toEqual([])
    expect(row).toMatchObject({ id: 'top', tier: 'needs', needs: [] })
    expect(row.subs).toEqual([{ hostId: 'box', id: 'sub', title: 'Watch app', needs: [{ key: 'item:n1', kind: 'item', title: 'Pick a watch face', open: { hostId: 'box', id: 'sub' } }] }])
  })

  it('its question is said once: as the sub-master, not also as a thread of the batch above', () => {
    const [row] = pageRows(box(top({ threads: [{ id: 'sub', title: 'Watch app', status: 'waiting', host: 'box' }] }), sub({ status: 'waiting' })), NOW)
    expect(row.needs).toEqual([])
    expect(row.subs.map((s) => s.needs.map((n) => n.kind))).toEqual([['ask']])
  })

  it('its work lists a master that is itself at rest', () => {
    expect(pageRows(box(top({ status: 'idle' }), sub({ status: 'idle', threads: running })), NOW).map((r) => [r.id, r.tier])).toEqual([['top', 'working']])
  })

  it('a master at rest says Working while a sub-master’s batch works, at any depth, and its own words once it is done', () => {
    const deep = (status: string) => brief({ id: 'deep', title: 'Complications', parent: 'sub', status: 'idle', threads: [{ id: 'c1', title: 'Lane A', status, host: 'box' }] })
    const at = (status: string) => pageRows(box(top({ status: 'watching', line: null, lineAt: null }), sub({ status: 'idle' }), deep(status)), NOW)[0]
    expect(at('running')).toMatchObject({ id: 'top', tier: 'working', mark: 'working', line: 'Working' })
    expect(at('done').line).not.toBe('Working')
  })

  it('a sub-master of a sub-master shows under the top master', () => {
    const deep = brief({ id: 'deep', title: 'Complications', parent: 'sub', status: 'waiting' })
    const [row, ...rest] = pageRows(hostsOf({ box: [top(), sub()], mac: [deep] }), NOW)
    expect(rest).toEqual([])
    expect(row.subs.map((s) => [s.hostId, s.id])).toEqual([['mac', 'deep']])
  })

  it('a question two masters down is said once: as the master that asks, not as a thread of the one between', () => {
    const between = sub({ threads: [{ id: 'deep', title: 'Complications', status: 'waiting', host: 'box' }] })
    const deep = brief({ id: 'deep', title: 'Complications', parent: 'sub', status: 'waiting' })
    const [row] = pageRows(box(top(), between, deep), NOW)
    expect(row.needs).toEqual([])
    expect(row.subs.map((s) => [s.id, s.needs.map((n) => n.kind)])).toEqual([['deep', ['ask']]])
  })

  it('a thread a batch says waits, whose own master brief asks nothing, stays a line of that batch', () => {
    // the batch's record is older than the sub-master's own word: the question is not dropped on a guess
    const [row] = pageRows(box(top({ threads: [{ id: 'sub', title: 'Watch app', status: 'waiting', host: 'box' }] }), sub({ status: 'running' })), NOW)
    expect(row.needs.map((n) => n.kind)).toEqual(['thread'])
    expect(row.subs).toEqual([])
  })

  it('whose master this side does not hold is a row of its own; a loop never hangs', () => {
    expect(pageRows(box(sub()), NOW).map((r) => r.id)).toEqual(['sub'])
    const loop = pageRows(box(brief({ id: 'a', title: 'A', parent: 'b' }), brief({ id: 'b', title: 'B', parent: 'a' })), NOW)
    expect(loop.map((r) => r.id)).toEqual(['a'])
  })

  it('that finished is not his news: its master is not listed for it', () => {
    expect(pageRows(box(top({ status: 'idle' }), finished({ id: 'sub', parent: 'top' })), NOW)).toEqual([])
  })
})

describe('a finished batch', () => {
  it('stays, with what landed in one line and when it finished, until he looks at it', () => {
    const [row] = pageRows(box(finished({ landed: landed(['Settings sheet', 'Pricing tiers'], 9) })), NOW)
    expect(row).toMatchObject({ tier: 'finished', mark: 'done', line: 'Landed Settings sheet, Pricing tiers and 7 more', at: NOW - HOUR })
    // his read mark passed the finish: it leaves
    expect(pageRows(box(finished({ readAt: NOW - HOUR })), NOW)).toEqual([])
    expect(pageRows(box(finished({ readAt: NOW })), NOW)).toEqual([])
  })

  it('is not brought back by later news of a batch he already looked at', () => {
    // he read it after it finished; a thread's update since makes the master unread, and it is still not listed
    expect(pageRows(box(finished({ readAt: NOW - 30 * MIN, updatedAt: NOW - MIN })), NOW)).toEqual([])
  })

  it('leaves a day after it finished, read or not', () => {
    const at = NOW - FINISHED_STAYS_MS
    expect(finishedUnseen(finished({ landed: landed(['A'], 1, at + 1), readAt: 0 }), NOW)).toBe(true)
    expect(finishedUnseen(finished({ landed: landed(['A'], 1, at), readAt: 0 }), NOW)).toBe(false)
  })

  it('is said only once the engine finished the batch: landings alone are not a finish', () => {
    expect(finishedUnseen(finished({ landed: landed(['A'], 1, null), readAt: 0 }), NOW)).toBe(false)
    expect(pageRows(box(finished({ landed: landed(['A'], 1, null), readAt: 0 })), NOW)).toEqual([])
    expect(pageRows(box(finished({ landed: undefined })), NOW)).toEqual([])
  })

  it('a host with no read mark never says he looked', () => {
    expect(finishedUnseen(finished({ readAt: undefined }), NOW)).toBe(true)
  })

  it('is not said of a master still at work', () => {
    expect(pageRows(box(finished({ threads: running })), NOW)[0]).toMatchObject({ tier: 'working', line: 'Landing the last three lanes, then the gate' })
  })

  it('a batch archived at its end still says it finished: the count with no names', () => {
    expect(pageRows(box(finished({ landed: landed([], 6) })), NOW)[0]).toMatchObject({ tier: 'finished', line: 'Landed 6 threads', at: NOW - HOUR })
  })

  it('one that landed nothing says the master’s own words only if it wrote them after the finish, else that it finished', () => {
    // the status is older than the finish: beside the check it would read as the batch's end
    expect(pageRows(box(finished({ landed: landed([], 0), lineAt: NOW - 2 * HOUR })), NOW)[0]).toMatchObject({ tier: 'finished', line: 'Finished', at: NOW - HOUR })
    expect(pageRows(box(finished({ landed: landed([], 0), line: 'All five reports are in', lineAt: NOW - 30 * MIN })), NOW)[0]).toMatchObject({ line: 'All five reports are in', at: NOW - HOUR })
    expect(pageRows(box(finished({ landed: landed([], 0), line: null, lineAt: null })), NOW)[0]).toMatchObject({ line: 'Finished' })
  })

  it('says one, two, or two and the rest, cut at a word', () => {
    expect(landedLine(landed(['Settings sheet']))).toBe('Landed Settings sheet')
    expect(landedLine(landed(['Settings sheet'], 5))).toBe('Landed Settings sheet and 4 more')
    expect(landedLine(landed(['Settings sheet', 'Pricing tiers']))).toBe('Landed Settings sheet and Pricing tiers')
    expect(landedLine(landed(['Settings sheet', 'Pricing tiers'], 3))).toBe('Landed Settings sheet, Pricing tiers and 1 more')
    expect(landedLine(landed([], 1))).toBe('Landed 1 thread')
    expect(landedLine(landed([], 0))).toBeNull()
    const long = landedLine(landed(['A thread whose title runs on for a very long time indeed, past any row', 'And another whose title is no shorter than the first one was'], 40))!
    expect(long.length).toBeLessThanOrEqual(LANDED_LINE_MAX)
    expect(long.endsWith('…')).toBe(true)
  })
})

describe('a step of the batch’s end that runs on after the master’s harness died (R1-S8)', () => {
  it('keeps the master listed as at work on the page and in the menu bar, its line the step', () => {
    // The last thread finished, the batch started its tests, and the master's harness died: Stopped, nothing out.
    const stopped = brief({ status: 'stopped', line: null, lineAt: null, threads: [], runningStep: { name: 'Gate', at: NOW - 3 * MIN } })
    expect(pageRows(box(stopped), NOW)).toMatchObject([{ id: 'm1', tier: 'working', mark: 'working', line: 'Tests running' }])
    expect(masterRows(box(stopped), NOW)).toMatchObject([{ id: 'm1', says: 'Tests running', needsHim: false }])
    // The step ends: nothing of it runs, and it is no longer listed.
    expect(pageRows(box({ ...stopped, runningStep: undefined }), NOW)).toEqual([])
    expect(masterRows(box({ ...stopped, runningStep: undefined }), NOW)).toEqual([])
  })

  it('a failed step reads as the board says it: Tests failed, while Run again still names the stored step', () => {
    const rows = pageRows(box(brief({ failedStep: { name: 'Gate', at: NOW - MIN }, readAt: 0 })), NOW)
    expect(rows[0].needs).toMatchObject([{ kind: 'step', title: 'Tests failed', step: 'Gate' }])
  })
})

it('the menu mark and Masters page agree when agents await a reply under running roots', () => {
  const hosts = box(brief({ status: 'running', asks: true, threads: [{ id: 'c', title: 'Build', host: 'box', status: 'running', asks: true }] }))
  expect(masterRows(hosts, NOW)[0].needsHim).toBe(true)
  expect(pageRows(hosts, NOW)[0].needs.map(n => n.kind)).toEqual(['ask', 'thread'])
})
