import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SkillFile } from '@shared/contract-skills'
import { SkillStore } from '../skillStore'
import { SkillMaterializer } from './materialize'

/**
 * A run of the skills materializer never holds the host's loop (docs/agents/skills.md "Off the loop"). A run writes
 * every view's generation, a skill a step, and once wrote each step's files with synchronous calls: hundreds of
 * them a skill on a host whose disk the 2026-12-07 hang shows can take milliseconds a call. Here every synchronous
 * file call costs a millisecond of the thread, and a run that writes about 18,000 files must leave no block of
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
  for (const name of ['existsSync', 'statSync', 'lstatSync', 'realpathSync', 'writeFileSync', 'renameSync', 'mkdirSync', 'chmodSync', 'utimesSync', 'unlinkSync', 'readFileSync', 'readdirSync', 'rmSync', 'rmdirSync', 'linkSync', 'copyFileSync', 'readlinkSync', 'symlinkSync'] as const) out[name] = held(real[name] as never)
  Object.assign(out.realpathSync as object, { native: held(real.realpathSync.native as never) })
  return { ...out, default: out }
})

const SKILLS = 200
const FILES = 30
let tmp = ''

beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'tc-materialize-loop-')))
})
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

describe('a materializer run', () => {
  it('leaves the loop no block of 100 ms writing 18,000 files on a slow disk', async () => {
    const store = new SkillStore(new DatabaseSync(':memory:'), () => 1_000_000)
    for (let s = 0; s < SKILLS; s++) {
      const name = `skill-${s}`
      const files: SkillFile[] = [{ path: 'SKILL.md', text: `---\nname: ${name}\ndescription: Use ${name}.\n---\nbody` }]
      for (let f = 1; f < FILES; f++) files.push({ path: `refs/note-${f}.md`, text: `# ${name} ${f}\n` })
      store.set({ name, workspaceId: null, harnesses: 'all', files }, { kind: 'person' })
    }
    const m = new SkillMaterializer({
      root: join(tmp, 'harness'),
      skills: store,
      workspaces: () => [],
      platform: 'linux',
      home: '/home/me',
      textMap: () => ({ roots: {}, prefixes: {} }),
      pressure: async () => 0,
      log: () => undefined
    })
    let longest = 0
    let last = performance.now()
    const beat = setInterval(() => {
      const now = performance.now()
      longest = Math.max(longest, now - last)
      last = now
    }, 5)
    slow.on = true
    slow.calls = 0
    try {
      m.start()
      expect(await m.whenSettled(240_000)).toBe(true)
    } finally {
      slow.on = false
      clearInterval(beat)
      // The block still under way when the work ends has had no beat after it: counted here.
      longest = Math.max(longest, performance.now() - last)
      m.close()
    }
    // every provider's view holds every skill
    for (const provider of ['claude', 'codex', 'muse']) expect(readdirSync(join(tmp, 'harness', provider, 'global', 'skills'))).toHaveLength(SKILLS)
    expect(longest).toBeLessThan(100)
  }, 300_000)

  it('waits while the disk or memory is under pressure', async () => {
    const store = new SkillStore(new DatabaseSync(':memory:'), () => 1_000_000)
    store.set({ name: 'one', workspaceId: null, harnesses: 'all', files: [{ path: 'SKILL.md', text: '---\nname: one\ndescription: Use one.\n---\n' }] }, { kind: 'person' })
    const logs: string[] = []
    let pressure = 80
    const m = new SkillMaterializer({ root: join(tmp, 'calm'), skills: store, workspaces: () => [], platform: 'linux', home: '/home/me', textMap: () => ({ roots: {}, prefixes: {} }), pressure: async () => pressure, log: (l) => logs.push(l) })
    m.start()
    await new Promise((r) => setTimeout(r, 200))
    expect(logs).toContain('waiting: the disk or memory is under pressure (80%)')
    expect(readdirSync(tmp)).not.toContain('calm-built')
    // Nothing is built while it waits; once the pressure is down, the next look builds.
    expect(await m.whenSettled(100)).toBe(false)
    pressure = 10
    expect(await m.whenSettled(30_000)).toBe(true)
    m.close()
  }, 60_000)
})
