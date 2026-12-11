#!/usr/bin/env bun
/**
 * The Windows build, end to end, in the rig (docs/agents/windows-vm.md): a
 * silent install with no admin, the Windows frame, Ctrl keys, the bundled
 * Claude CLI, and an update from 1.0.N-1 to 1.0.N off a local feed. Run on
 * the box, through `bun scripts/e2e-updater.ts --win`.
 *
 *   bun scripts/e2e-updater.ts --win              build both copies, start the rig, drive, stop it
 *   bun scripts/e2e-updater.ts --win --reuse      keep the builds under ROOT, redrive
 *   bun scripts/e2e-updater.ts --win --rig-up     the rig is up and yours: use it, leave it running
 *   bun scripts/e2e-updater.ts --win --busy       restart with the bundled claude.exe running out of the install folder
 *   bun scripts/e2e-updater.ts --win --build-only build and check both copies, leave the rig alone
 *   bun scripts/e2e-updater.ts --win --no-vite    out/ is already built: pack it as it is
 *   bun scripts/e2e-updater.ts --win --rename     across the rename: TempCodeE2E 1.0.N-1 → DocketE2E 1.0.N
 *   bun scripts/e2e-updater.ts --win --idle       keep running and update when idle (plan two's G4), no click
 *   bun scripts/e2e-updater.ts --win --idle --locked   the same with the screen locked while it waits
 *
 * What it does:
 *   1. Builds out/ (electron-vite), stages the win32 Claude CLI (scripts/win-stage.ts), builds
 *      tc-computer.exe (scripts/build-tc-computer-win.ts), and packs
 *      the tree twice with electron-builder on the Windows config, unsigned: once at 1.0.N-1 ("old")
 *      and once at 1.0.N ("new"). Both carry app id dev.landon.tempcode.e2e, product name
 *      DocketE2E and a `tempcodeHarness` block (src/main/harness.ts) naming their userData, CDP
 *      port and feed, so the app the installer starts again comes up isolated too. Each packed app
 *      passes the release check (`win-stage.ts check-app`).
 *   2. Serves latest.yml, the new installer and its blockmap from 127.0.0.1:9231 on the box. One
 *      SSH connection carries that port into the guest (-R) and the guest's CDP port out (-L):
 *      the guest's firewall keeps the box's loopback shut, and Chromium's debug port listens on
 *      the guest's own loopback, where QEMU's forward does not reach.
 *   3. As tcuser, the standard user: copies the old installer in and runs it with /S over SSH,
 *      in session 0, where no UAC prompt could be answered. Then starts the app on the desktop.
 *   4. Over CDP: the platform is win32, the bar leaves the caption room and draws no controls of
 *      ours, Ctrl+, opens Settings and its key list reads Ctrl with no ⌘ anywhere; the bundled
 *      claude.exe answers --version; then check → download → restart.
 *   5. Asserts: the old app quit, the folder holds 1.0.N, the relaunched app answers 1.0.N with
 *      no pending update and no failure, and with --busy that the children alive before the
 *      restart are gone.
 *
 * --idle turns "Open at login and keep running" on (keeper.set): the login item, the scheduled task and its
 * helper are there for the standard user with no admin, and the copy ended by force comes back within the task's
 * minute. It then turns "Update when idle" on, downloads the release, minimizes the window (with --locked, locks the
 * screen) and presses nothing: nothing installs inside the two quiet minutes, then the installer runs silent (the
 * install hold stands meanwhile), starts the new copy, and the keeper is still on there: its task brings the new
 * copy back after a forced end too. Last, keeper.set off takes the task and the Run value away.
 *
 * --rename builds the old copy under the product name the app had (TempCodeE2E) and the new one
 * under the one it has (DocketE2E), same app id, so the same NSIS GUID, and records what a person
 * would see after the update: the install folder and the programs in it, every Start menu and
 * desktop shortcut with its target and AppUserModelID, and the uninstall entries. It holds them
 * to one uninstall entry named DocketE2E, shortcuts named DocketE2E only, each pointing at a
 * program that exists, with the app id as its AUMID. The facts go to ROOT/facts.json too.
 *
 * Everything it writes on the box lives under ROOT; in the guest, under %LOCALAPPDATA%
 * (Programs\DocketE2E, or Programs\TempCodeE2E on --rename; tc-e2e, temp-code-harness-updater) of a
 * throwaway overlay.
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { attach, type Cdp, prepareEnv, readPackage, REPO, sh, sleep, waitForReleaseTrain } from './lib/packagedApp'
import { installedVersionPs, parseFeed, WIN_CONFIG, winAppFiles, winReleaseFiles } from './lib/winRelease'
import { wineStandIn } from './release-win'
import { rigConfig, rigPaths, STANDARD_USER } from '../src/main/server/work/winvm/machine/config'

// TC_E2E_WIN_ROOT: a root of its own, for a run beside another on the box
const ROOT = process.env.TC_E2E_WIN_ROOT || '/tmp/tc-updater-e2e-win'
const APP_ID = 'dev.landon.tempcode.e2e'
const renameLeg = process.argv.includes('--rename')
const PRODUCT = 'DocketE2E'
const OLD_PRODUCT = renameLeg ? 'TempCodeE2E' : PRODUCT
/**
 * Each copy's CDP port in the guest, and where the tunnel brings it on the box. Two, because the
 * installer the old copy starts inherits its listening debug socket (a Windows child inherits every
 * inheritable handle, and Chromium's is one) and holds it until it exits, after it has started the
 * new copy: on the same port the new copy would come up with no CDP at all.
 */
const GUEST_CDP_PORT = { old: 9333, new: 9335 } as const
const CDP_PORT = { old: 9334, new: 9336 } as const
const FEED_PORT = 9231
const FEED_URL = `http://127.0.0.1:${FEED_PORT}/`
/** In the guest. `%LOCALAPPDATA%` is spelled out: the block is read before any shell could expand it. */
const GUEST_LOCAL = `C:\\Users\\${STANDARD_USER}\\AppData\\Local`
const GUEST_USER_DATA = `${GUEST_LOCAL}\\tc-e2e\\userData`
const programDir = (product: string): string => `${GUEST_LOCAL}\\Programs\\${product}`
const OLD_APP_DIR = programDir(OLD_PRODUCT)
/** The folder the app runs from: the one the first install made, and after the update wherever the new version landed. */
let appDir = OLD_APP_DIR
const GUEST_EXE = `${OLD_APP_DIR}\\${OLD_PRODUCT}.exe`
const GUEST_CLI = `${winAppFiles(OLD_APP_DIR)}\\node_modules\\@anthropic-ai\\claude-agent-sdk-win32-x64\\claude.exe`
const FEED_DIR = join(ROOT, 'feed')
const SHOTS = join(ROOT, 'shots')

const reuse = process.argv.includes('--reuse')
const rigUp = process.argv.includes('--rig-up')
const busy = process.argv.includes('--busy')
const buildOnly = process.argv.includes('--build-only')
const idle = process.argv.includes('--idle')
const locked = process.argv.includes('--locked')
if (idle && (busy || renameLeg)) throw new Error('--idle runs without --busy and --rename')
if (locked && !idle) throw new Error('--locked goes with --idle')

prepareEnv()

let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const log = (msg: string): void => console.log(`[e2e-updater-win ${new Date().toISOString().slice(11, 19)}] ${msg}`)

// ── The rig ────────────────────────────────────────────────────────────────

const rig = rigConfig()
const paths = rigPaths(rig)
const vm = (script: string): string => join(REPO, 'scripts', 'win-vm', `${script}.sh`)

/** One rig command; its output and exit code, never a throw. */
async function guest(cmd: string[], timeoutMs = 120_000): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(cmd, { cwd: REPO, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  const timer = setTimeout(() => proc.kill(), timeoutMs)
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  clearTimeout(timer)
  return { code, out: `${out}${err}`.trim() }
}
const ps = (script: string, timeoutMs?: number): Promise<{ code: number; out: string }> => guest([vm('ssh'), '--ps', script], timeoutMs)

let shotNo = 0
async function shot(name: string): Promise<void> {
  const file = join(SHOTS, `${String(++shotNo).padStart(2, '0')}-${name}.png`)
  const r = await guest([vm('shot'), file], 30_000)
  log(r.code === 0 ? `screenshot ${file}` : `screenshot failed: ${r.out.slice(0, 200)}`)
}

// ── Preflight ──────────────────────────────────────────────────────────────

const N = readPackage().n
const OLD = `1.0.${N - 1}`
const NEW = `1.0.${N}`
const files = winReleaseFiles(NEW)
log(`old ${OLD} → new ${NEW}, root ${ROOT}`)
if (!reuse) rmSync(ROOT, { recursive: true, force: true })
rmSync(FEED_DIR, { recursive: true, force: true })
rmSync(SHOTS, { recursive: true, force: true })
mkdirSync(FEED_DIR, { recursive: true })
mkdirSync(SHOTS, { recursive: true })

await waitForReleaseTrain(log)

// ── Build ──────────────────────────────────────────────────────────────────

const outDir = (which: 'old' | 'new'): string => join(ROOT, `build-${which}`)
const installerOf = (which: 'old' | 'new'): string => join(outDir(which), winReleaseFiles(which === 'old' ? OLD : NEW).installer)

async function pack(version: string, which: 'old' | 'new'): Promise<void> {
  log(`packing ${version} → ${outDir(which)}`)
  // A config of the run's own, on top of the Windows one: `--config <file>` and `-c.key=value` do not mix.
  const config = join(ROOT, `builder-${which}.json`)
  writeFileSync(
    config,
    JSON.stringify(
      {
        extends: `./${WIN_CONFIG}`,
        appId: APP_ID,
        productName: which === 'old' ? OLD_PRODUCT : PRODUCT,
        directories: { output: outDir(which) },
        extraMetadata: {
          tempcodeHarness: {
            TEMP_CODE_USER_DATA: GUEST_USER_DATA,
            TEMP_CODE_DEBUG_PORT: String(GUEST_CDP_PORT[which]),
            TEMP_CODE_UPDATE_FEED: FEED_URL
          }
        }
      },
      null,
      2
    )
  )
  const pkg = readPackage()
  writeFileSync(pkg.path, pkg.text.replace(/^ {2}"version": "1\.0\.\d+",$/m, `  "version": "${version}",`))
  try {
    await sh(['bunx', 'electron-builder', '--win', 'nsis', '--x64', '--publish', 'never', '--config', config], {
      quiet: true,
      env: process.platform === 'linux' ? { PATH: `${wineStandIn(join(ROOT, 'bin'))}:${process.env.PATH ?? ''}` } : {}
    })
  } finally {
    writeFileSync(pkg.path, pkg.text)
  }
  const app = join(outDir(which), 'win-unpacked')
  const built = JSON.parse(readFileSync(join(app, 'resources', 'app.asar.unpacked', 'package.json'), 'utf8')) as {
    version: string
    tempcodeHarness?: Record<string, string>
  }
  check(
    `${which} app is ${version} with the harness block`,
    built.version === version && built.tempcodeHarness?.TEMP_CODE_USER_DATA === GUEST_USER_DATA,
    JSON.stringify(built.tempcodeHarness)
  )
  const judged = await guest(['bun', 'scripts/win-stage.ts', 'check-app', app], 60_000)
  check(`${which} app passes the release check`, judged.code === 0, judged.out.split('\n').slice(0, 4).join(' | '))
  check(`${which} installer was made`, existsSync(installerOf(which)), installerOf(which))
}

if (!reuse) {
  if (process.argv.includes('--no-vite')) log('out/ taken as built (--no-vite)')
  else {
    log('electron-vite build')
    await sh(['bunx', 'electron-vite', 'build'], { quiet: true })
  }
  log('staging the win32 Claude CLI')
  await sh(['bun', 'scripts/win-stage.ts', 'stage'], { quiet: true })
  log('building tc-computer.exe')
  await sh(['bun', 'scripts/build-tc-computer-win.ts'], { quiet: true })
  await pack(OLD, 'old')
  await pack(NEW, 'new')
} else {
  for (const which of ['old', 'new'] as const) if (!existsSync(installerOf(which))) throw new Error(`--reuse: ${installerOf(which)} missing`)
}

if (buildOnly) {
  console.log(failures === 0 ? 'E2E UPDATER (WINDOWS): BUILT' : `E2E UPDATER (WINDOWS): ${failures} FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

// ── Feed ───────────────────────────────────────────────────────────────────

for (const name of [files.installer, files.blockmap, files.feed]) copyFileSync(join(outDir('new'), name), join(FEED_DIR, name))
const feed = parseFeed(readFileSync(join(FEED_DIR, files.feed), 'utf8'))
const installerSha = createHash('sha512').update(readFileSync(join(FEED_DIR, files.installer))).digest('base64')
check(
  `latest.yml names ${files.installer} at ${NEW} with its checksum`,
  feed.version === NEW && feed.path === files.installer && feed.sha512 === installerSha && feed.size === statSync(join(FEED_DIR, files.installer)).size,
  JSON.stringify({ version: feed.version, path: feed.path, size: feed.size })
)
const feedLog: string[] = []
const server = Bun.serve({
  port: FEED_PORT,
  hostname: '127.0.0.1',
  async fetch(req: Request) {
    const name = decodeURIComponent(new URL(req.url).pathname).split('/').pop() ?? ''
    const file = Bun.file(join(FEED_DIR, name))
    if (!name || !(await file.exists())) return new Response('not found', { status: 404 })
    feedLog.push(name)
    return new Response(file)
  }
})
log(`feed on 127.0.0.1:${FEED_PORT}`)

// ── Drive ──────────────────────────────────────────────────────────────────

type Status = {
  current: string
  latest: string | null
  phase: string
  percent?: number
  error?: string
  installFailure?: { version: string; reason: string }
}

let tunnel: ReturnType<typeof Bun.spawn> | null = null
let startedRig = false

/** The app's processes in the guest, and everything running out of its folder: `pid exe` lines. */
async function appProcesses(): Promise<string[]> {
  // Get-Process, not CIM: over SSH a standard user's CIM query of a desktop process answers "Access denied".
  const r = await ps(
    `Get-Process -EA 0 | Where-Object { $_.Path -like '${appDir}\\*' } | ForEach-Object { "$($_.Id) $($_.Path)" }`
  )
  return r.out.split('\n').map((l) => l.trim()).filter(Boolean)
}

async function installedVersion(dir = appDir): Promise<string> {
  const r = await ps(installedVersionPs(dir))
  return r.code === 0 ? r.out.trim() : ''
}

async function waitFor(what: string, ms: number, probe: () => Promise<boolean>): Promise<boolean> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await probe()) return true
    await sleep(2000)
  }
  log(`timed out waiting for ${what}`)
  return false
}

/** The app's light or dark theme, switched as lib/appearance.ts `applyThemePreference` does. */
async function scheme(cdp: Cdp, to: 'light' | 'dark'): Promise<void> {
  await cdp.eval(
    `(() => { document.documentElement.classList.toggle('theme-light', ${to === 'light'}); window.dispatchEvent(new CustomEvent('docket:schemechange', { detail: '${to}' })); })()`
  )
  await sleep(1200)
}

async function key(cdp: Cdp, k: { key: string; code: string; vk: number }, modifiers: number): Promise<void> {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, modifiers, key: k.key, code: k.code, windowsVirtualKeyCode: k.vk })
  }
}

const facts: Record<string, unknown> = { rename: renameLeg, from: OLD, to: NEW }
const fact = (key: string, value: unknown): void => {
  facts[key] = value
  console.log(`FACT ${key}: ${JSON.stringify(value)}`)
}

type Shortcut = { path: string; target: string; aumid: string }
type Desktop = {
  folders: Array<{ name: string; exes: string[] }>
  shortcuts: Shortcut[]
  uninstall: Array<{ key: string; name: string; location: string; icon: string }>
}

/** What Windows shows of the test app: the folders under Programs with their programs, the Start
 *  menu and desktop shortcuts (target and AppUserModelID, read through the shell's property
 *  store), and the per-user uninstall entries. */
async function desktop(): Promise<Desktop> {
  const r = await ps(
    [
      `$folders = @(Get-ChildItem "$env:LOCALAPPDATA\\Programs" -Directory -EA 0 | Where-Object Name -like '*E2E*' | ForEach-Object { [pscustomobject]@{ name = $_.Name; exes = @(Get-ChildItem $_.FullName -Filter *.exe -EA 0 | ForEach-Object Name) } })`,
      `$sh = New-Object -ComObject WScript.Shell; $shell = New-Object -ComObject Shell.Application`,
      `$links = @(foreach ($d in @("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs", "$env:USERPROFILE\\Desktop")) { Get-ChildItem $d -Filter '*E2E*.lnk' -EA 0 | ForEach-Object { $id = ''; try { $id = [string]$shell.NameSpace($_.DirectoryName).ParseName($_.Name).ExtendedProperty('System.AppUserModel.ID') } catch {}; [pscustomobject]@{ path = $_.FullName; target = $sh.CreateShortcut($_.FullName).TargetPath; aumid = $id } } })`,
      `$un = @(Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall' -EA 0 | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object DisplayName -like '*E2E*' | ForEach-Object { [pscustomobject]@{ key = $_.PSChildName; name = [string]$_.DisplayName; location = [string]$_.InstallLocation; icon = [string]$_.DisplayIcon } })`,
      `[pscustomobject]@{ folders = $folders; shortcuts = $links; uninstall = $un } | ConvertTo-Json -Compress -Depth 4`
    ].join('; ')
  )
  try {
    const raw = JSON.parse(r.out.slice(r.out.indexOf('{'))) as Desktop
    // ConvertTo-Json writes a one-element array as the element itself.
    const list = <T,>(v: T[] | T | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v])
    return { folders: list(raw.folders).map((f) => ({ ...f, exes: list(f.exes) })), shortcuts: list(raw.shortcuts), uninstall: list(raw.uninstall) }
  } catch {
    log(`desktop facts unreadable: ${r.out.slice(0, 300)}`)
    return { folders: [], shortcuts: [], uninstall: [] }
  }
}

/** After the update across the rename: one uninstall entry and shortcuts under the new name, each
 *  pointing at a program that is there, grouped under the app id. */
async function judgeRename(): Promise<void> {
  const after = await desktop()
  fact('after', after)
  fact('running', await appProcesses())
  const folder = after.folders.find((f) => appDir.endsWith(`\\${f.name}`))
  check(`the install folder holds ${PRODUCT}.exe and no ${OLD_PRODUCT}.exe`, !!folder && folder.exes.includes(`${PRODUCT}.exe`) && !folder.exes.includes(`${OLD_PRODUCT}.exe`), JSON.stringify(after.folders))
  check(`one uninstall entry, named ${PRODUCT}`, after.uninstall.length === 1 && after.uninstall[0].name.startsWith(PRODUCT), JSON.stringify(after.uninstall))
  const names = after.shortcuts.map((l) => l.path.split('\\').pop() ?? '')
  check(`the shortcuts are named ${PRODUCT} alone`, names.length > 0 && names.every((n) => n === `${PRODUCT}.lnk`), names.join(', '))
  const targets = await Promise.all(after.shortcuts.map(async (l) => (await ps(`Test-Path '${l.target}'`)).out.trim() === 'True'))
  check('every shortcut points at a program that is there', after.shortcuts.length > 0 && targets.every(Boolean), after.shortcuts.map((l) => l.target).join(', '))
  check(`every shortcut carries the AppUserModelID ${APP_ID}`, after.shortcuts.length > 0 && after.shortcuts.every((l) => l.aumid === APP_ID), after.shortcuts.map((l) => l.aumid).join(', '))
}

/** A request of the copy's own server, waiting for its window's link as the Mac's run does (e2e-updater.ts `ask`). */
const ask = <T,>(cdp: Cdp, method: string, params: Record<string, unknown> = {}): Promise<T> =>
  cdp.eval<T>(`(async () => {
    for (let i = 0; ; i++) {
      try {
        return await window.__docket.registry.primary().request(${JSON.stringify(method)}, ${JSON.stringify(params)})
      } catch (e) {
        if (i >= 600 || (window.__docket && !String(e).includes('not connected'))) throw e
        await new Promise((r) => setTimeout(r, 100))
      }
    }
  })()`)

const GUEST_KEEPER = `${GUEST_USER_DATA}\\keeper`
const RUN_KEY = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'

/** What Windows holds of the keeper: the task as schtasks reports it to this user, the Run value, the helper, the marker and the hold. */
async function keeperFacts(product: string): Promise<{ task: string; run: string; helper: boolean; marker: boolean; installing: boolean }> {
  const r = await ps(
    [
      `$t = (schtasks.exe /Query /TN '${product} keeper' /V /FO LIST 2>$null | Out-String)`,
      `$r = [string](Get-ItemProperty '${RUN_KEY}' -Name '${product}' -EA 0).'${product}'`,
      `[pscustomobject]@{ task = $t; run = $r; helper = (Test-Path '${GUEST_KEEPER}\\keep.exe'); marker = (Test-Path '${GUEST_KEEPER}\\running'); installing = (Test-Path '${GUEST_KEEPER}\\installing') } | ConvertTo-Json -Compress`
    ].join('; ')
  )
  try {
    return JSON.parse(r.out.slice(r.out.indexOf('{')))
  } catch {
    log(`keeper facts unreadable: ${r.out.slice(0, 300)}`)
    return { task: '', run: '', helper: false, marker: false, installing: false }
  }
}

/** End every process of the copy by force, as a crash would: no quit runs, so the marker stands. Then wait for the task to start it again. */
async function crashAndReturn(product: string, port: number, label: string): Promise<Cdp | null> {
  const killed = await ps(`Stop-Process -Name '${product}' -Force -EA 0; Start-Sleep 2; @(Get-Process -Name '${product}' -EA 0).Count`)
  check(`${label}: the copy is ended by force`, killed.out.trim().endsWith('0'), killed.out)
  const at = Date.now()
  const back = await waitFor(`${label}: the keeper's task to start it again`, 240_000, async () => (await ps(`@(Get-Process -Name '${product}' -EA 0).Count`)).out.trim() !== '0')
  check(`${label}: the scheduled task starts it again within its minute`, back, `${((Date.now() - at) / 1000).toFixed(0)}s after the end`)
  if (!back) return null
  const cdp = await attach(port, 180_000).catch(() => null)
  check(`${label}: the copy the task started answers`, !!cdp)
  return cdp
}

/** --idle, before the update: the keeper on and holding to its word for the old copy. */
async function keeperOn(cdp: Cdp): Promise<Cdp | null> {
  const state = await ask<{ offered: boolean; on: boolean }>(cdp, 'keeper.set', { on: true })
  check('the keeper is offered on Windows and on', state.offered && state.on, JSON.stringify(state))
  // The start's apply waits for the launch to settle; the press runs at once, but csc and schtasks take a moment.
  await sleep(2000)
  const k = await keeperFacts(OLD_PRODUCT)
  fact('keeper.on', { ...k, task: k.task.slice(0, 1200) })
  check('the scheduled task is registered by the standard user, with no admin', /TaskName:\s+\\?\S*E2E keeper/i.test(k.task) && new RegExp(STANDARD_USER, 'i').test(k.task), k.task.slice(0, 300))
  check('the task runs keep.exe every minute', /keep\.exe/i.test(k.task) && /0 Hour\(s\), 1 Minute\(s\)|PT1M|1 minute/i.test(k.task), k.task.match(/Repeat: Every:.*/)?.[0] ?? '')
  check('the login item names the copy', k.run.toLowerCase().includes(`${OLD_PRODUCT.toLowerCase()}.exe`), k.run)
  check('the helper is compiled and the marker set', k.helper && k.marker, JSON.stringify(k))
  cdp.close()
  return crashAndReturn(OLD_PRODUCT, CDP_PORT.old, 'old copy')
}

/** --idle: the update with no press. Returns once the old copy has gone, or false. */
async function installWhenIdle(cdp: Cdp): Promise<boolean> {
  const state = await ask<{ offered: boolean; on: boolean }>(cdp, 'updates.idle.set', { on: true })
  check('Update when idle is offered on Windows and on', state.offered && state.on, JSON.stringify(state))
  const facts = await ask<{ hosts: Array<{ own?: true; facts: { docket?: { update?: { phase: string }; whenIdle?: boolean } } }> }>(cdp, 'hosts.facts')
  const docket = facts.hosts.find((h) => h.own)?.facts.docket
  check('its facts say an update waits and it installs when idle', docket?.update?.phase === 'waiting' && docket.whenIdle === true, JSON.stringify(docket))
  const readyAt = Date.now()
  await cdp.eval('window.api.win.minimize()').catch(() => undefined)
  if (locked) {
    const lock = await guest([vm('run-in-session'), 'C:\\Windows\\System32\\rundll32.exe', 'user32.dll,LockWorkStation'], 120_000)
    log(`locking the screen: ${lock.code} ${lock.out.slice(0, 160)}`)
    await sleep(3000)
    await shot('locked')
  }
  log('ready; pressing nothing more')
  cdp.close()
  const gone = async (): Promise<boolean> => (await ps(`@(Get-Process -Name '${OLD_PRODUCT}' -EA 0).Count`)).out.trim() === '0'
  const early = await waitFor('an early install (none is wanted)', 90_000, gone)
  check('nothing installs inside the two quiet minutes', !early, `${((Date.now() - readyAt) / 1000).toFixed(0)}s after ready`)
  const exited = early || (await waitFor('the idle install', 240_000, gone))
  check('the waiting update installs by itself once idle', exited, `${((Date.now() - readyAt) / 1000).toFixed(0)}s after ready`)
  if (!exited) return false
  const hold = await keeperFacts(OLD_PRODUCT)
  check('the keeper holds off while the installer works', hold.installing && hold.marker, JSON.stringify(hold))
  const installer = await ps(`@(Get-Process -EA 0 | Where-Object { $_.Name -like '*Setup*' } | ForEach-Object { "$($_.Name) window='$($_.MainWindowTitle)'" }) -join ' | '`)
  fact('installer', installer.out)
  await shot('installing-silent')
  return true
}

/** --idle, after the update: the keeper still on for the new copy, its hold lifted, and off on his word. */
async function keeperAfter(cdp: Cdp): Promise<void> {
  const k = await keeperFacts(PRODUCT)
  fact('keeper.after', { ...k, task: k.task.slice(0, 600) })
  check('after the install the marker stands and the hold is lifted', k.marker && !k.installing, JSON.stringify({ marker: k.marker, installing: k.installing }))
  check('the task and the login item are still there', /keep\.exe/i.test(k.task) && k.run.length > 0, k.run)
  const keeper = await ask<{ offered: boolean; on: boolean }>(cdp, 'keeper.get')
  check('the new copy says the keeper is on', keeper.offered && keeper.on, JSON.stringify(keeper))
  cdp.close()
  const again = await crashAndReturn(PRODUCT, CDP_PORT.new, 'new copy')
  if (!again) return
  const off = await ask<{ offered: boolean; on: boolean }>(again, 'keeper.set', { on: false })
  check('the keeper turns off', off.offered && !off.on, JSON.stringify(off))
  await sleep(2000)
  const gone = await keeperFacts(PRODUCT)
  check('off takes the task, the login item, the helper and the marker away', !gone.task.trim() && !gone.run && !gone.helper && !gone.marker, JSON.stringify(gone).slice(0, 300))
  again.close()
}

async function drive(): Promise<void> {
  if (!rigUp) {
    log('starting the rig (a fresh overlay)')
    const up = await guest([vm('up')], 600_000)
    if (up.code !== 0) throw new Error(`the rig did not start: ${up.out.slice(-400)}`)
    startedRig = true
  }
  const who = await guest([vm('ssh'), 'winver'], 60_000)
  check('the guest answers as the standard user, not elevated', /tcuser \(elevated: False\)/i.test(who.out), who.out.split('\n')[0])

  tunnel = Bun.spawn(
    [
      'ssh', '-N',
      '-L', `${CDP_PORT.old}:127.0.0.1:${GUEST_CDP_PORT.old}`,
      '-L', `${CDP_PORT.new}:127.0.0.1:${GUEST_CDP_PORT.new}`,
      '-R', `${FEED_PORT}:127.0.0.1:${FEED_PORT}`,
      '-i', paths.key, '-p', String(rig.sshPort),
      '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15',
      '-o', 'StrictHostKeyChecking=accept-new', '-o', `UserKnownHostsFile=${paths.knownHosts}`,
      `${STANDARD_USER}@127.0.0.1`
    ],
    { stdout: 'ignore', stderr: 'inherit', stdin: 'ignore' }
  )
  await sleep(3000)
  const feedSeen = await ps(`(Invoke-WebRequest -UseBasicParsing ${FEED_URL}${files.feed}).Content`, 60_000)
  check('the guest reads the feed through the tunnel', feedSeen.out.includes(`version: ${NEW}`), feedSeen.out.slice(0, 120))

  // ── install ──
  const oldInstaller = winReleaseFiles(OLD).installer
  log(`copying ${oldInstaller} in (${Math.round(statSync(installerOf('old')).size / 1e6)} MB)`)
  const copied = await guest([vm('scp'), installerOf('old'), 'guest:Downloads/'], 900_000)
  if (copied.code !== 0) throw new Error(`scp failed: ${copied.out.slice(-300)}`)
  const before = Date.now()
  // Over SSH, in session 0: no desktop, so a UAC prompt could not be answered and would fail the install.
  const installed = await guest([vm('ssh'), `Downloads\\${oldInstaller} /S`], 1_200_000)
  check('the installer runs silently as the standard user and exits 0', installed.code === 0, `${((Date.now() - before) / 1000).toFixed(0)}s ${installed.out.slice(0, 200)}`)
  const landed = await waitFor('the install', 600_000, async () => (await installedVersion()) === OLD)
  check(`it installs ${OLD} into %LOCALAPPDATA%\\Programs\\${OLD_PRODUCT}`, landed, await installedVersion())
  const machineWide = await ps(`Test-Path 'C:\\Program Files\\${OLD_PRODUCT}'`)
  check('nothing was written under Program Files', machineWide.out.trim() === 'False', machineWide.out)
  const shortcut = await ps(`Test-Path "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\${OLD_PRODUCT}.lnk"`)
  check('the Start menu has its shortcut', shortcut.out.trim() === 'True', shortcut.out)

  const cli = await guest([vm('ssh'), `"${GUEST_CLI}" --version`], 120_000)
  check('the bundled Claude CLI is the win32 one and answers --version', cli.code === 0 && /\d+\.\d+\.\d+/.test(cli.out), cli.out.split('\n')[0])

  // ── the app on the desktop ──
  const started = await guest([vm('run-in-session'), GUEST_EXE], 120_000)
  check('the app starts on the standard user\'s desktop', started.code === 0, started.out.slice(0, 200))
  const cdp = await attach(CDP_PORT.old, 180_000)
  await sleep(4000)
  await shot('installed')
  if (renameLeg) fact('before', await desktop())
  const booted = await cdp.eval<Status>('window.api.updates.get()')
  check(`the app reports current ${OLD}`, booted.current === OLD, JSON.stringify(booted))
  const data = await ps(`Test-Path '${GUEST_USER_DATA}\\temp-code.db'`)
  check('its database is under %LOCALAPPDATA%', data.out.trim() === 'True', data.out)

  // ── frame ──
  const frame = await cdp.eval<{ platform: string; space: number; drawn: number; bar: number; themeColor: string | null }>(
    `(() => ({
      platform: window.api.platform,
      space: Math.round(document.querySelector('[data-caption-space]')?.getBoundingClientRect().width ?? 0),
      drawn: document.querySelectorAll('button[aria-label="Close window"], button[aria-label="Minimize window"]').length,
      bar: Math.round(document.querySelector('header[data-tauri-drag-region]')?.getBoundingClientRect().height ?? 0),
      themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null
    }))()`
  )
  check('the window is a Windows one: caption room at the bar\'s end, no controls of ours', frame.platform === 'win32' && frame.space >= 100 && frame.drawn === 0, JSON.stringify(frame))
  const overlay = await cdp.eval<boolean>('navigator.windowControlsOverlay?.visible === true')
  check("Windows draws its own caption buttons over the page (the title bar overlay is on)", overlay === true)
  // The caption glyphs follow the app's theme through theme-color (chrome/WindowControls.tsx): the shots show both.
  await scheme(cdp, 'light')
  const light = await cdp.eval<string | null>(`document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null`)
  check('the page tells main its light theme colour', !!light && light !== frame.themeColor, `${frame.themeColor} → ${light}`)
  await shot('frame-light')
  await scheme(cdp, 'dark')
  await shot('frame-dark')
  // A fresh profile opens on the first run's setup link, a modal that holds every key: Skip it.
  await cdp.eval(
    `(() => { const b = [...document.querySelectorAll('[role=dialog] button')].find((n) => n.textContent?.trim() === 'Skip'); b?.click() })()`
  )
  await sleep(500)
  // Alt shows no native menu bar: it moves the focus to the page's own bar, and Escape gives it back.
  await key(cdp, { key: 'Alt', code: 'AltLeft', vk: 18 }, 0)
  await sleep(800)
  await shot('after-alt')
  await key(cdp, { key: 'Escape', code: 'Escape', vk: 27 }, 0)

  // ── keys ──
  const settingsShut = await cdp.eval<boolean>(`!document.querySelector('[data-app-settings]')`)
  await key(cdp, { key: ',', code: 'Comma', vk: 188 }, 2)
  const settingsOpen = await waitFor('Settings', 15_000, () => cdp.eval<boolean>(`!!document.querySelector('[data-app-settings]')`))
  await sleep(1000)
  await shot('settings-by-ctrl-comma')
  check('Ctrl+, opens Settings', settingsShut && settingsOpen)
  // The key list: every hint in Windows' words.
  await cdp.eval(
    `(() => { const e = [...document.querySelectorAll('body *')].find((n) => n.children.length === 0 && n.textContent?.trim() === 'Keybindings'); (e?.closest('button,a,[role],[tabindex]') ?? e)?.click() })()`
  )
  await sleep(1500)
  const hints = await cdp.eval<{ kbd: string[]; glyph: boolean }>(
    `(() => ({ kbd: [...document.querySelectorAll('kbd')].map((k) => k.textContent ?? '').slice(0, 40), glyph: /[⌘⌥⇧⌃]/.test(document.body.innerText) }))()`
  )
  await shot('keybindings')
  check('the key list reads Ctrl', hints.kbd.some((k) => /Ctrl/.test(k)), hints.kbd.slice(0, 12).join(' '))
  check('no hint on the page shows a Mac glyph', !hints.glyph, hints.kbd.join(' '))
  await key(cdp, { key: 'Escape', code: 'Escape', vk: 27 }, 0)

  // ── keep running (--idle) ──
  let live = cdp
  if (idle) {
    const back = await keeperOn(cdp)
    if (!back) throw new Error('the keeper did not bring the copy back')
    live = back
  }

  // ── update ──
  const checked = await live.eval<Status>('window.api.updates.check()')
  check(`check sees ${NEW} on the feed`, checked.latest === NEW && checked.phase !== 'error', JSON.stringify(checked))
  let status = await live.eval<Status>('window.api.updates.apply()')
  check('apply starts the download', status.phase === 'downloading' || status.phase === 'ready', JSON.stringify(status))
  const downloadUntil = Date.now() + 900_000
  while (status.phase !== 'ready' && status.phase !== 'error' && Date.now() < downloadUntil) {
    await sleep(2000)
    status = await live.eval<Status>('window.api.updates.get()')
  }
  check('download reaches ready', status.phase === 'ready', JSON.stringify(status))
  if (status.phase !== 'ready') throw new Error('download did not reach ready')
  check('the installer came off the feed', feedLog.includes(files.installer), [...new Set(feedLog)].join(', '))

  let childrenBefore: string[] = []
  if (busy) {
    // The bundled CLI running out of the install folder, which holds claude.exe open: what a warm harness
    // leaves, and a file the installer cannot replace. Started on the desktop, not through a terminal (a
    // terminal on Windows waits for milestone 13's shells), so it is the sweep's install-folder rule that
    // must end it; its walk down the app's own tree is unit-tested (updateInstall.test.ts).
    const cli = await guest([vm('run-in-session'), GUEST_CLI], 120_000)
    log(`bundled CLI on the desktop: ${cli.out.slice(0, 160)}`)
    await waitFor('the bundled CLI', 60_000, async () => (await appProcesses()).some((l) => /claude\.exe$/i.test(l)))
    childrenBefore = (await appProcesses()).filter((l) => !l.toLowerCase().endsWith(`${OLD_PRODUCT.toLowerCase()}.exe`))
    check('a bundled claude.exe runs out of the install folder before the restart', childrenBefore.some((l) => /claude\.exe$/i.test(l)), childrenBefore.join(' | '))
    await shot('busy-before-restart')
  }

  const restartAt = Date.now()
  if (idle) {
    if (!(await installWhenIdle(live))) throw new Error('the idle install never began')
  } else {
    log(`apply again: restart to update${busy ? ' (busy)' : ''}`)
    await live.eval<Status>('window.api.updates.apply()').catch((e) => log(`apply (restart) threw: ${(e as Error).message}`))
    live.close()
    await sleep(6000)
    await shot('installing')
  }
  const swapped = await waitFor(`the folder to hold ${NEW}`, 900_000, async () => {
    for (const dir of new Set([OLD_APP_DIR, programDir(PRODUCT)])) {
      if ((await installedVersion(dir)) === NEW) {
        appDir = dir
        return true
      }
    }
    return false
  })
  if (renameLeg) fact('installFolder', appDir)
  check(`the installed folder holds ${NEW}`, swapped, `${await installedVersion()} ${((Date.now() - restartAt) / 1000).toFixed(0)}s after restart`)
  // What runs while the installer works, until the app is back with its CDP port: the log says how long each part took.
  const back = await waitFor('the app to come back', 1_200_000, async () => {
    const r = await ps(
      `$p = @(Get-Process -EA 0 | Where-Object { $_.Path -like '${appDir}\\*' -or $_.Name -like '*setup*' -or $_.Name -like 'Un_*' } | ForEach-Object { "$($_.Name):$($_.Id)" }) -join ' '; $l = [bool]((netstat -ano | Out-String) -match ':${GUEST_CDP_PORT.new} .*LISTEN'); "$l $p"`
    )
    log(`+${((Date.now() - restartAt) / 1000).toFixed(0)}s ${r.out.replace(/\s+/g, ' ').slice(0, 300)}`)
    if ((Date.now() - restartAt) % 60_000 < 12_000) await shot('installing')
    return r.out.startsWith('True')
  })
  check('the installer started the app again, with its CDP port', back, `${((Date.now() - restartAt) / 1000).toFixed(0)}s after restart`)

  const relaunched = await attach(CDP_PORT.new, 120_000).catch((e) => {
    check('the installer started the app again', false, (e as Error).message)
    return null
  })
  if (relaunched) {
    const version = await relaunched.eval<string>('window.api.app.version()')
    check(`the relaunched app answers ${NEW}`, version === NEW, version)
    const after = await relaunched.eval<Status>('window.api.updates.get()')
    check('it reports no pending update and no failure', after.current === NEW && after.phase !== 'error' && !after.installFailure, JSON.stringify(after))
    const record = await ps(`Test-Path '${GUEST_USER_DATA}\\update-attempt.json'`)
    check('the attempt record was cleared after the install', record.out.trim() === 'False', record.out)
    await sleep(3000)
    await shot('updated')
    if (renameLeg) await judgeRename()
    if (busy) {
      const now = await appProcesses()
      const survivors = childrenBefore.map((l) => l.split(' ')[0]).filter((pid) => now.some((l) => l.startsWith(`${pid} `)))
      check('the children alive before the restart are gone', survivors.length === 0, survivors.join(' '))
    }
    if (idle) await keeperAfter(relaunched)
    else relaunched.close()
  }
}

try {
  await drive()
} catch (e) {
  check('e2e run', false, (e as Error).message)
  await shot('failed').catch(() => undefined)
} finally {
  tunnel?.kill()
  server.stop(true)
  if (startedRig) {
    log('stopping the rig')
    await guest([vm('down')], 300_000)
  }
}

if (renameLeg) writeFileSync(join(ROOT, 'facts.json'), JSON.stringify(facts, null, 2))
log(`artifacts under ${ROOT}; screenshots in ${SHOTS}`)
console.log(failures === 0 ? 'E2E UPDATER (WINDOWS): PASS' : `E2E UPDATER (WINDOWS): ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
