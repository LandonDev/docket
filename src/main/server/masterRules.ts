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
 * stand, so an edit undone before the thread runs again tells it nothing.
 * The row goes only once the line was handed over: a whisper at the
 * hand-over Claude's hook makes (not when the driver queued it), at Codex's
 * and Muse's acceptance of the turn/steer (the harness has it; the model
 * reads it at its next step, so a hard stop in between loses it), a message
 * once its send was delivered. A whisper that came back unread, a failed
 * send, or a restart in between leaves the change owed, told once. The two
 * paths take turns on a thread: while a message carries a line, an edit
 * waits for its receipt and is then told from what that message carried.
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
/** When the master's own host read the rules its mirror holds, by that host's clock: an older word arriving later
 *  (a start sent again after a lost answer) never replaces a newer one (`setMirror`). */
export const MIRROR_AT_PREFIX = 'masterRulesAt:'
/** A window's word on a master kept on another host, where that host has sent none (`seedMirror`). */
export const WINDOW_PREFIX = 'masterRules.window:'
export const HEARD_PREFIX = 'rulesHeard:'
/** Who rules a thread's question (askRuling): the setting held here, or the far host to ask and for what. */
export type AskRuling = { ask: AskSetting | null } | { far: { masterId?: string; parentId?: string; via: string } }

/** How far up a chain of masters the rules are read: masters of masters of masters, and a guard against a loop. */
const CHAIN_MAX = 8

export interface MasterRulesDeps {
  getSession(id: string): SessionMeta | null
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
  /** the unarchived root threads here that carry this masterId */
  batchChildren(masterId: string): SessionMeta[]
  /** a thread's own subagents here, unarchived */
  childrenOf(parentId: string): SessionMeta[]
  /** the thread has its first message stored (sent, or queued with its stamp) */
  hasUserText(sessionId: string): boolean
  /** threads with a turn running now */
  live(): string[]
  /** the ask setting these threads obey moved: their open questions are read again (SessionRegistry.recheckAsks) */
  askMoved?(sessionIds: string[]): void
  /** a line into a live turn alone: whether the model read it (SessionRegistry.whisperLive) */
  whisperLive(sessionId: string, text: string): Promise<boolean>
  /** His playbook laid under a top master's chain (playbook/page.ts pageBase): everywhere, then the master's workspace. Absent: the defaults. */
  pageBase?(master: SessionMeta): EffectiveRules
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
    const id = this.rootMasterOf(session)
    // A master row here that he unpinned is no master: its threads obey nothing of it.
    return id && !this.unpinned(id) ? id : null
  }

  private rootMasterOf(session: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'>): string | null {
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

  /** A row here that is no longer pinned as a master. */
  private unpinned(id: string): boolean {
    const row = this.deps.getSession(id)
    return !!row && !row.isMaster
  }

  /** The master a master's own rules are laid on, or null: one it is a batch thread of, still pinned. */
  private aboveOf(master: Pick<SessionMeta, 'id' | 'parentId' | 'masterId'>): string | null {
    const up = master.masterId
    return up && !master.parentId && up !== master.id && !this.unpinned(up) ? up : null
  }

  /** A master's rules as its threads obey them: the defaults, each master above it, then its own. A master kept on another host reads from its mirror. */
  effectiveOf(masterId: string, depth = 0): EffectiveRules {
    const master = this.deps.getSession(masterId)
    if (!master) return this.mirrorOf(masterId) ?? DEFAULT_STANDING
    const up = depth < CHAIN_MAX ? this.aboveOf(master) : null
    return overlayStanding(up ? this.effectiveOf(up, depth + 1) : this.baseOf(master), master.threadRules?.standing)
  }

  /**
   * The review bar a master up this one's chain set itself, laid as its threads obey it; null where every master
   * leaves it to the defaults. A review engine lays it over the kind of review (shared/reviewBook.ts `forEngine`) only
   * when someone set it, so his kinds' own marks stand for a batch that names none. A master kept on another host
   * reads from its mirror.
   */
  ownReviewOf(masterId: string, depth = 0): EffectiveRules['review'] | null {
    const master = this.deps.getSession(masterId)
    if (!master) return this.mirrorOf(masterId)?.review ?? null
    if (master.threadRules?.standing?.review) return this.effectiveOf(masterId, depth).review
    const up = depth < CHAIN_MAX ? this.aboveOf(master) : null
    return up ? this.ownReviewOf(up, depth + 1) : null
  }

  /** What stands above a master: what its own rules are laid on (the dialog's inherited values, `batch_rules`' base). */
  inheritedBy(masterId: string): EffectiveRules {
    const master = this.deps.getSession(masterId)
    const up = master ? this.aboveOf(master) : null
    return up ? this.effectiveOf(up, 1) : master ? this.baseOf(master) : DEFAULT_STANDING
  }

  /** What a top master's own rules are laid on: his playbook's two levels, else the defaults. */
  private baseOf(master: SessionMeta): EffectiveRules {
    return this.deps.pageBase?.(master) ?? DEFAULT_STANDING
  }

  /**
   * His playbook changed: every top master here, with its batch, hears what moved for it (`tell`), once. `apply`
   * writes the page; masters on another host hear it from their own host's copy, which follows the box.
   */
  pageChanged(apply: () => void, masters: readonly string[]): void {
    const before = new Map(masters.map((id) => [id, this.effectiveOf(id)]))
    apply()
    for (const id of masters) {
      const was = before.get(id)!
      if (!sameStanding(was, this.effectiveOf(id))) this.tell(id, was)
    }
  }

  /** The rules a thread obeys, or null outside every batch. */
  rulesFor(session: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'>): EffectiveRules | null {
    const masterId = this.masterOf(session)
    return masterId ? this.effectiveOf(masterId) : null
  }

  /** Whether the rules a thread hears hold a line on reviews: a batch thread's do, a Work thread's never (`standingSentences`). */
  saysReviews(session: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster' | 'scope' | 'openedRepo'>): boolean {
    return !isWork(session) && this.masterOf(session) !== null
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
   * The ask setting a thread obeys, read from the master's own row at the
   * moment of the question: `{ ask }` when every master up to the one that
   * set it is here (null outside every batch, or under a master he
   * unpinned), else `{ far }`: the master, or the parent of a subagent
   * another host spawned, is on another host, which is asked at the
   * answer (thread.askRule from `via`'s owner). No copy here answers for
   * him: a mirror, a window's seed and a spawn's brief only word the rules.
   */
  askRuling(session: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'>): AskRuling {
    let root: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'> = session
    for (let i = 0; i < 32 && root.parentId; i++) {
      const up = this.deps.getSession(root.parentId)
      if (!up) return { far: { parentId: root.parentId, via: root.id } }
      root = up
    }
    if (root.parentId) return { ask: null }
    // A root obeys its own master (a sub-master the one above it); a subagent its root, or the root itself when that is a master.
    let masterId = root !== session && root.isMaster ? root.id : (root.masterId ?? null)
    let via = root.id
    for (let depth = 0; masterId && depth <= CHAIN_MAX; depth++) {
      const master = this.deps.getSession(masterId)
      if (!master) return { far: { masterId, via } }
      if (!master.isMaster) return { ask: null }
      const own = master.threadRules?.standing?.ask
      if (own) return { ask: own }
      // The same step up as effectiveOf: a master in another master's batch follows it.
      const above = this.aboveOf(master)
      if (!above) return { ask: DEFAULT_STANDING.ask }
      via = master.id
      masterId = above
    }
    // Outside every batch, or a chain longer than is ever read: nothing is decided for him.
    return { ask: null }
  }

  /** askRuling where this host holds the word itself; null for a master on another host (the question asks him unless that host says otherwise). */
  askHeldHere(session: Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'isMaster'>): AskSetting | null {
    const ruling = this.askRuling(session)
    return 'ask' in ruling ? ruling.ask : null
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
   * that block and before the task. '' when nothing did. Read here, held
   * by the send only from `take()`, inside the try whose end tells its
   * receipt (told, untold): a throw while the message is put together
   * leaves nothing held, so the thread still hears later edits.
   */
  sinceStamp(sessionId: string): { line: string; take: () => void } {
    const line = this.catchUp(sessionId)
    const rules = this.taken.get(sessionId)
    this.taken.delete(sessionId)
    return { line, take: () => void (rules && this.taken.set(sessionId, rules)) }
  }

  // ── a master on another host ─────────────────────────────────────────

  /** The master's own host's word, else a window's (`seedMirror`). */
  private mirrorOf(masterId: string): EffectiveRules | null {
    return parseRules(this.deps.getSetting(`${MIRROR_PREFIX}${masterId}`)) ?? parseRules(this.deps.getSetting(`${WINDOW_PREFIX}${masterId}`))
  }

  /** Another host's master, as that host says its rules stand. Ignored for a master this host holds: its row is the
   *  truth. `at`, when that host read them: a word read before the one kept is older, and changes nothing. */
  setMirror(masterId: string, rules: EffectiveRules, at?: number): void {
    if (this.deps.getSession(masterId)) return
    const kept = Number(this.deps.getSetting(`${MIRROR_AT_PREFIX}${masterId}`) ?? NaN)
    if (at !== undefined && Number.isFinite(kept) && kept > at) return
    this.change(masterId, () => {
      this.deps.setSetting(`${MIRROR_PREFIX}${masterId}`, JSON.stringify(rules))
      if (at !== undefined) this.deps.setSetting(`${MIRROR_AT_PREFIX}${masterId}`, String(at))
    })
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
      if (!sameStanding(was, now)) this.tell(id, was)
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

  private tell(masterId: string, was: EffectiveRules): void {
    const live = new Set(this.deps.live())
    const told: string[] = []
    const owe = (thread: SessionMeta): void => {
      told.push(thread.id)
      // A thread with no first message yet reads the rules as they stand when it gets one.
      if (!this.deps.hasUserText(thread.id)) return
      if (this.heardRow(thread.id) === undefined) this.setHeard(thread.id, was)
      if (live.has(thread.id)) this.deliver(thread.id)
    }
    const roots = this.deps.batchChildren(masterId)
    for (const thread of roots) owe(thread)
    // The subagents here of the master and of each batch thread are owed it the same way: a live one hears it now,
    // an idle one ahead of its next message (a parent's send_to_agent), across a restart too. A sub-master's own
    // subagents obey it, and hear from its own tell.
    const queue = [masterId, ...roots.map((t) => t.id)]
    for (let i = 0; i < queue.length && i < 4096; i++) {
      for (const sub of this.deps.childrenOf(queue[i])) {
        if (sub.archived || this.masterOf(sub) !== masterId) continue
        owe(sub)
        queue.push(sub.id)
      }
    }
    // The ask setting moved: a question already open on a thread of the batch is read again by it (a card under
    // interview he now rules never is answered, never left holding the turn that would read the change).
    if (was.ask !== this.effectiveOf(masterId).ask) this.deps.askMoved?.(told)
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
      // A message being delivered carries the line (catchUp): this path waits for its receipt (told, untold).
      if (this.taken.has(threadId)) return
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
    if (this.sending.has(sessionId) || this.taken.has(sessionId)) return ''
    const heard = this.heardRow(sessionId)
    if (heard === undefined) return ''
    const thread = this.deps.getSession(sessionId)
    const rules = thread ? this.rulesFor(thread) : null
    const line = thread && rules ? changeLine(heard, rules, { work: isWork(thread) }) : ''
    // The row stays until the send carrying the line is delivered (`told`): a send that fails, or a restart
    // before it lands, leaves the change owed to the next one.
    if (line && rules) this.taken.set(sessionId, rules)
    else this.setHeard(sessionId, null)
    return line
  }

  /** What `catchUp` handed to a send not yet delivered, per thread. */
  private readonly taken = new Map<string, EffectiveRules>()

  /** The send that carried `catchUp`'s line was delivered: the thread heard the rules as far as that line. */
  told(sessionId: string): void {
    const rules = this.taken.get(sessionId)
    if (!rules) return
    this.taken.delete(sessionId)
    this.heardUpTo(sessionId, rules)
    this.afterReceipt(sessionId)
  }

  /** The send that carried `catchUp`'s line failed: the change stays owed on disk. */
  untold(sessionId: string): void {
    this.taken.delete(sessionId)
  }

  /** An edit made while a message carried a line is told next, in order, into the live turn that message opened. */
  private afterReceipt(sessionId: string): void {
    if (this.heardRow(sessionId) !== undefined && this.deps.live().includes(sessionId)) this.deliver(sessionId)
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

/** A job's thread with no repo open has no branch to review or test; one that opened a repo reads those rules as any thread. */
const isWork = (session: Pick<SessionMeta, 'scope' | 'openedRepo'>): boolean => sessionScopeOf(session) === 'work' && !session.openedRepo

function parseRules(raw: string | null): EffectiveRules | null {
  if (!raw) return null
  try {
    return EffectiveRulesSchema.parse(JSON.parse(raw))
  } catch {
    return null
  }
}
