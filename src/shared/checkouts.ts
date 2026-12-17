import { z } from 'zod'
import type { ComputerKind } from './computerKind'
import { EnsureLinkedArgsSchema } from './projectLinks'
import type { SyncStatus } from './syncStatus'

/**
 * Checkouts as a synced kind (plan two, lane L4; docs/agents/one-project-across-hosts.md "Checkouts on each
 * computer"). Each computer reads its linked checkouts (branch, ahead, behind, uncommitted), fetches each at most every
 * `FETCH_EVERY_MS` where it has a GitHub sign-in, and says them in its host facts' slow `checkouts` part. Which linked
 * projects a computer keeps is his pick, held on the box in its sync options (shared/syncPolicy.ts); a given or
 * managed computer keeps none, fixed. Clone (project.ensureLinked with `clone`) and Pull (fast-forward only) run on
 * his press; Sync now fetches.
 */

/** A linked checkout fetched at most this often. */
export const FETCH_EVERY_MS = 30 * 60_000
/** How often a computer reads its checkouts again (the facts' slow parts' pace). */
export const CHECKOUTS_READ_MS = 10 * 60_000

export const CheckoutRowSchema = z.object({
  /** The project's link id. */
  project: z.string().min(1).max(64),
  name: z.string().max(300),
  /** Null on a detached HEAD. */
  branch: z.string().max(300).nullable(),
  /** Against its upstream as last fetched; null with no upstream. */
  ahead: z.number().int().nullable(),
  behind: z.number().int().nullable(),
  /** Files that differ from HEAD, untracked ones too. */
  uncommitted: z.number().int(),
  /** The last fetch that went through, by this computer's clock; null when it never fetched (no sign-in). */
  fetchedAt: z.number().nullable(),
  /** Its folder is here but no git checkout (several repos inside, or none): nothing to fetch, pull or count behind. */
  notGit: z.literal(true).optional()
})
export type CheckoutRow = z.infer<typeof CheckoutRowSchema>

/** The host-facts part. A row that does not read is dropped alone. */
export const CheckoutsFactSchema = z.object({
  at: z.number(),
  rows: z.array(z.unknown()).transform((items) =>
    items.flatMap((item) => {
      const read = CheckoutRowSchema.safeParse(item)
      return read.success ? [read.data] : []
    })
  )
})
export type CheckoutsFact = z.infer<typeof CheckoutsFactSchema>

/**
 * A linked project as the box has it, with what project.ensureLinked needs to clone it elsewhere. `notGit`: its folder
 * there is no git checkout, so no computer can clone it.
 */
export const CheckoutProjectSchema = EnsureLinkedArgsSchema.omit({ dryRun: true, clone: true }).extend({ notGit: z.literal(true).optional() })
export type CheckoutProject = z.infer<typeof CheckoutProjectSchema>

/** Why a linked project with no checkout here cannot be cloned: no git checkout behind it, or no GitHub repo on record. */
export type CloneBlock = 'not-git' | 'no-repo'

/** What keeps Clone from making a project here, or null when it can: the repo it would clone from is the only way in. */
export const cloneBlock = (p: { workspaceGithubRepo?: string; notGit?: true }): CloneBlock | null => (p.notGit ? 'not-git' : p.workspaceGithubRepo?.trim() ? null : 'no-repo')

/** A block in his words, as the Checkouts dialog's line and the readiness row group them. */
export const CLONE_BLOCK_WORDS: Record<CloneBlock, string> = { 'no-repo': 'No GitHub repo on record', 'not-git': 'Not a git project' }

/** The reasons a list of projects cannot be cloned, grouped: "No GitHub repo on record: SchedUni, SeeTheReaction. Not a git project: CosmicClient". */
export function cloneBlockWords(cannot: readonly { name: string; why: CloneBlock }[]): string {
  return (['no-repo', 'not-git'] as const)
    .map((why) => {
      const names = cannot.filter((c) => c.why === why).map((c) => c.name)
      if (!names.length) return null
      const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names
      return `${CLONE_BLOCK_WORDS[why]}: ${shown.join(', ')}`
    })
    .filter((w): w is string => !!w)
    .join('. ')
}

/** `checkouts.list`: the box's linked projects and his pick for each computer (null: the default for its kind). */
export type CheckoutsList = { projects: CheckoutProject[]; picks: Record<string, string[] | null> }

/** Where the box kept one computer's pick before sync options held it: read once and moved (remote/syncPolicy.ts). */
export const pickKey = (envId: string): string => `sync.checkouts.${envId}`

/** Whether a computer of this kind keeps checkouts at all: the giver, an own computer and the box do; a given or
 *  managed computer's checkouts are made on it alone and are none of the sync's ("none, fixed"). */
export const keepsCheckouts = (kind: ComputerKind | 'box' | null): boolean => kind === null || kind === 'giver' || kind === 'own' || kind === 'box'

/** The projects a computer keeps: his pick, else every linked project; none where its kind keeps none. A picked
 *  project the box no longer links is dropped. */
export function pickedFor(kind: ComputerKind | 'box' | null, pick: readonly string[] | null | undefined, projects: readonly { projectLinkId: string }[]): string[] {
  if (!keepsCheckouts(kind)) return []
  const all = projects.map((p) => p.projectLinkId)
  if (!pick) return all
  const wanted = new Set(pick)
  return all.filter((id) => wanted.has(id))
}

/** A checkout that a fast-forward pull would move: behind its upstream and nothing of its own on top. */
export const pullable = (row: Pick<CheckoutRow, 'ahead' | 'behind'>): boolean => (row.behind ?? 0) > 0 && (row.ahead ?? 0) === 0

/**
 * The computer's own `checkouts` record: off where it keeps none, syncing while a round runs, failed when a fetch
 * failed, behind while a picked project has no checkout here or a checkout is behind (`pending` counts them), else
 * in step. `at` is the last round that went through.
 */
export function checkoutsStatus(r: {
  host: string
  on: boolean
  running: boolean
  rows: readonly CheckoutRow[]
  /** The picked projects; null when the pick could not be read (no box answer), so only the rows count. */
  picked: readonly string[] | null
  at: number | null
  tried: number | null
  error: string | null
}): SyncStatus {
  const base = { kind: 'checkouts', host: r.host, at: r.at, tried: r.tried, pending: null, detail: null }
  if (!r.on) return { ...base, state: 'off' }
  if (r.running) return { ...base, state: 'syncing' }
  if (r.error) return { ...base, state: 'failed', detail: r.error }
  const here = new Set(r.rows.map((row) => row.project))
  const kept = r.picked ? new Set(r.picked) : here
  const missing = r.picked ? r.picked.filter((id) => !here.has(id)).length : 0
  const behind = r.rows.filter((row) => kept.has(row.project) && (row.behind ?? 0) > 0).length
  if (missing + behind > 0) return { ...base, state: 'behind', pending: missing + behind }
  return { ...base, state: r.at === null ? 'behind' : 'in-step' }
}

/**
 * A checkout in his words: "main, 3 behind, 2 uncommitted"; "main, in step"; "Not here"; and for one Clone cannot make,
 * why: "Not here, no GitHub repo on record".
 */
export function checkoutWords(row: Pick<CheckoutRow, 'branch' | 'ahead' | 'behind' | 'uncommitted' | 'notGit'> | null, block: CloneBlock | null = null): string {
  if (!row) return block ? `Not here, ${CLONE_BLOCK_WORDS[block].charAt(0).toLowerCase()}${CLONE_BLOCK_WORDS[block].slice(1)}` : 'Not here'
  if (row.notGit) return CLONE_BLOCK_WORDS['not-git']
  const parts = [row.branch ?? 'Detached']
  if (row.behind) parts.push(`${row.behind} behind`)
  if (row.ahead) parts.push(`${row.ahead} ahead`)
  if (row.uncommitted) parts.push(`${row.uncommitted} uncommitted`)
  if (parts.length === 1) parts.push(row.behind === null ? 'no upstream' : 'in step')
  return parts.join(', ')
}

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const CheckoutsRequestSchemas = [
  /** → CheckoutsList: the box's, through this computer's link to it when it has one. */
  request('checkouts.list', z.object({}).optional()),
  /** → CheckoutsList: his pick for one computer set on the box; null goes back to the default. */
  request('checkouts.pick.set', z.object({ host: z.string().min(1).max(64), projects: z.array(z.string().min(1).max(64)).max(500).nullable() })),
  /** → CheckoutsFact | null: this computer's checkout of the project pulled, fast-forward only, and read again. */
  request('checkouts.pull', z.object({ project: z.string().min(1).max(64) }))
] as const

/** One project as the Checkouts dialog shows it on one computer. */
export type CheckoutLine = { project: CheckoutProject; kept: boolean; row: CheckoutRow | null }

/**
 * The Checkouts dialog's rows for one computer: every linked project the box lists, whether his pick keeps it there,
 * and its checkout from that computer's facts; then what Clone (kept, not here, with a repo to clone) and Pull (kept, behind, nothing of its
 * own on top) would take.
 */
export function checkoutLines(
  list: CheckoutsList,
  host: string,
  kind: ComputerKind | 'box' | null,
  fact: Pick<CheckoutsFact, 'rows'> | null | undefined
): { lines: CheckoutLine[]; clone: CheckoutProject[]; pull: CheckoutRow[] } {
  const kept = new Set(pickedFor(kind, list.picks[host], list.projects))
  const rows = new Map((fact?.rows ?? []).map((r) => [r.project, r]))
  const lines = list.projects.map((project) => ({ project, kept: kept.has(project.projectLinkId), row: rows.get(project.projectLinkId) ?? null }))
  return {
    lines,
    // a project no computer can clone is left out: its line says why
    clone: lines.filter((l) => l.kept && !l.row && !cloneBlock(l.project)).map((l) => l.project),
    pull: lines.flatMap((l) => (l.kept && l.row && pullable(l.row) ? [l.row] : []))
  }
}

/** His pick with one project turned on or off, from what it is now (null: every project). */
export function withPick(list: CheckoutsList, host: string, project: string, on: boolean): string[] {
  const now = list.picks[host] ?? list.projects.map((p) => p.projectLinkId)
  const next = new Set(now)
  if (on) next.add(project)
  else next.delete(project)
  return list.projects.map((p) => p.projectLinkId).filter((id) => next.has(id))
}

/** A verb with what it takes: "Clone temp-code" for one, "Clone 3 projects" for more. */
export const verbWords = (verb: string, names: readonly string[]): string => (names.length === 1 ? `${verb} ${names[0]}` : `${verb} ${names.length} projects`)
