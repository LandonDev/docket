import { randomBytes } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HARDWARE_STAMP, type HardwareRead, type HardwareSaid } from '../../../shared/hardware'

/**
 * A server's stable identity: `env_<22 base64url chars>`, kept in
 * `<userData>/environment.json` rather than SQLite on purpose. Dev
 * instances run on copies of the prod database, and a copy must not
 * inherit prod's identity; a project and its threads belong to one
 * environment, and clients check the id before trusting a route.
 */
export const ENVIRONMENT_FILE = 'environment.json'

export interface EnvironmentRecord {
  id: string
  createdAt: number
  /** The stamp of the machine this record was first read on (src/main/hardwareId.ts): written once, when absent. */
  hardware?: string
  /** That machine's model, for words. */
  model?: string
}

/** The id with what this install says of its machine. */
export interface Environment {
  id: string
  /** What peer.register carries: the fresh read; with none, the kept stamp marked unverified; null with neither. */
  said: HardwareSaid | null
  /** The record holds another machine's stamp: this data was made on another computer. The record is left as it is. */
  copied: boolean
}

export const ENVIRONMENT_ID = /^env_[A-Za-z0-9_-]{22}$/

export function newEnvironmentId(): string {
  return `env_${randomBytes(16).toString('base64url')}`
}

function readRecord(path: string): EnvironmentRecord | null {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<EnvironmentRecord>
    if (typeof parsed.id === 'string' && ENVIRONMENT_ID.test(parsed.id))
      return {
        id: parsed.id,
        createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : 0,
        ...(typeof parsed.hardware === 'string' && HARDWARE_STAMP.test(parsed.hardware) ? { hardware: parsed.hardware } : {}),
        ...(typeof parsed.model === 'string' && parsed.model ? { model: parsed.model } : {})
      }
  } catch {
    /* absent or unreadable */
  }
  return null
}

/**
 * Read the id, or create one atomically: the record is written to a temp
 * file and hard-linked into place, which fails when the file already
 * exists, so two creators racing agree on the first one's id and a reader
 * never sees a half-written file.
 */
export function loadEnvironmentId(userData: string): string {
  return loadRecord(userData).id
}

function loadRecord(userData: string): EnvironmentRecord {
  const path = join(userData, ENVIRONMENT_FILE)
  const existing = readRecord(path)
  if (existing) return existing
  mkdirSync(userData, { recursive: true })
  const record: EnvironmentRecord = { id: newEnvironmentId(), createdAt: Date.now() }
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
  try {
    linkSync(tmp, path)
  } catch {
    /* another process won the race; its record is read below */
  } finally {
    try {
      unlinkSync(tmp)
    } catch {
      /* already gone */
    }
  }
  return readRecord(path) ?? record
}

/**
 * The id and this machine's stamp (docs/agents/several-computers.md "The hardware stamp"). A record with no stamp
 * takes the one just read; a record that holds another machine's is a copy and is never rewritten here, so the
 * choice of what a copy becomes stays the person's. What is said to a peer is always the machine the app runs on:
 * the fresh read, or the kept stamp marked unverified when the read failed.
 */
export function loadEnvironment(userData: string, read: HardwareRead | null = null): Environment {
  const record = loadRecord(userData)
  const model = read?.model ?? undefined
  if (!read?.stamp) {
    const said: HardwareSaid | null = record.hardware
      ? { hardware: record.hardware, hardwareUnverified: true, ...(model ?? record.model ? { model: model ?? record.model } : {}) }
      : null
    return { id: record.id, said, copied: false }
  }
  if (!record.hardware) keepStamp(join(userData, ENVIRONMENT_FILE), { ...record, hardware: read.stamp, ...(model ? { model } : {}) })
  return {
    id: record.id,
    said: { hardware: read.stamp, ...(model ? { model } : {}) },
    copied: !!record.hardware && record.hardware !== read.stamp
  }
}

/**
 * Make this data this machine's: the record takes the stamp just read, in place of another machine's. Only on his say
 * (a replace he allowed, src/main/copyChoice.ts; `tc-local identity.own` on a headless host). Answers the stamp it
 * held before, or null when there was nothing to change (no read, or the stamp is already this machine's).
 */
export function takeIdentity(userData: string, read: HardwareRead | null): { was: string | null; now: string } | null {
  if (!read?.stamp) return null
  const record = loadRecord(userData)
  if (record.hardware === read.stamp) return null
  keepStamp(join(userData, ENVIRONMENT_FILE), { ...record, hardware: read.stamp, ...(read.model ? { model: read.model } : {}) })
  return { was: record.hardware ?? null, now: read.stamp }
}

/** Write the stamp into a record that had none: whole, through a temp file, so a reader never sees half of it. */
function keepStamp(path: string, record: EnvironmentRecord): void {
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
    renameSync(tmp, path)
  } catch {
    // A folder that cannot be written keeps its record; the stamp is read again at the next launch.
    try {
      unlinkSync(tmp)
    } catch {
      /* never written */
    }
  }
}
