import { createHash } from 'node:crypto'
import type { WorkspaceMeta } from '@shared/domain'
import { jobName } from '../../jobAuthority'
import type { WorkDeps } from '../ctx'
import type { AskedLinks } from '../repoOpen'
import { WORK_TASK_HEADING } from '../preamble'
import type { StandIns } from './standIn'

type Watching = { id: string; digest: string; pending?: boolean }
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

/** Only a fingerprint survives delivery. A running turn can take a change
 * through whisperLive. A sleeping thread gets a fresh read on its next turn. */
export class StandInGuidance {
  private watching = new Map<string, Watching>()
  private timer?: ReturnType<typeof setInterval>
  private refreshing = false
  private again = false
  private closed = false

  /** `stands`: whether the job still holds the thread, asked of its home for a thread in a repo (repoOpen.ts `stands`): a stand-in keeps no links. */
  constructor(private deps: WorkDeps, private service: StandIns, private rowOf: (id: string) => WorkspaceMeta | undefined, private stands: (id: string, asked?: AskedLinks) => Promise<boolean>) {}

  close(): void {
    this.closed = true
    clearInterval(this.timer)
    this.watching.clear()
  }

  private unavailable(row: WorkspaceMeta): string {
    return `Could not read the house rules on ${jobName(this.deps.db, row.home!)}. Draft only until the rules can be read.`
  }

  private async read(row: WorkspaceMeta): Promise<string> {
    try {
      const { rules } = await this.service.read(row, 'rules')
      if (!Array.isArray(rules) || !rules.every(r => typeof r === 'string')) throw new Error('Invalid house rules')
      return rules.length
        ? [`House rules for ${row.name}, set by the owner. Follow each one in everything you write for this workspace.`, ...rules.map(r => '- ' + r)].join('\n')
        : 'The owner has no active house rules for this job.'
    } catch {
      return this.unavailable(row)
    }
  }

  /** The rules for one thread; null once his link to its repo is gone. */
  private async readFor(sessionId: string, row: WorkspaceMeta): Promise<string | null> {
    // Asked together: the wait before his message is one round trip, and rules read for a cut thread are dropped.
    const [stands, rules] = await Promise.all([this.stands(sessionId).catch(() => undefined), this.read(row)])
    return stands ? rules : stands === false ? null : this.unavailable(row)
  }

  /** `quiet`: a plain repo thread's (sessions.ts): rules that could not be read are left out, not said. */
  async prepare(sessionId: string, text: string, first: boolean, quiet = false): Promise<string> {
    const row = this.rowOf(sessionId)
    if (!row?.home || this.closed) return text
    const reply = this.readFor(sessionId, row)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 3000) })
    const result = await Promise.race([reply, timeout]).finally(() => clearTimeout(timer))
    if (this.closed || this.rowOf(sessionId)?.id !== row.id) return text
    if (result === null) {
      this.watching.delete(sessionId)
      return text
    }
    const part = result ?? this.unavailable(row)
    const seen = { id: row.id, digest: digest(part) }
    this.watching.set(sessionId, seen)
    // A slow reply may belong to an earlier turn or precede an edit. Use it
    // to trigger a fresh read, never to overwrite newer guidance.
    if (result === undefined) void reply.then(late => {
      if (this.watching.get(sessionId) === seen && (late === null || digest(late) !== seen.digest)) this.refresh()
    })
    // Desktop homes have no direct push to another desktop. Check only
    // while a turn is running, once per job even with several readers.
    if (!this.timer) {
      this.timer = setInterval(() => { if (!this.refreshing) this.refresh() }, 15_000)
      this.timer.unref()
    }
    if (quiet && part === this.unavailable(row)) return text
    const at = first ? text.indexOf('\n\n' + WORK_TASK_HEADING + '\n\n') : -1
    if (at >= 0) return text.slice(0, at) + '\n\n' + part + text.slice(at)
    return this.update(part) + '\n\n' + text
  }

  private update(part: string): string {
    return 'Replace any earlier house rules for this job with the following.\n' + part
  }

  changed(from: string): void {
    if (this.deps.homeRoute?.link?.()?.id === from && this.watching.size) this.refresh()
  }

  private refresh(): void {
    if (this.closed) return
    if (this.refreshing) { this.again = true; return }
    this.refreshing = true
    void this.checkRunning().catch(() => this.deps.log?.('Could not refresh the house rules.')).finally(() => {
      this.refreshing = false
      if (this.again) { this.again = false; this.refresh() }
    })
  }

  private async checkRunning(): Promise<void> {
    const reads = new Map<string, Promise<string>>()
    const running = (id: string) => this.deps.store.getSession(id)?.status === 'running'
    const checking: Promise<void>[] = []
    const asked: AskedLinks = new Map()
    for (const [session, seen] of this.watching) {
      const row = this.rowOf(session)
      if (this.deps.store.getSession(session)?.status === 'starting' || seen.pending) continue
      if (!row || row.id !== seen.id || !running(session)) {
        this.watching.delete(session)
        continue
      }
      const reply = reads.get(row.id) ?? this.read(row)
      reads.set(row.id, reply)
      // A home that does not say leaves this pass out; one that says the link is gone ends the watch.
      checking.push(Promise.all([reply, this.stands(session, asked).catch(() => undefined)]).then(([part, stands]) => {
        if (stands === false && this.watching.get(session) === seen) this.watching.delete(session)
        if (!stands) return
        const next = digest(part)
        if (this.closed || this.again || next === seen.digest || this.watching.get(session) !== seen ||
            !running(session) || this.rowOf(session)?.id !== seen.id) return
        // A provider may wait for its next tool result. Other threads
        // must still receive their changes in the meantime.
        seen.pending = true
        void this.deps.registry.whisperLive(session, this.update(part), true).then(taken => {
          if (taken) seen.digest = next
        }).finally(() => { seen.pending = false })
      }))
    }
    await Promise.all(checking)
    if (!this.watching.size) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }
}
