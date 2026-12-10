import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hardwareStamp } from '../../src/main/hardwareId'
import { SAMPLE_ID, SAMPLE_STAMP } from '../../src/main/hardwareId.sample'

/**
 * start-fresh.sh on a scratch HOME (docs/agents/several-computers.md "The 16-inch, once"): a copied Mac's Docket
 * data is moved aside whole and nothing is deleted; the Mac the data was made on, and the Mac he uses, are refused
 * with nothing changed. The macOS tools are stand-ins on the script's own seam (START_FRESH_TOOLS); find, sed, mv
 * and shasum are the real ones.
 */
const script = join(import.meta.dirname, 'start-fresh.sh')
const NAME = 'Landon’s MacBook Pro 16'
const OTHER_ID = '11111111-2222-3333-4444-555555555555'
const DAY = 24 * 60 * 60_000
const scratch: string[] = []
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const TOOLS: Record<string, string> = {
  uname: 'echo "${STUB_UNAME:-Darwin}"',
  ioreg: '[[ -n ${STUB_UUID:-} ]] || exit 1\nprintf \'+-o J1  <class IOPlatformExpertDevice>\\n    {\\n      "IOPlatformUUID" = "%s"\\n      "model" = <"Mac16,5">\\n    }\\n\' "$STUB_UUID"',
  sysctl: 'echo Mac16,5',
  scutil: 'echo "$STUB_NAME"',
  launchctl: 'echo "launchctl $*" >> "$STUB_STATE/calls"',
  sleep: 'exit 0',
  pgrep: '[[ -s $STUB_STATE/running ]]',
  pkill: 'echo "pkill $*" >> "$STUB_STATE/calls"\n[[ -e $STUB_STATE/stubborn ]] || : > "$STUB_STATE/running"',
  security: `echo "security $1 \${3:-}" >> "$STUB_STATE/calls"
keys=$STUB_STATE/keychain
case $1 in
  dump-keychain)
    for f in "$keys"/*; do
      [[ -f $f ]] || continue
      printf 'keychain: "/Users/x/Library/Keychains/login.keychain-db"\\n    "acct"<blob>="landon"\\n    "svce"<blob>="%s"\\n' "$(basename "$f")"
    done ;;
  find-generic-password)
    [[ -f "$keys/$3" && ! -e "$STUB_STATE/locked" ]] || exit 44
    cat "$keys/$3" ;;
  delete-generic-password)
    [[ -f "$keys/$3" ]] || exit 44
    rm "$keys/$3" ;;
esac`
}

interface Mac {
  home: string
  support: string
  state: string
  tools: string
}

/** A home as Migration Assistant leaves it: Docket's data under its new name with the old link, the vault, the CLI sign-ins, the backup job, his own folders. Every file is a month old. */
function copiedMac(options: { hardware?: string; legacy?: boolean } = {}): Mac {
  const home = mkdtempSync(join(tmpdir(), 'start-fresh-'))
  scratch.push(home)
  const support = join(home, 'Library/Application Support')
  const state = join(home, '.stub')
  const tools = join(state, 'bin')
  mkdirSync(tools, { recursive: true })
  mkdirSync(join(state, 'keychain'))
  for (const [name, body] of Object.entries(TOOLS)) {
    writeFileSync(join(tools, name), `#!/bin/bash\n${body}\n`)
    chmodSync(join(tools, name), 0o755)
  }
  const write = (path: string, text = 'x'): void => {
    mkdirSync(join(home, path, '..'), { recursive: true })
    writeFileSync(join(home, path), text)
  }
  const data = options.legacy ? 'temp-code' : 'Docket'
  const record = { id: 'env_abcdefghijklmnopqrstuv', createdAt: 1, ...(options.hardware ? { hardware: options.hardware } : {}) }
  write(`Library/Application Support/${data}/environment.json`, JSON.stringify(record, null, 2) + '\n')
  write(`Library/Application Support/${data}/${options.legacy ? 'temp-code.db' : 'docket.db'}`, 'history')
  write(`Library/Application Support/${data}/Local State`)
  write(`Library/Application Support/${data}/muse-accounts/a/auth.json`)
  if (!options.legacy) symlinkSync('Docket', join(support, 'temp-code'))
  write('Library/Application Support/aliax/profiles.json', '[]')
  write('Library/Application Support/aliax/secrets/one')
  write('.claude/.credentials.json', 'claude')
  write('.claude/settings.json', '{}')
  write('.claude/CLAUDE.md', 'his rules')
  write('.codex/auth.json', 'codex')
  write('.codex/config.toml')
  write('.config/muse/auth.json', 'muse')
  write('.config/muse/auth.json.keychain-backup-1793857375724', 'muse-kept')
  write('.config/muse/settings.json')
  write('.config/gh/hosts.yml')
  write('.docket/worktrees/a/file')
  write('.aliax/aliax-shim.mjs')
  write('IdeaProjects/temp-code/README.md')
  write('Library/LaunchAgents/dev.landon.tempcode.backup.plist', '<plist/>')
  write('Library/LaunchAgents/com.aliax.shim.plist', '<plist/>')
  writeFileSync(join(state, 'keychain', 'Claude Code-credentials'), 'secret-plain')
  writeFileSync(join(state, 'keychain', 'Claude Code-credentials-1a2b3c4d'), 'secret-dir')
  writeFileSync(join(state, 'keychain', 'aliax Safe Storage'), 'vault-key')
  const old = new Date(Date.now() - 30 * DAY)
  const age = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) age(path)
      utimesSync(path, old, old)
    }
  }
  age(support)
  return { home, support, state, tools }
}

function run(mac: Mac, args: string[] = [], options: { typed?: string; uuid?: string | null; env?: Record<string, string> } = {}): { code: number | null; out: string; err: string } {
  const uuid = options.uuid === undefined ? OTHER_ID : options.uuid
  const r = spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    input: options.typed === undefined ? `${NAME}\n` : options.typed,
    env: { PATH: process.env.PATH ?? '', HOME: mac.home, START_FRESH_TOOLS: mac.tools, STUB_STATE: mac.state, STUB_NAME: NAME, ...(uuid ? { STUB_UUID: uuid } : {}), ...options.env }
  })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

const calls = (mac: Mac): string[] => (existsSync(join(mac.state, 'calls')) ? readFileSync(join(mac.state, 'calls'), 'utf8').trim().split('\n') : [])
const asides = (mac: Mac): string[] => readdirSync(mac.home).filter((name) => name.startsWith('Docket-set-aside-'))
/** Every path under a folder, links as links: what a refusal must leave exactly as it was. */
function tree(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name)
      if (path === join(base, '.stub')) return []
      return entry.isDirectory() ? [path.slice(base.length), ...tree(path, base)] : [path.slice(base.length)]
    })
    .sort()
}
/** A refusal: a reason, "Nothing was changed.", and a home and a Keychain exactly as they were, with nothing stopped. */
function refused(mac: Mac, before: string[], result: { code: number | null; out: string; err: string }, reason: RegExp): void {
  expect(result.code).toBe(1)
  expect(result.err).toMatch(reason)
  expect(result.err).toContain('Nothing was changed.')
  expect(tree(mac.home)).toEqual(before)
  expect(readdirSync(join(mac.state, 'keychain'))).toHaveLength(3)
  expect(calls(mac).filter((line) => !line.startsWith('security dump-keychain'))).toEqual([])
}

describe('start-fresh.sh: the stamp', () => {
  it('hashes a platform id exactly as the app does', () => {
    const mac = copiedMac()
    for (const id of [SAMPLE_ID, SAMPLE_ID.toLowerCase(), OTHER_ID, 'abc']) expect(run(mac, ['--stamp', id]).out.trim()).toBe(hardwareStamp(id))
    expect(run(mac, ['--stamp', SAMPLE_ID]).out.trim()).toBe(SAMPLE_STAMP)
  })
})

describe('start-fresh.sh on a copy', () => {
  it('moves Docket’s data, the vault, the CLI sign-ins and the backup job aside, and deletes nothing', () => {
    const mac = copiedMac({ hardware: hardwareStamp(SAMPLE_ID) })
    const result = run(mac)
    expect(result.err).toBe('')
    expect(result.code).toBe(0)
    const [name] = asides(mac)
    expect(name).toBe(`Docket-set-aside-${new Date().toLocaleDateString('en-CA')}`)
    const aside = join(mac.home, name)
    // Whole, under the names they had: the folder, and the old name's link still pointing at it.
    expect(readFileSync(join(aside, 'Application Support/Docket/docket.db'), 'utf8')).toBe('history')
    expect(JSON.parse(readFileSync(join(aside, 'Application Support/Docket/environment.json'), 'utf8')).id).toBe('env_abcdefghijklmnopqrstuv')
    expect(readlinkSync(join(aside, 'Application Support/temp-code'))).toBe('Docket')
    expect(existsSync(join(aside, 'Application Support/Docket/muse-accounts/a/auth.json'))).toBe(true)
    expect(existsSync(join(aside, 'Application Support/aliax/secrets/one'))).toBe(true)
    expect(readFileSync(join(aside, 'home/.claude/.credentials.json'), 'utf8')).toBe('claude')
    expect(readFileSync(join(aside, 'home/.codex/auth.json'), 'utf8')).toBe('codex')
    expect(readFileSync(join(aside, 'home/.config/muse/auth.json'), 'utf8')).toBe('muse')
    expect(readFileSync(join(aside, 'home/.config/muse/auth.json.keychain-backup-1793857375724'), 'utf8')).toBe('muse-kept')
    expect(existsSync(join(aside, 'LaunchAgents/dev.landon.tempcode.backup.plist'))).toBe(true)
    // Gone from where an app would find them.
    for (const gone of ['Library/Application Support/Docket', 'Library/Application Support/temp-code', 'Library/Application Support/aliax', '.claude/.credentials.json', '.codex/auth.json', '.config/muse/auth.json', '.config/muse/auth.json.keychain-backup-1793857375724', 'Library/LaunchAgents/dev.landon.tempcode.backup.plist'])
      expect(existsSync(join(mac.home, gone)) || lstatSync(join(mac.home, gone), { throwIfNoEntry: false }) !== undefined).toBe(false)
    // His own things stay: settings, rules, checkouts, worktrees, gh, the shim's own files.
    for (const kept of ['.claude/settings.json', '.claude/CLAUDE.md', '.codex/config.toml', '.config/muse/settings.json', '.config/gh/hosts.yml', '.docket/worktrees/a/file', '.aliax/aliax-shim.mjs', 'IdeaProjects/temp-code/README.md', 'Library/LaunchAgents/com.aliax.shim.plist'])
      expect(existsSync(join(mac.home, kept))).toBe(true)
    // The Claude Code sign-ins leave the Keychain only once each is written aside; no other item is touched.
    expect(readdirSync(join(mac.state, 'keychain'))).toEqual(['aliax Safe Storage'])
    const kept = readdirSync(join(aside, 'Keychain')).filter((file) => file.endsWith('.name')).map((file) => [readFileSync(join(aside, 'Keychain', file), 'utf8').trim(), readFileSync(join(aside, 'Keychain', file.replace('.name', '.json')), 'utf8').trim()])
    expect(kept.sort()).toEqual([
      ['Claude Code-credentials', 'secret-plain'],
      ['Claude Code-credentials-1a2b3c4d', 'secret-dir']
    ])
    // The copied backup job is stopped before anything moves, and nothing else of launchd's; no app is asked to quit when none runs.
    const uid = process.getuid?.() ?? 0
    expect(calls(mac).filter((line) => line.startsWith('launchctl'))).toEqual([`launchctl bootout gui/${uid}/dev.landon.tempcode.backup`])
    expect(calls(mac).some((line) => line.startsWith('pkill'))).toBe(false)
    // Only he reads what was set aside.
    expect(lstatSync(aside).mode & 0o077).toBe(0)
    expect(result.out).toContain('Done.')
    expect(result.out).toContain(`~/${name}`)

    // Run again: nothing of Docket's is left to move.
    const again = run(mac)
    expect(again.code).toBe(0)
    expect(again.out).toContain('Nothing of Docket')
    expect(asides(mac)).toHaveLength(1)
  })

  it('moves an older install’s folder, which has no stamp and the old names', () => {
    const mac = copiedMac({ legacy: true })
    expect(run(mac).code).toBe(0)
    const aside = join(mac.home, asides(mac)[0])
    expect(readFileSync(join(aside, 'Application Support/temp-code/temp-code.db'), 'utf8')).toBe('history')
    expect(existsSync(join(mac.support, 'temp-code'))).toBe(false)
  })

  it('quits Docket and Aliax by signal first, and stops with nothing moved when they do not quit', () => {
    const mac = copiedMac()
    writeFileSync(join(mac.state, 'running'), '123\n')
    expect(run(mac).code).toBe(0)
    expect(calls(mac).filter((line) => line.startsWith('pkill'))).toEqual(['pkill -TERM -f /Applications/(Docket|TempCode|Aliax)\\.app/Contents/MacOS/'])
    expect(asides(mac)).toHaveLength(1)

    const stuck = copiedMac()
    writeFileSync(join(stuck.state, 'running'), '123\n')
    writeFileSync(join(stuck.state, 'stubborn'), '')
    const result = run(stuck)
    expect(result.code).toBe(1)
    expect(result.err).toMatch(/did not quit/)
    expect(existsSync(join(stuck.support, 'Docket/docket.db'))).toBe(true)
    expect(asides(stuck)).toEqual([])
    expect(readdirSync(join(stuck.state, 'keychain'))).toHaveLength(3)
  })

  it('takes a second folder name when the day’s is taken', () => {
    const mac = copiedMac()
    const day = new Date().toLocaleDateString('en-CA')
    mkdirSync(join(mac.home, `Docket-set-aside-${day}`))
    expect(run(mac).code).toBe(0)
    expect(asides(mac).sort()).toEqual([`Docket-set-aside-${day}`, `Docket-set-aside-${day}-2`])
    expect(existsSync(join(mac.home, `Docket-set-aside-${day}-2`, 'Application Support/Docket/docket.db'))).toBe(true)
  })

  it('leaves in the Keychain a sign-in it could not write aside, and says so', () => {
    const mac = copiedMac()
    writeFileSync(join(mac.state, 'locked'), '')
    const result = run(mac)
    expect(result.code).toBe(0)
    expect(readdirSync(join(mac.state, 'keychain'))).toHaveLength(3)
    expect(calls(mac).some((line) => line.startsWith('security delete-generic-password'))).toBe(false)
    expect(result.out).toContain('2 Claude Code sign-in(s) are still in the Keychain')
  })

  it('--dry-run says what would move and changes nothing', () => {
    const mac = copiedMac()
    const before = tree(mac.home)
    const result = run(mac, ['--dry-run'], { typed: '' })
    expect(result.code).toBe(0)
    expect(result.out).toContain(`This computer: "${NAME}" (Mac16,5)`)
    for (const line of ['~/Library/Application Support/Docket', '~/Library/Application Support/temp-code', '~/Library/Application Support/aliax', '~/.claude/.credentials.json', '~/.codex/auth.json', '~/.config/muse/auth.json', '2 Claude Code sign-in(s)', 'Dry run: nothing was changed.'])
      expect(result.out).toContain(line)
    expect(tree(mac.home)).toEqual(before)
    expect(calls(mac).filter((line) => !line.startsWith('security dump-keychain'))).toEqual([])
  })
})

describe('start-fresh.sh refuses, changing nothing', () => {
  it('on the computer the data was made on, however old the data', () => {
    const mac = copiedMac({ hardware: hardwareStamp(OTHER_ID) })
    refused(mac, tree(mac.home), run(mac), /made on this computer/)
    // The id's case is nothing: one machine, one stamp.
    refused(mac, tree(mac.home), run(mac, [], { uuid: OTHER_ID.toUpperCase() }), /made on this computer/)
  })

  it('where Docket’s data changed in the last three days, naming the file', () => {
    const mac = copiedMac()
    const recent = new Date(Date.now() - 2 * DAY)
    utimesSync(join(mac.support, 'Docket/docket.db'), recent, recent)
    refused(mac, tree(mac.home), run(mac), /changed in the last 3 days \(docket\.db\).*the Mac you use/)
    // Four days old is a copy again.
    const older = new Date(Date.now() - 4 * DAY)
    utimesSync(join(mac.support, 'Docket/docket.db'), older, older)
    expect(run(mac, ['--dry-run']).code).toBe(0)
  })

  it('an old install with fresh data and no stamp: the Mac he uses before it ran a build with the stamp', () => {
    const mac = copiedMac({ legacy: true })
    const now = new Date()
    utimesSync(join(mac.support, 'temp-code/Local State'), now, now)
    refused(mac, tree(mac.home), run(mac), /changed in the last 3 days/)
  })

  it('unless he types this computer’s name', () => {
    const mac = copiedMac()
    const before = tree(mac.home)
    refused(mac, before, run(mac, [], { typed: 'MacBook Pro\n' }), /not this computer's name/)
    refused(mac, before, run(mac, [], { typed: '' }), /not this computer's name/)
    refused(mac, before, run(mac, [], { typed: 'yes\n' }), /not this computer's name/)
  })

  it('when the hardware id cannot be read, or the computer has no name', () => {
    const mac = copiedMac()
    const before = tree(mac.home)
    refused(mac, before, run(mac, [], { uuid: null }), /could not read this computer's hardware id/)
    refused(mac, before, run(mac, [], { env: { STUB_NAME: '' } }), /no name/)
  })

  it('off a Mac, and on an argument it does not know', () => {
    const mac = copiedMac()
    const before = tree(mac.home)
    refused(mac, before, run(mac, [], { env: { STUB_UNAME: 'Linux' } }), /for a Mac/)
    const result = run(mac, ['--force'])
    expect(result.code).toBe(1)
    expect(result.err).toMatch(/unknown argument/)
    expect(tree(mac.home)).toEqual(before)
  })
})
