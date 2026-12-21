// From T3 Code's apps/server/src/preview/SessionControl.ts (MIT, Copyright (c) 2026 T3 Tools Inc.; THIRD-PARTY-NOTICES.md),
// in plain TypeScript: Effect's tagged error is a plain class, the agent is a thread, and the merged human input is gone
// (he types into the live page himself; nothing relays his keys).

/** Why a call lost the page: the codes a tool answer names. */
export type ControlReason = 'agentMismatch' | 'ownerDrives' | 'closed' | 'interrupted'

export class BrowserControlInterrupted extends Error {
  constructor(
    message = 'Browser control changed. Read the page again before trying again.',
    readonly reason: ControlReason = 'interrupted'
  ) {
    super(message)
  }
}

const settle = (work: Promise<unknown>): Promise<void> =>
  work.then(
    () => undefined,
    () => undefined
  )

/**
 * Who drives one page, and the order its work runs in: a thread's acts queue one after another; his Take over reserves
 * the page at once, aborts the in-flight agent act's signal, and waits up to `TAKE_DRAIN_MS` for it to unwind cleanly
 * (queued and new agent acts are refused immediately); Hand back bumps the generation, so every ref and every act
 * queued under the old one dies.
 */
/** Maximum time Take over waits for an aborted in-flight agent act to unwind once ownership is reserved. */
export const TAKE_DRAIN_MS = 2_000

export class SessionControl {
  private tail: Promise<unknown> = Promise.resolve()
  private pending: Promise<void> = Promise.resolve()
  private owner: string | null = null
  private epoch = 0
  private closed = false
  private activeAgent: AbortController | null = null

  constructor(
    /** The thread the page belongs to (its root; a subagent shares it). */
    readonly threadId: string,
    private readonly onGenerationChange: () => void = () => {}
  ) {}

  get controller(): string | null {
    return this.owner
  }

  get generation(): number {
    return this.epoch
  }

  private enqueue<A>(run: () => Promise<A>): Promise<A> {
    const result = this.tail.then(run)
    this.tail = result.then(
      () => this.pending,
      () => this.pending
    )
    return result
  }

  /** An act can answer before its navigation commits, while later acts still wait for it. */
  track(work: Promise<unknown>): void {
    this.pending = Promise.all([this.pending, settle(work)]).then(() => undefined)
  }

  private assertOpen(): void {
    if (this.closed) throw new BrowserControlInterrupted('This page is closed.', 'closed')
  }

  private changeOwner(owner: string | null): void {
    this.owner = owner
    this.epoch++
    this.onGenerationChange()
  }

  private action<A>(allowed: () => boolean, run: () => Promise<A>): Promise<A> {
    this.assertOpen()
    if (!allowed()) throw new BrowserControlInterrupted('You do not control this page.')
    const epoch = this.epoch
    return this.enqueue(async () => {
      this.assertOpen()
      if (epoch !== this.epoch || !allowed()) throw new BrowserControlInterrupted()
      return run()
    })
  }

  agentMayAct(threadId: string): boolean {
    return this.threadId === threadId
  }

  /** A thread's act: queued, refused while he holds the page or when the page is another thread's. */
  async agent<A>(threadId: string, run: (signal: AbortSignal) => Promise<A>): Promise<A> {
    if (!this.agentMayAct(threadId)) throw new BrowserControlInterrupted('This page belongs to another thread.', 'agentMismatch')
    if (this.owner !== null) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
    return this.action(
      () => this.agentMayAct(threadId) && this.owner === null,
      async () => {
        const ac = new AbortController()
        this.activeAgent = ac
        try {
          return await run(ac.signal)
        } finally {
          if (this.activeAgent === ac) this.activeAgent = null
        }
      }
    )
  }

  /** Work of the page itself (a reload after sleep): queued, never refused for who drives. */
  system<A>(run: () => Promise<A>): Promise<A> {
    this.assertOpen()
    return this.enqueue(async () => {
      this.assertOpen()
      return run()
    })
  }

  /** His Take over: reserves ownership at once, aborts any in-flight agent act, and waits up to `drainMs` for unwind. */
  async take(viewer: string, opts: { drainMs?: number } = {}): Promise<void> {
    this.assertOpen()
    if (this.owner !== null && this.owner !== viewer) throw new BrowserControlInterrupted('Another window holds this page.')
    if (this.owner !== viewer) this.changeOwner(viewer)
    this.activeAgent?.abort(new BrowserControlInterrupted('He is driving this page.', 'ownerDrives'))
    const drained = this.action(
      () => this.owner === viewer,
      async () => {}
    )
    const limit = opts.drainMs ?? TAKE_DRAIN_MS
    if (limit <= 0) return drained
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      drained,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, limit)
        timer.unref?.()
      })
    ]).finally(() => {
      if (timer) clearTimeout(timer)
    })
    // Swallow a late rejection if ownership changed after the drain bound elapsed while another caller took over.
    void drained.catch(() => undefined)
    this.assertOpen()
    if (this.owner !== viewer) throw new BrowserControlInterrupted('Browser control changed before Take over settled.')
  }

  /** His Hand back: a new generation, so the thread's next read is fresh. */
  async release(viewer: string): Promise<void> {
    this.assertOpen()
    if (this.owner !== viewer) throw new BrowserControlInterrupted('Only the window that took this page can hand it back.')
    this.changeOwner(null)
    await this.enqueue(async () => {})
  }

  async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true
      this.changeOwner(null)
    }
    await this.tail
  }
}
