/**
 * A copy made its own (docs/agents/several-computers.md "A copied install"): what `scripts/mac/start-fresh.sh` does,
 * run by boot.ts before Electron opens anything, on macOS and Windows. The app asked for it by writing
 * `<userData>/start-fresh.json` and starting again (startFresh.ts); this moves everything copied aside, whole, into
 * `Docket-set-aside-<date>` in the home folder, and the app comes up as a fresh install on the setup screen.
 *
 * What moves, in this order, so any step that fails leaves `environment.json` where it was and the copy's dialog
 * comes back (copyChoice.ts) instead of the copied data running: the Aliax vault, the CLI sign-in files, the backup
 * job (macOS), Claude Code's sign-ins in the Keychain (macOS, written aside before each is removed), then the data
 * folder's old names and the data folder itself. Nothing is deleted and nothing is sent anywhere.
 *
 * What stays: folders and checkouts, `~/.docket`, the CLIs' settings, rules and skills.
 *
 * An isolated instance (TEMP_CODE_USER_DATA) moves its own folder only: the vault when it has its own
 * (TEMP_CODE_ALIAX_DATA_DIR), the home's files only under a scratch home a proof names (TEMP_CODE_FRESH_HOME), and
 * never the Keychain or a login agent.
 *
 * boot.ts imports this file and nothing index.ts imports does; the app reads the outcome from
 * `globalThis.__tempcodeStartFresh` (startFresh.ts).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** The app's ask, `{v, pid, at}`, in the data folder: startFresh.ts writes it, this reads it. */
export const FRESH_MARK = 'start-fresh.json'
/** The copied backup job, which would put this computer's data under the other's label. */
export const BACKUP_LABEL = 'dev.landon.tempcode.backup'
/** The CLI sign-ins, from the home folder: each would refresh a token the other computer holds. */
export const SIGN_IN_FILES = ['.claude/.credentials.json', '.codex/auth.json', '.config/muse/auth.json'] as const
/** The data folder's old names beside it, moved as the links or folders they are. */
const OLD_NAMES = ['temp-code', 'TempCode']
/** How long the launch that asked may take to quit before this one gives up. */
const WAIT_MS = 15_000

export interface FreshMark {
  v: 1
  pid: number
  at: number
}

export interface FreshOutcome {
  v: 1
  /** The folder everything went to; null when nothing moved. */
  aside: string | null
  did: string[]
  /** Why nothing moved; the copy's dialog says it. */
  held: string | null
  /** Keychain sign-ins that could not be written aside, left where they are. */
  left: string[]
}

export interface FreshDeps {
  platform: NodeJS.Platform
  userData: string
  /** The installed app's own folder, whose old names sit beside it; false for an override. */
  ownFolder: boolean
  /** The Aliax vault this launch would open; null when it is not this install's to move (a borrowed one). */
  vault: string | null
  /** The home whose sign-in files move; null for none (an isolated instance with no scratch home). */
  home: string | null
  /** The Keychain and login agents are the real user's: false in an isolated instance. */
  system: boolean
  pid: number
  now: () => number
  alive: (pid: number) => boolean
  sleep: (ms: number) => void
  /** A command's stdout; throws when it fails. */
  run: (command: string, args: string[], input?: string) => string
  log: (line: string) => void
}

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export const realFreshDeps = (base: Omit<FreshDeps, 'pid' | 'now' | 'alive' | 'sleep' | 'run' | 'log'>): FreshDeps => ({
  ...base,
  pid: process.pid,
  now: Date.now,
  alive: pidAlive,
  sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  run: (command, args, input) => execFileSync(command, args, { encoding: 'utf8', timeout: 120_000, input, stdio: ['pipe', 'pipe', 'ignore'] }),
  log: (line) => console.log(`[boot] start fresh: ${line}`)
})

function readMark(path: string): FreshMark | null {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<FreshMark>
    return typeof parsed.pid === 'number' ? { v: 1, pid: parsed.pid, at: typeof parsed.at === 'number' ? parsed.at : 0 } : null
  } catch {
    return null
  }
}

const exists = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** A live process holds the vault (Aliax open on it): aliax-core's lock file names it (aliax/vaultMode.ts). */
function vaultHeld(vault: string, alive: (pid: number) => boolean): boolean {
  try {
    const held = JSON.parse(readFileSync(join(vault, 'vault.key.lock'), 'utf8')) as { pid?: unknown }
    return typeof held.pid === 'number' && alive(held.pid)
  } catch {
    return false
  }
}

/** `<home>/Docket-set-aside-2026-12-10`, or `-2`, `-3` beside it when a run that day already made one. */
function asideFolder(root: string, now: number): string {
  const base = join(root, `Docket-set-aside-${new Date(now).toISOString().slice(0, 10)}`)
  let path = base
  for (let n = 2; existsSync(path); n++) path = `${base}-${n}`
  return path
}

/**
 * Run at boot: nothing when no mark asks; else move everything copied aside and answer what was done. Never throws:
 * a failure is `held`, the mark is gone, and the copy's dialog says why.
 */
export function startFreshAtBoot(deps: FreshDeps): FreshOutcome | null {
  const markPath = join(deps.userData, FRESH_MARK)
  const mark = readMark(markPath)
  if (!mark) return null
  const outcome: FreshOutcome = { v: 1, aside: null, did: [], held: null, left: [] }
  const hold = (words: string): FreshOutcome => {
    rmSync(markPath, { force: true })
    deps.log(`nothing moved: ${words}`)
    return { ...outcome, held: words }
  }
  try {
    // The launch that asked must be gone before its folder moves: it relaunched and is quitting.
    for (let waited = 0; mark.pid !== deps.pid && deps.alive(mark.pid); waited += 250) {
      if (waited >= WAIT_MS) return hold('Docket from before did not quit.')
      deps.sleep(250)
    }
    if (deps.vault && vaultHeld(deps.vault, deps.alive)) return hold('Aliax is open. Quit Aliax, then open Docket again.')

    const aside = asideFolder(deps.home ?? dirname(deps.userData), deps.now())
    mkdirSync(aside, { recursive: true, mode: 0o700 })
    outcome.aside = aside
    const support = join(aside, 'Application Support')
    const move = (from: string, to: string): void => {
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
      renameSync(from, to)
      outcome.did.push(`moved ${from}`)
      deps.log(`moved ${from} to ${to}`)
    }

    if (deps.vault && exists(deps.vault)) move(deps.vault, join(support, basename(deps.vault)))
    if (deps.home) {
      const files: string[] = SIGN_IN_FILES.filter((file) => exists(join(deps.home!, file)))
      // Muse keeps a copy of its sign-in beside it when it moves it to the Keychain.
      const muse = join(deps.home, '.config', 'muse')
      try {
        for (const name of readdirSync(muse)) if (name.startsWith('auth.json.keychain-backup-')) files.push(join('.config', 'muse', name))
      } catch {
        // no Muse here
      }
      for (const file of files) move(join(deps.home, file), join(aside, 'home', file))
    }
    if (deps.system && deps.platform === 'darwin' && deps.home) {
      const plist = join(deps.home, 'Library', 'LaunchAgents', `${BACKUP_LABEL}.plist`)
      if (exists(plist)) {
        try {
          deps.run('/bin/launchctl', ['bootout', `gui/${process.getuid?.() ?? 501}/${BACKUP_LABEL}`])
        } catch {
          // not loaded
        }
        move(plist, join(aside, 'LaunchAgents', basename(plist)))
      }
      outcome.left = keychainAside(join(aside, 'Keychain'), deps, outcome)
    }
    if (deps.ownFolder)
      for (const name of OLD_NAMES) {
        const old = join(dirname(deps.userData), name)
        if (old !== deps.userData && exists(old)) move(old, join(support, name))
      }
    // Last: while the data folder stays, so does environment.json, and the dialog comes back after any failure above.
    move(deps.userData, join(support, basename(deps.userData)))
    rmSync(join(support, basename(deps.userData), FRESH_MARK), { force: true })
    return outcome
  } catch (err) {
    const words = err instanceof Error ? err.message : String(err)
    rmSync(markPath, { force: true })
    deps.log(`stopped: ${words}`)
    return { ...outcome, held: `It stopped part way: ${words}` }
  }
}

/**
 * Claude Code's sign-ins in the login Keychain (`Claude Code-credentials`, and one per config folder): each written
 * into the set-aside folder, and removed only once that file holds it. Answers the ones left.
 */
function keychainAside(dir: string, deps: FreshDeps, outcome: FreshOutcome): string[] {
  let dump = ''
  try {
    dump = deps.run('/usr/bin/security', ['dump-keychain'])
  } catch {
    return []
  }
  const services = [...new Set([...dump.matchAll(/"svce"<blob>="(Claude Code-credentials[^"]*)"/g)].map((m) => m[1]))].sort()
  const left: string[] = []
  services.forEach((service, i) => {
    try {
      const secret = deps.run('/usr/bin/security', ['find-generic-password', '-s', service, '-w']).trim()
      if (!secret) throw new Error('empty')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const out = join(dir, `${i + 1}.json`)
      writeFileSync(out, secret + '\n', { mode: 0o600 })
      writeFileSync(join(dir, `${i + 1}.name`), service + '\n', { mode: 0o600 })
      if (readFileSync(out, 'utf8').trim() !== secret) throw new Error('not written')
      deps.run('/usr/bin/security', ['delete-generic-password', '-s', service])
      outcome.did.push(`moved the Keychain sign-in ${service}`)
    } catch {
      left.push(service)
      deps.log(`left in the Keychain: ${service}`)
    }
  })
  return left
}
