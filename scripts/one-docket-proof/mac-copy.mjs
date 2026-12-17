import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, realpathSync, statSync, statfsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { read, save, space } from './data.mjs'

export const scratchName = 'temp-code-od-proof'
export const stateDir = '.od-proof'
const exists = (path) => lstatSync(path, { throwIfNoEntry: false })
const files = ['Preferences', 'launch-snapshot.json', 'window-state.json']
const levelFile = /^(?:CURRENT|MANIFEST-\d+|\d+\.(?:ldb|sst|log))$/
const allowed = new Set([...files, 'Local Storage', 'docket.db', 'environment.json', stateDir])

// The old and new names can point at the same folder during the rename.
export function sourceOf(support) {
  const names = ['temp-code', 'Docket'].map((name) => join(support, name))
  for (const candidate of names) {
    if (!statSync(candidate, { throwIfNoEntry: false })?.isDirectory()) continue
    const dir = realpathSync(candidate)
    if (!names.includes(dir)) throw Error('Unexpected installed profile path')
    const hot = ['docket.db', 'temp-code.db'].find((name) => exists(join(dir, name))?.isFile())
    if (!hot) continue
    const sourceId = read(join(dir, 'environment.json')).id
    if (!/^env_[A-Za-z0-9_-]{22}$/.test(sourceId)) throw Error('Missing installed identity')
    return { dir, hot, sourceId }
  }
  throw Error('No installed database found')
}

export function vacuum(source, to) {
  if (!exists(source)?.isFile() || exists(to)) throw Error('Expected a fresh database destination')
  const db = new DatabaseSync(source, { readOnly: true })
  try {
    db.prepare('VACUUM main INTO ?').run(to)
  } finally {
    db.close()
  }
}

function regular(path) {
  const entry = exists(path)
  if (!entry?.isFile() || entry.nlink !== 1) throw Error('Expected a private profile file')
}

export function verifyEntries(dir) {
  const entries = readdirSync(dir)
  for (const name of entries) {
    const path = join(dir, name)
    if (!allowed.has(name)) throw Error('Unexpected top-level proof entry: ' + name)
    if (name === stateDir || name === 'Local Storage') {
      if (!exists(path)?.isDirectory()) throw Error('Unexpected profile link')
    } else regular(path)
  }
  const state = join(dir, stateDir)
  for (const name of readdirSync(state)) {
    const path = join(state, name)
    if (['home', 'aliax', 'work'].includes(name)) {
      if (!exists(path)?.isDirectory() || readdirSync(path).length)
        throw Error('Unexpected scratch data before launch')
    } else if (['run.json', 'ssh.log'].includes(name)) regular(path)
    else throw Error('Unexpected scratch state before launch')
  }
  const local = join(dir, 'Local Storage')
  if (!exists(local)) return entries
  const level = join(local, 'leveldb')
  if (!exists(level)?.isDirectory() || readdirSync(local).some((name) => name !== 'leveldb'))
    throw Error('Unexpected Local Storage path')
  for (const name of readdirSync(level)) {
    if (!levelFile.test(name)) throw Error('Unexpected LevelDB file')
    regular(join(level, name))
  }
  return entries
}

function cloneFile(from, to) {
  execFileSync('/bin/cp', ['-c', from, to])
}

export function copyProfile(support, clone = cloneFile, disk = statfsSync) {
  const source = sourceOf(support)
  const dir = join(support, scratchName)
  const hot = join(source.dir, source.hot)
  const fs = disk(support)
  const available = fs.bavail * fs.bsize
  const hotSize = statSync(hot).size
  const walSize = exists(hot + '-wal')?.size ?? 0
  space(available, hotSize, walSize, support)
  mkdirSync(dir, { mode: 0o700 }) // Refuse an installed alias or an existing run.
  const state = join(dir, stateDir)
  mkdirSync(state, { mode: 0o700 })
  const run = {
    sourceId: source.sourceId,
    disk: { available, hotSize, walSize },
    macId: 'env_' + randomBytes(16).toString('base64url'),
    marker: randomBytes(12).toString('hex')
  }
  save(state + '/run.json', run)
  save(dir + '/environment.json', { id: run.macId, createdAt: Date.now() })
  vacuum(hot, dir + '/docket.db')
  for (const name of files) {
    const from = join(source.dir, name)
    if (exists(from)?.isFile()) clone(from, join(dir, name))
  }
  const local = join(source.dir, 'Local Storage')
  const level = join(local, 'leveldb')
  if (exists(local)?.isDirectory() && exists(level)?.isDirectory()) {
    const dest = join(dir, 'Local Storage', 'leveldb')
    mkdirSync(dest, { recursive: true, mode: 0o700 })
    for (const name of readdirSync(level)) {
      const from = join(level, name)
      if (levelFile.test(name) && exists(from)?.isFile()) clone(from, join(dest, name))
    }
  }
  verifyEntries(dir)
  if (sourceOf(support).sourceId !== run.sourceId)
    throw Error('Installed identity changed during copy')
  return run
}
