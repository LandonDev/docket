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
  const moved = await computer.fetch(site, `${ask.siteUrl}/_api/SP.MoveCopyUtil.MoveFileByPath()`, { method: 'POST', body, digest: true, headers: { ...JSON_HEADERS, 'Content-Type': 'application/json;odata=nometadata' } })

  // Whatever the POST answered, the file is read again by its id: where it is now is the truth.
  stage?.('checking')
  const now = await facts()
  if (!now) return stop('SharePoint did not find the results workbook after the move. Check the folder in Files.')
  if (samePath(dirOf(now.ServerRelativeUrl), ask.from)) return stop(moved.status === 200 ? 'SharePoint did not move the results workbook. Nothing changed.' : 'SharePoint refused to move the results workbook. Nothing changed.')
  if (!samePath(dirOf(now.ServerRelativeUrl), ask.to)) return stop('The results workbook is somewhere other than the folder asked. Check it in Files.')
  return { uniqueId: now.UniqueId, parentId, serverPath: now.ServerRelativeUrl, name: now.Name }
}
