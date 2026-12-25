import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { devNull } from 'node:os'
import { execFileSync } from 'node:child_process'
import type { DatabaseSync } from 'node:sqlite'
import type { MadeRow } from '@shared/contract-resources-made'
import type { MadeSession } from '../../resources/today'
import { builtInSector } from '@shared/work/ids'
import { allLinks } from '../links/rows'
import { sharedKey, sharedOf, within } from '../files/policy'
import { cleanCommand } from '../../childPriority'

export type Host = {
  db: DatabaseSync
  host: string
  dataDir: string
  lifeos?: { sectorGrant?(id: string, key: string): string | undefined }
}
export type House = MadeRow['house'] & {
  workspaceId: string
  key: string
  job: string
  sector: string | null
  projectRef: string | null
  root: string
  folder: string
  masters: string[]
  code: boolean
  fallback: boolean
}

export const short = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12)
export function leaf(title: string) {
  const name = Array.from(
    title
      .normalize('NFC')
      .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[. ]+/, '')
  )
    .slice(0, 48)
    .join('')
    .replace(/[ .]+$/, '')
  return name && !/^(?:aux|con|nul|prn|com\d|lpt\d)(?:\.|$)/i.test(name) ? name : 'Untitled'
}
export function checkPath(path: string) {
  if (!path || path.includes('\0') || path.split(/[\\/]/).includes('..')) throw new Error('Choose a file in this house.')
}

type Workspace = {
  id: string
  path: string
  name: string
  kind: string | null
  sector: string | null
  link_id: string | null
  home: string | null
}
function workspace(db: DatabaseSync, id: string) {
  return db.prepare('SELECT id,path,name,kind,sector,link_id,home FROM workspaces WHERE id=?').get(id) as Workspace | undefined
}

export function owner(ctx: Host, workspaceId: string, checkout = false) {
  const { db, host } = ctx
  const w = workspace(db, workspaceId)
  if (!w?.path) throw new Error('This thread has no workspace folder.')
  const code = w.kind !== 'work'
  const matches =
    code && !checkout
      ? allLinks(db).filter((l) =>
          w.link_id && l.codeLinkId ? w.link_id === l.codeLinkId : l.codeHost === host && l.codeWorkspaceId === w.id
        )
      : []
  if (matches.length > 1) throw new Error('This workspace has more than one linked job.')
  const link = matches[0]
  const job = link ? workspace(db, link.workWorkspaceId) : w
  if (!job?.path || (link && (job.kind !== 'work' || job.sector !== link.workSector)) || (job.home && job.home !== host))
    throw new Error('File this on the job’s home computer.')
  if (
    link &&
    job.sector &&
    !builtInSector(job.sector) &&
    (!link.sectorOwner || ctx.lifeos?.sectorGrant?.(job.id, job.sector) !== link.sectorOwner)
  )
    throw new Error('This job link needs a current sector grant.')
  const home =
    job.kind === 'work' && job.sector && db.prepare("SELECT 1 FROM sqlite_master WHERE name='work_job_homes'").get()
      ? db.prepare('SELECT home FROM work_job_homes WHERE sector=?').get(job.sector)?.home
      : null
  if ((home && home !== host) || (link && !home && link.workHost !== host)) throw new Error('File this on the job’s home computer.')
  const fallback = code && !link
  if (!lstatSync(job.path).isDirectory()) throw new Error('A job folder cannot be a link.')
  const root = realpathSync(job.path)
  return {
    w,
    job: job.id,
    root,
    code,
    fallback,
    sector: job.sector,
    base: fallback ? join(root, '.temp-code', 'resources') : join(root, 'Resources')
  }
}

export function houseOf(ctx: Host, thread: MadeSession, sessions: ReadonlyMap<string, MadeSession>, checkout = false): House {
  let s = thread
  const parents = new Set<string>()
  while (s.parentId) {
    const parent = sessions.get(s.parentId)
    if (!parent || parents.has(parent.id)) throw new Error('Missing parent thread.')
    parents.add(parent.id)
    s = parent
  }
  const projectId = s.projectId
  const project = projectId
    ? ctx.db.prepare('SELECT name, workspace_id, lifeos_project_id FROM projects WHERE id=?').get(projectId)
    : null
  const workspaceId = String(project?.workspace_id ?? s.workspaceId ?? '')
  const { w, job, root, code, fallback, sector, base } = owner(ctx, workspaceId, checkout)
  const projectRef = projectId
    ? code
      ? 'code:' + (w.link_id || w.id) + ':' + projectId
      : 'lifeos:' + (project?.lifeos_project_id || projectId)
    : null
  const masters: string[] = []
  for (
    let id: string | null | undefined = s.isMaster ? s.id : s.masterId;
    id && !masters.includes(id);
    id = sessions.get(id)?.masterId ?? null
  )
    masters.push(id)
  const masterId = masters[0] ?? null
  const key = JSON.stringify([workspaceId, projectRef, masterId, job])
  const fixed = (k: string, dir: string, name: string) => {
    const old = ctx.db.prepare('SELECT folder FROM resource_folders WHERE key=?').get(k)
    if (old) return String(old.folder)
    let path = join(dir, leaf(name))
    if (ctx.db.prepare('SELECT 1 FROM resource_folders WHERE folder=? COLLATE NOCASE').get(path))
      path = join(dir, leaf(name) + ' (' + short(k) + ')')
    ctx.db.prepare('INSERT INTO resource_folders(key,folder) VALUES (?,?)').run(k, path)
    return path
  }
  let folder = fixed(JSON.stringify([job, workspaceId, projectRef]), base, projectId ? String(project?.name || w.name) : '_Workspace')
  for (const id of [...masters].reverse()) {
    const label = leaf(sessions.get(id)?.title ?? 'Master').slice(0, 32)
    folder = fixed(
      JSON.stringify([job, workspaceId, projectRef, id]),
      folder,
      label + ' (' + (/^[\w-]{8}/.test(id) ? id.slice(0, 8) : short(id)) + ')'
    )
  }
  if (!within(folder, base) || folder === base) throw new Error('This house moved.')
  return { key, workspaceId, masterId, masters, projectId, projectRef, job, sector, code, fallback, root, folder }
}

/** Rebind the job at every read and write. Never traverse even an intermediate directory link. */
export function folderOf(ctx: Host, h: House, create = false) {
  const current = owner(ctx, h.workspaceId, h.fallback)
  if (
    current.job !== h.job ||
    current.root !== h.root ||
    current.sector !== h.sector ||
    current.fallback !== h.fallback ||
    !within(h.folder, current.base) ||
    h.folder === current.base
  )
    throw new Error('This house moved.')
  if (!lstatSync(h.root).isDirectory() || realpathSync(h.root) !== h.root) throw new Error('The job folder moved.')
  checkPath(h.folder)
  let at = h.root
  for (const part of relative(at, h.folder).split(sep)) {
    at = join(at, part)
    if (create && !lstatSync(at, { throwIfNoEntry: false })) mkdirSync(at, { mode: 0o700 })
    if (!lstatSync(at).isDirectory() || realpathSync(at) !== at) throw new Error('A Resources folder cannot be a link.')
  }
  return at
}

/** Whether a house stands where it was and in no place others can open: `fenced`'s checks of the folder, which a
 *  list asks once a house and not once a file. */
export function houseStands(ctx: Host, h: House): boolean {
  try {
    folderOf(ctx, h)
    return !sharedOf(ctx, { at: 'file', host: ctx.host, path: h.folder })
  } catch {
    return false
  }
}
/** A file of a house that stands, by its own checks alone: a plain file, no link, by its own name. */
export function plainIn(h: House, path: string): boolean {
  if (!isAbsolute(path) || dirname(path) !== h.folder || resolve(path) !== path || basename(path).startsWith('.') || sharedKey(path)) return false
  const info = lstatSync(path, { throwIfNoEntry: false })
  return !!info?.isFile() && info.nlink === 1
}

export function fenced(ctx: Host, h: House, path: string, privateFile = false, create = false) {
  checkPath(path)
  if (!isAbsolute(path) || dirname(path) !== h.folder || resolve(path) !== path || basename(path).startsWith('.'))
    throw new Error('Outside this house.')
  if (privateFile) {
    if (!h.code || !h.projectId || !h.fallback || h.job !== h.workspaceId)
      throw new Error("Private pictures need a repo's project outside every job.")
    for (const w of ctx.db.prepare("SELECT path FROM workspaces WHERE kind='work' AND path != ''").all()) {
      const root = String(w.path)
      if (within(path, resolve(root)) || (lstatSync(root, { throwIfNoEntry: false }) && within(path, realpathSync(root))))
        throw new Error('Keep private pictures outside Work.')
    }
  }
  if (sharedOf(ctx, { at: 'file', host: ctx.host, path })) throw new Error('This place is shared.')
  folderOf(ctx, h, create)
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (info && (!info.isFile() || info.nlink !== 1 || realpathSync(path) !== path))
    throw new Error('A resource must be a regular file in its house.')
  if (!info && !create) throw new Error('This file is missing.')
  // Only a checkout has a Git policy. A thread cannot select a nested repository.
  if (create && h.fallback) {
    for (let dir = h.folder; dir !== h.root; dir = dirname(dir)) {
      if (lstatSync(join(dir, '.git'), { throwIfNoEntry: false }))
        throw new Error('A Resources folder cannot hold a nested repository.')
    }
    const git = lstatSync(join(h.root, '.git'), { throwIfNoEntry: false })
    if (privateFile && !git) throw new Error('Private pictures need a repo that ignores their folder.')
    if (git) {
      if (git.isSymbolicLink()) throw new Error('The Git directory cannot be a link.')
      try {
        const c = cleanCommand('git', ['-C', h.root, '-c', 'core.fsmonitor=false', 'check-ignore', '-q', '--', relative(h.root, path)])
        execFileSync(c.file, c.args, {
          stdio: 'ignore',
          timeout: 3000,
          env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull }
        })
      } catch {
        throw new Error('Git must ignore the Resources folder.')
      }
    }
  }
  return info
}
