import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mainFiles, warmCodeCache, type WarmChild } from './codeWarm'

let out: string
beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'tc-code-warm-'))
  mkdirSync(join(out, 'main', 'chunks'), { recursive: true })
  writeFileSync(join(out, 'main', 'index.js'), '')
  writeFileSync(join(out, 'main', 'chunks', 'a.js'), '')
  writeFileSync(join(out, 'main', 'index.js.map'), '')
})
afterEach(() => rmSync(out, { recursive: true, force: true }))

function fakeChild() {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), killed: false, kill: () => (child.killed = true) })
  return child
}

describe('warming a staged tree', () => {
  it("compiles the tree's main bundle into this launch's cache, in a child, and says how it went", () => {
    const lines: string[] = []
    const child = fakeChild()
    let asked: { script: string; args: string[] } | null = null
    const started = warmCodeCache(out, { cacheDir: '/cache', log: (l) => lines.push(l), fork: (script, args) => ((asked = { script, args }), child as unknown as WarmChild) })
    expect(started).toBe(true)
    expect(asked!.args).toEqual(['/cache', ...mainFiles(out)])
    expect(mainFiles(out).sort()).toEqual([join(out, 'main', 'chunks', 'a.js'), join(out, 'main', 'index.js')])
    // The script throws at a module's first require, so no body runs past it.
    expect(readFileSync(asked!.script, 'utf8')).toContain('m.require = () => { throw STOP }')
    child.stdout.write('2')
    child.emit('exit', 0)
    expect(lines[0]).toMatch(/^compile cache warmed: 2 of 2 files in \d+ ms$/)
  })

  it('starts nothing where this launch has no cache, or the tree has no main bundle, and never throws', () => {
    const fork = () => { throw new Error('no child') }
    expect(warmCodeCache(out, { cacheDir: null, fork })).toBe(false)
    expect(warmCodeCache(join(out, 'nowhere'), { cacheDir: '/cache', fork })).toBe(false)
    const lines: string[] = []
    expect(warmCodeCache(out, { cacheDir: '/cache', fork, log: (l) => lines.push(l) })).toBe(false)
    expect(lines).toEqual(['compile cache not warmed: no child'])
  })
})
