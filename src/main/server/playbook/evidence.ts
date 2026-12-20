import type { DatabaseSync } from 'node:sqlite'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { UserTextBySchema, writtenByOwner } from '@shared/events'
import { FACT_DAYS } from '@shared/playbook/facts'
import { parseThreadRules } from '@shared/rules'
import { CHANGE_DAYS, DAY, type BatchEvidence } from './suggest'

/** Read only batches with a real job on this ledger. A job key can span repos, so also check the master's page. */
const MASTERS = `SELECT s.id, s.created_at, s.thread_rules, b.value AS ending
 FROM (SELECT DISTINCT master_id FROM batch_ledger WHERE workspace_key=? AND ended_at BETWEEN ? AND ?) l
 JOIN sessions s ON s.id=l.master_id LEFT JOIN projects p ON p.id=s.project_id
 LEFT JOIN settings b ON b.key='batch:'||s.id
 WHERE s.is_master=1 AND s.parent_id IS NULL AND s.master_id IS NULL
 AND (CASE WHEN s.project_id IS NULL THEN s.workspace_id ELSE p.workspace_id END)=?
 ORDER BY s.created_at DESC, s.id LIMIT 60`

// Repeated jobs cannot multiply a thread's vote. A later switch, even a switch back, supersedes an earlier one.
const CHANGES = `SELECT c."before", c."after", c.at, s.thread_type AS type
 FROM sessions s JOIN his_changes c ON c.session_id=s.id AND c.master_id=s.master_id
 WHERE s.master_id=? AND c.kind='model' AND c.at BETWEEN ? AND ?
 AND c.rowid=(SELECT rowid FROM his_changes WHERE session_id=s.id AND kind='model' AND at<=? ORDER BY at DESC, rowid DESC LIMIT 1)
 AND EXISTS (SELECT 1 FROM batch_ledger l WHERE l.session_id=s.id AND l.master_id=c.master_id AND l.workspace_key=? AND l.ended_at BETWEEN ? AND ?)
 ORDER BY c.at DESC LIMIT 500`

const CLAUDE = `WITH first_job AS (
 SELECT session_id, born_provider, COALESCE(born_reasoning, substr(tier,1,instr(tier,'/')-1)) AS effort,
 context_1m, ended_at, ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY started_at,env_id) AS position
 FROM batch_ledger WHERE master_id=? AND workspace_key=? AND ended_at BETWEEN ? AND ?
 ) SELECT ended_at AS at, CASE WHEN effort='high' AND context_1m=1 THEN 1 ELSE 0 END AS high1m
 FROM first_job WHERE position=1 AND born_provider='claude'`

function stepsOf(raw: string | null): string[] | undefined {
  if (!raw) return
  try {
    const batch = JSON.parse(raw)
    if (!Array.isArray(batch.steps) || !batch.steps.length) return
    const steps: string[] = batch.steps.map((s: { kind: string }) => (s.kind === 'shell' ? 'a shell step' : s.kind))
    if (steps[0] !== 'land') return
    return [batch.rules?.land ?? 'as-they-finish', ...steps.slice(1)]
  } catch {
    return
  }
}

interface MessageRow {
  seq: number
  ts: number
  payload: string
}

/** Range over the turn index (turnIndex.ts), never the full event log. While it fills, use a bounded tail. */
function messageReader(db: DatabaseSync, desktop: boolean) {
  const cold = db
    .prepare('PRAGMA database_list')
    .all()
    .some((r) => r.name === 'cold')
  const indexed = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('events_fts','turn_index')").get()?.n === 2
  const ordinal = indexed ? db.prepare('SELECT ordinal FROM turn_index WHERE session_id=? AND ready=1') : null
  const readers = (cold ? ['main', 'cold'] : ['main']).map((file) => {
    const turns = indexed && db.prepare(`SELECT 1 FROM ${file}.sqlite_master WHERE name='events_fts'`).get()
    const tail = db.prepare(`SELECT * FROM (SELECT seq,ts,payload FROM ${file}.events WHERE session_id=? ORDER BY seq DESC LIMIT 256)
      WHERE ts BETWEEN ? AND ? AND length(payload)<=16384 AND json_extract(payload,'$.type')='user-text'`)
    const fast = turns
      ? db.prepare(`SELECT e.seq, e.ts, e.payload FROM (
      SELECT rowid AS id FROM ${file}.events_fts WHERE rowid BETWEEN (? << 32) AND ((? << 32) | 4294967295) ORDER BY rowid DESC LIMIT 1024
    ) t CROSS JOIN ${file}.events e ON e.session_id=? AND e.seq=(t.id & 4294967295)
      WHERE e.ts BETWEEN ? AND ? AND length(e.payload)<=16384 AND json_extract(e.payload,'$.type')='user-text'`)
      : null
    return { tail, fast }
  })
  return (id: string, since: number, now: number): BatchEvidence['messages'] => {
    const n = ordinal?.get(id)?.ordinal
    const seen = new Set<number>()
    const out: BatchEvidence['messages'] = []
    for (const { tail, fast } of readers) {
      const rows = fast && typeof n === 'number' ? fast.all(n, n, id, since, now) : tail.all(id, since, now)
      for (const { seq, ts, payload } of rows as unknown as MessageRow[]) {
        if (seen.has(seq)) continue
        seen.add(seq)
        const m = JSON.parse(payload)
        if (m.forward || m.ask || m.order || m.orderId || m.parentCallId || typeof m.text !== 'string') continue
        const by = UserTextBySchema.safeParse(m.by)
        // A bare local sender can carry the historical owner stamp even on a headless host.
        if (by.success && (desktop || by.data.kind === 'key') && writtenByOwner(by.data) && m.text.length <= 2000)
          out.push({ text: m.text, at: ts })
        if (out.length === 256) return out
      }
    }
    return out
  }
}

export async function evidenceFor(
  db: DatabaseSync,
  workspaceId: string,
  key: string,
  now: number,
  desktop: boolean
): Promise<BatchEvidence[]> {
  const since = now - FACT_DAYS * DAY
  const rows = db.prepare(MASTERS).all(key, since, now, workspaceId) as unknown as {
    id: string
    created_at: number
    thread_rules: string | null
    ending: string | null
  }[]
  if (!rows.length) return []
  const messages = messageReader(db, desktop)
  const changes = db.prepare(CHANGES)
  const claude = db.prepare(CLAUDE)
  const batches: BatchEvidence[] = []
  for (const row of rows) {
    const id = row.id
    batches.push({
      id,
      createdAt: row.created_at,
      standing: parseThreadRules(row.thread_rules)?.standing,
      steps: stepsOf(row.ending),
      messages: messages(id, since, now),
      changes: changes.all(id, now - CHANGE_DAYS * DAY, now, now, key, since, now) as unknown as BatchEvidence['changes'],
      claude: claude.all(id, key, since, now) as unknown as BatchEvidence['claude']
    })
    await yieldTurn()
  }
  return batches
}
