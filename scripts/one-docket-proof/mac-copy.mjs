import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, realpathSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { read, save } from './data.mjs'

export const scratchName = 'temp-code-od-proof'
export const stateDir = '.od-proof'
const exists = (path) => lstatSync(path, { throwIfNoEntry: false })
const databases = ['docket.db', 'docket-cold.db', 'temp-code.db', 'temp-code-cold.db']

// The old and new names can point at the same folder during the rename.
export function sourceOf(support) {
  const names = ['temp-code', 'Docket'].map((name) => join(support, name))
  for (const candidate of names) {
    if (!statSync(candidate, { throwIfNoEntry: false })?.isDirectory()) continue
    const dir = realpathSync(candidate)
    if (!names.includes(dir)) throw Error('Unexpected installed profile path')
    const hot = ['docket.db', 'temp-code.db'].find((name) => exists(join(dir, name))?.isFile())
    if (!hot) continue
    const cold = hot.replace('.db', '-cold.db')
    const sourceId = read(join(dir, 'environment.json')).id
    if (!/^env_[A-Za-z0-9_-]{22}$/.test(sourceId)) throw Error('Missing installed identity')
    return { dir, hot, cold, sourceId }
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

export function skipEntry(name) {
  return (
    databases.some((db) => name === db || name.startsWith(db + '-')) ||
    name.startsWith('Singleton') ||
    [
      stateDir,
      'environment.json',
      'copy-choice.json',
      'start-fresh.json',
      'server.json',
      'DevToolsActivePort',
      'LOCK'
    ].includes(name)
  )
}

// cp -P leaves symlinks alone. Remove them from the clone before Electron
// can follow one back into the installed profile.
function removeLinks(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isSymbolicLink()) unlinkSync(path)
    else if (entry.isDirectory()) removeLinks(path)
  }
}

export function copyProfile(
  support,
  clone = (from, to) => execFileSync('/bin/cp', ['-c', '-R', '-P', from, to])
) {
  const source = sourceOf(support)
  const dir = join(support, scratchName)
  mkdirSync(dir, { mode: 0o700 }) // Refuse an installed alias or an existing run.
  const state = join(dir, stateDir)
  mkdirSync(state, { mode: 0o700 })
  const run = {
    sourceId: source.sourceId,
    macId: 'env_' + randomBytes(16).toString('base64url'),
    marker: randomBytes(12).toString('hex')
  }
  save(state + '/run.json', run)
  save(dir + '/environment.json', { id: run.macId, createdAt: Date.now() })
  vacuum(join(source.dir, source.hot), dir + '/docket.db')
  if (exists(join(source.dir, source.cold)))
    vacuum(join(source.dir, source.cold), dir + '/docket-cold.db')
  for (const entry of readdirSync(source.dir, { withFileTypes: true })) {
    if (skipEntry(entry.name) || !(entry.isFile() || entry.isDirectory())) continue
    const to = join(dir, entry.name)
    clone(join(source.dir, entry.name), to)
    if (lstatSync(to).isSymbolicLink()) throw Error('Top-level entry changed during clone')
    if (entry.isDirectory()) removeLinks(to)
  }
  if (sourceOf(support).sourceId !== run.sourceId)
    throw Error('Installed identity changed during copy')
  return run
}
