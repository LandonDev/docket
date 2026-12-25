import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { KIT } from '@shared/pageKit/schema'
import type { EventRow } from '@shared/events'
import type { MadeListParams, MadeRow, MadeScope, ResourceAction, ResourceCall, ResourceView, ShownAt } from '@shared/contract-resources-made'
import type { PictureOp } from '@shared/contract-resources-pictures'
import type { SessionMeta } from '@shared/events'
import type { WorkCtx, Caller } from '../modules'
import { newestFirst, pageOf, scopeThreads } from '../../resources/today'
import { restoreRows, trashFiles } from '../files/trash'
import { renameVerb, moveVerb } from '../files/verbs'
import { workspaceHere } from '../files/policy'
import { FilingHost, ownMaster, threadMap, type Thread } from './filing'
import { aboutLine, stackVersions, type Shown } from './shown'
import type { MadeSession } from '../../resources/today'
import { fileRef, homeRow, isIn, madeFor, Store, type RecordOf } from './store'
import { fenced, houseOf, leaf, short, type Host, type House } from './house'
import { FolderWatch } from './watch'
import { resourceTool, toolHouse, type ToolInputs } from './tools'
import { Boards } from './boards'
import { boardText, SOMEONE } from '@shared/board'
import { maker } from './filing'
import { file, previewWords, readBytes } from './file'
import { archiveJob } from './archiveJobs'
import { dropRunPage, filedKitPage, runPage } from './runPage'
import { CALL_BYTES } from './limits'
import { pictureType } from './pageFile'
import { editSet, isSet, newSet, onSetChange, readSetFile, setWords, viewOf, vouch, type Who } from './pictures'
import { textThumbs } from './thumbs'
import { fileSisterPage, herParts } from './sisterPage'

/** Her page's parts as its file holds them now, or null when they fail her act's checks: it then opens sealed. */
function kitOf(parts: unknown) {
  try {
    return herParts(parts, true)
  } catch {
    return null
  }
}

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
/** How long a master's list waits for the titles of pages it knows only by their file. */
const FIRST_READ_MS = 800
export type HostInputs = ToolInputs & { work(): Promise<WorkCtx> }
export class ResourceHost extends FilingHost {
  readonly watch: FolderWatch
  readonly boards: Boards
  constructor(
    ctx: Host,
    readonly deps: HostInputs
  ) {
    super(new Store(ctx), deps)
    this.watch = new FolderWatch(this.store)
    this.boards = new Boards(this.store)
    this.carryKept()
  }
  /** Before Keep had its own source, a kept page was filed as `publish`. Keep was offered only on a workspace chat,
   *  and Docket filed pages on its own only from a thread with a project or a master, so a `publish` page housed with
   *  neither is one he kept, whether or not its thread is still here: it becomes `keep`, once (`resource_once`). */
  private carryKept() {
    // Once per database: a `publish` page moved to such a house later is not one he kept.
    if (!this.store.db.prepare("INSERT OR IGNORE INTO resource_once(name) VALUES('carry-kept')").run().changes) return
    for (const r of this.store.all())
      if (r.source === 'publish' && r.row.kind === 'page' && !r.house.projectId && !r.house.masterId) this.store.put({ ...r, source: 'keep' })
  }
  /** The sister's one act (sisterPage.ts): a page of her words into her master's Resources. */
  async sisterPage(master: SessionMeta, sister: Pick<SessionMeta, 'id' | 'model' | 'provider' | 'reasoning'>, title: string, parts: unknown) {
    const r = await fileSisterPage(this.store, this.deps, master, sister, title, parts)
    return { id: r.row.id, title: r.row.title, changedAt: r.row.changedAt }
  }
  /** A master's row as it lands: a page's answer, or the end of the turn it was shown in, says when and what about. */
  heard({ sessionId, event: e }: Pick<EventRow, 'sessionId' | 'event'>) {
    if (e.type === 'tool-result' ? !e.output.includes('pageId') : e.type !== 'turn-complete' || !this.awaited.has(sessionId)) return
    const s = threadMap(this.deps).get(sessionId)
    if (!s || !ownMaster(s)) return
    if (e.type === 'turn-complete') this.awaited.delete(sessionId)
    else this.awaited.add(sessionId)
    void this.shown.read(sessionId).then(() => this.shown.read(sessionId))
  }
  private readonly awaited = new Set<string>()
  tool(s: SessionMeta, call: ResourceCall) {
    if (call.tool === 'board_edit') return this.boardTool(s, call.args)
    return resourceTool(this.store, this.watch, this.deps, s, call)
  }
  /** `board_edit`: a board of the thread's own house. The answer carries the board as words when someone else changed it since `rev`. */
  private async boardTool(s: SessionMeta, a: Extract<ResourceCall, { tool: 'board_edit' }>['args']) {
    const h = toolHouse(this.store, this.deps, s)
    let id = a.board
    if (!id) {
      if (!a.title?.trim()) throw new Error('Pass board, or title to make a new board.')
      id = (await this.boards.make(h, a.title, maker(s))).row.id
    }
    const r = this.store.get(id)
    if (!r || r.house.key !== h.key) throw new Error('No such board in this house.')
    if (a.undo && a.ops) throw new Error('Pass ops or undo, not both.')
    const done = a.undo
      ? await this.boards.undo(id, s.id, s.title)
      : a.ops
        ? await this.boards.edit(id, s.id, a.ops, s.title)
        : { ...(await this.boards.open(id)), before: -1 }
    const all = threadMap(this.deps)
    // A thread's name is quoted, so no title ("The owner", "You") can sign as him or as the reader.
    const who = (by: string) => (!by ? 'The owner' : by === s.id ? 'This thread' : by === SOMEONE ? 'Someone' : 'Thread ' + JSON.stringify(all.get(by)?.title ?? by))
    return {
      id,
      rev: done.board.rev,
      ...(done.ids.length ? { ids: done.ids } : {}),
      ...(done.refused.length ? { refused: done.refused } : {}),
      ...(a.rev !== done.before ? { board: boardText(done.board, who) } : {})
    }
  }
  /** New board from his window, in the scope's own Resources folder. */
  async makeBoard(scope: MadeScope, title: string) {
    const all = threadMap(this.deps)
    const blank = { id: '', title: '', provider: 'claude' as const, model: '', reasoning: 'high' as const, planPath: null, parentId: null, masterId: null, isMaster: false }
    const thread =
      'master' in scope
        ? all.get(scope.master)
        : 'project' in scope
          ? { ...blank, projectId: scope.project, workspaceId: null }
          : { ...blank, projectId: null, workspaceId: scope.workspace }
    if (!thread || ('master' in scope && !thread.isMaster)) throw new Error('No such master.')
    const house = houseOf(this.store.ctx, thread, all)
    return { id: (await this.boards.make(house, title)).row.id }
  }
  /** Every set this host changes, by him, a thread or a pinned look. */
  onPictures = onSetChange
  /** A set as his window reads it. */
  async pictures(id: string) {
    const r = this.store.get(id)
    if (!r || !this.store.visible(r) || !isSet(r)) throw new Error('This picture set has moved or is in Trash.')
    return this.viewOf(r, await readSetFile(this.store, r))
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
    vouch(this.store, r.row.id, made.sum)
    return { id: r.row.id }
  }
  private viewOf(r: RecordOf, doc: Parameters<typeof viewOf>[2]) {
    const all = threadMap(this.deps)
    return viewOf(this.store, r, doc, (id) => all.get(id)?.title)
  }
  /** Each project's workspace, read once: a workspace's scope asks it of every thread on the host, archived ones too. */
  private workspaceOf(): (projectId: string) => string | null {
    const places = this.store.db.prepare('SELECT id,workspace_id FROM projects').all()
    const byId = new Map(places.map((p) => [String(p.id), String(p.workspace_id ?? '')]))
    return (id) => byId.get(id) ?? null
  }
  houses(scope: MadeScope, all = threadMap(this.deps)) {
    const houses = new Map(
      this.store
        .houses()
        .filter((h) => isIn(h, scope))
        .map((h) => [h.key, h])
    )
    const seen = new Set<string>()
    for (const s of scopeThreads(scope, [...all.values()], this.workspaceOf()).values()) {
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
  /** The masters whose own pages a scope lists: a master's Resources its own, a wider scope every master's in it. */
  private masters(scope: MadeScope, all: Map<string, Thread>): Thread[] {
    if ('master' in scope) {
      const s = all.get(scope.master)
      return s && ownMaster(s) ? [s] : []
    }
    return [...scopeThreads(scope, [...all.values()], this.workspaceOf()).values()].filter(ownMaster)
  }
  /** A page with no filed copy, from its live one. A master whose house cannot be named here (its job's home is another
   *  computer) keeps such a page to its own Resources, so no wider list can show what a job's fence would hold. */
  private unfiled(s: Thread, p: Shown, scope: MadeScope, all: Map<string, Thread>): MadeRow | null {
    if (!this.livePage(s.id, p.page)) return null
    let house: MadeRow['house'] = { masterId: s.id, projectId: s.projectId, workspaceId: s.workspaceId }
    try {
      const h = houseOf(this.store.ctx, s, all)
      if (!isIn(h, scope)) return null
      house = homeRow(h)
    } catch {
      if (!('master' in scope)) return null
    }
    return { id: p.id, kind: 'page', title: p.title ?? s.title, by: maker(s), house, madeAt: p.at, changedAt: p.at, open: { at: 'page', sessionId: s.id, pageId: p.page }, archived: !!s.archived }
  }
  async list(p: MadeListParams) {
    const all = threadMap(this.deps)
    const houses = this.houses(p.scope, all)
    for (const h of houses) await this.watch.scan(h)
    const pages = new Map<string, Shown>()
    const masters = this.masters(p.scope, all)
    for (const s of masters) {
      await this.meet(s)
      let own = this.shown.by(s.id)
      // Pages known only by their file have no title yet: the master's rows are read for one, and a list waits a moment for it.
      if ('master' in p.scope && [...own.values()].some((page) => page.title === null)) {
        await Promise.race([this.shown.read(s.id), new Promise((done) => setTimeout(done, FIRST_READ_MS))])
        own = this.shown.by(s.id)
      }
      for (const [id, page] of own) pages.set(id, page)
    }
    if ('master' in p.scope && masters.length) void this.fileOlder(p.scope.master).catch(() => {})
    // Only what `madeFor` counts: any other thread's pages, looks, plans, reports, run records and Work files stay
    // where they live (the thread, Files, the plan reader) and are not listed here.
    const rows: MadeRow[] = []
    const filed = new Set<string>()
    const stands = new Map<string, boolean>()
    for (const r of this.store.all()) {
      filed.add(r.row.id)
      if (!madeFor(r, p.scope) || !isIn(r.house, p.scope) || !this.store.visible(r, stands)) continue
      const m = this.store.marked(r)
      m.archived = !!(r.house.masterId && all.get(r.house.masterId)?.archived)
      rows.push(m)
    }
    for (const page of pages.values()) {
      const row = filed.has(page.id) ? null : this.unfiled(all.get(page.session)!, page, p.scope, all)
      if (row) rows.push(row)
    }
    for (const m of rows) {
      const page = pages.get(m.id)
      if (!page) continue
      m.shown = true
      if (page.about) m.about = aboutLine(page.about)
    }
    const text = p.text?.trim().toLowerCase()
    const inside = text ? this.inside(text) : undefined
    const page = pageOf(rows.sort(newestFirst), p, inside && ((m) => inside(m) || !!pages.get(m.id)?.about?.toLowerCase().includes(text!)), stackVersions)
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
  /** Which rows' own words hold the text. */
  private inside(text: string) {
    const found = new Set(this.store.find(text).keys())
    return (m: MadeRow) => found.has(m.id)
  }
  /** Filed by a sister through her act (sisterPage.ts): a page a thread or a hand put in the folder is never hers. */
  private hers(r: RecordOf): boolean {
    if (r.source !== 'tool') return false
    try {
      return !!this.store.ctx.db.prepare('SELECT 1 FROM sessions WHERE id=? AND sister_of IS NOT NULL').get(r.row.by.sessionId)
    } catch {
      return false
    }
  }
  /** What a master's page was about, whole, and where in its thread it stands, while that thread is here. */
  private shownAt(p: Shown | undefined): ShownAt {
    if (!p) return {}
    const here = p.seq !== null && threadMap(this.deps).has(p.session)
    return { ...(p.about ? { about: p.about } : {}), ...(here ? { at: { sessionId: p.session, seq: p.seq! } } : {}) }
  }
  /** A master's page as its transcript draws it, from the stored live page; null once that is gone. */
  private live(p: Shown | undefined, title: string): ResourceView | null {
    const file = p && this.livePage(p.session, p.page)
    if (!p || !file) return null
    // A page sent as parts has them beside it (htmlRender.ts): only its script may ask the frame to copy.
    const kit = existsSync(file.path.replace(/\.html$/, '.page.json')) ? KIT : 0
    return { page: { sessionId: p.session, pageId: p.page, title, kit }, ...this.shownAt(p) }
  }
  private async open(r: RecordOf): Promise<ResourceView> {
    const { row: m, path } = r
    this.store.mark(r, 'seen')
    if (m.kind === 'page') {
      const page = this.shown.get(m.id)
      const live = this.live(page, m.title)
      if (live) return live
      const bytes = await readBytes(this.store, r)
      // The sister's page (its parts read in the worker, with the sealed copy) opens as the kit drew it, with its script and the kit's wall,
      // when what the file holds now still passes her act's checks (`herParts`); any other page, or hers changed on disk, opens sealed.
      const { html, parts } = await archiveJob({ kind: 'readPage', bytes })
      const root = this.inputs.pagesRoot()
      const kit = parts !== undefined && root && this.hers(r) ? kitOf(parts) : null
      return kit ? { page: await filedKitPage(root, r, bytes, kit) } : { html, ...this.shownAt(page) }
    }
    if (isSet(r)) return { set: m.id }
    if (m.kind === 'run') return { page: await runPage(this.inputs.pagesRoot(), r, await readBytes(this.store, r)) }
    if (/\.(txt|md|json|csv|log|xml|tsv)$/i.test(path)) return { text: previewWords(path, await readBytes(this.store, r)) }
    return { workspaceId: r.house.job, source: fileRef(this.store.ctx, path) }
  }
  private destinations(r: RecordOf) {
    const { house: h } = r
    const all = threadMap(this.deps)
    const choices = this.houses({ workspace: h.workspaceId }, all)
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
  /** The lists being read, by what was asked: windows that ask the same at once share one read. */
  private readonly lists = new Map<string, ReturnType<ResourceHost['list']>>()
  listOnce(p: MadeListParams) {
    const key = JSON.stringify(p)
    const busy = this.lists.get(key)
    if (busy) return busy
    const run = this.list(p).finally(() => this.lists.delete(key))
    this.lists.set(key, run)
    return run
  }
  async change(a: ResourceAction) {
    if (a.act === 'backfill') return this.backfill(a.master, a.confirm)
    if (a.act === 'keep') {
      const key = 'page:' + a.sessionId + ':' + a.pageId
      await this.page(a.sessionId, a.pageId, undefined, true)
      const r = this.store.get(key)
      if (!r || !this.store.visible(r)) throw new Error('This page is unavailable or in Trash.')
      // A page filed at publish is kept in its folder already; his Keep is what lists it. A master's is listed as it is.
      if (r.source === 'publish') this.store.put({ ...r, source: 'keep' })
      return { id: key }
    }
    const r = this.store.get(a.id)
    if (!r && a.act === 'open') {
      const page = this.shown.get(a.id)
      const live = this.live(page, page?.title ?? '')
      if (live) return live
    }
    if (!r || (a.act !== 'undo' && !this.store.visible(r))) throw new Error('This resource has moved or is in Trash.')
    if (a.act === 'open') return this.open(r)
    if (a.act === 'pin') {
      this.store.mark(r, a.on)
      return null
    }
    // Docket names a run record and keeps it in its master's house: it rewrites it there each minute.
    if (r.row.kind === 'run' && (a.act === 'rename' || a.act === 'move' || a.act === 'destinations')) throw new Error('Docket names and files run records.')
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
      const words = !isSet(r)
        ? previewWords(r.path, await readBytes(this.store, r))
        : r.row.private
          ? ''
          : setWords(await readSetFile(this.store, r))
      this.store.put(r, words)
      return null
    }
    fenced(ctx, r.house, r.path, r.row.private)
    const ref = fileRef(ctx, r.path)
    if (a.act === 'trash') {
      const done = await trashFiles(ctx, by, workspaceId, [ref], op)
      if (!done.trashed?.length) throw new Error(done.refused[0]?.text ?? 'Could not move this file to Trash.')
      r.trash = done.trashed[0]
      this.store.put(r)
      if (r.row.kind === 'run' || r.row.kind === 'page') await dropRunPage(this.inputs.pagesRoot(), r)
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
