import { existsSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ClientRequest } from '@shared/contract'
import type { MacBridgePolicy } from '@shared/contract-macbridge'
import type { WorkToolResult } from '@shared/work'
import type { Caller, ToolCtx, WorkCtx } from '../modules'
import { office } from '../office'
import { copyOffOf, librariesOf, setRoots } from '../office/files/library'
import { servePeerWork } from '../peer'
import { files } from '.'
import { setThreadsMayWrite } from './policy'
import { makeRig, WS, type Rig } from './testkit'
import { filesTools } from './tools'

/**
 * A thread on the box reading and copying out of a place on another computer of his (docs/agents/work-files.md
 * "Reading a file on another computer", "Copying out"): two rigs, the box (the workspace and its thread) and the Mac
 * (a library and a folder he added), the box's calls run on the Mac through its real gate (`servePeerWork`: its bridge
 * policy for the box, each verb's capability).
 */

const BOX = 'env_box'
const MAC = 'env_mac'
let box: Rig
let mac: Rig
let policy: MacBridgePolicy
let pushes: unknown[]

function boxCtx(): WorkCtx {
  return Object.assign({ ...box.ctx } as WorkCtx & Record<string, unknown>, {
    results: { add: () => {} },
    held: { create: () => ({ n: 1, summary: 'held', ref: { id: 'h1' } }), onDecided: () => () => {} },
    peer(host: string) {
      return {
        call: async (module: string, verb: string, args: unknown) => {
          if (host !== MAC) throw new Error(`${host} is out of reach`)
          return servePeerWork({ ctx: mac.ctx, modules: [office, files], policyOf: () => policy }, BOX, { kind: 'call', module, verb, args })
        }
      }
    }
  })
}
async function call(name: string, args: Record<string, unknown>): Promise<WorkToolResult & { text: string }> {
  const tool = filesTools.find((t) => t.name === name)!
  const ctx = boxCtx()
  const got = await tool.run(tool.input.parse(args), Object.assign(Object.create(null), ctx, { scope: { ...ctx.scopeOf('t1')! }, sessionId: 't1', signal: new AbortController().signal }) as ToolCtx)
  return { ...got, text: got.content.map((c) => ('text' in c ? c.text : '')).join('\n') }
}
const window: Caller = { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }
const ask = (rig: Rig, by: Caller, method: string, params: unknown) => office.handle!({ id: 'w', method, params } as unknown as ClientRequest, rig.ctx, by)

beforeEach(() => {
  box = makeRig({ host: BOX })
  mac = makeRig({ host: MAC })
  for (const rig of [box, mac]) office.ensure!(rig.db)
  setThreadsMayWrite(true)
  box.settings.set(WS, { mayUseDesktop: [MAC] })
  policy = 'read'
  pushes = []
  mac.ctx.push = ((p: unknown) => void pushes.push(p)) as WorkCtx['push']
  writeFileSync(join(mac.team, 'General', 'Budget 2027.xlsx'), Buffer.alloc(30_000, 7))
})
afterEach(() => {
  setThreadsMayWrite(false)
  box.close()
  mac.close()
})

describe("a thread reads a file on another computer", () => {
  it('opens a copy beside the thread at the far host\'s Read, with no switch of his, a snapshot of the same bytes', async () => {
    const got = await call('files_open', { place: 'General', host: MAC, path: 'Budget 2027.xlsx' })
    expect(got.isError).toBeFalsy()
    expect(got.text).toMatch(/^Opened Budget 2027\.xlsx \(.+\) beside this thread, from a copy of the file on .+: read it with the tools for its kind\. The copy does not save back\.$/)
    const item = box.canvas.get((got.structuredContent as { item: { id: string } }).item.id)!
    const path = (item.source as { path: string }).path
    expect(path.startsWith(box.dataDir)).toBe(true)
    expect(readFileSync(path)).toEqual(readFileSync(join(mac.team, 'General', 'Budget 2027.xlsx')))
  })

  it("is refused in words when the far computer's bridge is off for the box: its places say why, and nothing is read", async () => {
    policy = 'off'
    const places = await call('files_places', {})
    expect(places.text).toMatch(/bridge is off for that host/)
    const got = await call('files_open', { place: 'General', host: MAC, path: 'Budget 2027.xlsx' }).catch((err: Error) => ({ isError: true, text: err.message }))
    expect(got.isError).toBe(true)
    expect(box.canvas.list(box.canvas.paneOf('t1'))).toEqual([])
  })

  it('says the most it reads, by the file, before reading any of it', async () => {
    const big = join(mac.team, 'General', 'Day 1.mp4')
    truncateSync((writeFileSync(big, ''), big), 120 * 1024 * 1024)
    const got = await call('files_open', { place: 'General', host: MAC, path: 'Day 1.mp4' })
    expect(got).toMatchObject({ isError: true })
    expect(got.text).toMatch(/^Day 1\.mp4 is 120 MB; a thread reads a file of 48 MB at most from another computer, so nothing was opened\. Ask the owner to open it on /)
  })

  it("never lets a read key carry a held act's bytes: the carry's own read stays `operate`", async () => {
    await expect(servePeerWork({ ctx: mac.ctx, modules: [office, files], policyOf: () => 'read' }, BOX, { kind: 'call', module: 'files', verb: 'carryRead', args: {} })).rejects.toThrow(/needs operate/)
  })
})

describe('copying out of a place into the workspace\'s folder', () => {
  it('is on for every place by default, a library found and a folder he added, until he turns one off', () => {
    const added = join(mac.base, 'outside')
    setRoots(mac.db, [{ folder: added }])
    const libs = librariesOf(mac.db, MAC)
    expect(libs.find((l) => l.path === mac.team)?.copyOut).toBe(true)
    expect(libs.find((l) => l.path === added)?.copyOut).toBe(true)
  })

  it('runs at once with the switch on: the copy in his folder, a Result and its Undo, nothing held', async () => {
    const got = await call('files_copy', { place: 'General', host: MAC, paths: ['Budget 2027.xlsx'], to: { place: 'folder', host: BOX } })
    expect(got.isError).toBeFalsy()
    expect(got.text).toMatch(/^Copied Budget 2027\.xlsx in /)
    expect((got.structuredContent as { undo: { op: string } }).undo.op).toMatch(/^tool:/)
    expect(readFileSync(join(box.folder, 'Budget 2027.xlsx'))).toEqual(readFileSync(join(mac.team, 'General', 'Budget 2027.xlsx')))
  })

  it('is refused naming the switch and where it is when he turned it off, and files_places says so', async () => {
    await ask(mac, window, 'work.office.filesCopyOut', { folder: mac.team, on: false })
    expect(copyOffOf(mac.db)).toEqual([mac.team])
    const got = await call('files_copy', { place: 'General', host: MAC, paths: ['Budget 2027.xlsx'], to: { place: 'folder', host: BOX } }).catch((err: Error) => ({ isError: true, text: err.message }))
    expect(got.text).toBe('Copying out of Esports Staff, General is off. The owner can turn it on in Settings → Work → Files → Esports Staff, General.')
    expect(existsSync(join(box.folder, 'Budget 2027.xlsx'))).toBe(false)
    const places = (await call('files_places', {})).structuredContent as { places: { name: string; host?: string; may: { copyOut?: string; read: string } }[] }
    const general = places.places.find((p) => p.host === MAC && p.name === 'Esports Staff, General')!
    expect(general.may.copyOut).toBe('no: Copying out of Esports Staff, General is off. The owner can turn it on in Settings → Work → Files → Esports Staff, General.')
    expect(general.may.read).toMatch(/^yes: a copy of a file of 48 MB at most/)
  })

  it('never moves out, with the switch on', async () => {
    const got = await call('files_move', { place: 'General', host: MAC, paths: ['Budget 2027.xlsx'], to: { place: 'folder', host: BOX } }).catch((err: Error) => ({ isError: true, text: err.message }))
    expect(got.text).toBe('Files of Esports Staff, General are copied out, never moved: copy it instead.')
  })

  it("is his window's switch alone: a thread, another host and a key without admin are refused; his press is told to every window", async () => {
    await expect(ask(mac, { kind: 'model', caps: [], sessionId: 't1' }, 'work.office.filesCopyOut', { folder: mac.team, on: false })).rejects.toThrow(/Only the owner/)
    await expect(ask(mac, { kind: 'remote', caps: ['read', 'operate'], peer: BOX }, 'work.office.filesCopyOut', { folder: mac.team, on: false })).rejects.toThrow(/Only the owner/)
    await expect(servePeerWork({ ctx: mac.ctx, modules: [office, files], policyOf: () => 'full' }, BOX, { kind: 'call', module: 'office', verb: 'filesCopyOut', args: { folder: mac.team, on: false } })).rejects.toThrow(/needs admin/)
    await expect(ask(mac, window, 'work.office.filesCopyOut', { folder: join(mac.base, 'outside'), on: false })).rejects.toThrow(/not listed/)
    expect(copyOffOf(mac.db)).toEqual([])
    await ask(mac, window, 'work.office.filesCopyOut', { folder: mac.team, on: false })
    expect(pushes).toContainEqual({ push: 'work.office.files' })
    await ask(mac, window, 'work.office.filesCopyOut', { folder: mac.team, on: true })
    expect(copyOffOf(mac.db)).toEqual([])
  })
})
