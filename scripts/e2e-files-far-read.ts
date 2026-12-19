/**
 * A thread reading and copying out of a place on another computer of his (docs/agents/work-files.md "Reading a file on
 * another computer", "Copying out"), on two isolated instances of the BUILT tree: "box" (headless, the Work workspace,
 * the thread) and "mac" (headless, a dummy OneDrive library and a folder he added, under its own HOME), mac linked to
 * box with a client key minted for the run and its bridge letting box READ only. The thread's tools are called as its
 * bridge calls them (`app.workCall`).
 *
 *  1. files_places says, for mac's folder he added, list yes, read yes, copy out yes.
 *  2. files_open of a workbook in that folder: a copy opens beside the thread, and sheet_read reads its cells the same as
 *     the same workbook in the thread's own folder.
 *  3. files_copy of it into the workspace's folder runs at once (no Outbox row): the bytes the same, an Undo named.
 *  4. His window on mac turns the switch off (`work.office.filesCopyOut`); the thread's next files_copy is refused naming
 *     the switch and where it is, and files_places says so.
 *  5. On again from his window: the next files_copy runs.
 *
 * Run: env -u ELECTRON_RUN_AS_NODE bun scripts/e2e-files-far-read.ts   (electron-vite build first)
 * Dummy files only, named "TempCode proof …". Nothing here touches the installed app, a real HOME or the box's service.
 */
import './lib/asOwner'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const root = Bun.spawnSync(['realpath', mkdtempSync(join(tmpdir(), 'tc-files-far-e2e-'))]).stdout.toString().trim()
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
// mac's folder he added (a division's reports, as R: Division Docs is on his PC): one dummy workbook, from the corpus.
const CORPUS = join(REPO, 'src', 'main', 'server', 'work', 'sheets', 'harness', 'corpus', 'formulas.xlsx')
const division = join(mac.home, 'TempCode proof Division Docs')
mkdirSync(division, { recursive: true })
writeFileSync(join(division, 'TempCode proof Budget.xlsx'), readFileSync(CORPUS))
// mac's bin: the OS call Docket makes on Linux (`gio trash -- path`), stood in for; it refuses a file named "keep".
const fakeBin = join(root, 'mac-bin')
mkdirSync(fakeBin, { recursive: true })
writeFileSync(join(fakeBin, 'gio'), '#!/bin/sh\n[ "$1" = trash ] || exit 2\nshift; [ "$1" = -- ] && shift\ncase "$1" in *keep*) echo "The bin refused it" >&2; exit 1;; esac\nmkdir -p "$HOME/.local/share/Trash/files" && mv "$1" "$HOME/.local/share/Trash/files/"\n', { mode: 0o755 })
const sha = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')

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
  const ws = await rpc<{ id: string; path: string }>(box, 'workspace.create', { kind: 'work', sector: 'purdue', name: 'E2E files far read' })
  await rpc(box, 'work.workspace.set', { workspaceId: ws.id, patch: { mayUseDesktop: [macId] } })
  const key = await rpc<{ token: string; id?: string; key?: { id: string } }>(box, 'remote.keys.create', { name: 'files far read (e2e)', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'] })
  keyId = key.id ?? key.key?.id ?? null
  await rpc(mac, 'remote.environments.add', { url: `http://127.0.0.1:${box.remote}`, key: key.token, name: 'box' })
  const linked = await until('mac registers on box', 90_000, async () => (await rpc<{ environmentId: string; registered: boolean }[]>(mac, 'macBridge.policy.get')).some((p) => p.environmentId === boxId && p.registered))
  if (!check("mac's link registered on box", linked)) throw new Error('no link')
  await rpc(mac, 'macBridge.policy.set', { environmentId: boxId, policy: 'read' })

  const thread = await rpc<{ id: string }>(box, 'session.create', { workspaceId: ws.id, cwd: ws.path, threadType: 'chat', title: 'TempCode proof far read' })
  let calls = 0
  const tool = (name: string, args: Record<string, unknown>) =>
    rpc<{ content?: { text?: string }[]; isError?: boolean; structuredContent?: unknown }>(box, 'app.workCall', { sessionId: thread.id, token: workToken(thread.id), call: ++calls, tool: name, args }, 300_000).catch((err: Error) => ({ content: [{ text: err.message }], isError: true }))
  const text = (r: { content?: { text?: string }[] }): string => (r.content ?? []).map((c) => c.text ?? '').join('\n')
  const items = async (): Promise<OutboxItem[]> => (await rpc<{ items: OutboxItem[] }>(box, 'work.outbox.list', { show: 'all' })).items

  // mac's folder he added: a share of a division's reports, as R: Division Docs is on his PC.
  await rpc(mac, 'work.office.filesSetRoots', { roots: [{ folder: division }] })
  writeFileSync(join(ws.path, 'TempCode proof control.xlsx'), readFileSync(CORPUS))
  const places = (await tool('files_places', {})).structuredContent as { places?: { place: string; name: string; host?: string; may?: { list: string; read: string; copyOut?: string } }[] } | undefined
  const docs = places?.places?.find((p) => p.host === macId && p.name.startsWith('TempCode proof Division Docs'))
  if (!check("the thread names mac's folder he added", !!docs, JSON.stringify(places?.places))) throw new Error('no place')
  check('files_places says list, read and copy out: yes', docs!.may?.list === 'yes' && /^yes/.test(docs!.may?.read ?? '') && /^yes/.test(docs!.may?.copyOut ?? ''), JSON.stringify(docs!.may))

  // 2. a far read
  const opened = await tool('files_open', { place: docs!.place, host: macId, path: 'TempCode proof Budget.xlsx' })
  const item = (opened.structuredContent as { item?: { id: string; kind: string } } | undefined)?.item
  check('files_open opens a copy of mac\'s workbook beside the thread, at mac\'s Read', !opened.isError && !!item && /from a copy of the file on/.test(text(opened)), text(opened))
  const far = await tool('sheet_read', { item: item?.id, range: 'A1:C6' })
  const own = await tool('sheet_read', { file: join(ws.path, 'TempCode proof control.xlsx'), range: 'A1:C6' })
  check('sheet_read reads its cells, the same as the same workbook in its own folder', !far.isError && text(far).length > 0 && text(far).split('\n').slice(1).join('\n') === text(own).split('\n').slice(1).join('\n'), `${text(far)} | ${text(own)}`)

  // 3. a copy out, at once
  const before = (await items()).length
  const copied = await tool('files_copy', { place: docs!.place, host: macId, paths: ['TempCode proof Budget.xlsx'], to: { place: 'folder', host: boxId } })
  check('files_copy into the workspace\'s folder runs at once, an Undo named, nothing held', !copied.isError && /Undo: files_undo/.test(text(copied)) && (await items()).length === before && existsSync(join(ws.path, 'TempCode proof Budget.xlsx')) && sha(join(ws.path, 'TempCode proof Budget.xlsx')) === sha(join(division, 'TempCode proof Budget.xlsx')), text(copied))

  // 4. his window turns it off
  await rpc(mac, 'work.office.filesCopyOut', { folder: division, on: false })
  const refused = await tool('files_copy', { place: docs!.place, host: macId, paths: ['TempCode proof Budget.xlsx'], to: { place: 'folder', host: boxId } })
  check('with it off the next copy is refused naming the switch and where it is', !!refused.isError && /^Copying out of TempCode proof Division Docs is off\. The owner can turn it on in Settings → Work → Files → TempCode proof Division Docs\.$/.test(text(refused)), text(refused))
  const said = ((await tool('files_places', {})).structuredContent as { places: { name: string; host?: string; may?: { copyOut?: string } }[] }).places.find((p) => p.host === macId && p.name.startsWith('TempCode proof Division Docs'))
  check('files_places says it is off, and why', /^no: Copying out of TempCode proof Division Docs is off/.test(said?.may?.copyOut ?? ''), JSON.stringify(said?.may))

  // 5. on again
  await rpc(mac, 'work.office.filesCopyOut', { folder: division, on: true })
  const again = await tool('files_copy', { place: docs!.place, host: macId, paths: ['TempCode proof Budget.xlsx'], to: { place: 'folder', host: boxId } })
  check('on again, the next copy runs (under the next free name)', !again.isError && existsSync(join(ws.path, 'TempCode proof Budget 2.xlsx')), text(again))
} catch (err) {
  check('the run reached its end', false, err instanceof Error ? err.message : String(err))
} finally {
  console.log(`\n${passes} passed, ${failures} failed`)
  await cleanup()
  process.exit(failures ? 1 : 0)
}
