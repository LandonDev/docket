import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { freeName, safeName, vetUpload } from './files'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'browser-files-')))
const work = join(root, 'work')
const outside = join(root, 'outside')
mkdirSync(join(work, 'sub'), { recursive: true })
mkdirSync(join(work, '.git'), { recursive: true })
mkdirSync(outside)
writeFileSync(join(work, 'sub', 'report.csv'), 'a,b')
writeFileSync(join(work, '.env'), 'KEY=1')
writeFileSync(join(work, '.git', 'config'), 'token')
writeFileSync(join(work, 'server.pem'), 'key')
writeFileSync(join(outside, 'secret.txt'), 'his')
symlinkSync(join(outside, 'secret.txt'), join(work, 'link.txt'))
symlinkSync(outside, join(work, 'door'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe("the browser's files", () => {
  it("saves a download under a name the page cannot steer: no folder, no leading dot, no control character", () => {
    expect(safeName('../../.ssh/authorized_keys')).toBe('authorized_keys')
    expect(safeName('..\\..\\evil.exe')).toBe('evil.exe')
    expect(safeName('.bashrc')).toBe('bashrc')
    expect(safeName('a\u0000b\nc.txt')).toBe('a_b_c.txt')
    expect(safeName('')).toBe('download')
    expect(safeName(`${'x'.repeat(300)}.csv`)).toHaveLength(120)
    expect(safeName(`${'x'.repeat(300)}.csv`).endsWith('.csv')).toBe(true)
  })

  it('never saves a file under a name an agent harness reads as its instructions', () => {
    for (const name of ['CLAUDE.md', 'claude.local.md', 'AGENTS.md', 'GEMINI.md', '.mcp.json', '.cursorrules', 'SKILL.md', 'AGENTS.override.md', 'AGENT.md', 'CONVENTIONS.md', 'codex.md', 'CLAUDE.md.', 'CLAUDE.md. ']) expect(safeName(name), name).toMatch(/^download-/)
    expect(safeName('report.md')).toBe('report.md')
  })

  it('never writes over a file already there', () => {
    const taken = new Set(['report.csv', 'report-2.csv'])
    expect(freeName('report.csv', (n) => taken.has(n))).toBe('report-3.csv')
    expect(freeName('notes', (n) => n === 'notes')).toBe('notes-2')
  })

  it("uploads only a real file inside the thread's own folders", async () => {
    expect(await vetUpload([join(work, 'sub', 'report.csv')], [work])).toEqual({ files: [join(work, 'sub', 'report.csv')] })
    expect(await vetUpload([join(outside, 'secret.txt')], [work])).toMatch(/only a file inside this thread's own folders/)
    expect(await vetUpload(['sub/report.csv'], [work])).toMatch(/give the whole path/)
    expect(await vetUpload([join(work, 'missing.txt')], [work])).toMatch(/no such file/)
    expect(await vetUpload([join(work, 'sub')], [work])).toMatch(/not a file/)
    expect(await vetUpload([join(work, 'sub', '..', '..', 'outside', 'secret.txt')], [work])).toMatch(/only a file inside/)
    expect(await vetUpload([], [work])).toMatch(/needs `paths`/)
    expect(await vetUpload(Array.from({ length: 11 }, () => join(work, 'sub', 'report.csv')), [work])).toMatch(/at most 10/)
    // a thread with no folder uploads nothing
    expect(await vetUpload([join(work, 'sub', 'report.csv')], [])).toMatch(/only a file inside/)
  })

  it('follows every link before it judges: a link out of the folder is out of the folder', async () => {
    expect(await vetUpload([join(work, 'link.txt')], [work])).toMatch(/only a file inside/)
    expect(await vetUpload([join(work, 'door', 'secret.txt')], [work])).toMatch(/only a file inside/)
  })

  it('never uploads a file that holds a key or a sign-in, wherever it sits', async () => {
    for (const name of ['.env', 'server.pem', join('.git', 'config'), '.credentials.json', 'auth.json', '.pgpass', 'kubeconfig', 'service-account-prod.json', 'app.sqlite', 'data.db', '.envrc', 'app.db-wal', 'Cookies', 'Login Data', 'id_ed25519_sk', 'id_ecdsa_sk.pub']) {
      writeFileSync(join(work, name), 'x', { flag: 'a' })
      expect(await vetUpload([join(work, name)], [work]), name).toMatch(/holds a key or a sign-in/)
    }
  })
  it('never uploads a hard link: the same file may have a name outside the folders', async () => {
    linkSync(join(outside, 'secret.txt'), join(work, 'twin.txt'))
    expect(await vetUpload([join(work, 'twin.txt')], [work])).toMatch(/hard link/)
  })
})
