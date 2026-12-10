import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ENVIRONMENT_FILE, ENVIRONMENT_ID, loadEnvironment, loadEnvironmentId, takeIdentity } from './environment'

let dirs: string[] = []
const scratch = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'tc-env-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})

describe('loadEnvironmentId', () => {
  it('creates a well-formed id and rereads the same one', () => {
    const dir = scratch()
    const id = loadEnvironmentId(dir)
    expect(id).toMatch(ENVIRONMENT_ID)
    expect(loadEnvironmentId(dir)).toBe(id)
    const record = JSON.parse(readFileSync(join(dir, ENVIRONMENT_FILE), 'utf8'))
    expect(record.id).toBe(id)
    expect(typeof record.createdAt).toBe('number')
    expect(readdirSync(dir)).toEqual([ENVIRONMENT_FILE]) // no temp file left behind
  })
  it('creates the directory when missing', () => {
    const dir = join(scratch(), 'nested', 'userData')
    expect(loadEnvironmentId(dir)).toMatch(ENVIRONMENT_ID)
  })
  it('replaces a corrupt file instead of failing', () => {
    const dir = scratch()
    writeFileSync(join(dir, ENVIRONMENT_FILE), '{nope')
    expect(loadEnvironmentId(dir)).toMatch(ENVIRONMENT_ID)
  })
  it('concurrent creators agree on one id', async () => {
    const dir = scratch()
    // Ten processes racing for the same file: every one must come back
    // with the id that landed on disk.
    const script = `process.stdout.write(require(${JSON.stringify(join(__dirname, '.out-environment.cjs'))}).loadEnvironmentId(process.argv[1]))`
    const { buildSync } = await import('esbuild')
    buildSync({
      entryPoints: [join(__dirname, 'environment.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: join(__dirname, '.out-environment.cjs'),
      logLevel: 'silent'
    })
    const { execFile } = await import('node:child_process')
    try {
      const ids = await Promise.all(
        Array.from({ length: 10 }, () =>
          new Promise<string>((resolve, reject) =>
            execFile(process.execPath, ['-e', script, dir], (err, out) => (err ? reject(err) : resolve(out)))
          )
        )
      )
      expect(new Set(ids).size).toBe(1)
      expect(ids[0]).toBe(loadEnvironmentId(dir))
    } finally {
      rmSync(join(__dirname, '.out-environment.cjs'), { force: true })
    }
  })
})

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const record = (dir: string): Record<string, unknown> => JSON.parse(readFileSync(join(dir, ENVIRONMENT_FILE), 'utf8'))

describe('loadEnvironment', () => {
  it('writes the stamp into a record that has none, and says it', () => {
    const dir = scratch()
    const id = loadEnvironmentId(dir)
    const createdAt = record(dir).createdAt
    expect(loadEnvironment(dir, { stamp: A, model: 'Mac17,11' })).toEqual({ id, said: { hardware: A, model: 'Mac17,11' }, copied: false })
    expect(record(dir)).toEqual({ id, createdAt, hardware: A, model: 'Mac17,11' })
    expect(readdirSync(dir)).toEqual([ENVIRONMENT_FILE])
    // The same machine again: nothing moves.
    expect(loadEnvironment(dir, { stamp: A, model: 'Mac17,11' })).toEqual({ id, said: { hardware: A, model: 'Mac17,11' }, copied: false })
  })
  it('a fresh install is stamped at its first launch', () => {
    const dir = scratch()
    const env = loadEnvironment(dir, { stamp: A, model: null })
    expect(env.said).toEqual({ hardware: A })
    expect(record(dir).hardware).toBe(A)
    expect(record(dir).id).toBe(env.id)
  })
  it('on another machine says the machine it runs on and leaves the record alone', () => {
    const dir = scratch()
    loadEnvironment(dir, { stamp: A, model: 'Mac16,5' })
    const before = readFileSync(join(dir, ENVIRONMENT_FILE), 'utf8')
    const env = loadEnvironment(dir, { stamp: B, model: 'Mac17,11' })
    expect(env.said).toEqual({ hardware: B, model: 'Mac17,11' })
    expect(env.copied).toBe(true)
    expect(readFileSync(join(dir, ENVIRONMENT_FILE), 'utf8')).toBe(before)
  })
  it('with no read says the kept stamp as unverified, and nothing where none is kept', () => {
    const dir = scratch()
    const id = loadEnvironmentId(dir)
    expect(loadEnvironment(dir, { stamp: null, model: null })).toEqual({ id, said: null, copied: false })
    expect(loadEnvironment(dir)).toEqual({ id, said: null, copied: false })
    expect(record(dir).hardware).toBeUndefined()
    loadEnvironment(dir, { stamp: A, model: 'Mac17,11' })
    expect(loadEnvironment(dir, { stamp: null, model: null })).toEqual({ id, said: { hardware: A, hardwareUnverified: true, model: 'Mac17,11' }, copied: false })
  })
  it('reads past a stamp that is not one', () => {
    const dir = scratch()
    const id = loadEnvironmentId(dir)
    writeFileSync(join(dir, ENVIRONMENT_FILE), JSON.stringify({ id, createdAt: 1, hardware: 'nope' }))
    expect(loadEnvironment(dir, { stamp: null, model: null }).said).toBeNull()
    expect(loadEnvironment(dir, { stamp: A, model: null })).toEqual({ id, said: { hardware: A }, copied: false })
    expect(record(dir).hardware).toBe(A)
  })
})

describe('takeIdentity', () => {
  it('makes a copied record this machine’s, keeping its id, and only when he says so', () => {
    const dir = scratch()
    const id = loadEnvironmentId(dir)
    loadEnvironment(dir, { stamp: A, model: 'Mac16,5' })
    expect(loadEnvironment(dir, { stamp: B, model: 'Mac17,11' }).copied).toBe(true)
    expect(takeIdentity(dir, { stamp: B, model: 'Mac17,11' })).toEqual({ was: A, now: B })
    expect(record(dir)).toMatchObject({ id, hardware: B, model: 'Mac17,11' })
    expect(loadEnvironment(dir, { stamp: B, model: 'Mac17,11' }).copied).toBe(false)
  })
  it('changes nothing with no read, or when the stamp is already this machine’s', () => {
    const dir = scratch()
    loadEnvironment(dir, { stamp: A, model: null })
    expect(takeIdentity(dir, { stamp: null, model: null })).toBeNull()
    expect(takeIdentity(dir, { stamp: A, model: null })).toBeNull()
    expect(record(dir).hardware).toBe(A)
  })
})
