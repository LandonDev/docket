import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SERVICE_DIR_ENV, SERVICE_FILE, SERVICE_FLAG } from '@shared/servers/service'
import { SERVICE_TREE_ENV } from './server/servers/launch'

vi.mock('electron', () => ({ app: {} }))
const { DIR_ENV, FILE, FLAG, serviceFile, TREE_ENV } = await import('./serversBoot')

const COMMIT = 'a'.repeat(40)
const BASE = { electron: 'e', lock: 'l', beside: 'b', native: 'n', boot: 'o' }
let root: string
const put = (path: string, text: string): void => {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), text)
}
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
const manifest = (o: Record<string, unknown> = {}): string =>
  JSON.stringify({ v: 1, commit: COMMIT, release: 11, subject: 's', builtAt: 1, base: BASE, tar: { bytes: 1, sha256: sha('t') }, entries: { 'main/index.js': sha('index'), [FILE]: sha('staged') }, ...o })

describe("Docket's program as its Servers service", () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dsb-'))
    put('app/package.json', JSON.stringify({ version: '1.0.10' }))
    put('app/out/code-base.json', JSON.stringify(BASE))
    put(`data/code/${COMMIT}/out/main/index.js`, 'index')
    put(`data/code/${COMMIT}/out/${FILE}`, 'staged')
    put(`data/code/${COMMIT}/code-manifest.json`, manifest())
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const file = (tree?: string): string => serviceFile({ bundleRoot: join(root, 'app'), dir: join(root, 'data', 'servers'), tree })
  const bundle = (): string => join(root, 'app', 'out', FILE)

  it('answers to the names its host starts it by', () => {
    expect([FLAG, DIR_ENV, FILE, TREE_ENV]).toEqual([SERVICE_FLAG, SERVICE_DIR_ENV, SERVICE_FILE, SERVICE_TREE_ENV])
  })

  it('runs the staged tree Docket runs, and no file a command line could choose', () => {
    expect(file()).toBe(bundle())
    expect(file(COMMIT)).toBe(join(root, 'data', 'code', COMMIT, 'out', FILE))
    for (const bad of ['../../evil', '/tmp/evil', 'b'.repeat(40)]) expect(file(bad)).toBe(bundle())
    put(`data/code/${COMMIT}/out/${FILE}`, 'changed since')
    expect(file(COMMIT)).toBe(bundle())
    put(`data/code/${COMMIT}/out/${FILE}`, 'staged')
    for (const o of [{ release: 9 }, { base: { ...BASE, electron: 'other' } }, { entries: { 'main/index.js': sha('index') } }]) {
      put(`data/code/${COMMIT}/code-manifest.json`, manifest(o))
      expect(file(COMMIT)).toBe(bundle())
    }
  })
})
