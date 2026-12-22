import { statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { filesPaneOf, type CanvasKind } from '@shared/work'
import { jobName } from '../../jobAuthority'
import { appRoot } from '../../appRoot'
import type { ToolCtx } from '../modules'
import { driveOf, probeDrive } from '../office/files/reach'
import { isGuestPath } from '../office/vm/files'
import { canonicalPath } from '../service/ctx'
import { JOB_PLACE, type JobReply } from './jobFolder'
import { JOB_FILES } from './jobLink'
import { jobHome } from './jobTools'
import { isNotReachable, locate, NotReachable, within, workspaceHere } from './policy'
import { walkNames } from './search'
import { allPlaces, refIn, SEARCH_HITS, wordsIn } from './tools'

/**
 * The file a thread names to a tool that opens one by path (docs/agents/work-files.md "A file named to another
 * tool"): `doc_read`, `sheet_read`, `pdf_extract`, `canvas_open` and their kin. A full path is taken as it is once a
 * file is there. Anything else is a name as `files_list` answers it, looked up in the places of the thread's job on
 * this computer: exactly one file of that name is opened, and every other answer is a refusal in words. A name is
 * never read against the program's own working folder.
 */

const HOW = 'List the job\'s files with files_list, open the one you mean with files_open (its `place` and `path`), and pass the `item` it answers.'
export const NO_FILE_AT = (path: string): string => `There is no file at ${path}. ${HOW}`
export const NAME_IN_NO_JOB = (name: string): string => `"${name}" is not a full path, and this chat is in no job, so there is no folder to look it up in. Give the file's full path.`
export const NOT_A_NAME = (name: string): string => `"${name}" is neither a full path nor a name files_list answers: no "." or ".." in it. ${HOW}`

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}
const same = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

/** A name's plain letters, for a search to narrow by: an accent is spelled two ways on a disk, and `same` settles it. */
const plainPieces = (name: string): string[] => name.normalize('NFC').toLowerCase().split(/[^!-~]+/).filter(Boolean)

/** A file of the name, as `files_open` takes it; `path` when it lies on this computer. `name`: its place, in words. */
interface Match {
  place: string
  name: string
  file: string
  path?: string
}

/** The full path of the one file `words` names for this thread, or a refusal that says how to name it. */
export const pathNamed = async (ctx: ToolCtx, words: string): Promise<string> => (await namedFile(ctx, words)).path

/**
 * The same, with `where`: what a read answers first when it was given a name, so a thread that had the name from
 * another computer's list sees at once which file this is. Empty for a full path.
 */
export async function namedFile(ctx: ToolCtx, words: string): Promise<{ path: string; where: string }> {
  if (isAbsolute(words)) {
    // A drive that is away is said so, and never looked at.
    if (!(await probeDrive(words))) throw new NotReachable(driveOf(words) ?? words)
    if (!isFile(words)) throw new Error(NO_FILE_AT(words))
    return { path: words, where: '' }
  }
  const workspaceId = ctx.scope.workspaceId
  if (!workspaceId) throw new Error(NAME_IN_NO_JOB(words))
  const parts = words.split(/[\\/]+/).filter(Boolean)
  if (!parts.length || parts.some((p) => p === '.' || p === '..')) throw new Error(NOT_A_NAME(words))
  const file = parts.join('/')
  const here = await matchesHere(ctx, workspaceId, parts)
  const home = await matchesHome(ctx, workspaceId, file)
  const all = [...here.found, ...home.found]
  // Two spellings that differ in case alone: the one written as asked is meant.
  const asked = file.normalize('NFC')
  const exact = all.filter((m) => [m.file, ...(parts.length === 1 ? [basename(m.file)] : [])].some((n) => n.normalize('NFC') === asked))
  const found = exact.length ? exact : all
  const only = found.length === 1 ? found[0]! : null
  const unseen = [here.stopped ? 'the search stopped before it had seen every folder' : '', home.unseen].filter(Boolean).join(', and ')
  if (only?.path && !unseen) return { path: only.path, where: `This is ${only.file} in ${only.name} on this computer.\n\n` }
  const list = found.slice(0, 20).map(({ place, file: at }) => JSON.stringify({ place, path: at })).join('\n')
  if (!found.length) throw new Error(`No file named "${file}" in this job's places on this computer${unseen ? ` so far: ${unseen}` : ''}. ${HOW}`)
  if (found.length > 1) throw new Error(`${found.length} files are named "${file}", so none was opened:\n${list}\n${HOW}`)
  if (unseen) throw new Error(`One file is named "${file}", but another may be: ${unseen}. Nothing was opened:\n${list}\n${HOW}`)
  throw new Error(`"${file}" is in the job's folder on another computer:\n${list}\n${HOW}`)
}

/** The files of that name in the job's places on this computer's disk. A place in the Windows VM is not looked in: a name never wakes it. */
async function matchesHere(ctx: ToolCtx, workspaceId: string, parts: readonly string[]): Promise<{ found: Match[]; stopped: boolean }> {
  const { named, failed } = await allPlaces(ctx, workspaceId, ctx.host)
  // This computer's places could not be read: said, never taken for a job with no such file.
  if (failed.length) throw new Error(failed[0]!.error)
  const places = named.filter((n) => n.place.root.at === 'file' && !n.place.vm)
  const found = new Map<string, Match>()
  let stopped = false
  /** Kept only where the door lets the thread reach it, by its real path: a link out of the folder is not in it. */
  const take = (path: string, place: (typeof places)[number]): void => {
    try {
      const at = locate(ctx, { kind: 'model', caps: [], sessionId: ctx.sessionId }, workspaceId, { at: 'file', host: ctx.host, path }, 'work.files.list')
      if ((at.in !== 'folder' && at.in !== 'library') || found.has(at.path) || !isFile(at.path)) return
      const file = wordsIn(place.place, path)
      // The name as the disk spells it: a disk blind to case finds "Plan" for "plan", and that is not the name as asked.
      const real = basename(at.path)
      found.set(at.path, { place: place.place.id, name: place.place.name, file: same(real, basename(file)) ? join(dirname(file), real).replaceAll('\\', '/') : file, path: at.path })
    } catch (err) {
      // A drive that is away may hold one; anything else is not there, or not this thread's.
      if (isNotReachable(err)) stopped = true
    }
  }
  for (const place of places) take(refIn(place.place, parts.join('/')).path, place)
  // With a folder in it, the words are the path files_list answered: one look in each place.
  if (parts.length > 1 || !places.length) return { found: [...found.values()], stopped }
  // The disk as it is now, not a kept search: a second file of the name made a moment ago is seen.
  const words = plainPieces(parts[0]!)
  await Promise.all(
    places.map(async (place) => {
      // A place out of reach may hold one; its folder is not looked at.
      if (place.place.state.state === 'unreachable') return void (stopped = true)
      const walked = await walkNames(refIn(place.place).path, words, { signal: ctx.signal })
      stopped ||= walked.more
      for (const { path, row } of walked.names) if (!row.dir && same(row.name, parts[0]!)) take(path, place)
    })
  )
  return { found: [...found.values()], stopped }
}

/**
 * Where this computer stands in for a job that lives on another, `files_list` answers names in the home's folder too
 * (jobTools.ts), so a name found here alone may be the other file's. The home is asked for the same name.
 */
async function matchesHome(ctx: ToolCtx, workspaceId: string, file: string): Promise<{ found: Match[]; unseen?: string }> {
  const home = jobHome(ctx, workspaceId)
  if (!home) return { found: [] }
  const whole = file.includes('/')
  try {
    const { result } = (await ctx.peer(home).call('files', JOB_FILES, { tool: 'files_search', args: { query: plainPieces(basename(file)).join(' ') || basename(file) } })) as JobReply
    const got = result.structuredContent as { found?: { file?: unknown; kind?: unknown }[]; stopped?: unknown } | undefined
    if (result.isError || got?.stopped || (got?.found?.length ?? 0) >= SEARCH_HITS) return { found: [], unseen: `the search on ${jobName(ctx.db, home)} stopped early` }
    const rows = (got?.found ?? []).filter((h): h is { file: string; kind: string } => typeof h.file === 'string' && h.kind !== 'folder')
    return { found: rows.filter((h) => same(whole ? h.file : basename(h.file), file)).map((h) => ({ place: JOB_PLACE, name: 'the job folder', file: h.file })) }
  } catch {
    return { found: [], unseen: `${jobName(ctx.db, home)} is out of reach` }
  }
}

export const DOCKETS_OWN = 'That file is part of the Docket program, so nothing is written there.'
export const ANOTHER_JOBS = "That file is in another job's folder, and a thread changes its own job's files. Ask the owner to open it beside this thread."
export const KEPT_BY_DOCKET = 'That file is one Docket keeps for another thread or for itself, so this thread does not write there. Ask the owner to open it beside this thread.'

/** The kinds a thread's tools write into. Only an item of one lifts the rule below, and a thread opens one only past it (canvas/tools.ts). */
export const WRITTEN_KINDS: ReadonlySet<CanvasKind> = new Set(['document', 'sheet', 'slides'])

/**
 * Refuses a write to a file on this computer outside what the thread may reach, by its real path: Docket's own
 * program folder whatever names it, and, for a path the thread names itself (`named`), another job's folder and what
 * Docket keeps in its data folder for anyone but a thread of this job. A document, sheet or deck open beside this
 * job's threads or in its Files tabs is there by his hand or this host's (what a thread opens as one passes here
 * first), so it stays writable. Everything else on the disk is as before: his own files, held where others can open
 * them by the tools' own rules.
 */
export function refuseOutside(ctx: ToolCtx, path: string, named: boolean): void {
  // A file in the Windows VM is not on this disk; its own tools hold it.
  if (isGuestPath(path) && process.platform !== 'win32') return
  const at = canonicalPath(path)
  const inside = (dir: string): boolean => within(at, canonicalPath(dir))
  const workspaceId = ctx.scope.workspaceId
  const own = workspaceId ? workspaceHere(ctx.db, workspaceId) : null
  // Asked before the job's own folder, which may hold the program's: only a job kept inside the program (a developer's copy) is let by.
  if ([appRoot(), process.resourcesPath].some((dir) => dir && inside(dir) && !(own && inside(own.path) && within(canonicalPath(own.path), canonicalPath(dir))))) throw new Error(DOCKETS_OWN)
  if (own && inside(own.path)) return
  // A chat in no job reaches every job's documents, as it reads every sector's.
  if (!named || !workspaceId) return
  const jobs = ctx.db.prepare(`SELECT path FROM workspaces WHERE kind = 'work' AND path != '' AND id != ?`).all(workspaceId) as { path: string }[]
  const theirs = jobs.some((w) => inside(w.path))
  const pane = ctx.canvas.paneOf(ctx.sessionId)
  const filesPane = filesPaneOf(workspaceId)
  /** A thread's folder of attachments, or of its canvas items: this job's threads' alone. */
  const ofThisJob = (root: string): boolean => {
    const dir = canonicalPath(join(ctx.dataDir, root))
    if (!within(at, dir)) return false
    const owner = relative(dir, at).split(sep)[0]!
    return [pane, ctx.sessionId, filesPane].includes(owner) || ctx.scopeOf(owner)?.workspaceId === workspaceId
  }
  const kept = !theirs && inside(ctx.dataDir) && !ofThisJob('attachments') && !ofThisJob('canvas')
  if (!theirs && !kept) return
  const open = [...ctx.canvas.forSession(pane), ...ctx.canvas.forSession(filesPane), ...ctx.canvas.forWorkspace(workspaceId, { open: true, panes: true })]
  if (open.some((i) => WRITTEN_KINDS.has(i.kind) && i.source.at === 'file' && canonicalPath(i.source.path) === at)) return
  throw new Error(theirs ? ANOTHER_JOBS : KEPT_BY_DOCKET)
}
