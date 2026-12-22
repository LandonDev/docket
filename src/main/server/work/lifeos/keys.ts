import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AddonInput, AddonRow } from '@shared/contract-addons'
import type { LifeosKeyState } from '@shared/contract-work-lifeos'
import { builtInSector } from '@shared/work/sectors'
import { WORK_HOME } from '@shared/work'
import type { LifeosClient } from './ctx'
import { faultWords, redact } from './transport'

/**
 * The sector keys (architecture §5, §19): one LifeOS bot key per linked
 * scope on the host that holds the scope's add-ons, minted as the owner
 * with `bots:mint` and kept only as the grant of that scope's LifeOS add-on
 * row (`role: 'lifeos'`). A Work or code workspace linked to a sector gets a
 * key of that sector; the Work Chats (`"~work"`) get one of every sector.
 * LifeOS makes every key a TempCode one minted from this host's session:
 * `client: 'tempcode'`, draft-only. A linked workspace whose add-ons live
 * on another host (the box, for a workspace both hosts have) gets its key
 * there, and this host reads that row and a copy of its grant.
 *
 * A computer whose LifeOS session came from a setup link can mint nothing. A
 * job it stands in for has its row there all the same, with no key: its calls
 * go to the job's home (far.ts).
 *
 * The key goes from `bots:mint` straight into the grant; it is never kept
 * in a row, a log or a push. A scope that loses its link loses its row and
 * its key is revoked in LifeOS.
 */

export const LIFEOS_ADDON_NAME = 'lifeos'
export const KEYS_TABLE = 'work_lifeos_keys'

export function ensureKeysTable(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS ${KEYS_TABLE} (
    scope TEXT PRIMARY KEY,
    addon_id TEXT NOT NULL,
    bot_name TEXT NOT NULL,
    sectors TEXT NOT NULL,
    minted_at INTEGER NOT NULL
  )`)
}

interface KeyRow {
  scope: string
  addonId: string
  botName: string
  sectors: string[]
  mintedAt: number
}

/** One scope that should hold a key. */
export interface WantedKey {
  scope: string
  /** 'all': every sector LifeOS lists, read at mint */
  sectors: string[] | 'all'
  label: string
}

export interface KeysDeps {
  db: DatabaseSync
  host: string
  hostName: () => string
  /** the owner's client, or null while LifeOS is not connected */
  owner: () => LifeosClient | null
  /** the live session's id in LifeOS: a refusal to mint is remembered for this session alone */
  sessionId?: () => string | null
  /** this host's own session's proof for `bots:mint` (LifeOSSession.localProof): a JWT alone mints no key */
  localProof?: () => { token: string } | null
  /** the LifeOS MCP server's address */
  mcpUrl: string
  /** the scopes that should hold a key now */
  wanted: () => WantedKey[]
  mintCustom?: (args: Record<string, unknown>) => Promise<string>
  /** where a scope's add-ons live: null for this host */
  homeOf: (scope: string) => string | null
  /** a job another computer keeps, which this one stands in for: where no key can be made here, its calls go to that computer (far.ts) */
  carried?: {
    standIn(scope: string): boolean
    /** asks that computer for the row's tools; never throws */
    refresh(addonId: string): Promise<void>
  }
  addons: {
    get(id: string): AddonRow | null
    byName(scope: string, name: string): AddonRow | null
    /** written as this host's own caller, through the store's RPC */
    set(input: AddonInput): Promise<AddonRow>
    remove(id: string): Promise<void>
    role(id: string): string | null
    setRole(id: string): void
  }
  grants: {
    /** whether the row's grant holds a key */
    has(addonId: string): boolean
    set(addonId: string, authorization: string): Promise<void>
  } | null
  log: (line: string) => void
  now?: () => number
}

/** A bot name LifeOS will take: at most 40 characters, unique among live keys (this host and scope in a short hash). */
export function botNameOf(host: string, hostName: string, scope: string, label: string): string {
  const tag = createHash('sha256').update(`${host}\0${scope}`).digest('hex').slice(0, 6)
  const head = `TempCode ${hostName}: ${label}`.replace(/\s+/g, ' ').trim()
  return `${head.length > 32 ? `${head.slice(0, 31).trimEnd()}…` : head} ${tag}`
}

/**
 * What a scope reads when this host's LifeOS session came from a setup link
 * (`auth:enrollRedeem`): LifeOS lets such a session mint no bot key, so
 * removing the computer leaves nothing of it behind. Said once per session,
 * never asked again in a loop.
 */
export const ENROLLED_WORDS = "This computer signed in to LifeOS by a setup link, which cannot make keys for its agents"

/** The same where a job's threads here read LifeOS through the computer that keeps the job. */
export const ENROLLED_CARRIED = "A job's threads here use LifeOS through the computer that keeps the job. Chats across jobs cannot: this computer signed in by a setup link"

/** LifeOS's refusal of `bots:mint` to a session it may not let mint: an enrolled one. */
const isForbidden = (err: unknown): boolean => (err as { data?: { code?: unknown } } | null)?.data?.code === 'forbidden'

type BotView = { _id: string; name: string; revokedAt?: number }

const sameSectors = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',')

export class SectorKeys {
  private states = new Map<string, LifeosKeyState>()
  private running: Promise<void> | null = null
  private again = false
  /** the session LifeOS refused a mint to; undefined while none was refused */
  private refusedSession: string | null | undefined = undefined
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: KeysDeps) {}

  private log(line: string): void {
    this.deps.log(redact(`lifeos keys: ${line}`))
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  list(): LifeosKeyState[] {
    return [...this.states.values()]
  }

  private record(scope: string): KeyRow | null {
    const row = this.deps.db.prepare(`SELECT scope, addon_id, bot_name, sectors, minted_at FROM ${KEYS_TABLE} WHERE scope = ?`).get(scope) as
      | { scope: string; addon_id: string; bot_name: string; sectors: string; minted_at: number }
      | undefined
    return row ? { scope: row.scope, addonId: row.addon_id, botName: row.bot_name, sectors: JSON.parse(row.sectors) as string[], mintedAt: row.minted_at } : null
  }

  private records(): KeyRow[] {
    const rows = this.deps.db.prepare(`SELECT scope FROM ${KEYS_TABLE}`).all() as { scope: string }[]
    return rows.map((r) => this.record(r.scope)).filter((r): r is KeyRow => !!r)
  }

  private save(row: KeyRow): void {
    this.deps.db
      .prepare(`INSERT INTO ${KEYS_TABLE} (scope, addon_id, bot_name, sectors, minted_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(scope) DO UPDATE SET addon_id = excluded.addon_id, bot_name = excluded.bot_name, sectors = excluded.sectors, minted_at = excluded.minted_at`)
      .run(row.scope, row.addonId, row.botName, JSON.stringify(row.sectors), row.mintedAt)
  }

  private forget(scope: string): void {
    this.deps.db.prepare(`DELETE FROM ${KEYS_TABLE} WHERE scope = ?`).run(scope)
  }

  /** One pass over every scope; a pass asked for while one runs runs once more after it. */
  reconcile(): Promise<void> {
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = (async () => {
      do {
        this.again = false
        try {
          await this.pass()
        } catch (err) {
          this.log(`a pass failed: ${faultWords(err)}`)
        }
      } while (this.again)
    })().finally(() => {
      this.running = null
      for (const fn of [...this.listeners]) fn()
    })
    return this.running
  }

  private async pass(): Promise<void> {
    const wanted = this.deps.wanted()
    const next = new Map<string, LifeosKeyState>()
    const owner = this.deps.owner()
    let everySector: string[] | null = null
    // A key LifeOS revoked (it dies with the session that minted it) is minted again, so a ready key is checked live, once a pass.
    let bots: BotView[] | null = null
    const live = async (name: string): Promise<boolean> => {
      bots ??= (await owner!.query<BotView[]>('bots:list', {})) ?? []
      return bots.some((b) => b.name === name && b.revokedAt === undefined)
    }
    const session = this.deps.sessionId?.() ?? null
    for (const want of wanted) {
      const known = this.record(want.scope)
      const shown = (sectors: string[], state: LifeosKeyState['state'], extra: Partial<LifeosKeyState> = {}): void =>
        void next.set(want.scope, { workspaceId: want.scope, sectors, state, ...extra })
      const fixed = want.sectors === 'all' ? (known?.sectors ?? []) : want.sectors
      if (want.scope !== WORK_HOME && this.deps.homeOf(want.scope) !== null) {
        // The home mints this scope's key. One minted here before the scope was shared is revoked and forgotten; the row is the home's now, and its own pass mints into it.
        if (known && owner) {
          try {
            await this.retire(known, owner)
            this.forget(known.scope)
            this.log(`${known.botName}: retired, the scope's add-ons live on ${this.deps.homeOf(want.scope)}`)
          } catch (err) {
            shown(fixed, 'failed', { error: faultWords(err) })
            continue
          }
        }
        shown(fixed, 'elsewhere')
        continue
      }
      const row = known ? this.deps.addons.get(known.addonId) : null
      // A row a build before Work rewrote lost its mark: put it back whenever it is missing.
      if (row && this.deps.addons.role(row.id) !== 'lifeos') this.deps.addons.setRole(row.id)
      if (!owner) {
        const keyless = !!row && !!this.deps.carried?.standIn(want.scope) && !this.deps.grants?.has(row.id)
        shown(fixed, keyless ? 'elsewhere' : row && known ? 'ready' : 'waiting', row ? { addonId: row.id } : {})
        continue
      }
      try {
        if (want.sectors === 'all') everySector ??= ((await owner.query<{ key: string }[]>('sectors:list', {})) ?? []).map((s) => s.key).filter(builtInSector)
        const sectors = want.sectors === 'all' ? everySector! : want.sectors
        // A row someone pointed elsewhere (another address, another header) would carry the key there: it is minted again into a sound row.
        if (known && row && sameSectors(known.sectors, sectors) && this.sound(row) && this.deps.grants?.has(row.id) && (await live(known.botName))) {
          shown(sectors, 'ready', { addonId: row.id })
          continue
        }
        if (this.refusedSession !== undefined && this.refusedSession === session) {
          const id = await this.carry(want, sectors, known)
          if (id) shown(sectors, 'elsewhere', { addonId: id })
          else shown(sectors, 'enrolled', { error: ENROLLED_WORDS })
          continue
        }
        const id = await this.mint(want, sectors, known, owner)
        shown(sectors, 'ready', { addonId: id })
      } catch (err) {
        if (isForbidden(err)) {
          if (this.refusedSession !== session) this.log(ENROLLED_WORDS)
          this.refusedSession = session
          // A job's row stands without a key from the next pass, which runs as soon as this one ends.
          if (this.deps.carried?.standIn(want.scope)) this.again = true
          shown(fixed.length ? fixed : want.sectors === 'all' ? (everySector ?? []) : want.sectors, 'enrolled', { error: ENROLLED_WORDS })
          continue
        }
        this.log(`${want.label}: ${faultWords(err)}`)
        shown(fixed, 'failed', { error: faultWords(err), ...(row ? { addonId: row.id } : {}) })
      }
    }
    // A scope that no longer wants a key: its row goes and its key is revoked.
    const keep = new Set(wanted.map((w) => w.scope))
    for (const old of this.records()) {
      if (keep.has(old.scope)) continue
      if (!owner) {
        next.set(old.scope, { workspaceId: old.scope, sectors: old.sectors, state: 'waiting', addonId: old.addonId })
        continue
      }
      try {
        await this.drop(old, owner)
      } catch (err) {
        next.set(old.scope, { workspaceId: old.scope, sectors: old.sectors, state: 'failed', error: faultWords(err) })
      }
    }
    this.states = next
  }

  /** The row as this host wrote it: LifeOS's MCP address, the one header, typed values, on. */
  private sound(row: AddonRow): boolean {
    const spec = row.spec
    return row.enabled && spec.transport === 'http' && spec.url === this.deps.mcpUrl && spec.auth === 'fields' && spec.headers.length === 1 && spec.headers[0] === 'Authorization'
  }

  /** The LifeOS row of a job another computer keeps, with no key: its id, or null where this scope is no such job. */
  private async carry(want: WantedKey, sectors: string[], known: KeyRow | null): Promise<string | null> {
    const { carried, addons, grants } = this.deps
    if (!carried?.standIn(want.scope)) return null
    let row = addons.byName(want.scope, LIFEOS_ADDON_NAME)
    // A key left by an earlier session is dead: it goes with its row, or the calls would be made here with it.
    if (row && (addons.role(row.id) !== 'lifeos' || !this.sound(row) || grants?.has(row.id))) {
      await addons.remove(row.id)
      row = null
    }
    if (!row) {
      row = await addons.set({
        name: LIFEOS_ADDON_NAME,
        workspaceId: want.scope,
        description: `LifeOS, held to ${sectors.join(', ')}: reads and drafts only.`,
        spec: { transport: 'http', url: this.deps.mcpUrl, headers: ['Authorization'], auth: 'fields' },
        enabled: true
      })
      addons.setRole(row.id)
    }
    if (known?.addonId !== row.id) this.save({ scope: want.scope, addonId: row.id, botName: known?.botName ?? botNameOf(this.deps.host, this.deps.hostName(), want.scope, want.label), sectors, mintedAt: 0 })
    await carried.refresh(row.id)
    return row.id
  }

  /** Revokes a scope's key, removes its row if this host still has it, and forgets it. */
  private async drop(old: KeyRow, owner: LifeosClient): Promise<void> {
    await this.retire(old, owner)
    if (old.addonId && this.deps.addons.get(old.addonId)) await this.deps.addons.remove(old.addonId)
    this.forget(old.scope)
    this.log(`${old.botName}: retired`)
  }

  private async mint(want: WantedKey, sectors: string[], known: KeyRow | null, owner: LifeosClient): Promise<string> {
    if (!sectors.length) throw new Error('LifeOS listed no sectors')
    const grants = this.deps.grants
    if (!grants) throw new Error('the add-on grants are not running on this host')
    // A row named lifeos that is not this host's LifeOS row is the person's own: never written over.
    const named = this.deps.addons.byName(want.scope, LIFEOS_ADDON_NAME)
    if (named && named.id !== known?.addonId && this.deps.addons.role(named.id) !== 'lifeos') {
      throw new Error(`an add-on named ${LIFEOS_ADDON_NAME} is already in this workspace; remove or rename it`)
    }
    const session = this.deps.sessionId?.()
    const custom = sectors.some(s => !builtInSector(s))
    const verify = () => {
      if (!custom) return
      const current = this.deps.wanted().find(w => w.scope === want.scope)
      if (!session || session !== this.deps.sessionId?.() || !current || current.sectors === 'all' ||
        !sameSectors(current.sectors, sectors) || this.deps.homeOf(want.scope) !== null)
        throw new Error('LifeOS binding changed')
    }
    verify()
    if (known) await this.retire(known, owner)
    const botName = botNameOf(this.deps.host, this.deps.hostName(), want.scope, want.label)
    // A key of this name left live by a pass that stopped half way is retired before a new one is made.
    await this.retire({ botName }, owner)
    // The intent is kept before the mint: if LifeOS makes the key and the answer is lost, a later pass still knows its name and retires it.
    this.save({ scope: want.scope, addonId: named?.id ?? known?.addonId ?? '', botName, sectors, mintedAt: 0 })
    try {
      verify()
      const args = { name: botName, sectors, client: 'tempcode', draftOnly: true, ...(this.deps.localProof?.() ?? {}) }
      const key = custom ? await this.deps.mintCustom?.(args) : await owner.action<string>('bots:mint', args)
      if (!key) throw new Error('LifeOS did not issue a key')
      verify()
      const row = await this.deps.addons.set({
        ...(named ? { id: named.id } : {}),
        name: LIFEOS_ADDON_NAME,
        workspaceId: want.scope,
        description: want.sectors === 'all' ? 'LifeOS for chats across jobs: every sector, drafts only.' : `LifeOS, held to ${sectors.join(', ')}: reads and drafts only.`,
        spec: { transport: 'http', url: this.deps.mcpUrl, headers: ['Authorization'], auth: 'fields' },
        enabled: true
      })
      verify()
      this.deps.addons.setRole(row.id)
      await grants.set(row.id, `Bearer ${key}`)
      verify()
      this.save({ scope: want.scope, addonId: row.id, botName, sectors, mintedAt: this.deps.now?.() ?? Date.now() })
      this.log(`${botName}: minted for ${sectors.join(', ')}`)
      return row.id
    } catch (err) {
      if (this.deps.sessionId?.() === session) await this.retire({ botName }, owner).catch(() => {})
      throw err
    }
  }

  /** Revokes the live key of this name in LifeOS, if there is one. */
  private async retire(row: Pick<KeyRow, 'botName'>, owner: LifeosClient): Promise<void> {
    const bots = await owner.query<{ _id: string; name: string; revokedAt?: number }[]>('bots:list', {})
    for (const bot of bots ?? []) if (bot.name === row.botName && bot.revokedAt === undefined) await owner.mutation('bots:revoke', { id: bot._id })
  }

  /** The scope's add-on row id, if this host holds one. */
  addonOf(scope: string): string | null {
    return this.record(scope)?.addonId ?? null
  }
}
