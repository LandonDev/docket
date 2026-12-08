import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bootSharesWithIndex, relativeRequires } from './bootIsolation'

let dirs: string[] = []
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
  dirs = []
})
const out = (boot: string, index: string): string => {
  const d = mkdtempSync(join(tmpdir(), 'boot-isolation-'))
  dirs.push(d)
  mkdirSync(join(d, 'chunks'))
  writeFileSync(join(d, 'boot.js'), boot)
  writeFileSync(join(d, 'index.js'), index)
  return d
}

describe('boot.js stands alone', () => {
  it('passes a boot.js that loads only built-ins and packages', () => {
    expect(bootSharesWithIndex(out('"use strict";\nconst fs = require("node:fs");\nconst electron = require("electron");\n', 'const x = require("./chunks/a-1.js");\n'))).toBeNull()
  })

  it('fails the build of 2026-12-08: boot.js requiring codeChoice as a chunk index.js shares', () => {
    const d = out('"use strict";\nconst codeChoice = require("./chunks/codeChoice-Bx1.js");\n', 'const codeChoice = require("./chunks/codeChoice-Bx1.js");\n')
    expect(bootSharesWithIndex(d)).toBe('boot.js requires no shared chunk: out/main/boot.js requires ./chunks/codeChoice-Bx1.js')
  })

  it('fails any module boot.js and index.js both require', () => {
    expect(bootSharesWithIndex(out("const s = require('./shared.js')\n", "const s = require('./shared.js')\n"))).toBe('boot.js shares no module with index.js: both require ./shared.js')
  })

  it('reads every relative require as written', () => {
    expect(relativeRequires(`require("./a.js"); require('../b.js'); require("node:fs"); require( "./chunks/c.js" )`)).toEqual(['a.js', '../b.js', 'chunks/c.js'])
  })
})
