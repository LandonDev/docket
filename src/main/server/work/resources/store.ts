import type { DatabaseSync } from 'node:sqlite'
import { basename, dirname, extname } from 'node:path'
import type { MadeRow, MadeScope } from '@shared/contract-resources-made'
import { refKey } from '@shared/work/files'
import { MarkStore } from '../files/marks'
import { ensureFilesTables } from '../files/tables'
import { fenced, houseStands, plainIn, type Host, type House } from './house'
import { within } from '../files/policy'
import { ensureShown } from './shown'
import { ftsQuery } from './words'

export function ensureResources(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_folders(key TEXT PRIMARY KEY,folder TEXT UNIQUE COLLATE NOCASE);
    CREATE TABLE IF NOT EXISTS resource_houses(key TEXT PRIMARY KEY,record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS resources(
      id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,sector TEXT,project_ref TEXT,master_id TEXT,
      kind TEXT,title TEXT,at TEXT,ref_key TEXT,made_by TEXT,made_model TEXT,made_at INTEGER,changed_at INTEGER,
      source TEXT,source_ref TEXT,count_n INTEGER,count_noun TEXT,private INTEGER DEFAULT 0,gone_at INTEGER,
      record TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS resource_workspace ON resources(workspace_id,master_id);
    CREATE UNIQUE INDEX IF NOT EXISTS resource_path ON resources(at) WHERE gone_at IS NULL;
    CREATE VIRTUAL TABLE IF NOT EXISTS resource_words USING fts5(id UNINDEXED,title,words);
    CREATE TABLE IF NOT EXISTS resource_daily(
      session TEXT NOT NULL,day TEXT NOT NULL,bytes INTEGER NOT NULL,PRIMARY KEY(session,day)
    );
    CREATE TABLE IF NOT EXISTS resource_filing_failures(
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, failed_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS resource_once(name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS resource_set_sums(id TEXT PRIMARY KEY,sum TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS resource_thumbs(id TEXT PRIMARY KEY,version REAL,light TEXT,dark TEXT)
  `)
  ensureShown(db)
}
export interface RecordOf {
  row: MadeRow
  house: House
  path: string
  stamp: number
  /** How it came: `tool` (a thread's or the sister's filing, his own set or board), `folder` (a file put in the
   *  folder), `keep` (his Keep of a page), `shown` (a page a master showed in its own transcript), or a by-product
   *  Docket files on its own: `publish` (any other thread's page), `looks` (a prototype's pinned looks), `run` (a run record). */
  source: 'publish' | 'looks' | 'tool' | 'folder' | 'run' | 'keep' | 'shown'
  trash?: string
}
const COUNTED = ['tool', 'folder', 'keep', 'shown'] as const satisfies readonly RecordOf['source'][]
/** What Resources lists (docs/agents/resources.md "What counts"): the one rule, here and as `MADE_SQL`, both from
 *  `COUNTED`. In a master's own Resources a shown page is that master's alone: a sub-master's stands in its own. */
export const madeFor = (r: Pick<RecordOf, 'source' | 'row'>, scope?: MadeScope) =>
  (COUNTED as readonly string[]).includes(r.source) && r.row.kind !== 'run' && !(r.source === 'shown' && scope && 'master' in scope && r.row.by.sessionId !== scope.master)
export const MADE_SQL = `r.source IN (${COUNTED.map((s) => `'${s}'`).join(',')}) AND r.kind != 'run'`
export const homeRow = (h: House) => ({ masterId: h.masterId, projectId: h.projectId, workspaceId: h.workspaceId })
export const isIn = (h: House, s: MadeScope) =>
  'master' in s ? h.masters.includes(s.master) : 'project' in s ? h.projectId === s.project : h.workspaceId === s.workspace
export const fileRef = (ctx: Host, path: string) => ({ at: 'file' as const, host: ctx.host, path })
export class Store {
  readonly db: DatabaseSync
  readonly marks: MarkStore
  constructor(readonly ctx: Host) {
    this.db = ctx.db
    ensureResources(this.db)
    ensureFilesTables(this.db)
    this.marks = new MarkStore(this.db)
  }
  filingFailed(session: string, id: string) {
    this.db.prepare('INSERT OR REPLACE INTO resource_filing_failures VALUES(?,?,?)').run(id, session, Date.now())
  }
  clearFailure(id: string) {
    this.db.prepare('DELETE FROM resource_filing_failures WHERE id=?').run(id)
  }
  failures() {
    return this.db.prepare('SELECT id,session_id AS session FROM resource_filing_failures').all() as { id: string; session: string }[]
  }
  remember(h: House) {
    this.db.prepare('INSERT OR REPLACE INTO resource_houses VALUES(?,?)').run(h.key, JSON.stringify(h))
  }
  houses(): House[] {
    return this.db
      .prepare('SELECT record FROM resource_houses')
      .all()
      .map((r) => JSON.parse(String(r.record)))
  }
  get(id: string): RecordOf | undefined {
    const r = this.db.prepare('SELECT record FROM resources WHERE id=?').get(id)
    return r ? JSON.parse(String(r.record)) : undefined
  }
  all(): RecordOf[] {
    return this.db
      .prepare('SELECT record FROM resources')
      .all()
      .map((r) => JSON.parse(String(r.record)))
  }
  put(r: RecordOf, words?: string) {
    const { house: h, row: m } = r
    const key = refKey(fileRef(this.ctx, r.path))
    this.remember(h)
    this.db.exec('SAVEPOINT save_resource')
    try {
      this.db
        .prepare(
          `INSERT INTO resources(id,workspace_id,sector,project_ref,master_id,kind,title,at,ref_key,made_by,made_model,made_at,changed_at,source,source_ref,count_n,count_noun,private,gone_at,record)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        workspace_id=excluded.workspace_id,sector=excluded.sector,project_ref=excluded.project_ref,master_id=excluded.master_id,
        kind=excluded.kind,title=excluded.title,at=excluded.at,ref_key=excluded.ref_key,changed_at=excluded.changed_at,count_n=excluded.count_n,
        count_noun=excluded.count_noun,private=excluded.private,gone_at=excluded.gone_at,source=excluded.source,record=excluded.record`
        )
        .run(
          m.id,
          h.workspaceId,
          h.sector,
          h.projectRef,
          h.masterId,
          m.kind,
          m.title,
          r.path,
          key,
          m.by.sessionId,
          m.by.model,
          m.madeAt,
          m.changedAt,
          r.source,
          m.id,
          m.count?.n ?? null,
          m.count?.noun ?? null,
          m.private ? 1 : 0,
          r.trash ? Date.now() : null,
          JSON.stringify(r)
        )
      if (words !== undefined || m.private || r.trash) {
        this.db.prepare('DELETE FROM resource_words WHERE id=?').run(m.id)
        if (!m.private && !r.trash) this.db.prepare('INSERT INTO resource_words VALUES(?,?,?)').run(m.id, m.title, words ?? '')
        else this.db.prepare('DELETE FROM resource_thumbs WHERE id=?').run(m.id)
      } else this.db.prepare('UPDATE resource_words SET title=? WHERE id=?').run(m.title, m.id)
      this.clearFailure(m.id)
      this.db.exec('RELEASE save_resource')
    } catch (e) {
      this.db.exec('ROLLBACK TO save_resource; RELEASE save_resource')
      throw e
    }
  }
  /** Ids of what counts (`madeFor`) whose title or words hold every term, best first, with the words around the first
   *  hit. By-products stay indexed but never take a slot under the limit. */
  find(text: string, limit = 500): Map<string, string> {
    const q = ftsQuery(text)
    if (!q) return new Map()
    const rows = this.db
      .prepare(
        `SELECT w.id AS id, snippet(resource_words, 2, '', '', '…', 16) AS snip FROM resource_words w JOIN resources r ON r.id = w.id
        WHERE resource_words MATCH ? AND ${MADE_SQL} ORDER BY bm25(resource_words, 0, 4, 1) LIMIT ?`
      )
      .all(q, limit)
    return new Map(rows.map((r) => [String(r.id), String(r.snip ?? '')]))
  }
  /** `stands`: a list's own memory of the houses it has judged, so hundreds of rows ask each house once. */
  visible(r: RecordOf, stands?: Map<string, boolean>) {
    if (r.trash) return false
    if (stands && !r.row.private && !within(r.house.root, this.ctx.dataDir)) {
      const key = JSON.stringify([r.house.key, r.house.folder, r.house.root, r.house.fallback])
      if (!stands.has(key)) stands.set(key, houseStands(this.ctx, r.house))
      return stands.get(key)! && plainIn(r.house, r.path)
    }
    try {
      return !!fenced(this.ctx, r.house, r.path, r.row.private)
    } catch {
      return false
    }
  }
  mark(r: RecordOf, act: 'made' | 'seen' | boolean) {
    const file = fileRef(this.ctx, r.path)
    const args = [r.house.job, refKey(file), { file }, basename(r.path)] as const
    if (act === 'made') this.marks.madeBy(...args, r.row.by.title)
    else if (act === 'seen') this.marks.seen(...args)
    else this.marks.star(...args, act)
  }
  marked(r: RecordOf): MadeRow {
    const key = refKey(fileRef(this.ctx, r.path))
    const m = this.marks.of(r.house.job, [key]).get(key)
    return { ...r.row, pinned: m?.starred ?? false, seen: !!m?.seenAt }
  }
  moved(from: string, to: string) {
    const id = this.db.prepare('SELECT id FROM resources WHERE at=? AND gone_at IS NULL').get(from)?.id
    if (!id) return
    const r = this.get(String(id))!
    const dest = this.houses().find((h) => h.folder === dirname(to) && h.workspaceId === r.house.workspaceId)
    // Files has already moved it. Retire a row that no longer belongs here.
    if (!dest || !this.visible({ ...r, house: dest, path: to })) {
      this.put({ ...r, trash: 'outside' })
      return
    }
    this.put({ ...r, house: dest, path: to, row: { ...r.row, house: homeRow(dest), title: basename(to, extname(to)) } })
  }
  previews(m: MadeRow) {
    if (m.private) return undefined
    const found = this.db.prepare('SELECT light,dark FROM resource_thumbs WHERE id=? AND version=?').get(m.id, m.changedAt)
    return found ? { light: String(found.light), dark: String(found.dark) } : undefined
  }
  savePreviews(m: MadeRow, images: NonNullable<MadeRow['previews']>) {
    if (!m.private)
      this.db.prepare('INSERT OR REPLACE INTO resource_thumbs VALUES(?,?,?,?)').run(m.id, m.changedAt, images.light, images.dark)
  }
}
