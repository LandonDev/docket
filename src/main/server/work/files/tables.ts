import type { DatabaseSync } from 'node:sqlite'

/**
 * The files pillar's tables (docs/agents/work-files.md "What sits where"), each additive and defaulted. They
 * hold names and places of files, as `work_canvas_items` does; no bytes and no picture of a file is kept in
 * the database.
 *
 *  - `work_files_tabs`: the workspace's open tabs in one ordered list, page tabs and file tabs. A file tab's
 *    `item_id` is its canvas item in the workspace's Files pane. `page` is JSON: where a page tab stands, or a
 *    file tab's name and key.
 *  - `work_files_revs`: the workspace-wide revision every tab change bumps, kept apart so it never goes back
 *    when the last tab closes.
 *  - `work_files_marks`: stars, what he opened and when, and what a thread made and whether he has seen it.
 *  - `work_files_trash`: the Trash list. A workspace-folder file's bytes wait under
 *    `<userData>/work-files/trash/<workspaceId>/<id>/`; a row for a provider's own bin holds none.
 *  - `work_files_ops`: the journal behind operation ids, kept a week, with the thread whose tool ran each (`session_id`).
 *  - `work_files_names`: names this host has listed or found, for Go to.
 *  - `work_files_kept`: a mail's file he kept (`mail:<message>:<part>`), and where the copy went, so From mail
 *    and Home's Waiting on you leave it out.
 *  - `work_files_copies`: a Files tab's copy of a file on another computer (or in the Windows VM) whose kind
 *    saves, and where the file itself lies: its host and path there, its version and the sha256 of the bytes it
 *    holds as last read or written (`sent`), the copy's path here and its folder, and how sending it back stands (copies.ts).
 *    `closed`: its tab closed with changes not yet sent; the copy is kept until they are. `writes`: how many times an
 *    editor replaced the copy's bytes; `held`: the last of those writes the file is known to hold (a send of it
 *    landed, or the file was found to hold the same bytes), so a tab says Saved only for a write that reached the file.
 *  - `work_files_word`: a Word file of another computer (or the Windows VM) opened in a Files tab, and the document
 *    made of it in the workspace's hidden Word store (`doc`, wordStore.ts), where his edits are kept (word.ts): the file's version as
 *    read or last written, the document's change time when made (`doc_at`) and when last saved as Word.
 */
export function ensureFilesTables(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_tabs (
    workspace_id TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, kind TEXT NOT NULL,
    page TEXT NOT NULL DEFAULT '{}', item_id TEXT, opener TEXT,
    rev INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, id))`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_tabs_by_position ON work_files_tabs (workspace_id, position)`)
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_revs (workspace_id TEXT PRIMARY KEY, rev INTEGER NOT NULL DEFAULT 0)`)
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_marks (
    workspace_id TEXT NOT NULL, ref_key TEXT NOT NULL, ref TEXT NOT NULL, name TEXT NOT NULL,
    starred INTEGER NOT NULL DEFAULT 0, opened_at INTEGER, made_by TEXT, made_at INTEGER, seen_at INTEGER,
    PRIMARY KEY (workspace_id, ref_key))`)
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_trash (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, ref TEXT NOT NULL, name TEXT NOT NULL,
    place TEXT NOT NULL, was_at TEXT NOT NULL, state TEXT NOT NULL,
    held_at INTEGER, deleted_at INTEGER NOT NULL, by TEXT NOT NULL, provider TEXT)`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_trash_by_workspace ON work_files_trash (workspace_id, state, deleted_at)`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_trash_by_was ON work_files_trash (was_at)`)
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_ops (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, verb TEXT NOT NULL, refs TEXT NOT NULL,
    state TEXT NOT NULL, result TEXT, at INTEGER NOT NULL)`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_ops_by_time ON work_files_ops (at)`)
  // A folder carried between two computers by a held act, file by file: what landed and what of a move's originals went,
  // so a press after a cut carries only what is missing (files/carry.ts `carryFolder`).
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_carried (
    act TEXT NOT NULL, rel TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (act, rel))`)
  // The thread whose files_* tool ran an op: files_undo undoes only the caller's own. Added to an older table.
  if (!(db.prepare(`SELECT name FROM pragma_table_info('work_files_ops')`).all() as { name: string }[]).some((c) => c.name === 'session_id')) db.exec(`ALTER TABLE work_files_ops ADD COLUMN session_id TEXT`)
  // What a thread's change left, by each thing's key (tools.ts `sealOf`): its Undo finds each the same or leaves it.
  if (!(db.prepare(`SELECT name FROM pragma_table_info('work_files_ops')`).all() as { name: string }[]).some((c) => c.name === 'seal')) db.exec(`ALTER TABLE work_files_ops ADD COLUMN seal TEXT`)
  // The writer that took the op (`guest`: the Windows VM's helper; else this host's disk): a journal is asked only of
  // the writer that took the op, so a stopped host-disk write is never settled by the guest's empty journal (Sol R9-S3).
  if (!(db.prepare(`SELECT name FROM pragma_table_info('work_files_ops')`).all() as { name: string }[]).some((c) => c.name === 'writer')) db.exec(`ALTER TABLE work_files_ops ADD COLUMN writer TEXT`)
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_names (
    workspace_id TEXT NOT NULL, ref_key TEXT NOT NULL, ref TEXT NOT NULL, name TEXT NOT NULL,
    place TEXT NOT NULL, kind TEXT NOT NULL, changed INTEGER,
    PRIMARY KEY (workspace_id, ref_key))`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_names_by_place ON work_files_names (workspace_id, place)`)
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_kept (
    workspace_id TEXT NOT NULL, ref_key TEXT NOT NULL, path TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, ref_key))`)
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_copies (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, host TEXT NOT NULL, path TEXT NOT NULL, vm INTEGER NOT NULL DEFAULT 0,
    copy TEXT NOT NULL, dir TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, version TEXT NOT NULL, sent TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'ok', detail TEXT, saved_at INTEGER, changed_at INTEGER, closed INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL, UNIQUE (workspace_id, host, path))`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_copies_by_dir ON work_files_copies (dir)`)
  const copyCols = new Set((db.prepare(`SELECT name FROM pragma_table_info('work_files_copies')`).all() as { name: string }[]).map((c) => c.name))
  if (!copyCols.has('writes')) db.exec(`ALTER TABLE work_files_copies ADD COLUMN writes INTEGER NOT NULL DEFAULT 0`)
  if (!copyCols.has('held')) db.exec(`ALTER TABLE work_files_copies ADD COLUMN held INTEGER NOT NULL DEFAULT 0`)
  // A Keep Both press whose answer has not come back (copies.ts `copyKeep`): its op id, the hash of the bytes it sent
  // and the writes they held, as JSON; the same op again is answered by the file's host with what the first did.
  if (!copyCols.has('keep_press')) db.exec(`ALTER TABLE work_files_copies ADD COLUMN keep_press TEXT`)
  // A Files tab's copy whose edits go nowhere (copyStays.ts): the copy as made, and the document made of it.
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_stays (
    workspace_id TEXT NOT NULL, host TEXT NOT NULL, path TEXT NOT NULL, copy TEXT NOT NULL, dir TEXT NOT NULL,
    size INTEGER NOT NULL, mtime INTEGER NOT NULL, kind TEXT NOT NULL, doc TEXT, doc_at INTEGER, closed INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL, PRIMARY KEY (workspace_id, host, path))`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_stays_by_copy ON work_files_stays (copy)`)
  // The body of a file of another computer as we last read or wrote it (files/body.ts): what SharePoint's own rewrite
  // of an Office file in a Teams library leaves as it was.
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_bodies (
    workspace_id TEXT NOT NULL, host TEXT NOT NULL, path TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (workspace_id, host, path))`)
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_word (
    workspace_id TEXT NOT NULL, host TEXT NOT NULL, path TEXT NOT NULL, vm INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL,
    version TEXT NOT NULL, doc TEXT, doc_at INTEGER, saved_at INTEGER, saved_doc_at INTEGER, at INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, host, path))`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_word_by_doc ON work_files_word (doc)`)
  // The sha256 of the bytes the copy was read with (`sha`), and the Word file as it was before TempCode's first write
  // over it (`original`, a file in the workspace's folder): added after the table was first made.
  const have = new Set((db.prepare(`PRAGMA table_info(work_files_word)`).all() as { name: string }[]).map((c) => c.name))
  for (const column of ['sha', 'original']) if (!have.has(column)) db.exec(`ALTER TABLE work_files_word ADD COLUMN ${column} TEXT`)
  // Autosave (word.ts): his choice for the file (`auto`: null not asked yet, 1 save automatically, 0 ask each time), and
  // when an autosave met a change made there (`stopped`): autosave waits for his press until then.
  for (const column of ['auto', 'stopped']) if (!have.has(column)) db.exec(`ALTER TABLE work_files_word ADD COLUMN ${column} INTEGER`)
  // The document's live revision (the Work service's, never the file's time) last written to the Word file
  // (`saved_rev`), and as it stood when it was made of the file (`base_rev`): word.ts.
  for (const column of ['saved_rev', 'base_rev']) if (!have.has(column)) db.exec(`ALTER TABLE work_files_word ADD COLUMN ${column} TEXT`)
  // The version of the change an autosave stopped at (`stopped_version`): the header's Replace writes over it alone.
  if (!have.has('stopped_version')) db.exec(`ALTER TABLE work_files_word ADD COLUMN stopped_version TEXT`)
  // The sha256 of the last export sent whose answer never came (`tried_sha`): found there, it is his own write.
  if (!have.has('tried_sha')) db.exec(`ALTER TABLE work_files_word ADD COLUMN tried_sha TEXT`)
  // A change made there that he took in as suggestions (word.ts `wordTheirs`): the file's version he is reviewing
  // (`reviewed_version`: his save after the review goes over it alone) and the branch that holds it (`review_branch`).
  for (const column of ['reviewed_version', 'review_branch']) if (!have.has(column)) db.exec(`ALTER TABLE work_files_word ADD COLUMN ${column} TEXT`)
  // A file the Word store took from a workspace's folder (wordStore.ts): the old path, its copy, the store path a record
  // must name before the old one goes (`named`), and the sha256 it was copied with (null for a folder of branches).
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_word_moved (old TEXT PRIMARY KEY, new TEXT NOT NULL, named TEXT NOT NULL, sha TEXT, at INTEGER NOT NULL)`)
  // Each rename or move made here (moved.ts `fileMoved`): the old path, the new one and when, in this host's clock. A copy
  // of another host sent to the old path is told where its file went (copies.ts `writeBack`, `movedAway`).
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_moves (from_path TEXT NOT NULL, to_path TEXT NOT NULL, at INTEGER NOT NULL)`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_moves_by_from ON work_files_moves (from_path)`)
  // A document's linked files (Save As…, saveAs.ts): where each lies, the format, the version and the document's live
  // revision last written to it, and how it stands (ok, waiting for its place, changed or gone there, refused).
  db.exec(`CREATE TABLE IF NOT EXISTS work_files_links (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, doc TEXT NOT NULL, format TEXT NOT NULL,
    host TEXT NOT NULL, path TEXT NOT NULL, vm INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, place TEXT NOT NULL, computer TEXT,
    version TEXT NOT NULL, sha TEXT NOT NULL, saved_rev TEXT, saved_at INTEGER,
    state TEXT NOT NULL DEFAULT 'ok', changed_at INTEGER, detail TEXT, tried_at INTEGER, made_at INTEGER NOT NULL)`)
  // The version a change made there was found at (`seen_version`): his Replace names it, and writes over it alone.
  const linkCols = new Set((db.prepare(`PRAGMA table_info(work_files_links)`).all() as { name: string }[]).map((c) => c.name))
  if (!linkCols.has('seen_version')) db.exec(`ALTER TABLE work_files_links ADD COLUMN seen_version TEXT`)
  // The sha256 of the last write sent whose answer never came (`tried_sha`): found there, it is the link's own write.
  if (!linkCols.has('tried_sha')) db.exec(`ALTER TABLE work_files_links ADD COLUMN tried_sha TEXT`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_links_by_doc ON work_files_links (workspace_id, doc)`)
  db.exec(`CREATE INDEX IF NOT EXISTS work_files_links_by_source ON work_files_links (doc, state)`)
}

export const FILES_TABLES = ['work_files_tabs', 'work_files_revs', 'work_files_marks', 'work_files_trash', 'work_files_ops', 'work_files_names', 'work_files_kept', 'work_files_copies', 'work_files_stays', 'work_files_bodies', 'work_files_word', 'work_files_word_moved', 'work_files_moves', 'work_files_links', 'work_files_carried'] as const
