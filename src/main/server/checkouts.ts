import { statSync } from 'node:fs'
import {
  checkoutsStatus,
  FETCH_EVERY_MS,
  keepsCheckouts,
  pickedFor,
  pickKey,
  type CheckoutProject,
  type CheckoutRow,
  type CheckoutsFact,
  type CheckoutsList
} from '@shared/checkouts'
import { actingKind, mayAct, type Caller, type ComputerKind, type HostKind } from '@shared/computerKind'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import type { SyncStatus } from '@shared/syncStatus'

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * This computer's linked checkouts (plan two, lane L4; docs/agents/one-project-across-hosts.md "Checkouts on each
 * computer"). A round reads each linked project's checkout here (one per link id, the oldest copy), fetching one whose
 * last fetch is `FETCH_EVERY_MS` old where this computer has a GitHub sign-in (worktrees that share a repository and a
 * remote share one fetch, its time and its failure), and tells the host facts (`moved`). It
 * runs a minute after boot, then on the host facts' slow read (`CHECKOUTS_READ_MS`, hostFacts.ts `slow`: no timer of
 * its own), on Sync now with every fetch due, and after a Pull. Only an asked round says "syncing" as it starts. Nothing here clones, pulls or
 * resets but `pull`, on his press, fast-forward only. A given or managed computer keeps none: no round runs there.
 */
export interface CheckoutsDeps {
  environmentId: string
  /** This computer's kind as it knows itself: `given` where it acts as a given or managed one (hostRules.ts `actsAsGiven`), else null. */
  kind: () => ComputerKind | null
  listProjects: () => ProjectMeta[]
  /** This computer has a GitHub sign-in to fetch with (github.ts ghAuthToken). */
  signedIn: () => Promise<boolean>
  read: (cwd: string) => Promise<Omit<CheckoutRow, 'project' | 'name' | 'fetchedAt'>>
  /** What `fetch` would bring up to date there, the same for checkouts one fetch serves (gitops.ts gitFetchKey); null when it cannot be read. */
  fetchKey: (cwd: string) => Promise<string | null>
  fetch: (cwd: string) => Promise<void>
  /** A folder is there (a checkout or not); a stand-in's in tests. */
  exists?: (cwd: string) => boolean
  pull: (cwd: string) => Promise<void>
  /** The box's list (its linked projects and his picks), or null when there is none to ask. */
  list: () => Promise<CheckoutsList | null>
  moved: () => void
  now?: () => number
  log?: (line: string) => void
}

/** Why Pull is refused from afar on a given or managed computer: its checkouts are its own. */
export const GIVEN_PULL_REFUSAL = 'refused: this computer pulls a checkout only when asked on it'

type Linked = { project: ProjectMeta; cwd: string }

export class Checkouts {
  private rows: CheckoutRow[] = []
  private fact: CheckoutsFact | null = null
  private picked: string[] | null = null
  private readonly fetchedAt = new Map<string, number>()
  private at: number | null = null
  private tried: number | null = null
  private error: string | null = null
  private running: Promise<void> | null = null
  private first: ReturnType<typeof setTimeout> | null = null
  private readonly now: () => number

  constructor(private readonly deps: CheckoutsDeps) {
    this.now = deps.now ?? Date.now
  }

  private on(): boolean {
    return keepsCheckouts(this.deps.kind())
  }

  /** The first round a minute after boot, so it never weighs on the start; the host facts' slow read runs the rest. */
  start(firstMs = 60_000): void {
    this.first = setTimeout(() => void this.round(), firstMs)
    this.first.unref?.()
  }

  stop(): void {
    if (this.first) clearTimeout(this.first)
    this.first = null
  }

  /** The facts' part: null before the first round, and on a computer that keeps none. */
  snapshot(): CheckoutsFact | null {
    return this.on() ? this.fact : null
  }

  records(): SyncStatus[] {
    return [
      checkoutsStatus({
        host: this.deps.environmentId,
        on: this.on(),
        running: this.running !== null,
        rows: this.rows,
        picked: this.picked,
        at: this.at,
        tried: this.tried,
        error: this.error
      })
    ]
  }

  /** Sync now: a round with every fetch due. */
  syncNow(): Promise<void> {
    return this.round(true)
  }

  /** One round; a second ask while one runs shares it. */
  round(fetchAll = false): Promise<void> {
    if (!this.on()) return Promise.resolve()
    this.running ??= this.runRound(fetchAll).finally(() => {
      this.running = null
      this.deps.moved()
    })
    return this.running
  }

  private linked(): Linked[] {
    const byLink = new Map<string, ProjectMeta>()
    for (const p of this.deps.listProjects()) {
      if (!p.linkId || !p.cwd || p.archived) continue
      const had = byLink.get(p.linkId)
      if (!had || p.createdAt < had.createdAt) byLink.set(p.linkId, p)
    }
    return [...byLink.values()].map((project) => ({ project, cwd: project.cwd }))
  }

  /** `due` in sets that one fetch serves, each with the others of `all` it serves too; one with no key is a set alone. */
  private async fetchSets(due: Linked[], all: Linked[]): Promise<Linked[][]> {
    const sets = new Map<string | Linked, Linked[]>()
    const keyOf = (one: Linked): Promise<string | null> => this.deps.fetchKey(one.cwd).catch(() => null)
    for (const one of due) {
      const key = (await keyOf(one)) ?? one
      sets.set(key, [...(sets.get(key) ?? []), one])
    }
    // A folder that is no checkout is due every round: alone, it has no others read.
    if ([...sets.keys()].some((key) => typeof key === 'string')) {
      for (const one of all) if (!due.includes(one)) sets.get((await keyOf(one)) ?? one)?.push(one)
    }
    return [...sets.values()]
  }

  private markFetched(set: Linked[]): void {
    const at = this.now()
    for (const { project } of set) this.fetchedAt.set(project.linkId!, at)
  }

  private async runRound(fetchAll: boolean): Promise<void> {
    const started = this.now()
    this.tried = started
    // Sync now shows it syncing; a round on the slow read says only what it found.
    if (fetchAll) this.deps.moved()
    const signedIn = await this.deps.signedIn().catch(() => false)
    const rows: CheckoutRow[] = []
    const failures: string[] = []
    const linked = this.linked()
    const due = linked.filter(({ project }) => {
      const last = this.fetchedAt.get(project.linkId!)
      return signedIn && (fetchAll || last === undefined || started - last >= FETCH_EVERY_MS)
    })
    const fetchFailed = new Map<Linked, string>()
    for (const set of await this.fetchSets(due, linked)) {
      try {
        await this.deps.fetch(set[0].cwd)
        this.markFetched(set)
      } catch (err) {
        for (const one of set) fetchFailed.set(one, `${one.project.name}: ${firstLine(err)}`)
      }
    }
    // Read once every fetch is in: a checkout may be moved by the fetch of another.
    for (const one of linked) {
      const { project, cwd } = one
      try {
        const read = await this.deps.read(cwd)
        rows.push({ project: project.linkId!, name: project.name, ...read, fetchedAt: this.fetchedAt.get(project.linkId!) ?? null })
        const failed = fetchFailed.get(one)
        if (failed) failures.push(failed)
      } catch {
        // A folder that is no checkout (CosmicClient: several repos inside, none at its top) has nothing to fetch, so
        // its fetch is no failure: it is a row that says so. A folder gone has no row, as a project with no copy here.
        if ((this.deps.exists ?? isDirectory)(cwd)) rows.push({ project: project.linkId!, name: project.name, branch: null, ahead: null, behind: null, uncommitted: 0, fetchedAt: null, notGit: true })
      }
    }
    this.rows = rows
    this.fact = { at: this.now(), rows }
    try {
      const list = await this.deps.list()
      this.picked = list ? pickedFor(this.deps.kind(), list.picks[this.deps.environmentId], list.projects) : null
    } catch (err) {
      this.log(`no list from the box (${firstLine(err)})`)
      this.picked = null
    }
    this.error = failures.length ? `Could not fetch ${failures.join('; ')}`.slice(0, 500) : null
    if (!this.error) this.at = this.now()
  }

  /** His Pull: the project's checkout here, fast-forward only, then read again. */
  async pull(projectLinkId: string, afar: boolean): Promise<CheckoutsFact | null> {
    if (afar && !this.on()) throw new Error(GIVEN_PULL_REFUSAL)
    const linked = this.linked()
    const one = linked.find((l) => l.project.linkId === projectLinkId)
    if (!one) throw new Error('No checkout of that project on this computer')
    await this.deps.pull(one.cwd)
    for (const set of await this.fetchSets([one], linked)) this.markFetched(set)
    await this.round()
    return this.snapshot()
  }

  private log(line: string): void {
    ;(this.deps.log ?? ((l: string) => console.log(`[checkouts] ${l}`)))(line)
  }
}

const firstLine = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split('\n')[0].slice(0, 200)

/**
 * The box's `checkouts.list` from its own rows: each linked project in a linked workspace once (the oldest copy), with
 * what project.ensureLinked needs to clone it on another computer, and his pick for each computer that has one.
 */
export function checkoutsList(r: {
  projects: readonly ProjectMeta[]
  workspaces: readonly WorkspaceMeta[]
  workRoot: string
  picks: Record<string, string[] | null>
}): CheckoutsList {
  const workspaces = new Map(r.workspaces.map((w) => [w.id, w]))
  const byLink = new Map<string, CheckoutProject & { createdAt: number }>()
  for (const p of r.projects) {
    const ws = workspaces.get(p.workspaceId)
    if (!p.linkId || !ws?.linkId || p.archived) continue
    const had = byLink.get(p.linkId)
    if (had && had.createdAt <= p.createdAt) continue
    byLink.set(p.linkId, {
      createdAt: p.createdAt,
      projectLinkId: p.linkId,
      workspaceLinkId: ws.linkId,
      name: p.name,
      branch: p.branch,
      mode: p.mode,
      callerWorkspacePath: ws.path,
      callerProjectCwd: p.cwd,
      callerWorkRoot: r.workRoot,
      ...(ws.githubRepo ? { workspaceGithubRepo: ws.githubRepo } : {}),
      ...(ws.git === false ? { notGit: true as const } : {})
    })
  }
  const projects = [...byLink.values()]
    .map(({ createdAt: _, ...p }) => p)
    .sort((a, b) => a.name.localeCompare(b.name))
  return { projects, picks: r.picks }
}

/** His pick for a computer as the box keeps it: a list of link ids, else null (the default). */
export function readPick(raw: string | null | undefined): string[] | null {
  if (!raw) return null
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : null
  } catch {
    return null
  }
}

/**
 * Whether `caller` may set the pick of `target` on the box: a row of the sync policy (`mayAct` 'syncPolicy': the giver
 * any computer's, an own computer its own and other own computers'); a given or managed computer's is fixed. Null
 * `caller` is this host's own socket; null `target` is a computer the box does not know.
 */
export function pickRefusal(caller: Caller | null, target: HostKind | 'box' | null): string | null {
  if (target === null) return 'refused: the box does not know that computer'
  const acting = target === 'box' ? 'box' : actingKind(target)
  if (!keepsCheckouts(acting)) return 'refused: a given or managed computer keeps no checkouts from the sync'
  if (caller !== null && !mayAct(caller, acting, 'syncPolicy')) return `forbidden: this computer may not choose the projects of a ${acting === 'box' ? 'box' : `${acting} computer`}`
  return null
}

export { pickKey }
