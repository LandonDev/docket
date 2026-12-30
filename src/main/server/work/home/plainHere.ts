import type { WorkspaceMeta } from '@shared/domain'
import type { WorkspaceLink } from '@shared/contract-work-links'
import type { WorkDeps } from '../ctx'
import { pullLinks } from '../links'
import { isWorker } from '../../../worker'
import { listed, ON_WORKER, whyOf } from '../links/rule'
import { onLinksChange } from '../links/store'
import type { WorkCtx } from '../modules'
import { ONE_KIND_ASK_MS, PLAIN_AFTER_LINK_MS } from '../oneKind'
import { hostReadOf } from '../peer'
import type { JobRepos } from '../repoOpen'
import { farJobRowsOf, jobRowsOfRepo, LINK_PULL_WAIT_MS, scopeFactsOf, WORK_OFF } from '../scope'
import { denied } from './standIn'

/** A start another computer sent: `jobHome`, the computer that keeps the repo's job, as the starter's computer has it. It
 *  only words a job that could not be asked: which job the repo has is this computer's links and that home's answer. */
export interface PlainFar { jobHome: string | null; /** a spawn that asks again: it waits no longer than a start made here */ again?: true }
/** A repo of a job whose tools do not work here yet: the job's name where this computer knows it, and why. */
export interface PlainBlock {
  job: string | null
  why: string
  /** the sectors of the jobs it names: each has to come before the thread hears its tools work */
  sectors?: string[]
  /** other jobs of the repo are not blocked: the thread has their tools now */
  some?: true
}

/** How long a start another computer sent waits for the job's home; one made here waits `ONE_KIND_ASK_MS`. The home is asked again after. */
export const PLAIN_FAR_WAIT_MS = 10_000
/** How often a home that could not be asked is asked again. */
export const PLAIN_RETRY_MS = 30_000

const within = async <T>(ms: number, run: Promise<T>): Promise<T | 'late'> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), ms)))
  return Promise.race([run, late]).finally(() => clearTimeout(timer))
}

/**
 * The job of his own plain thread on a computer that does not keep that job (docs/agents/workspace-links.md "On a
 * second computer"). The repo's jobs are read from this computer's copies of the links, brought up to date first for
 * a start another computer sent, since a repo copied here a moment ago has none yet. Each job's home then confirms its
 * link (`JobRepos.birth`), which makes the stand-in the thread is recorded with (scope.ts `jobOfRow`). A home that
 * cannot be asked gives no job: the caller hears why, and the home is asked again until it answers. `hearKind` reads his
 * "Keep work and code apart" for the job at its home, or throws.
 */
export function mountPlainHere(ctx: WorkCtx, deps: WorkDeps, repos: Pick<JobRepos, 'birth'>, hearKind: (job: WorkspaceMeta) => Promise<void>): () => void {
  const { registry } = deps
  const facts = scopeFactsOf(registry)
  const codeOf = (id: string): WorkspaceMeta | undefined => registry.listWorkspaces().find((w) => w.id === id && w.kind !== 'work')
  /** the links still to be confirmed, as repo and job (`keyOf`) */
  const waiting = new Map<string, { code: string; host: string; job: string }>()
  const keyOf = (code: WorkspaceMeta, row: WorkspaceLink): string => `${code.id}\n${row.workHost}\n${row.workWorkspaceId}`
  const asking = new Map<string, Promise<string | null>>()
  let timer: ReturnType<typeof setInterval> | undefined
  let soon: ReturnType<typeof setTimeout> | undefined
  let closed = false

  /** Asks each computer reached now for its rows, at once. The ones that answered. */
  const pull = async (): Promise<ReadonlySet<string>> => {
    const answered = new Set<string>()
    const hosts = hostReadOf(ctx)?.hosts() ?? []
    await within(LINK_PULL_WAIT_MS, Promise.all(hosts.map(async (host) => {
      if (!(await pullLinks(ctx, host)).length) answered.add(host)
    })))
    return answered
  }

  /** The home's word on one job of the repo, once however many ask: null once this computer stands in for it, else why not. */
  const ask = (code: WorkspaceMeta, row: WorkspaceLink): Promise<string | null> => {
    const key = keyOf(code, row)
    const running = asking.get(key)
    if (running) return running
    const run = (async () => {
      try {
        const site = await repos.birth({ host: row.workHost, workspaceId: row.workWorkspaceId }, code.id)
        const job = registry.listWorkspaces().find((w) => w.id === site.from.workspaceId)
        if (closed || job?.sector !== row.workSector) return 'the job changed'
        // His "Keep work and code apart" for that job, before any thread takes a tool of it.
        await hearKind(job)
        waiting.delete(key)
        // The repo's other threads here take the job too, a live harness at its next turn.
        registry.backfillPlainJobs?.()
        registry.plainRearm?.()
        registry.plainJobCame?.(code.id)
        return null
      } catch (err) {
        if (!closed) waitFor(code, row)
        return whyOf(err)
      }
    })().finally(() => asking.delete(key))
    asking.set(key, run)
    return run
  }

  const waitFor = (code: WorkspaceMeta, row: WorkspaceLink): void => {
    waiting.set(keyOf(code, row), { code: code.id, host: row.workHost, job: row.workWorkspaceId })
    if (timer) return
    timer = setInterval(() => {
      for (const [key, want] of [...waiting]) {
        const code = codeOf(want.code)
        const row = code && farJobRowsOf(facts, code).find((r) => r.workHost === want.host && r.workWorkspaceId === want.job)
        if (!code || !row) waiting.delete(key)
        else if (ctx.enabled()) void ask(code, row)
      }
      if (waiting.size) return
      clearInterval(timer)
      timer = undefined
    }, PLAIN_RETRY_MS)
    timer.unref?.()
  }

  registry.plainJobHere = async (workspaceId, far) => {
    const code = codeOf(workspaceId)
    if (!code || closed) return null
    // This computer keeps every job of the repo: there is no home to ask, and no start waits for one.
    const known = jobRowsOfRepo(facts, code)
    if (known.length && known.every((r) => r.workHost === deps.environmentId)) return null
    // Work off here, or a computer that runs no job of his (a given one): nothing is asked, and only a starter elsewhere hears.
    // Nor on a worker, whatever its switch says.
    const off = isWorker() ? ON_WORKER : !ctx.enabled() ? WORK_OFF : deps.homeRoute?.ownHost?.() ? null : denied
    const answered = far && !off ? await pull() : null
    const rows = farJobRowsOf(facts, code)
    if (!rows.length) {
      // No link of the repo is here, and the computer the starter's names as its job's home did not say.
      const home = far?.jobHome
      if (!home || home === deps.environmentId || answered?.has(home) || jobRowsOfRepo(facts, code).length) return null
      return { job: null, why: off ?? 'the computer that keeps the job did not answer' }
    }
    const some = jobRowsOfRepo(facts, code).some((r) => r.workHost === deps.environmentId)
    const blockOf = (blocked: readonly { row: WorkspaceLink; why: string }[]): PlainBlock | null => !blocked.length ? null : {
      job: listed(blocked.map((b) => b.row.workName)), why: blocked[0]!.why, sectors: blocked.map((b) => b.row.workSector!), ...(some || blocked.length < rows.length ? { some: true } : {})
    }
    if (off) return far ? blockOf(rows.map((row) => ({ row, why: off }))) : null
    const limit = far && !far.again ? PLAIN_FAR_WAIT_MS : ONE_KIND_ASK_MS
    const answers = await Promise.all(rows.map(async (row) => {
      // A thread made here goes by the stand-in this computer has: its home is asked at the spawn and at each call. While
      // his "Keep work and code apart" was the last word heard of that job nothing else asks, so it is asked here.
      const stand = registry.listWorkspaces().find((w) => w.kind === 'work' && w.home === row.workHost && w.sector === row.workSector)
      if (stand && !far) {
        if (registry.oneKindNow?.(stand.id) === false) await within(ONE_KIND_ASK_MS, hearKind(stand).catch(() => {}))
        return []
      }
      const why = await within(limit, ask(code, row))
      return why === null ? [] : [{ row, why: why === 'late' ? (registry.jobWaits?.()?.message ?? 'no answer in time') : why }]
    }))
    return blockOf(answers.flat())
  }

  /** A repo he links while its threads are open here: the job's home is asked now, not at their next start. */
  const linked = (): void => {
    if (!ctx.enabled()) return
    const open = deps.db.prepare(`SELECT 1 FROM sessions s LEFT JOIN projects p ON p.id = s.project_id
      WHERE s.archived = 0 AND s.moved_to IS NULL AND s.scope <> 'work' AND COALESCE(p.workspace_id, s.workspace_id) = ? LIMIT 1`)
    for (const code of registry.listWorkspaces()) {
      if (code.kind === 'work' || !farJobRowsOf(facts, code).length || !open.get(code.id)) continue
      void registry.plainJobHere?.(code.id).catch(() => {})
    }
  }
  const off = onLinksChange(() => {
    clearTimeout(soon)
    soon = setTimeout(linked, PLAIN_AFTER_LINK_MS)
    soon.unref?.()
  })
  return () => {
    closed = true
    off()
    clearInterval(timer)
    clearTimeout(soon)
    registry.plainJobHere = undefined
  }
}
