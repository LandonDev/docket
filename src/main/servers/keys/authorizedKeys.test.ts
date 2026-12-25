import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addScript, dropScript, partsOf } from './authorizedKeys'

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOne+/Key docket-one'
const OTHER = 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAACother== his laptop'
let home: string
beforeEach(() => void (home = mkdtempSync(join(tmpdir(), 'docket-home-'))))
afterEach(() => rmSync(home, { recursive: true, force: true }))
const sh = (script: string): string => execFileSync('sh', ['-s'], { input: script, env: { HOME: home, PATH: process.env.PATH }, encoding: 'utf8' })
const file = (): string => join(home, '.ssh/authorized_keys')
const mode = (p: string): number => statSync(p).mode & 0o777

describe.skipIf(process.platform === 'win32')("a login's list of keys", () => {
  it('is made closed to others where there is none', () => {
    expect(sh(addScript(KEY))).toBe('docket:added\n')
    expect(readFileSync(file(), 'utf8')).toBe(`${KEY}\n`)
    expect([mode(join(home, '.ssh')), mode(file())]).toEqual([0o700, 0o600])
  })

  it('takes a key once, at its end, on a line of its own, and keeps its modes', () => {
    mkdirSync(join(home, '.ssh'), { mode: 0o755 })
    writeFileSync(file(), `# ${KEY}\n${OTHER}`)
    chmodSync(file(), 0o644)
    expect(sh(addScript(KEY))).toBe('docket:added\n')
    expect(sh(addScript(KEY))).toBe('docket:have\n')
    expect(readFileSync(file(), 'utf8')).toBe(`# ${KEY}\n${OTHER}\n${KEY}\n`)
    expect(mode(file())).toBe(0o644)
  })

  it('finds a key he gave limits of its own, and adds no second line without them', () => {
    mkdirSync(join(home, '.ssh'))
    writeFileSync(file(), `from="10.0.0.0/8" ${KEY}\n`)
    expect(sh(addScript(KEY))).toBe('docket:have\n')
  })

  it('loses one key and nothing else: bytes, mode, and the file a link leads to', () => {
    mkdirSync(join(home, '.ssh'))
    const real = join(home, 'keys-elsewhere')
    const before = Buffer.concat([Buffer.from(`# caf\xe9 \xff\n${OTHER}\n`, 'latin1'), Buffer.from(`${KEY}\n`), Buffer.from('\n# end\n')])
    writeFileSync(real, before)
    chmodSync(real, 0o640)
    symlinkSync(real, file())
    expect(sh(dropScript(KEY))).toBe('docket:dropped\n')
    expect(readFileSync(real, 'latin1')).toBe(`# caf\xe9 \xff\n${OTHER}\n\n# end\n`)
    expect(mode(real)).toBe(0o640)
    expect(lstatSync(file()).isSymbolicLink()).toBe(true)
    expect(sh(dropScript(KEY))).toBe('docket:none\n')
    expect(readdirSync(home).sort()).toEqual(['.ssh', 'keys-elsewhere'])
  })

  it.skipIf(process.getuid?.() === 0)('leaves the list whole where it may not write, and says why', () => {
    sh(addScript(KEY))
    chmodSync(join(home, '.ssh'), 0o500)
    expect(sh(dropScript(KEY))).toMatch(/^docket:fail /)
    chmodSync(file(), 0o400)
    expect(sh(addScript(KEY.replace('One', 'Two')))).toBe('docket:fail ~/.ssh/authorized_keys could not be written\n')
    chmodSync(join(home, '.ssh'), 0o700)
    expect(readFileSync(file(), 'utf8')).toBe(`${KEY}\n`)
    expect(readdirSync(join(home, '.ssh'))).toEqual(['authorized_keys'])
  })

  it('takes no words that could be read as a script', () => {
    for (const bad of [`${KEY}'; touch ${home}/x; '`, `${KEY}\nssh-ed25519 AAAA x`, 'ssh-ed25519 $(id) x', `command="id" ${KEY}`, '-----BEGIN OPENSSH PRIVATE KEY-----']) expect(() => partsOf(bad)).toThrow(/^servers\/bad-request/)
    expect(existsSync(join(home, 'x'))).toBe(false)
  })
})
