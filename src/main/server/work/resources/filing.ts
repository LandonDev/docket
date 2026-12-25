import { createHash } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { MadeRow } from '@shared/contract-resources-made'
import type { ThreadLooks } from '@shared/looks'
import { pageTitle, scopeThreads, type MadeSession } from '../../resources/today'
import { houseOf } from './house'
import { checkedBytes, file } from './file'
import type { Picture } from './pageFile'
import { archiveJob } from './archiveJobs'
import { FILE_BYTES, CALL_BYTES, STORED_PAGE_BYTES, checkDaily } from './limits'
import { addLooks } from './pictures'
import { pageKey, ShownPages, type ReadRows } from './shown'
import { Store } from './store'

export type Thread = MadeSession & { archived?: boolean; threadType?: string | null }
export type Inputs = {
  sessions(): readonly Thread[]
  pagesRoot(): string | null
  looks(id: string): ThreadLooks
  attachments(id: string): string[]
  pageTitles(id: string): Promise<ReadonlyMap<string, string>>
  /** A thread's rows, read off the host's loop, and its last one: what a master's page was about (shown.ts). */
  rows?: ReadRows
  lastSeq?(id: string): number
}
/** A master's own transcript: its pages are resources by themselves, a worker's or a subagent's are not. */
export const ownMaster = (s: Pick<Thread, 'isMaster' | 'parentId'>) => !!s.isMaster && !s.parentId
/** A page newer than this is still being filed by its own call. */
const SETTLED_MS = 60_000
/** A page that did not file is tried once a start of the host and this often in all; it is listed from its live copy meanwhile. */
const TRIES = 3
export const maker = (s: MadeSession): MadeRow['by'] => ({
  sessionId: s.id,
  title: s.title,
  model: s.model,
  provider: s.provider,
  reasoning: s.reasoning ?? null
})
export const validId = (id: string) => /^[a-zA-Z0-9_-]{1,128}$/.test(id)
export function threadMap(inputs: Inputs) {
  return new Map(inputs.sessions().map((s) => [s.id, s]))
}
export function shouldFile(s: Thread, all: Map<string, Thread>) {
  const seen = new Set<string>()
  while (s.parentId && !seen.has(s.id)) {
    seen.add(s.id)
    const up = all.get(s.parentId)
    if (!up) return false
    s = up
  }
  return !!(s.projectId || s.isMaster || s.masterId)
}

// The data directory can have two names. Only resolve the host's parent, never a thread or file link.
function canonicalRoot(root: string) {
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return null
  return join(realpathSync(dirname(root)), basename(root))
}
function picturePath(inputs: Inputs, id: string, name: string) {
  if (!validId(id)) throw new Error('No such thread.')
  for (const dir of inputs.attachments(id)) {
    const root = canonicalRoot(dirname(dir))
    if (basename(dir) !== id) continue
    if (!root) {
      if (dirname(name) === join(dir, 'looks') && !lstatSync(dirname(dir), { throwIfNoEntry: false }))
        throw Object.assign(new Error('This attachment has been swept.'), { code: 'ENOENT' })
      continue
    }
    const folder = join(root, id, 'looks')
    if (dirname(name) !== join(dir, 'looks') && dirname(name) !== folder) continue
    const path = join(folder, basename(name))
    return { path, info: exact(path) }
  }
  throw new Error('This picture is not in this thread.')
}
function survivingPicture(inputs: Inputs, id: string, look: { picture?: string | null; thumb?: string | null }) {
  for (const name of [look.picture, look.thumb]) {
    if (!name) continue
    try {
      return picturePath(inputs, id, name)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return null
}
function exact(path: string) {
  const info = lstatSync(path)
  if (realpathSync(path) !== path || !info.isFile() || info.nlink !== 1) throw new Error('This file cannot be a link.')
  return info
}
export class FilingHost {
  readonly shown: ShownPages
  /** The rest between two older pages, so filing them never holds the host. */
  restMs = 250
  private readonly met = new Map<string, Promise<void>>()
  private readonly sweeps = new Map<string, Promise<void>>()
  /** Pages whose copy this run of the host has tried: a try that failed waits for the next start. */
  private readonly tried = new Set<string>()
  constructor(
    readonly store: Store,
    readonly inputs: Inputs
  ) {
    this.shown = new ShownPages(store.db, inputs.rows, inputs.lastSeq)
  }
  /** A page's live file, or null when it is gone. */
  livePage(id: string, page: string) {
    try {
      return this.pagePath(id, page)
    } catch {
      return null
    }
  }
  /**
   * What a master's list needs before its pages are filed, once a run of the host: every page still stored has its
   * line in `resource_pages`, and a page filed before a master's pages counted counts. Names and stats, no page read.
   */
  meet(s: Thread): Promise<void> {
    let done = this.met.get(s.id)
    if (!done) {
      done = this.notice(s).catch(() => void this.met.delete(s.id))
      this.met.set(s.id, done)
    }
    return done
  }
  private async notice(s: Thread) {
    for (const row of this.store.db.prepare("SELECT id FROM resources WHERE source='publish' AND kind='page' AND made_by=?").all(s.id)) {
      const r = this.store.get(String(row.id))
      if (r) this.store.put({ ...r, source: 'shown' })
    }
    const pages = this.inputs.pagesRoot()
    const root = pages && canonicalRoot(pages)
    if (!root || !validId(s.id)) return
    const known = this.shown.by(s.id)
    for (const name of await readdir(join(root, s.id)).catch(() => [] as string[])) {
      const page = name.endsWith('.html') ? name.slice(0, -5) : ''
      if (!validId(page) || known.has(pageKey(s.id, page))) continue
      const live = this.livePage(s.id, page)
      if (live) this.shown.add(s.id, page, live.info.mtimeMs)
    }
  }
  /** File the older pages of one master, or of every master: one at a time, with a rest between, off the busy path. */
  fileOlder(only?: string): Promise<void> {
    const key = only ?? ''
    let run = this.sweeps.get(key) ?? this.sweeps.get('')
    if (!run) {
      run = this.sweep(only).finally(() => this.sweeps.delete(key))
      this.sweeps.set(key, run)
    }
    return run
  }
  private async sweep(only?: string) {
    const masters = [...threadMap(this.inputs).values()].filter((s) => ownMaster(s) && (!only || s.id === only))
    for (const s of masters) {
      await this.meet(s)
      await this.shown.read(s.id)
      for (const p of this.shown.by(s.id).values()) {
        if (p.tries >= TRIES || this.tried.has(p.id) || Date.now() - p.at < SETTLED_MS || this.store.get(p.id) || !this.livePage(s.id, p.page)) continue
        this.tried.add(p.id)
        this.shown.tried(p.id)
        await this.page(s.id, p.page, p.title ?? undefined, false, undefined, false).catch(() => this.store.filingFailed(s.id, p.id))
        await new Promise((done) => setTimeout(done, this.restMs))
      }
    }
  }
  /** A page just shown. A master's is listed whether or not its copy files; the sweep tries that copy again. */
  async publish(id: string, page: string, title: string) {
    try {
      return await this.page(id, page, title)
    } catch (e) {
      const s = threadMap(this.inputs).get(id)
      if (!s || !ownMaster(s)) throw e
      this.store.filingFailed(id, pageKey(id, page))
      return undefined
    }
  }
  private pagePath(id: string, page: string) {
    const pages = this.inputs.pagesRoot()
    const root = pages && canonicalRoot(pages)
    if (!root || !validId(id) || !validId(page)) throw new Error('No such page.')
    const path = join(root, id, page + '.html')
    return { path, info: exact(path) }
  }
  async page(id: string, page: string, title?: string, keep = false, all = threadMap(this.inputs), automatic = true) {
    const s = all.get(id)
    if (!s || (!keep && !shouldFile(s, all))) return
    const key = pageKey(id, page)
    if (this.store.get(key)) return
    const { path, info } = this.pagePath(id, page)
    const own = ownMaster(s)
    if (own) this.shown.add(id, page, info.mtimeMs, title)
    const h = houseOf(this.store.ctx, s, all)
    const sourceBytes = automatic && !keep ? info.size : undefined
    if (sourceBytes !== undefined) checkDaily(this.store.db, id, sourceBytes)
    const html = (await checkedBytes(path, (real) => real === path, Math.min(info.size, STORED_PAGE_BYTES))).toString('utf8')
    const name = title || (await this.inputs.pageTitles(id)).get(page) || pageTitle(html) || s.title
    return file(this.store, {
      id: key,
      by: maker(s),
      house: h,
      title: name,
      ext: '.tcpage',
      source: own ? 'shown' : 'publish',
      at: (own && this.shown.get(key)?.at) || info.mtimeMs,
      sourceBytes,
      ...(await archiveJob({ kind: 'page', title: name, html }))
    })
  }
  async looks(id: string, all = threadMap(this.inputs), replace = false) {
    const s = all.get(id)
    const key = 'looks:' + id
    const old = this.store.get(key)
    if (!s || old?.trash || (old && !replace)) return
    const doc = this.inputs.looks(id)
    if (!doc.looks.length) return
    const pictures: Picture[] = []
    let total = 0
    for (const look of doc.looks) {
      const picture = survivingPicture(this.inputs, id, look)
      if (!picture) continue
      const { path } = picture
      total += picture.info.size
      if (total > CALL_BYTES) throw new Error('A set can be at most 100 MB.')
      const data = await checkedBytes(path, (real) => real === path, Math.min(picture.info.size, FILE_BYTES))
      pictures.push({ id: look.id, caption: look.title, note: look.note, w: look.width, h: look.height, at: look.at, data })
    }
    if (!pictures.length) return
    if (old) {
      const looks = pictures.map((p) => ({ id: p.id, label: p.caption, caption: p.note, at: p.at, data: p.data }))
      return (await addLooks(this.store, key, id, looks)).r
    }
    const house = houseOf(this.store.ctx, s, all)
    return file(this.store, {
      id: key,
      by: maker(s),
      house,
      title: s.title,
      ext: '.tcpics',
      source: 'looks',
      at: Math.max(...pictures.map((p) => p.at)),
      picture: pictures[0].data,
      count: { n: pictures.length, noun: pictures.length === 1 ? 'look' : 'looks' },
      sourceBytes: replace ? total : undefined,
      ...(await archiveJob({ kind: 'pictures', title: s.title, by: id, items: pictures, notes: doc.notes }))
    })
  }
  /** No R1 source cap. The estimate reads only directory entries and stats, never creates a house. */
  async candidates(master?: string, thread?: string) {
    const all = threadMap(this.inputs)
    const targets = master
      ? new Set(scopeThreads({ master }, [...all.values()], () => null).keys())
      : thread
        ? new Set([thread])
        : null
    if (thread)
      for (let grew = true; grew;) {
        grew = false
        for (const s of all.values())
          if (s.parentId && targets!.has(s.parentId) && !targets!.has(s.id)) {
            targets!.add(s.id)
            grew = true
          }
      }
    const issues: { session: string; id: string }[] = []
    const retry = new Set(this.store.failures().map((r) => r.session))
    const checked: string[] = []
    const items: { id: string; page?: string; size: number; stamp: number; master: string }[] = []
    const pages = this.inputs.pagesRoot()
    const root = pages && canonicalRoot(pages)
    for (const s of all.values()) {
      if (!validId(s.id) || (targets && !targets.has(s.id))) continue
      let top = s
      const seen = new Set<string>()
      while (top.parentId && all.has(top.parentId) && !seen.has(top.id)) {
        seen.add(top.id)
        top = all.get(top.parentId)!
      }
      const batch = top.isMaster ? top.id : top.masterId
      if (!targets && !retry.has(s.id) && (!batch || !all.get(batch)?.isMaster)) continue
      if (retry.has(s.id)) checked.push('archive:' + s.id)
      if (root && shouldFile(s, all)) {
        const dir = join(root, s.id)
        try {
          const info = lstatSync(dir, { throwIfNoEntry: false })
          if (info) {
            if (!info.isDirectory() || realpathSync(dir) !== dir) throw new Error('Page folder moved.')
            for (const name of await readdir(dir)) {
              if (!name.endsWith('.html')) continue
              const page = name.slice(0, -5)
              const key = 'page:' + s.id + ':' + page
              if (!validId(page) || this.store.get(key)) continue
              try {
                const { info } = this.pagePath(s.id, page)
                items.push({ id: s.id, page, size: info.size, stamp: info.mtimeMs, master: batch ?? '' })
              } catch {
                issues.push({ session: s.id, id: key })
              }
            }
          }
          if (retry.has(s.id)) checked.push('pages:' + s.id)
        } catch {
          issues.push({ session: s.id, id: 'pages:' + s.id })
        }
      }
      if (this.store.get('looks:' + s.id)) continue
      try {
        const looks = this.inputs.looks(s.id).looks
        let size = 0
        for (const look of looks) size += survivingPicture(this.inputs, s.id, look)?.info.size ?? 0
        if (size) items.push({ id: s.id, size, stamp: Math.max(...looks.map((l) => l.at)), master: batch ?? '' })
      } catch {
        issues.push({ session: s.id, id: 'looks:' + s.id })
      }
    }
    return { all, issues, checked, items: items.sort((a, b) => (a.id + ':' + a.page).localeCompare(b.id + ':' + b.page)) }
  }
  async backfill(master?: string, confirm?: string, thread?: string) {
    const { items, all, issues, checked } = await this.candidates(master, thread)
    const token = createHash('sha256').update(JSON.stringify(items)).digest('hex')
    const groups = new Map<string, { title: string; count: number; bytes: number }>()
    for (const item of items) {
      const g = groups.get(item.master) ?? { title: all.get(item.master)?.title ?? 'Project', count: 0, bytes: 0 }
      g.count++
      g.bytes += item.size
      groups.set(item.master, g)
    }
    const summary = {
      token,
      groups: [...groups.values()],
      count: items.length,
      bytes: items.reduce((n, i) => n + i.size, 0),
      filed: 0,
      failed: issues.length
    }
    if (!thread && confirm === undefined) return summary
    if (!thread && confirm !== token) throw new Error('The list changed. Review it again.')
    for (const key of checked) this.store.clearFailure(key)
    for (const issue of issues) this.store.filingFailed(issue.session, issue.id)
    for (const item of items) {
      try {
        const r = item.page ? await this.page(item.id, item.page, undefined, false, all, false) : await this.looks(item.id, all)
        if (r) summary.filed++
      } catch {
        this.store.filingFailed(item.id, item.page ? 'page:' + item.id + ':' + item.page : 'looks:' + item.id)
        summary.failed++
      }
      await new Promise<void>((done) => setImmediate(done))
    }
    return summary
  }
  async archive(id: string, master: boolean) {
    try {
      await this.backfill(master ? id : undefined, undefined, id)
    } catch {
      this.store.filingFailed(id, 'archive:' + id)
    }
  }
}
