import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ServerFrame } from '@shared/contract'
import { packCode } from '../../../scripts/lib/codePack'
import { BASE_FILE, CODE_DIR, pickCode, readState, type CodeBase } from '../codeChoice'
import { CodeOffers } from './codeOffer'
import { CodeUpdates } from './codeUpdates'
import type { LinkRequest } from './remote/peerCalls'

/**
 * Staging a code-only update never holds the Mac's loop (docs/agents/code-only-updates.md "Off the loop"). A pack
 * is a whole out/ of thousands of files, and staging one walked it, opened its modes, hashed every file against the
 * manifest and swept the old trees, each with synchronous calls on the main thread of the app he works in. Here
 * every synchronous file call costs a millisecond of the thread, and staging 5,000 files must leave no block of
 * 100 ms.
 */

const slow = { on: false, calls: 0 }
vi.mock('node:fs', async (orig) => {
  const real = (await orig()) as typeof import('node:fs')
  const held = <F extends (...args: never[]) => unknown>(fn: F): F =>
    ((...args: never[]) => {
      if (slow.on) {
        slow.calls++
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1)
      }
      return fn(...args)
    }) as F
  const out: Record<string, unknown> = { ...real }
  for (const name of ['existsSync', 'statSync', 'lstatSync', 'realpathSync', 'writeFileSync', 'renameSync', 'mkdirSync', 'chmodSync', 'unlinkSync', 'readFileSync', 'readdirSync', 'rmSync', 'appendFileSync', 'openSync', 'writeSync', 'fsyncSync', 'closeSync', 'symlinkSync', 'readlinkSync'] as const) out[name] = held(real[name] as never)
  return { ...out, default: out }
})

const BASE: CodeBase = { electron: '39.8.10', lock: 'l'.repeat(64), beside: 'b'.repeat(64), native: 'n'.repeat(64), boot: 'o'.repeat(64) }
const A = 'a'.repeat(40)
const FILES = 5_000
let root = ''

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-code-loop-'))
}, 60_000)
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('staging a code-only update', () => {

  it(`leaves the loop no block of 100 ms over ${FILES} files on a slow disk`, async () => {
    const bundle = join(root, 'bundle')
    const userData = join(root, 'userData')
    const source = join(root, 'source')
    mkdirSync(join(bundle, 'out', 'main'), { recursive: true })
    mkdirSync(join(bundle, 'node_modules'), { recursive: true })
    writeFileSync(join(bundle, 'package.json'), JSON.stringify({ version: '1.0.10' }))
    writeFileSync(join(bundle, 'out', BASE_FILE), JSON.stringify({ v: 1, ...BASE }))
    mkdirSync(userData, { recursive: true })
    const out = join(source, 'out')
    for (const dir of ['main/chunks', 'preload', 'renderer']) mkdirSync(join(out, dir), { recursive: true })
    writeFileSync(join(out, 'main/index.js'), '// big\n')
    writeFileSync(join(out, 'main/boot.js'), '// boot\n')
    writeFileSync(join(out, 'main/gateway.js'), '// gateway\n')
    writeFileSync(join(out, 'preload/index.js'), '// preload\n')
    writeFileSync(join(out, 'renderer/index.html'), '<html></html>')
    for (let i = 0; i < FILES; i++) writeFileSync(join(out, 'main/chunks', `c${i}.js`), `// chunk ${i}\n`)
    writeFileSync(join(out, BASE_FILE), JSON.stringify({ v: 1, ...BASE }))
    const { dir } = packCode({ root: source, commit: A, release: 11, subject: 'Big', to: join(root, 'packs'), trustOut: true })
    const frames: ServerFrame[] = []
    const hostSettings = new Map<string, string>()
    const offers = new CodeOffers({ environmentId: 'box', notify: (f) => frames.push(f), getSetting: (k) => hostSettings.get(k) ?? null, setSetting: (k, v) => void hostSettings.set(k, v) })
    offers.announce(dir)
    // The host's answers are the box's work, not the Mac's: read at full speed.
    const hostSide = <T>(read: () => T): T => {
      const was = slow.on
      slow.on = false
      try {
        return read()
      } finally {
        slow.on = was
      }
    }
    const request: LinkRequest = async (method, params) => {
      const p = params as { commit: string; offset: number; length: number; packSha256?: string }
      if (method === 'code.latest') return hostSide(() => offers.latest())
      if (method === 'code.chunk') return hostSide(() => offers.chunk(p.commit, p.offset, p.length, p.packSha256))
      throw new Error(`unknown method ${method}`)
    }
    const boot = pickCode({ packaged: true, platform: 'darwin', bundleRoot: bundle, userData, pid: 100, alive: () => false }).boot
    const settings = new Map<string, string>()
    const updates = new CodeUpdates({ boot, getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void settings.set(k, v), adminHosts: () => [{ id: 'env-box', name: 'The box' }], link: () => request, secure: () => true })
    updates.start()
    let longest = 0
    let last = performance.now()
    const beat = setInterval(() => {
      const now = performance.now()
      longest = Math.max(longest, now - last)
      last = now
    }, 5)
    slow.on = true
    try {
      updates.onPeerPush('env-box', frames[0] as never)
      await updates.idle()
    } finally {
      slow.on = false
      clearInterval(beat)
      // The block still under way when the work ends has had no beat after it: counted here.
      longest = Math.max(longest, performance.now() - last)
    }
    expect(readState(join(userData, CODE_DIR)).current).toEqual({ commit: A, state: 'staged' })
    expect(longest).toBeLessThan(100)
  }, 300_000)
})
