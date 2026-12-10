import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * first-setup.sh on a scratch HOME (docs/agents/several-computers.md "First setup of a Mac"): it parses, a dry run
 * changes nothing, a run sets each step, and a second run finds every step done and sets nothing again. The macOS
 * tools are stand-ins on the script's own seam (FIRST_SETUP_TOOLS) that keep their state in files.
 */
const script = join(import.meta.dirname, 'first-setup.sh')
const scratch: string[] = []
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const TOOLS: Record<string, string> = {
  uname: 'echo Darwin',
  sleep: 'exec /bin/sleep 0.2',
  sudo: `case $1 in
  -v) exit 0 ;;
  -n) shift; [[ $1 == true ]] && exit 0 ;;
esac
echo "sudo $*" >> "$STUB_STATE/calls"
exec "$@"`,
  pmset: `if [[ $1 == -g ]]; then
  printf ' sleep %s\\n autorestart %s\\n' "$(cat "$STUB_STATE/sleep" 2>/dev/null || echo 10)" "$(cat "$STUB_STATE/autorestart" 2>/dev/null || echo 0)"
  exit 0
fi
shift
while (($#)); do echo "$2" > "$STUB_STATE/$1"; shift 2; done`,
  sysadminctl: `if [[ $2 == status ]]; then
  [[ -e $STUB_STATE/lockoff ]] && echo 'sysadminctl[1:2] screenLock is off' >&2 || echo 'sysadminctl[1:2] screenLock delay is immediate' >&2
  exit 0
fi
echo "sysadminctl $*" >> "$STUB_STATE/calls"
touch "$STUB_STATE/lockoff"`,
  launchctl: `case $1 in
  print) [[ -e $STUB_STATE/\${2#system/} ]] ;;
  bootstrap) touch "$STUB_STATE/com.apple.screensharing" ;;
  *) exit 0 ;;
esac`,
  systemsetup: 'touch "$STUB_STATE/com.openssh.sshd"',
  'xcode-select': '[[ -e $STUB_STATE/clt ]] && echo /Library/Developer/CommandLineTools',
  softwareupdate: `case $1 in
  -l) echo '* Label: Command Line Tools for Xcode-26.1' ;;
  -i) echo "softwareupdate -i $2" >> "$STUB_STATE/calls"; touch "$STUB_STATE/clt" ;;
esac`,
  // Each installer is a script (`INSTALLERS`) that puts a stand-in for its tool on the seam.
  curl: `case $* in
  *Homebrew*) cat "$STUB_STATE/../brew-install.sh" ;;
  *bun.sh*) cat "$STUB_STATE/../bun-install.sh" ;;
esac
echo "curl $*" >> "$STUB_STATE/calls"`,
}

const INSTALLERS: Record<string, string> = {
  'brew-install.sh': [
    `cat > "$FIRST_SETUP_TOOLS/brew" <<'BREW'`,
    '#!/bin/bash',
    'echo "brew $*" >> "$STUB_STATE/calls"',
    `if [[ $1 == install ]]; then printf '#!/bin/bash\\necho 1.0.0\\n' > "$FIRST_SETUP_TOOLS/$2"; chmod +x "$FIRST_SETUP_TOOLS/$2"; fi`,
    'BREW',
    'chmod +x "$FIRST_SETUP_TOOLS/brew"',
  ].join('\n'),
  'bun-install.sh': `printf '#!/bin/bash\\necho 1.3.4\\n' > "$FIRST_SETUP_TOOLS/bun"; chmod +x "$FIRST_SETUP_TOOLS/bun"`,
}

function rig(): { home: string; tools: string; state: string; run: (...args: string[]) => { status: number | null; out: string } } {
  const root = mkdtempSync(join(tmpdir(), 'first-setup-'))
  scratch.push(root)
  const home = join(root, 'home')
  const tools = join(root, 'tools')
  const state = join(root, 'state')
  for (const dir of [home, tools, state]) mkdirSync(dir)
  for (const [name, body] of Object.entries(TOOLS)) {
    writeFileSync(join(tools, name), `#!/bin/bash\n${body}\n`)
    chmodSync(join(tools, name), 0o755)
  }
  for (const [name, body] of Object.entries(INSTALLERS)) writeFileSync(join(root, name), `${body}\n`)
  const run = (...args: string[]) => {
    const r = spawnSync('bash', [script, ...args], { env: { HOME: home, FIRST_SETUP_TOOLS: tools, STUB_STATE: state }, encoding: 'utf8', timeout: 30_000 })
    return { status: r.status, out: `${r.stdout}${r.stderr}` }
  }
  return { home, tools, state, run }
}

const calls = (state: string): string[] => (existsSync(join(state, 'calls')) ? readFileSync(join(state, 'calls'), 'utf8').trim().split('\n').filter(Boolean) : [])

describe('first-setup.sh', () => {
  it('parses', () => {
    expect(spawnSync('bash', ['-n', script]).status).toBe(0)
  })

  it('says each step on a dry run and changes nothing', () => {
    const { state, run } = rig()
    const r = run('--dry-run')
    expect(r.status).toBe(0)
    for (const name of ['Never sleeps', 'Starts after a power cut', 'Screen lock off', 'Remote Login', 'Screen Sharing', 'Command Line Tools', 'Homebrew']) expect(r.out).toContain(`to do    ${name}`)
    expect(r.out).toContain('Nothing was changed.')
    expect(calls(state)).toEqual([])
  })

  it('sets each step, then finds every one done on a second run', () => {
    const { state, run } = rig()
    const first = run()
    for (const name of ['Never sleeps', 'Starts after a power cut', 'Screen lock off', 'Remote Login', 'Screen Sharing', 'Command Line Tools', 'Homebrew', 'bun']) expect(first.out).toContain(`set      ${name}`)
    expect(readFileSync(join(state, 'sleep'), 'utf8').trim()).toBe('0')
    expect(readFileSync(join(state, 'autorestart'), 'utf8').trim()).toBe('1')
    expect(calls(state)).toContain('softwareupdate -i Command Line Tools for Xcode-26.1')
    const before = calls(state).length
    const second = run()
    for (const name of ['Never sleeps', 'Starts after a power cut', 'Screen lock off', 'Remote Login', 'Screen Sharing', 'Command Line Tools', 'Homebrew', 'bun']) expect(second.out).toContain(`done     ${name}`)
    expect(second.out).not.toContain('set      ')
    expect(calls(state).length).toBe(before)
  })

  it('refuses anywhere but a Mac', () => {
    const { tools, run } = rig()
    writeFileSync(join(tools, 'uname'), '#!/bin/bash\necho Linux\n')
    const r = run()
    expect(r.status).toBe(1)
    expect(r.out).toContain('this is for a Mac')
  })
})
