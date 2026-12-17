import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fileDocName } from 'work-kit/collab-server'
import { servicePaths } from '../service/config'
import { startFakeConvex, type FakeConvex } from '../service/fakeConvex'
import { startWorkService, type RunningService } from '../service/serve'
import type { ServiceConfig } from '../service/wire'

/*
 * A changed Word file's version taken into his document, on the Work service in process (a real Hocuspocus, a .tcdoc
 * on disk): the route main's `wordTheirs` calls, with blocks as the Word reader gives them.
 */

const SECRET = 't'.repeat(43)
const open: { dirs: string[]; services: RunningService[]; convex: FakeConvex[] } = { dirs: [], services: [], convex: [] }

afterEach(async () => {
  await Promise.all(open.services.splice(0).map((s) => s.stop().catch(() => {})))
  await Promise.all(open.convex.splice(0).map((c) => c.close()))
  for (const d of open.dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function post<T>(socketPath: string, path: string, body: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}` } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString() || '{}') as { error?: string }
        if ((res.statusCode ?? 500) >= 400) reject(new Error(parsed.error ?? `HTTP ${res.statusCode}`))
        else resolve(parsed as T)
      })
    })
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
}

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'word-theirs-'))
  open.dirs.push(dir)
  const convex = await startFakeConvex()
  open.convex.push(convex)
  mkdirSync(join(dir, 'data'), { recursive: true })
  const config: ServiceConfig = {
    port: 0,
    socketPath: servicePaths(join(dir, 'data')).socketPath,
    secret: SECRET,
    dataDir: join(dir, 'data', 'work-service'),
    hostedDir: join(dir, 'hosted'),
    host: 'env_box',
    lifeos: { here: true, url: convex.url },
    trusted: [],
    links: []
  }
  const service = await startWorkService(config, { jwt: async () => 'owner-jwt', log: () => {} })
  open.services.push(service)
  const path = join(dir, 'Plan.tcdoc')
  const name = fileDocName(path)
  const file = { path }
  const mine = async (...lines: string[]): Promise<void> => void (await service.collab.writeMarkdown(name, 'owner', lines.join('\n\n'), file))
  const says = async (): Promise<string[]> => (await service.collab.read(name, file)).markdown.split('\n').filter(Boolean)
  const ask = <T,>(body: Record<string, unknown>): Promise<T> => post<T>(config.socketPath, '/internal/word/theirs', { fence: { sectors: 'all' }, file: path, label: 'Before the Word file\'s changes', author: 'external:Plan.docx', ...body })
  const history = <T,>(route: string, body: Record<string, unknown> = {}): Promise<T> => post<T>(config.socketPath, `/internal/history/${route}`, { fence: { sectors: 'all' }, file: path, ...body })
  return { path, mine, says, ask, history }
}

/** Blocks as the Word reader gives them: its own ids, and none of what the editor's schema fills in. */
let n = 0
const word = (...lines: string[]): unknown[] => lines.map((text) => ({ id: `w${n++}`, type: 'paragraph', content: [{ type: 'text', text, styles: {} }] }))
type Diff = { rows: { kind: string; left?: { text: string }; right?: { text: string } }[] }
const rows = (diff: Diff): [string, string | undefined, string | undefined][] => diff.rows.map((r) => [r.kind, r.left?.text, r.right?.text])

describe('a changed Word file against his document', () => {
  it('See shows only what they changed since the file he opened, and writes nothing', async () => {
    const r = await rig()
    await r.mine('One', 'Two, with his words', 'Three')
    const got = await r.ask<{ diff: Diff; based: boolean }>({ act: 'see', base: word('One', 'Two', 'Three'), theirs: word('One', 'Two', 'Three, theirs', 'Four') })
    expect(got.based).toBe(true)
    expect(rows(got.diff)).toEqual([
      ['changed', 'Three', 'Three, theirs'],
      ['added', undefined, 'Four']
    ])
    expect(await r.says()).toEqual(['One', 'Two, with his words', 'Three'])
    // With no base their file is shown whole: his own edit reads as a change of theirs.
    const whole = await r.ask<{ diff: Diff; based: boolean }>({ act: 'see', theirs: word('One', 'Two', 'Three, theirs', 'Four') })
    expect(whole.based).toBe(false)
    expect(rows(whole.diff)).toHaveLength(3)
  })

  it('Use theirs keeps his version in History first, then the document says what the file says', async () => {
    const r = await rig()
    await r.mine('One', 'Two, with his words')
    const got = await r.ask<{ changed: number; versionId: string; rev: string }>({ act: 'use', label: "Before using the Word file's version", base: word('One', 'Two'), theirs: word('One', 'Two', 'Three') })
    expect(got.changed).toBe(2)
    expect(got.rev).toBeTruthy()
    expect(await r.says()).toEqual(['One', 'Two', 'Three'])
    const { versions } = await r.history<{ versions: { id: string; label?: string }[] }>('list')
    expect(versions.find((v) => v.id === got.versionId)?.label).toBe("Before using the Word file's version")
    // Nothing differs: no version is cut and nothing is written.
    expect(await r.ask({ act: 'use', theirs: word('One', 'Two', 'Three') })).toEqual({ changed: 0 })
    expect((await r.history<{ versions: unknown[] }>('list')).versions).toHaveLength(versions.length)
  })

  it('their changes wait as suggestions over his document, his own words untouched, and an older take is dropped', async () => {
    const r = await rig()
    await r.mine('One', 'Two, with his words', 'Three')
    const base = word('One', 'Two', 'Three')
    const first = await r.ask<{ changed: number; branchId: string }>({ act: 'suggest', base, theirs: word('One', 'Two', 'Three, theirs') })
    expect(first.changed).toBe(1)
    expect(await r.says()).toEqual(['One', 'Two, with his words', 'Three'])
    type Branches = { branches: { id: string; status: string; authors: string[]; diff: Diff }[] }
    const pending = async (): Promise<Branches['branches']> => (await r.history<Branches>('branches')).branches.filter((b) => b.status === 'pending')
    expect((await pending()).map((b) => [b.id, b.authors, rows(b.diff)])).toEqual([[first.branchId, ['external:Plan.docx'], [['changed', 'Three', 'Three, theirs']]]])
    // The file changed again before he decided: the next take replaces the first, so no change is offered twice.
    const second = await r.ask<{ branchId: string }>({ act: 'suggest', base, drop: first.branchId, theirs: word('One', 'Two', 'Three, theirs', 'Four') })
    const now = await pending()
    expect(now.map((b) => b.id)).toEqual([second.branchId])
    expect(rows(now[0]!.diff)).toEqual([
      ['changed', 'Three', 'Three, theirs'],
      ['added', undefined, 'Four']
    ])
    await r.history('decide', { branchId: second.branchId, which: 'all', accept: true })
    expect(await r.says()).toEqual(['One', 'Two, with his words', 'Three, theirs', 'Four'])
    expect(await pending()).toEqual([])
  })

  it('refuses a bot key, a fenced caller and a path that is no .tcdoc', async () => {
    const r = await rig()
    await r.mine('One')
    await expect(r.ask({ act: 'use', theirs: word('Two'), fence: { sectors: 'all', botId: 'k' } })).rejects.toThrow("the owner's to take in")
    await expect(r.ask({ act: 'use', theirs: word('Two'), fence: { sectors: ['life'] } })).rejects.toThrow("the owner's to take in")
    await expect(r.ask({ act: 'use', theirs: word('Two'), file: '/tmp/x.docx' })).rejects.toThrow('not a .tcdoc')
    expect(await r.says()).toEqual(['One'])
  })
})
