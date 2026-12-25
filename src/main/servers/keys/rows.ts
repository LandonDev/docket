import type { DatabaseSync } from 'node:sqlite'
import type { ServerActor, ServerKey } from '@shared/contract-servers'
import { ServersError } from '@shared/servers/words'
import type { ServiceCtx } from '../parts'

/** The public halves, and where each is installed. Nothing in these tables is secret: `secrets` alone holds what is (secretStore.ts). */
export function makeTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS keys (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, fingerprint TEXT NOT NULL, public_key TEXT NOT NULL, held_at TEXT,
      made TEXT NOT NULL, encrypted INTEGER NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS key_installs (
      key_id TEXT NOT NULL, server_id TEXT NOT NULL, user TEXT NOT NULL, added INTEGER NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (key_id, server_id)
    );`)
}

type KeyRow = {
  id: string; name: string; kind: ServerKey['kind']; fingerprint: string; public_key: string; held_at: string | null
  made: ServerKey['from']; encrypted: number; created_by: string; created_at: number; last_used_at: number | null
}

/** Whether what opens an imported key is here: kept, or typed since the service started. */
function hasPassphrase(svc: ServiceCtx, id: string): boolean {
  try {
    const phrase = svc.secrets.get(`passphrase:${id}`)
    phrase?.fill(0)
    return phrase !== null
  } catch {
    return false
  }
}

function read(svc: ServiceCtx): ServerKey[] {
  const servers = new Set(svc.state().servers.map((s) => s.id))
  const installs = svc.db.prepare('SELECT key_id, server_id, user, at FROM key_installs ORDER BY at').all() as { key_id: string; server_id: string; user: string; at: number }[]
  return (svc.db.prepare('SELECT * FROM keys ORDER BY created_at, id').all() as KeyRow[]).map((k) => ({
    id: k.id,
    name: k.name,
    kind: k.kind,
    fingerprint: k.fingerprint,
    publicKey: k.public_key,
    heldAt: k.held_at,
    from: k.made,
    locked: k.encrypted === 1 && !hasPassphrase(svc, k.id),
    installs: installs.filter((i) => i.key_id === k.id && servers.has(i.server_id)).map((i) => ({ serverId: i.server_id, user: i.user, at: i.at })),
    createdBy: JSON.parse(k.created_by) as ServerActor,
    createdAt: k.created_at,
    lastUsedAt: k.last_used_at
  }))
}

/** Tells every window what the tables say now. */
export const publish = (svc: ServiceCtx): void => svc.change({ keys: read(svc) })

export function keyOf(svc: ServiceCtx, id: string): ServerKey {
  const key = read(svc).find((k) => k.id === id)
  if (!key) throw new ServersError('not-found', { what: 'such key' })
  return key
}

export function addRow(svc: ServiceCtx, key: Omit<ServerKey, 'installs' | 'lastUsedAt' | 'locked'> & { encrypted: boolean }): void {
  svc.db
    .prepare('INSERT INTO keys (id, name, kind, fingerprint, public_key, held_at, made, encrypted, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(key.id, key.name, key.kind, key.fingerprint, key.publicKey, key.heldAt, key.from, key.encrypted ? 1 : 0, JSON.stringify(key.createdBy), key.createdAt)
  publish(svc)
}
export function dropRow(svc: ServiceCtx, id: string): void {
  svc.db.prepare('DELETE FROM key_installs WHERE key_id = ?').run(id)
  svc.db.prepare('DELETE FROM keys WHERE id = ?').run(id)
  publish(svc)
}
export function renameRow(svc: ServiceCtx, id: string, name: string): void {
  svc.db.prepare('UPDATE keys SET name = ? WHERE id = ?').run(name, id)
  publish(svc)
}
/** `added`: Docket wrote the line. One that stood there before may be his own machine's too, and Remove leaves it. */
export function setInstalled(svc: ServiceCtx, keyId: string, serverId: string, how: { user: string; added: boolean } | null): void {
  if (!how) svc.db.prepare('DELETE FROM key_installs WHERE key_id = ? AND server_id = ?').run(keyId, serverId)
  else {
    const added = how.added || addedByUs(svc, keyId, serverId)
    svc.db.prepare('INSERT OR REPLACE INTO key_installs (key_id, server_id, user, added, at) VALUES (?, ?, ?, ?, ?)').run(keyId, serverId, how.user, added ? 1 : 0, svc.now())
  }
  publish(svc)
}
export const addedByUs = (svc: ServiceCtx, keyId: string, serverId: string): boolean =>
  (svc.db.prepare('SELECT added FROM key_installs WHERE key_id = ? AND server_id = ?').get(keyId, serverId) as { added: number } | undefined)?.added === 1
/** A sign-in with it. Told to the windows once a minute at most: a busy key is no reason for a push each time. */
export function markUsed(svc: ServiceCtx, id: string): void {
  const had = (svc.db.prepare('SELECT last_used_at at FROM keys WHERE id = ?').get(id) as { at: number | null } | undefined)?.at ?? 0
  svc.db.prepare('UPDATE keys SET last_used_at = ? WHERE id = ?').run(svc.now(), id)
  if (svc.now() - had > 60_000) publish(svc)
}
