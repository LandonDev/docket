import { describe, expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { DEFAULT_STANDING, effectiveStanding, type StandingRules } from '@shared/standingRules'
import { HEARD_PREFIX, MIRROR_PREFIX, MasterRules } from './masterRules'

const OPUS = { model: 'claude-opus-5-5', reasoning: 'high', context1m: true } as const
const FABLE = { model: 'claude-fable-5-2', reasoning: 'high', context1m: true } as const

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: id, projectId: 'p', threadType: 'implementation', ...patch }) as SessionMeta

/** A master `m` with threads a and b, a's subagent, a sub-master `s` with its own thread c, and a thread outside every batch. */
function world() {
  const sessions = new Map<string, SessionMeta>(
    [
      meta('m', { isMaster: true }),
      meta('a', { masterId: 'm' }),
      meta('b', { masterId: 'm' }),
      meta('a-sub', { parentId: 'a' }),
      meta('m-sub', { parentId: 'm' }),
      meta('s', { masterId: 'm', isMaster: true }),
      meta('c', { masterId: 's' }),
      meta('loose')
    ].map((s) => [s.id, s])
  )
  const settings = new Map<string, string>()
  const spoke = new Set(['a', 'b', 's', 'c', 'a-sub', 'm-sub', 'loose'])
  const live = new Set<string>()
  const whispers: { to: string; text: string }[] = []
  /** Whether a live harness takes a line into its turn; `gate`, when set, is what its answer waits on. */
  const takes: { live: boolean; gate: Promise<void> | null } = { live: true, gate: null }
  const rules = new MasterRules({
    getSession: (id) => sessions.get(id) ?? null,
    getSetting: (key) => settings.get(key) ?? null,
    setSetting: (key, value) => void (value === null ? settings.delete(key) : settings.set(key, value)),
    batchChildren: (masterId) => [...sessions.values()].filter((s) => !s.parentId && !s.archived && s.masterId === masterId),
    childrenOf: (parentId) => [...sessions.values()].filter((s) => s.parentId === parentId && !s.archived),
    hasUserText: (id) => spoke.has(id),
    live: () => [...live],
    whisperLive: async (to, text) => {
      const taken = takes.live
      if (taken) whispers.push({ to, text })
      if (takes.gate) await takes.gate
      return taken
    }
  })
  /** The master's own rules set as SessionRegistry.writeThreadRules does it. */
  const set = (id: string, standing: StandingRules | null): void =>
    rules.change(id, () => sessions.set(id, { ...sessions.get(id)!, threadRules: standing ? { standing } : null }))
  return { sessions, settings, spoke, live, whispers, takes, rules, set }
}

describe('who obeys which master', () => {
  it('a batch thread its master, a subagent what its root does, a master\'s own subagent the master', () => {
    const w = world()
    const of = (id: string): string | null => w.rules.masterOf(w.sessions.get(id)!)
    expect(of('a')).toBe('m')
    expect(of('a-sub')).toBe('m')
    expect(of('m-sub')).toBe('m')
    expect(of('s')).toBe('m')
    expect(of('c')).toBe('s')
    expect(of('m')).toBeNull()
    expect(of('loose')).toBeNull()
    expect(w.rules.rulesFor(w.sessions.get('loose')!)).toBeNull()
  })
})

describe('the rules a thread obeys', () => {
  it('are the defaults until a master says otherwise', () => {
    const w = world()
    expect(w.rules.effectiveOf('m')).toEqual(DEFAULT_STANDING)
    expect(w.rules.rulesFor(w.sessions.get('a')!)).toEqual(DEFAULT_STANDING)
  })

  it('a sub-master inherits its master, and what it sets wins for its own threads', () => {
    const w = world()
    w.set('m', { recipe: { planner: FABLE, implementer: OPUS }, tests: 'suite' })
    expect(w.rules.effectiveOf('s')).toEqual(effectiveStanding([{ recipe: { planner: FABLE, implementer: OPUS }, tests: 'suite' }]))
    w.set('s', { recipe: { implementer: FABLE }, tests: 'touched' })
    expect(w.rules.rulesFor(w.sessions.get('c')!)!.recipe).toEqual({ planner: FABLE, implementer: FABLE })
    expect(w.rules.rulesFor(w.sessions.get('c')!)!.tests).toBe('touched')
    // The sub-master itself is a thread of the top master's batch.
    expect(w.rules.rulesFor(w.sessions.get('s')!)!.tests).toBe('suite')
    expect(w.rules.inheritedBy('s').tests).toBe('suite')
    expect(w.rules.inheritedBy('m')).toEqual(DEFAULT_STANDING)
  })

  it('a loop of masters ends', () => {
    const w = world()
    w.sessions.set('m', { ...w.sessions.get('m')!, masterId: 's' })
    expect(w.rules.effectiveOf('m')).toEqual(DEFAULT_STANDING)
  })

  it('answers the recipe row and the ask setting', () => {
    const w = world()
    w.set('m', { recipe: { implementer: OPUS }, ask: 'interview' })
    expect(w.rules.pickFor('m', 'implementer')).toEqual(OPUS)
    expect(w.rules.pickFor('m', 'planner')).toBeUndefined()
    expect(w.rules.pickFor('m', null)).toBeUndefined()
    expect(w.rules.askOf(w.sessions.get('a-sub')!)).toBe('interview')
    expect(w.rules.askOf(w.sessions.get('loose')!)).toBeNull()
  })
})

describe('the ask setting where this host holds the word itself', () => {
  it('is the setting of the nearest master that set one, the default where the chain ends here, and nothing outside a batch', () => {
    const w = world()
    const held = (id: string): string | null => w.rules.askHeldHere(w.sessions.get(id)!)
    expect(held('a')).toBe('never')
    expect(held('loose')).toBeNull()
    w.set('m', { ask: 'interview' })
    expect(['a', 'a-sub', 'm-sub', 's', 'c'].map(held)).toEqual(['interview', 'interview', 'interview', 'interview', 'interview'])
    w.set('s', { ask: 'never' })
    expect(held('c')).toBe('never')
    expect(held('s')).toBe('interview')
  })

  it("names the far host to ask for a master kept there, never a copy here: neither its own host's mirror nor a window's seed decides", () => {
    const w = world()
    w.sessions.set('far-thread', meta('far-thread', { masterId: 'far' }))
    w.rules.seedMirror('far', { ...DEFAULT_STANDING, ask: 'never' })
    w.rules.setMirror('far', { ...DEFAULT_STANDING, ask: 'never' })
    expect(w.rules.askOf(w.sessions.get('far-thread')!)).toBe('never')
    expect(w.rules.askHeldHere(w.sessions.get('far-thread')!)).toBeNull()
    expect(w.rules.askRuling(w.sessions.get('far-thread')!)).toEqual({ far: { masterId: 'far', via: 'far-thread' } })
    // A master held here that sets nothing follows the far one: that host is asked, through the master here.
    w.sessions.set('m', { ...w.sessions.get('m')!, masterId: 'far' })
    expect(w.rules.askRuling(w.sessions.get('a')!)).toEqual({ far: { masterId: 'far', via: 'm' } })
    w.set('m', { ask: 'never' })
    expect(w.rules.askHeldHere(w.sessions.get('a')!)).toBe('never')
  })

  it('a subagent another host spawned here: its parent\'s host is asked, whatever ask came with its brief', () => {
    const w = world()
    w.sessions.set('far-sub', meta('far-sub', { parentId: 'thread-on-the-box' }))
    w.sessions.set('far-sub-sub', meta('far-sub-sub', { parentId: 'far-sub' }))
    w.rules.blockFor(w.sessions.get('far-sub')!, { ...DEFAULT_STANDING, ask: 'never' })
    expect(w.rules.askHeldHere(w.sessions.get('far-sub')!)).toBeNull()
    expect(w.rules.askRuling(w.sessions.get('far-sub-sub')!)).toEqual({ far: { parentId: 'thread-on-the-box', via: 'far-sub' } })
  })

  it('a master he unpinned is no master: its threads obey none of its rules and nothing is decided for him in its name', () => {
    const w = world()
    w.set('m', { ask: 'never', lines: ['Skip Muse.'] })
    w.sessions.set('m', { ...w.sessions.get('m')!, isMaster: false })
    expect(w.rules.masterOf(w.sessions.get('a')!)).toBeNull()
    expect(w.rules.masterOf(w.sessions.get('a-sub')!)).toBeNull()
    expect(w.rules.askHeldHere(w.sessions.get('a')!)).toBeNull()
    expect(w.rules.rulesFor(w.sessions.get('a')!)).toBeNull()
    // A sub-master under it lays its own on the defaults alone.
    expect(w.rules.effectiveOf('s').lines).toEqual([])
    expect(w.rules.askHeldHere(w.sessions.get('c')!)).toBe(DEFAULT_STANDING.ask)
  })

  it('is nothing for a chain of masters longer than is ever read: no setting above the cut is guessed', () => {
    const w = world()
    // Twelve masters, each in the batch of the next; only the topmost says interview.
    for (let i = 0; i < 12; i++) w.sessions.set(`k${i}`, meta(`k${i}`, { isMaster: true, ...(i < 11 ? { masterId: `k${i + 1}` } : {}) }))
    w.sessions.set('k11', { ...w.sessions.get('k11')!, threadRules: { standing: { ask: 'interview' } } })
    w.sessions.set('deep', meta('deep', { masterId: 'k0' }))
    expect(w.rules.askHeldHere(w.sessions.get('deep')!)).toBeNull()
    // A short chain reads its top.
    w.sessions.set('near', meta('near', { masterId: 'k9' }))
    expect(w.rules.askHeldHere(w.sessions.get('near')!)).toBe('interview')
  })
})

describe('the first message', () => {
  it('a subagent another host spawned here reads the rules that host sent with it', () => {
    const w = world()
    w.sessions.set('far-sub', meta('far-sub', { parentId: 'thread-on-the-box' }))
    expect(w.rules.blockFor(w.sessions.get('far-sub')!)).toBeNull()
    expect(w.rules.blockFor(w.sessions.get('far-sub')!, { ...DEFAULT_STANDING, lines: ['Use Kobra.'] })).toContain('- Use Kobra.')
    // A thread this host can place reads its own master's, whatever came with it.
    w.set('m', { lines: ['Skip Muse.'] })
    expect(w.rules.blockFor(w.sessions.get('a')!, { ...DEFAULT_STANDING, lines: ['Use Kobra.'] })).toContain('- Skip Muse.')
  })

  it('carries the block for a thread of a batch, and nothing outside one', () => {
    const w = world()
    w.set('m', { lines: ['Skip Muse.'] })
    expect(w.rules.blockFor(w.sessions.get('a')!)).toContain('- Skip Muse.')
    expect(w.rules.blockFor(w.sessions.get('a-sub')!)).toContain('- Skip Muse.')
    expect(w.rules.blockFor(w.sessions.get('loose')!)).toBeNull()
    expect(w.rules.blockFor(w.sessions.get('m')!)).toBeNull()
  })

  it('tells a Work thread nothing of reviews or tests', () => {
    const w = world()
    w.sessions.set('a', { ...w.sessions.get('a')!, scope: 'work' })
    expect(w.rules.blockFor(w.sessions.get('a')!)).not.toContain('Reviews')
  })
})

describe('an edit reaches threads already running', () => {
  it("a queued kickoff whose message throws while it is put together holds nothing: a later edit still reaches the live turn", async () => {
    const w = world()
    w.set('m', { lines: ['B'] })
    // The kickoff reads the change after its stamp, then throws before its send's try took it.
    const since = w.rules.sinceStamp('a')
    expect(since.line).toContain('B')
    w.live.add('a')
    w.set('m', { lines: ['B', 'C'] })
    await tick()
    expect(w.whispers.filter((x) => x.to === 'a').map((x) => x.text).join('')).toContain('C')
    // Taken inside the try, it holds the live path until its receipt.
    const again = w.rules.sinceStamp('b')
    again.take()
    w.live.add('b')
    w.set('m', { lines: ['B', 'C', 'D'] })
    await tick()
    expect(w.whispers.filter((x) => x.to === 'b')).toEqual([])
  })

  it('an edit while a message carries the last one waits for that message: the live path never clears what it carries, and the change follows in order', async () => {
    const w = world()
    w.set('m', { lines: ['B'] })
    // A new turn's message takes the line adding B; it is not yet delivered, and the turn is live.
    expect(w.rules.catchUp('a')).toContain('B')
    w.live.add('a')
    // He removes B while that message is in flight: nothing is whispered, and the debt stays.
    w.set('m', { lines: [] })
    await tick()
    expect(w.whispers.filter((x) => x.to === 'a')).toEqual([])
    expect(w.settings.has(`${HEARD_PREFIX}a`)).toBe(true)
    // The message is delivered (it carried B): the removal follows into the live turn, worked out from B.
    w.rules.told('a')
    await tick()
    expect(w.whispers.filter((x) => x.to === 'a').map((x) => x.text).join('')).toContain('No longer a rule: "B"')
    expect(w.settings.has(`${HEARD_PREFIX}a`)).toBe(false)
  })

  it('an idle thread hears the change once, ahead of its next message; a thread outside the batch hears nothing', () => {
    const w = world()
    w.set('m', { review: { opus: 9, sol: 8, rounds: 3 } })
    expect(w.whispers).toEqual([])
    const line = w.rules.catchUp('a')
    expect(line).toContain("The master's standing rules changed.")
    expect(line).toContain('stop after 3 rounds')
    expect(w.rules.catchUp('a')).toBe('')
    expect(w.rules.catchUp('loose')).toBe('')
    // The row stays until the send that carried the line is delivered; a failed one leaves it owed.
    expect(w.settings.has(`${HEARD_PREFIX}a`)).toBe(true)
    w.rules.untold('a')
    expect(w.rules.catchUp('a')).toBe(line)
    w.rules.told('a')
    expect(w.settings.has(`${HEARD_PREFIX}a`)).toBe(false)
    expect(w.rules.catchUp('a')).toBe('')
  })

  it('a live turn hears it now, as a whisper, and not again', async () => {
    const w = world()
    w.live.add('a')
    w.live.add('a-sub')
    w.set('m', { tests: 'suite' })
    await tick()
    expect(w.whispers.map((x) => x.to).sort()).toEqual(['a', 'a-sub'])
    expect(w.whispers.find((x) => x.to === 'a')!.text).toContain('- Tests: run the whole suite before you land.')
    expect(w.rules.catchUp('a')).toBe('')
    // b was idle: it still owes the line.
    expect(w.rules.catchUp('b')).toContain('whole suite')
  })

  it("an idle subagent here, of a batch thread or of the master, is owed the change at its next message; a sub-master's own subagents are its", async () => {
    const w = world()
    w.sessions.set('a-sub-sub', meta('a-sub-sub', { parentId: 'a-sub' }))
    w.sessions.set('s-sub', meta('s-sub', { parentId: 's' }))
    w.spoke.add('a-sub-sub').add('s-sub')
    w.set('m', { tests: 'suite' })
    await tick()
    expect(w.whispers).toEqual([])
    for (const id of ['a-sub', 'a-sub-sub', 'm-sub']) expect(w.rules.catchUp(id)).toContain('whole suite')
    // s sets nothing, so its subagent's rules moved too: it hears from s's own tell, once.
    expect(w.rules.catchUp('s-sub')).toContain('whole suite')
    w.set('s', { lines: ['Use Kobra.'] })
    expect(w.rules.catchUp('a-sub')).toBe('')
  })

  it('a line the live harness did not take stays owed: one block at the next turn, whatever changed meanwhile', async () => {
    const w = world()
    w.live.add('a')
    w.takes.live = false
    w.set('m', { tests: 'suite' })
    w.set('m', { tests: 'suite', ask: 'interview' })
    await tick()
    expect(w.whispers).toEqual([])
    expect(w.settings.has(`${HEARD_PREFIX}a`)).toBe(true)
    const line = w.rules.catchUp('a')
    expect(line).toContain('whole suite')
    expect(line).toContain('ask the person when a choice is theirs')
    expect(w.rules.catchUp('a')).toBe('')
  })

  it('a second edit made while the first line is in flight is told against the first: a rule it took away is taken away in words', async () => {
    const w = world()
    w.live.add('a')
    let open: () => void = () => {}
    w.takes.gate = new Promise<void>((resolve) => (open = resolve))
    w.set('m', { lines: ['Use Kobra.'] })
    await tick()
    // The first line is with the harness; the master replaces the rule before it answers.
    w.set('m', { lines: ['Use HeroUI.'] })
    w.takes.gate = null
    open()
    await tick()
    await tick()
    const heard = w.whispers.filter((x) => x.to === 'a').map((x) => x.text)
    expect(heard).toHaveLength(2)
    expect(heard[0]).toContain('- Use Kobra.')
    expect(heard[1]).toContain('- Use HeroUI.')
    expect(heard[1]).toContain('- No longer a rule: "Use Kobra."')
    expect(w.rules.catchUp('a')).toBe('')
  })

  it('a turn that starts while a line is with the live harness does not tell it again', async () => {
    const w = world()
    w.live.add('a')
    let open: () => void = () => {}
    w.takes.gate = new Promise<void>((resolve) => (open = resolve))
    w.set('m', { tests: 'suite' })
    await tick()
    expect(w.rules.catchUp('a')).toBe('')
    open()
    await tick()
    expect(w.whispers.filter((x) => x.to === 'a')).toHaveLength(1)
    expect(w.rules.catchUp('a')).toBe('')
  })

  it('a line taken, then one that was not: only the second is owed', async () => {
    const w = world()
    w.live.add('a')
    w.set('m', { tests: 'suite' })
    await tick()
    w.takes.live = false
    w.set('m', { tests: 'suite', ask: 'interview' })
    await tick()
    // The first line was taken, the second was not: the thread heard the suite, not the ask setting.
    const line = w.rules.catchUp('a')
    expect(line).toContain('ask the person when a choice is theirs')
    expect(line).not.toContain('Tests')
  })

  it('several edits are one line of the net change; edits that cancel out are none', () => {
    const w = world()
    w.set('m', { tests: 'suite' })
    w.set('m', { tests: 'suite', review: { opus: 9, sol: 8, rounds: 1 } })
    w.set('m', { review: { opus: 9, sol: 8, rounds: 1 } })
    const line = w.rules.catchUp('a')
    expect(line).toContain('stop after 1 round ')
    expect(line).not.toContain('Tests')
    w.set('m', null)
    w.set('m', { review: { opus: 9, sol: 8, rounds: 1 } })
    expect(w.rules.catchUp('a')).toBe('')
  })

  it('a thread with no first message yet owes nothing: its first message carries the rules as they stand', () => {
    const w = world()
    w.spoke.delete('b')
    w.set('m', { tests: 'suite' })
    expect(w.settings.has(`${HEARD_PREFIX}b`)).toBe(false)
    expect(w.rules.blockFor(w.sessions.get('b')!)).toContain('whole suite')
  })

  it("a queued thread's stored first message is stale after an edit: the line rides ahead of it", () => {
    const w = world()
    w.rules.blockFor(w.sessions.get('b')!)
    w.set('m', { ask: 'interview' })
    expect(w.rules.catchUp('b')).toContain('ask the person when a choice is theirs')
  })

  it("an edit on the top master reaches a sub-master's threads, unless the sub-master set that rule itself", () => {
    const w = world()
    w.set('s', { tests: 'touched' })
    w.rules.catchUp('c')
    w.set('m', { tests: 'suite', ask: 'interview' })
    const line = w.rules.catchUp('c')
    expect(line).toContain('ask the person when a choice is theirs')
    expect(line).not.toContain('Tests')
    expect(w.rules.catchUp('s')).toContain('whole suite')
  })

  it('an edit that changes nothing tells nobody', () => {
    const w = world()
    w.set('m', { tests: 'touched' })
    expect(w.settings.size).toBe(0)
    expect(w.whispers).toEqual([])
  })

  it('a thread adopted after it ran hears the rules whole at its next turn', () => {
    const w = world()
    w.set('m', { lines: ['Use Kobra.'] })
    w.sessions.set('loose', { ...w.sessions.get('loose')!, masterId: 'm' })
    w.rules.adopted('loose')
    const line = w.rules.catchUp('loose')
    expect(line).toContain("You are in a master thread's batch.")
    expect(line).toContain('- Use Kobra.')
    expect(w.rules.catchUp('loose')).toBe('')
  })

  it('the hosts that hold threads of the batch are told', () => {
    const w = world()
    const told: string[] = []
    w.rules.remote = (id) => void told.push(id)
    w.set('m', { tests: 'suite' })
    // The master and the sub-master under it both moved.
    expect(told).toEqual(['m', 's'])
  })
})

describe('a master on another host', () => {
  it('is read from the mirror its host sent, and an edit there reaches the threads here', () => {
    const w = world()
    w.sessions.set('far', meta('far', { masterId: 'box-master' }))
    w.spoke.add('far')
    expect(w.rules.rulesFor(w.sessions.get('far')!)).toEqual(DEFAULT_STANDING)
    w.rules.setMirror('box-master', { ...DEFAULT_STANDING, tests: 'suite' })
    expect(w.settings.has(`${MIRROR_PREFIX}box-master`)).toBe(true)
    expect(w.rules.rulesFor(w.sessions.get('far')!)!.tests).toBe('suite')
    expect(w.rules.catchUp('far')).toContain('whole suite')
  })

  it('never overrides a master this host holds', () => {
    const w = world()
    w.rules.setMirror('m', { ...DEFAULT_STANDING, tests: 'suite' })
    expect(w.rules.effectiveOf('m').tests).toBe('touched')
    expect(w.settings.size).toBe(0)
  })

  it('a mirror that does not parse reads as the defaults', () => {
    const w = world()
    w.settings.set(`${MIRROR_PREFIX}gone`, '{"tests":1}')
    expect(w.rules.effectiveOf('gone')).toEqual(DEFAULT_STANDING)
  })
})

describe('the review bar a master set itself (reviews/recipes.ts lays it over a kind of review)', () => {
  it('is null while every master leaves it to the defaults, and the nearest own bar, laid as threads obey it, once one sets it', () => {
    const w = world()
    expect(w.rules.ownReviewOf('m')).toBeNull()
    expect(w.rules.ownReviewOf('s')).toBeNull()
    w.set('m', { review: { opus: 9, sol: 0, rounds: 3 } })
    expect(w.rules.ownReviewOf('m')).toEqual({ opus: 9, sol: 0, rounds: 3 })
    // A sub-master with no bar of its own takes its master's.
    expect(w.rules.ownReviewOf('s')).toEqual({ opus: 9, sol: 0, rounds: 3 })
    w.set('s', { review: { opus: 10, sol: 0, rounds: 3, recipe: 'Screens' } })
    expect(w.rules.ownReviewOf('s')).toEqual({ opus: 10, sol: 0, rounds: 3, recipe: 'Screens' })
  })
})
