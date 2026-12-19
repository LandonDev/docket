/**
 * A held copy between two of his computers (docs/agents/work-files.md "Between two computers"), on two isolated
 * instances of the BUILT tree: "box" (headless, the Work workspace, the thread and the Outbox) and "mac" (headless, a
 * dummy OneDrive library under its own HOME), mac linked to box with a client key minted for the run and its bridge
 * letting box read and run, as his Mac's is. The thread's tools are called as its bridge calls them (`app.workCall`).
 *
 *  1. A copy of mac's file into box's library is held, its card naming both ends; his press carries it, the bytes the same.
 *  2. A copy of a 24 MB file of box's library into mac's, in pieces: the same bytes; nothing staged on either side after.
 *  3. A file changed on its computer after it was held: the press is stale and copies nothing.
 *  4. A name taken in the folder since it was held: stale, the file there left as it was.
 *  5. A file over 1 GB (90 GB, sparse) is refused when the thread asks, before anything goes.
 *  6. A move of mac's file into box's library: the copy checked on box, then the original to mac's own bin (a stand-in
 *     `gio trash` on mac's PATH, the OS's bin call: this machine has none); one mac's bin refuses is said as copied,
 *     its original kept; a move of a file of box's own workspace folder into mac's library sends that one to Trash.
 *  7. His own window's press (box's local socket, as his window on the box): a copy of mac's file into box's library,
 *     and a move of box's file into mac's, its original to box's bin; each is `work.files.carry`, asked first.
 *  8. The link cut mid-copy (mac stopped while its pieces arrive): the row says mac is not reachable and nothing
 *     changed, mac's library holds no part of it, mac's next start removes what it staged; mac back, a press copies it.
 *  9. Folders: a copy of mac's folder into box's library whole (its card counting files, the largest named; files
 *     checked, an empty folder made, names kept); a folder holding a file over 1 GB refused by that file's name before
 *     anything is held; a file added after the hold: stale, nothing copied; a move of box's folder into mac's library,
 *     each original to box's bin, the folder itself gone once empty; his window's folder copy; the link cut part-way
 *     through a folder of eight files (mac stopped): what landed under its name is whole (one stopped as it landed
 *     stands only under a temporary name, gone at mac's next start), the row says how many did not go, and mac back,
 *     a second press carries only those (the landed files' inodes unchanged).
 *
 * Run: env -u ELECTRON_RUN_AS_NODE bun scripts/e2e-files-carry.ts   (electron-vite build first)
 * Dummy files only, named "TempCode proof …". Nothing here touches the installed app, a real HOME or the box's service.
 */
import './lib/asOwner'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { OutboxItem } from '../src/shared/contract-work-outbox'
import { E2E_APP_TOKEN_SEED, withAppToken } from './lib/appToken'
import { freePort, proofRpc } from './e2e-work-lib'

const REPO = resolve(import.meta.dir, '..')
const WORK_SEED = randomBytes(32).toString('hex')
const workToken = (sessionId: string): string => createHmac('sha256', Buffer.from(WORK_SEED, 'hex')).update(sessionId).digest('base64url')
const KEEP = process.env.TC_E2E_KEEP === '1'
let failures = 0
let passes = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? ` — ${detail}` : ''}`)
  if (ok) passes++
  else failures++
  return ok
}
const log = (m: string): void => console.log(`      ${m}`)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
if (!existsSync(join(REPO, 'out', 'main', 'index.js'))) {
  console.error('out/main is missing: run electron-vite build first')
  process.exit(2)
}
const root = Bun.spawnSync(['realpath', mkdtempSync(join(tmpdir(), 'tc-files-carry-e2e-'))]).stdout.toString().trim()
type Inst = { name: string; home: string; data: string; tmp: string; work: string; remote: number; log: string; proc?: ChildProcess }
const mk = async (name: string): Promise<Inst> => {
  const home = join(root, `${name}-home`)
  const inst: Inst = { name, home, data: join(root, `${name}-data`), tmp: join(root, `${name}-tmp`), work: join(home, 'work'), remote: await freePort(), log: join(root, `${name}.log`) }
  for (const d of [inst.home, inst.data, inst.tmp, inst.work]) mkdirSync(d, { recursive: true })
  return inst
}
const mac = await mk('mac')
const box = await mk('box')

// A library on each, dummy files only: mac's team "Esports Staff", box's team "RecWell".
const macLib = join(mac.home, 'Library', 'CloudStorage', 'OneDrive-dummy.edu-Esports Staff - Documents')
const boxLib = join(box.home, 'Library', 'CloudStorage', 'OneDrive-dummy.edu-RecWell - Documents')
for (const dir of [join(macLib, 'General'), join(boxLib, 'Sport Programs'), join(mac.home, 'Library', 'CloudStorage', 'OneDrive-dummy.edu'), join(box.home, 'Library', 'CloudStorage', 'OneDrive-dummy.edu')]) mkdirSync(dir, { recursive: true })
const bytes = (n: number, seed: number): Buffer => {
  const b = Buffer.alloc(n)
  for (let i = 0; i < n; i += 4096) b.writeUInt32LE((i * 2654435761 + seed) >>> 0, i)
  return b
}
writeFileSync(join(macLib, 'General', 'TempCode proof plan.docx'), bytes(300 * 1024, 1))
writeFileSync(join(macLib, 'General', 'TempCode proof changed.docx'), bytes(1000, 2))
writeFileSync(join(macLib, 'General', 'TempCode proof taken.docx'), bytes(1000, 3))
writeFileSync(join(macLib, 'General', 'TempCode proof move.docx'), bytes(5000, 6))
writeFileSync(join(macLib, 'General', 'TempCode proof keep.docx'), bytes(5000, 7))
writeFileSync(join(macLib, 'General', 'TempCode proof window.docx'), bytes(7000, 8))
writeFileSync(join(boxLib, 'Sport Programs', 'TempCode proof window move.pptx'), bytes(9 * 1024 * 1024, 10))
// mac's bin: the OS call Docket makes on Linux (`gio trash -- path`), stood in for; it refuses a file named "keep".
const fakeBin = join(root, 'mac-bin')
mkdirSync(fakeBin, { recursive: true })
writeFileSync(join(fakeBin, 'gio'), '#!/bin/sh\n[ "$1" = trash ] || exit 2\nshift; [ "$1" = -- ] && shift\ncase "$1" in *keep*) echo "The bin refused it" >&2; exit 1;; esac\nmkdir -p "$HOME/.local/share/Trash/files" && mv "$1" "$HOME/.local/share/Trash/files/"\n', { mode: 0o755 })
writeFileSync(join(boxLib, 'Sport Programs', 'TempCode proof highlights.mp4'), bytes(24 * 1024 * 1024 + 77, 4))
writeFileSync(join(boxLib, 'Sport Programs', 'TempCode proof cut.mp4'), bytes(120 * 1024 * 1024, 5))
truncateSync((writeFileSync(join(macLib, 'General', 'TempCode proof 90 GB.mp4'), ''), join(macLib, 'General', 'TempCode proof 90 GB.mp4')), 90 * 1024 ** 3)
// Folders: a tree of mac's, one to go stale, one too big; box's tree to move and its eight files to cut part-way.
const rosters = join(macLib, 'General', 'TempCode proof Rosters')
for (const dir of ['Spring', 'Empty', 'Fall/Late']) mkdirSync(join(rosters, dir), { recursive: true })
writeFileSync(join(rosters, 'Spring', 'Captains.docx'), bytes(40_000, 11))
writeFileSync(join(rosters, 'Fall', 'Late', 'Fall roster.xlsx'), bytes(3 * 1024 * 1024, 12))
writeFileSync(join(rosters, 'Read me.txt'), 'dummy')
mkdirSync(join(macLib, 'General', 'TempCode proof Stale'), { recursive: true })
writeFileSync(join(macLib, 'General', 'TempCode proof Stale', 'One.docx'), bytes(2000, 13))
mkdirSync(join(macLib, 'General', 'TempCode proof Big'), { recursive: true })
writeFileSync(join(macLib, 'General', 'TempCode proof Big', 'Small.docx'), bytes(2000, 14))
truncateSync((writeFileSync(join(macLib, 'General', 'TempCode proof Big', 'TempCode proof 2 GB.mp4'), ''), join(macLib, 'General', 'TempCode proof Big', 'TempCode proof 2 GB.mp4')), 2 * 1024 ** 3)
const moving = join(boxLib, 'Sport Programs', 'TempCode proof Moving')
mkdirSync(join(moving, 'Inner', 'Empty'), { recursive: true })
writeFileSync(join(moving, 'Top.docx'), bytes(6000, 15))
writeFileSync(join(moving, 'Inner', 'Deep.pptx'), bytes(2 * 1024 * 1024, 16))
const cutTree = join(boxLib, 'Sport Programs', 'TempCode proof Cut folder')
mkdirSync(cutTree, { recursive: true })
for (let i = 1; i <= 8; i++) writeFileSync(join(cutTree, `Clip ${i}.mp4`), bytes(40 * 1024 * 1024, 20 + i))
/** Every file under a folder, by its path inside it, with its sha. */
const treeOf = (dir: string): Map<string, string> => {
  const out = new Map<string, string>()
  const walk = (at: string, rel: string): void => {
    for (const e of readdirSync(at, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        out.set(`${r}/`, '')
        walk(join(at, e.name), r)
      } else out.set(r, sha(join(at, e.name)))
    }
  }
  if (existsSync(dir)) walk(dir, '')
  return out
}
const sameTree = (a: Map<string, string>, b: Map<string, string>): boolean => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)
const sha = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')
const carried = (inst: Inst): string[] => {
  const dir = join(inst.data, 'work-files', 'carry')
  return existsSync(dir) ? readdirSync(dir) : []
}

function launch(inst: Inst): void {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    HOME: inst.home,
    TMPDIR: inst.tmp,
    WINVM_DIR: `${inst.data}/no-vm`,
    TEMP_CODE_USER_DATA: inst.data,
    TEMP_CODE_APP_TOKEN_SEED: E2E_APP_TOKEN_SEED,
    TEMP_CODE_HEADLESS: '1',
    TEMP_CODE_REMOTE_PORT: String(inst.remote),
    TEMP_CODE_ALIAX_DATA_DIR: join(inst.data, 'aliax'),
    TEMP_CODE_CLAIM_SHIM: '0',
    TEMP_CODE_FAKE_PROVIDERS: 'http://127.0.0.1:9',
    TEMP_CODE_WORK_ROOT: inst.work,
    TEMP_CODE_WORK_TOKEN_SEED: WORK_SEED,
    AGENT_CLI_CREDENTIAL_STORE: 'file',
    NODE_ENV: 'production',
    SHELL: '/bin/bash',
    PATH: `${fakeBin}:${process.env.PATH ?? ''}`
  }
  for (const key of Object.keys(env)) if (/^TEMP_CODE_(HUB|APNS|DEBUG)_/.test(key)) delete env[key]
  delete env.ELECTRON_RUN_AS_NODE
  rmSync(join(inst.data, 'server.json'), { force: true })
  const electron = join(REPO, 'node_modules', '.bin', 'electron')
  const argv = ['xvfb-run', '-a', '-s', '-screen 0 1280x800x24 -nolisten tcp', 'dbus-run-session', '--', electron, '.']
  const proc = spawn(argv[0]!, argv.slice(1), { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  proc.stdout?.on('data', (c: Buffer) => appendFileSync(inst.log, c))
  proc.stderr?.on('data', (c: Buffer) => appendFileSync(inst.log, c))
  inst.proc = proc
}
function stop(inst: Inst): void {
  if (!inst.proc?.pid) return
  try {
    process.kill(-inst.proc.pid, 'SIGKILL')
  } catch {
    // gone already
  }
  inst.proc = undefined
}
async function until(label: string, ms: number, test: () => Promise<boolean> | boolean): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await test()) return true
    } catch {
      // not yet
    }
    await sleep(250)
  }
  log(`gave up waiting: ${label}`)
  return false
}
const portOf = (inst: Inst): number => (JSON.parse(readFileSync(join(inst.data, 'server.json'), 'utf8')) as { port: number }).port
const rpc = <T = unknown>(inst: Inst, method: string, params: unknown = {}, timeoutMs = 120_000): Promise<T> => proofRpc<T>(portOf(inst), method, withAppToken(method, params), timeoutMs)
const up = (inst: Inst): Promise<boolean> => until(`${inst.name} up`, 120_000, async () => existsSync(join(inst.data, 'server.json')) && !!(await rpc(inst, 'remote.status', {}, 3000)))

let keyId: string | null = null
const cleanup = async (): Promise<void> => {
  try {
    if (keyId) await rpc(box, 'remote.keys.revoke', { id: keyId }, 5000)
  } catch {
    // box gone
  }
  stop(mac)
  stop(box)
  await sleep(1000)
  if (!KEEP && failures === 0) rmSync(root, { recursive: true, force: true })
  else log(`left for inspection: ${root}`)
}
process.on('SIGINT', () => void cleanup().then(() => process.exit(130)))

try {
  launch(mac)
  launch(box)
  if (!check('both instances up', (await up(mac)) && (await up(box)))) throw new Error(`logs ${mac.log} ${box.log}`)
  const macId = (await rpc<{ environmentId: string }>(mac, 'remote.status')).environmentId
  const boxId = (await rpc<{ environmentId: string }>(box, 'remote.status')).environmentId
  log(`mac ${macId}, box ${boxId}; logs ${mac.log} ${box.log}`)
  await rpc(mac, 'work.set', { enabled: true })
  await rpc(box, 'work.set', { enabled: true })
  const ws = await rpc<{ id: string; path: string }>(box, 'workspace.create', { kind: 'work', sector: 'purdue', name: 'E2E files carry' })
  await rpc(box, 'work.workspace.set', { workspaceId: ws.id, patch: { mayUseDesktop: [macId] } })
  const key = await rpc<{ token: string; id?: string; key?: { id: string } }>(box, 'remote.keys.create', { name: 'files carry (e2e)', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'] })
  keyId = key.id ?? key.key?.id ?? null
  await rpc(mac, 'remote.environments.add', { url: `http://127.0.0.1:${box.remote}`, key: key.token, name: 'box' })
  const linked = await until('mac registers on box', 90_000, async () => (await rpc<{ environmentId: string; registered: boolean }[]>(mac, 'macBridge.policy.get')).some((p) => p.environmentId === boxId && p.registered))
  if (!check("mac's link registered on box", linked)) throw new Error('no link')
  await rpc(mac, 'macBridge.policy.set', { environmentId: boxId, policy: 'read+run' })

  const thread = await rpc<{ id: string }>(box, 'session.create', { workspaceId: ws.id, cwd: ws.path, threadType: 'chat', title: 'TempCode proof carry' })
  let calls = 0
  const tool = (name: string, args: Record<string, unknown>) =>
    rpc<{ content?: { text?: string }[]; isError?: boolean; structuredContent?: unknown }>(box, 'app.workCall', { sessionId: thread.id, token: workToken(thread.id), call: ++calls, tool: name, args }, 300_000).catch((err: Error) => ({ content: [{ text: err.message }], isError: true }))
  const text = (r: { content?: { text?: string }[] }): string => (r.content ?? []).map((c) => c.text ?? '').join('\n')
  const items = async (): Promise<OutboxItem[]> => (await rpc<{ items: OutboxItem[] }>(box, 'work.outbox.list', { show: 'all' })).items
  const newest = async (): Promise<OutboxItem | undefined> => (await items()).filter((i) => i.kind === 'file.act').sort((a, b) => (b.n ?? 0) - (a.n ?? 0))[0]
  const press = (item: OutboxItem, again = false) => rpc<OutboxItem>(box, 'work.outbox.send', { ref: item.ref, ...(again ? { again: true } : {}) }, 600_000)

  const places = (await tool('files_places', {})).structuredContent as { places?: { place: string; name: string; host?: string }[] } | undefined
  const general = places?.places?.find((p) => p.name.endsWith('General') && p.host === macId)
  // box's library reads as one place; its folder Sport Programs is named by its path in it.
  const sport = places?.places?.find((p) => p.name.startsWith('RecWell') && !p.host)
  if (!check("the thread names mac's General and box's Sport Programs", !!general && !!sport, JSON.stringify(places?.places))) throw new Error('no places')

  // 1. mac → box
  const held = await tool('files_copy', { place: general!.place, host: macId, paths: ['TempCode proof plan.docx'], to: { place: sport!.place, path: 'Sport Programs', host: boxId } })
  check('a copy from mac into box is held, not run', /^Held as item/.test(text(held)) && !existsSync(join(boxLib, 'Sport Programs', 'TempCode proof plan.docx')), text(held))
  const one = (await newest())!
  check("its card names both ends and who can open each", /^Copy TempCode proof plan\.docx from .*General.* to .*Sport Programs.*\. .*can open it\. .*can open it where it is now\./.test(one.summary), one.summary)
  const t0 = Date.now()
  const sent = await press(one)
  check('his press copies it', sent.state === 'sent' && sha(join(boxLib, 'Sport Programs', 'TempCode proof plan.docx')) === sha(join(macLib, 'General', 'TempCode proof plan.docx')), `${sent.state} ${sent.error ?? ''}`)
  log(`300 KB mac → box in ${Date.now() - t0} ms`)

  // 2. box → mac, 24 MB in pieces
  await tool('files_copy', { place: sport!.place, paths: ['Sport Programs/TempCode proof highlights.mp4'], to: { place: general!.place, host: macId } })
  const t1 = Date.now()
  const big = await press((await newest())!)
  const ms = Date.now() - t1
  check('a 24 MB copy from box into mac lands whole, byte for byte', big.state === 'sent' && sha(join(macLib, 'General', 'TempCode proof highlights.mp4')) === sha(join(boxLib, 'Sport Programs', 'TempCode proof highlights.mp4')), `${big.state} ${big.error ?? ''}`)
  log(`24 MB box → mac in ${ms} ms (${(24 / (ms / 1000)).toFixed(1)} MB/s on this machine's loopback)`)
  check('nothing waits staged on either computer after', carried(box).length === 0 && carried(mac).length === 0, `${carried(box)} ${carried(mac)}`)

  // 3. changed after it was held
  await tool('files_copy', { place: general!.place, host: macId, paths: ['TempCode proof changed.docx'], to: { place: sport!.place, path: 'Sport Programs', host: boxId } })
  const changed = (await newest())!
  writeFileSync(join(macLib, 'General', 'TempCode proof changed.docx'), bytes(2000, 9))
  const stale = await press(changed)
  check('a file changed on its computer after it was held: stale, nothing copied', stale.state === 'stale' && !existsSync(join(boxLib, 'Sport Programs', 'TempCode proof changed.docx')), `${stale.state} ${stale.error}`)

  // 4. the name taken since
  await tool('files_copy', { place: general!.place, host: macId, paths: ['TempCode proof taken.docx'], to: { place: sport!.place, path: 'Sport Programs', host: boxId } })
  const taken = (await newest())!
  writeFileSync(join(boxLib, 'Sport Programs', 'TempCode proof taken.docx'), 'theirs')
  const takenOut = await press(taken)
  check('a name taken in the folder since: stale, the file there as it was', takenOut.state === 'stale' && readFileSync(join(boxLib, 'Sport Programs', 'TempCode proof taken.docx'), 'utf8') === 'theirs', `${takenOut.state} ${takenOut.error}`)

  // 5. 90 GB
  const huge = await tool('files_copy', { place: general!.place, host: macId, paths: ['TempCode proof 90 GB.mp4'], to: { place: sport!.place, path: 'Sport Programs', host: boxId } })
  check('a 90 GB file is refused in words before anything goes', !!huge.isError && /is over 1 GB, too big to copy between computers/.test(text(huge)), text(huge))

  // 6. moves
  await tool('files_move', { place: general!.place, host: macId, paths: ['TempCode proof move.docx'], to: { place: sport!.place, path: 'Sport Programs', host: boxId } })
  const move = (await newest())!
  check("a move's card names both ends", /^Move TempCode proof move\.docx from .*General.* to .*Sport Programs/.test(move.summary), move.summary)
  const moved = await press(move)
  check("his press moves it: box holds it, mac's original went to mac's own bin", moved.state === 'sent' && /^Moved: TempCode proof move\.docx\.$/.test(moved.result?.summary ?? '') && existsSync(join(boxLib, 'Sport Programs', 'TempCode proof move.docx')) && !existsSync(join(macLib, 'General', 'TempCode proof move.docx')) && existsSync(join(mac.home, '.local', 'share', 'Trash', 'files', 'TempCode proof move.docx')), `${moved.state} ${moved.result?.summary ?? moved.error}`)
  await tool('files_move', { place: general!.place, host: macId, paths: ['TempCode proof keep.docx'], to: { place: sport!.place, path: 'Sport Programs', host: boxId } })
  const kept = await press((await newest())!)
  check("a move whose original mac's bin refuses: copied, the original kept, and said so", kept.state === 'sent' && /^Copied, but the original stayed on .*TempCode proof keep\.docx/.test(kept.result?.summary ?? '') && existsSync(join(boxLib, 'Sport Programs', 'TempCode proof keep.docx')) && existsSync(join(macLib, 'General', 'TempCode proof keep.docx')), `${kept.state} ${kept.result?.summary ?? kept.error}`)
  writeFileSync(join(ws.path, 'TempCode proof own.txt'), 'his own notes')
  await tool('files_move', { place: 'folder', paths: ['TempCode proof own.txt'], to: { place: general!.place, host: macId } })
  const own = await press((await newest())!)
  const trash = await rpc<{ entries: { name: string }[] }>(box, 'work.files.list', { workspaceId: ws.id, at: { at: 'place', id: 'trash' } })
  check("a move of box's own file into mac's library: mac has it, box's original in Trash", own.state === 'sent' && readFileSync(join(macLib, 'General', 'TempCode proof own.txt'), 'utf8') === 'his own notes' && !existsSync(join(ws.path, 'TempCode proof own.txt')) && trash.entries.some((e) => e.name === 'TempCode proof own.txt'), `${own.state} ${own.result?.summary ?? own.error}`)

  // 7. his own window
  const winCopy = await rpc<{ entries: { name: string }[]; summary: string }>(box, 'work.files.carry', { workspaceId: ws.id, verb: 'copy', refs: [{ at: 'file', host: macId, path: join(macLib, 'General', 'TempCode proof window.docx') }], to: { at: 'file', host: boxId, path: join(boxLib, 'Sport Programs') }, op: `op-${Date.now()}`, asked: true }, 300_000).catch((err: Error) => ({ entries: [], summary: err.message }))
  check("his window's copy from mac into box", winCopy.summary === 'Copied: TempCode proof window.docx.' && sha(join(boxLib, 'Sport Programs', 'TempCode proof window.docx')) === sha(join(macLib, 'General', 'TempCode proof window.docx')), winCopy.summary)
  const notAsked = await rpc(box, 'work.files.carry', { workspaceId: ws.id, verb: 'copy', refs: [{ at: 'file', host: macId, path: join(macLib, 'General', 'TempCode proof window.docx') }], to: { at: 'file', host: boxId, path: boxLib }, op: `op-${Date.now()}-2` }).then(() => 'went', (err: Error) => err.message)
  check('his window must ask first', /the window asks before this change/.test(notAsked), notAsked)
  const winMove = await rpc<{ entries: { name: string }[]; summary: string }>(box, 'work.files.carry', { workspaceId: ws.id, verb: 'move', refs: [{ at: 'file', host: boxId, path: join(boxLib, 'Sport Programs', 'TempCode proof window move.pptx') }], to: { at: 'file', host: macId, path: join(macLib, 'General') }, op: `op-${Date.now()}-3`, asked: true }, 300_000).catch((err: Error) => ({ entries: [], summary: err.message }))
  check("his window's move of box's file into mac: mac has it whole, box's original in box's bin", winMove.summary === 'Moved: TempCode proof window move.pptx.' && existsSync(join(macLib, 'General', 'TempCode proof window move.pptx')) && !existsSync(join(boxLib, 'Sport Programs', 'TempCode proof window move.pptx')) && existsSync(join(box.home, '.local', 'share', 'Trash', 'files', 'TempCode proof window move.pptx')), winMove.summary)

  // 8. the link cut mid-copy: mac stopped while its pieces arrive
  await tool('files_copy', { place: sport!.place, paths: ['Sport Programs/TempCode proof cut.mp4'], to: { place: general!.place, host: macId } })
  const cutRow = (await newest())!
  const pressing = press(cutRow).catch((err: Error) => ({ state: 'error', error: err.message }) as unknown as OutboxItem)
  const staging = await until('mac stages pieces', 60_000, () => carried(mac).length > 0)
  stop(mac)
  const cutOut = await pressing
  check('mac stopped mid-copy: pieces were arriving', staging)
  check('the row says mac is not reachable and nothing changed', cutOut.state === 'failed' && !cutOut.outcomeUnknown && /not reachable now\. Nothing changed; press again\./.test(cutOut.error ?? ''), `${cutOut.state} ${cutOut.error} unknown=${cutOut.outcomeUnknown}`)
  check("mac's library holds no part of it", !existsSync(join(macLib, 'General', 'TempCode proof cut.mp4')))
  check('what mac staged waits in its private folder', carried(mac).length === 1, String(carried(mac)))
  launch(mac)
  check('mac back', await up(mac))
  await until('mac registers again', 90_000, async () => (await rpc<{ environmentId: string; registered: boolean }[]>(mac, 'macBridge.policy.get')).some((p) => p.environmentId === boxId && p.registered))
  check("mac's start removed what it had staged", carried(mac).length === 0, String(carried(mac)))
  const again = await until('the press goes through', 120_000, async () => {
    const now = (await items()).find((i) => i.ref.id === cutRow.ref.id)!
    if (now.state === 'sent') return true
    if (now.state === 'failed') await press(now).catch(() => undefined)
    return (await items()).find((i) => i.ref.id === cutRow.ref.id)!.state === 'sent'
  })
  const end = (await items()).find((i) => i.ref.id === cutRow.ref.id)!
  check('mac back, a press copies it whole', again && existsSync(join(macLib, 'General', 'TempCode proof cut.mp4')) && sha(join(macLib, 'General', 'TempCode proof cut.mp4')) === sha(join(boxLib, 'Sport Programs', 'TempCode proof cut.mp4')), `${end.state} ${end.error ?? ''}`)

  // 9. folders
  const rostersBefore = treeOf(rosters)
  const fHeld = await tool('files_copy', { place: general!.place, host: macId, paths: ['TempCode proof Rosters'], to: { place: sport!.place, path: 'Sport Programs', host: boxId } })
  const fRow = (await newest())!
  check("a folder of mac's is held as one act, its card counting files and naming the largest", /^Held as item/.test(text(fHeld)) && /TempCode proof Rosters \(3 files, 3 MB in all; the largest, Fall roster\.xlsx, 3 MB\)/.test(fRow.summary), `${text(fHeld)} | ${fRow.summary}`)
  const fSent = await press(fRow)
  const rostersThere = join(boxLib, 'Sport Programs', 'TempCode proof Rosters')
  check('his press copies it whole: every file checked, its empty folder made, names kept', fSent.state === 'sent' && /^Copied TempCode proof Rosters: 3 files into /.test(fSent.result?.summary ?? '') && sameTree(treeOf(rostersThere), rostersBefore) && sameTree(treeOf(rosters), rostersBefore), `${fSent.state} ${fSent.result?.summary ?? fSent.error} ${[...treeOf(rostersThere).keys()]}`)
  const bigOut = await tool('files_copy', { place: general!.place, host: macId, paths: ['TempCode proof Big'], to: { place: sport!.place, path: 'Sport Programs', host: boxId } })
  check('a folder holding a file over 1 GB is refused by that file, before anything is held', !!bigOut.isError && /TempCode proof Big\/TempCode proof 2 GB\.mp4 is 2\.0 GB/.test(text(bigOut)) && !existsSync(join(boxLib, 'Sport Programs', 'TempCode proof Big')), text(bigOut))
  await tool('files_copy', { place: general!.place, host: macId, paths: ['TempCode proof Stale'], to: { place: sport!.place, path: 'Sport Programs', host: boxId } })
  const sRow = (await newest())!
  writeFileSync(join(macLib, 'General', 'TempCode proof Stale', 'Late.docx'), 'added after the hold')
  const sOut = await press(sRow)
  check('a file added to the folder since the hold: stale whole, said by name, nothing copied', sOut.state === 'stale' && /added since: Late\.docx/.test(sOut.error ?? '') && !existsSync(join(boxLib, 'Sport Programs', 'TempCode proof Stale')), `${sOut.state} ${sOut.error}`)

  const movingBefore = treeOf(moving)
  await tool('files_move', { place: sport!.place, paths: ['Sport Programs/TempCode proof Moving'], to: { place: general!.place, host: macId } })
  const mOut = await press((await newest())!)
  const boxBin = join(box.home, '.local', 'share', 'Trash', 'files')
  check("a move of box's folder into mac's: mac holds it whole, each original in box's bin, the folder gone once empty", mOut.state === 'sent' && /^Moved TempCode proof Moving: 2 files into /.test(mOut.result?.summary ?? '') && sameTree(treeOf(join(macLib, 'General', 'TempCode proof Moving')), movingBefore) && !existsSync(moving) && existsSync(join(boxBin, 'Top.docx')) && existsSync(join(boxBin, 'Deep.pptx')), `${mOut.state} ${mOut.result?.summary ?? mOut.error}`)

  const wFolder = await rpc<{ summary: string }>(box, 'work.files.carry', { workspaceId: ws.id, verb: 'copy', refs: [{ at: 'file', host: macId, path: rosters }], to: { at: 'file', host: boxId, path: boxLib }, op: `op-${Date.now()}-4`, asked: true }, 300_000).catch((err: Error) => ({ summary: err.message }))
  check("his window's folder copy from mac into box, whole", wFolder.summary === 'Copied TempCode proof Rosters: 3 files.' && sameTree(treeOf(join(boxLib, 'TempCode proof Rosters')), rostersBefore), wFolder.summary)

  const cutBefore = treeOf(cutTree)
  const cutThere = join(macLib, 'General', 'TempCode proof Cut folder')
  await tool('files_copy', { place: sport!.place, paths: ['Sport Programs/TempCode proof Cut folder'], to: { place: general!.place, host: macId } })
  const cRow = (await newest())!
  const cPressing = press(cRow).catch((err: Error) => ({ state: 'error', error: err.message }) as unknown as OutboxItem)
  const some = await until('a file of the folder lands on mac', 120_000, () => [...treeOf(cutThere).keys()].length > 0)
  stop(mac)
  const cOut = await cPressing
  // A file stopped as it landed stands only under a name of its own (`~$tc-carry-….tmp`), never its real one.
  const half = (k: string): boolean => /^~\$tc-carry-[0-9a-f]{16}\.tmp$/.test(k)
  const landedFirst = [...treeOf(cutThere)].filter(([k]) => !half(k))
  const halves = [...treeOf(cutThere).keys()].filter(half)
  const whole = landedFirst.every(([k, v]) => cutBefore.get(k) === v)
  const m = /^(\d) of 8 files of TempCode proof Cut folder (?:was|were) copied into .*each checked there; (\d) files did not go: .*not reachable now\. Press again to carry the rest; what went stays\.( .+ may have landed as it stopped; the next press looks\.)?$/.exec(cOut.error ?? '')
  check('mac stopped part-way through the folder', some && landedFirst.length > 0 && landedFirst.length < 8, `${landedFirst.length} landed`)
  check('what landed under its name is whole', whole, JSON.stringify([...treeOf(cutThere).keys()]))
  // One whose last answer was lost may stand whole there, said as maybe.
  check('the row says how many landed and how many did not go', cOut.state === 'failed' && !!m && Number(m[1]) + Number(m[2]) === 8 && (m[3] ? landedFirst.length - Number(m[1]) <= 1 : landedFirst.length === Number(m[1])), `${cOut.state} ${cOut.error} ${landedFirst.length} landed, ${halves.length} half`)
  const inodes = new Map(landedFirst.map(([k]) => [k, statSync(join(cutThere, k)).ino]))
  launch(mac)
  check('mac back again', await up(mac))
  check("mac's start removed any file it had half-landed", [...treeOf(cutThere).keys()].filter(half).length === 0, `${halves.length} before`)
  await until('mac registers again', 90_000, async () => (await rpc<{ environmentId: string; registered: boolean }[]>(mac, 'macBridge.policy.get')).some((p) => p.environmentId === boxId && p.registered))
  const cAgain = await until('the second press goes through', 180_000, async () => {
    const now = (await items()).find((i) => i.ref.id === cRow.ref.id)!
    if (now.state === 'sent') return true
    if (now.state === 'failed') await press(now).catch(() => undefined)
    return (await items()).find((i) => i.ref.id === cRow.ref.id)!.state === 'sent'
  })
  const cEnd = (await items()).find((i) => i.ref.id === cRow.ref.id)!
  check('a second press carries the rest: the folder whole on mac', cAgain && sameTree(treeOf(cutThere), cutBefore), `${cEnd.state} ${cEnd.error ?? cEnd.result?.summary ?? ''}`)
  check('and only what was missing: what landed first was not written again', [...inodes].every(([k, ino]) => statSync(join(cutThere, k)).ino === ino))
} catch (err) {
  check('the run reached its end', false, err instanceof Error ? err.message : String(err))
} finally {
  console.log(`\n${passes} passed, ${failures} failed`)
  await cleanup()
  process.exit(failures ? 1 : 0)
}
