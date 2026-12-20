import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import type { CanvasItem } from '@shared/work'
import { refKey } from '@shared/work/files'
import type { WorkCtx } from '../modules'
import { MarkStore } from '../files/marks'
import type { MadeSession } from '../../resources/today'
import { fenced, houseOf, leaf } from './house'
import { homeRow, Store } from './store'

function row(ctx: WorkCtx, id: string) {
  if (!ctx.db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name='is_master'").get()) return
  return ctx.db
    .prepare(
      'SELECT id,parent_id AS parentId,workspace_id AS workspaceId,project_id AS projectId,master_id AS masterId,is_master AS isMaster,title,provider,model,reasoning FROM sessions WHERE id=?'
    )
    .get(id) as unknown as MadeSession | undefined
}
/** Only a tool's unnamed destination, and only a batch. Explicit LifeOS projects and save paths win. */
export function defaultResource(ctx: WorkCtx, id: string, title: string, ext: string) {
  const ws = ctx.scopeOf(id)?.workspaceId
  if (!ws) return
  const pane = ctx.canvas.paneOf(id)
  const s = row(ctx, pane)
  if (!s || (!s.masterId && !s.isMaster)) return
  const all = new Map([[s.id, s]])
  for (let at = s.masterId; at && !all.has(at);) {
    const parent = row(ctx, at)
    if (!parent) break
    all.set(at, parent)
    at = parent.masterId
  }
  const store = new Store(ctx)
  try {
    const h = houseOf(ctx, s, all)
    if (h.job !== ws || h.code) throw new Error('This is not the thread’s job.')
    for (let n = 1; ; n++) {
      const path = join(h.folder, leaf(title) + (n === 1 ? '' : ' ' + n) + ext)
      if (!fenced(ctx, h, path, false, true)) {
        store.remember(h)
        return path
      }
    }
  } catch {
    // Keep the editor's previous default (including LifeOS) if a local house is unavailable.
    return undefined
  }
}
export function markCreated(ctx: WorkCtx, id: string, item: CanvasItem) {
  const ws = ctx.scopeOf(id)?.workspaceId
  if (!ws || item.source.at === 'thread' || !ctx.db.prepare("SELECT 1 FROM sqlite_master WHERE name='work_files_marks'").get()) return
  const s = row(ctx, id)
  new MarkStore(ctx.db).madeBy(ws, refKey(item.source), { file: item.source }, item.title, s?.title ?? 'Thread')
  if (
    !s ||
    item.source.at !== 'file' ||
    item.source.host !== ctx.host ||
    !ctx.db.prepare("SELECT 1 FROM sqlite_master WHERE name='resource_houses'").get()
  )
    return
  const path = item.source.path
  const store = new Store(ctx)
  const house = store.houses().find((h) => h.job === ws && h.workspaceId === ws && h.folder === dirname(path))
  if (!house) return
  const info = fenced(ctx, house, path)
  if (!info) return
  const kind = path.endsWith('.tcdoc') ? 'document' : path.endsWith('.tcsheet') ? 'sheet' : 'deck'
  const old = store.db.prepare('SELECT id FROM resources WHERE at=? AND gone_at IS NULL').get(path)
  const by = { sessionId: s.id, title: s.title, provider: s.provider, model: s.model, reasoning: s.reasoning ?? null }
  store.put(
    {
      path,
      house,
      stamp: info.mtimeMs,
      source: 'tool',
      row: {
        id: old ? String(old.id) : randomUUID(),
        kind,
        title: item.title,
        house: homeRow(house),
        by,
        madeAt: info.birthtimeMs,
        changedAt: info.mtimeMs,
        open: { at: 'saved' },
        filed: true
      }
    },
    ''
  )
}
