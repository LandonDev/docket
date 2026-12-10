// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@testing-library/react'
import type { Failure } from '@server/shared/events'
import { emptyAccounts, type AccountsSnapshot } from '@server/shared/accounts'
import { limitLinesOf } from '@server/shared/limitStrip'
import { registry } from '../lib/connection'
import type { EnvironmentStatus } from '../lib/connection/types'
import type { Link } from '../lib/tcserver/store'
import { sessionStore } from '../lib/tcserver/store'
import type { ServerPush, SessionMeta } from '../lib/tcserver/types'
import { resetThreadBatchForTests, useBatchNotices } from '../lib/threadBatch'
import { accountsStore } from '../stores/accounts'
import { workspaceStore } from '../lib/tcserver/workspaces'
import { accountsChunk, limitStripChunk, menuChunk } from '../surfaces/chunks'
import { mountProbe } from '../test/renderProbe'
import { resetLimitShownForTests, useStripSeated } from '../lib/limitShown'
import { GOOGLE_SWITCH_COST } from './GoogleAccountControl'
import { LimitLineView, LimitStrip, accountsWords, switchIdsOf, unbroken, type OfferedPress } from './LimitStrip'
import { UsageMeter } from './UsageMeter'
import { warmMenus } from './menuRows'

// The usage rows draw their popover by its parts, and the strip rides its own chunk: both in hand before a render.
beforeAll(async () => {
  await menuChunk.load()
  warmMenus()
  await limitStripChunk.load()
  await accountsChunk.load()
})

const HOUR = 3_600_000
const now = new Date(2026, 11, 6, 14, 0).getTime()
const RESET = now + 70 * 60_000

type Limit = NonNullable<Failure['limit']>
const failure = (limit: Partial<Limit> = {}, state: 'owed' | 'spent' | null = 'spent'): Failure => ({
  kind: 'rate_limited',
  account: 'main@x.com',
  summary: 's',
  cause: 'c.',
  limit: { window: { model: 'Fable' }, resetsAt: RESET, asOf: now, room: false, ...limit },
  ...(state ? { resume: { made: state === 'spent' ? 3 : 0, state } } : {})
})

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    environmentId: 'local',
    id,
    parentId: null,
    projectId: null,
    workspaceId: null,
    threadType: 'chat',
    planPath: null,
    provider: 'claude',
    model: 'claude-fable-5-2',
    reasoning: 'high',
    agentType: 'implementer',
    title: id,
    cwd: '/tmp',
    status: 'idle',
    pinned: false,
    archived: false,
    permission: 'edits',
    fast: false,
    ultrafast: false,
    context1m: false,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: null,
    nativeId: null,
    account: null,
    createdAt: 1,
    updatedAt: 1,
    ...extra
  }) as SessionMeta

/** A thread stopped on a limit, as the host's meta says it. */
const stopped = (id: string, limit: Partial<Limit> = {}, extra: Partial<SessionMeta> = {}, state: 'owed' | 'spent' | null = 'spent'): SessionMeta =>
  meta(id, { canContinue: true, treeCanContinue: true, failure: failure(limit, state), ...extra })

/** This host's Google accounts, as a test names them. */
let google: { name: string; email: string }[] = []

function snapshot(): AccountsSnapshot {
  const s = emptyAccounts()
  s.updatedAt = 1
  s.providers.antigravity = { pinned: null, owner: 'temp-code', reports: [], profiles: google.map((p) => ({ ...p, createdAt: 1, active: true })) }
  s.providers.claude = {
    pinned: null,
    owner: 'temp-code',
    profiles: [{ name: 'main@x.com', email: 'main@x.com', createdAt: 1, active: true }],
    // Every 5-hour window spent until the reset: the row's own time is RESET.
    reports: [{ profileName: 'main@x.com', windows: [{ label: '5h', usedPercent: 100, resetsAt: RESET, periodMs: 5 * HOUR }, { label: 'Weekly', usedPercent: 40 }] }]
  }
  return s
}

class FakeLink implements Link {
  profile = 'local' as const
  connected = true
  calls: { method: string; params: unknown }[] = []
  constructor(readonly environmentId = 'local') {}
  request<T>(method: string, params?: unknown): Promise<T> {
    this.calls.push({ method, params })
    if (method === 'accounts.list') return Promise.resolve(snapshot() as T)
    if (method === 'session.batch') {
      const ids = (params as { ids: string[] }).ids
      return Promise.resolve({ attempted: ids, succeeded: ids, failed: [] } as T)
    }
    if (method === 'workspace.list' || method === 'project.list') return Promise.resolve([] as T)
    return Promise.resolve(null as T)
  }
  listeners = new Set<(push: ServerPush) => void>()
  onPush(listener: (push: ServerPush) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  onOpen(): () => void {
    return () => {}
  }
  onClose() {
    return () => {}
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

let probe: ReturnType<typeof mountProbe> | null = null
afterEach(() => {
  probe?.unmount()
  probe = null
  google = []
  accountsStore.reset()
  sessionStore.reset()
  workspaceStore.reset()
  resetThreadBatchForTests()
  resetLimitShownForTests()
  vi.restoreAllMocks()
})

const NAMES: Record<string, string> = { local: 'the box', mac: 'the Mac' }

/** A window linked to these hosts (`local` alone unless more are named), with these threads in its store. */
async function linked(threads: SessionMeta[], status: Partial<EnvironmentStatus> = {}, others: Record<string, Partial<EnvironmentStatus>> = {}) {
  vi.spyOn(Date, 'now').mockReturnValue(now)
  const links = new Map<string, FakeLink>([['local', new FakeLink()], ...Object.keys(others).map((id): [string, FakeLink] => [id, new FakeLink(id)])])
  const statuses = new Map<string, EnvironmentStatus>(
    [['local', status] as const, ...Object.entries(others)].map(([id, s]) => [id, { transport: 'open', fresh: true, ...s } as EnvironmentStatus])
  )
  const link = links.get('local')!
  vi.spyOn(registry, 'primary').mockReturnValue(link as unknown as ReturnType<typeof registry.primary>)
  vi.spyOn(registry, 'linkOf').mockImplementation(((id: string) => links.get(id)) as never)
  vi.spyOn(registry, 'statusOf').mockImplementation((id: string) => statuses.get(id) ?? ({ transport: 'offline' } as EnvironmentStatus))
  vi.spyOn(registry, 'statuses').mockReturnValue(statuses)
  vi.spyOn(registry, 'environmentsSnapshot').mockReturnValue([...links.keys()].map((id) => ({ id, name: NAMES[id] })) as never)
  vi.spyOn(registry, 'environment').mockImplementation(((id: string) => (links.has(id) ? { id, name: NAMES[id] } : undefined)) as never)
  accountsStore.attach(link)
  for (const l of links.values()) sessionStore.attach(l)
  for (const thread of threads) sessionStore.adopt(thread)
  await flush()
  return Object.assign(link, { of: (id: string) => links.get(id)! })
}

const blocks = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>('[data-limit]')]
const title = (el: HTMLElement) => el.querySelector('[data-limit-title]')?.textContent ?? ''
const detail = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-limit-detail]')!
const presses = (el: ParentNode) => [...el.querySelectorAll<HTMLButtonElement>('[data-press]')]

describe('LimitLineView', () => {
  const line = (stops: SessionMeta[]) => limitLinesOf(stops, () => '3:10 PM', now)[0]
  const pressesOf = (l: ReturnType<typeof line>, held: string | null = null): OfferedPress[] =>
    (['resume', 'fallback'] as const).flatMap((press) => (l.presses[press].length > 0 ? [{ press, ids: l.presses[press], held }] : []))
  const view = (stops: SessionMeta[], props: Partial<Parameters<typeof LimitLineView>[0]> = {}) => {
    const l = line(stops)
    probe = mountProbe(<LimitLineView line={l} presses={pressesOf(l)} onPress={() => {}} {...props} />)
    return blocks(probe.container)[0]
  }

  it('says what is out and until when, and how many threads stopped', () => {
    const block = view([stopped('a'), stopped('b'), stopped('c')])
    expect(title(block)).toBe('Fable is out until\u00a03:10 PM')
    expect(detail(block).textContent).toBe('3 threads stopped')
    expect(block.getAttribute('aria-label')).toBe('Fable is out until\u00a03:10 PM')
    // No room and no fallback: nothing he can press, so nothing is offered, and nothing calls him in amber.
    expect(presses(block)).toEqual([])
    expect(detail(block).className).toContain('text-muted-foreground')
  })

  it('is amber only while a thread waits for him and a press here would move it', () => {
    const waits = view([stopped('a', { fallback: true }), stopped('b', { fallback: true })])
    expect(detail(waits).textContent).toBe('2 threads stopped')
    expect(detail(waits).className).toContain('text-warning')
    probe!.unmount()
    // The host resumes every thread by itself: muted, whatever is offered.
    const owed = view([stopped('a', { fallback: true }, {}, 'owed'), stopped('b', {}, {}, 'owed')])
    expect(detail(owed).textContent).toBe('2 threads resume then')
    expect(detail(owed).className).toContain('text-muted-foreground')
    expect(detail(owed).className).not.toContain('text-warning')
  })

  it('offers one raised Resume all once the model is back: never Opus for a thread Fable can take', () => {
    const block = view([stopped('a', { room: true, fallback: true }), stopped('b', { room: true, fallback: true })])
    expect(title(block)).toBe('Fable is back')
    expect(presses(block).map((b) => [b.textContent, b.dataset.variant])).toEqual([['Resume all', 'secondary']])
  })

  it('says how many each press moves when the threads split, the second press a ghost', () => {
    const block = view([stopped('a', { room: true }), stopped('b', { fallback: true }), stopped('c', { fallback: true })])
    expect(presses(block).map((b) => [b.textContent, b.dataset.variant])).toEqual([
      ['Resume 1', 'secondary'],
      ['Resume 2 as Opus', 'ghost']
    ])
  })

  it('raises Resume as Opus when it is the only press, and drops "all" for one thread', () => {
    expect(presses(view([stopped('a', { fallback: true })])).map((b) => [b.textContent, b.dataset.variant])).toEqual([['Resume as Opus', 'secondary']])
    probe!.unmount()
    expect(presses(view([stopped('a', { room: true })])).map((b) => b.textContent)).toEqual(['Resume'])
  })

  it('runs the press it is given, and holds both while one runs', () => {
    const onPress = vi.fn()
    const stops = [stopped('a', { room: true }), stopped('b', { fallback: true })]
    const block = view(stops, { onPress })
    fireEvent.click(presses(block)[1])
    expect(onPress).toHaveBeenCalledWith('fallback')
    probe!.unmount()
    const busy = view(stops, { busy: 'resume' })
    expect(presses(busy).map((b) => [b.disabled, b.getAttribute('aria-busy')])).toEqual([[true, 'true'], [true, null]])
  })

  it('names the accounts in words for the hover', () => {
    expect(accountsWords(['a@x.com'])).toBe('On a@x.com')
    expect(accountsWords(['a@x.com', 'b@x.com'])).toBe('On a@x.com and b@x.com')
    expect(accountsWords(['a@x.com', 'b@x.com', 'c@x.com', 'd@x.com'])).toBe('On a@x.com, b@x.com and 2 more')
  })

  it('keeps a clock time whole when the title wraps', () => {
    expect(unbroken('Thu 3:10 PM')).toBe('Thu\u00a03:10\u00a0PM')
  })
})

describe('LimitStrip', () => {
  const UNTIL = `until\u00a0${unbroken('3:10 PM')}`
  const batches = (link: FakeLink) => link.calls.filter((c) => c.method === 'session.batch').map((c) => c.params)

  it('draws nothing while no thread is stopped on a limit', async () => {
    await linked([meta('fine'), meta('cut', { canContinue: true, failure: { kind: 'network', account: null, summary: 's', cause: 'c.' } })])
    probe = mountProbe(<LimitStrip provider="claude" />)
    await probe.act(flush)
    expect(probe.container.innerHTML).toBe('')
  })

  it('draws one block a limit, under the provider its threads take their accounts from', async () => {
    await linked([stopped('a'), stopped('b'), stopped('gpt', { window: '5h' }, { provider: 'codex', model: 'gpt-5.6-sol' })])
    probe = mountProbe(
      <>
        <div data-under="claude"><LimitStrip provider="claude" /></div>
        <div data-under="codex"><LimitStrip provider="codex" /></div>
      </>
    )
    await probe.act(flush)
    const under = (p: string) => blocks(probe!.container.querySelector(`[data-under="${p}"]`)!).map((b) => [title(b), detail(b).textContent])
    expect(under('claude')).toEqual([[`Fable is out ${UNTIL}`, '2 threads stopped']])
    expect(under('codex')).toEqual([[`5-hour usage is out ${UNTIL}`, '1 thread stopped']])
  })

  it('sets two limits of one provider 4px apart on their own padding: 16px between the groups', async () => {
    await linked([stopped('a'), stopped('b', { window: '5h' })])
    probe = mountProbe(<LimitStrip provider="claude" />)
    await probe.act(flush)
    expect(blocks(probe.container)).toHaveLength(2)
    expect(blocks(probe.container)[0].parentElement!.className).toContain('gap-1')
  })

  it('Resume sends one session.batch to the host with the threads that have room, says how many, and says how it went', async () => {
    const link = await linked([stopped('a', { room: true }), stopped('b', { room: true }), stopped('c', { room: false })])
    const notices: unknown[] = []
    const Notices = () => (notices.splice(0, notices.length, ...useBatchNotices()), null)
    probe = mountProbe(
      <>
        <LimitStrip provider="claude" />
        <Notices />
      </>
    )
    await probe.act(flush)
    const [resume] = presses(probe.container)
    // Two of the three it counts: never "all" for a part.
    expect(resume.textContent).toBe('Resume 2')
    await probe.act(async () => {
      fireEvent.click(resume)
      await flush()
    })
    expect(batches(link)).toEqual([{ action: 'continueLimit', ids: ['a', 'b'] }])
    expect(notices).toMatchObject([{ action: 'continueLimit', succeeded: 2, failed: [] }])
  })

  it('Resume as Opus sends the Fable threads the host says can go on', async () => {
    const link = await linked([stopped('a', { fallback: true }), stopped('b', { fallback: true }), stopped('c')])
    probe = mountProbe(<LimitStrip provider="claude" />)
    await probe.act(flush)
    const [opus] = presses(probe.container)
    expect(opus.textContent).toBe('Resume 2 as Opus')
    await probe.act(async () => {
      fireEvent.click(opus)
      await flush()
    })
    expect(batches(link)).toEqual([{ action: 'continueAsFallback', ids: ['a', 'b'] }])
  })

  it('lets go of a thread once it is moving again', async () => {
    const link = await linked([stopped('a', { room: true })])
    probe = mountProbe(<LimitStrip provider="claude" />)
    await probe.act(flush)
    expect(blocks(probe.container)).toHaveLength(1)
    await probe.act(async () => {
      for (const l of link.listeners) l({ push: 'session', session: stopped('a', { room: true }, { status: 'running', canContinue: false }) } as ServerPush)
      // The store tells its listeners once a frame.
      await new Promise((r) => setTimeout(r, 60))
    })
    expect(blocks(probe.container)).toHaveLength(0)
  })

  it('draws no press for a key that may only read, and still says what is out', async () => {
    const readKey = { environmentId: 'local', contract: 3, caps: ['read'], key: { id: 'k', name: 'Laptop' } } as unknown as EnvironmentStatus['lastHello']
    await linked([stopped('a', { room: true })], { lastHello: readKey })
    probe = mountProbe(<LimitStrip provider="claude" />)
    await probe.act(flush)
    const [block] = blocks(probe.container)
    expect(title(block)).toBe('Fable is back')
    expect(presses(block)).toEqual([])
    expect(detail(block).className).toContain('text-muted-foreground')
  })

  it("holds the presses while the host is away, the link's words their tooltip", async () => {
    await linked([stopped('a', { room: true }), stopped('b', { fallback: true })], { transport: 'offline' })
    probe = mountProbe(<LimitStrip provider="claude" />)
    await probe.act(flush)
    const buttons = presses(probe.container)
    expect(buttons.map((b) => [b.textContent, b.disabled])).toEqual([['Resume 1', true], ['Resume 1 as Opus', true]])
    for (const b of buttons) expect(b.closest('[data-held]')).not.toBeNull()
  })

  it('judges each press by the hosts of its own threads: one host away holds nothing another host can do', async () => {
    const link = await linked(
      [stopped('far', { room: true }, { environmentId: 'mac' }), stopped('near', { room: true }), stopped('opus', { fallback: true }, { environmentId: 'mac' })],
      {},
      { mac: { transport: 'offline' } }
    )
    probe = mountProbe(<LimitStrip provider="claude" />)
    await probe.act(flush)
    const [resume, opus] = presses(probe.container)
    // Resume reaches the box's one thread of the three, and goes there alone.
    expect([resume.textContent, resume.disabled]).toEqual(['Resume 1', false])
    // Every thread Opus would move is on the Mac, which is away: that press is held.
    expect([opus.textContent, opus.disabled]).toEqual(['Resume 1 as Opus', true])
    expect(opus.closest('[data-held]')).not.toBeNull()
    await probe.act(async () => {
      fireEvent.click(resume)
      await flush()
    })
    expect(batches(link)).toEqual([{ action: 'continueLimit', ids: ['near'] }])
    expect(batches(link.of('mac'))).toEqual([])
  })

  /** A thread stopped on its Google account's 5-hour window, which the host resumes there at the reset. */
  const agy = (id: string, extra: Partial<SessionMeta> = {}) =>
    stopped(id, {}, { provider: 'antigravity', model: 'gemini-3-pro', failure: { ...failure({ window: '5h' }, 'owed'), account: 'work@env_box' }, ...extra })

  it('offers an Antigravity stop his other Google accounts on its computer, and moves each thread to his pick', async () => {
    google = [{ name: 'work@env_box', email: 'work@school.edu' }, { name: 'home@env_box', email: 'me@gmail.com' }]
    const link = await linked([agy('a'), agy('b')])
    probe = mountProbe(<LimitStrip provider="antigravity" />)
    await probe.act(flush)
    const [block] = blocks(probe.container)
    expect(detail(block).textContent).toBe('2 threads resume then')
    // Nothing is pressed for him: the switch is his, the one press offered.
    expect(presses(block).map((b) => [b.textContent, b.dataset.variant])).toEqual([['Switch account', 'secondary']])
    await probe.act(async () => {
      fireEvent.click(presses(block)[0])
      await vi.waitFor(() => expect(document.querySelector('[role=option]')).not.toBeNull())
    })
    expect(document.querySelector('[data-account-picker]')!.textContent).toContain(GOOGLE_SWITCH_COST)
    const home = [...document.querySelectorAll<HTMLElement>('[role=option]')].find((o) => o.textContent?.includes('me@gmail.com'))!
    await probe.act(async () => {
      fireEvent.click(home)
      await flush()
    })
    const sent = link.calls.filter((c) => c.method === 'session.reroute' || c.method === 'session.continue').map((c) => [c.method, c.params])
    expect(sent).toEqual([
      ['session.reroute', { sessionId: 'a', account: 'home@env_box' }],
      ['session.reroute', { sessionId: 'b', account: 'home@env_box' }],
      ['session.continue', { sessionId: 'a' }],
      ['session.continue', { sessionId: 'b' }]
    ])
  })

  it('moves only the threads a switch may move: a paused tree keeps its thread in the count and off the switch', async () => {
    google = [{ name: 'work@env_box', email: 'work@school.edu' }, { name: 'home@env_box', email: 'me@gmail.com' }]
    const link = await linked([agy('a'), agy('b', { treeHasPaused: true })])
    probe = mountProbe(<LimitStrip provider="antigravity" />)
    await probe.act(flush)
    const [block] = blocks(probe.container)
    expect(detail(block).textContent).toBe('2 threads resume then')
    await probe.act(async () => {
      fireEvent.click(presses(block)[0])
      await vi.waitFor(() => expect(document.querySelector('[role=option]')).not.toBeNull())
    })
    const home = [...document.querySelectorAll<HTMLElement>('[role=option]')].find((o) => o.textContent?.includes('me@gmail.com'))!
    await probe.act(async () => {
      fireEvent.click(home)
      await flush()
    })
    const sent = link.calls.filter((c) => c.method === 'session.reroute' || c.method === 'session.continue').map((c) => [c.method, c.params])
    expect(sent).toEqual([
      ['session.reroute', { sessionId: 'a', account: 'home@env_box' }],
      ['session.continue', { sessionId: 'a' }]
    ])
  })

  it('offers no switch when no stopped thread may move', async () => {
    google = [{ name: 'work@env_box', email: 'work@school.edu' }, { name: 'home@env_box', email: 'me@gmail.com' }]
    await linked([agy('a', { treeHasPaused: true })])
    probe = mountProbe(<LimitStrip provider="antigravity" />)
    await probe.act(flush)
    expect(blocks(probe.container)).toHaveLength(1)
    expect(presses(probe.container)).toEqual([])
  })

  it("holds the switch while its computer is away, the link's words its tooltip", async () => {
    google = [{ name: 'work@env_box', email: 'work@school.edu' }, { name: 'home@env_box', email: 'me@gmail.com' }]
    await linked([agy('a')], { transport: 'offline' })
    probe = mountProbe(<LimitStrip provider="antigravity" />)
    await probe.act(flush)
    const [sw] = presses(probe.container)
    expect([sw.textContent, sw.disabled]).toEqual(['Switch account', true])
    expect(sw.closest('[data-held]')).not.toBeNull()
  })

  it('leaves a pinned thread out of the switch: it keeps its account and waits for the reset', () => {
    const project = { id: 'p1', workspaceId: 'w1', name: 'Docs', accountPins: { antigravity: 'work@env_box' } }
    const workspace = { id: 'w1', name: 'Home' }
    const ids = switchIdsOf(
      ['pinned', 'free', 'paused'],
      [agy('pinned', { projectId: 'p1' }), agy('free'), agy('paused', { treeHasPaused: true })],
      [project] as never,
      [workspace] as never,
    )
    expect(ids).toEqual(['free'])
  })

  it('offers no switch with one Google account, or threads on two computers', async () => {
    google = [{ name: 'work@env_box', email: 'work@school.edu' }]
    await linked([agy('a')])
    probe = mountProbe(<LimitStrip provider="antigravity" />)
    await probe.act(flush)
    expect(presses(probe.container)).toEqual([])
    probe.unmount()
    accountsStore.reset()
    sessionStore.reset()
    google = [{ name: 'work@env_box', email: 'work@school.edu' }, { name: 'home@env_box', email: 'me@gmail.com' }]
    await linked([agy('a'), agy('b', { environmentId: 'mac' })], {}, { mac: {} })
    probe = mountProbe(<LimitStrip provider="antigravity" />)
    await probe.act(flush)
    expect(blocks(probe.container)).toHaveLength(1)
    expect(presses(probe.container)).toEqual([])
  })
})

describe('the strip under the usage rows', () => {
  const row = (root: HTMLElement, provider: string) => root.querySelector(`[data-provider="${provider}"]`) as HTMLButtonElement
  /** The row's words after the bar: when more comes back. */
  const trailing = (el: HTMLElement) => el.querySelector('[data-slot="progress"] ~ span')?.textContent ?? ''

  it('is not there while nothing is stopped: the usage rows are as they were', async () => {
    await linked([meta('fine')])
    probe = mountProbe(<UsageMeter />)
    await probe.act(flush)
    expect(blocks(probe.container)).toEqual([])
    expect(trailing(row(probe.container, 'claude'))).toBe('in 1h')
    expect(row(probe.container, 'claude').getAttribute('aria-label')).toBe('Claude usage, 0% left, refills in 1h')
  })

  it("sits under its provider's row, and the row leaves the reset the strip names to it, seen and read aloud", async () => {
    await linked([stopped('a', { window: '5h' })])
    probe = mountProbe(<UsageMeter />)
    await probe.act(flush)
    const claude = row(probe.container, 'claude')
    const [block] = blocks(probe.container)
    expect(claude.nextElementSibling).toBe(block.parentElement)
    expect(title(block)).toBe(`5-hour usage is out until\u00a0${unbroken('3:10 PM')}`)
    // The time is said once, by the strip.
    expect(trailing(claude)).toBe('')
    expect(claude.getAttribute('aria-label')).toBe('Claude usage, 0% left')
  })

  it("heads a stop of a provider with no account here with that provider's glyph and empty track: no button, no report to wait for", async () => {
    await linked([stopped('gpt', { window: 'weekly', resetsAt: null }, { provider: 'codex', model: 'gpt-5.6-sol' })])
    probe = mountProbe(<UsageMeter />)
    await probe.act(flush)
    const codex = row(probe.container, 'codex')
    expect(codex.tagName).toBe('DIV')
    expect(codex.getAttribute('aria-label')).toBe('Codex usage')
    expect(codex.querySelector('[data-slot="progress"]')).not.toBeNull()
    expect(blocks(probe.container).map(title)).toEqual(['Weekly usage is out'])
    expect(codex.nextElementSibling).toBe(blocks(probe.container)[0].parentElement)
    // No row is drawn for a provider with neither an account nor a stop.
    expect(row(probe.container, 'cursor')).toBeNull()
  })

  it('says a strip is on screen only while one is mounted: the Failed banner leaves a thread to it only then', async () => {
    await linked([stopped('a')])
    const seen: boolean[] = []
    const Seated = () => (seen.push(useStripSeated()), null)
    probe = mountProbe(<Seated />)
    await probe.act(flush)
    expect(seen.at(-1)).toBe(false)
    probe.rerender(
      <>
        <Seated />
        <UsageMeter />
      </>
    )
    await probe.act(flush)
    expect(seen.at(-1)).toBe(true)
    probe.rerender(<Seated />)
    await probe.act(flush)
    expect(seen.at(-1)).toBe(false)
  })
})
