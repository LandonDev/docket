import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COMPILE_CACHE_MAX_AGE_MS, pruneCompileCache } from './compileCachePrune'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function file(path: string, ageMs: number, now: number): void {
  writeFileSync(path, 'x')
  const t = (now - ageMs) / 1000
  utimesSync(path, t, t)
}

describe('pruneCompileCache', () => {
  it('drops old entries and the folders they leave empty, keeps fresh ones and the root', () => {
    const root = mkdtempSync(join(tmpdir(), 'cc-prune-'))
    dirs.push(root)
    const now = Date.now()
    mkdirSync(join(root, 'v1'))
    mkdirSync(join(root, 'v2'))
    file(join(root, 'v1', 'old-a'), COMPILE_CACHE_MAX_AGE_MS + 60_000, now)
    file(join(root, 'v1', 'old-b'), COMPILE_CACHE_MAX_AGE_MS + 60_000, now)
    file(join(root, 'v2', 'old'), COMPILE_CACHE_MAX_AGE_MS + 60_000, now)
    file(join(root, 'v2', 'fresh'), 60_000, now)
    expect(pruneCompileCache(root, now)).toBe(3)
    expect(existsSync(join(root, 'v1'))).toBe(false)
    expect(existsSync(join(root, 'v2', 'fresh'))).toBe(true)
    expect(existsSync(join(root, 'v2', 'old'))).toBe(false)
    expect(existsSync(root)).toBe(true)
  })

  it('answers 0 for a folder that is not there', () => {
    expect(pruneCompileCache(join(tmpdir(), 'cc-prune-missing-' + process.pid))).toBe(0)
  })
})
