import { z } from 'zod'
import { ActKindSchema } from '@shared/work/acts'
import { HELD_WHYS } from '@shared/contract-work-outbox'
import type { ActKinds } from './kinds'
import type { DatabaseSync } from 'node:sqlite'
import { registerMoveModule } from '../../sessionMove'

// Only an undecided host act crosses. In particular no decision, grant,
// schedule, attempt or result can be imported, even by an older sender.
const text = z.string()
const pending = z.object({
  id: text, session_id: text, sector: text.nullable(), kind: ActKindSchema, origin: text,
  why: z.enum(HELD_WHYS), summary: text, verb: text, account: text.nullable(), payload: text,
  run_key: text, routine_run_id: text.nullable(), created_at: z.number(), updated_at: z.number()
}).strict()
const keys = Object.keys(pending.shape)
const protectedRow = `(s.project_press = 1 OR s.opened_repo IS NOT NULL OR s.far_starter = 'project'
  OR json_extract(s.link_from,'$.projectSector') IS NOT NULL OR json_extract(s.link_from,'$.projectPress') = 1)`

// Install the locks with the tables even if the Outbox fails to start.
// Refuse incoming acts until this host has registered its own definitions.
const definitions = new WeakMap<DatabaseSync, ActKinds>()
export function registerHeldKinds(db: DatabaseSync, kinds: ActKinds) {
  definitions.set(db, kinds)
}

export function registerHeldMoves(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'project_press'").get()) return
  // A press racing freeze must take the row before export, or wait until
  // release. Both the source and the hidden landing use this same lock.
  db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS moving_project_act BEFORE UPDATE ON work_held_acts
    WHEN OLD.state='held' AND EXISTS (SELECT 1 FROM sessions s WHERE s.id=OLD.session_id
      AND (s.moving_to IS NOT NULL OR s.moving_from IS NOT NULL) AND ${protectedRow})
    BEGIN SELECT RAISE(ABORT, 'This thread is moving. Wait for the move to finish.'); END`)
  db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS moving_project_new_act BEFORE INSERT ON work_held_acts
    WHEN EXISTS (SELECT 1 FROM sessions s WHERE s.id=NEW.session_id AND s.moving_to IS NOT NULL AND ${protectedRow})
    BEGIN SELECT RAISE(ABORT, 'This thread is moving. Wait for the move to finish.'); END`)
  const protectedId = db.prepare(`SELECT 1 FROM sessions s WHERE id=? AND ${protectedRow}`)
  registerMoveModule(db, {
    id: 'project-held',
    rows(_host, ids) {
      const blocked = db.prepare(`SELECT 1 FROM work_held_acts WHERE session_id=? AND
        (state IN ('sending','scheduled','failed','live') OR (state='held' AND (attempts<>0 OR outcome_unknown<>0 OR run_key LIKE 'lifeos:%')))`)
      const waiting = db.prepare(`SELECT ${keys} FROM work_held_acts WHERE session_id=? AND state='held'`)
      return ids.flatMap(id => {
        if (!protectedId.get(id)) return []
        if (blocked.get(id)) throw new Error('Finish or cancel the pending send on this computer before moving the thread.')
        return waiting.all(id)
      })
    },
    land(_host, rows, { ids }) {
      const job = db.prepare(`SELECT w.id, w.sector FROM sessions s JOIN workspaces w ON w.kind='work' AND w.id =
        CASE WHEN s.scope='work' THEN s.workspace_id ELSE json_extract(s.link_from,'$.workspaceId') END WHERE s.id=?`)
      const add = db.prepare(`INSERT INTO work_held_acts (${keys},workspace_id,state,press_only)
        VALUES (${keys.map(() => '?')},?,'held',1)`)
      for (const value of rows) {
        const row = pending.parse(value)
        const id = row.session_id
        const local = job.get(id)
        if (!ids.includes(id) || !protectedId.get(id) || row.run_key !== `host:${row.id}` ||
            (local?.sector ?? null) !== row.sector) throw new Error('This approval belongs to a different thread or job.')
        const def = definitions.get(db)?.get(row.kind)
        if (!def || def.store !== 'host') throw new Error('This computer cannot hold that kind of approval.')
        const payload = def.payload.parse(JSON.parse(row.payload))
        const words = def.words(payload)
        // The list and the detail must describe the same act. Derive the
        // sender from the bound payload, including an Outlook invitation.
        const fields = payload as { account?: unknown; event?: { account?: unknown }; addonId?: string; tool?: string }
        const account = row.kind === 'office.calendar.op' ? fields.event?.account : fields.account
        if ((account ?? null) !== row.account) throw new Error('The account does not match this approval.')
        row.summary = words.summary
        row.verb = words.verb
        row.origin = row.kind === 'addon.call' ? `addon:${fields.addonId}/${fields.tool}` : row.kind === 'computer.act' ? 'computer' : 'app'
        row.payload = JSON.stringify(payload)
        add.run(...keys.map(k => row[k as keyof typeof row]), local?.id ?? null)
      }
    },
    drop(_host, ids) {
      const remove = db.prepare("DELETE FROM work_held_acts WHERE session_id=? AND state='held'")
      for (const id of ids) if (protectedId.get(id)) remove.run(id)
    }
  })
}
