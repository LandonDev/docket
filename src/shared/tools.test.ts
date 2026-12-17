import { describe, expect, it } from 'vitest'
import { ghCodeOf, TOOLS, toolWay, type ToolHave } from './tools'

const PLATFORMS = ['darwin', 'linux', 'win32', 'box']
const HAVES: ToolHave[] = [
  { brew: false, winget: false },
  { brew: true, winget: false },
  { brew: false, winget: true },
  { brew: true, winget: true }
]

describe('toolWay: the command per platform', () => {
  it('runs nothing under sudo, on any platform with any installer', () => {
    for (const platform of PLATFORMS)
      for (const have of HAVES)
        for (const tool of TOOLS) {
          const way = toolWay(tool, platform, have)
          if (way.kind !== 'user') continue
          expect([way.file, ...way.args].join(' ')).not.toMatch(/\bsudo\b|\bdoas\b|runas|-Verb\s+RunAs/i)
          // Homebrew's own installer asks for a password: it is never run, only listed.
          expect(way.args.join(' ')).not.toMatch(/Homebrew\/install/)
        }
  })

  it('a Mac: bun by its own script, node and gh by Homebrew where it is, git listed', () => {
    expect(toolWay('bun', 'darwin', { brew: false, winget: false })).toEqual({ kind: 'user', file: '/bin/bash', args: ['-c', 'curl -fsSL https://bun.sh/install | bash'] })
    expect(toolWay('gh', 'darwin', { brew: true, winget: false })).toEqual({ kind: 'user', file: 'brew', args: ['install', 'gh'] })
    expect(toolWay('node', 'darwin', { brew: true, winget: false })).toEqual({ kind: 'user', file: 'brew', args: ['install', 'node'] })
    expect(toolWay('gh', 'darwin', { brew: false, winget: false })).toMatchObject({ kind: 'listed', line: expect.stringMatching(/^Needs Homebrew, which asks for an admin password there: .*Homebrew\/install/) })
    expect(toolWay('git', 'darwin', { brew: true, winget: false })).toEqual({ kind: 'listed', line: 'Asks there for the Command Line Tools: xcode-select --install' })
  })

  it('Linux: bun by its script, the rest by Homebrew where it is, else the apt line listed', () => {
    expect(toolWay('bun', 'linux', { brew: false, winget: false }).kind).toBe('user')
    expect(toolWay('git', 'linux', { brew: true, winget: false })).toEqual({ kind: 'user', file: 'brew', args: ['install', 'git'] })
    expect(toolWay('node', 'linux', { brew: false, winget: false })).toEqual({ kind: 'listed', line: 'Asks for an admin password there: sudo apt-get install -y nodejs' })
  })

  it("Windows: winget at the user's scope; Node's per-machine installer listed", () => {
    const winget = { brew: false, winget: true }
    for (const tool of ['bun', 'git', 'gh'] as const) {
      const way = toolWay(tool, 'win32', winget)
      expect(way).toMatchObject({ kind: 'user', file: 'winget' })
      if (way.kind === 'user') expect(way.args).toEqual(expect.arrayContaining(['install', '--scope', 'user', '--silent', '--disable-interactivity']))
    }
    expect(toolWay('node', 'win32', winget)).toEqual({ kind: 'listed', line: 'Asks for an admin password there: winget install --id OpenJS.NodeJS.LTS -e' })
    expect(toolWay('gh', 'win32', { brew: false, winget: false })).toMatchObject({ kind: 'listed', line: expect.stringMatching(/^Needs winget/) })
  })

  it('the box keeps its own tools', () => {
    for (const tool of TOOLS) expect(toolWay(tool, 'box', { brew: true, winget: true }).kind).toBe('listed')
  })
})

describe('ghCodeOf: the code gh prints', () => {
  it.each([
    '! First copy your one-time code: ABCD-1234',
    'First, copy your one-time code: ABCD-1234',
    '! One-time code (ABCD-1234) copied to clipboard',
    '! Failed to copy one-time code to clipboard\n! First copy your one-time code: ABCD-1234'
  ])('reads plain and bold codes in %s', (line) => {
    expect(ghCodeOf(line)?.code).toBe('ABCD-1234')
    expect(ghCodeOf(line.replace('ABCD-1234', '\x1b[1mABCD-1234\x1b[0m'))?.code).toBe('ABCD-1234')
  })

  it.each(['Failed to copy one-time code to clipboard', 'one-time code: abcd-1234', 'one-time code: ABCD-12345'])('rejects %s', (line) => {
    expect(ghCodeOf(line)).toBeNull()
  })

  it('reads the code and the address', () => {
    const out = '! First copy your one-time code: 4F2A-9C1B\nOpen this URL to continue in your web browser: https://github.com/login/device\n'
    expect(ghCodeOf(out)).toEqual({ code: '4F2A-9C1B', url: 'https://github.com/login/device' })
  })

  it('takes the default address when gh names none yet, and nothing before the code', () => {
    expect(ghCodeOf('! First copy your one-time code: ABCD-1234\n')).toEqual({ code: 'ABCD-1234', url: 'https://github.com/login/device' })
    expect(ghCodeOf('Press Enter to open github.com in your browser...')).toBeNull()
  })
})
