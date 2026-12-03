/**
 * Run on the Windows rig (scripts/proof-r-drive-folder.sh): a folder between two computers (docs/agents/work-files.md
 * "A folder between two computers") through Docket's own code under Bun for Windows. Two scratch hosts in one process,
 * as files/carry.test.ts has them: "box" (the workspace, the thread and the Outbox) on C:, and "pc", whose library lies
 * on `R:`, a share of the guest's own folder over SMB, so every walk, folder made, file landed, original removed and
 * folder pruned on the PC's end is Windows' own on a mapped drive. Dummy files only, named "TempCode proof …".
 * Prints one JSON line a step, then PROOF OK.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import type { ClientRequest } from '@shared/contract'
import type { OutboxItem } from '@shared/contract-work-outbox'
import type { ActKindDef, Caller, ToolCtx, WorkCtx } from '../../src/main/server/work/modules'
import { ActKinds } from '../../src/main/server/work/outbox/kinds'
import { Outbox } from '../../src/main/server/work/outbox/outbox'
import { ensureOutboxTables, HeldStore } from '../../src/main/server/work/outbox/store'
import { filesHandle } from '../../src/main/server/work/files/handle'
import { setThreadsMayWrite } from '../../src/main/server/work/files/policy'
import { makeRig, peer, WS } from '../../src/main/server/work/files/testkit'
import { setRoots } from '../../src/main/server/work/office/files/library'
import { setSystemBin } from '../../src/main/server/work/files/trash'
import { fileActKind, filesTools } from '../../src/main/server/work/files/tools'

let failed = 0
const say = (step: string, ok: boolean, got: unknown): void => {
  if (!ok) failed++
  console.log(JSON.stringify({ step, ok, got }))
}
/** A file's sha256; a file just written on R: may be held a moment by the guest's scanner (EPERM), so the read tries again. */
const sha = (path: string): string => {
  for (let i = 0; ; i++) {
    try {
      return createHash('sha256').update(readFileSync(path)).digest('hex')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EPERM' || i >= 20) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
    }
  }
}
const bytes = (n: number, seed: number): Buffer => {
  const b = Buffer.alloc(n)
  for (let i = 0; i < n; i += 4096) b.writeUInt32LE((i * 2654435761 + seed) >>> 0, i)
  return b
}
const tree = (root: string): string[] => {
  const out: string[] = []
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const at = rel ? `${rel}/${name}` : name
      if (statSync(join(dir, name)).isDirectory()) {
        out.push(`${at}/`)
        walk(join(dir, name), at)
      } else out.push(`${at} ${sha(join(dir, name)).slice(0, 12)}`)
    }
  }
  if (existsSync(root)) walk(root, '')
  return out
}

const BOX = 'env_box'
const PC = 'env_mac'
// Off the rig (a dry run of this script on the box): a scratch folder stands for R:.
const drive = process.platform === 'win32' ? 'R:\\TempCode proof drive' : join(tmpdir(), 'TempCode proof drive')

async function main(): Promise<void> {
  rmSync(drive, { recursive: true, force: true })
  mkdirSync(drive, { recursive: true })
  const box = makeRig({ host: BOX })
  const pc = makeRig({ host: PC, base: drive })
  // Each side's library as a folder he added, as his R: is on his PC (Windows finds OneDrive's own by the registry).
  setRoots(box.db, [{ folder: box.team }])
  setRoots(pc.db, [{ folder: pc.team }])
  say("the PC's library lies on R:", pc.team.startsWith(drive), pc.team)
  setThreadsMayWrite(true)
  ensureOutboxTables(box.db)
  box.db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT)')
  box.settings.set(WS, { mayUseDesktop: [PC] })
  let cut: ((verb: string, params: Record<string, unknown>) => boolean) | null = null
  let puts: number[] = []
  const answerAs = (verb: string, params: unknown): Promise<unknown> =>
    filesHandle({ id: 'peer', method: `work.files.${verb}`, params } as unknown as ClientRequest, pc.ctx, peer, undefined).then((a) => (a.handled ? a.result : Promise.reject(new Error('not handled'))))
  const boxCtx = (): WorkCtx =>
    Object.assign({ ...box.ctx } as WorkCtx & Record<string, unknown>, {
      held: { create: (act: { kind: 'file.act'; sessionId: string | null; payload: unknown }) => outbox.wire(outbox.hold(act).row), onDecided: () => () => {} },
      results: { add: () => {} },
      links: { completeFor: async () => {} },
      threads: { resume: async () => {}, start: async () => '', ownerSaid: () => false },
      peer(host: string) {
        return {
          call: async (_module: string, verb: string, params: unknown) => {
            if (host !== PC) throw new Error(`${host} is out of reach`)
            const p = params as Record<string, unknown>
            if (verb === 'carryPut' && p.offset === 0) puts.push(1)
            if (cut?.(verb, p)) throw new Error('Purdue PC is offline: no live link')
            return answerAs(verb, params)
          }
        }
      }
    })
  const ctx = boxCtx()
  const outbox: Outbox = new Outbox({
    ctx,
    store: new HeldStore(box.db),
    kinds: new ActKinds(() => [{ id: 'files', ensure() {}, acts: [fileActKind as ActKindDef] }]),
    scopeKeyOf: (id) => ctx.scopeOf(id)?.workspaceId ?? null,
    routineOf: () => null,
    rootOf: (id) => id,
    routineRunOf: () => null,
    whisper: () => {}
  })
  const call = async (name: string, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean; structuredContent?: unknown }> => {
    const tool = filesTools.find((t) => t.name === name)!
    const c = boxCtx()
    const got = await tool.run(tool.input.parse(args), Object.assign(Object.create(null), c, { scope: { ...c.scopeOf('t1')! }, sessionId: 't1', signal: new AbortController().signal }) as ToolCtx)
    return { isError: got.isError, structuredContent: got.structuredContent, text: got.content.map((x) => ('text' in x ? x.text : '')).join('\n') }
  }
  const last = () => outbox.store.list({}).at(-1)!
  const press = (row: { id: string }): Promise<OutboxItem> => outbox.send({ at: 'host', id: row.id })
  const rosters = (lib: string, name: string, files: number): string => {
    const at = join(lib, 'General', name)
    mkdirSync(join(at, 'Spring', 'Empty'), { recursive: true })
    writeFileSync(join(at, 'Spring', 'Captains.docx'), bytes(40_000, 1))
    for (let i = 1; i < files; i++) writeFileSync(join(at, `Clip ${i}.mp4`), bytes(5 * 1024 * 1024, 10 + i))
    return at
  }

  const places = ((await call('files_places', {})).structuredContent as { places?: { place: string; name: string; host?: string }[] }).places ?? []
  // A library's channel as its own place where it has channels, else the folder in it by its path.
  const at = (host: string, channel: string): { place?: string; path: string } => {
    const lib = places.filter((x) => (host === BOX ? !x.host : x.host === host) && x.name.startsWith('Esports Staff'))
    const own = lib.find((x) => x.name.endsWith(`, ${channel}`))
    return own ? { place: own.place, path: '' } : { place: lib[0]?.place, path: channel }
  }
  const source = (host: string, name: string) => {
    const w = at(host, 'General')
    return { place: w.place, host, paths: [w.path ? `${w.path}/${name}` : name] }
  }
  const dest = (host: string) => {
    const w = at(host, 'Events')
    return { to: { place: w.place, host, ...(w.path ? { path: w.path } : {}) } }
  }
  say("the thread names the PC's library on R: and the box's", !!at(PC, 'General').place && !!at(BOX, 'General').place, places)

  try {
    // 1. A copy of the PC's folder on R: into the box's library: walked on R:, carried whole.
    const from = rosters(pc.team, 'TempCode proof Rosters', 3)
    const held = await call('files_copy', { ...source(PC, 'TempCode proof Rosters'), ...dest(BOX) })
    say('a folder on R: is held as one act, its card counting what the walk of R: found', /^Held as item/.test(held.text) && /TempCode proof Rosters \(3 files, 10 MB in all; the largest, Clip \d\.mp4, 5 MB\)/.test(last()?.summary ?? ''), last()?.summary ?? held.text)
    if (!last()) throw new Error(held.text)
    const copied = await press(last())
    say('his press copies it whole off R:, its empty folder made, names kept', copied.state === 'sent' && tree(join(box.team, 'Events', 'TempCode proof Rosters')).join() === tree(from).join() && tree(from).includes('Spring/Empty/'), [copied.state, copied.result?.summary ?? copied.error])

    // 2. The other way: the box's folder into R:, its folders made on R: by Windows.
    const back = rosters(box.team, 'TempCode proof Back', 2)
    await call('files_copy', { ...source(BOX, 'TempCode proof Back'), ...dest(PC) })
    const into = await press(last())
    say('a folder copied onto R: lands whole there, every folder made on R:', into.state === 'sent' && tree(join(pc.team, 'Events', 'TempCode proof Back')).join() === tree(back).join(), [into.state, into.result?.summary ?? into.error, tree(join(pc.team, 'Events', 'TempCode proof Back'))])

    // 3. A move off R: (a library's own bin stood in): each original only after its copy, then R:'s folders pruned.
    const moving = rosters(pc.team, 'TempCode proof Moving', 3)
    const before = tree(moving)
    const binned: string[] = []
    setSystemBin({ put: async (path) => (binned.push(path), rmSync(path), null) })
    await call('files_move', { ...source(PC, 'TempCode proof Moving'), ...dest(BOX) })
    const moved = await press(last())
    setSystemBin(null)
    // R: has no bin: each original goes for good there (a library elsewhere sends it to its bin).
    const gone = process.platform === 'win32' ? binned.length === 0 : binned.length === 3 && binned.every((b) => b.startsWith(`${moving}${sep}`))
    say("a move off R:: the box holds it whole, each original deleted on R: after its copy, R:'s folders gone once empty", moved.state === 'sent' && tree(join(box.team, 'Events', 'TempCode proof Moving')).join() === before.join() && !existsSync(moving) && gone, [moved.state, moved.result?.summary ?? moved.error, binned, tree(join(box.team, 'Events', 'TempCode proof Moving')), existsSync(moving) ? tree(moving) : 'gone'])

    // 4. A file changed on R: since the hold: stale, nothing goes.
    const stale = rosters(pc.team, 'TempCode proof Stale', 2)
    await call('files_copy', { ...source(PC, 'TempCode proof Stale'), ...dest(BOX) })
    writeFileSync(join(stale, 'Spring', 'Captains.docx'), 'other captains')
    const st = await press(last())
    say('a file changed on R: since the hold: stale whole, said by its path, nothing copied', st.state === 'stale' && /changed since: Spring\/Captains\.docx/.test(st.error ?? '') && !existsSync(join(box.team, 'Events', 'TempCode proof Stale')), [st.state, st.error])

    // 5. A file over 1 GB on R:, sparse: refused by name before anything is held.
    const big = rosters(pc.team, 'TempCode proof Big', 1)
    truncateSync((writeFileSync(join(big, 'Day 1.mp4'), ''), join(big, 'Day 1.mp4')), 2 * 1024 ** 3)
    const refused = await call('files_move', { ...source(PC, 'TempCode proof Big'), ...dest(BOX) })
    say('a file over 1 GB inside a folder on R: refuses the folder by that file, before anything is held', !!refused.isError && /^TempCode proof Big\/Day 1\.mp4 is 2\.0 GB/.test(refused.text), refused.text)

    // 6. A cut part-way, the PC's end gone at the second file: what landed whole, the rest on the next press alone.
    const cutFrom = rosters(box.team, 'TempCode proof Cut', 4)
    await call('files_copy', { ...source(BOX, 'TempCode proof Cut'), ...dest(PC) })
    const row = last()
    let down = false
    let n = 0
    cut = (verb, p) => (down ||= verb === 'carryPut' && p.offset === 0 && ++n === 2)
    const out = await press(row)
    const landed = tree(join(pc.team, 'Events', 'TempCode proof Cut')).filter((l) => !l.endsWith('/'))
    say('a cut part-way: one file landed whole on R:, the row says three did not go', out.state === 'failed' && landed.length === 1 && tree(cutFrom).includes(landed[0]!) && /^1 of 4 files of TempCode proof Cut was copied .*; 3 files did not go: /.test(out.error ?? ''), [out.state, out.error, landed])
    cut = null
    puts = []
    const again = await press(row)
    say('a second press carries only the three missing, and the folder on R: is whole', again.state === 'sent' && puts.length === 3 && tree(join(pc.team, 'Events', 'TempCode proof Cut')).join() === tree(cutFrom).join(), [again.state, again.result?.summary ?? again.error, puts.length])
  } catch (err) {
    say('the run reached its end', false, err instanceof Error ? err.stack : String(err))
  } finally {
    setThreadsMayWrite(false)
    for (const [what, end] of [['box', () => box.close()], ['pc', () => pc.close()], ['R:', () => rmSync(drive, { recursive: true, force: true })]] as const) {
      try {
        end()
      } catch (err) {
        say(`${what} cleared`, false, err instanceof Error ? err.message : String(err))
      }
    }
  }
  console.log(failed ? `PROOF FAILED ${failed}` : 'PROOF OK')
  // Nothing of the proof may keep it running (a watch, a timer): its answer is all.
  process.exit(failed)
}
void main()
