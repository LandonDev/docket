import { describe, expect, it } from 'vitest'
import { MasterBriefSchema } from './contract-batch'
import type { SessionMeta } from './events'
import { anyNeeds } from './mastersRules'
import type { Eta } from './contract-eta'
import { finishOf } from './mastersRules'
import { MENU_LINE_MAX, ackMaster, adoptBrief, ageWords, blockedOf, briefOfBatch, briefOfMeta, dropDirect, finishWords, foldMasterPush, foldOut, landedOf, masterFailure, masterLive, masterRows, mergeThreads, needWords, needsHim, needsOf, nextExpiry, reconcileThreads, trayMenu, type HeldMaster, type MastersByHost } from './mastersMenu'

const NOW = 1_800_000_000_000
const MIN = 60_000
/** An age as a row says it: its words held together, so a wrapped line keeps it whole. */
const AGO4 = '(4\u00A0min\u00A0ago)'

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

const meta = (over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id: 'm1', parentId: null, title: 'Docket Philosophy', status: 'watching', archived: false, isMaster: true, updatedAt: NOW - MIN, readAt: NOW, ...over }) as SessionMeta

const thread = (over: Partial<SessionMeta> = {}): SessionMeta => meta({ id: 'c1', isMaster: false, masterId: 'm1', title: 'Build the board', status: 'running', ...over })

const hostsOf = (...briefs: HeldMaster[]): MastersByHost => new Map([['box', new Map(briefs.map((b) => [b.id, b]))]])
const twoHosts = (...onMac: HeldMaster[]): MastersByHost => new Map([['mac', new Map(onMac.map((b) => [b.id, b]))], ['box', new Map()]])

const child = (over: Record<string, unknown> = {}) => ({ sessionId: 'c1', environmentId: 'box', title: 'Build the board', status: 'running', threadType: null, provider: 'claude', model: 'm', ...over })
const step = (over: Record<string, unknown> = {}) => ({ id: 's', name: 'Gate', kind: 'gate', status: 'failed', detail: '', at: NOW - MIN, endedAt: NOW - MIN, log: [], ...over })
type BatchPart = Parameters<typeof briefOfBatch>[0]
const batch = (over: Record<string, unknown> = {}) => ({ masterId: 'm1', steps: [], needs: [], children: [], ...over }) as unknown as BatchPart & { masterId: string }

describe('needsHim', () => {
  it('says a needs-you item first, in its own title', () => {
    const b = brief({ needs: [{ id: 'n1', title: 'Pick a board look', at: NOW }], status: 'waiting', failedStep: { name: 'Gate', at: NOW } })
    expect(needsHim(b, NOW)).toBe('Pick a board look')
  })

  it('drops an expired item at once', () => {
    expect(needsHim(brief({ needs: [{ id: 'n1', title: 'Enter the code', at: NOW - MIN, expiresAt: NOW - 1 }] }), NOW)).toBeNull()
  })

  it('a question: the master’s own, then a batch thread’s by its title', () => {
    expect(needsHim(brief({ status: 'waiting' }), NOW)).toBe('Needs you')
    const threads = [{ id: 'c0', title: 'Lane A', status: 'running', host: 'box' }, { id: 'c1', title: 'DP M4 Build the board', status: 'waiting', host: 'box' }]
    expect(needsHim(brief({ threads }), NOW)).toBe('DP M4 Build the board needs you')
  })

  it('a failed step calls him until he has seen it', () => {
    const failedStep = { name: 'Gate', at: NOW - MIN }
    expect(needsHim(brief({ failedStep }), NOW)).toBe('Tests failed')
    expect(needsHim(brief({ failedStep, seen: { step: `Gate ${NOW - MIN}` } }), NOW)).toBeNull()
    // the same step failing again later is a new failure
    expect(needsHim(brief({ failedStep: { name: 'Gate', at: NOW }, seen: { step: `Gate ${NOW - MIN}` } }), NOW)).toBe('Tests failed')
  })

  it('a failed turn is his until seen; a usage cap never is', () => {
    const failure = { summary: 'The harness died mid-turn', cap: false }
    expect(needsHim(brief({ failure }), NOW)).toBe('The harness died mid-turn')
    expect(needsHim(brief({ failure, seen: { turn: 'The harness died mid-turn' } }), NOW)).toBeNull()
    expect(needsHim(brief({ failure: { summary: 'Fable limit reached', cap: true } }), NOW)).toBeNull()
  })

  it('nothing for a master at work', () => {
    expect(needsHim(brief(), NOW)).toBeNull()
  })
})

describe('needsOf', () => {
  it('lists every thing only he can do, in the order needsHim says them', () => {
    const b = brief({
      status: 'waiting',
      needs: [{ id: 'n1', title: 'Pick a board look', detail: 'Three looks, in the thread', at: NOW }, { id: 'n2', title: 'Enter the code', at: NOW }, { id: 'old', title: 'Gone', at: NOW, expiresAt: NOW - 1 }],
      threads: [{ id: 'c0', title: 'Lane A', status: 'running', host: 'box' }, { id: 'c1', title: 'Lane B', status: 'waiting', host: 'mac' }],
      failedStep: { name: 'Gate', at: NOW - MIN },
      failure: { summary: 'The harness died mid-turn', cap: false }
    })
    const needs = needsOf(b, NOW)
    expect(needs).toEqual([
      { kind: 'item', id: 'n1', title: 'Pick a board look', detail: 'Three looks, in the thread', at: NOW },
      { kind: 'item', id: 'n2', title: 'Enter the code', at: NOW },
      { kind: 'ask' },
      { kind: 'thread', id: 'c1', host: 'mac', title: 'Lane B' },
      { kind: 'step', name: 'Gate', at: NOW - MIN },
      { kind: 'failure', summary: 'The harness died mid-turn' }
    ])
    expect(needs.map(needWords)).toEqual(['Pick a board look', 'Enter the code', 'Needs you', 'Lane B needs you', 'Tests failed', 'The harness died mid-turn'])
    expect(needsHim(b, NOW)).toBe(needWords(needs[0]))
  })

  it('leaves out a failure he has seen, and a usage cap', () => {
    const failedStep = { name: 'Gate', at: NOW - MIN }
    expect(needsOf(brief({ failedStep, seen: { step: `Gate ${NOW - MIN}` }, failure: { summary: 'Fable limit reached', cap: true } }), NOW)).toEqual([])
  })

  it('leaves out the ask and the threads a caller says he cleared, and nothing else', () => {
    const b = brief({
      status: 'waiting',
      needs: [{ id: 'n1', title: 'Pick a board look', at: NOW }],
      threads: [{ id: 'c1', title: 'Lane B', status: 'waiting', host: 'mac' }, { id: 'c2', title: 'Lane C', status: 'waiting', host: 'mac' }],
      failedStep: { name: 'Gate', at: NOW - MIN }
    })
    expect(needsOf(b, NOW, { ask: true, thread: (t) => t.id === 'c1' }).map(needWords)).toEqual(['Pick a board look', 'Lane C needs you', 'Tests failed'])
    expect(needsOf(b, NOW, {})).toEqual(needsOf(b, NOW))
  })

  it('leaves out its own failed turn once he cleared it, and keeps a raised item and a failed step', () => {
    const b = brief({
      status: 'error',
      needs: [{ id: 'n1', title: 'Pick a board look', at: NOW }],
      failedStep: { name: 'Gate', at: NOW - MIN },
      failure: { summary: 'The harness died mid-turn', cap: false }
    })
    expect(needsOf(b, NOW).map((n) => n.kind)).toEqual(['item', 'step', 'failure'])
    expect(needsOf(b, NOW, { failure: true }).map((n) => n.kind)).toEqual(['item', 'step'])
    expect(needsOf(b, NOW, { ask: true }).map((n) => n.kind)).toEqual(['item', 'step', 'failure'])
  })
})

describe('ackMaster', () => {
  it('his press on the row sees both failures; Run again sees the failed step alone', () => {
    const failed = brief({ failedStep: { name: 'Gate', at: NOW - MIN }, failure: { summary: 'The harness died mid-turn', cap: false } })
    const all = hostsOf({ ...failed })
    expect(ackMaster(all, 'box', 'm1')).toBe(true)
    expect(needsOf(all.get('box')!.get('m1')!, NOW)).toEqual([])
    const step = hostsOf({ ...failed })
    expect(ackMaster(step, 'box', 'm1', 'step')).toBe(true)
    // the turn's failure, which he has not looked at, still calls him
    expect(needsOf(step.get('box')!.get('m1')!, NOW)).toEqual([{ kind: 'failure', summary: 'The harness died mid-turn' }])
    expect(ackMaster(step, 'box', 'nobody', 'step')).toBe(false)
  })
})

describe('anyNeeds', () => {
  it('is true while any master on any host needs him, a sub-master included, and false while masters only work', () => {
    expect(anyNeeds(hostsOf(brief(), brief({ id: 'm2', status: 'waiting' })), NOW)).toBe(true)
    expect(anyNeeds(twoHosts(brief({ parent: 'top', needs: [{ id: 'n', title: 'Pick', at: NOW }] })), NOW)).toBe(true)
    expect(anyNeeds(hostsOf(brief()), NOW)).toBe(false)
    expect(anyNeeds(hostsOf(brief({ needs: [{ id: 'n', title: 'Gone', at: NOW, expiresAt: NOW - 1 }] })), NOW)).toBe(false)
    expect(anyNeeds(new Map(), NOW)).toBe(false)
  })
})

describe("a batch's finish in a master's brief", () => {
  const CT = 'America/Chicago'
  /** 2027-01-15, 2:00 AM Central. */
  const eta = (minutes: number, over: Partial<Eta> = {}): Eta => ({ at: NOW + minutes * MIN, low: NOW, high: NOW + 2 * minutes * MIN, asOf: NOW, basis: { from: 'history', samples: 9 }, ...over })

  it('is said first on a working master row, on the reading computer clock, then its status and that status age', () => {
    const [row] = masterRows(hostsOf(brief({ eta: eta(100) })), NOW, CT)
    expect(row.says).toBe(`Done\u00A0about\u00A03:40\u00A0AM. Landing the last three lanes, then the gate ${AGO4}`)
    expect(masterRows(hostsOf(brief({ eta: eta(100), line: null, lineAt: null, status: 'running' })), NOW, CT)[0].says).toBe('Done\u00A0about\u00A03:40\u00A0AM')
    // A long status still fits the menu's two lines with the finish before it.
    const long = masterRows(hostsOf(brief({ eta: eta(100), line: 'word '.repeat(60) })), NOW, CT)[0].says
    expect(long.length).toBeLessThanOrEqual(MENU_LINE_MAX)
    expect(long.startsWith('Done\u00A0about\u00A03:40\u00A0AM. word')).toBe(true)
    expect(long.endsWith(AGO4)).toBe(true)
  })

  it('says how far it has slipped in the head own words, another day day first, and nothing once its moment has passed', () => {
    expect(finishWords(eta(100, { slip: 45 * MIN }), NOW, CT)).toBe('Done about 3:40 AM, 45 min later than planned')
    expect(finishWords(eta(100), NOW, CT)).toBe('Done about 3:40 AM')
    const lone = (over: Partial<Eta>, minutes = 100): string => masterRows(hostsOf(brief({ eta: eta(minutes, over), line: null, lineAt: null, status: 'running' })), NOW, CT)[0].says
    expect(lone({ slip: 45 * MIN })).toBe('Done about 3:40 AM, 45 min later than planned'.replace(/ /g, '\u00A0'))
    // 2:00 AM Friday and twenty-three hours: the hour alone from twelve hours off, the day first.
    expect(finishWords(eta(23 * 60), NOW, CT)).toBe('Done about Sat 1 AM')
    // A 1:45 AM estimate that outlived a sleep until 2:00 AM is no time: the row says its state, never "Done about 2:00 AM".
    expect(lone({}, -15)).not.toContain('Done')
    expect(lone({}, -1)).toContain('Done')
  })

  it('is not said where the row says what he must do or a failure, nor for a master at rest', () => {
    expect(masterRows(hostsOf(brief({ eta: eta(100), needs: [{ id: 'n', title: 'Enter the code Apple sent', at: NOW }] })), NOW, CT)[0].says).not.toContain('Done')
    expect(masterRows(hostsOf(brief({ eta: eta(100), status: 'error', failure: { summary: 'Personal hit its 5-hour limit', cap: true }, threads: [{ id: 'c', title: 'Lane', status: 'running', host: 'box' }] })), NOW, CT)[0].says).toBe('Personal hit its 5-hour limit')
    expect(finishOf(brief({ eta: eta(100), status: 'idle' }))).toBeNull()
    expect(finishOf(brief({ eta: eta(100) }))?.at).toBe(NOW + 100 * MIN)
    expect(finishOf(brief())).toBeNull()
  })

  it('follows the host: a master-eta push sets it, moves it and takes it away, and says nothing when it reads the same', () => {
    const hosts = hostsOf(brief())
    expect(foldMasterPush(hosts, 'box', { push: 'master-eta', masterId: 'm1', eta: eta(100) }, NOW)).toBe('changed')
    expect(hosts.get('box')!.get('m1')!.eta?.at).toBe(NOW + 100 * MIN)
    // The same time worked out again is no change; lateness beginning is.
    expect(foldMasterPush(hosts, 'box', { push: 'master-eta', masterId: 'm1', eta: eta(100, { asOf: NOW + MIN }) }, NOW)).toBe('none')
    expect(foldMasterPush(hosts, 'box', { push: 'master-eta', masterId: 'm1', eta: eta(100, { slip: 5 * MIN }) }, NOW)).toBe('changed')
    expect(foldMasterPush(hosts, 'box', { push: 'master-eta', masterId: 'm1', eta: eta(130) }, NOW)).toBe('changed')
    // The master's own meta moving keeps it; the host taking it away removes it.
    foldMasterPush(hosts, 'box', { push: 'session', session: meta({ status: 'running' }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.eta?.at).toBe(NOW + 130 * MIN)
    expect(foldMasterPush(hosts, 'box', { push: 'master-eta', masterId: 'm1', eta: null }, NOW)).toBe('changed')
    expect('eta' in hosts.get('box')!.get('m1')!).toBe(false)
    expect(foldMasterPush(hosts, 'box', { push: 'master-eta', masterId: 'm1', eta: null }, NOW)).toBe('none')
    // Another host's word, or a master this side does not hold, changes nothing.
    expect(foldMasterPush(hosts, 'mac', { push: 'master-eta', masterId: 'm1', eta: eta(5) }, NOW)).toBe('none')
    expect(foldMasterPush(hosts, 'box', { push: 'master-eta', masterId: 'other', eta: eta(5) }, NOW)).toBe('none')
  })

  it('takes a line its host read only late: a master-line push sets the line and its time, the same again says nothing (G R5-S1)', () => {
    const hosts = hostsOf(brief({ line: null, lineAt: null }))
    expect(foldMasterPush(hosts, 'box', { push: 'master-line', masterId: 'm1', line: 'Two building.', lineAt: NOW - 38 * MIN }, NOW)).toBe('changed')
    expect(masterRows(hosts, NOW, CT)[0].says).toContain('Two building. (38\u00A0min\u00A0ago)')
    expect(foldMasterPush(hosts, 'box', { push: 'master-line', masterId: 'm1', line: 'Two building.', lineAt: NOW - 38 * MIN }, NOW)).toBe('none')
    expect(foldMasterPush(hosts, 'mac', { push: 'master-line', masterId: 'm1', line: 'Elsewhere.', lineAt: NOW }, NOW)).toBe('none')
    expect(foldMasterPush(hosts, 'box', { push: 'master-line', masterId: 'other', line: 'Elsewhere.', lineAt: NOW }, NOW)).toBe('none')
    expect(hosts.get('box')!.get('m1')!.line).toBe('Two building.')
  })
})

describe('masterRows', () => {
  it('lists a master at work with its own status line and its age', () => {
    expect(masterRows(hostsOf(brief()), NOW)).toEqual([
      { hostId: 'box', id: 'm1', title: 'Docket Philosophy', says: `Landing the last three lanes, then the gate ${AGO4}`, needsHim: false }
    ])
  })

  it('leaves out a master that is idle and needs nothing', () => {
    expect(masterRows(hostsOf(brief({ status: 'idle' })), NOW)).toEqual([])
    // a dead batch he has already looked at
    expect(masterRows(hostsOf(brief({ status: 'idle', failedStep: { name: 'Gate', at: NOW - MIN }, seen: { step: `Gate ${NOW - MIN}` } })), NOW)).toEqual([])
    // a thread its own host says is no longer out
    expect(masterRows(hostsOf(brief({ status: 'idle', threads: [{ id: 'c1', title: 'Lane', status: 'done', host: 'pc', direct: true }] })), NOW)).toEqual([])
  })

  it('lists an idle master whose batch still has a thread out', () => {
    for (const status of ['running', 'queued', 'paused', 'watching']) {
      const rows = masterRows(hostsOf(brief({ status: 'idle', threads: [{ id: 'c1', title: 'Lane', status, host: 'box' }] })), NOW)
      expect(rows.map((r) => r.needsHim), status).toEqual([false])
    }
  })

  it('lists an idle master that needs him', () => {
    const rows = masterRows(hostsOf(brief({ status: 'idle', needs: [{ id: 'n', title: 'Enter the code Apple sent', at: NOW }] })), NOW)
    expect(rows.map((r) => [r.says, r.needsHim])).toEqual([['Enter the code Apple sent', true]])
  })

  it('sorts the masters that need him first, each group by title, across hosts', () => {
    const hosts: MastersByHost = new Map([
      ['mac', new Map([['a', brief({ id: 'a', title: 'zeta' })], ['b', brief({ id: 'b', title: 'Sky', status: 'waiting' })]])],
      ['box', new Map([['c', brief({ id: 'c', title: 'Alpha' })], ['d', brief({ id: 'd', title: 'core', needs: [{ id: 'n', title: 'Approve the release', at: NOW }] })]])]
    ])
    expect(masterRows(hosts, NOW).map((r) => `${r.hostId}:${r.title}`)).toEqual(['box:core', 'mac:Sky', 'box:Alpha', 'mac:zeta'])
  })

  it('says a plain word when the master wrote no status line', () => {
    expect(masterRows(hostsOf(brief({ line: null, lineAt: null, status: 'running' })), NOW)[0].says).toBe('Working')
    // at rest over a batch at work (a queued thread is not done) it is at work too
    const queued = brief({ line: null, lineAt: null, status: 'idle', threads: [{ id: 'c1', title: 'Lane', status: 'queued', host: 'box' }] })
    expect(masterRows(hostsOf(queued), NOW)[0].says).toBe('Working')
    // so is one whose sub-master's batch works, on any host
    const top = brief({ line: null, lineAt: null, status: 'watching' })
    const sub = brief({ id: 'sub', parent: 'm1', status: 'idle', threads: [{ id: 'c1', title: 'Lane', status: 'running', host: 'mac' }] })
    expect(masterRows(new Map([['box', new Map([['m1', top]])], ['mac', new Map([['sub', sub]])]]), NOW).find((r) => r.id === 'm1')?.says).toBe('Working')
    expect(masterRows(hostsOf(top), NOW)[0].says).not.toBe('Working')
    const waits = brief({ line: null, lineAt: null, status: 'idle', threads: [{ id: 'c1', title: 'Lane', status: 'paused', host: 'box' }] })
    expect(masterRows(hostsOf(waits), NOW)[0].says).toBe('Waiting on its batch')
  })

  it('a master he stopped never calls him: off the list with nothing out, "Stopped" with threads out', () => {
    expect(masterRows(hostsOf(brief({ status: 'stopped', line: null, lineAt: null, readAt: 0 })), NOW)).toEqual([])
    const out = brief({ status: 'stopped', line: null, lineAt: null, readAt: 0, threads: [{ id: 'c1', title: 'Lane', status: 'running', host: 'box' }] })
    expect(masterRows(hostsOf(out), NOW)).toMatchObject([{ says: 'Stopped', needsHim: false }])
  })

  it('says a usage cap without calling him', () => {
    const [row] = masterRows(hostsOf(brief({ failure: { summary: 'Fable limit reached on Main', cap: true } })), NOW)
    expect(row).toMatchObject({ says: 'Fable limit reached on Main', needsHim: false })
  })

  it('cuts a long line at a word and keeps its age', () => {
    const line = 'Waiting on the gate queue behind four other merges while the Mac proof of the phone board runs its second set of journeys'
    const { says } = masterRows(hostsOf(brief({ line })), NOW)[0]
    expect(says.length).toBeLessThanOrEqual(MENU_LINE_MAX)
    expect(says.endsWith(`… ${AGO4}`)).toBe(true)
  })
})

describe('ageWords', () => {
  it('reads as the board does', () => {
    expect(ageWords(20_000)).toBe('just now')
    expect(ageWords(38 * MIN)).toBe('38 min ago')
    expect(ageWords(70 * MIN)).toBe('1 hr 10 min ago')
    expect(ageWords(23 * 60 * MIN + 59 * MIN)).toBe('23 hr 59 min ago')
    expect(ageWords(24 * 60 * MIN)).toBe('1 day ago')
    expect(ageWords(74 * 60 * MIN + 12 * MIN)).toBe('3 days ago')
  })
})

describe('masterLive and masterFailure', () => {
  it('a turn that is on or paused, or a batch thread still out', () => {
    expect(masterLive({ status: 'running', threads: [] })).toBe(true)
    expect(masterLive({ status: 'paused', threads: [] })).toBe(true)
    expect(masterLive({ status: 'idle', threads: [] })).toBe(false)
    expect(masterLive({ status: 'idle', threads: [{ id: 'c', title: 't', status: 'queued', host: 'box' }] })).toBe(true)
  })

  it('tells a usage cap from a failure; a bare stop is no failure', () => {
    const failure = (kind: string) => ({ kind, account: null, summary: 'S', cause: 'C' }) as SessionMeta['failure']
    expect(masterFailure({ status: 'error', failure: failure('rate_limited') })).toEqual({ summary: 'S', cap: true })
    expect(masterFailure({ status: 'error', failure: failure('harness_crashed') })).toEqual({ summary: 'S', cap: false })
    expect(masterFailure({ status: 'stopped', failure: null })).toBeNull()
    expect(masterFailure({ status: 'error', failure: null })).toEqual({ summary: 'Failed', cap: false })
    expect(masterFailure({ status: 'idle', failure: null })).toBeNull()
  })
})

describe('briefOfBatch', () => {
  it('names the newest failed step, whatever its place in the rules', () => {
    const steps = [step({ id: 'a', name: 'Land', endedAt: NOW - 5 * MIN }), step({ id: 'b', name: 'Gate', endedAt: NOW - MIN }), step({ id: 'c', name: 'Release', status: 'passed' })]
    expect(briefOfBatch(batch({ steps }), NOW).failedStep).toEqual({ name: 'Gate', at: NOW - MIN })
  })

  it('keeps the threads still out, each with its host', () => {
    const children = [child(), child({ sessionId: 'c2', status: 'idle' }), child({ sessionId: 'c3', status: 'queued', environmentId: 'mac' })]
    expect(briefOfBatch(batch({ children }), NOW).threads).toEqual([
      { id: 'c1', title: 'Build the board', status: 'running', host: 'box' },
      { id: 'c3', title: 'Build the board', status: 'queued', host: 'mac' }
    ])
  })
})

describe('landedOf', () => {
  const children = [child({ sessionId: 'a', title: 'Settings sheet' }), child({ sessionId: 'b', title: 'Pricing tiers', environmentId: 'mac' }), child({ sessionId: 'c', title: 'Icon set' }), child({ sessionId: 'd', title: '' })]

  it('names the newest landings first, two at most, and counts them all', () => {
    expect(landedOf(['a', 'mac:b', 'c', 'd'], children, NOW)).toEqual({ titles: ['Untitled', 'Icon set'], count: 4, at: NOW })
    expect(landedOf(['a', 'mac:b'], children, null)).toEqual({ titles: ['Pricing tiers', 'Settings sheet'], count: 2, at: null })
  })

  it('counts a landing whose thread is gone, and names only the ones still there', () => {
    expect(landedOf(['a', 'archived'], children, NOW)).toEqual({ titles: ['Settings sheet'], count: 2, at: NOW })
    // a batch that archives its threads at its end: its finish and its count are kept
    expect(landedOf(['archived', 'gone'], [], NOW)).toEqual({ titles: [], count: 2, at: NOW })
    expect(landedOf(['a'], undefined, NOW)).toEqual({ titles: [], count: 1, at: NOW })
  })

  it('takes the count from the batch’s own record where the host sends it: a state’s `landed` leaves out a thread it no longer names', () => {
    // a far thread archived at the end is gone from `landed`; the batch recorded three landings
    expect(landedOf(['a'], children, NOW, 3)).toEqual({ titles: ['Settings sheet'], count: 3, at: NOW })
    expect(landedOf([], [], NOW, 2)).toEqual({ titles: [], count: 2, at: NOW })
    expect(briefOfBatch(batch({ children: [child({ status: 'idle' })], landed: ['c1'], landedCount: 4, finishedAt: NOW }), NOW).landed).toEqual({ titles: ['Build the board'], count: 4, at: NOW })
    // an older host sends no count: the names it gave are counted
    expect(landedOf(['a', 'c'], children, NOW)).toMatchObject({ count: 2 })
    expect(landedOf([], children, null, 0)).toBeUndefined()
  })

  it('a batch that finished with nothing landed still says when; one that neither landed nor finished says nothing', () => {
    expect(landedOf([], children, NOW)).toEqual({ titles: [], count: 0, at: NOW })
    expect(landedOf([], children, null)).toBeUndefined()
    expect(landedOf(undefined, undefined, undefined)).toBeUndefined()
  })

  it('is part of what the batch’s state says of a master', () => {
    expect(briefOfBatch(batch({ children: [child({ status: 'idle' })], landed: ['c1'], finishedAt: NOW - MIN }), NOW).landed).toEqual({ titles: ['Build the board'], count: 1, at: NOW - MIN })
    expect(briefOfBatch(batch({ children: [child()] }), NOW).landed).toBeUndefined()
  })
})

describe('blockedOf', () => {
  const children = [child({ sessionId: 'a', title: 'Icon set' }), child({ sessionId: 'b', title: 'Render it', environmentId: 'pc' })]

  it('names the thread that blocks a batch’s end, on its own host or another, with why', () => {
    expect(blockedOf({ sessionId: 'a', why: 'stopped' }, children)).toEqual({ id: 'a', title: 'Icon set', why: 'stopped', host: 'box' })
    expect(blockedOf({ sessionId: 'pc:b', why: 'unreachable', environmentId: 'pc' }, children)).toEqual({ id: 'b', title: 'Render it', why: 'unreachable', host: 'pc' })
    // a thread the host can no longer name still blocks: its id and why, no title
    expect(blockedOf({ sessionId: 'gone', why: 'errored' }, children)).toEqual({ id: 'gone', title: '', why: 'errored' })
  })

  it('says nothing while nothing blocks', () => {
    expect(blockedOf(null, children)).toBeUndefined()
    expect(blockedOf(undefined, children)).toBeUndefined()
  })

  it('follows the batch’s pushes: set, cleared by a null, and left alone by a state that says nothing of it', () => {
    const hosts = hostsOf(brief())
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [child({ status: 'stopped' })], blocked: { sessionId: 'c1', why: 'stopped' } }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.blocked).toEqual({ id: 'c1', title: 'Build the board', why: 'stopped', host: 'box' })
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [child({ status: 'stopped' })] }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.blocked).toMatchObject({ id: 'c1' })
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [child()], blocked: null }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.blocked).toBeUndefined()
  })
})

describe('foldMasterPush', () => {
  it('keeps the landing time through older snapshots and drops it with the landing', () => {
    const hosts = hostsOf(brief())
    const read = () => hosts.get('box')!.get('m1')!.landedAt
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [child()], landed: ['c1'], landedAt: { c1: NOW } }) }, NOW)
    expect(read()).toEqual({ c1: NOW })
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: undefined }) }, NOW)
    expect(read()).toEqual({ c1: NOW })
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [child()], landed: [] }) }, NOW)
    expect(read()).toBeUndefined()
  })

  it('a batch push moves what landed; one with no children (an older host) keeps what was held', () => {
    const hosts = hostsOf(brief())
    expect(foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [child({ status: 'idle' })], landed: ['c1'], finishedAt: NOW }) }, NOW)).toBe('changed')
    expect(hosts.get('box')!.get('m1')!.landed).toEqual({ titles: ['Build the board'], count: 1, at: NOW })
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: undefined }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.landed).toEqual({ titles: ['Build the board'], count: 1, at: NOW })
    // archived at its end: the landing still counts, with no thread left to name
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [], landed: ['c1'], finishedAt: NOW }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.landed).toEqual({ titles: [], count: 1, at: NOW })
  })

  it('a sub-master’s meta names the master above it, and stops when it leaves that batch', () => {
    const hosts = hostsOf(brief())
    foldMasterPush(hosts, 'box', { push: 'session', session: meta({ masterId: 'top' }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.parent).toBe('top')
    foldMasterPush(hosts, 'box', { push: 'session', session: meta() }, NOW)
    expect(hosts.get('box')!.get('m1')!.parent).toBeUndefined()
  })

  it('a master’s meta moves its title and status and keeps what the batch and the notes said', () => {
    const hosts = hostsOf(brief({ needs: [{ id: 'n', title: 'Pick', at: NOW }] }))
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: meta({ title: 'Renamed', status: 'running' }) }, NOW)).toBe('changed')
    expect(hosts.get('box')!.get('m1')).toMatchObject({ title: 'Renamed', status: 'running', line: 'Landing the last three lanes, then the gate', needs: [{ id: 'n' }] })
    expect(MasterBriefSchema.safeParse(hosts.get('box')!.get('m1')).success).toBe(true)
  })

  it('a master this side has not heard of is unknown, so its host is asked once', () => {
    const hosts = hostsOf()
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: meta({ id: 'new' }) }, NOW)).toBe('unknown')
    expect(hosts.get('box')!.has('new')).toBe(true)
  })

  it('an archived or unpinned master leaves', () => {
    const hosts = hostsOf(brief())
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: meta({ archived: true }) }, NOW)).toBe('changed')
    expect(hosts.get('box')!.size).toBe(0)
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: meta({ id: 'other', isMaster: false }) }, NOW)).toBe('none')
  })

  it('a batch thread that starts work puts its idle master at work, and its end takes it off', () => {
    const hosts = hostsOf(brief({ status: 'idle' }))
    expect(masterRows(hosts, NOW)).toEqual([])
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: thread() }, NOW)).toBe('changed')
    expect(masterRows(hosts, NOW)).toHaveLength(1)
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: thread() }, NOW)).toBe('none')
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: thread({ status: 'idle' }) }, NOW)).toBe('changed')
    expect(hosts.get('box')!.get('m1')!.threads).toEqual([])
    expect(masterRows(hosts, NOW)).toEqual([])
  })

  it('a batch thread at rest over its own landing or live subagents keeps its master at work, as watching, by either push', () => {
    const hosts = hostsOf(brief({ status: 'idle' }))
    for (const at of [{ landing: true }, { treeHasLiveWork: true }]) {
      expect(foldMasterPush(hosts, 'box', { push: 'session', session: thread({ status: 'idle', ...at }) }, NOW)).toBe('changed')
      expect(hosts.get('box')!.get('m1')!.threads).toEqual([{ id: 'c1', title: 'Build the board', status: 'watching', host: 'box' }])
      expect(masterRows(hosts, NOW)).toMatchObject([{ id: 'm1', says: expect.stringContaining('Landing the last three lanes') }])
      foldMasterPush(hosts, 'box', { push: 'session', session: thread({ status: 'idle' }) }, NOW)
      expect(masterRows(hosts, NOW)).toEqual([])
    }
    // the batch's own record says the same of a thread it holds at rest but not done
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [child({ status: 'done', busy: true })] }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.threads).toEqual([{ id: 'c1', title: 'Build the board', status: 'watching', host: 'box' }])
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [child({ status: 'done' })] }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.threads).toEqual([])
  })

  it('a batch thread that waits on him is the master’s question, from any host', () => {
    const hosts = twoHosts(brief())
    expect(foldMasterPush(hosts, 'box', { push: 'sessions', sessions: [thread({ status: 'waiting' })] }, NOW)).toBe('changed')
    expect(needsHim(hosts.get('mac')!.get('m1')!, NOW)).toBe('Build the board needs you')
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: thread({ status: 'running' }) }, NOW)).toBe('changed')
    expect(needsHim(hosts.get('mac')!.get('m1')!, NOW)).toBeNull()
  })

  it('a thread’s own host is believed over its master’s older record of it', () => {
    const hosts = twoHosts(brief())
    foldMasterPush(hosts, 'box', { push: 'session', session: thread({ status: 'waiting' }) }, NOW)
    // the Mac's batch still holds the thread as running: the question stays
    foldMasterPush(hosts, 'mac', { push: 'batch', state: batch({ children: [child({ status: 'running' })] }) }, NOW)
    expect(needsHim(hosts.get('mac')!.get('m1')!, NOW)).toBe('Build the board needs you')
    // answered, the thread ends its turn; the Mac's record still says waiting: the question does not come back
    foldMasterPush(hosts, 'box', { push: 'session', session: thread({ status: 'idle' }) }, NOW)
    foldMasterPush(hosts, 'mac', { push: 'batch', state: batch({ children: [child({ status: 'waiting' })] }) }, NOW)
    expect(needsHim(hosts.get('mac')!.get('m1')!, NOW)).toBeNull()
    expect(masterLive(hosts.get('mac')!.get('m1')!)).toBe(true) // the master's own turn
    // gone from the batch, it is forgotten
    foldMasterPush(hosts, 'mac', { push: 'batch', state: batch({ children: [] }) }, NOW)
    expect(hosts.get('mac')!.get('m1')!.threads).toEqual([])
  })

  it('a thread on a host this side holds no briefs of still reaches its master', () => {
    const hosts: MastersByHost = new Map([['mac', new Map([['m1', brief()]])]])
    expect(foldMasterPush(hosts, 'pc', { push: 'session', session: thread({ status: 'waiting' }) }, NOW)).toBe('changed')
    expect(needsHim(hosts.get('mac')!.get('m1')!, NOW)).toBe('Build the board needs you')
  })

  it('what its own host said of a thread outlives a refill of the master\u2019s host and the thread\u2019s removal', () => {
    const hosts = twoHosts(brief())
    // the box's thread answered and ended; the Mac's record still says it waits
    foldMasterPush(hosts, 'box', { push: 'session', session: thread({ status: 'idle' }) }, NOW)
    const record = { ...brief(), threads: [{ id: 'c1', title: 'Build the board', status: 'waiting', host: 'box' }] }
    hosts.get('mac')!.set('m1', adoptBrief(record, hosts.get('mac')!.get('m1')))
    expect(needsHim(hosts.get('mac')!.get('m1')!, NOW)).toBeNull()
    // deleted on its own host while the record still lists it
    foldMasterPush(hosts, 'box', { push: 'session', session: thread({ status: 'waiting' }) }, NOW)
    foldMasterPush(hosts, 'box', { push: 'session-removed', sessionIds: ['c1'] }, NOW)
    foldMasterPush(hosts, 'mac', { push: 'batch', state: batch({ children: [child({ status: 'waiting' })] }) }, NOW)
    expect(needsHim(hosts.get('mac')!.get('m1')!, NOW)).toBeNull()
  })

  it('a removal on the thread\u2019s own host stands against the record even when only the record had been heard', () => {
    // the Mac's brief supplied the box's waiting thread; the box never pushed its meta
    const hosts = twoHosts(brief({ status: 'idle', threads: [{ id: 'c1', title: 'Build the board', status: 'waiting', host: 'box' }] }))
    expect(foldMasterPush(hosts, 'box', { push: 'session-removed', sessionIds: ['c1'] }, NOW)).toBe('changed')
    expect(masterRows(hosts, NOW)).toEqual([])
    // the Mac's stale batch frame still lists it as waiting
    foldMasterPush(hosts, 'mac', { push: 'batch', state: batch({ children: [child({ status: 'waiting' })] }) }, NOW)
    expect(masterRows(hosts, NOW)).toEqual([])
    // once the record lets go, so does this side
    foldMasterPush(hosts, 'mac', { push: 'batch', state: batch({ children: [] }) }, NOW)
    expect(hosts.get('mac')!.get('m1')!.threads).toEqual([])
  })

  it('mergeThreads keeps a thread\u2019s own word only while it is out, or the record says so against it', () => {
    const own = (status: string) => ({ id: 'c1', title: 'T', status, host: 'box', direct: true })
    const rec = (status: string) => ({ id: 'c1', title: 'T', status, host: 'box' })
    expect(mergeThreads([rec('waiting')], [own('running')])).toEqual([own('running')])
    expect(mergeThreads([rec('waiting')], [own('done')])).toEqual([own('done')])
    expect(mergeThreads([], [own('running')])).toEqual([own('running')])
    expect(mergeThreads([], [own('done')])).toEqual([])
    expect(mergeThreads([rec('running')], [{ ...rec('waiting') }])).toEqual([rec('running')])
  })

  it('a thread moved to another master, or out of every batch, leaves the one that held it', () => {
    const hosts = hostsOf(brief({ status: 'idle', threads: [{ id: 'c1', title: 'Build the board', status: 'running', host: 'box' }] }), brief({ id: 'm2', status: 'idle' }))
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: thread({ masterId: 'm2' }) }, NOW)).toBe('changed')
    expect(hosts.get('box')!.get('m1')!.threads).toEqual([])
    expect(hosts.get('box')!.get('m2')!.threads.map((t) => t.id)).toEqual(['c1'])
    expect(foldMasterPush(hosts, 'box', { push: 'session', session: thread({ masterId: null }) }, NOW)).toBe('changed')
    expect(hosts.get('box')!.get('m2')!.threads).toEqual([])
  })

  it('a sub-master\u2019s meta moves its own row and its place in its parent\u2019s batch', () => {
    const sub = (over: Partial<SessionMeta> = {}): SessionMeta => meta({ id: 'sub', title: 'Sub-master', masterId: 'm1', status: 'idle', ...over })
    for (const hosts of [hostsOf(brief({ status: 'idle' }), brief({ id: 'sub', title: 'Sub-master', status: 'idle' })), new Map([['mac', new Map([['m1', brief({ status: 'idle' })]])], ['box', new Map([['sub', brief({ id: 'sub', title: 'Sub-master', status: 'idle' })]])]]) as MastersByHost]) {
      const parent = (): HeldMaster => [...hosts.values()].flatMap((m) => [...m.values()]).find((b) => b.id === 'm1')!
      expect(foldMasterPush(hosts, 'box', { push: 'session', session: sub({ status: 'waiting' }) }, NOW)).toBe('changed')
      expect(needsHim(parent(), NOW)).toBe('Sub-master needs you')
      expect(masterRows(hosts, NOW).map((r) => r.id).sort()).toEqual(['m1', 'sub'])
      foldMasterPush(hosts, 'box', { push: 'session', session: sub({ status: 'running' }) }, NOW)
      expect(needsHim(parent(), NOW)).toBeNull()
      expect(masterLive(parent())).toBe(true)
      // unpinned, it stays a thread of the batch; archived, it leaves both
      foldMasterPush(hosts, 'box', { push: 'session', session: sub({ status: 'running', isMaster: false }) }, NOW)
      expect(masterRows(hosts, NOW).map((r) => r.id)).toEqual(['m1'])
      foldMasterPush(hosts, 'box', { push: 'session', session: sub({ status: 'running', isMaster: false, archived: true }) }, NOW)
      expect(masterRows(hosts, NOW)).toEqual([])
    }
  })

  it('reconcileThreads takes a host\u2019s whole word of its threads in other hosts\u2019 batches', () => {
    // before the link dropped the box said c1 waits; c2 was only in the Mac's record
    const hosts = twoHosts(brief({ status: 'idle', threads: [{ id: 'c1', title: 'Build the board', status: 'waiting', host: 'box', direct: true }, { id: 'c2', title: 'Lane B', status: 'running', host: 'box' }, { id: 'p1', title: 'On the PC', status: 'running', host: 'pc' }] }))
    // back up, the box names only c3: c1 was answered and ended, c2 ended, c3 asks
    reconcileThreads(hosts, 'box', [{ id: 'c3', title: 'Lane C', status: 'waiting', masterId: 'm1' }, { id: 'x', title: 'Another batch', status: 'running', masterId: 'elsewhere' }])
    const held = hosts.get('mac')!.get('m1')!
    expect(held.threads).toEqual([
      { id: 'p1', title: 'On the PC', status: 'running', host: 'pc' },
      { id: 'c1', title: 'Build the board', status: 'done', host: 'box', direct: true },
      { id: 'c2', title: 'Lane B', status: 'done', host: 'box', direct: true },
      { id: 'c3', title: 'Lane C', status: 'waiting', host: 'box', direct: true }
    ])
    expect(needsHim(held, NOW)).toBe('Lane C needs you')
    // the Mac's stale record cannot bring c1's question back
    foldMasterPush(hosts, 'mac', { push: 'batch', state: batch({ children: [child({ status: 'waiting' }), child({ sessionId: 'c3', title: 'Lane C', status: 'running' })] }) }, NOW)
    expect(needsHim(hosts.get('mac')!.get('m1')!, NOW)).toBe('Lane C needs you')
    // a host's word never touches its own masters' rows
    const same = hostsOf(brief({ threads: [{ id: 'c1', title: 'T', status: 'running', host: 'box' }] }))
    reconcileThreads(same, 'box', [])
    expect(same.get('box')!.get('m1')!.threads).toHaveLength(1)
  })

  it('dropDirect lets go of a host\u2019s word of threads on other hosts\u2019 masters and names those hosts', () => {
    const hosts = twoHosts(brief())
    foldMasterPush(hosts, 'box', { push: 'session', session: thread({ status: 'waiting' }) }, NOW)
    expect(dropDirect(hosts, 'box')).toEqual(['mac'])
    expect(hosts.get('mac')!.get('m1')!.threads).toEqual([])
    expect(dropDirect(hosts, 'box')).toEqual([])
  })

  describe('a failure he has seen', () => {
    const failed = batch({ steps: [step()] })

    it('reading the master while it holds a failed step puts it out, and other news does not light it again', () => {
      const hosts = hostsOf(brief({ status: 'paused', updatedAt: NOW - 5 * MIN, readAt: NOW - 10 * MIN }))
      foldMasterPush(hosts, 'box', { push: 'batch', state: failed }, NOW)
      expect(needsHim(hosts.get('box')!.get('m1')!, NOW)).toBe('Tests failed')
      // he opens the master: the read mark moves forward (never past the thread's own last move)
      foldMasterPush(hosts, 'box', { push: 'session', session: meta({ status: 'paused', updatedAt: NOW - 5 * MIN, readAt: NOW - 5 * MIN }) }, NOW)
      expect(needsHim(hosts.get('box')!.get('m1')!, NOW)).toBeNull()
      // a batch thread completes: the host marks the master unread (readAt 0). The failure he saw stays seen.
      foldMasterPush(hosts, 'box', { push: 'session', session: meta({ status: 'paused', updatedAt: NOW, readAt: 0 }) }, NOW)
      expect(needsHim(hosts.get('box')!.get('m1')!, NOW)).toBeNull()
      // a step failing after that is new
      foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ steps: [step({ endedAt: NOW })] }) }, NOW)
      expect(needsHim(hosts.get('box')!.get('m1')!, NOW)).toBe('Tests failed')
    })

    it('a press on its row sees it too; a failure that clears is forgotten', () => {
      const hosts = hostsOf(brief({ readAt: 0 }))
      foldMasterPush(hosts, 'box', { push: 'batch', state: failed }, NOW)
      expect(ackMaster(hosts, 'box', 'm1')).toBe(true)
      expect(needsHim(hosts.get('box')!.get('m1')!, NOW)).toBeNull()
      expect(ackMaster(hosts, 'box', 'nobody')).toBe(false)
      foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ steps: [step({ status: 'passed' })] }) }, NOW)
      expect(hosts.get('box')!.get('m1')!.seen).toEqual({ step: undefined, turn: undefined })
    })

    it('a master first met already read is taken as seen; one met unread calls him', () => {
      const withStep = { ...brief(), failedStep: { name: 'Gate', at: NOW - MIN } }
      expect(needsHim(adoptBrief({ ...withStep, updatedAt: NOW - MIN, readAt: NOW - MIN }), NOW)).toBeNull()
      expect(needsHim(adoptBrief({ ...withStep, updatedAt: NOW, readAt: 0 }), NOW)).toBe('Tests failed')
      // a late read mark for an older look leaves the master unread, and sees nothing
      const held = adoptBrief({ ...withStep, updatedAt: NOW, readAt: 0 })
      expect(needsHim(adoptBrief({ ...withStep, updatedAt: NOW, readAt: NOW - 5 * MIN }, held), NOW)).toBe('Tests failed')
      const hosts = hostsOf(held)
      foldMasterPush(hosts, 'box', { push: 'session', session: meta({ updatedAt: NOW, readAt: NOW - 5 * MIN }) }, NOW)
      expect(needsHim(hosts.get('box')!.get('m1')!, NOW)).toBe('Tests failed')
      // a refill keeps what he had seen
      const seen = adoptBrief({ ...withStep, updatedAt: NOW - MIN, readAt: NOW - MIN })
      expect(needsHim(adoptBrief({ ...withStep, updatedAt: NOW, readAt: 0 }, seen), NOW)).toBeNull()
      // he read it on another screen while the link was down: the refill's newer read mark counts
      const unseen = adoptBrief({ ...withStep, updatedAt: NOW - MIN, readAt: 0 })
      expect(needsHim(unseen, NOW)).toBe('Tests failed')
      expect(needsHim(adoptBrief({ ...withStep, updatedAt: NOW - MIN, readAt: NOW - MIN }, unseen), NOW)).toBeNull()
    })
  })

  it('notes move the status line and its time only when the line moved', () => {
    const hosts = hostsOf(brief())
    const doc = (state: string) => ({ text: `## Goal\n\nx\n\n## State\n\n${state}\n- more`, updatedAt: NOW })
    expect(foldMasterPush(hosts, 'box', { push: 'notes', sessionId: 'm1', doc: doc('Landing the last three lanes, then the gate') }, NOW)).toBe('none')
    expect(foldMasterPush(hosts, 'box', { push: 'notes', sessionId: 'm1', doc: doc('Gate running') }, NOW)).toBe('changed')
    expect(hosts.get('box')!.get('m1')).toMatchObject({ line: 'Gate running', lineAt: NOW })
    expect(foldMasterPush(hosts, 'box', { push: 'notes', sessionId: 'nobody', doc: doc('x') }, NOW)).toBe('none')
  })

  it('the batch moves the needs-you items, the failed step and the threads out', () => {
    const hosts = hostsOf(brief())
    const state = batch({ steps: [step()], needs: [{ id: 'n', title: 'Approve the release', at: NOW }, { id: 'old', title: 'Gone', at: NOW, expiresAt: NOW - 1 }], children: [child({ status: 'waiting' })] })
    expect(foldMasterPush(hosts, 'box', { push: 'batch', state }, NOW)).toBe('changed')
    expect(hosts.get('box')!.get('m1')).toMatchObject({
      needs: [{ id: 'n' }],
      failedStep: { name: 'Gate', at: NOW - MIN },
      threads: [{ id: 'c1', title: 'Build the board', status: 'waiting', host: 'box' }]
    })
  })

  it('a removed thread takes its master, or its place in a batch, with it', () => {
    const hosts = hostsOf(brief({ threads: [{ id: 'c1', title: 'Child', status: 'waiting', host: 'box' }] }), brief({ id: 'm2' }))
    expect(foldMasterPush(hosts, 'box', { push: 'session-removed', sessionIds: ['c1', 'm2'] }, NOW)).toBe('changed')
    expect([...hosts.get('box')!.keys()]).toEqual(['m1'])
    expect(hosts.get('box')!.get('m1')!.threads).toEqual([])
  })

  it('a push about a thread of no master changes nothing', () => {
    expect(foldMasterPush(hostsOf(brief()), 'box', { push: 'session', session: meta({ id: 'x', isMaster: false }) }, NOW)).toBe('none')
    expect(foldMasterPush(hostsOf(brief()), 'pc', { push: 'notes', sessionId: 'm1', doc: { text: '## State\n\nx', updatedAt: NOW } }, NOW)).toBe('none')
  })
})

describe('briefOfMeta', () => {
  it('starts a brief from the meta alone', () => {
    expect(briefOfMeta(meta({ status: 'running' }))).toMatchObject({ id: 'm1', status: 'running', line: null, needs: [], threads: [], failure: null })
  })
})

describe('nextExpiry', () => {
  it('is the soonest needs-you expiry still ahead', () => {
    const hosts = hostsOf(brief({ needs: [{ id: 'a', title: 'A', at: NOW, expiresAt: NOW + 5 * MIN }, { id: 'b', title: 'B', at: NOW, expiresAt: NOW + MIN }, { id: 'c', title: 'C', at: NOW, expiresAt: NOW - MIN }] }))
    expect(nextExpiry(hosts, NOW)).toBe(NOW + MIN)
    expect(nextExpiry(hostsOf(brief()), NOW)).toBeNull()
  })
})

describe('trayMenu', () => {
  const rows = masterRows(hostsOf(brief({ id: 'a', title: 'Alpha' }), brief({ id: 'b', title: 'Sky', status: 'waiting' })), NOW)

  it('needs-him rows, a rule, the rest, a rule, the door', () => {
    expect(trayMenu(rows, { app: 'Docket' })).toEqual([
      { kind: 'master', hostId: 'box', id: 'b', label: 'Sky', sublabel: 'Needs you' },
      { kind: 'separator' },
      { kind: 'master', hostId: 'box', id: 'a', label: 'Alpha', sublabel: `Landing the last three lanes, then the gate ${AGO4}` },
      { kind: 'separator' },
      { kind: 'open', label: 'Open Docket' }
    ])
  })

  it('puts Capture over the door where this computer has it, with the masters setting off too', () => {
    expect(trayMenu(rows, { app: 'Docket', capture: true }).slice(-2)).toEqual([{ kind: 'capture', label: 'Capture' }, { kind: 'open', label: 'Open Docket' }])
    expect(trayMenu(rows, { app: 'Docket', masters: false, capture: true })).toEqual([{ kind: 'capture', label: 'Capture' }, { kind: 'open', label: 'Open Docket' }])
    expect(trayMenu(rows, { app: 'Docket' }).some((i) => i.kind === 'capture')).toBe(false)
  })

  it('says so with no masters at work, and a down host in its one state', () => {
    expect(trayMenu([], { app: 'Docket', away: ['The box is offline', 'Mac mini no longer lets this computer in'] })).toEqual([
      { kind: 'note', label: 'No masters at work' },
      { kind: 'separator' },
      { kind: 'note', label: 'The box is offline' },
      { kind: 'note', label: 'Mac mini no longer lets this computer in' },
      { kind: 'open', label: 'Open Docket' }
    ])
  })

  it('says first who watches this Mac from elsewhere, with his Stop (the sign)', () => {
    expect(trayMenu([], { app: 'Docket', watchedFrom: ['MacBook Pro', 'iPhone', 'MacBook Pro'] }).slice(0, 3)).toEqual([
      { kind: 'note', label: 'Being watched from MacBook Pro and iPhone' },
      { kind: 'stopWatching', label: 'Stop watching' },
      { kind: 'separator' }
    ])
    expect(trayMenu([], { app: 'Docket', watchedFrom: [] })[0]).toEqual({ kind: 'note', label: 'No masters at work' })
  })

  it('is the sign alone while his masters setting is off', () => {
    expect(trayMenu(rows, { app: 'Docket', watchedFrom: ['iPhone'], masters: false })).toEqual([
      { kind: 'note', label: 'Being watched from iPhone' },
      { kind: 'stopWatching', label: 'Stop watching' },
      { kind: 'separator' },
      { kind: 'open', label: 'Open Docket' }
    ])
  })

  it('carries no count anywhere', () => {
    const text = JSON.stringify(trayMenu(rows, { app: 'Docket' }))
    expect(text).not.toMatch(/\b\d+ (masters?|threads?|need)/i)
  })
})

describe('foldOut: a host’s word of its threads in other batches, kept current by its pushes (R1-S3)', () => {
  it('a thread that asks joins or moves; one that settles or is archived leaves; a subagent changes nothing', () => {
    const out = [{ id: 'c1', title: 'Build it', status: 'running', masterId: 'm1' }]
    const asks = foldOut(out, { push: 'session', session: meta({ id: 'c1', isMaster: false, masterId: 'm1', title: 'Build it', status: 'waiting' }) })
    expect(asks).toEqual([{ id: 'c1', title: 'Build it', status: 'waiting', masterId: 'm1' }])
    expect(foldOut(asks, { push: 'sessions', sessions: [meta({ id: 'c1', isMaster: false, masterId: 'm1', status: 'done' })] })).toEqual([])
    expect(foldOut(asks, { push: 'session', session: meta({ id: 'c1', isMaster: false, masterId: 'm1', title: 'Build it', status: 'idle', landing: true }) })).toEqual([{ id: 'c1', title: 'Build it', status: 'watching', masterId: 'm1' }])
    expect(foldOut(asks, { push: 'session', session: meta({ id: 'c1', isMaster: false, masterId: 'm1', status: 'waiting', archived: true }) })).toEqual([])
    expect(foldOut(asks, { push: 'session', session: meta({ id: 's1', parentId: 'c1', status: 'waiting' }) })).toBe(asks)
  })
})

describe('briefOfBatch and the batch push carry a running step (R1-S8)', () => {
  it('names the step running with when it started, and a later push without one drops it', () => {
    const runningState = batch({ steps: [step({ status: 'running', startedAt: NOW - 2 * MIN, endedAt: undefined })] })
    expect(briefOfBatch(runningState, NOW).runningStep).toEqual({ name: 'Gate', at: NOW - 2 * MIN })
    const hosts = hostsOf(brief({ status: 'stopped', threads: [] }))
    foldMasterPush(hosts, 'box', { push: 'batch', state: runningState }, NOW)
    expect(hosts.get('box')!.get('m1')!.runningStep).toEqual({ name: 'Gate', at: NOW - 2 * MIN })
    expect(masterLive(hosts.get('box')!.get('m1')!)).toBe(true)
    foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ steps: [step({ status: 'passed' })] }) }, NOW)
    expect(hosts.get('box')!.get('m1')!.runningStep).toBeUndefined()
  })
})

it('follows a waiting agent on live root pushes, batch pushes and reconnect, clearing only the answered card', () => {
  const hosts = hostsOf(brief())
  const read = () => needsOf(hosts.get('box')!.get('m1')!, NOW).map(n => n.kind)
  const push = (session: SessionMeta) => foldMasterPush(hosts, 'box', { push: 'session', session }, NOW)
  push(meta({ agentAsks: true }))
  push(thread({ agentAsks: true }))
  expect(read()).toEqual(['ask', 'thread'])
  push(meta())
  expect(read()).toEqual(['thread'])
  push(thread())
  expect(read()).toEqual([])
  foldMasterPush(hosts, 'box', { push: 'batch', state: batch({ children: [child({ asks: true })] }) }, NOW)
  expect(read()).toEqual(['thread'])
  const out = foldOut([], { push: 'session', session: thread({ agentAsks: true }) })
  reconcileThreads(hosts, 'mac', out)
  expect(read()).toEqual(['thread'])
  reconcileThreads(hosts, 'mac', [])
  expect(read()).toEqual([])
})
