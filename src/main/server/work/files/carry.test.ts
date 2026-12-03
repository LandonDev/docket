import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ClientRequest } from '@shared/contract'
import type { FileAct } from '@shared/contract-work-files'
import type { OutboxItem } from '@shared/contract-work-outbox'
import type { WorkToolResult } from '@shared/work'
import type { ActKindDef, Caller, ToolCtx, WorkCtx } from '../modules'
import { ActKinds } from '../outbox/kinds'
import { Outbox } from '../outbox/outbox'
import { ensureOutboxTables, HeldStore } from '../outbox/store'
import { carryDir, carryRead, pruneCarry } from './carry'
import { withRequestMemo } from '../../requestMemo'
import { filesHandle } from './handle'
import { setThreadsMayWrite } from './policy'
import { makeRig, peer, WS, type Rig } from './testkit'
import { setSystemBin } from './trash'
import { fileActKind, filesTools } from './tools'

/**
 * A held copy between two of his computers (files/carry.ts): two rigs stand for the box (the workspace, the thread and
 * the Outbox) and the Mac (a library of its own), each answering the other's calls as its host link would.
 */

const BOX = 'env_box'
const MAC = 'env_mac'
let box: Rig
let mac: Rig
let outbox: Outbox
/** What the Mac is asked, by verb; `cut` stands in for a link that drops at that call. */
let asked: { verb: string; offset?: number }[]
let cut: ((verb: string, params: Record<string, unknown>) => boolean) | null
/** a call the Mac carries out whose answer is lost on the way back */
let lose: ((verb: string, params: Record<string, unknown>) => boolean) | null

const answerAs = (rig: Rig) => (verb: string, params: unknown): Promise<unknown> =>
  filesHandle({ id: 'peer', method: `work.files.${verb}`, params } as unknown as ClientRequest, rig.ctx, peer, undefined).then((a) => (a.handled ? a.result : Promise.reject(new Error('not handled'))))

function boxCtx(): WorkCtx {
  const base = { ...box.ctx } as WorkCtx & Record<string, unknown>
  return Object.assign(base, {
    held: { create: (act: { kind: 'file.act'; sessionId: string | null; payload: unknown }) => outbox.wire(outbox.hold(act).row), onDecided: () => () => {} },
    results: { add: () => {} },
    links: { completeFor: async () => {} },
    threads: { resume: async () => {}, start: async () => '', ownerSaid: () => false },
    peer(this: { scope?: unknown }, host: string) {
      return {
        call: async (_module: string, verb: string, params: unknown) => {
          if (host !== MAC) throw new Error(`${host} is out of reach`)
          asked.push({ verb, offset: (params as { offset?: number }).offset })
          if (cut?.(verb, params as Record<string, unknown>)) throw new Error('MacBook is offline: no live link')
          const answer = await answerAs(mac)(verb, params)
          if (lose?.(verb, params as Record<string, unknown>)) throw new Error('MacBook is offline: connection closed')
          return answer
        }
      }
    }
  })
}

function toolCtx(ctx: WorkCtx): ToolCtx {
  return Object.assign(Object.create(null), ctx, { scope: { ...ctx.scopeOf('t1')! }, sessionId: 't1', signal: new AbortController().signal }) as ToolCtx
}
async function call(name: string, args: Record<string, unknown>): Promise<WorkToolResult & { text: string }> {
  const tool = filesTools.find((t) => t.name === name)!
  const got = await tool.run(tool.input.parse(args), toolCtx(boxCtx()))
  return { ...got, text: got.content.map((c) => ('text' in c ? c.text : '')).join('\n') }
}
const press = (row: { id: string }): Promise<OutboxItem> => outbox.send({ at: 'host', id: row.id })
const last = () => outbox.store.list({}).at(-1)!
const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
const staged = (rig: Rig) => (existsSync(carryDir(rig.dataDir)) ? readdirSync(carryDir(rig.dataDir)) : [])

beforeEach(() => {
  box = makeRig({ host: BOX })
  mac = makeRig({ host: MAC })
  setThreadsMayWrite(true)
  ensureOutboxTables(box.db)
  box.db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT)')
  box.settings.set(WS, { mayUseDesktop: [MAC] })
  asked = []
  cut = null
  lose = null
  const ctx = boxCtx()
  outbox = new Outbox({
    ctx,
    store: new HeldStore(box.db),
    kinds: new ActKinds(() => [{ id: 'files', ensure() {}, acts: [fileActKind as ActKindDef] }]),
    scopeKeyOf: (id) => ctx.scopeOf(id)?.workspaceId ?? null,
    routineOf: () => null,
    rootOf: (id) => id,
    routineRunOf: () => null,
    whisper: () => {}
  })
})
afterEach(() => {
  setThreadsMayWrite(false)
  box.close()
  mac.close()
})

describe('a copy between two computers, held for his press', () => {
  it("holds a copy of the Mac's file into the box's library, bound to both ends, and his press carries it whole", async () => {
    const got = await call('files_copy', { place: 'General', host: MAC, paths: ['Plan.docx'], to: { place: 'Events', host: BOX } })
    expect(got.text).toMatch(/^Held as item 1: /)
    const row = last()
    expect(row.summary).toBe('Copy Plan.docx from Esports Staff, General to Esports Staff, Events. Everyone in Esports Staff can open it. Everyone in Esports Staff can open it where it is now.')
    const p = row.payload as FileAct
    expect([p.host, (p.request.to as { host: string }).host]).toEqual([MAC, BOX])
    expect(existsSync(join(box.team, 'Events', 'Plan.docx'))).toBe(false)
    expect(await press(row)).toMatchObject({ state: 'sent', result: { summary: 'Copied: Plan.docx.' } })
    expect(readFileSync(join(box.team, 'Events', 'Plan.docx'), 'utf8')).toBe('word')
    expect(readFileSync(join(mac.team, 'General', 'Plan.docx'), 'utf8')).toBe('word')
    // The press read the Mac's file through carryRead, and nothing waits staged on either computer.
    expect(asked.filter((a) => a.verb === 'carryRead')).toHaveLength(1)
    expect([staged(box), staged(mac)]).toEqual([[], []])
  })

  it('is pressed inside one request as his press is, and the name looked for before the copy is looked for again after', async () => {
    // The press's own request memo once kept "not there" from the name's look before the copy, so the landed file
    // read as missing and a copy that went said nothing changed.
    await call('files_copy', { place: 'General', host: MAC, paths: ['Plan.docx'], to: { place: 'Events', host: BOX } })
    const row = last()
    expect(await withRequestMemo(() => press(row))).toMatchObject({ state: 'sent', result: { summary: 'Copied: Plan.docx.' } })
    expect(readFileSync(join(box.team, 'Events', 'Plan.docx'), 'utf8')).toBe('word')
  })

  it("carries a file of several pieces from the box into the Mac's library, checked against every byte", async () => {
    const big = Buffer.alloc(9 * 1024 * 1024 + 123)
    for (let i = 0; i < big.length; i += 997) big[i] = i % 251
    writeFileSync(join(box.team, 'General', 'Highlights.mp4'), big)
    await call('files_copy', { place: 'General', host: BOX, paths: ['Highlights.mp4'], to: { place: 'Events', host: MAC } })
    expect(await press(last())).toMatchObject({ state: 'sent', result: { summary: 'Copied: Highlights.mp4.' } })
    expect(sha(join(mac.team, 'Events', 'Highlights.mp4'))).toBe(sha(join(box.team, 'General', 'Highlights.mp4')))
    // Three pieces of 4 MB went to the Mac one after another; the box keeps none of them.
    expect(asked.filter((a) => a.verb === 'carryPut').map((a) => a.offset)).toEqual([0, 4 * 1024 * 1024, 8 * 1024 * 1024])
    expect([staged(box), staged(mac)]).toEqual([[], []])
  })

  it('refuses a file too big for a copy between computers in words before anything starts, and a folder', async () => {
    truncateSync((writeFileSync(join(mac.team, 'General', 'Boilerfrag Day 1.mp4'), ''), join(mac.team, 'General', 'Boilerfrag Day 1.mp4')), 90 * 1024 ** 3)
    const big = await call('files_copy', { place: 'General', host: MAC, paths: ['Boilerfrag Day 1.mp4'], to: { place: 'Events', host: BOX } })
    expect(big).toMatchObject({ isError: true, text: 'Boilerfrag Day 1.mp4 is over 1 GB, too big to copy between computers. Copy it on its own computer into a folder OneDrive syncs there.' })
    expect(outbox.store.list({})).toEqual([])
    expect(asked.filter((a) => a.verb.startsWith('carry'))).toEqual([])
  })

  it('leaves nothing in the folder when the link drops mid-copy, says which computer, and a later press copies it', async () => {
    const big = Buffer.alloc(10 * 1024 * 1024, 7)
    writeFileSync(join(box.team, 'General', 'Roster.xlsx'), big)
    await call('files_copy', { place: 'General', host: BOX, paths: ['Roster.xlsx'], to: { place: 'Events', host: MAC } })
    const row = last()
    // At the second of three pieces the link drops, and stays down.
    let down = false
    cut = (verb, params) => (down ||= verb === 'carryPut' && params.offset === 4 * 1024 * 1024)
    const out = await press(row)
    expect(out).toMatchObject({ state: 'failed', error: 'Roster.xlsx: That computer is not reachable now. Nothing changed; press again.' })
    expect(out.outcomeUnknown).toBeFalsy()
    expect(existsSync(join(mac.team, 'Events', 'Roster.xlsx'))).toBe(false)
    // What the Mac staged before the link went waits in its private folder, never the library, and goes at its boot.
    expect(staged(mac)).toHaveLength(1)
    expect(pruneCarry(mac.dataDir)).toBe(1)
    cut = null
    expect(await press(row)).toMatchObject({ state: 'sent', result: { summary: 'Copied: Roster.xlsx.' } })
    expect(readFileSync(join(mac.team, 'Events', 'Roster.xlsx')).equals(big)).toBe(true)
  })

  it('looks at the folder when the link drops on the last piece: nothing there is not sent, the file there is copied', async () => {
    writeFileSync(join(box.team, 'General', 'Roster.xlsx'), Buffer.alloc(6 * 1024 * 1024, 7))
    await call('files_copy', { place: 'General', host: BOX, paths: ['Roster.xlsx'], to: { place: 'Events', host: MAC } })
    // Before the last piece arrives: nothing landed.
    cut = (verb, params) => verb === 'carryPut' && params.offset !== 0
    const out = await press(last())
    expect(out).toMatchObject({ state: 'failed', error: 'That computer is not reachable now. Nothing changed; press again.' })
    expect(out.outcomeUnknown).toBeFalsy()
    // After it landed, its answer lost: the file is there, so it was copied.
    await call('files_copy', { place: 'General', host: BOX, paths: ['Roster.xlsx'], to: { place: 'Events', host: MAC } })
    cut = null
    lose = (verb, params) => verb === 'carryPut' && params.offset !== 0
    expect(await press(last())).toMatchObject({ state: 'sent', result: { summary: 'Copied: Roster.xlsx.' } })
    expect(existsSync(join(mac.team, 'Events', 'Roster.xlsx'))).toBe(true)
  })

  it('is stale when the file changed after it was held, or its name was taken in the folder since', async () => {
    await call('files_copy', { place: 'General', host: MAC, paths: ['Plan.docx'], to: { place: 'Events', host: BOX } })
    const changed = last()
    writeFileSync(join(mac.team, 'General', 'Plan.docx'), 'a different plan')
    expect(await press(changed)).toMatchObject({ state: 'stale', error: 'Plan.docx changed since this was held, so nothing was done. Ask the thread again if it is still wanted.' })
    await call('files_copy', { place: 'General', host: MAC, paths: ['Plan.docx'], to: { place: 'Events', host: BOX } })
    const taken = last()
    writeFileSync(join(box.team, 'Events', 'Plan.docx'), 'theirs')
    expect(await press(taken)).toMatchObject({ state: 'stale', error: expect.stringContaining('already holds something named Plan.docx') })
    expect(readFileSync(join(box.team, 'Events', 'Plan.docx'), 'utf8')).toBe('theirs')
    expect(asked.filter((a) => a.verb.startsWith('carry'))).toEqual([])
  })

  it('refuses a file that changes while it is read, and leaves nothing behind', async () => {
    writeFileSync(join(box.team, 'General', 'Live.bin'), Buffer.alloc(6 * 1024 * 1024, 1))
    await call('files_copy', { place: 'General', host: BOX, paths: ['Live.bin'], to: { place: 'Events', host: MAC } })
    // The file grows between its first piece and its second.
    cut = (verb, params) => {
      if (verb === 'carryPut' && params.offset === 0) writeFileSync(join(box.team, 'General', 'Live.bin'), Buffer.alloc(7 * 1024 * 1024, 2))
      return false
    }
    const out = await press(last())
    expect(out).toMatchObject({ state: 'failed', error: 'Live.bin: Live.bin changed while it was copied, so nothing was copied. Ask the thread again if it is still wanted. Nothing changed; press again.' })
    expect(existsSync(join(mac.team, 'Events', 'Live.bin'))).toBe(false)
    expect(staged(mac)).toEqual([])
  })

  it("moves the Mac's file into the box's library: the copy checked there, then the original to the Mac's own bin", async () => {
    const binned: string[] = []
    setSystemBin({
      async put(path) {
        // The copy is in the box's folder, whole, before the Mac's file is asked to go.
        expect(readFileSync(join(box.team, 'Events', 'Plan.docx'), 'utf8')).toBe('word')
        binned.push(path)
        rmSync(path)
        return null
      }
    })
    try {
      await call('files_move', { place: 'General', host: MAC, paths: ['Plan.docx'], to: { place: 'Events', host: BOX } })
      const row = last()
      expect(row.summary).toBe('Move Plan.docx from Esports Staff, General to Esports Staff, Events. Everyone in Esports Staff can open it. Everyone in Esports Staff can open it where it is now.')
      expect(await press(row)).toMatchObject({ state: 'sent', result: { summary: 'Moved: Plan.docx.' } })
      expect(binned).toEqual([join(mac.team, 'General', 'Plan.docx')])
      expect(asked.map((a) => a.verb).filter((v) => v.startsWith('carry'))).toEqual(['carryRead', 'carryTake'])
    } finally {
      setSystemBin(null)
    }
  })

  it('says a file was copied but its original stayed when its computer will not delete it, never that nothing changed', async () => {
    setSystemBin({ put: async () => Promise.reject(new Error('Plan.docx could not go to the Trash, so it was left where it is.')) })
    try {
      await call('files_move', { place: 'General', host: MAC, paths: ['Plan.docx'], to: { place: 'Events', host: BOX } })
      expect(await press(last())).toMatchObject({ state: 'sent', result: { summary: 'Copied, but the original stayed on its computer: Plan.docx (Plan.docx could not go to the Trash, so it was left where it is). Delete it there, or ask the thread again.' } })
      expect(readFileSync(join(box.team, 'Events', 'Plan.docx'), 'utf8')).toBe('word')
      expect(readFileSync(join(mac.team, 'General', 'Plan.docx'), 'utf8')).toBe('word')
    } finally {
      setSystemBin(null)
    }
  })

  it('deletes nothing when the copy does not land: a link cut mid-move leaves the original and an empty folder', async () => {
    writeFileSync(join(box.team, 'General', 'Roster.xlsx'), Buffer.alloc(10 * 1024 * 1024, 7))
    const binned: string[] = []
    setSystemBin({ put: async (path) => (binned.push(path), null) })
    try {
      await call('files_move', { place: 'General', host: BOX, paths: ['Roster.xlsx'], to: { place: 'Events', host: MAC } })
      let down = false
      cut = (verb, params) => (down ||= verb === 'carryPut' && params.offset === 4 * 1024 * 1024)
      const out = await press(last())
      expect(out).toMatchObject({ state: 'failed', error: 'Roster.xlsx: That computer is not reachable now. Nothing changed; press again.' })
      expect(binned).toEqual([])
      expect(existsSync(join(box.team, 'General', 'Roster.xlsx'))).toBe(true)
      expect(existsSync(join(mac.team, 'Events', 'Roster.xlsx'))).toBe(false)
    } finally {
      setSystemBin(null)
    }
  })

  it('refuses a file over 1 GB for a move between computers in words', async () => {
    truncateSync((writeFileSync(join(mac.team, 'General', 'Big.mp4'), ''), join(mac.team, 'General', 'Big.mp4')), 2 * 1024 ** 3)
    expect(await call('files_move', { place: 'General', host: MAC, paths: ['Big.mp4'], to: { place: 'Events', host: BOX } })).toMatchObject({ isError: true, text: 'Big.mp4 is over 1 GB, too big to move between computers. Move it on its own computer into a folder OneDrive syncs there.' })
  })

  it("carries his own window's copy and move between computers, once asked, and his press alone", async () => {
    const window: Caller = { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }
    const carry = (params: Record<string, unknown>, by: Caller = window) =>
      filesHandle({ id: 'w', method: 'work.files.carry', params: { workspaceId: WS, op: `op-${Math.random()}`, ...params } } as unknown as ClientRequest, boxCtx(), by, undefined).then((a) => (a as { result: { entries: { name: string }[]; summary: string } }).result)
    const plan = { at: 'file' as const, host: MAC, path: join(mac.team, 'General', 'Plan.docx') }
    const events = { at: 'file' as const, host: BOX, path: join(box.team, 'Events') }
    // Not asked: his window asks before a change others will see. A key that may not approve, and a thread, never.
    await expect(carry({ verb: 'copy', refs: [plan], to: events })).rejects.toThrow('the window asks before this change')
    await expect(carry({ verb: 'copy', refs: [plan], to: events, asked: true }, { kind: 'remote', caps: ['read', 'operate'] })).rejects.toThrow('only his own window, or a key that may approve')
    await expect(carry({ verb: 'copy', refs: [plan], to: events, asked: true }, { kind: 'model', caps: [], sessionId: 't1' })).rejects.toThrow()
    expect(await carry({ verb: 'copy', refs: [plan], to: events, asked: true })).toMatchObject({ entries: [{ name: 'Plan.docx' }], summary: 'Copied: Plan.docx.' })
    expect(readFileSync(join(box.team, 'Events', 'Plan.docx'), 'utf8')).toBe('word')
    // A name taken there: refused before anything goes.
    await expect(carry({ verb: 'copy', refs: [plan], to: events, asked: true })).rejects.toThrow('already holds something named Plan.docx')
    // A move of the box's file into the Mac's library: the copy there, then the original to the box's own bin.
    const binned: string[] = []
    setSystemBin({ put: async (path) => (binned.push(path), rmSync(path), null) })
    try {
      const deck = { at: 'file' as const, host: BOX, path: join(box.team, 'Events', 'Deck.pptx') }
      const moved = await carry({ verb: 'move', refs: [deck], to: { at: 'file', host: MAC, path: join(mac.team, 'General') }, asked: true })
      expect(moved).toMatchObject({ entries: [{ name: 'Deck.pptx' }], summary: 'Moved: Deck.pptx.' })
      expect(readFileSync(join(mac.team, 'General', 'Deck.pptx'), 'utf8')).toBe('deck')
      expect(binned).toEqual([join(box.team, 'Events', 'Deck.pptx')])
    } finally {
      setSystemBin(null)
    }
  })

  describe('a folder', () => {
    const tree = (root: string): string[] => {
      const out: string[] = []
      const walk = (dir: string, rel: string): void => {
        for (const name of readdirSync(dir).sort()) {
          const at = rel ? `${rel}/${name}` : name
          if (statSync(join(dir, name)).isDirectory()) {
            out.push(`${at}/`)
            walk(join(dir, name), at)
          } else out.push(`${at} ${sha(join(dir, name)).slice(0, 8)}`)
        }
      }
      walk(root, '')
      return out
    }
    const rosters = (lib: string, files = 2): string => {
      const at = join(lib, 'General', 'Rosters')
      mkdirSync(join(at, 'Spring', 'Empty'), { recursive: true })
      writeFileSync(join(at, 'Fall.xlsx'), Buffer.alloc(5 * 1024 * 1024, 1))
      if (files > 1) writeFileSync(join(at, 'Spring', 'Captains.docx'), 'captains')
      for (let i = 2; i < files; i++) writeFileSync(join(at, `Extra ${i}.txt`), Buffer.alloc(5 * 1024 * 1024, i))
      return at
    }

    it("copies a folder of the Mac's into the box's library whole: its files checked, its empty folders made, names kept", async () => {
      const from = rosters(mac.team)
      const got = await call('files_copy', { place: 'General', host: MAC, paths: ['Rosters'], to: { place: 'Events', host: BOX } })
      expect(got.text).toMatch(/^Held as item 1: /)
      expect(last().summary).toBe('Copy Rosters (2 files, 5 MB in all; the largest, Fall.xlsx, 5 MB) from Esports Staff, General to Esports Staff, Events. Everyone in Esports Staff can open it. Everyone in Esports Staff can open it where it is now.')
      expect(await press(last())).toMatchObject({ state: 'sent', result: { summary: 'Copied Rosters: 2 files into Esports Staff, Events.' } })
      expect(tree(join(box.team, 'Events', 'Rosters'))).toEqual(tree(from))
      expect(tree(from)).toContain('Spring/Empty/')
    })

    it("moves a folder of the box's into the Mac's library: each original only after its copy, the folder itself once empty", async () => {
      const from = rosters(box.team)
      const before = tree(from)
      const binned: string[] = []
      setSystemBin({ put: async (path) => (binned.push(path.slice(from.length + 1)), rmSync(path), null) })
      try {
        await call('files_move', { place: 'General', host: BOX, paths: ['Rosters'], to: { place: 'Events', host: MAC } })
        expect(await press(last())).toMatchObject({ state: 'sent', result: { summary: 'Moved Rosters: 2 files into Esports Staff, Events.' } })
        expect(tree(join(mac.team, 'Events', 'Rosters'))).toEqual(before)
        expect(binned.sort()).toEqual(['Fall.xlsx', 'Spring/Captains.docx'])
        expect(existsSync(from)).toBe(false)
      } finally {
        setSystemBin(null)
      }
    })

    it('stops at a cut with what landed checked and kept, says how many did not go, and a second press carries only those', async () => {
      const from = rosters(box.team, 4)
      await call('files_copy', { place: 'General', host: BOX, paths: ['Rosters'], to: { place: 'Events', host: MAC } })
      const row = last()
      // The link goes down at the second file's first piece, and stays down.
      let down = false
      let puts = 0
      cut = (verb, params) => (down ||= verb === 'carryPut' && params.offset === 0 && ++puts === 2)
      const out = await press(row)
      expect(out.state).toBe('failed')
      expect(out.outcomeUnknown).toBeFalsy()
      expect(out.error).toBe('1 of 4 files of Rosters was copied into Esports Staff, Events, each checked there; 3 files did not go: That computer is not reachable now. Press again to carry the rest; what went stays.')
      // What landed is whole; nothing half-written stands in the folder.
      const landed = tree(join(mac.team, 'Events', 'Rosters')).filter((l) => !l.endsWith('/'))
      expect(landed).toHaveLength(1)
      expect(tree(from)).toEqual(expect.arrayContaining(landed))
      cut = null
      asked = []
      expect(await press(row)).toMatchObject({ state: 'sent', result: { summary: 'Copied Rosters: 4 files into Esports Staff, Events.' } })
      // Only the three that were missing were read again.
      expect(asked.filter((a) => a.verb === 'carryPut' && a.offset === 0)).toHaveLength(3)
      expect(tree(join(mac.team, 'Events', 'Rosters'))).toEqual(tree(from))
    })

    it('takes a file whose last answer was lost, found there whole on the next press, as landed', async () => {
      const from = rosters(box.team, 4)
      await call('files_copy', { place: 'General', host: BOX, paths: ['Rosters'], to: { place: 'Events', host: MAC } })
      const row = last()
      // The second file lands on the Mac and its answer is lost with the link, which stays down.
      let down = false
      let lands = 0
      cut = () => down
      lose = (verb, params) => verb === 'carryPut' && typeof params.sha256 === 'string' && ++lands === 2 && (down = true)
      const out = await press(row)
      expect(out.state).toBe('failed')
      expect(out.error).toMatch(/^1 of 4 files of Rosters was copied into Esports Staff, Events, each checked there; 3 files did not go: That computer is not reachable now\. Press again to carry the rest; what went stays\. .+ may have landed as it stopped; the next press looks\.$/)
      expect(tree(join(mac.team, 'Events', 'Rosters')).filter((l) => !l.endsWith('/'))).toHaveLength(2)
      cut = null
      lose = null
      asked = []
      expect(await press(row)).toMatchObject({ state: 'sent', result: { summary: 'Copied Rosters: 4 files into Esports Staff, Events.' } })
      expect(asked.filter((a) => a.verb === 'carryPut' && a.offset === 0)).toHaveLength(3)
      expect(tree(join(mac.team, 'Events', 'Rosters'))).toEqual(tree(from))
    })

    it('leaves a file stopped while it landed only under a name of its own, which the next start removes', () => {
      const dir = join(mac.team, 'Events')
      const half = join(dir, '~$tc-carry-0123456789abcdef.tmp')
      writeFileSync(half, 'half')
      writeFileSync(join(dir, 'His.tmp'), 'his')
      mkdirSync(carryDir(mac.dataDir), { recursive: true })
      writeFileSync(join(carryDir(mac.dataDir), 'a.part.landing'), JSON.stringify({ path: half }))
      // A note naming any other file is not followed.
      writeFileSync(join(carryDir(mac.dataDir), 'b.part.landing'), JSON.stringify({ path: join(dir, 'His.tmp') }))
      expect(pruneCarry(mac.dataDir)).toBe(2)
      expect(existsSync(half)).toBe(false)
      expect(readFileSync(join(dir, 'His.tmp'), 'utf8')).toBe('his')
      expect(staged(mac)).toEqual([])
    })

    it('is stale whole when a file was added, changed or gone in the folder since it was held, and carries nothing', async () => {
      rosters(mac.team)
      await call('files_copy', { place: 'General', host: MAC, paths: ['Rosters'], to: { place: 'Events', host: BOX } })
      writeFileSync(join(mac.team, 'General', 'Rosters', 'Late.txt'), 'late')
      writeFileSync(join(mac.team, 'General', 'Rosters', 'Spring', 'Captains.docx'), 'other captains')
      expect(await press(last())).toMatchObject({ state: 'stale', error: 'Rosters is not as it was when this was held (added since: Late.txt; changed since: Spring/Captains.docx), so nothing was done. Ask the thread again if it is still wanted.' })
      expect(existsSync(join(box.team, 'Events', 'Rosters'))).toBe(false)
    })

    it('says its bounds before anything is held: one file too big by name, and too much in all', async () => {
      const at = rosters(mac.team)
      truncateSync((writeFileSync(join(at, 'Day 1.mp4'), ''), join(at, 'Day 1.mp4')), 2 * 1024 ** 3)
      expect(await call('files_move', { place: 'General', host: MAC, paths: ['Rosters'], to: { place: 'Events', host: BOX } })).toMatchObject({ isError: true, text: 'Rosters/Day 1.mp4 is 2.0 GB; between two computers a file of 1.0 GB at most is moved, so nothing of Rosters was held. Move that file on its own computer first.' })
      rmSync(join(at, 'Day 1.mp4'))
      for (const n of [1, 2, 3]) truncateSync((writeFileSync(join(at, `Part ${n}.mp4`), ''), join(at, `Part ${n}.mp4`)), 900 * 1024 ** 2)
      expect(await call('files_copy', { place: 'General', host: MAC, paths: ['Rosters'], to: { place: 'Events', host: BOX } })).toMatchObject({ isError: true, text: 'Rosters holds 2.6 GB; between two computers a folder of 2.0 GB at most is copied at once. Copy its folders one at a time.' })
      expect(outbox.store.list({})).toEqual([])
    })

    it("carries his own window's folder copy as a held act's", async () => {
      const from = rosters(mac.team)
      const window: Caller = { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }
      const got = await filesHandle({ id: 'w', method: 'work.files.carry', params: { workspaceId: WS, op: 'op-window-1', verb: 'copy', refs: [{ at: 'file', host: MAC, path: from }], to: { at: 'file', host: BOX, path: join(box.team, 'Events') }, asked: true } } as unknown as ClientRequest, boxCtx(), window, undefined)
      expect((got as { result: { summary: string } }).result.summary).toBe('Copied Rosters: 2 files.')
      expect(tree(join(box.team, 'Events', 'Rosters'))).toEqual(tree(from))
    })
  })

  it('answers no call that does not carry the act its own digest', async () => {
    const window: Caller = { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }
    const ref = { at: 'file' as const, host: MAC, path: join(mac.team, 'General', 'Plan.docx') }
    const to = { at: 'file' as const, host: BOX, path: join(box.team, 'Events') }
    const forged = { workspaceId: WS, verb: 'copy' as const, refs: [ref], to, origin: { from: 'act' as const, id: 'h1', digest: 'f'.repeat(64) }, index: 0, offset: 0, length: 10 }
    await expect(answerAs(mac)('carryRead', forged)).rejects.toThrow('Only his press on a held copy carries a file between computers.')
    await expect(answerAs(mac)('carryRead', { ...forged, origin: { from: 'window' } })).rejects.toThrow()
    // A thread's own call, whatever it names, is no press.
    await expect(carryRead(mac.ctx, { kind: 'model', caps: [], sessionId: 't1' }, forged)).rejects.toThrow('Only his press')
    void window
  })
})
