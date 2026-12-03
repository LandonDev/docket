import { libraryRootOf } from './pull'
import type { FormsComputer } from './steps'
import { CarrierRefused, CarrierStop, type MoveAsk, type MoveStage, type PulledWorkbook } from './types'

/**
 * Moving a form's results workbook (docs/agents/work-msforms.md "Moving a form"). A group form made in a Team folder
 * is no file: Forms keeps it, and finds its workbook by the library's drive and the file's id, not its path (the move
 * trial, 2026-12-02). So a form moves by its workbook, moved by SharePoint itself inside the same library, which keeps
 * the file's id: the response link, the answers and Forms' sync all stay. Into another library Forms loses the file
 * ("Sorry, the Excel file is missing"), so no such move is ever asked.
 *
 * From the form's site page: the file read by its id (it must be in the folder the row names), the target folder
 * read, then SharePoint's MoveFileByPath, the one POST the box browser lets the carrier make (service.ts
 * `carrierPostAllowed`), then the file read again by its id, which must now be in the target folder.
 */

/** Said before anything runs, and by the carrier if a move across libraries is ever asked of it. */
export const OTHER_LIBRARY = 'A form moves only within its own library: Forms loses its results workbook in another one.'

const JSON_HEADERS = { Accept: 'application/json;odata=nometadata' }
/**
 * SharePoint refuses to move a file someone holds open in Excel for the web (a lock), and the lock outlives the page a
 * few seconds (live, 2026-12-03: the pull's own Excel window). A refused move is tried again this many times, this far
 * apart; the file is read back by its id after each.
 */
export const MOVE_TRIES = 4
export const MOVE_RETRY_MS = 5_000
export const MOVE_REFUSED = 'SharePoint refused to move the results workbook. Nothing changed. If it is open in Excel, close it and try again.'
const q = (s: string): string => s.replace(/'/g, "''")
export const dirOf = (path: string): string => path.replace(/\/[^/]*$/, '')
const norm = (p: string): string => {
  try {
    return decodeURIComponent(p).replace(/\/+$/, '').toLowerCase()
  } catch {
    return p.replace(/\/+$/, '').toLowerCase()
  }
}
export const samePath = (a: string, b: string): boolean => norm(a) === norm(b)
/** Two folders of one library: the same `/sites/<site>/<library>` root. */
export const sameLibrary = (a: string, b: string): boolean => samePath(libraryRootOf(a), libraryRootOf(b))

interface FileFacts {
  UniqueId: string
  Name: string
  ServerRelativeUrl: string
}

/** Moves the workbook from `ask.from` to `ask.to` on the site page `site` (already open), and answers where it is now. */
export async function moveWorkbook(computer: FormsComputer, site: string, formId: string, ask: MoveAsk, stage?: (s: MoveStage) => void): Promise<PulledWorkbook> {
  if (!sameLibrary(ask.from, ask.to)) throw new CarrierRefused(OTHER_LIBRARY)
  // who can read the answers changes only as he was told: the audience he confirmed must still be the folders' own
  if (ask.audience !== undefined) {
    const now = await audienceOf(computer, site, ask.siteUrl, ask.from, ask.to)
    if (now === null) throw new CarrierStop(CANNOT_TELL, null, formId)
    if (now !== ask.audience) throw new CarrierStop(AUDIENCE_CHANGED, null, formId)
  }
  const origin = new URL(ask.siteUrl).origin
  const api = `${ask.siteUrl}/_api/web`
  const stop = (why: string): never => {
    throw new CarrierStop(why, null, formId)
  }
  const facts = async (): Promise<FileFacts | null> => {
    const r = await computer.fetch(site, `${api}/GetFileById('${q(ask.uniqueId)}')?$select=UniqueId,Name,ServerRelativeUrl`, { headers: JSON_HEADERS })
    const f = r.status === 200 ? (r.json as FileFacts | undefined) : undefined
    return f && f.UniqueId?.toLowerCase() === ask.uniqueId.toLowerCase() ? f : null
  }
  const folderId = async (path: string): Promise<string | null> => {
    const r = await computer.fetch(site, `${api}/GetFolderByServerRelativeUrl('${q(path)}')?$select=Exists,UniqueId`, { headers: JSON_HEADERS })
    const f = r.status === 200 ? (r.json as { Exists?: boolean; UniqueId?: string } | undefined) : undefined
    return f?.Exists !== false && f?.UniqueId ? String(f.UniqueId) : null
  }

  const was = await facts()
  if (!was) return stop('SharePoint did not find the form\'s results workbook. Nothing was moved.')
  if (!samePath(dirOf(was.ServerRelativeUrl), ask.from)) return stop('The results workbook is not in the folder the form was in: it was moved elsewhere. Nothing was moved.')
  const parentId = await folderId(ask.to)
  if (!parentId) return stop('That folder is not in SharePoint any more. Nothing was moved.')
  if (samePath(ask.from, ask.to)) return { uniqueId: was.UniqueId, parentId, serverPath: was.ServerRelativeUrl, name: was.Name }
  const dest = `${ask.to}/${was.Name}`
  const taken = await computer.fetch(site, `${api}/GetFileByServerRelativeUrl('${q(dest)}')?$select=Exists`, { headers: JSON_HEADERS })
  if (taken.status === 200 && (taken.json as { Exists?: boolean } | undefined)?.Exists !== false) return stop(`A file named ${was.Name} is already in that folder. Nothing was moved.`)

  stage?.('moving')
  const body = JSON.stringify({
    srcPath: { DecodedUrl: `${origin}${was.ServerRelativeUrl}` },
    destPath: { DecodedUrl: `${origin}${dest}` },
    options: { KeepBoth: false, ResetAuthorAndCreatedOnCopy: false, ShouldBypassSharedLocks: false }
  })
  let now: FileFacts | null = null
  for (let tried = 1; ; tried++) {
    const moved = await computer.fetch(site, `${ask.siteUrl}/_api/SP.MoveCopyUtil.MoveFileByPath()`, { method: 'POST', body, digest: true, headers: { ...JSON_HEADERS, 'Content-Type': 'application/json;odata=nometadata' } })
    // Whatever the POST answered, the file is read again by its id: where it is now is the truth.
    stage?.('checking')
    now = await facts()
    if (!now) return stop('SharePoint did not find the results workbook after the move. Check the folder in Files.')
    if (!samePath(dirOf(now.ServerRelativeUrl), ask.from)) break
    if (moved.status === 200 || tried >= MOVE_TRIES) return stop(moved.status === 200 ? 'SharePoint did not move the results workbook. Nothing changed.' : MOVE_REFUSED)
    await computer.wait(MOVE_RETRY_MS)
    stage?.('moving')
  }
  const at = now!
  if (!samePath(dirOf(at.ServerRelativeUrl), ask.to)) return stop('The results workbook is somewhere other than the folder asked. Check it in Files.')
  return { uniqueId: at.UniqueId, parentId, serverPath: at.ServerRelativeUrl, name: at.Name }
}

// ── who can open each folder ─────────────────────────────────────────

/** Two folders of a library: whether the same people open both, as far as SharePoint lets his session tell. */
export type MoveAudience = 'same' | 'differs'

export const CANNOT_TELL = 'Docket could not tell who can open those folders, so the form did not move.'
export const AUDIENCE_CHANGED = 'Who can open those folders changed since you were asked, so the form did not move. Ask again.'
/** Said on the held card and in his window's confirm before a move whose two folders are opened by different people. */
export const audienceDiffers = (from: string, to: string): string => `People who can open ${to} differ from ${from}: they will be able to read the answers' workbook.`

/** How far up a folder's parents the scope is looked for: deeper folders are not told apart and refuse. */
const SCOPE_DEPTH = 16

/**
 * Where a folder takes its permissions from: itself or the nearest parent folder that has its own
 * (`HasUniqueRoleAssignments`), else the library when it has its own, else the site. His session reads that flag
 * on a Team's folders but not who holds the permissions (RoleAssignments answers 403 to a member: live,
 * 2026-12-03), so two folders are opened by the same people when they take their permissions from the same place.
 * Null when any flag on the way cannot be read: then no one can tell.
 */
export async function permissionScope(computer: FormsComputer, site: string, siteUrl: string, folder: string, seen = new Map<string, boolean | null>()): Promise<string | null> {
  const api = `${siteUrl}/_api/web`
  const flag = async (path: string, list: boolean): Promise<boolean | null> => {
    const key = `${list ? 'list' : 'folder'}:${path.toLowerCase()}`
    if (seen.has(key)) return seen.get(key)!
    const url = list ? `${api}/GetList('${q(path)}')?$select=HasUniqueRoleAssignments` : `${api}/GetFolderByServerRelativeUrl('${q(path)}')/ListItemAllFields?$select=HasUniqueRoleAssignments`
    const r = await computer.fetch(site, url, { headers: JSON_HEADERS })
    const v = r.status === 200 ? (r.json as { HasUniqueRoleAssignments?: unknown } | undefined)?.HasUniqueRoleAssignments : undefined
    const out = typeof v === 'boolean' ? v : null
    seen.set(key, out)
    return out
  }
  const root = libraryRootOf(folder)
  let decoded = folder
  try {
    decoded = decodeURIComponent(folder)
  } catch {
    // kept as it came
  }
  const inside = decoded.replace(/\/+$/, '').slice(root.length).split('/').filter(Boolean)
  if (inside.length > SCOPE_DEPTH) return null
  for (let n = inside.length; n >= 1; n--) {
    const path = `${root}/${inside.slice(0, n).join('/')}`
    const unique = await flag(path, false)
    if (unique === null) return null
    if (unique) return path.toLowerCase()
  }
  const library = await flag(root, true)
  if (library === null) return null
  return library ? root.toLowerCase() : 'site'
}

/** Whether the same people open both folders; null when it cannot be told. */
export async function audienceOf(computer: FormsComputer, site: string, siteUrl: string, from: string, to: string): Promise<MoveAudience | null> {
  const seen = new Map<string, boolean | null>()
  const a = await permissionScope(computer, site, siteUrl, from, seen)
  const b = a === null ? null : await permissionScope(computer, site, siteUrl, to, seen)
  return a === null || b === null ? null : a === b ? 'same' : 'differs'
}
