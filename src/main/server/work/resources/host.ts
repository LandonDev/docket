import { randomUUID } from 'node:crypto'
import { basename, extname, join } from 'node:path'
import type { MadeListParams, MadeRow, MadeScope, ResourceAction, ResourceCall, ResourceView } from '@shared/contract-resources-made'
import type { PictureOp } from '@shared/contract-resources-pictures'
import type { SessionMeta } from '@shared/events'
import type { WorkCtx, Caller } from '../modules'
import { head, mapLimit, newestFirst, pageOf, scopeThreads } from '../../resources/today'
import { restoreRows, trashFiles } from '../files/trash'
import { renameVerb, moveVerb } from '../files/verbs'
import { workspaceHere } from '../files/policy'
import { FilingHost, threadMap } from './filing'
import type { MadeSession } from '../../resources/today'
import { fileRef, isIn, Store, type RecordOf } from './store'
import { fenced, houseOf, leaf, short, type Host, type House } from './house'
import { FolderWatch } from './watch'
import { resourceTool, type ToolInputs } from './tools'
import { file, previewWords, readBytes } from './file'
import { archiveJob } from './archiveJobs'
import { CALL_BYTES } from './limits'
import { pictureType } from './pageFile'
import { editSet, isSet, newSet, onSetChange, readSet, viewOf, type Who } from './pictures'
import { textThumbs } from './thumbs'
import { PLACE_FILES_MAX, PLACE_WORDS_BYTES, wordsHold } from './words'

/** His own edits: `you`, and a picture only as bytes from his window, never by a path. */
const YOU: MadeRow['by'] = { sessionId: 'you', title: 'You', provider: '', model: '', reasoning: null }
const OWNER: Who = {
  by: 'you',
  async add(op) {
    if (op.path || !op.data) throw new Error('Choose a picture from this computer.')
    const bytes = Buffer.from(op.data, 'base64')
    pictureType(bytes)
    return bytes
  }
}
/** His window's pictures arrive inline: their sum is checked before any is decoded. */
function checkData(ops: readonly PictureOp[]) {
  const sum = ops.reduce((n, op) => n + (op.op === 'add' ? (op.data?.length ?? 0) : 0), 0)
  if (sum > Math.ceil((CALL_BYTES * 4) / 3)) throw new Error('A set can be at most 100 MB.')
}
export type HostInputs = ToolInputs & { today(scope: MadeScope): Promise<MadeRow[]>; work(): Promise<WorkCtx> }
export class ResourceHost extends FilingHost {
  readonly watch: FolderWatch
  constructor(
    ctx: Host,
    readonly deps: HostInputs
  ) {
    super(new Store(ctx), deps)
    this.watch = new FolderWatch(this.store)
  }
  tool(s: SessionMeta, call: ResourceCall) {
    return resourceTool(this.store, this.watch, this.deps, s, call)
  }
  /** Every set this host changes, by him, a thread or a pinned look. */
  onPictures = onSetChange
  /** A set as his window reads it. */
  async pictures(id: string) {
    const r = this.store.get(id)
    if (!r || !this.store.visible(r) || !isSet(r)) throw new Error('This picture set has moved or is in Trash.')
    return this.viewOf(r, readSet(await readBytes(this.store, r)).doc)
  }
  async editPictures(id: string, ops: readonly PictureOp[]) {
    checkData(ops)
    const { r, doc } = await editSet(this.store, id, ops, OWNER)
    return this.viewOf(r, doc)
  }
  /** A new set of his in the scope's house: a master's, else the project's or the workspace's own. */
  async newPictures(scope: MadeScope, title: string, ops: readonly PictureOp[]) {
    const all = threadMap(this.deps)
    const you = { id: YOU.sessionId, title: YOU.title, parentId: null, masterId: null, isMaster: false } as MadeSession
    const s =
      'master' in scope
        ? all.get(scope.master)
        : 'project' in scope
          ? { ...you, projectId: scope.project, workspaceId: null }
          : { ...you, projectId: null, workspaceId: scope.workspace }
    if (!s || ('master' in scope && !s.isMaster)) throw new Error('That master is gone.')
    const house = houseOf(this.store.ctx, s, all)
    checkData(ops)
    const made = await newSet(title, ops, OWNER)
    const n = made.doc.pictures.length
    const r = await file(this.store, {
      house,
      by: YOU,
      source: 'tool',
      title: made.doc.title,
      ext: '.tcpics',
      // His own set: a thread's daily allowance does not apply.
      sourceBytes: 0,
      bytes: made.bytes,
      words: made.words,
      picture: made.first,
      count: { n, noun: n === 1 ? 'picture' : 'pictures' }
    })
    return { id: r.row.id }
  }
  private viewOf(r: RecordOf, doc: Parameters<typeof viewOf>[2]) {
    const all = threadMap(this.deps)
    return viewOf(this.store, r, doc, (id) => all.get(id)?.title)
  }
  houses(scope: MadeScope) {
    const all = threadMap(this.deps)
    const houses = new Map(
      this.store
        .houses()
        .filter((h) => isIn(h, scope))
        .map((h) => [h.key, h])
    )
    const seen = new Set<string>()
    const workspace = (id: string) =>
      String(this.store.db.prepare('SELECT workspace_id FROM projects WHERE id=?').get(id)?.workspace_id ?? '')
    for (const s of scopeThreads(scope, [...all.values()], workspace).values()) {
      if (s.parentId) continue
      const identity = JSON.stringify([s.workspaceId, s.projectId, s.isMaster ? s.id : s.masterId])
      if (seen.has(identity)) continue
      seen.add(identity)
      try {
        const h = houseOf(this.store.ctx, s, all)
        if (isIn(h, scope)) houses.set(h.key, h)
      } catch {
        /* A far job is listed by its home. */
      }
    }
    return [...houses.values()]
  }
  async list(p: MadeListParams) {
    const all = threadMap(this.deps)
    const houses = this.houses(p.scope)
    for (const h of houses) await this.watch.scan(h)
    const kept = this.store.all()
    const known = new Set(kept.map((r) => r.row.id))
    const paths = new Set(kept.map((r) => r.path))
    const rows = (await this.deps.today(p.scope)).filter((m) => {
      if (known.has(m.id)) return false
      const at = m.open
      return at.at !== 'work' || !paths.has((at.source as { path?: string })?.path ?? '')
    })
    for (const r of kept) {
      if (!isIn(r.house, p.scope) || !this.store.visible(r)) continue
      const m = this.store.marked(r)
      m.archived = !!(r.house.masterId && all.get(r.house.masterId)?.archived)
      if (
        r.source === 'looks' &&
        !m.archived &&
        all.has(m.by.sessionId) &&
        !all.get(m.by.sessionId)?.archived &&
        this.inputs.looks(m.by.sessionId).looks.length
      )
        m.open = { at: 'looks', sessionId: m.by.sessionId }
      rows.push(m)
    }
    const page = pageOf(rows.sort(newestFirst), p, p.text ? await this.inside(rows, p.text) : undefined)
    page.rows = page.rows.map((m) => {
      if (m.private || !m.filed) return m
      let previews = this.store.previews(m)
      if (!previews) {
        previews = textThumbs(m, m.by.title)
        this.store.savePreviews(m, previews)
      }
      return { ...m, previews }
    })
    return page
  }
  /** Which rows' own words hold the text: a filed one's from its words, a plan or report kept in place read here, its start alone. */
  private async inside(rows: readonly MadeRow[], text: string) {
    const found = new Set(this.store.find(text).keys())
    const places = rows.flatMap((m) => (m.open.at === 'markdown' && !found.has(m.id) ? [{ id: m.id, path: m.open.path }] : [])).slice(0, PLACE_FILES_MAX)
    for (const hit of await mapLimit(places, 8, async (m) => wordsHold(text, await head(m.path, PLACE_WORDS_BYTES).catch(() => '')) && m.id))
      if (hit) found.add(hit)
    return (m: MadeRow) => found.has(m.id)
  }
  private async open(r: RecordOf): Promise<ResourceView> {
    const { row: m, path } = r
    this.store.mark(r, 'seen')
    if (m.kind === 'page') return { html: await archiveJob({ kind: 'readPage', bytes: await readBytes(this.store, r) }) }
    if (isSet(r)) return { set: m.id }
    if (/\.(txt|md|json|csv|log|xml|tsv)$/i.test(path)) return { text: previewWords(path, await readBytes(this.store, r)) }
    return { workspaceId: r.house.job, source: fileRef(this.store.ctx, path) }
  }
  private destinations(r: RecordOf) {
    const { house: h } = r
    const all = threadMap(this.deps)
    const choices = this.houses({ workspace: h.workspaceId })
    const current = all.get(r.row.by.sessionId)
    if (current && h.masterId) {
      choices.push(
        houseOf(
          this.store.ctx,
          { ...current, workspaceId: h.workspaceId, projectId: h.projectId, isMaster: false, parentId: null, masterId: null },
          all
        )
      )
    }
    const unique = new Map<string, House>()
    for (const dest of choices) {
      if (dest.key === h.key || dest.workspaceId !== h.workspaceId || dest.job !== h.job || (r.row.private && !dest.projectId))
        continue
      unique.set(short(dest.key), dest)
    }
    return [...unique].map(([id, house]) => ({
      id,
      house,
      title: (house.masterId && all.get(house.masterId)?.title) || basename(house.folder)
    }))
  }
  async change(a: ResourceAction) {
    if (a.act === 'backfill') return this.backfill(a.master, a.confirm)
    if (a.act === 'keep') {
      const key = 'page:' + a.sessionId + ':' + a.pageId
      await this.page(a.sessionId, a.pageId, undefined, true)
      const r = this.store.get(key)
      if (!r || !this.store.visible(r)) throw new Error('This page is unavailable or in Trash.')
      return { id: key }
    }
    const r = this.store.get(a.id)
    if (!r || (a.act !== 'undo' && !this.store.visible(r))) throw new Error('This resource has moved or is in Trash.')
    if (a.act === 'open') return this.open(r)
    if (a.act === 'pin') {
      this.store.mark(r, a.on)
      return null
    }
    if (a.act === 'destinations') return this.destinations(r).map(({ id, title }) => ({ id, title }))
    const ctx = await this.deps.work()
    const by: Caller = { kind: 'local', caps: [], ownerPress: true }
    const workspaceId = r.house.job
    const ws = workspaceHere(ctx.db, workspaceId)
    if (!ws) throw new Error('This action needs a job folder.')
    const op = randomUUID()
    if (a.act === 'undo') {
      if (!r.trash || r.trash === 'outside') throw new Error('This item is no longer in Trash.')
      if (fenced(ctx, r.house, r.path, r.row.private, true)) throw new Error('A file now uses this name.')
      const done = await restoreRows(ctx, by, ws, [r.trash], op)
      if (done.refused.length) throw new Error(done.refused[0].text)
      r.trash = undefined
      this.store.put(r, previewWords(r.path, await readBytes(this.store, r)))
      return null
    }
    fenced(ctx, r.house, r.path, r.row.private)
    const ref = fileRef(ctx, r.path)
    if (a.act === 'trash') {
      const done = await trashFiles(ctx, by, workspaceId, [ref], op)
      if (!done.trashed?.length) throw new Error(done.refused[0]?.text ?? 'Could not move this file to Trash.')
      r.trash = done.trashed[0]
      this.store.put(r)
      return null
    }
    const dest = a.act === 'rename' ? r.house : this.destinations(r).find((d) => d.id === a.to)?.house
    if (!dest) throw new Error('Choose a house of this workspace.')
    const name = a.act === 'rename' ? leaf(a.title) + extname(r.path) : basename(r.path)
    const path = join(dest.folder, name)
    if (path === r.path) return null
    if (fenced(ctx, dest, path, r.row.private, true)) throw new Error('A file already uses this name.')
    this.store.remember(dest)
    const done =
      a.act === 'rename'
        ? await renameVerb(ctx, by, { workspaceId, op, ref, name }, 'work.files.rename')
        : await moveVerb(ctx, by, { workspaceId, op, refs: [ref], to: fileRef(ctx, dest.folder) }, 'work.files.move')
    if (done.refused.length) throw new Error(done.refused[0].text)
    this.store.moved(r.path, path)
    return null
  }
}
