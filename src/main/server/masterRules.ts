/**
 * A master's standing rules on the host (docs/agents/master-threads.md
 * "Standing rules"; the shapes and the words are src/shared/standingRules.ts).
 *
 * Where they live: on the master's own row (`ThreadRules.standing`). A
 * master kept on another host is known here by a mirror of its effective
 * rules (`masterRules:<masterId>`), written when that host starts or adopts
 * a thread here and again on each edit (crossHostAgents.ts `syncRules`).
 *
 * Who obeys which: a batch thread obeys the master its `masterId` names; a
 * subagent obeys what its root does, or its root's own rules when the root
 * is a master. The rules are resolved live, never copied: a master's are
 * the defaults with every master above it laid on, the nearest winning, so
 * a sub-master inherits and an edit above it reaches its threads too.
 *
 * How they reach a thread: in its first message, after the project's rules
 * (`blockFor`, through projectPreamble.ts decidePreamble on every start
 * path); and after an edit as one block of what changed, into a live turn
 * as a whisper, else ahead of the thread's next message (`catchUp`, from
 * SessionRegistry.takeNotices; a kickoff that waited in the queue reads it
 * after its stamped block, `sinceStamp`). An edit never starts a turn. What
 * a thread last heard is kept only between an edit and the turn that hears
 * it (`rulesHeard:<sessionId>`): no row means it heard the rules as they
 * stand, so an edit undone before the thread runs again tells it nothing,
 * a whisper the harness did not take stays owed, and a restart of the host
 * loses no line.
 */
import type { SessionMeta } from '@shared/events'
import { EffectiveRulesSchema } from '@shared/rules'
import {
  DEFAULT_STANDING,
  changeLine,
  overlayStanding,
  sameStanding,
  standingBlock,
  type AskSetting,
  type EffectiveRules,
  type RolePick,
  type RuleRole
} from '@shared/standingRules'
import { sessionScopeOf } from '@shared/work'

export const MIRROR_PREFIX = 'masterRules:'
/** A window's word on a master kept on another host, where that host has sent none (`seedMirror`). */
export const WINDOW_PREFIX = 'masterRules.window:'
export const HEARD_PREFIX = 'rulesHeard:'

/** How far up a chain of masters the rules are read: masters of masters of masters, and a guard against a loop. */
const CHAIN_MAX = 8

export interface MasterRulesDeps {
  getSession(id: string): SessionMeta | null
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
  /** the unarchived root threads here that carry this masterId */
  batchChildren(masterId: string): SessionMeta[]
  /** the thread has its first message stored (sent, or queued with its stamp) */
  hasUserText(sessionId: string): boolean
  /** threads with a turn running now */
  live(): string[]
  /** a line into a live turn, else held ahead of the next message (SessionRegistry.whisper) */
  whisper(sessionId: string, text: string): void
  /** a line into a live turn alone: whether the harness took it (SessionRegistry.whisperLive) */
  whisperLive(sessionId: string, text: string): Promise<boolean>
}

/** A thread that heard no rules at all (one adopted into a batch). */
const NONE = 'none'

export class MasterRules {
  /** Tells the hosts that hold threads of this master's batch (crossHostAgents.ts syncRules). Set by the server. */
  remote: ((masterId: string) => void) | null = null

  constructor(private readonly deps: MasterRulesDeps) {}

  // ── reading ──────────────────────────────────────────────────────────

  /** The master whose rules a thread obeys, or null outside every batch. */
  masterOf(session: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'>): string | null {
    if (!session.parentId) return session.masterId ?? null
    let root: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'> = session
    for (let i = 0; i < 32 && root.parentId; i++) {
      const up = this.deps.getSession(root.parentId)
      if (!up) return null
      root = up
    }
    if (root.parentId) return null
    return root.isMaster ? root.id : (root.masterId ?? null)
  }

  /** A master's rules as its threads obey them: the defaults, each master above it, then its own. A master kept on another host reads from its mirror. */
  effectiveOf(masterId: string, depth = 0): EffectiveRules {
    const master = this.deps.getSession(masterId)
    if (!master) return this.mirrorOf(masterId) ?? DEFAULT_STANDING
    const above = master.masterId && !master.parentId && master.masterId !== masterId && depth < CHAIN_MAX ? this.effectiveOf(master.masterId, depth + 1) : DEFAULT_STANDING
    return overlayStanding(above, master.threadRules?.standing)
  }

  /** What stands above a master: what its own rules are laid on (the dialog's inherited values, `batch_rules`' base). */
  inheritedBy(masterId: string): EffectiveRules {
    const master = this.deps.getSession(masterId)
    return master?.masterId && !master.parentId && master.masterId !== masterId ? this.effectiveOf(master.masterId, 1) : DEFAULT_STANDING
  }

  /** The rules a thread obeys, or null outside every batch. */
  rulesFor(session: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'>): EffectiveRules | null {
    const masterId = this.masterOf(session)
    return masterId ? this.effectiveOf(masterId) : null
  }

  /** The recipe row a thread started under this master takes. */
  pickFor(masterId: string, role: RuleRole | null): RolePick | undefined {
    return role ? this.effectiveOf(masterId).recipe[role] : undefined
  }

  /** Whether a thread may ask the person (lane F2 reads it for question cards); null outside every batch. */
  askOf(session: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'>): AskSetting | null {
    return this.rulesFor(session)?.ask ?? null
  }

  /**
   * The ask setting a thread obeys, where this host holds the word itself:
   * every master up to the one that set it has its row here. A master kept
   * on another host is read from a mirror, which a change of the setting
   * may not have reached, and a stale `never` would answer a question he
   * asked to see: null there, and the question asks him. What decides
   * whether a question is a card (SessionRegistry.askSettingOf).
   */
  askHeldHere(session: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'>): AskSetting | null {
    let masterId = this.masterOf(session)
    for (let depth = 0; masterId && depth <= CHAIN_MAX; depth++) {
      const master = this.deps.getSession(masterId)
      if (!master) return null
      const own = master.threadRules?.standing?.ask
      if (own) return own
      // The same step up as effectiveOf: a master in another master's batch follows it.
      const above: string | null = master.masterId && !master.parentId && master.masterId !== masterId ? master.masterId : null
      if (!above) return DEFAULT_STANDING.ask
      masterId = above
    }
    // A chain longer than is ever read: no master's word was found, so nothing is decided for him.
    return null
  }

  /**
   * The block a thread's first message carries, or null outside every
   * batch. The thread has now heard the rules as they stand. `given` is the
   * rules another host sent with a subagent it spawned here (thread.spawn):
   * its parent is not on this host, so nothing here names its master.
   */
  blockFor(session: SessionMeta, given?: EffectiveRules | null): string | null {
    const rules = this.rulesFor(session) ?? given
    if (!rules) return null
    this.setHeard(session.id, null)
    return standingBlock(rules, { work: isWork(session), batch: !session.parentId && !!session.masterId })
  }

  /**
   * A first message that waited (a queued thread's kickoff) is sent with
   * the block it was stamped with: what changed since, to be read after
   * that block and before the task. '' when nothing did.
   */
  sinceStamp(sessionId: string): string {
    return this.catchUp(sessionId)
  }

  // ── a master on another host ─────────────────────────────────────────

  /** The master's own host's word, else a window's (`seedMirror`). */
  private mirrorOf(masterId: string): EffectiveRules | null {
    return parseRules(this.deps.getSetting(`${MIRROR_PREFIX}${masterId}`)) ?? parseRules(this.deps.getSetting(`${WINDOW_PREFIX}${masterId}`))
  }

  /** Another host's master, as that host says its rules stand. Ignored for a master this host holds: its row is the truth. */
  setMirror(masterId: string, rules: EffectiveRules): void {
    if (this.deps.getSession(masterId)) return
    this.change(masterId, () => this.deps.setSetting(`${MIRROR_PREFIX}${masterId}`, JSON.stringify(rules)))
  }

  /**
   * A window's word on a master this host does not hold (the board's add
   * sheet, `session.create`): kept apart from the master's own host's and
   * read only where that host has sent none, so it never speaks over it. A
   * later window's word replaces an earlier one: the window read the
   * master's row as it stood at that add.
   */
  seedMirror(masterId: string, rules: EffectiveRules): void {
    if (this.deps.getSession(masterId)) return
    this.change(masterId, () => this.deps.setSetting(`${WINDOW_PREFIX}${masterId}`, JSON.stringify(rules)))
  }

  // ── an edit ──────────────────────────────────────────────────────────

  /**
   * Run a change to one master's rules (`apply` writes its row or its
   * mirror) and tell every thread whose rules moved with it: its own batch,
   * and the batch of each master under it.
   */
  change(masterId: string, apply: () => void): void {
    const masters = this.under(masterId)
    const before = new Map(masters.map((id) => [id, this.effectiveOf(id)]))
    apply()
    for (const id of masters) {
      const was = before.get(id)!
      const now = this.effectiveOf(id)
      if (!sameStanding(was, now)) this.tell(id, was, now)
    }
  }

  /** The master and every master here whose chain runs through it. */
  private under(masterId: string): string[] {
    const out = [masterId]
    for (let i = 0; i < out.length && out.length < 256; i++) {
      for (const child of this.deps.batchChildren(out[i])) if (child.isMaster && !out.includes(child.id)) out.push(child.id)
    }
    return out
  }

  private tell(masterId: string, was: EffectiveRules, now: EffectiveRules): void {
    const live = new Set(this.deps.live())
    for (const thread of this.deps.batchChildren(masterId)) {
      // A thread with no first message yet reads the rules as they stand when it gets one.
      if (!this.deps.hasUserText(thread.id)) continue
      if (this.heardRow(thread.id) === undefined) this.setHeard(thread.id, was)
      if (live.has(thread.id)) this.deliver(thread.id)
    }
    // A live subagent hears it now; one that is idle is briefed again by a parent that heard.
    for (const id of live) {
      const sub = this.deps.getSession(id)
      if (!sub?.parentId || this.masterOf(sub) !== masterId) continue
      const line = changeLine(was, now, { work: isWork(sub) })
      if (line) this.deps.whisper(id, line)
    }
    this.remote?.(masterId)
  }

  /** One line in flight per thread: the next waits for it, and is worked out from what that one left heard. */
  private readonly sending = new Map<string, Promise<void>>()

  /**
   * The thread's turn is live: the line goes in now. What it last heard
   * moves only once the harness took the line, so one it declined (or a
   * restart before it answered) leaves the change owed to the next turn,
   * told once. Lines to one thread go one at a time, each worked out from
   * what the last one left heard: a second edit made while the first is in
   * flight is told against the first, so a rule the first added and the
   * second took away is taken away in words.
   */
  private deliver(threadId: string): void {
    const send = async (): Promise<void> => {
      const thread = this.deps.getSession(threadId)
      const heard = this.heardRow(threadId)
      const now = thread ? this.rulesFor(thread) : null
      if (!thread || heard === undefined || !now) return
      const line = changeLine(heard, now, { work: isWork(thread) })
      if (!line) return this.heardUpTo(threadId, now)
      if (await this.deps.whisperLive(threadId, line).catch(() => false)) this.heardUpTo(threadId, now)
    }
    const next = (this.sending.get(threadId) ?? Promise.resolve()).then(send, send)
    this.sending.set(threadId, next)
    void next.finally(() => {
      if (this.sending.get(threadId) === next) this.sending.delete(threadId)
    })
  }

  /** The thread has heard the rules as far as `rules`: nothing is owed when those are the ones in force, else the rest still is. */
  private heardUpTo(sessionId: string, rules: EffectiveRules): void {
    const thread = this.deps.getSession(sessionId)
    const current = thread ? this.rulesFor(thread) : null
    this.setHeard(sessionId, current && !sameStanding(current, rules) ? rules : null)
  }

  /**
   * Ahead of a thread's next message (SessionRegistry.takeNotices): what
   * changed in its master's rules since it last heard them, once. '' when
   * it heard them as they stand, or the edits cancelled out.
   */
  catchUp(sessionId: string): string {
    // A line is with the live harness: it is told there, or stays owed to the turn after this one. Never both.
    if (this.sending.has(sessionId)) return ''
    const heard = this.heardRow(sessionId)
    if (heard === undefined) return ''
    this.setHeard(sessionId, null)
    const thread = this.deps.getSession(sessionId)
    const rules = thread ? this.rulesFor(thread) : null
    return thread && rules ? changeLine(heard, rules, { work: isWork(thread) }) : ''
  }

  /** A thread that already ran joined a batch: at its next turn it hears the rules whole. */
  adopted(sessionId: string): void {
    if (this.deps.hasUserText(sessionId) && this.heardRow(sessionId) === undefined) this.deps.setSetting(`${HEARD_PREFIX}${sessionId}`, NONE)
  }

  /** A thread left the host's lists (archived, deleted): nothing waits for it. */
  forget(sessionId: string): void {
    if (this.deps.getSetting(`${HEARD_PREFIX}${sessionId}`) !== null) this.deps.setSetting(`${HEARD_PREFIX}${sessionId}`, null)
  }

  /** What the thread last heard: undefined when it heard the rules as they stand, null when it heard none. */
  private heardRow(sessionId: string): EffectiveRules | null | undefined {
    const raw = this.deps.getSetting(`${HEARD_PREFIX}${sessionId}`)
    if (raw === null) return undefined
    return raw === NONE ? null : parseRules(raw)
  }

  private setHeard(sessionId: string, rules: EffectiveRules | null): void {
    const key = `${HEARD_PREFIX}${sessionId}`
    if (rules) this.deps.setSetting(key, JSON.stringify(rules))
    else if (this.deps.getSetting(key) !== null) this.deps.setSetting(key, null)
  }
}

const isWork = (session: Pick<SessionMeta, 'scope'>): boolean => sessionScopeOf(session) === 'work'

function parseRules(raw: string | null): EffectiveRules | null {
  if (!raw) return null
  try {
    return EffectiveRulesSchema.parse(JSON.parse(raw))
  } catch {
    return null
  }
}
